import {
  AlertCircle,
  BookOpen,
  Boxes,
  Calculator,
  ClipboardCheck,
  Coins,
  NotebookPen,
  PackageSearch,
  ScanLine,
  Smartphone,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react'
import { redirect } from 'next/navigation'

import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { ListGroup, ListRow } from '@/components/ui/list'
import {
  SalesTrendChart,
  StoreShareChart,
  type TrendPoint,
} from '@/components/workbench-charts'
import { PullToRefresh, RefreshButton } from '@/components/workbench-refresh'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  AgeBadge,
  DeltaBadge,
  EmptyHint,
  Meter,
  MetricCard,
  MobileRow,
  MoreLink,
  OverviewCard,
  PanelCard,
  QuickActions,
  RankBadge,
  RowList,
  Section,
  type QuickAction,
} from '@/components/workbench'
import { getAuthContext, hasPermission } from '@/lib/auth'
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

/** 库存积压阈值（天）。与 /api/admin/workbench 保持一致。 */
const BACKLOG_DAYS = 90
const USED_PHONE_CATEGORY = 'USED_PHONE'

const PROBLEM_STATUS_LABEL: Record<string, string> = {
  SUBMITTED: '已提交',
  ANALYZING: '原因分析',
  ASSIGNED: '已指派',
  PROCESSING: '处理中',
  REVIEWING: '待审核',
}

const PRIORITY_LABEL: Record<string, string> = {
  LOW: '低',
  MEDIUM: '中',
  HIGH: '高',
  URGENT: '紧急',
}

