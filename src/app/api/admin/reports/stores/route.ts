import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  addOrder,
  emptySalesAggregate,
  fetchExpenses,
  fetchOrders,
  prepareReport,
  rate,
  serializeSalesAggregate,
  storeWhere,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/**
 * 门店对比：销售、毛利、费用、经营净利、库存、应收应付、待发提成。
 * 仅返回当前用户有权访问的门店。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr } = prep
  const scope = storeWhere(storeIds)

  const [
    stores,
    orders,
    expenses,
    inventoryRows,
    receivables,
    payables,
    commissions,
    employees,
  ] = await Promise.all([
    prisma.store.findMany({
      where: storeIds === null ? {} : { id: { in: storeIds } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    fetchOrders({ storeIds, from, to }),
    fetchExpenses({ storeIds, from, to }),
    prisma.inventory.findMany({
      where: { ...scope, quantity: { gt: 0 } },
      select: { storeId: true, quantity: true, totalCost: true },
    }),
    prisma.receivable.findMany({
      where: { ...scope, status: { in: ['OPEN', 'PARTIAL'] } },
      select: { storeId: true, amount: true, receivedAmount: true },
    }),
    prisma.payable.findMany({
      where: { ...scope, status: { in: ['OPEN', 'PARTIAL'] } },
      select: { storeId: true, amount: true, paidAmount: true },
    }),
    prisma.commissionRecord.findMany({
      where: { ...scope, status: 'PENDING' },
      select: { storeId: true, commissionAmount: true },
    }),
    prisma.employee.findMany({
      where: { ...scope, status: 'ACTIVE' },
      select: { storeId: true },
    }),
  ])

  type Row = {
    storeId: string
    storeName: string
    sales: ReturnType<typeof emptySalesAggregate>
    expense: ReturnType<typeof dec>
    inventoryQty: number
    inventoryCost: ReturnType<typeof dec>
    receivable: ReturnType<typeof dec>
    payable: ReturnType<typeof dec>
    commissionPending: ReturnType<typeof dec>
    employeeCount: number
  }

  const map = new Map<string, Row>()
  for (const s of stores) {
    map.set(s.id, {
      storeId: s.id,
      storeName: s.name,
      sales: emptySalesAggregate(),
      expense: dec(0),
      inventoryQty: 0,
      inventoryCost: dec(0),
      receivable: dec(0),
      payable: dec(0),
      commissionPending: dec(0),
      employeeCount: 0,
    })
  }

  for (const o of orders) {
    const row = map.get(o.storeId)
    if (row) addOrder(row.sales, o)
  }
  for (const e of expenses) {
    const row = map.get(e.storeId)
    if (row) row.expense = row.expense.plus(dec(e.amount))
  }
  for (const i of inventoryRows) {
    const row = map.get(i.storeId)
    if (!row) continue
    row.inventoryQty += i.quantity
    row.inventoryCost = row.inventoryCost.plus(dec(i.totalCost.toString()))
  }
  for (const r of receivables) {
    const row = map.get(r.storeId)
    if (row) {
      row.receivable = row.receivable.plus(
        dec(r.amount.toString()).minus(dec(r.receivedAmount.toString())),
      )
    }
  }
  for (const p of payables) {
    const row = map.get(p.storeId)
    if (row) {
      row.payable = row.payable.plus(
        dec(p.amount.toString()).minus(dec(p.paidAmount.toString())),
      )
    }
  }
  for (const c of commissions) {
    const row = map.get(c.storeId)
    if (row) row.commissionPending = row.commissionPending.plus(dec(c.commissionAmount.toString()))
  }
  for (const e of employees) {
    const row = map.get(e.storeId)
    if (row) row.employeeCount += 1
  }

  const rows = [...map.values()].map((r) => {
    const net = r.sales.grossProfit.minus(r.expense)
    return {
      storeId: r.storeId,
      storeName: r.storeName,
      ...serializeSalesAggregate(r.sales),
      expense: toDbAmount(r.expense),
      netProfit: toDbAmount(net),
      netMargin: rate(net, r.sales.salesAmount),
      inventoryQuantity: r.inventoryQty,
      inventoryCost: toDbAmount(r.inventoryCost),
      receivableOutstanding: toDbAmount(r.receivable),
      payableOutstanding: toDbAmount(r.payable),
      commissionPending: toDbAmount(r.commissionPending),
      employeeCount: r.employeeCount,
      salesPerEmployee:
        r.employeeCount > 0
          ? toDbAmount(r.sales.salesAmount.div(r.employeeCount))
          : '0.00',
    }
  })

  const total = emptySalesAggregate()
  for (const o of orders) addOrder(total, o)
  const totalExpense = expenses.reduce((acc, e) => acc.plus(dec(e.amount)), dec(0))

  return NextResponse.json({
    period: { from: fromStr, to: toStr },
    total: {
      ...serializeSalesAggregate(total),
      expense: toDbAmount(totalExpense),
      netProfit: toDbAmount(total.grossProfit.minus(totalExpense)),
    },
    rows: rows.sort((a, b) => Number(b.salesAmount) - Number(a.salesAmount)),
  })
}
