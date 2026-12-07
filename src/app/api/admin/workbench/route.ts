import { NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  addOrder,
  emptySalesAggregate,
  endOfDay,
  fetchExpenses,
  fetchOrders,
  firstDayOfMonthStr,
  rate,
  startOfToday,
  storeWhere,
  todayStr,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/** 库存积压阈值（天）。库龄超过此值且仍有库存即视为积压。 */
const BACKLOG_DAYS = 90

/** 二手机分类编码（与 prisma/seed.ts 一致）。 */
const USED_PHONE_CATEGORY = 'USED_PHONE'

/**
 * 首页数据看板。
 *
 * 口径（与「利润分析」报表保持一致）：
 * - 营业额   = sales_orders.total_amount（已扣退货，排除作废单）
 * - 毛利     = sales_orders.gross_profit
 * - 经营利润 = 毛利 + 其他收入 − 费用（管理口径，非会计利润）
 * - 库存金额 = inventory.total_cost 合计（仅 quantity > 0）
 * - 库存积压 = 库龄 > 90 天且仍有库存；库龄 = now − 最近一次入库流水 createdAt
 * - 员工业绩 = 本月销售额 + 毛利 + 提成（已冲销不计）
 *
 * 权限：金额类指标需 report.view；无权限时仅返回待办类指标（问题、日志、审批计数）。
 * 门店范围由服务端强制注入，不接受客户端传入。
 */
export async function GET() {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const storeIds = ctx.isSuperAdmin || ctx.storeIds === null ? null : ctx.storeIds
  const scope = storeWhere(storeIds)

  const today = startOfToday()
  const todayEnd = endOfDay(today)
  const monthStart = new Date(`${firstDayOfMonthStr()}T00:00:00`)
  const now = new Date()
  const dayMs = 86400000

  /**
   * work_logs.log_date 是 date 类型，Prisma 按 UTC 解读该列；
   * 直接传本地 0 点会偏 8 小时，导致每天 0–8 点查不到当天日志。
   * 这里统一用 UTC 0 点构造「今天」。
   */
  const todayDateOnly = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()),
  )

  // 待办类指标：所有登录用户可见（不含金额）
  const [
    openProblems,
    todayLogs,
    activeUsers,
    pendingKnowledge,
    reviewingProblems,
  ] = await Promise.all([
    prisma.problemReport.findMany({
      where: {
        ...scope,
        status: { in: ['SUBMITTED', 'ANALYZING', 'ASSIGNED', 'PROCESSING', 'REVIEWING'] },
      },
      select: {
        id: true,
        problemNo: true,
        title: true,
        status: true,
        priority: true,
        createdAt: true,
        store: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.workLog.findMany({
      where: { ...scope, logDate: todayDateOnly },
      select: { authorId: true, authorName: true, status: true, submittedAt: true },
    }),
    prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, displayName: true },
    }),
    prisma.knowledgeArticle.count({
      where: { ...scope, status: 'PENDING_REVIEW' },
    }),
    prisma.problemReport.count({
      where: { ...scope, status: 'REVIEWING' },
    }),
  ])

  // 工作日志提交情况：应交 = 范围内启用账号，交 = 今日已 SUBMITTED
  const scopedUserIds = new Set<string>()
  if (storeIds === null) {
    for (const u of activeUsers) scopedUserIds.add(u.id)
  } else {
    const access = await prisma.userStoreAccess.findMany({
      where: { storeId: { in: storeIds } },
      select: { userId: true },
    })
    for (const a of access) scopedUserIds.add(a.userId)
  }
  const submittedUserIds = new Set(
    todayLogs.filter((l) => l.status === 'SUBMITTED').map((l) => l.authorId),
  )
  const expectedCount = scopedUserIds.size
  const submittedCount = [...scopedUserIds].filter((id) => submittedUserIds.has(id)).length
  const notSubmitted = [...scopedUserIds]
    .filter((id) => !submittedUserIds.has(id))
    .map((id) => activeUsers.find((u) => u.id === id)?.displayName ?? '未知')
    .slice(0, 8)

  const todos = {
    problems: {
      total: openProblems.length,
      reviewing: reviewingProblems,
      list: openProblems.map((p) => ({
        id: p.id,
        problemNo: p.problemNo,
        title: p.title,
        status: p.status,
        priority: p.priority,
        storeName: p.store.name,
        createdAt: p.createdAt.toISOString(),
      })),
    },
    workLogs: {
      date: todayStr(),
      expected: expectedCount,
      submitted: submittedCount,
      notSubmitted,
    },
    approvals: {
      // 折扣超限审批流程尚未建表，先占位为 0，避免前端出现「未知」项
      discount: 0,
      knowledge: pendingKnowledge,
      problemReview: reviewingProblems,
    },
  }

  const canViewAmounts = ctx.isSuperAdmin || ctx.permissions.has('report.view')
  if (!canViewAmounts) {
    return NextResponse.json({
      generatedAt: now.toISOString(),
      date: todayStr(),
      canViewAmounts: false,
      todos,
    })
  }

  // 金额类指标：仅管理层
  const [
    todayOrders,
    monthOrders,
    todayExpenses,
    monthExpenses,
    todayOtherIncome,
    monthOtherIncome,
    inventoryRows,
    lastInRows,
    commissions,
    pendingCommissions,
    stores,
  ] = await Promise.all([
    fetchOrders({ storeIds, from: today, to: todayEnd }),
    fetchOrders({ storeIds, from: monthStart, to: todayEnd }),
    fetchExpenses({ storeIds, from: today, to: todayEnd }),
    fetchExpenses({ storeIds, from: monthStart, to: todayEnd }),
    prisma.financeTransaction.findMany({
      where: {
        ...scope,
        direction: 'IN',
        category: 'OTHER_INCOME',
        transactionDate: { gte: today, lte: todayEnd },
      },
      select: { amount: true },
    }),
    prisma.financeTransaction.findMany({
      where: {
        ...scope,
        direction: 'IN',
        category: 'OTHER_INCOME',
        transactionDate: { gte: monthStart, lte: todayEnd },
      },
      select: { amount: true, storeId: true },
    }),
    prisma.inventory.findMany({
      where: { ...scope, quantity: { gt: 0 } },
      select: {
        storeId: true,
        productId: true,
        quantity: true,
        totalCost: true,
        store: { select: { name: true } },
        product: {
          select: {
            name: true,
            sku: true,
            category: { select: { code: true, name: true } },
          },
        },
      },
    }),
    prisma.inventoryTransaction.groupBy({
      by: ['storeId', 'productId'],
      where: { ...scope, quantity: { gt: 0 } },
      _max: { createdAt: true },
    }),
    prisma.commissionRecord.findMany({
      where: {
        ...scope,
        status: { not: 'CANCELLED' },
        createdAt: { gte: monthStart, lte: todayEnd },
      },
      select: {
        employeeId: true,
        commissionAmount: true,
        status: true,
        employee: { select: { name: true, store: { select: { name: true } } } },
      },
    }),
    prisma.commissionRecord.findMany({
      where: { ...scope, status: 'PENDING' },
      select: { commissionAmount: true },
    }),
    prisma.store.findMany({
      where: storeIds === null ? {} : { id: { in: storeIds } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
  ])

  const agg = (rows: Awaited<ReturnType<typeof fetchOrders>>) => {
    const a = emptySalesAggregate()
    for (const o of rows) addOrder(a, o)
    return a
  }
  const todayAgg = agg(todayOrders)
  const monthAgg = agg(monthOrders)

  const sumAmount = (rows: { amount: unknown }[]) =>
    rows.reduce((acc, r) => acc.plus(dec(String(r.amount))), dec(0))

  const todayExpense = sumAmount(todayExpenses)
  const monthExpense = sumAmount(monthExpenses)
  const todayOther = sumAmount(todayOtherIncome)
  const monthOther = sumAmount(monthOtherIncome)

  const todayNet = todayAgg.grossProfit.plus(todayOther).minus(todayExpense)
  const monthNet = monthAgg.grossProfit.plus(monthOther).minus(monthExpense)

  // 各门店利润（本月）
  const storeMap = new Map<
    string,
    {
      storeName: string
      sales: ReturnType<typeof emptySalesAggregate>
      expense: ReturnType<typeof dec>
      otherIncome: ReturnType<typeof dec>
    }
  >()
  for (const s of stores) {
    storeMap.set(s.id, {
      storeName: s.name,
      sales: emptySalesAggregate(),
      expense: dec(0),
      otherIncome: dec(0),
    })
  }
  for (const o of monthOrders) {
    const cur = storeMap.get(o.storeId)
    if (!cur) continue
    addOrder(cur.sales, o)
  }
  for (const e of monthExpenses) {
    const cur = storeMap.get(e.storeId)
    if (cur) cur.expense = cur.expense.plus(dec(e.amount))
  }
  for (const r of monthOtherIncome) {
    const cur = storeMap.get(r.storeId)
    if (cur) cur.otherIncome = cur.otherIncome.plus(dec(r.amount.toString()))
  }

  // 库存
  const lastInMap = new Map<string, Date>()
  for (const r of lastInRows) {
    const at = r._max?.createdAt
    if (at) lastInMap.set(`${r.storeId}:${r.productId}`, at)
  }

  let inventoryCost = dec(0)
  let inventoryQty = 0
  let usedCost = dec(0)
  let usedQty = 0
  const backlog: {
    storeName: string
    productName: string
    sku: string
    quantity: number
    cost: string
    ageDays: number
  }[] = []

  for (const r of inventoryRows) {
    const cost = dec(r.totalCost.toString())
    inventoryCost = inventoryCost.plus(cost)
    inventoryQty += r.quantity

    if (r.product.category.code === USED_PHONE_CATEGORY) {
      usedCost = usedCost.plus(cost)
      usedQty += r.quantity
    }

    const lastIn = lastInMap.get(`${r.storeId}:${r.productId}`)
    const ageDays = lastIn ? Math.floor((now.getTime() - lastIn.getTime()) / dayMs) : null
    if (ageDays !== null && ageDays > BACKLOG_DAYS) {
      backlog.push({
        storeName: r.store.name,
        productName: r.product.name,
        sku: r.product.sku,
        quantity: r.quantity,
        cost: toDbAmount(cost),
        ageDays,
      })
    }
  }
  backlog.sort((a, b) => Number(b.cost) - Number(a.cost))
  const backlogCost = backlog.reduce((acc, b) => acc.plus(dec(b.cost)), dec(0))

  // 员工业绩（本月）
  const empMap = new Map<
    string,
    {
      name: string
      storeName: string
      salesAmount: ReturnType<typeof dec>
      grossProfit: ReturnType<typeof dec>
      orderCount: number
      commission: ReturnType<typeof dec>
    }
  >()
  for (const o of monthOrders) {
    if (!o.salespersonId) continue
    const cur = empMap.get(o.salespersonId) ?? {
      name: o.salespersonName ?? '未知',
      storeName: o.storeName,
      salesAmount: dec(0),
      grossProfit: dec(0),
      orderCount: 0,
      commission: dec(0),
    }
    cur.salesAmount = cur.salesAmount.plus(dec(o.totalAmount))
    cur.grossProfit = cur.grossProfit.plus(dec(o.grossProfit))
    cur.orderCount += 1
    empMap.set(o.salespersonId, cur)
  }
  for (const c of commissions) {
    const cur = empMap.get(c.employeeId) ?? {
      name: c.employee.name,
      storeName: c.employee.store.name,
      salesAmount: dec(0),
      grossProfit: dec(0),
      orderCount: 0,
      commission: dec(0),
    }
    cur.commission = cur.commission.plus(dec(c.commissionAmount.toString()))
    empMap.set(c.employeeId, cur)
  }

  const pendingCommission = pendingCommissions.reduce(
    (acc, c) => acc.plus(dec(c.commissionAmount.toString())),
    dec(0),
  )

  return NextResponse.json({
    generatedAt: now.toISOString(),
    date: todayStr(),
    canViewAmounts: true,
    period: { monthStart: firstDayOfMonthStr(), today: todayStr() },
    today: {
      orderCount: todayAgg.orderCount,
      salesAmount: toDbAmount(todayAgg.salesAmount),
      grossProfit: toDbAmount(todayAgg.grossProfit),
      grossMargin: rate(todayAgg.grossProfit, todayAgg.salesAmount),
      expense: toDbAmount(todayExpense),
      otherIncome: toDbAmount(todayOther),
      netProfit: toDbAmount(todayNet),
      netMargin: rate(todayNet, todayAgg.salesAmount),
    },
    month: {
      orderCount: monthAgg.orderCount,
      salesAmount: toDbAmount(monthAgg.salesAmount),
      grossProfit: toDbAmount(monthAgg.grossProfit),
      grossMargin: rate(monthAgg.grossProfit, monthAgg.salesAmount),
      expense: toDbAmount(monthExpense),
      otherIncome: toDbAmount(monthOther),
      netProfit: toDbAmount(monthNet),
      netMargin: rate(monthNet, monthAgg.salesAmount),
    },
    byStore: [...storeMap.entries()]
      .map(([storeId, s]) => {
        const net = s.sales.grossProfit.plus(s.otherIncome).minus(s.expense)
        return {
          storeId,
          storeName: s.storeName,
          orderCount: s.sales.orderCount,
          salesAmount: toDbAmount(s.sales.salesAmount),
          grossProfit: toDbAmount(s.sales.grossProfit),
          expense: toDbAmount(s.expense),
          otherIncome: toDbAmount(s.otherIncome),
          netProfit: toDbAmount(net),
          netMargin: rate(net, s.sales.salesAmount),
        }
      })
      .sort((a, b) => Number(b.netProfit) - Number(a.netProfit)),
    inventory: {
      totalCost: toDbAmount(inventoryCost),
      totalQuantity: inventoryQty,
      skuCount: inventoryRows.length,
      usedPhone: {
        cost: toDbAmount(usedCost),
        quantity: usedQty,
        share: rate(usedCost, inventoryCost),
      },
      backlog: {
        days: BACKLOG_DAYS,
        cost: toDbAmount(backlogCost),
        share: rate(backlogCost, inventoryCost),
        count: backlog.length,
        list: backlog.slice(0, 8),
      },
    },
    employees: [...empMap.entries()]
      .map(([employeeId, e]) => ({
        employeeId,
        name: e.name,
        storeName: e.storeName,
        orderCount: e.orderCount,
        salesAmount: toDbAmount(e.salesAmount),
        grossProfit: toDbAmount(e.grossProfit),
        commission: toDbAmount(e.commission),
      }))
      .sort((a, b) => Number(b.salesAmount) - Number(a.salesAmount))
      .slice(0, 8),
    todos: {
      ...todos,
      approvals: {
        ...todos.approvals,
        commission: {
          count: pendingCommissions.length,
          amount: toDbAmount(pendingCommission),
        },
      },
    },
  })
}