function money(v: string): string {
  return `¥${Number(v).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** 把百分比字符串安全转成 0–100 的数值，供进度条使用。 */
function pct(v: string | number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

export default async function WorkbenchPage() {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')

  if (ctx.mustChangePassword) {
    redirect('/change-password?required=1')
  }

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
   */
  const todayDateOnly = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()),
  )

  // ---------- 待办类（所有登录用户可见） ----------
  const [openProblems, todayLogs, activeUsers, pendingKnowledge, reviewingProblems] =
    await Promise.all([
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
        take: 6,
      }),
      prisma.workLog.findMany({
        where: { ...scope, logDate: todayDateOnly },
        select: { authorId: true, status: true },
      }),
      prisma.user.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, displayName: true },
      }),
      prisma.knowledgeArticle.count({ where: { ...scope, status: 'PENDING_REVIEW' } }),
      prisma.problemReport.count({ where: { ...scope, status: 'REVIEWING' } }),
    ])

  // 应交日志人数：超管看全部启用账号，否则看授权门店下的账号
  let scopedUserIds: string[] = activeUsers.map((u) => u.id)
  if (storeIds !== null) {
    const access = await prisma.userStoreAccess.findMany({
      where: { storeId: { in: storeIds } },
      select: { userId: true },
    })
    const allowed = new Set(access.map((a) => a.userId))
    scopedUserIds = scopedUserIds.filter((id) => allowed.has(id))
  }
  const submittedSet = new Set(
    todayLogs.filter((l) => l.status === 'SUBMITTED').map((l) => l.authorId),
  )
  const logExpected = scopedUserIds.length
  const logSubmitted = scopedUserIds.filter((id) => submittedSet.has(id)).length
  const logMissing = scopedUserIds
    .filter((id) => !submittedSet.has(id))
    .map((id) => activeUsers.find((u) => u.id === id)?.displayName ?? '未知')
    .slice(0, 8)

  const canViewAmounts = ctx.isSuperAdmin || ctx.permissions.has('report.view')

  // ---------- 金额类（仅管理层） ----------
  let amounts: {
    today: {
      orderCount: number
      salesAmount: string
      grossProfit: string
      expense: string
      otherIncome: string
      netProfit: string
      grossMargin: string
    }
    yesterday: {
      orderCount: number
      salesAmount: string
      grossProfit: string
      netProfit: string
    }
    trend: TrendPoint[]
    month: {
      orderCount: number
      salesAmount: string
      grossProfit: string
      expense: string
      otherIncome: string
      netProfit: string
      netMargin: string
    }
    byStore: {
      storeId: string
      storeName: string
      orderCount: number
      salesAmount: string
      grossProfit: string
      expense: string
      netProfit: string
      netMargin: string
    }[]
    inventory: {
      totalCost: string
      totalQuantity: number
      skuCount: number
      usedCost: string
      usedQuantity: number
      usedShare: string
      backlogCost: string
      backlogShare: string
      backlogCount: number
      backlogList: {
        storeName: string
        productName: string
        sku: string
        quantity: number
        cost: string
        ageDays: number
      }[]
    }
    employees: {
      employeeId: string
      name: string
      storeName: string
      orderCount: number
      salesAmount: string
      grossProfit: string
      commission: string
    }[]
    pendingCommission: { count: number; amount: string }
  } | null = null

  if (canViewAmounts) {
    const yesterday = new Date(today.getTime() - dayMs)
    const yesterdayEnd = endOfDay(yesterday)
    const trendStart = new Date(today.getTime() - 6 * dayMs)

    const [
      todayOrders,
      monthOrders,
      todayExpenses,
      monthExpenses,
      todayOtherIncome,
      monthOtherIncome,
      yesterdayOrders,
      yesterdayExpenses,
      yesterdayOtherIncome,
      trendOrders,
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
      fetchOrders({ storeIds, from: yesterday, to: yesterdayEnd }),
      fetchExpenses({ storeIds, from: yesterday, to: yesterdayEnd }),
      prisma.financeTransaction.findMany({
        where: {
          ...scope,
          direction: 'IN',
          category: 'OTHER_INCOME',
          transactionDate: { gte: yesterday, lte: yesterdayEnd },
        },
        select: { amount: true },
      }),
      fetchOrders({ storeIds, from: trendStart, to: todayEnd }),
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
              category: { select: { code: true } },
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
    const yesterdayAgg = agg(yesterdayOrders)

    const sumAmt = (rows: { amount: unknown }[]) =>
      rows.reduce((acc, r) => acc.plus(dec(String(r.amount))), dec(0))

    const todayExpense = sumAmt(todayExpenses)
    const monthExpense = sumAmt(monthExpenses)
    const todayOther = sumAmt(todayOtherIncome)
    const monthOther = sumAmt(monthOtherIncome)
    const yesterdayExpense = sumAmt(yesterdayExpenses)
    const yesterdayOther = sumAmt(yesterdayOtherIncome)

    const todayNet = todayAgg.grossProfit.plus(todayOther).minus(todayExpense)
    const monthNet = monthAgg.grossProfit.plus(monthOther).minus(monthExpense)
    const yesterdayNet = yesterdayAgg.grossProfit
      .plus(yesterdayOther)
      .minus(yesterdayExpense)

    // 近 7 天趋势：按天聚合（含今天）
    const trendMap = new Map<
      string,
      { sales: ReturnType<typeof dec>; profit: ReturnType<typeof dec> }
    >()
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getTime() - i * dayMs)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`
      trendMap.set(key, { sales: dec(0), profit: dec(0) })
    }
    for (const o of trendOrders) {
      const d = o.orderDate
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`
      const cur = trendMap.get(key)
      if (cur) {
        cur.sales = cur.sales.plus(dec(o.totalAmount))
        cur.profit = cur.profit.plus(dec(o.grossProfit))
      }
    }
    const trend: TrendPoint[] = [...trendMap.entries()].map(([date, v]) => ({
      date,
      salesAmount: Number(toDbAmount(v.sales)),
      grossProfit: Number(toDbAmount(v.profit)),
      netProfit: Number(toDbAmount(v.profit)),
    }))

    // 各门店（本月）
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
      if (cur) addOrder(cur.sales, o)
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

    let invCost = dec(0)
    let invQty = 0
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
      invCost = invCost.plus(cost)
      invQty += r.quantity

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

    const pendingCommissionAmount = pendingCommissions.reduce(
      (acc, c) => acc.plus(dec(c.commissionAmount.toString())),
      dec(0),
    )

    amounts = {
      today: {
        orderCount: todayAgg.orderCount,
        salesAmount: toDbAmount(todayAgg.salesAmount),
        grossProfit: toDbAmount(todayAgg.grossProfit),
        expense: toDbAmount(todayExpense),
        otherIncome: toDbAmount(todayOther),
        netProfit: toDbAmount(todayNet),
        grossMargin: rate(todayAgg.grossProfit, todayAgg.salesAmount),
      },
      yesterday: {
        orderCount: yesterdayAgg.orderCount,
        salesAmount: toDbAmount(yesterdayAgg.salesAmount),
        grossProfit: toDbAmount(yesterdayAgg.grossProfit),
        netProfit: toDbAmount(yesterdayNet),
      },
      trend,
      month: {
        orderCount: monthAgg.orderCount,
        salesAmount: toDbAmount(monthAgg.salesAmount),
        grossProfit: toDbAmount(monthAgg.grossProfit),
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
            netProfit: toDbAmount(net),
            netMargin: rate(net, s.sales.salesAmount),
          }
        })
        .sort((a, b) => Number(b.netProfit) - Number(a.netProfit)),
      inventory: {
        totalCost: toDbAmount(invCost),
        totalQuantity: invQty,
        skuCount: inventoryRows.length,
        usedCost: toDbAmount(usedCost),
        usedQuantity: usedQty,
        usedShare: rate(usedCost, invCost),
        backlogCost: toDbAmount(backlogCost),
        backlogShare: rate(backlogCost, invCost),
        backlogCount: backlog.length,
        backlogList: backlog.slice(0, 6),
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
      pendingCommission: {
        count: pendingCommissions.length,
        amount: toDbAmount(pendingCommissionAmount),
      },
    }
  }

  const approvalCount =
    (amounts?.pendingCommission.count ?? 0) + pendingKnowledge + reviewingProblems

  // 快捷入口：按权限过滤，只显示当前账号能用的功能
  const quickActions: QuickAction[] = []
  if (hasPermission(ctx, 'sale.write')) {
    quickActions.push({
      href: '/admin/sales-orders/new',
      label: '销售开单',
      icon: Calculator,
      tone: 'info',
    })
  }
  if (hasPermission(ctx, 'inventory.write')) {
    quickActions.push({
      href: '/admin/inventory/scan-in',
      label: '扫码入库',
      icon: ScanLine,
      tone: 'success',
    })
  }
  if (hasPermission(ctx, 'product.read')) {
    quickActions.push({
      href: '/admin/serial-numbers',
      label: '设备档案',
      icon: Smartphone,
      tone: 'default',
    })
  }
  if (hasPermission(ctx, 'inventory.read')) {
    quickActions.push({
      href: '/admin/inventory',
      label: '库存台账',
      icon: Boxes,
      tone: 'warning',
    })
  }
  if (hasPermission(ctx, 'worklog.write') || hasPermission(ctx, 'worklog.read')) {
    quickActions.push({
      href: '/admin/work-logs',
      label: '工作日志',
      icon: NotebookPen,
      tone: 'default',
    })
  }
  if (hasPermission(ctx, 'problem.read')) {
    quickActions.push({
      href: '/admin/problems',
      label: '问题处理',
      icon: AlertCircle,
      tone: 'danger',
    })
  }

  const logRate = logExpected > 0 ? (logSubmitted / logExpected) * 100 : 0
  const maxEmpSales = Math.max(
    1,
    ...(amounts?.employees.map((e) => Number(e.salesAmount)) ?? [1]),
  )

  // 页面渲染时刻，供刷新控件显示「更新于 HH:mm」
  const renderedAt = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}`

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* 移动端下拉刷新：独立挂在顶层，不占标题区空间 */}
      <PullToRefresh />

      <PageHeader
        title="工作台"
        description={
          <>
            {ctx.displayName}，欢迎回来 · {todayStr()}
            {/* 说明性文字只在宽屏显示，手机上把首屏留给数据 */}
            <span className="hidden sm:inline"> · 数据实时读取数据库</span>
          </>
        }
        actions={<RefreshButton renderedAt={renderedAt} />}
        hideActionsOnMobile
      />

      <QuickActions items={quickActions} />

      {amounts && (
        <>
          <OverviewCard
            title="经营总览"
            description="今日核心指标与昨日对比，一屏掌握经营状况"
            items={[
              {
                label: '今日营业额',
                value: money(amounts.today.salesAmount),
                tone: 'default',
                delta: (
                  <DeltaBadge
                    current={Number(amounts.today.salesAmount)}
                    previous={Number(amounts.yesterday.salesAmount)}
                  />
                ),
                hint: `今日 ${amounts.today.orderCount} 单 · 昨日 ${amounts.yesterday.orderCount} 单`,
              },
              {
                label: '今日毛利',
                value: money(amounts.today.grossProfit),
                tone: Number(amounts.today.grossProfit) >= 0 ? 'profit' : 'loss',
                delta: (
                  <DeltaBadge
                    current={Number(amounts.today.grossProfit)}
                    previous={Number(amounts.yesterday.grossProfit)}
                  />
                ),
                hint: `毛利率 ${amounts.today.grossMargin}%`,
              },
              {
                label: '今日经营利润',
                value: money(amounts.today.netProfit),
                tone: Number(amounts.today.netProfit) >= 0 ? 'profit' : 'loss',
                delta: (
                  <DeltaBadge
                    current={Number(amounts.today.netProfit)}
                    previous={Number(amounts.yesterday.netProfit)}
                  />
                ),
                hint: (
                  // 窄列里整串会折成「…− 费用」+「¥0.00」两行，金额被孤立。
                  // 按语义分段并各自 nowrap，折行只会落在段与段之间。
                  <span className="inline-flex flex-wrap gap-x-1">
                    <span className="whitespace-nowrap">
                      其他收入 {money(amounts.today.otherIncome)}
                    </span>
                    <span className="whitespace-nowrap">
                      − 费用 {money(amounts.today.expense)}
                    </span>
                  </span>
                ),
              },
              {
                label: '本月经营利润',
                value: money(amounts.month.netProfit),
                tone: Number(amounts.month.netProfit) >= 0 ? 'profit' : 'loss',
                hint: `净利率 ${amounts.month.netMargin}% · ${amounts.month.orderCount} 单`,
              },
            ]}
            footer={
              /*
                这里原先重复了 4 个数字（本月营业额/毛利/费用/库存金额），
                但它们在下方「本月」「库存」板块都有主展示位，
                重复既占高度又需要来回比对。改成直达各报表的入口。
              */
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
                <span className="text-muted-foreground">详细报表</span>
                <MoreLink href="/admin/reports/sales">销售报表</MoreLink>
                <MoreLink href="/admin/reports/profit">利润报表</MoreLink>
                <MoreLink href="/admin/reports/stores">门店利润</MoreLink>
                <MoreLink href="/admin/reports/inventory">库存报表</MoreLink>
                <MoreLink href="/admin/reports/employees">员工业绩</MoreLink>
              </div>
            }
          />
        </>
      )}

      {/* 待办：需要立即处理的事项，优先于金额明细呈现 */}
      <Section title="待办">
        <div className="grid gap-3 lg:grid-cols-3">
          <PanelCard
            title="待审批事项"
            description="需要你处理或确认的事项"
            action={<Badge variant={approvalCount > 0 ? 'warning' : 'secondary'}>{approvalCount} 项</Badge>}
          >
            <RowList>
              <ListRow
                icon={Coins}
                iconClassName="bg-warning-soft text-warning"
                title="提成待发放"
                value={
                  amounts
                    ? `${amounts.pendingCommission.count} 笔 · ${money(amounts.pendingCommission.amount)}`
                    : '—'
                }
              />
              <ListRow
                icon={BookOpen}
                iconClassName="bg-info-soft text-info"
                title="知识文章待审核"
                value={`${pendingKnowledge} 篇`}
              />
              <ListRow
                icon={ClipboardCheck}
                iconClassName="bg-danger-soft text-danger"
                title="问题单待审核"
                value={`${reviewingProblems} 件`}
              />
            </RowList>
          </PanelCard>

          <PanelCard
            title="待处理问题"
            description="按提交时间倒序，最多显示 6 条"
            action={
              <Badge variant={openProblems.length > 0 ? 'danger' : 'secondary'}>
                {openProblems.length} 件
              </Badge>
            }
          >
            {openProblems.length === 0 ? (
              <EmptyHint>暂无待处理问题</EmptyHint>
            ) : (
              <RowList>
                {openProblems.map((p) => (
                  <MobileRow
                    key={p.id}
                    title={p.title}
                    subtitle={`${p.store.name} · ${PROBLEM_STATUS_LABEL[p.status] ?? p.status}`}
                  >
                    <Badge
                      variant={
                        p.priority === 'URGENT' || p.priority === 'HIGH' ? 'danger' : 'secondary'
                      }
                    >
                      优先级 {PRIORITY_LABEL[p.priority] ?? p.priority}
                    </Badge>
                  </MobileRow>
                ))}
              </RowList>
            )}
          </PanelCard>

          <PanelCard
            title="工作日志提交情况"
            description="今日应交与已交人数"
            action={
              <Badge variant={logMissing.length > 0 ? 'warning' : 'success'}>
                {logSubmitted}/{logExpected}
              </Badge>
            }
          >
            <div className="space-y-2">
              <Meter
                value={logRate}
                tone={logRate >= 100 ? 'success' : logRate >= 60 ? 'info' : 'warning'}
              />
              <p className="text-xs text-muted-foreground">
                已提交 {logSubmitted} 人，应提交 {logExpected} 人
              </p>
            </div>
            {logMissing.length > 0 && (
              <div className="mt-3">
                <p className="text-xs text-muted-foreground">未提交</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {logMissing.map((name) => (
                    <Badge key={name} variant="secondary">
                      {name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </PanelCard>
        </div>
      </Section>

      {amounts && (
        <>
          <Section
            title="本月"
            action={
              <span className="text-xs text-muted-foreground">{firstDayOfMonthStr()} 起</span>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <MetricCard
                icon={TrendingUp}
                iconTone="info"
                label="本月营业额"
                value={money(amounts.month.salesAmount)}
                hint={`${amounts.month.orderCount} 单 · 毛利 ${money(amounts.month.grossProfit)}`}
                href="/admin/reports/sales"
                footer={
                  <div className="space-y-1">
                    <Meter value={pct(amounts.month.netMargin)} tone="info" />
                    <p className="text-xs text-muted-foreground">
                      净利率 {amounts.month.netMargin}%
                    </p>
                  </div>
                }
              />
              <MetricCard
                icon={Wallet}
                iconTone="warning"
                label="本月经营利润"
                value={money(amounts.month.netProfit)}
                hint={`费用 ${money(amounts.month.expense)} · 其他收入 ${money(amounts.month.otherIncome)}`}
                tone={Number(amounts.month.netProfit) >= 0 ? 'profit' : 'loss'}
                href="/admin/reports/profit"
                footer={
                  <div className="space-y-1">
                    <Meter
                      value={pct(amounts.month.netMargin)}
                      tone={Number(amounts.month.netMargin) >= 0 ? 'profit' : 'loss'}
                    />
                    <p className="text-xs text-muted-foreground">
                      净利率 {amounts.month.netMargin}%
                    </p>
                  </div>
                }
              />
            </div>
          </Section>

          <Section title="趋势与结构">
            <div className="grid gap-3 lg:grid-cols-3">
              <PanelCard
                className="lg:col-span-2"
                title="近 7 天营收与毛利"
                description="按开单日期聚合，直观反映经营走势"
                action={<MoreLink href="/admin/reports/sales" />}
              >
                <SalesTrendChart data={amounts.trend} />
              </PanelCard>
              <PanelCard
                title="门店营业额占比"
                description="本月各门店营业额分布"
                action={<MoreLink href="/admin/reports/stores" />}
              >
                {amounts.byStore.length === 0 ? (
                  <EmptyHint>本月暂无门店数据</EmptyHint>
                ) : (
                  <StoreShareChart
                    data={amounts.byStore.map((s) => ({
                      name: s.storeName,
                      salesAmount: Number(s.salesAmount),
                    }))}
                  />
                )}
              </PanelCard>
            </div>
          </Section>

          <Section title="门店经营">
            <PanelCard
              title="各门店利润"
              description="本月口径：毛利 + 其他收入 − 费用"
              action={<MoreLink href="/admin/reports/stores" />}
            >
              {amounts.byStore.length === 0 ? (
                <EmptyHint>本月暂无门店数据</EmptyHint>
              ) : (
                <>
                  {/* 桌面端：完整表格 */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>门店</TableHead>
                          <TableHead className="text-right">单数</TableHead>
                          <TableHead className="text-right">营业额</TableHead>
                          <TableHead className="text-right">毛利</TableHead>
                          <TableHead className="text-right">费用</TableHead>
                          <TableHead className="text-right">经营利润</TableHead>
                          <TableHead className="w-36">净利率</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {amounts.byStore.map((s) => (
                          <TableRow key={s.storeId}>
                            <TableCell className="font-medium">{s.storeName}</TableCell>
                            <TableCell className="text-right tabular-nums">{s.orderCount}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(s.salesAmount)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(s.grossProfit)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(s.expense)}
                            </TableCell>
                            <TableCell
                              className={`text-right font-semibold tabular-nums ${
                                Number(s.netProfit) >= 0 ? 'text-red-600' : 'text-green-600'
                              }`}
                            >
                              {money(s.netProfit)}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Meter
                                  value={pct(s.netMargin)}
                                  tone={Number(s.netMargin) >= 0 ? 'profit' : 'loss'}
                                  className="w-20"
                                />
                                <span className="text-xs tabular-nums text-muted-foreground">
                                  {s.netMargin}%
                                </span>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* 移动端：卡片列表 */}
                  <RowList className="md:hidden">
                    {amounts.byStore.map((s) => (
                      <MobileRow
                        key={s.storeId}
                        title={s.storeName}
                        subtitle={`${s.orderCount} 单 · 营业额 ${money(s.salesAmount)}`}
                        value={money(s.netProfit)}
                        valueTone={Number(s.netProfit) >= 0 ? 'profit' : 'loss'}
                        meta={`毛利 ${money(s.grossProfit)} · 费用 ${money(s.expense)}`}
                      >
                        <div className="flex items-center gap-2">
                          <Meter
                            value={pct(s.netMargin)}
                            tone={Number(s.netMargin) >= 0 ? 'profit' : 'loss'}
                            className="flex-1"
                          />
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            净利率 {s.netMargin}%
                          </span>
                        </div>
                      </MobileRow>
                    ))}
                  </RowList>
                </>
              )}
            </PanelCard>
          </Section>

          <Section title="库存">
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
              <MetricCard
                icon={Boxes}
                iconTone="info"
                label="库存金额"
                value={money(amounts.inventory.totalCost)}
                hint={`${amounts.inventory.totalQuantity} 件 · ${amounts.inventory.skuCount} 个 SKU`}
                href="/admin/inventory"
              />
              <MetricCard
                icon={Smartphone}
                iconTone="default"
                label="二手机库存"
                value={money(amounts.inventory.usedCost)}
                hint={`${amounts.inventory.usedQuantity} 台`}
                footer={
                  <div className="space-y-1">
                    <Meter value={pct(amounts.inventory.usedShare)} tone="info" />
                    <p className="text-xs text-muted-foreground">
                      占库存 {amounts.inventory.usedShare}%
                    </p>
                  </div>
                }
              />
              <MetricCard
                icon={PackageSearch}
                iconTone={Number(amounts.inventory.backlogCost) > 0 ? 'warning' : 'success'}
                label={`库存积压（库龄 > ${BACKLOG_DAYS} 天）`}
                value={money(amounts.inventory.backlogCost)}
                hint={`${amounts.inventory.backlogCount} 个 SKU`}
                tone={Number(amounts.inventory.backlogCost) > 0 ? 'loss' : 'default'}
                footer={
                  <div className="space-y-1">
                    <Meter
                      value={pct(amounts.inventory.backlogShare)}
                      tone={Number(amounts.inventory.backlogCost) > 0 ? 'warning' : 'success'}
                    />
                    <p className="text-xs text-muted-foreground">
                      占库存 {amounts.inventory.backlogShare}%
                    </p>
                  </div>
                }
              />
            </div>

            {amounts.inventory.backlogList.length > 0 && (
              <PanelCard
                className="mt-3"
                title="积压明细"
                description="按积压金额降序，仅列出前 6 条"
                action={<MoreLink href="/admin/reports/inventory" />}
              >
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>门店</TableHead>
                        <TableHead>商品</TableHead>
                        <TableHead className="text-right">在库</TableHead>
                        <TableHead className="text-right">金额</TableHead>
                        <TableHead className="text-right">库龄</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {amounts.inventory.backlogList.map((b) => (
                        <TableRow key={`${b.storeName}-${b.sku}`}>
                          <TableCell>{b.storeName}</TableCell>
                          <TableCell>
                            <span className="font-medium">{b.productName}</span>
                            <span className="ml-2 text-xs text-muted-foreground">{b.sku}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{b.quantity}</TableCell>
                          <TableCell className="text-right tabular-nums">{money(b.cost)}</TableCell>
                          <TableCell className="text-right">
                            <AgeBadge days={b.ageDays} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <RowList className="md:hidden">
                  {amounts.inventory.backlogList.map((b) => (
                    <MobileRow
                      key={`${b.storeName}-${b.sku}`}
                      title={b.productName}
                      subtitle={`${b.storeName} · ${b.sku}`}
                      value={money(b.cost)}
                      meta={`在库 ${b.quantity} 件`}
                    >
                      <AgeBadge days={b.ageDays} />
                    </MobileRow>
                  ))}
                </RowList>
              </PanelCard>
            )}
          </Section>

          <Section title="员工业绩">
            <PanelCard
              title="本月销售排行"
              description="按销售额降序，提成含待发与已发"
              action={<MoreLink href="/admin/reports/employees" />}
            >
              {amounts.employees.length === 0 ? (
                <EmptyHint>本月暂无销售记录</EmptyHint>
              ) : (
                <RowList>
                  {amounts.employees.map((e, i) => (
                    <div key={e.employeeId} className="flex items-center gap-3 px-3 py-3 sm:px-4">
                      <RankBadge rank={i + 1} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="truncate text-sm font-medium">
                            {e.name}
                            <span className="ml-2 text-xs font-normal text-muted-foreground">
                              {e.storeName}
                            </span>
                          </p>
                          <p className="shrink-0 text-sm font-semibold tabular-nums">
                            {money(e.salesAmount)}
                          </p>
                        </div>
                        <Meter
                          value={(Number(e.salesAmount) / maxEmpSales) * 100}
                          tone={i === 0 ? 'warning' : 'info'}
                          className="mt-1.5"
                        />
                        <p className="mt-1 text-xs text-muted-foreground">
                          {e.orderCount} 单 · 毛利 {money(e.grossProfit)} · 提成 {money(e.commission)}
                        </p>
                      </div>
                    </div>
                  ))}
                </RowList>
              )}
            </PanelCard>
          </Section>
        </>
      )}

      {!canViewAmounts && (
        <Card className="p-4 sm:p-5">
          <p className="text-sm text-muted-foreground">
            你的账号没有报表查看权限，金额类指标已隐藏。以下是与你相关的待办事项。
          </p>
        </Card>
      )}


      <Section title="账号信息">
        <ListGroup>
          <ListRow icon={UserCheck} title="账号" value={ctx.username} />
          <ListRow icon={UserCheck} title="姓名" value={ctx.displayName} />
          <ListRow icon={ClipboardCheck} title="角色" value={ctx.roleNames.join('、') || '—'} />
          <ListRow
            icon={Boxes}
            title="数据范围"
            value={
              ctx.isSuperAdmin ? '全部门店' : `授权 ${ctx.storeIds?.length ?? 0} 家门店`
            }
          />
        </ListGroup>
      </Section>
    </div>
  )
}
