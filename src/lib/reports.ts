import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount, type Amount } from '@/lib/money'

/**
 * 报表统一口径（M6）
 *
 * - 净销售额 = sales_orders.total_amount（开单后发生退货时已按退货金额扣减）
 * - 净成本   = sales_orders.cost_amount（退货已按原出库成本回冲）
 * - 毛利     = sales_orders.gross_profit
 * - 退款额   = sales_orders.refunded_amount（累计）
 * - 订单数   = status != CANCELLED 的销售单
 * - 费用     = finance_transactions 中 category = EXPENSE 的支出，按 transaction_date 归集
 * - 经营净利 = 毛利 - 费用（管理口径，非会计利润）
 */

export type RangeResult =
  | { ok: true; from: Date; to: Date; fromStr: string; toStr: string }
  | { ok: false; error: string }

function toDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 今天（本地时区）的 00:00:00。 */
export function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/** 某天的 23:59:59.999。 */
export function endOfDay(d: Date): Date {
  const r = new Date(d)
  r.setHours(23, 59, 59, 999)
  return r
}

export function formatDate(d: Date): string {
  return toDateStr(d)
}

/** 本地时区的 YYYY-MM-DD。 */
export function todayStr(): string {
  return toDateStr(new Date())
}

export function firstDayOfMonthStr(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

/**
 * 单次报表最多扫描的订单/流水行数。防止一次查询把整张表拉进内存导致 OOM。
 * 超限后返回已按日期排序的前 N 行（配合区间限制，正常业务不会触及）。
 */
export const MAX_REPORT_ROWS = 50000

/** 报表查询允许的最大区间：普通用户 90 天，超管 366 天。 */
export function maxRangeDays(isSuperAdmin: boolean): number {
  return isSuperAdmin ? 366 : 90
}

/**
 * 解析 from/to 查询参数（YYYY-MM-DD，本地时区）。
 * 缺省：近 30 天。区间上限按角色收紧（普通 90 天 / 超管 366 天），避免全表扫描。
 */
export function parseRange(url: URL, defaultDays = 30, isSuperAdmin = false): RangeResult {
  const fromParam = url.searchParams.get('from')
  const toParam = url.searchParams.get('to')

  const to = toParam ? new Date(`${toParam}T00:00:00`) : new Date()
  const from = fromParam
    ? new Date(`${fromParam}T00:00:00`)
    : new Date(to.getTime() - (defaultDays - 1) * 86400000)

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { ok: false, error: '日期格式错误' }
  }
  if (from.getTime() > to.getTime()) {
    return { ok: false, error: '起始日期不能晚于结束日期' }
  }
  const limitDays = maxRangeDays(isSuperAdmin)
  if (to.getTime() - from.getTime() > limitDays * 86400000) {
    return { ok: false, error: `查询区间不能超过 ${limitDays} 天` }
  }

  return {
    ok: true,
    from,
    to: endOfDay(to),
    fromStr: toDateStr(from),
    toStr: toDateStr(to),
  }
}

/** 解析门店范围：返回 null 表示全部门店（仅超管），否则返回授权门店 ID 数组。 */
export function resolveStoreIds(
  ctx: AuthContext,
  url: URL,
): { ok: true; storeIds: string[] | null } | { ok: false; error: string } {
  const storeId = url.searchParams.get('storeId')
  if (!storeId) {
    return { ok: true, storeIds: ctx.isSuperAdmin || ctx.storeIds === null ? null : ctx.storeIds }
  }
  if (ctx.storeIds !== null && !ctx.storeIds.includes(storeId)) {
    return { ok: false, error: '无权查看该门店' }
  }
  return { ok: true, storeIds: [storeId] }
}

/** Prisma 的 storeId 过滤片段。 */
export function storeWhere(storeIds: string[] | null): { storeId?: { in: string[] } } {
  return storeIds === null ? {} : { storeId: { in: storeIds } }
}

