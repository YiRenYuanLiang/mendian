import { Prisma } from '@/generated/prisma/client'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { assertImeisAvailable, ImeiValidationError } from '@/lib/imei'
import { applyMovement, InsufficientStockError } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const receiveSchema = z.object({
  orderId: z.string().uuid('请选择采购单'),
  /** 逐项入库数量；不传表示按剩余未入库数量全入库。 */
  items: z.array(
    z.object({
      itemId: z.string().uuid(),
      quantity: z.number().int().positive('入库数量必须为正整数'),
    }),
  ).min(1, '没有可入库的明细'),
  /**
   * 扫码入库：按明细提交 IMEI 列表。
   * 传了 IMEI 的明细会逐台建档并各写一条库存流水；IMEI 数量必须等于该明细本次入库数量。
   */
  serials: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        imeis: z.array(z.string().min(1)).min(1, 'IMEI 列表不能为空'),
      }),
    )
    .optional(),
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
  const parsed = receiveSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: data.orderId },
    include: {
      items: {
        include: { product: { select: { name: true, sku: true } } },
      },
    },
  })
  if (!order) return NextResponse.json({ error: '采购单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权操作该门店单据' }, { status: 403 })
  }
  if (!['DRAFT', 'ORDERED', 'PARTIAL'].includes(order.status)) {
    return NextResponse.json({ error: '该采购单状态不允许入库' }, { status: 409 })
  }

  const itemMap = new Map(order.items.map((i) => [i.id, i]))
  const qtyMap = new Map(data.items.map((i) => [i.itemId, i.quantity]))

  // 校验每项入库数量不超过剩余可入库量
  for (const ri of data.items) {
    const item = itemMap.get(ri.itemId)
    if (!item) {
      return NextResponse.json({ error: '入库明细不属于该采购单' }, { status: 400 })
    }
    const remaining = item.quantity - item.receivedQty
    if (ri.quantity > remaining) {
      return NextResponse.json({ error: `入库数量超过剩余可入库量（${remaining}）` }, { status: 400 })
    }
  }

  // 扫码 IMEI：明细归属、数量匹配、格式与唯一性
  const serialRequests = data.serials ?? []
  const serialMap = new Map<string, string[]>()
  if (serialRequests.length > 0) {
    for (const sr of serialRequests) {
      const item = itemMap.get(sr.itemId)
      if (!item) {
        return NextResponse.json({ error: 'IMEI 所属明细不属于该采购单' }, { status: 400 })
      }
      const qty = qtyMap.get(sr.itemId)
      if (!qty) {
        return NextResponse.json({ error: '提交了 IMEI 的明细未包含在本次入库数量中' }, { status: 400 })
      }
      if (sr.imeis.length !== qty) {
        return NextResponse.json(
          {
            error: `明细「${item.product.name}（${item.product.sku}）」本次入库 ${qty} 台，但扫码数量为 ${sr.imeis.length} 个，两者必须一致`,
          },
          { status: 400 },
        )
      }
      if (serialMap.has(sr.itemId)) {
        return NextResponse.json({ error: '同一明细重复提交了 IMEI 列表' }, { status: 400 })
      }
      serialMap.set(sr.itemId, sr.imeis)
    }
  }

  let normalizedByItem = new Map<string, string[]>()
  if (serialMap.size > 0) {
    const allRaw: string[] = []
    const slices: Array<{ itemId: string; from: number; to: number }> = []
    for (const [itemId, imeis] of serialMap) {
      slices.push({ itemId, from: allRaw.length, to: allRaw.length + imeis.length })
      allRaw.push(...imeis)
    }
    try {
      const normalized = await assertImeisAvailable(allRaw)
      normalizedByItem = new Map(slices.map((s) => [s.itemId, normalized.slice(s.from, s.to)]))
    } catch (err) {
      if (err instanceof ImeiValidationError) {
        return NextResponse.json({ error: err.message }, { status: err.status })
      }
      throw err
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      let receivedAmountAdded = dec(0)
      let serialCreated = 0

      for (const ri of data.items) {
        const item = itemMap.get(ri.itemId)!
        const afterReceived = item.receivedQty + ri.quantity

        await tx.purchaseItem.update({
          where: { id: item.id },
          data: { receivedQty: afterReceived },
        })

        const lineAmount = dec(ri.quantity).times(dec(item.unitCost.toString()))
        receivedAmountAdded = receivedAmountAdded.plus(lineAmount)

        const imeis = normalizedByItem.get(ri.itemId)
        if (imeis && imeis.length > 0) {
          // 逐台建档 + 逐台入库流水，便于按 IMEI 追溯
          for (const imei of imeis) {
            const serial = await tx.productSerialNumber.create({
              data: {
                imei,
                productId: item.productId,
                storeId: order.storeId,
                status: 'IN_STOCK',
                purchaseCost: item.unitCost.toString(),
                createdBy: auth.ctx.username,
              },
            })
            serialCreated++

            await applyMovement(tx, {
              storeId: order.storeId,
              productId: item.productId,
              quantity: 1,
              unitCost: item.unitCost.toString(),
              type: 'PURCHASE_IN',
              documentType: 'PURCHASE_ORDER',
              documentId: order.id,
              documentNo: order.orderNo,
              serialNumberId: serial.id,
              reason: data.notes || '采购入库（扫码）',
              operator: auth.ctx.username,
              operatorId: auth.ctx.userId,
            })
          }
        } else {
          await applyMovement(tx, {
            storeId: order.storeId,
            productId: item.productId,
            quantity: ri.quantity,
            unitCost: item.unitCost.toString(),
            type: 'PURCHASE_IN',
            documentType: 'PURCHASE_ORDER',
            documentId: order.id,
            documentNo: order.orderNo,
            reason: data.notes || '采购入库',
            operator: auth.ctx.username,
            operatorId: auth.ctx.userId,
          })
        }
      }

      // 刷新订单状态与已入库金额
      const allItems = await tx.purchaseItem.findMany({ where: { orderId: order.id } })
      const allReceived = allItems.every((i) => i.receivedQty >= i.quantity)
      const anyReceived = allItems.some((i) => i.receivedQty > 0)
      const orderStatus = allReceived ? 'RECEIVED' : anyReceived ? 'PARTIAL' : 'ORDERED'

      const current = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })
      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status: orderStatus,
          receivedAmount: toDbAmount(dec(current.receivedAmount.toString()).plus(receivedAmountAdded)),
        },
      })

      return {
        orderStatus,
        receivedAmountAdded: toDbAmount(receivedAmountAdded),
        itemCount: data.items.length,
        serialCreated,
      }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'PURCHASE_RECEIVED',
      module: '采购',
      targetType: 'purchase_order',
      targetId: order.id,
      detail: {
        orderNo: order.orderNo,
        itemCount: data.items.length,
        amount: result.receivedAmountAdded,
        serialCreated: result.serialCreated,
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof ImeiValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    // 并发写入时数据库唯一约束兜底
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return NextResponse.json({ error: 'IMEI 已存在，不能重复入库' }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '入库失败，事务已回滚' },
      { status: 500 },
    )
  }
}
