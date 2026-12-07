import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { applyMovement, InsufficientStockError } from '@/lib/inventory'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

const saveSchema = z.object({
  items: z.array(
    z.object({
      itemId: z.string().uuid(),
      actualQty: z.number().int().min(0, '实盘数量不能为负'),
    }),
  ).min(1),
})

async function loadRecord(id: string) {
  return prisma.stocktakingRecord.findUnique({
    where: { id },
    include: {
      store: { select: { id: true, name: true } },
      items: {
        include: { product: { select: { sku: true, name: true, brand: true, model: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
}

function serialize(r: NonNullable<Awaited<ReturnType<typeof loadRecord>>>) {
  return {
    id: r.id,
    recordNo: r.recordNo,
    storeId: r.storeId,
    storeName: r.store.name,
    status: r.status,
    takingDate: r.takingDate.toISOString().slice(0, 10),
    notes: r.notes,
    confirmedBy: r.confirmedBy,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    items: r.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      sku: i.product.sku,
      productName: i.product.name,
      brand: i.product.brand,
      model: i.product.model,
      systemQty: i.systemQty,
      actualQty: i.actualQty,
      difference: i.difference,
      unitCost: i.unitCost.toFixed(4),
      notes: i.notes,
    })),
  }
}

export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const r = await loadRecord(id)
  if (!r) return NextResponse.json({ error: '盘点单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(r.storeId)) {
    return NextResponse.json({ error: '无权查看该门店盘点单' }, { status: 403 })
  }
  return NextResponse.json({ record: serialize(r) })
}

/** 保存实盘数量（仅 DRAFT 状态）。 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('inventory.write')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const r = await prisma.stocktakingRecord.findUnique({ where: { id } })
  if (!r) return NextResponse.json({ error: '盘点单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(r.storeId)) {
    return NextResponse.json({ error: '无权操作该门店盘点单' }, { status: 403 })
  }
  if (r.status !== 'DRAFT') return NextResponse.json({ error: '已确认的盘点单不能修改' }, { status: 409 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = saveSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  const itemIds = new Set((await prisma.stocktakingItem.findMany({ where: { recordId: id }, select: { id: true } })).map((x) => x.id))
  for (const line of parsed.data.items) {
    if (!itemIds.has(line.itemId)) {
      return NextResponse.json({ error: '盘点明细不属于该盘点单' }, { status: 400 })
    }
  }

  await prisma.$transaction(async (tx) => {
    for (const line of parsed.data.items) {
      await tx.stocktakingItem.update({
        where: { id: line.itemId },
        data: {
          actualQty: line.actualQty,
          difference: line.actualQty - (await tx.stocktakingItem.findUniqueOrThrow({ where: { id: line.itemId } })).systemQty,
        },
      })
    }
  })

  // 实盘数量直接影响盘盈盘亏，必须留痕
  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'STOCKTAKING_ITEMS_SAVED',
    module: '库存',
    targetType: 'stocktaking_record',
    targetId: id,
    detail: {
      recordNo: r.recordNo,
      itemCount: parsed.data.items.length,
      items: parsed.data.items.map((line) => ({ itemId: line.itemId, actualQty: line.actualQty })),
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}

/** 确认盘点：按差异生成盘盈/盘亏流水，调整库存台账。 */
export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('inventory.write')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const r = await prisma.stocktakingRecord.findUnique({
    where: { id },
    include: { items: true },
  })
  if (!r) return NextResponse.json({ error: '盘点单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(r.storeId)) {
    return NextResponse.json({ error: '无权操作该门店盘点单' }, { status: 403 })
  }
  if (r.status !== 'DRAFT') return NextResponse.json({ error: '该盘点单已确认' }, { status: 409 })

  try {
    const result = await prisma.$transaction(async (tx) => {
      let gainCount = 0
      let lossCount = 0

      for (const item of r.items) {
        if (item.difference === 0) continue
        const isGain = item.difference > 0
        await applyMovement(tx, {
          storeId: r.storeId,
          productId: item.productId,
          quantity: item.difference,
          unitCost: item.unitCost.toString(),
          type: isGain ? 'STOCKTAKE_GAIN' : 'STOCKTAKE_LOSS',
          documentType: 'STOCKTAKING',
          documentId: r.id,
          documentNo: r.recordNo,
          reason: `盘点差异${isGain ? '盘盈' : '盘亏'}`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        if (isGain) gainCount++
        else lossCount++
      }

      await tx.stocktakingRecord.update({
        where: { id: r.id },
        data: {
          status: 'CONFIRMED',
          confirmedBy: auth.ctx.username,
          confirmedAt: new Date(),
        },
      })
      return { gainCount, lossCount }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'STOCKTAKING_CONFIRMED',
      module: '库存',
      targetType: 'stocktaking_record',
      targetId: id,
      detail: { recordNo: r.recordNo, ...result },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '盘点确认失败，事务已回滚' },
      { status: 500 },
    )
  }
}
