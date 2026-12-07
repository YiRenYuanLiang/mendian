import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'

/** 日志状态。 */
export const WORKLOG_STATUSES = ['DRAFT', 'SUBMITTED'] as const
export type WorkLogStatus = (typeof WORKLOG_STATUSES)[number]

/** 日志正文字段（与需求书 5.13 一一对应）。 */
export const WORKLOG_FIELDS = [
  { key: 'content', label: '今日工作内容' },
  { key: 'salesSummary', label: '今日销售情况' },
  { key: 'recycleSummary', label: '今日回收情况' },
  { key: 'repairSummary', label: '今日维修情况' },
  { key: 'doneItems', label: '今日完成事项' },
  { key: 'issues', label: '今日遇到的问题' },
  { key: 'causes', label: '问题产生原因' },
  { key: 'solutions', label: '解决方案' },
  { key: 'pendingItems', label: '未完成事项' },
  { key: 'tomorrowPlan', label: '明日工作计划' },
  { key: 'needBossHelp', label: '需要老板协助的事项' },
] as const

export type WorkLogFieldKey = (typeof WORKLOG_FIELDS)[number]['key']

export type WorkLogInput = Partial<Record<WorkLogFieldKey, string | null>>

export class WorkLogError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'WorkLogError'
    this.status = status
  }
}

export type WorkLogRow = {
  id: string
  storeId: string
  storeName: string
  authorId: string
  authorName: string
  logDate: string
  status: string
  submittedAt: string | null
  createdAt: string
  updatedAt: string
  commentCount: number
  attachmentCount: number
} & Record<WorkLogFieldKey, string | null>

type WorkLogRecord = {
  id: string
  storeId: string
  authorId: string
  authorName: string
  logDate: Date
  content: string | null
  salesSummary: string | null
  recycleSummary: string | null
  repairSummary: string | null
  doneItems: string | null
  issues: string | null
  causes: string | null
  solutions: string | null
  pendingItems: string | null
  tomorrowPlan: string | null
  needBossHelp: string | null
  status: string
  submittedAt: Date | null
  createdAt: Date
  updatedAt: Date
  store?: { name: string } | null
  _count?: { comments: number }
}

/** 序列化为前端行结构。 */
export function toWorkLogRow(row: WorkLogRecord, attachmentCount = 0): WorkLogRow {
  return {
    id: row.id,
    storeId: row.storeId,
    storeName: row.store?.name ?? '',
    authorId: row.authorId,
    authorName: row.authorName,
    logDate: row.logDate.toISOString().slice(0, 10),
    status: row.status,
    submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    commentCount: row._count?.comments ?? 0,
    attachmentCount,
    content: row.content,
    salesSummary: row.salesSummary,
    recycleSummary: row.recycleSummary,
    repairSummary: row.repairSummary,
    doneItems: row.doneItems,
    issues: row.issues,
    causes: row.causes,
    solutions: row.solutions,
    pendingItems: row.pendingItems,
    tomorrowPlan: row.tomorrowPlan,
    needBossHelp: row.needBossHelp,
  }
}

/** 判断是否至少填写了一项内容。 */
export function hasAnyContent(input: WorkLogInput): boolean {
  return WORKLOG_FIELDS.some((f) => (input[f.key] ?? '').toString().trim().length > 0)
}

/** 规范化输入：去首尾空白，空串转 null，超长截断。 */
export function normalizeInput(input: WorkLogInput): WorkLogInput {
  const out: WorkLogInput = {}
  for (const f of WORKLOG_FIELDS) {
    const raw = input[f.key]
    if (raw === undefined) continue
    const v = (raw ?? '').toString().trim()
    out[f.key] = v.length === 0 ? null : v.slice(0, 5000)
  }
  return out
}

/** 是否可查看他人日志：本人、店长/老板（worklog.read）、超管。 */
export function canViewLog(
  ctx: AuthContext,
  log: { authorId: string; storeId: string },
): boolean {
  if (log.authorId === ctx.userId) return true
  if (ctx.isSuperAdmin) return true
  if (!ctx.permissions.has('worklog.read')) return false
  return (ctx.storeIds ?? []).includes(log.storeId)
}

/** 是否可编辑：仅作者本人且处于草稿状态。 */
export function canEditLog(
  ctx: AuthContext,
  log: { authorId: string; status: string },
): boolean {
  return log.authorId === ctx.userId && log.status === 'DRAFT'
}

/** 是否可点评：需要 worklog.review 且在门店范围内（或超管）。 */
export function canCommentLog(
  ctx: AuthContext,
  log: { authorId: string; storeId: string; status: string },
): boolean {
  if (ctx.isSuperAdmin) return true
  if (!ctx.permissions.has('worklog.review')) return false
  if (!(ctx.storeIds ?? []).includes(log.storeId)) return false
  // 已提交的日志才点评
  return log.status === 'SUBMITTED'
}

/** 日志提交情况统计（按日/门店）。 */
export async function workLogStats(input: {
  storeIds: string[] | null
  from: Date
  to: Date
}): Promise<{
  total: number
  submitted: number
  draft: number
  needBossHelp: number
  commented: number
  byStore: { storeId: string; storeName: string; total: number; submitted: number }[]
  byDate: { date: string; total: number; submitted: number }[]
}> {
  const rows = await prisma.workLog.findMany({
    where: {
      logDate: { gte: input.from, lte: input.to },
      ...(input.storeIds === null ? {} : { storeId: { in: input.storeIds } }),
    },
    select: {
      storeId: true,
      logDate: true,
      status: true,
      needBossHelp: true,
      store: { select: { name: true } },
      _count: { select: { comments: true } },
    },
  })

  const submitted = rows.filter((r) => r.status === 'SUBMITTED').length
  const byStoreMap = new Map<string, { storeName: string; total: number; submitted: number }>()
  const byDateMap = new Map<string, { total: number; submitted: number }>()

  for (const r of rows) {
    const s = byStoreMap.get(r.storeId) ?? {
      storeName: r.store.name,
      total: 0,
      submitted: 0,
    }
    s.total += 1
    if (r.status === 'SUBMITTED') s.submitted += 1
    byStoreMap.set(r.storeId, s)

    const d = r.logDate.toISOString().slice(0, 10)
    const dd = byDateMap.get(d) ?? { total: 0, submitted: 0 }
    dd.total += 1
    if (r.status === 'SUBMITTED') dd.submitted += 1
    byDateMap.set(d, dd)
  }

  return {
    total: rows.length,
    submitted,
    draft: rows.length - submitted,
    needBossHelp: rows.filter((r) => (r.needBossHelp ?? '').trim().length > 0).length,
    commented: rows.filter((r) => r._count.comments > 0).length,
    byStore: [...byStoreMap.entries()].map(([storeId, v]) => ({ storeId, ...v })),
    byDate: [...byDateMap.entries()]
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }
}
