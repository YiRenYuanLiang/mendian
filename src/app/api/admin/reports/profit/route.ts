import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import { FINANCE_CATEGORY_NAMES } from '@/lib/finance'
import {
  addOrder,
  eachDay,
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
 * 利润分析：毛利 − 费用 = 经营净利（管理口径）。
 * 费用取 finance_transactions 中 category = EXPENSE 的支出，按业务日期归集。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr } = prep
  const scope = storeWhere(storeIds)

  const [orders, expenses, otherIncomes] = await Promise.all([
    fetchOrders({ storeIds, from, to }),
    fetchExpenses({ storeIds, from, to }),
    prisma.financeTransaction.findMany({
      where: {
        ...scope,
        direction: 'IN',
        category: 'OTHER_INCOME',
        transactionDate: { gte: from, lte: to },
      },
      select: { amount: true, storeId: true },
    }),
  ])

  const sales = emptySalesAggregate()
  for (const o of orders) addOrder(sales, o)

  const expenseTotal = expenses.reduce((acc, e) => acc.plus(dec(e.amount)), dec(0))
  const otherIncomeTotal = otherIncomes.reduce(
    (acc, r) => acc.plus(dec(r.amount.toString())),
    dec(0),
  )
  const netProfit = sales.grossProfit.plus(otherIncomeTotal).minus(expenseTotal)

  // 按日
  const daySales = new Map<string, ReturnType<typeof emptySalesAggregate>>()
  for (const o of orders) {
    const day = o.orderDate.toISOString().slice(0, 10)
    const a = daySales.get(day) ?? emptySalesAggregate()
    addOrder(a, o)
    daySales.set(day, a)
  }
  const dayExpense = new Map<string, ReturnType<typeof dec>>()
  for (const e of expenses) {
    const day = e.transactionDate.toISOString().slice(0, 10)
    dayExpense.set(day, (dayExpense.get(day) ?? dec(0)).plus(dec(e.amount)))
  }

  const trend = eachDay(from, to).map((day) => {
    const s = daySales.get(day) ?? emptySalesAggregate()
    const x = dayExpense.get(day) ?? dec(0)
    return {
      date: day,
      salesAmount: toDbAmount(s.salesAmount),
      grossProfit: toDbAmount(s.grossProfit),
      expense: toDbAmount(x),
      netProfit: toDbAmount(s.grossProfit.minus(x)),
    }
  })

  // 费用分类构成
  const byCategory = new Map<
    string,
    { name: string; amount: ReturnType<typeof dec>; count: number }
  >()
  for (const e of expenses) {
    const key = e.categoryId ?? `name:${e.categoryName}`
    const cur = byCategory.get(key) ?? {
      name: e.categoryName,
      amount: dec(0),
      count: 0,
    }
    cur.amount = cur.amount.plus(dec(e.amount))
    cur.count += 1
    byCategory.set(key, cur)
  }

  // 分门店
  const storeMap = new Map<
    string,
    {
      storeName: string
      sales: ReturnType<typeof emptySalesAggregate>
      expense: ReturnType<typeof dec>
    }
  >()
  for (const o of orders) {
    const cur = storeMap.get(o.storeId) ?? {
      storeName: o.storeName,
      sales: emptySalesAggregate(),
      expense: dec(0),
    }
    addOrder(cur.sales, o)
    storeMap.set(o.storeId, cur)
  }
  for (const e of expenses) {
    const cur = storeMap.get(e.storeId) ?? {
      storeName: e.storeName,
      sales: emptySalesAggregate(),
      expense: dec(0),
    }
    cur.expense = cur.expense.plus(dec(e.amount))
    storeMap.set(e.storeId, cur)
  }

  // 其他收入按门店
  const otherIncomeByStore = new Map<string, ReturnType<typeof dec>>()
  for (const r of otherIncomes) {
    otherIncomeByStore.set(
      r.storeId,
      (otherIncomeByStore.get(r.storeId) ?? dec(0)).plus(dec(r.amount.toString())),
    )
  }

  return NextResponse.json({
    period: { from: fromStr, to: toStr },
    sales: serializeSalesAggregate(sales),
    expense: {
      total: toDbAmount(expenseTotal),
      count: expenses.length,
      rate: rate(expenseTotal, sales.salesAmount),
    },
    otherIncome: {
      total: toDbAmount(otherIncomeTotal),
      count: otherIncomes.length,
      name: FINANCE_CATEGORY_NAMES.OTHER_INCOME ?? '其他收入',
    },
    netProfit: toDbAmount(netProfit),
    netMargin: rate(netProfit, sales.salesAmount),
    trend,
    byCategory: [...byCategory.entries()]
      .map(([key, c]) => ({
        key,
        name: c.name,
        amount: toDbAmount(c.amount),
        count: c.count,
        share: rate(c.amount, expenseTotal),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
    byStore: [...storeMap.entries()]
      .map(([storeId, s]) => {
        const other = otherIncomeByStore.get(storeId) ?? dec(0)
        const net = s.sales.grossProfit.plus(other).minus(s.expense)
        return {
          storeId,
          storeName: s.storeName,
          salesAmount: toDbAmount(s.sales.salesAmount),
          grossProfit: toDbAmount(s.sales.grossProfit),
          grossMargin: rate(s.sales.grossProfit, s.sales.salesAmount),
          expense: toDbAmount(s.expense),
          otherIncome: toDbAmount(other),
          netProfit: toDbAmount(net),
          netMargin: rate(net, s.sales.salesAmount),
        }
      })
      .sort((a, b) => Number(b.netProfit) - Number(a.netProfit)),
  })
}
