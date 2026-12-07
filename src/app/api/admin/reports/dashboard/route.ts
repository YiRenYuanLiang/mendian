import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  addOrder,
  eachDay,
  emptySalesAggregate,
  endOfDay,
  fetchExpenses,
  fetchOrders,
  firstDayOfMonthStr,
  formatDate,
  growthRate,
  prepareReport,
  rate,
  serializeSalesAggregate,
  startOfToday,
  storeWhere,
  todayStr,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/**
 * 驾驶舱：今日 / 昨日 / 本月 / 上月关键指标 + 近 30 天趋势 + 待办预警。
 * 门店范围由服务端强制注入。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds } = prep
  const scope = storeWhere(storeIds)

  const today = startOfToday()
  const yesterday = new Date(today.getTime() - 86400000)
  const monthStart = new Date(`${firstDayOfMonthStr()}T00:00:00`)
  const lastMonthEnd = new Date(monthStart.getTime() - 1)
  const lastMonthStart = new Date(
    `${lastMonthEnd.getFullYear()}-${String(lastMonthEnd.getMonth() + 1).padStart(2, '0')}-01T00:00:00`,
  )
  const trendFrom = new Date(today.getTime() - 29 * 86400000)

  const [
    todayOrders,
    yesterdayOrders,
    monthOrders,
    lastMonthOrders,
    trendOrders,
    monthExpenses,
    accounts,
    receivables,
    payables,
    pendingCommissions,
    inventoryRows,
    lowStockRows,
  ] = await Promise.all([
    fetchOrders({ storeIds, from: today, to: endOfDay(today) }),
    fetchOrders({ storeIds, from: yesterday, to: endOfDay(yesterday) }),
    fetchOrders({ storeIds, from: monthStart, to: endOfDay(today) }),
    fetchOrders({ storeIds, from: lastMonthStart, to: lastMonthEnd }),
    fetchOrders({ storeIds, from: trendFrom, to: endOfDay(today) }),
    fetchExpenses({ storeIds, from: monthStart, to: endOfDay(today) }),
    prisma.financeAccount.findMany({
      where: { ...scope, status: 'ACTIVE' },
      select: { balance: true, store: { select: { name: true } } },
    }),
    prisma.receivable.findMany({
      where: { ...scope, status: { in: ['OPEN', 'PARTIAL'] } },
      select: { amount: true, receivedAmount: true, dueDate: true },
    }),
    prisma.payable.findMany({
      where: { ...scope, status: { in: ['OPEN', 'PARTIAL'] } },
      select: { amount: true, paidAmount: true, dueDate: true },
    }),
    prisma.commissionRecord.findMany({
      where: { ...scope, status: 'PENDING' },
      select: { commissionAmount: true },
    }),
    prisma.inventory.findMany({
      where: { ...scope, quantity: { gt: 0 } },
      select: {
        quantity: true,
        totalCost: true,
        product: { select: { category: { select: { name: true } } } },
      },
    }),
    prisma.inventory.findMany({
      where: { ...scope, quantity: { lte: 2 } },
      select: {
        quantity: true,
        product: { select: { name: true, sku: true } },
        store: { select: { name: true } },
      },
      orderBy: { quantity: 'asc' },
      take: 20,
    }),
  ])

  const agg = (rows: Awaited<ReturnType<typeof fetchOrders>>) => {
    const a = emptySalesAggregate()
    for (const o of rows) addOrder(a, o)
    return a
  }

  const todayAgg = agg(todayOrders)
  const yesterdayAgg = agg(yesterdayOrders)
  const monthAgg = agg(monthOrders)
  const lastMonthAgg = agg(lastMonthOrders)

  const monthExpense = monthExpenses.reduce((acc, e) => acc.plus(dec(e.amount)), dec(0))
  const netProfit = monthAgg.grossProfit.minus(monthExpense)

  // 近 30 天趋势（补齐缺失日）
  const trendMap = new Map<string, ReturnType<typeof emptySalesAggregate>>()
  for (const o of trendOrders) {
    const day = o.orderDate.toISOString().slice(0, 10)
    const a = trendMap.get(day) ?? emptySalesAggregate()
    addOrder(a, o)
    trendMap.set(day, a)
  }
  const trend = eachDay(trendFrom, today).map((day) => {
    const a = trendMap.get(day) ?? emptySalesAggregate()
    return {
      date: day,
      orderCount: a.orderCount,
      salesAmount: toDbAmount(a.salesAmount),
      grossProfit: toDbAmount(a.grossProfit),
    }
  })

  const accountBalance = accounts.reduce((acc, a) => acc.plus(dec(a.balance.toString())), dec(0))

  const receivableOutstanding = receivables.reduce(
    (acc, r) => acc.plus(dec(r.amount.toString()).minus(dec(r.receivedAmount.toString()))),
    dec(0),
  )
  const payableOutstanding = payables.reduce(
    (acc, p) => acc.plus(dec(p.amount.toString()).minus(dec(p.paidAmount.toString()))),
    dec(0),
  )
  const now = new Date()
  const overdueReceivables = receivables.filter(
    (r) => r.dueDate && r.dueDate.getTime() < now.getTime(),
  ).length
  const overduePayables = payables.filter(
    (p) => p.dueDate && p.dueDate.getTime() < now.getTime(),
  ).length

  const pendingCommission = pendingCommissions.reduce(
    (acc, c) => acc.plus(dec(c.commissionAmount.toString())),
    dec(0),
  )

  const inventoryCost = inventoryRows.reduce(
    (acc, r) => acc.plus(dec(r.totalCost.toString())),
    dec(0),
  )
  const inventoryQty = inventoryRows.reduce((acc, r) => acc + r.quantity, 0)

  const inventoryByCategory = new Map<string, { quantity: number; cost: ReturnType<typeof dec> }>()
  for (const r of inventoryRows) {
    const name = r.product.category.name
    const cur = inventoryByCategory.get(name) ?? { quantity: 0, cost: dec(0) }
    cur.quantity += r.quantity
    cur.cost = cur.cost.plus(dec(r.totalCost.toString()))
    inventoryByCategory.set(name, cur)
  }

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    date: todayStr(),
    today: {
      ...serializeSalesAggregate(todayAgg),
      growthVsYesterday: {
        salesAmount: growthRate(todayAgg.salesAmount, yesterdayAgg.salesAmount),
        orderCount:
          yesterdayAgg.orderCount > 0
            ? (((todayAgg.orderCount - yesterdayAgg.orderCount) / yesterdayAgg.orderCount) * 100).toFixed(2)
            : null,
      },
    },
    yesterday: serializeSalesAggregate(yesterdayAgg),
    month: {
      ...serializeSalesAggregate(monthAgg),
      expense: toDbAmount(monthExpense),
      netProfit: toDbAmount(netProfit),
      netMargin: rate(netProfit, monthAgg.salesAmount),
      expenseRate: rate(monthExpense, monthAgg.salesAmount),
      growthVsLastMonth: {
        salesAmount: growthRate(monthAgg.salesAmount, lastMonthAgg.salesAmount),
        grossProfit: growthRate(monthAgg.grossProfit, lastMonthAgg.grossProfit),
      },
    },
    lastMonth: serializeSalesAggregate(lastMonthAgg),
    trend,
    finance: {
      accountBalance: toDbAmount(accountBalance),
      accountCount: accounts.length,
      receivableOutstanding: toDbAmount(receivableOutstanding),
      receivableCount: receivables.length,
      overdueReceivables,
      payableOutstanding: toDbAmount(payableOutstanding),
      payableCount: payables.length,
      overduePayables,
      pendingCommission: toDbAmount(pendingCommission),
      pendingCommissionCount: pendingCommissions.length,
    },
    inventory: {
      totalCost: toDbAmount(inventoryCost),
      totalQuantity: inventoryQty,
      skuCount: inventoryRows.length,
      byCategory: [...inventoryByCategory.entries()]
        .map(([name, v]) => ({
          name,
          quantity: v.quantity,
          cost: toDbAmount(v.cost),
          share: rate(v.cost, inventoryCost),
        }))
        .sort((a, b) => Number(b.cost) - Number(a.cost)),
      lowStock: lowStockRows.map((r) => ({
        storeName: r.store.name,
        productName: r.product.name,
        sku: r.product.sku,
        quantity: r.quantity,
      })),
    },
    period: { monthStart: formatDate(monthStart), today: todayStr() },
  })
}
