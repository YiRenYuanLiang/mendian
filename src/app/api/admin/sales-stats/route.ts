import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import { PAYMENT_METHOD_NAMES } from '@/lib/sales'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = {
    ...storeScopeFilter(auth.ctx),
    status: { not: 'CANCELLED' },
  }
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (from || to) {
    where.orderDate = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    }
  }

  const orders = await prisma.salesOrder.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      salesperson: { select: { id: true, name: true } },
      payments: true,
      commissions: true,
    },
    orderBy: { orderDate: 'desc' },
    take: 2000,
  })

  const total = {
    orderCount: orders.length,
    salesAmount: dec(0),
    costAmount: dec(0),
    grossProfit: dec(0),
    refundAmount: dec(0),
  }

  const byStore = new Map<
    string,
    { storeName: string; orderCount: number; salesAmount: ReturnType<typeof dec>; grossProfit: ReturnType<typeof dec> }
  >()
  const byMethod = new Map<string, ReturnType<typeof dec>>()
  const bySalesperson = new Map<
    string,
    {
      name: string
      orderCount: number
      salesAmount: ReturnType<typeof dec>
      grossProfit: ReturnType<typeof dec>
      commission: ReturnType<typeof dec>
    }
  >()

  for (const o of orders) {
    const amount = dec(o.totalAmount.toString())
    const cost = dec(o.costAmount.toString())
    const profit = dec(o.grossProfit.toString())
    const refund = dec(o.refundedAmount.toString())

    total.salesAmount = total.salesAmount.plus(amount)
    total.costAmount = total.costAmount.plus(cost)
    total.grossProfit = total.grossProfit.plus(profit)
    total.refundAmount = total.refundAmount.plus(refund)

    const st = byStore.get(o.storeId) ?? {
      storeName: o.store.name,
      orderCount: 0,
      salesAmount: dec(0),
      grossProfit: dec(0),
    }
    st.orderCount += 1
    st.salesAmount = st.salesAmount.plus(amount)
    st.grossProfit = st.grossProfit.plus(profit)
    byStore.set(o.storeId, st)

    for (const p of o.payments) {
      const sign = p.type === 'REFUND' ? -1 : 1
      const cur = byMethod.get(p.method) ?? dec(0)
      byMethod.set(p.method, cur.plus(dec(p.amount.toString()).times(sign)))
    }

    if (o.salesperson) {
      const sp = bySalesperson.get(o.salesperson.id) ?? {
        name: o.salesperson.name,
        orderCount: 0,
        salesAmount: dec(0),
        grossProfit: dec(0),
        commission: dec(0),
      }
      sp.orderCount += 1
      sp.salesAmount = sp.salesAmount.plus(amount)
      sp.grossProfit = sp.grossProfit.plus(profit)
      for (const c of o.commissions) {
        if (c.status !== 'CANCELLED') {
          sp.commission = sp.commission.plus(dec(c.commissionAmount.toString()))
        }
      }
      bySalesperson.set(o.salesperson.id, sp)
    }
  }

  return NextResponse.json({
    total: {
      orderCount: total.orderCount,
      salesAmount: toDbAmount(total.salesAmount),
      costAmount: toDbAmount(total.costAmount),
      grossProfit: toDbAmount(total.grossProfit),
      refundAmount: toDbAmount(total.refundAmount),
      grossMargin:
        total.salesAmount.gt(0)
          ? total.grossProfit.div(total.salesAmount).times(100).toDecimalPlaces(2).toFixed(2)
          : '0.00',
    },
    byStore: [...byStore.entries()].map(([storeId, s]) => ({
      storeId,
      storeName: s.storeName,
      orderCount: s.orderCount,
      salesAmount: toDbAmount(s.salesAmount),
      grossProfit: toDbAmount(s.grossProfit),
    })),
    byMethod: [...byMethod.entries()].map(([method, amount]) => ({
      method,
      methodName: PAYMENT_METHOD_NAMES[method] ?? method,
      amount: toDbAmount(amount),
    })),
    bySalesperson: [...bySalesperson.entries()].map(([employeeId, s]) => ({
      employeeId,
      name: s.name,
      orderCount: s.orderCount,
      salesAmount: toDbAmount(s.salesAmount),
      grossProfit: toDbAmount(s.grossProfit),
      commission: toDbAmount(s.commission),
    })),
  })
}
