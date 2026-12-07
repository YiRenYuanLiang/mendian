import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { applyMovement, InsufficientStockError } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'
import Decimal from 'decimal.js'

export const dynamic = 'force-dynamic'

const returnSchema = z.object({
  orderId: z.string().uuid('请选择采购单'),
  items: z.array(
    z.object({
      itemId: z.string().uuid(),
      quantity: z.number().int().positive('退货数量必须为正整数'),
    }),
  ).min(1, '没有可退货的明细'),
  notes: z.string().trim().max(200).optional(),
})

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('purchase.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = returnSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: data.orderId },
    include: { items: true },
  })
  if (!order) return NextResponse.json({ error: '采购单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权操作该门店单据' }, { status: 403 })
  }
  if (!['PARTIAL', 'RECEIVED', 'RETURNED'].includes(order.status)) {
    return NextResponse.json({ error: '该采购单尚未入库，不能退货' }, { status: 409 })
  }

  const itemMap = new Map(order.items.map((i) => [i.id, i]))
  for (const ri of data.items) {
    const item = itemMap.get(ri.itemId)
    if (!item) return NextResponse.json({ error: '退货明细不属于该采购单' }, { status: 400 })
    const returnable = item.receivedQty - item.returnedQty
    if (ri.quantity > returnable) {
      return NextResponse.json({ error: `退货数量超过可退数量（${returnable}）` }, { status: 400 })
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      let returnAmount = dec(0)

      for (const ri of data.items) {
        const item = itemMap.get(ri.itemId)!
        await tx.purchaseItem.update({
          where: { id: item.id },
          data: { returnedQty: item.returnedQty + ri.quantity },
        })

        const lineAmount = dec(ri.quantity).times(dec(item.unitCost.toString()))
        returnAmount = returnAmount.plus(lineAmount)

        // 退货：按入库时的采购单价冲减库存，生成 PURCHASE_RETURN 出库流水
        await applyMovement(tx, {
          storeId: order.storeId,
          productId: item.productId,
          quantity: -ri.quantity,
          unitCost: item.unitCost.toString(),
          type: 'PURCHASE_RETURN',
          documentType: 'PURCHASE_ORDER',
          documentId: order.id,
          documentNo: order.orderNo,
          reason: data.notes || '采购退货',
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
      }

      const current = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })
      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status: 'RETURNED',
          receivedAmount: toDbAmount(
            Decimal.max(dec(current.receivedAmount.toString()).minus(returnAmount), 0),
          ),
        },
      })

      return { returnAmount: toDbAmount(returnAmount), itemCount: data.items.length }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'PURCHASE_RETURNED',
      module: '采购',
      targetType: 'purchase_order',
      targetId: order.id,
      detail: { orderNo: order.orderNo, ...result },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: `库存不足无法退货：${err.message}` }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '退货失败，事务已回滚' },
      { status: 500 },
    )
  }
}
