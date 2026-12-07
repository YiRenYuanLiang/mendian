import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import { PAYMENT_METHOD_NAMES } from '@/lib/sales'
import {
  addOrder,
  eachDay,
  emptySalesAggregate,
  fetchExpenses,
  fetchOrders,
  growthRate,
  prepareReport,
  rate,
  serializeSalesAggregate,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/**
 * 销售报表：趋势 + 门店 / 品类 / 商品 / 支付方式 / 销售员多维汇总。
 * 口径：净销售额已扣退货；订单排除作废单；
 * 经营利润 = 毛利 - EXPENSE 费用（与利润分析/门店对比/看板统一），提成为待发负债不重复扣减。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr } = prep

  const [orders, expenses] = await Promise.all([
    fetchOrders({ storeIds, from, to }),
    fetchExpenses({ storeIds, from, to }),
  ])
  const orderIds = orders.map((o) => o.id)

  // 【性能修复】把可能上万条的 orderIds 切成 500 一批，
  // 避免单个 IN (...) 查询过大导致的 SQL 语句膨胀与数据库参数上限问题。
  const ID_BATCH = 500
  const chunks: string[][] = []
  for (let i = 0; i < orderIds.length; i += ID_BATCH) {
    chunks.push(orderIds.slice(i, i + ID_BATCH))
  }

  const itemChunks = await Promise.all(
    chunks.map((ids) =>
      prisma.salesItem.findMany({
        where: { orderId: { in: ids } },
        select: {
          id: true,
          orderId: true,
          productId: true,
          quantity: true,
          refundedQty: true,
          amount: true,
          costAmount: true,
          grossProfit: true,
          businessType: true,
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              categoryId: true,
              category: { select: { name: true, code: true } },
            },
          },
        },
      }),
    ),
  )
  const paymentChunks = await Promise.all(
    chunks.map((ids) =>
      prisma.salesPayment.findMany({
        where: { orderId: { in: ids } },
        select: { orderId: true, type: true, method: true, amount: true },
      }),
    ),
  )
  const commissionChunks = await Promise.all(
    chunks.map((ids) =>
      prisma.commissionRecord.findMany({
        where: { orderId: { in: ids }, status: { not: 'CANCELLED' } },
        select: { orderId: true, employeeId: true, commissionAmount: true },
      }),
    ),
  )
  const items = itemChunks.flat()
  const payments = paymentChunks.flat()
  const commissions = commissionChunks.flat()

  /**
   * 行金额不含整单折扣（整单折扣只记在订单上），因此按订单把整单折扣与退货
   * 一并按比例分摊到各行，保证「品类 / 商品合计 = 订单净销售额」。
   */
  const lineNet = new Map<string, { amount: ReturnType<typeof dec>; cost: ReturnType<typeof dec> }>()
  const orderLineSum = new Map<string, { amount: ReturnType<typeof dec>; cost: ReturnType<typeof dec> }>()
  for (const it of items) {
    const netQty = it.quantity - it.refundedQty
    if (netQty <= 0) continue
    const ratio = dec(netQty).div(it.quantity)
    const amount = dec(it.amount.toString()).times(ratio)
    const cost = dec(it.costAmount.toString()).times(ratio)
    lineNet.set(it.orderId + '|' + it.productId + '|' + it.id, { amount, cost })
    const sum = orderLineSum.get(it.orderId) ?? { amount: dec(0), cost: dec(0) }
    sum.amount = sum.amount.plus(amount)
    sum.cost = sum.cost.plus(cost)
    orderLineSum.set(it.orderId, sum)
  }

  const orderTotals = new Map(orders.map((o) => [o.id, o]))
  const orderFactor = new Map<string, { amount: ReturnType<typeof dec>; cost: ReturnType<typeof dec> }>()
  for (const [orderId, sum] of orderLineSum) {
    const o = orderTotals.get(orderId)
    if (!o) continue
    orderFactor.set(orderId, {
      amount: sum.amount.isZero() ? dec(1) : dec(o.totalAmount).div(sum.amount),
      cost: sum.cost.isZero() ? dec(1) : dec(o.costAmount).div(sum.cost),
    })
  }

  const orderStore = new Map(orders.map((o) => [o.id, o.storeId]))

  // 汇总
  const total = emptySalesAggregate()
  const byDay = new Map<string, ReturnType<typeof emptySalesAggregate>>()
  const byStore = new Map<
    string,
    { storeName: string; agg: ReturnType<typeof emptySalesAggregate>; expense: ReturnType<typeof dec> }
  >()
  const bySalesperson = new Map<
    string,
    { name: string; agg: ReturnType<typeof emptySalesAggregate> }
  >()

  for (const o of orders) {
    addOrder(total, o)
    const day = o.orderDate.toISOString().slice(0, 10)
    const d = byDay.get(day) ?? emptySalesAggregate()
    addOrder(d, o)
    byDay.set(day, d)

    const st = byStore.get(o.storeId) ?? {
      storeName: o.storeName,
      agg: emptySalesAggregate(),
      expense: dec(0),
    }
    addOrder(st.agg, o)
    byStore.set(o.storeId, st)

    if (o.salespersonId) {
      const sp = bySalesperson.get(o.salespersonId) ?? {
        name: o.salespersonName ?? '未知',
        agg: emptySalesAggregate(),
      }
      addOrder(sp.agg, o)
      bySalesperson.set(o.salespersonId, sp)
    }
  }

  // 商品 / 品类（按净数量与净金额）
  const byProduct = new Map<
    string,
    {
      name: string
      sku: string
      categoryName: string
      quantity: number
      amount: ReturnType<typeof dec>
      costAmount: ReturnType<typeof dec>
      grossProfit: ReturnType<typeof dec>
    }
  >()
  const byCategory = new Map<
    string,
    {
      name: string
      quantity: number
      amount: ReturnType<typeof dec>
      grossProfit: ReturnType<typeof dec>
    }
  >()

  for (const it of items) {
    const netQty = it.quantity - it.refundedQty
    if (netQty <= 0) continue
    const net = lineNet.get(it.orderId + '|' + it.productId + '|' + it.id)
    if (!net) continue
    const factor = orderFactor.get(it.orderId) ?? { amount: dec(1), cost: dec(1) }
    const netAmount = net.amount.times(factor.amount)
    const netCost = net.cost.times(factor.cost)
    const netProfit = netAmount.minus(netCost)

    const p = byProduct.get(it.productId) ?? {
      name: it.product.name,
      sku: it.product.sku,
      categoryName: it.product.category.name,
      quantity: 0,
      amount: dec(0),
      costAmount: dec(0),
      grossProfit: dec(0),
    }
    p.quantity += netQty
    p.amount = p.amount.plus(netAmount)
    p.costAmount = p.costAmount.plus(netCost)
    p.grossProfit = p.grossProfit.plus(netProfit)
    byProduct.set(it.productId, p)

    const c = byCategory.get(it.product.categoryId) ?? {
      name: it.product.category.name,
      quantity: 0,
      amount: dec(0),
      grossProfit: dec(0),
    }
    c.quantity += netQty
    c.amount = c.amount.plus(netAmount)
    c.grossProfit = c.grossProfit.plus(netProfit)
    byCategory.set(it.product.categoryId, c)
  }

  // 支付方式（收款为正，退款为负）
  const byMethod = new Map<string, ReturnType<typeof dec>>()
  for (const p of payments) {
    if (!orderStore.has(p.orderId)) continue
    const sign = p.type === 'REFUND' ? -1 : 1
    byMethod.set(p.method, (byMethod.get(p.method) ?? dec(0)).plus(dec(p.amount.toString()).times(sign)))
  }

  /**
   * 收款 / 优惠 / 提成 / 费用汇总。
   * 口径：实收取订单 paidAmount（组合收款之和），未收 = 应收 - 实收；
   * 优惠只取商品折扣，不含旧机抵扣（那是收购成本，不是折扣）；
   * 费用取 finance_transactions 中 category = EXPENSE 的支出（房租/工资/水电等），按业务日期归集；
   * 经营利润 = 毛利 - 费用，与利润分析 / 门店对比 / 经营看板口径一致；
   * 提成为待发负债（commissionRecord），发放时才计入工资费用，故此处不重复扣减。
   */
  const totalPaid = orders.reduce((a, o) => a.plus(dec(o.paidAmount)), dec(0))
  const totalDiscount = orders.reduce((a, o) => a.plus(dec(o.discountAmount)), dec(0))
  const totalUnpaid = orders.reduce(
    (a, o) => a.plus(dec(o.totalAmount).minus(dec(o.paidAmount))),
    dec(0),
  )
  const totalCommission = commissions.reduce(
    (a, c) => a.plus(dec(c.commissionAmount.toString())),
    dec(0),
  )
  const totalExpense = expenses.reduce((a, e) => a.plus(dec(e.amount)), dec(0))

  // 费用分类构成（与利润分析同源，便于在下钻时看到钱花在哪）
  const byExpenseCategory = new Map<
    string,
    { name: string; amount: ReturnType<typeof dec>; count: number }
  >()
  for (const e of expenses) {
    const key = e.categoryId ?? `name:${e.categoryName}`
    const cur = byExpenseCategory.get(key) ?? {
      name: e.categoryName,
      amount: dec(0),
      count: 0,
    }
    cur.amount = cur.amount.plus(dec(e.amount))
    cur.count += 1
    byExpenseCategory.set(key, cur)

    // 费用下沉到门店：没有销售单的门店也要出现在分门店表里
    const st = byStore.get(e.storeId) ?? {
      storeName: e.storeName,
      agg: emptySalesAggregate(),
      expense: dec(0),
    }
    st.expense = st.expense.plus(dec(e.amount))
    byStore.set(e.storeId, st)
  }

  // 按业务类型：优先用明细快照，老单没有则用品类编码推断
  const byBusinessType = new Map<string, { quantity: number; amount: ReturnType<typeof dec>; costAmount: ReturnType<typeof dec> }>()
  for (const it of items) {
    const netQty = it.quantity - it.refundedQty
    if (netQty <= 0) continue
    const net = lineNet.get(it.orderId + '|' + it.productId + '|' + it.id)
    if (!net) continue
    const factor = orderFactor.get(it.orderId) ?? { amount: dec(1), cost: dec(1) }
    const businessType =
      it.businessType ??
      (it.product.category.code === 'NEW_PHONE'
        ? 'NEW_PHONE'
        : it.product.category.code === 'USED_PHONE'
          ? 'USED_PHONE'
          : 'ACCESSORY')
    const b = byBusinessType.get(businessType) ?? {
      quantity: 0,
      amount: dec(0),
      costAmount: dec(0),
    }
    b.quantity += netQty
    b.amount = b.amount.plus(net.amount.times(factor.amount))
    b.costAmount = b.costAmount.plus(net.cost.times(factor.cost))
    byBusinessType.set(businessType, b)
  }

  const commissionByEmployee = new Map<string, ReturnType<typeof dec>>()
  for (const c of commissions) {
    if (!c.employeeId) continue
    commissionByEmployee.set(
      c.employeeId,
      (commissionByEmployee.get(c.employeeId) ?? dec(0)).plus(dec(c.commissionAmount.toString())),
    )
  }

  // 趋势：补齐区间内每一天，缺失日填 0
  const days = eachDay(from, to)
  const trend = days.map((day) => {
    const a = byDay.get(day) ?? emptySalesAggregate()
    return {
      date: day,
      orderCount: a.orderCount,
      salesAmount: toDbAmount(a.salesAmount),
      costAmount: toDbAmount(a.costAmount),
      grossProfit: toDbAmount(a.grossProfit),
      refundAmount: toDbAmount(a.refundAmount),
    }
  })

  // 环比：上一个等长区间
  const spanMs = to.getTime() - from.getTime()
  const prevTo = new Date(from.getTime() - 1)
  const prevFrom = new Date(prevTo.getTime() - spanMs)
  const prevOrders = await fetchOrders({ storeIds, from: prevFrom, to: prevTo })
  const prev = emptySalesAggregate()
  for (const o of prevOrders) addOrder(prev, o)

  return NextResponse.json({
    period: { from: fromStr, to: toStr },
    total: {
      ...serializeSalesAggregate(total),
      paidAmount: toDbAmount(totalPaid),
      unpaidAmount: toDbAmount(totalUnpaid),
      discountAmount: toDbAmount(totalDiscount),
      commissionAmount: toDbAmount(totalCommission),
      expenseAmount: toDbAmount(totalExpense),
      /** 经营利润 = 毛利 - 费用（与利润分析/门店对比/看板同口径）；提成不重复扣减 */
      operatingProfit: toDbAmount(total.grossProfit.minus(totalExpense)),
    },
    previous: serializeSalesAggregate(prev),
    growth: {
      salesAmount: growthRate(total.salesAmount, prev.salesAmount),
      grossProfit: growthRate(total.grossProfit, prev.grossProfit),
      orderCount:
        prev.orderCount > 0
          ? (((total.orderCount - prev.orderCount) / prev.orderCount) * 100).toFixed(2)
          : null,
    },
    trend,
    byStore: [...byStore.entries()].map(([storeId, s]) => ({
      storeId,
      storeName: s.storeName,
      ...serializeSalesAggregate(s.agg),
      expenseAmount: toDbAmount(s.expense),
      operatingProfit: toDbAmount(s.agg.grossProfit.minus(s.expense)),
    })),
    byCategory: [...byCategory.entries()]
      .map(([categoryId, c]) => ({
        categoryId,
        name: c.name,
        quantity: c.quantity,
        amount: toDbAmount(c.amount),
        grossProfit: toDbAmount(c.grossProfit),
        grossMargin: rate(c.grossProfit, c.amount),
        share: rate(c.amount, total.salesAmount),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
    byProduct: [...byProduct.entries()]
      .map(([productId, p]) => ({
        productId,
        name: p.name,
        sku: p.sku,
        categoryName: p.categoryName,
        quantity: p.quantity,
        amount: toDbAmount(p.amount),
        costAmount: toDbAmount(p.costAmount),
        grossProfit: toDbAmount(p.grossProfit),
        grossMargin: rate(p.grossProfit, p.amount),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 50),
    byMethod: [...byMethod.entries()].map(([method, amount]) => ({
      method,
      methodName: PAYMENT_METHOD_NAMES[method] ?? method,
      amount: toDbAmount(amount),
    })),
    bySalesperson: [...bySalesperson.entries()]
      .map(([employeeId, s]) => ({
        employeeId,
        name: s.name,
        ...serializeSalesAggregate(s.agg),
        commissionAmount: toDbAmount(commissionByEmployee.get(employeeId) ?? dec(0)),
      }))
      .sort((a, b) => Number(b.salesAmount) - Number(a.salesAmount)),
    byBusinessType: [...byBusinessType.entries()]
      .map(([businessType, b]) => ({
        businessType,
        quantity: b.quantity,
        amount: toDbAmount(b.amount),
        costAmount: toDbAmount(b.costAmount),
        grossProfit: toDbAmount(b.amount.minus(b.costAmount)),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
    /** 经营利润的费用构成，口径同利润分析的 byCategory */
    byExpenseCategory: [...byExpenseCategory.entries()]
      .map(([categoryId, c]) => ({
        categoryId,
        name: c.name,
        amount: toDbAmount(c.amount),
        count: c.count,
        share: rate(c.amount, totalExpense),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
  })
}