/** 生成闭区间内的每一天（YYYY-MM-DD）。 */
export function eachDay(from: Date, to: Date): string[] {
  const out: string[] = []
  const cur = new Date(from)
  cur.setHours(0, 0, 0, 0)
  const end = new Date(to)
  end.setHours(0, 0, 0, 0)
  while (cur.getTime() <= end.getTime()) {
    out.push(toDateStr(cur))
    cur.setDate(cur.getDate() + 1)
  }
  return out
}

export type SalesAggregate = {
  orderCount: number
  salesAmount: Amount
  costAmount: Amount
  grossProfit: Amount
  refundAmount: Amount
  itemCount: number
}

export function emptySalesAggregate(): SalesAggregate {
  return {
    orderCount: 0,
    salesAmount: dec(0),
    costAmount: dec(0),
    grossProfit: dec(0),
    refundAmount: dec(0),
    itemCount: 0,
  }
}

export function addOrder(agg: SalesAggregate, o: {
  totalAmount: string
  costAmount: string
  grossProfit: string
  refundedAmount: string
  itemCount?: number
}): void {
  agg.orderCount += 1
  agg.salesAmount = agg.salesAmount.plus(dec(o.totalAmount))
  agg.costAmount = agg.costAmount.plus(dec(o.costAmount))
  agg.grossProfit = agg.grossProfit.plus(dec(o.grossProfit))
  agg.refundAmount = agg.refundAmount.plus(dec(o.refundedAmount))
  agg.itemCount += o.itemCount ?? 0
}

export function serializeSalesAggregate(agg: SalesAggregate) {
  return {
    orderCount: agg.orderCount,
    salesAmount: toDbAmount(agg.salesAmount),
    costAmount: toDbAmount(agg.costAmount),
    grossProfit: toDbAmount(agg.grossProfit),
    refundAmount: toDbAmount(agg.refundAmount),
    itemCount: agg.itemCount,
    grossMargin: rate(agg.grossProfit, agg.salesAmount),
    avgOrderAmount:
      agg.orderCount > 0 ? toDbAmount(agg.salesAmount.div(agg.orderCount)) : '0.00',
  }
}

/** 百分比（两位小数字符串）。分母为 0 时返回 0.00。 */
export function rate(numerator: Amount, denominator: Amount): string {
  if (denominator.isZero()) return '0.00'
  return numerator.div(denominator).times(100).toDecimalPlaces(2).toFixed(2)
}

/** 环比变化率（百分比）。基期为 0 时返回 null，表示无法计算。 */
export function growthRate(current: Amount, previous: Amount): string | null {
  if (previous.isZero()) return null
  return current.minus(previous).div(previous).times(100).toDecimalPlaces(2).toFixed(2)
}

export type OrderRow = {
  id: string
  orderNo: string
  storeId: string
  storeName: string
  orderDate: Date
  totalAmount: string
  paidAmount: string
  discountAmount: string
  costAmount: string
  grossProfit: string
  refundedAmount: string
  salespersonId: string | null
  salespersonName: string | null
  itemCount: number
}

/** 拉取区间内的有效销售单（已排除作废单），按开单日期升序。
 *  【性能修复】加 take 上限，避免长区间/多门店时把整表载入内存导致 OOM。 */
