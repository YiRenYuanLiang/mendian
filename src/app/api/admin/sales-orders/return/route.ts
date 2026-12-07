import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  applyAccountMovement,
  InsufficientBalanceError,
  toDateOnly,
} from '@/lib/finance'
import { applyMovement, InsufficientStockError, nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'
import { accountTypeForMethod } from '@/lib/sales'

export const dynamic = 'force-dynamic'

const refundSchema = z.object({
  method: z.enum(['CASH', 'WECHAT', 'ALIPAY', 'BANK_CARD', 'OTHER']),
  amount: amountSchema,
  referenceNo: z.string().trim().max(100).optional(),
})

const returnSchema = z.object({
  orderId: z.string().uuid('请选择销售单'),
  returnDate: z.string().min(1, '请选择退货日期'),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        quantity: z.number().int().positive('退货数量必须为正整数'),
        /**
         * 单行验收结果：PASS 可入库 | FAIL 不可入库。
         * 不传则默认 PASS（兼容原有直接退货流程）。
         */
        inspectionResult: z.enum(['PASS', 'FAIL']).optional(),
        /** 二手机复检后的状态：IN_STOCK 可再售 | DISABLED 报废 */
        restoredStatus: z.enum(['IN_STOCK', 'DISABLED']).optional(),
        notes: z.string().trim().max(200).optional(),
      }),
    )
    .min(1, '至少选择一个退货明细'),
  refundPayments: z.array(refundSchema).min(1, '至少登记一笔退款'),
  reason: z.string().trim().max(300).optional(),
  inspectionNotes: z.string().trim().max(300).optional(),
})

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('sale.write')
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

  const returnDate = new Date(data.returnDate)
  if (Number.isNaN(returnDate.getTime())) {
    return NextResponse.json({ error: '退货日期格式错误' }, { status: 400 })
  }

  const order = await prisma.salesOrder.findUnique({
    where: { id: data.orderId },
    include: { items: true },
  })
  if (!order) return NextResponse.json({ error: '销售单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权操作该门店单据' }, { status: 403 })
  }
  if (!['COMPLETED', 'PARTIAL_PAID', 'PARTIAL_REFUNDED'].includes(order.status)) {
    return NextResponse.json({ error: '该销售单状态不允许退货' }, { status: 409 })
  }

  const itemMap = new Map(order.items.map((i) => [i.id, i]))
  const seen = new Set<string>()
  for (const ri of data.items) {
    if (seen.has(ri.orderItemId)) {
      return NextResponse.json({ error: '同一明细不能重复退货' }, { status: 400 })
    }
    seen.add(ri.orderItemId)
    const item = itemMap.get(ri.orderItemId)
    if (!item) {
      return NextResponse.json({ error: '退货明细不属于该销售单' }, { status: 400 })
    }
    const remaining = item.quantity - item.refundedQty
    if (ri.quantity > remaining) {
      return NextResponse.json(
        { error: `退货数量超过可退数量（剩余 ${remaining}）` },
        { status: 400 },
      )
    }
    // 二手机退货必须经过验收：没给验收结果就不让退，
    // 否则一台换过主板的机器可能被直接放回可售库存。
    if (item.serialNumberId && !ri.inspectionResult) {
      return NextResponse.json(
        { error: '二手机退货必须填写验机结果（通过/不通过）并复检 IMEI' },
        { status: 400 },
      )
    }
  }

  // 退款金额：按原行实收单价折算
  let refundTotal = dec(0)
  const lines = data.items.map((ri) => {
    const item = itemMap.get(ri.orderItemId)!
    const unitNet = dec(item.amount.toString()).div(item.quantity)
    const lineRefund = unitNet.times(ri.quantity).toDecimalPlaces(2)
    refundTotal = refundTotal.plus(lineRefund)
    return { ri, item, lineRefund, unitNet }
  })

  const refundPaid = data.refundPayments.reduce((acc, p) => acc.plus(dec(p.amount)), dec(0))
  if (!refundPaid.equals(refundTotal)) {
    return NextResponse.json(
      { error: `退款金额 ${toDbAmount(refundPaid)} 与应退金额 ${toDbAmount(refundTotal)} 不一致` },
      { status: 400 },
    )
  }

  // 有欠款的单：退款不能超过实际收到的钱。
  // 否则会出现「货退了、钱没收到、还倒贴现金」的账面亏空。
  const netPaid = dec(order.paidAmount.toString()).minus(dec(order.refundedAmount.toString()))
  if (refundTotal.gt(netPaid)) {
    return NextResponse.json(
      {
        error: `应退金额 ${toDbAmount(refundTotal)} 超过该单实际已收 ${toDbAmount(netPaid)}（应收 ${order.totalAmount.toFixed(2)}，未收部分请先在应收模块处理）`,
      },
      { status: 400 },
    )
  }

  let returnId = ''
  let returnNo = ''
  try {
    await prisma.$transaction(async (tx) => {
      returnNo = await nextDocNo(tx, 'TH')

      const ret = await tx.salesReturn.create({
        data: {
          returnNo,
          orderId: order.id,
          storeId: order.storeId,
          status: 'COMPLETED',
          returnDate,
          reason: data.reason || null,
          inspectionNotes: data.inspectionNotes || null,
          inspectedBy: auth.ctx.username,
          inspectedAt: new Date(),
          createdBy: auth.ctx.username,
        },
      })
      returnId = ret.id

      let costTotal = dec(0)

      for (const line of lines) {
        const { ri, item } = line
        const afterRefunded = item.refundedQty + ri.quantity
        // 验收不通过：照常退款，但不重新入库（避免次品流回可售库存）
        const passed = (ri.inspectionResult ?? 'PASS') === 'PASS'

        await tx.salesItem.update({
          where: { id: item.id },
          data: { refundedQty: afterRefunded },
        })

        // 库存回增（按原出库成本），写入 SALE_RETURN 流水
        const unitCost = dec(item.unitCost.toString())
        const lineCost = unitCost.times(ri.quantity)
        costTotal = costTotal.plus(lineCost)

        if (passed) {
          await applyMovement(tx, {
            storeId: order.storeId,
            productId: item.productId,
            serialNumberId: item.serialNumberId,
            quantity: ri.quantity,
            unitCost: unitCost.toFixed(4),
            type: 'SALE_RETURN',
            documentType: 'SALES_ORDER',
            documentId: order.id,
            documentNo: returnNo,
            reason: data.reason || '销售退货',
            operator: auth.ctx.username,
            operatorId: auth.ctx.userId,
          })
        }

        // 单台设备退回：二手机按复检结果处置
        if (item.serialNumberId) {
          // 复检未通过 → 报废；通过 → 回到在库可再售
          const restored =
            !passed ? 'DISABLED' : (ri.restoredStatus ?? 'IN_STOCK')
          await tx.productSerialNumber.update({
            where: { id: item.serialNumberId },
            data: { status: restored },
          })
        }

        await tx.salesReturnItem.create({
          data: {
            returnId: ret.id,
            orderItemId: item.id,
            productId: item.productId,
            serialNumberId: item.serialNumberId,
            quantity: ri.quantity,
            amount: toDbAmount(line.lineRefund),
            unitCost: unitCost.toFixed(4),
            costAmount: toDbAmount(lineCost),
            inspectionResult: ri.inspectionResult ?? 'PASS',
            restoredStatus: item.serialNumberId
              ? !passed
                ? 'DISABLED'
                : (ri.restoredStatus ?? 'IN_STOCK')
              : null,
            notes: ri.notes || null,
          },
        })

        // 提成冲销：整行退完则作废，部分退货按比例冲减
        const commissions = await tx.commissionRecord.findMany({
          where: { orderItemId: item.id, status: 'PENDING' },
        })
        for (const c of commissions) {
          if (afterRefunded >= item.quantity) {
            await tx.commissionRecord.update({
              where: { id: c.id },
              data: {
                status: 'CANCELLED',
                notes: `销售退货整行冲销（${returnNo}）`,
              },
            })
          } else {
            const remainRatio = dec(item.quantity - afterRefunded).div(item.quantity)
            await tx.commissionRecord.update({
              where: { id: c.id },
              data: {
                baseAmount: toDbAmount(dec(c.baseAmount.toString()).times(remainRatio)),
                commissionAmount: toDbAmount(
                  dec(c.commissionAmount.toString()).times(remainRatio),
                ),
                notes: `销售退货部分冲减（${returnNo}，退 ${ri.quantity}）`,
              },
            })
          }
        }
      }

      // 退款：写收款记录（REFUND）+ 财务流水（OUT），统一走 applyAccountMovement
      for (const p of data.refundPayments) {
        const accountType = accountTypeForMethod(p.method)
        const account = await tx.financeAccount.findFirst({
          where: { storeId: order.storeId, type: accountType, status: 'ACTIVE' },
        })
        if (!account) {
          throw new Error(`门店未配置可用的${accountType}资金账户`)
        }
        await applyAccountMovement(tx, {
          storeId: order.storeId,
          accountId: account.id,
          direction: 'OUT',
          amount: p.amount,
          category: 'SALE_REFUND',
          documentType: 'SALES_RETURN',
          documentId: ret.id,
          documentNo: returnNo,
          transactionDate: toDateOnly(returnDate),
          notes: `销售退款（${p.method}）`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        await tx.salesPayment.create({
          data: {
            orderId: order.id,
            returnId: ret.id,
            type: 'REFUND',
            method: p.method,
            amount: p.amount,
            accountId: account.id,
            referenceNo: p.referenceNo || null,
            createdBy: auth.ctx.username,
          },
        })
      }

      // 回写退货单与订单汇总
      await tx.salesReturn.update({
        where: { id: ret.id },
        data: {
          totalAmount: toDbAmount(refundTotal),
          costAmount: toDbAmount(costTotal),
        },
      })

      const allItems = await tx.salesItem.findMany({ where: { orderId: order.id } })
      const allRefunded = allItems.every((i) => i.refundedQty >= i.quantity)
      const current = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id } })
      const newRefunded = dec(current.refundedAmount.toString()).plus(refundTotal)
      const newCost = dec(current.costAmount.toString()).minus(costTotal)
      const newTotal = dec(current.totalAmount.toString()).minus(refundTotal)

      await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status: allRefunded ? 'REFUNDED' : 'PARTIAL_REFUNDED',
          refundedAmount: toDbAmount(newRefunded),
          totalAmount: toDbAmount(newTotal),
          costAmount: toDbAmount(newCost),
          grossProfit: toDbAmount(newTotal.minus(newCost)),
        },
      })
    })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '退货失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'SALES_RETURN_CREATED',
    module: '销售',
    targetType: 'sales_return',
    targetId: returnId,
    detail: {
      returnNo,
      orderNo: order.orderNo,
      itemCount: data.items.length,
      refundAmount: toDbAmount(refundTotal),
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({
    ok: true,
    id: returnId,
    returnNo,
    refundAmount: toDbAmount(refundTotal),
  })
}
