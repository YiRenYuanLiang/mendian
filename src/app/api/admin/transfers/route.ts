import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { applyMovement, InsufficientStockError, nextDocNo } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

const itemSchema = z.object({
  productId: z.string().uuid('请选择商品'),
  quantity: z.number().int().positive('数量必须为正整数'),
})

const createSchema = z.object({
  fromStoreId: z.string().uuid('请选择调出门店'),
  toStoreId: z.string().uuid('请选择调入门店'),
  transferDate: z.string().min(1, '请选择调拨日期'),
  items: z.array(itemSchema).min(1, '至少添加一个商品'),
  notes: z.string().trim().max(500).optional(),
})

export async function GET() {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response

  const where: Record<string, unknown> = {}
  // 调拨单涉及两个门店：非超管只能看到与授权门店相关的单据
  if (auth.ctx.storeIds !== null) {
    where.OR = [
      { fromStoreId: { in: auth.ctx.storeIds } },
      { toStoreId: { in: auth.ctx.storeIds } },
    ]
  }

  const rows = await prisma.inventoryTransfer.findMany({
    where: where as never,
    include: {
      fromStore: { select: { name: true } },
      toStore: { select: { name: true } },
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    transfers: rows.map((t) => ({
      id: t.id,
      transferNo: t.transferNo,
      fromStoreId: t.fromStoreId,
      fromStoreName: t.fromStore.name,
      toStoreId: t.toStoreId,
      toStoreName: t.toStore.name,
      status: t.status,
      transferDate: t.transferDate.toISOString().slice(0, 10),
      itemCount: t._count.items,
      notes: t.notes,
      createdAt: t.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('inventory.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (data.fromStoreId === data.toStoreId) {
    return NextResponse.json({ error: '调出门店与调入门店不能相同' }, { status: 400 })
  }
  if (!assertStoreAccess(auth.ctx.storeIds, data.fromStoreId) || !assertStoreAccess(auth.ctx.storeIds, data.toStoreId)) {
    return NextResponse.json({ error: '无权操作指定门店的调拨' }, { status: 403 })
  }

  const transferDate = new Date(data.transferDate)
  if (Number.isNaN(transferDate.getTime())) {
    return NextResponse.json({ error: '调拨日期格式错误' }, { status: 400 })
  }

  const [fromStore, toStore] = await Promise.all([
    prisma.store.findUnique({ where: { id: data.fromStoreId } }),
    prisma.store.findUnique({ where: { id: data.toStoreId } }),
  ])
  if (!fromStore || !toStore || fromStore.status !== 'ACTIVE' || toStore.status !== 'ACTIVE') {
    return NextResponse.json({ error: '调出门店或调入门店不存在/已停用' }, { status: 400 })
  }

  let transferId = ''
  let transferNo = ''
  try {
    await prisma.$transaction(async (tx) => {
      transferNo = await nextDocNo(tx, 'DB')

      // 读取调出门店各商品当前平均成本（调拨按源门店成本结转）
      const productIds = data.items.map((i) => i.productId)
      const invs = await tx.inventory.findMany({
        where: { storeId: data.fromStoreId, productId: { in: productIds } },
      })
      const costMap = new Map(invs.map((inv) => [inv.productId, inv.avgCost.toString()]))

      const transfer = await tx.inventoryTransfer.create({
        data: {
          transferNo,
          fromStoreId: data.fromStoreId,
          toStoreId: data.toStoreId,
          status: 'DRAFT',
          transferDate,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
          items: {
            create: data.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              unitCost: costMap.get(i.productId) ?? '0',
            })),
          },
        },
      })
      transferId = transfer.id

      // 关键：调出与调入在同一事务内完成，两笔流水成对出现
      for (const item of data.items) {
        const unitCost = costMap.get(item.productId) ?? '0'

        await applyMovement(tx, {
          storeId: data.fromStoreId,
          productId: item.productId,
          quantity: -item.quantity,
          unitCost,
          type: 'TRANSFER_OUT',
          documentType: 'INVENTORY_TRANSFER',
          documentId: transfer.id,
          documentNo: transferNo,
          reason: `调拨至${toStore.name}`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })

        await applyMovement(tx, {
          storeId: data.toStoreId,
          productId: item.productId,
          quantity: item.quantity,
          unitCost,
          type: 'TRANSFER_IN',
          documentType: 'INVENTORY_TRANSFER',
          documentId: transfer.id,
          documentNo: transferNo,
          reason: `由${fromStore.name}调入`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
      }

      await tx.inventoryTransfer.update({
        where: { id: transfer.id },
        data: { status: 'TRANSFERRED' },
      })
    })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '调拨失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'INVENTORY_TRANSFERRED',
    module: '库存',
    targetType: 'inventory_transfer',
    targetId: transferId,
    detail: { transferNo, fromStoreId: data.fromStoreId, toStoreId: data.toStoreId, itemCount: data.items.length },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: transferId, transferNo }, { status: 201 })
}
