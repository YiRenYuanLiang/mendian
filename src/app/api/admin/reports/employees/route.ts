import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  addOrder,
  emptySalesAggregate,
  fetchOrders,
  prepareReport,
  rate,
  serializeSalesAggregate,
  storeWhere,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/**
 * 员工业绩排行：销售额、毛利、客单价、提成（待发 / 已发）。
 * 提成口径取 commission_records（已冲销的记录不计入）。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr } = prep
  const scope = storeWhere(storeIds)

  const [orders, commissions] = await Promise.all([
    fetchOrders({ storeIds, from, to }),
    prisma.commissionRecord.findMany({
      where: {
        ...scope,
        status: { not: 'CANCELLED' },
        createdAt: { gte: from, lte: to },
      },
      select: {
        employeeId: true,
        commissionAmount: true,
        status: true,
        employee: { select: { name: true, store: { select: { name: true } } } },
      },
    }),
  ])

  const byEmployee = new Map<
    string,
    {
      name: string
      storeName: string
      agg: ReturnType<typeof emptySalesAggregate>
      commissionPending: ReturnType<typeof dec>
      commissionSettled: ReturnType<typeof dec>
    }
  >()

  for (const o of orders) {
    if (!o.salespersonId) continue
    const cur = byEmployee.get(o.salespersonId) ?? {
      name: o.salespersonName ?? '未知',
      storeName: o.storeName,
      agg: emptySalesAggregate(),
      commissionPending: dec(0),
      commissionSettled: dec(0),
    }
    addOrder(cur.agg, o)
    byEmployee.set(o.salespersonId, cur)
  }

  for (const c of commissions) {
    const cur = byEmployee.get(c.employeeId) ?? {
      name: c.employee.name,
      storeName: c.employee.store.name,
      agg: emptySalesAggregate(),
      commissionPending: dec(0),
      commissionSettled: dec(0),
    }
    const amount = dec(c.commissionAmount.toString())
    if (c.status === 'SETTLED') cur.commissionSettled = cur.commissionSettled.plus(amount)
    else cur.commissionPending = cur.commissionPending.plus(amount)
    byEmployee.set(c.employeeId, cur)
  }

  const total = emptySalesAggregate()
  for (const o of orders) addOrder(total, o)

  const rows = [...byEmployee.entries()]
    .map(([employeeId, e]) => ({
      employeeId,
      name: e.name,
      storeName: e.storeName,
      ...serializeSalesAggregate(e.agg),
      commissionPending: toDbAmount(e.commissionPending),
      commissionSettled: toDbAmount(e.commissionSettled),
      commissionTotal: toDbAmount(e.commissionPending.plus(e.commissionSettled)),
      salesShare: rate(e.agg.salesAmount, total.salesAmount),
    }))
    .sort((a, b) => Number(b.salesAmount) - Number(a.salesAmount))

  return NextResponse.json({
    period: { from: fromStr, to: toStr },
    total: serializeSalesAggregate(total),
    rows,
    unassigned: {
      orderCount: orders.filter((o) => !o.salespersonId).length,
      salesAmount: toDbAmount(
        orders
          .filter((o) => !o.salespersonId)
          .reduce((acc, o) => acc.plus(dec(o.totalAmount)), dec(0)),
      ),
    },
  })
}