export async function fetchOrders(params: {
  storeIds: string[] | null
  from: Date
  to: Date
  take?: number
}): Promise<OrderRow[]> {
  const rows = await prisma.salesOrder.findMany({
    where: {
      ...storeWhere(params.storeIds),
      status: { not: 'CANCELLED' },
      orderDate: { gte: params.from, lte: params.to },
    },
    take: params.take ?? MAX_REPORT_ROWS,
    select: {
      id: true,
      orderNo: true,
      storeId: true,
      orderDate: true,
      totalAmount: true,
      paidAmount: true,
      discountAmount: true,
      costAmount: true,
      grossProfit: true,
      refundedAmount: true,
      salespersonId: true,
      store: { select: { name: true } },
      salesperson: { select: { name: true } },
      items: { select: { quantity: true, refundedQty: true } },
    },
    orderBy: { orderDate: 'asc' },
  })

  return rows.map((r) => ({
    id: r.id,
    orderNo: r.orderNo,
    storeId: r.storeId,
    storeName: r.store.name,
    orderDate: r.orderDate,
    totalAmount: r.totalAmount.toString(),
    paidAmount: r.paidAmount.toString(),
    discountAmount: r.discountAmount.toString(),
    costAmount: r.costAmount.toString(),
    grossProfit: r.grossProfit.toString(),
    refundedAmount: r.refundedAmount.toString(),
    salespersonId: r.salespersonId,
    salespersonName: r.salesperson?.name ?? null,
    itemCount: r.items.reduce((acc, i) => acc + (i.quantity - i.refundedQty), 0),
  }))
}

export type ExpenseRow = {
  storeId: string
  storeName: string
  categoryId: string | null
  categoryName: string
  amount: string
  transactionDate: Date
}

/** 拉取区间内的费用支出流水（category = EXPENSE）。 */
export async function fetchExpenses(params: {
  storeIds: string[] | null
  from: Date
  to: Date
  take?: number
}): Promise<ExpenseRow[]> {
  const rows = await prisma.financeTransaction.findMany({
    where: {
      ...storeWhere(params.storeIds),
      direction: 'OUT',
      category: 'EXPENSE',
      transactionDate: { gte: params.from, lte: params.to },
    },
    take: params.take ?? MAX_REPORT_ROWS,
    select: {
      storeId: true,
      amount: true,
      transactionDate: true,
      store: { select: { name: true } },
      expenseCategory: { select: { id: true, name: true } },
    },
    orderBy: { transactionDate: 'asc' },
  })

  return rows.map((r) => ({
    storeId: r.storeId,
    storeName: r.store.name,
    categoryId: r.expenseCategory?.id ?? null,
    categoryName: r.expenseCategory?.name ?? '未分类',
    amount: r.amount.toString(),
    transactionDate: r.transactionDate,
  }))
}

/** CSV 单元格转义：含逗号/引号/换行时加引号，并防公式注入。 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`
  return s
}

/** 生成带 UTF-8 BOM 的 CSV（Excel 直接打开不乱码）。 */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')]
  for (const r of rows) lines.push(r.map(csvCell).join(','))
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/** CSV 下载响应。 */
export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}

/** 统一处理报表 API 的鉴权 + 区间 + 门店范围。 */
export async function prepareReport(
  request: Request,
  permission = 'report.view',
): Promise<
  | { ok: true; ctx: AuthContext; url: URL; storeIds: string[] | null; from: Date; to: Date; fromStr: string; toStr: string }
  | { ok: false; response: Response }
> {
  const { requireApiAuth } = await import('@/lib/auth')
  const { NextResponse } = await import('next/server')

  const auth = await requireApiAuth(permission)
  if (!auth.ok) return { ok: false, response: auth.response }

  const url = new URL(request.url)
  // 【性能修复】按角色收紧区间上限（普通 90 天 / 超管 366 天）
  const range = parseRange(url, 30, auth.ctx.isSuperAdmin)
  if (!range.ok) {
    return { ok: false, response: NextResponse.json({ error: range.error }, { status: 400 }) }
  }
  const scope = resolveStoreIds(auth.ctx, url)
  if (!scope.ok) {
    return { ok: false, response: NextResponse.json({ error: scope.error }, { status: 403 }) }
  }

  return {
    ok: true,
    ctx: auth.ctx,
    url,
    storeIds: scope.storeIds,
    from: range.from,
    to: range.to,
    fromStr: range.fromStr,
    toStr: range.toStr,
  }
}
