import { Prisma } from '@/generated/prisma/client'

import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { nextDocNo } from '@/lib/inventory'

/**
 * 问题状态机：提交 → 原因分析 → 指派 → 处理 → 审核 → 归档。
 * 审核不通过可退回处理；提交人在未指派前可撤回。
 */
export const PROBLEM_STATUSES = [
  'SUBMITTED',
  'ANALYZING',
  'ASSIGNED',
  'PROCESSING',
  'REVIEWING',
  'ARCHIVED',
  'CANCELLED',
] as const
export type ProblemStatus = (typeof PROBLEM_STATUSES)[number]

export const PROBLEM_STATUS_NAMES: Record<ProblemStatus, string> = {
  SUBMITTED: '已提交',
  ANALYZING: '原因分析',
  ASSIGNED: '已指派',
  PROCESSING: '处理中',
  REVIEWING: '待审核',
  ARCHIVED: '已归档',
  CANCELLED: '已取消',
}

export const PROBLEM_CATEGORIES = [
  { code: 'SALES', name: '销售' },
  { code: 'INVENTORY', name: '库存' },
  { code: 'FINANCE', name: '财务' },
  { code: 'SYSTEM', name: '系统' },
  { code: 'SERVICE', name: '客户服务' },
  { code: 'OTHER', name: '其他' },
] as const
export type ProblemCategory = (typeof PROBLEM_CATEGORIES)[number]['code']

export const PROBLEM_PRIORITIES = [
  { code: 'LOW', name: '低' },
  { code: 'MEDIUM', name: '中' },
  { code: 'HIGH', name: '高' },
  { code: 'URGENT', name: '紧急' },
] as const
export type ProblemPriority = (typeof PROBLEM_PRIORITIES)[number]['code']

export function isProblemStatus(v: unknown): v is ProblemStatus {
  return typeof v === 'string' && (PROBLEM_STATUSES as readonly string[]).includes(v)
}
export function isProblemCategory(v: unknown): v is ProblemCategory {
  return typeof v === 'string' && PROBLEM_CATEGORIES.some((c) => c.code === v)
}
export function isProblemPriority(v: unknown): v is ProblemPriority {
  return typeof v === 'string' && PROBLEM_PRIORITIES.some((p) => p.code === v)
}

/** 流转动作：每个动作有唯一目标状态、所需权限与必填字段。 */
export const PROBLEM_ACTIONS = [
  'ANALYZE', // 填写原因分析
  'ASSIGN', // 指派负责人
  'START', // 开始处理（填写方案）
  'FEEDBACK', // 提交执行反馈，转待审核
  'APPROVE', // 审核通过并归档
  'REJECT', // 审核退回继续处理
  'CANCEL', // 撤回
] as const
export type ProblemAction = (typeof PROBLEM_ACTIONS)[number]

export const PROBLEM_ACTION_NAMES: Record<ProblemAction, string> = {
  ANALYZE: '填写原因分析',
  ASSIGN: '指派负责人',
  START: '开始处理',
  FEEDBACK: '提交执行反馈',
  APPROVE: '审核通过并归档',
  REJECT: '退回继续处理',
  CANCEL: '撤回问题',
}

type TransitionRule = {
  from: ProblemStatus[]
  to: ProblemStatus
  /** 需要的权限点；为空表示提交人或处理人即可。 */
  permission?: string
  /** 是否必须是当前处理人。 */
  assigneeOnly?: boolean
  /** 是否允许提交人本人操作（撤回）。 */
  reporterAllowed?: boolean
}

const TRANSITIONS: Record<ProblemAction, TransitionRule> = {
  ANALYZE: { from: ['SUBMITTED'], to: 'ANALYZING', permission: 'problem.manage' },
  ASSIGN: {
    from: ['SUBMITTED', 'ANALYZING', 'ASSIGNED', 'PROCESSING'],
    to: 'ASSIGNED',
    permission: 'problem.manage',
  },
  START: { from: ['ASSIGNED'], to: 'PROCESSING', assigneeOnly: true, permission: 'problem.write' },
  FEEDBACK: {
    from: ['PROCESSING'],
    to: 'REVIEWING',
    assigneeOnly: true,
    permission: 'problem.write',
  },
  APPROVE: { from: ['REVIEWING'], to: 'ARCHIVED', permission: 'problem.manage' },
  REJECT: { from: ['REVIEWING'], to: 'PROCESSING', permission: 'problem.manage' },
  CANCEL: {
    from: ['SUBMITTED', 'ANALYZING'],
    to: 'CANCELLED',
    reporterAllowed: true,
    permission: 'problem.write',
  },
}

export class ProblemError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'ProblemError'
    this.status = status
  }
}

export type ProblemRow = {
  id: string
  problemNo: string
  storeId: string
  storeName: string
  reporterId: string
  reporterName: string
  category: string
  categoryName: string
  priority: string
  priorityName: string
  title: string
  description: string
  status: string
  statusName: string
  assigneeId: string | null
  assigneeName: string | null
  dueDate: string | null
  rootCause: string | null
  solution: string | null
  executionFeedback: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewComment: string | null
  closedAt: string | null
  isOverdue: boolean
  createdAt: string
  updatedAt: string
  commentCount: number
  attachmentCount: number
}

export function categoryName(code: string): string {
  return PROBLEM_CATEGORIES.find((c) => c.code === code)?.name ?? code
}
export function priorityName(code: string): string {
  return PROBLEM_PRIORITIES.find((p) => p.code === code)?.name ?? code
}
export function statusName(code: string): string {
  return isProblemStatus(code) ? PROBLEM_STATUS_NAMES[code] : code
}

/** 未归档且已过截止日期视为超期。 */
export function isOverdue(dueDate: Date | null, status: string): boolean {
  if (!dueDate) return false
  if (status === 'ARCHIVED' || status === 'CANCELLED') return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return dueDate.getTime() < today.getTime()
}

function toDateStr(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null
}

/** 序列化为前端行结构。 */
export function toProblemRow(
  p: {
    id: string
    problemNo: string
    storeId: string
    reporterId: string
    reporterName: string
    category: string
    priority: string
    title: string
    description: string
    status: string
    assigneeId: string | null
    assigneeName: string | null
    dueDate: Date | null
    rootCause: string | null
    solution: string | null
    executionFeedback: string | null
    reviewedByName: string | null
    reviewedAt: Date | null
    reviewComment: string | null
    closedAt: Date | null
    createdAt: Date
    updatedAt: Date
    store?: { name: string } | null
    _count?: { comments: number }
  },
  attachmentCount = 0,
): ProblemRow {
  return {
    id: p.id,
    problemNo: p.problemNo,
    storeId: p.storeId,
    storeName: p.store?.name ?? '',
    reporterId: p.reporterId,
    reporterName: p.reporterName,
    category: p.category,
    categoryName: categoryName(p.category),
    priority: p.priority,
    priorityName: priorityName(p.priority),
    title: p.title,
    description: p.description,
    status: p.status,
    statusName: statusName(p.status),
    assigneeId: p.assigneeId,
    assigneeName: p.assigneeName,
    dueDate: toDateStr(p.dueDate),
    rootCause: p.rootCause,
    solution: p.solution,
    executionFeedback: p.executionFeedback,
    reviewedByName: p.reviewedByName,
    reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
    reviewComment: p.reviewComment,
    closedAt: p.closedAt ? p.closedAt.toISOString() : null,
    isOverdue: isOverdue(p.dueDate, p.status),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    commentCount: p._count?.comments ?? 0,
    attachmentCount,
  }
}

/** 校验某动作在当前状态下是否可执行，返回目标状态。 */
export function nextStatus(action: ProblemAction, current: string): ProblemStatus {
  const rule = TRANSITIONS[action]
  if (!rule.from.includes(current as ProblemStatus)) {
    throw new ProblemError(
      `当前状态「${statusName(current)}」不能执行「${PROBLEM_ACTION_NAMES[action]}」`,
      409,
    )
  }
  return rule.to
}

/** 判断当前用户能否执行某动作（不含状态校验）。 */
export function canPerform(
  ctx: AuthContext,
  action: ProblemAction,
  problem: { reporterId: string; assigneeId: string | null },
): { ok: true } | { ok: false; reason: string } {
  const rule = TRANSITIONS[action]
  if (rule.permission && !ctx.isSuperAdmin && !ctx.permissions.has(rule.permission)) {
    return { ok: false, reason: `缺少权限 ${rule.permission}` }
  }
  if (rule.assigneeOnly) {
    // 处理人本人，或拥有指派/审核权限的管理者
    const isAssignee = problem.assigneeId === ctx.userId
    const isManager = ctx.isSuperAdmin || ctx.permissions.has('problem.manage')
    if (!isAssignee && !isManager) {
      return { ok: false, reason: '只有问题负责人或管理者可以执行此操作' }
    }
  }
  if (rule.reporterAllowed) {
    const isReporter = problem.reporterId === ctx.userId
    const isManager = ctx.isSuperAdmin || ctx.permissions.has('problem.manage')
    if (!isReporter && !isManager) {
      return { ok: false, reason: '只有提交人或管理者可以撤回' }
    }
  }
  return { ok: true }
}

export type CreateProblemInput = {
  storeId: string
  category: ProblemCategory
  priority: ProblemPriority
  title: string
  description: string
  dueDate?: Date | null
}

/** 创建问题单。 */
export async function createProblem(
  ctx: AuthContext,
  input: CreateProblemInput,
): Promise<{ id: string; problemNo: string }> {
  return prisma.$transaction(async (tx) => {
    const no = await nextDocNo(tx, 'WT')
    const created = await tx.problemReport.create({
      data: {
        problemNo: no,
        storeId: input.storeId,
        reporterId: ctx.userId,
        reporterName: ctx.displayName || ctx.username,
        category: input.category,
        priority: input.priority,
        title: input.title,
        description: input.description,
        dueDate: input.dueDate ?? null,
        status: 'SUBMITTED',
      },
    })
    return { id: created.id, problemNo: created.problemNo }
  })
}

export type ActionInput = {
  action: ProblemAction
  rootCause?: string | null
  solution?: string | null
  executionFeedback?: string | null
  assigneeId?: string | null
  dueDate?: Date | null
  reviewComment?: string | null
  note?: string | null
}

/**
 * 执行状态流转。所有字段更新、评论记录、指派历史在同一事务内完成。
 */
export async function performAction(
  ctx: AuthContext,
  problemId: string,
  input: ActionInput,
): Promise<{ id: string; status: string }> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      {
        id: string
        status: string
        store_id: string
        reporter_id: string
        assignee_id: string | null
      }[]
    >`
      SELECT id, status, store_id, reporter_id, assignee_id
      FROM problem_reports
      WHERE id = ${problemId}::uuid
      FOR UPDATE
    `
    const row = rows[0]
    if (!row) throw new ProblemError('问题单不存在', 404)

    // 门店范围强制校验
    if (!ctx.isSuperAdmin && !(ctx.storeIds ?? []).includes(row.store_id)) {
      throw new ProblemError('无权操作其他门店的问题单', 403)
    }

    const target = nextStatus(input.action, row.status)
    const perm = canPerform(ctx, input.action, {
      reporterId: row.reporter_id,
      assigneeId: row.assignee_id,
    })
    if (!perm.ok) throw new ProblemError(perm.reason, 403)

    const data: Prisma.ProblemReportUncheckedUpdateInput = { status: target }
    let commentText = input.note?.trim() || ''

    switch (input.action) {
      case 'ANALYZE': {
        if (!input.rootCause?.trim()) throw new ProblemError('请填写原因分析')
        data.rootCause = input.rootCause.trim()
        commentText = commentText || `填写原因分析：${data.rootCause}`
        break
      }
      case 'ASSIGN': {
        if (!input.assigneeId) throw new ProblemError('请选择负责人')
        const assignee = await tx.user.findUnique({ where: { id: input.assigneeId } })
        if (!assignee || assignee.status !== 'ACTIVE') {
          throw new ProblemError('负责人不存在或已停用', 404)
        }
        data.assigneeId = assignee.id
        data.assigneeName = assignee.displayName || assignee.username
        if (input.dueDate !== undefined) data.dueDate = input.dueDate
        await tx.problemAssignment.create({
          data: {
            problemId,
            assigneeId: assignee.id,
            assigneeName: data.assigneeName,
            assignedById: ctx.userId,
            assignedByName: ctx.displayName || ctx.username,
            deadline: input.dueDate ?? null,
            note: input.note?.trim() || null,
          },
        })
        commentText =
          commentText ||
          `指派给 ${data.assigneeName}` + (input.dueDate ? `，截止 ${toDateStr(input.dueDate)}` : '')
        break
      }
      case 'START': {
        if (!input.solution?.trim()) throw new ProblemError('请填写处理方案')
        data.solution = input.solution.trim()
        commentText = commentText || `开始处理，方案：${data.solution}`
        break
      }
      case 'FEEDBACK': {
        if (!input.executionFeedback?.trim()) throw new ProblemError('请填写执行反馈')
        data.executionFeedback = input.executionFeedback.trim()
        commentText = commentText || `执行反馈：${data.executionFeedback}`
        break
      }
      case 'APPROVE': {
        data.reviewedBy = ctx.userId
        data.reviewedByName = ctx.displayName || ctx.username
        data.reviewedAt = new Date()
        data.reviewComment = input.reviewComment?.trim() || null
        data.closedAt = new Date()
        commentText = commentText || `审核通过并归档${data.reviewComment ? `：${data.reviewComment}` : ''}`
        break
      }
      case 'REJECT': {
        if (!input.reviewComment?.trim()) throw new ProblemError('退回时请填写审核意见')
        data.reviewComment = input.reviewComment.trim()
        commentText = `审核退回：${data.reviewComment}`
        break
      }
      case 'CANCEL': {
        data.closedAt = new Date()
        commentText = commentText || '问题已撤回'
        break
      }
    }

    await tx.problemReport.update({ where: { id: problemId }, data })
    await tx.problemComment.create({
      data: {
        problemId,
        userId: ctx.userId,
        username: ctx.displayName || ctx.username,
        content: commentText,
      },
    })

    return { id: problemId, status: target }
  })
}

/**
 * 重复问题识别：按标题关键词在同门店近 180 天内查找相似问题。
 * 采用「标题分词 + 关键词重叠」评分，避免引入全文检索扩展。
 */
export async function findSimilarProblems(input: {
  storeId: string
  title: string
  excludeId?: string
  limit?: number
}): Promise<{ id: string; problemNo: string; title: string; status: string; score: number }[]> {
  const cleaned = input.title.replace(/[\s　]+/g, '')
  if (cleaned.length < 2) return []

  // 取 2 字滑窗作为词元，兼顾中文短标题
  const tokens = new Set<string>()
  for (let i = 0; i + 2 <= cleaned.length && tokens.size < 12; i += 1) {
    tokens.add(cleaned.slice(i, i + 2))
  }
  const tokenList = [...tokens]
  if (tokenList.length === 0) return []

  const since = new Date()
  since.setDate(since.getDate() - 180)

  const candidates = await prisma.problemReport.findMany({
    where: {
      storeId: input.storeId,
      createdAt: { gte: since },
      ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
      OR: tokenList.map((t) => ({ title: { contains: t, mode: 'insensitive' as const } })),
    },
    select: { id: true, problemNo: true, title: true, status: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })

  return candidates
    .map((c) => {
      const hit = tokenList.filter((t) => c.title.toLowerCase().includes(t.toLowerCase())).length
      return { ...c, score: hit / tokenList.length }
    })
    .filter((c) => c.score >= 0.4)
    .sort((a, b) => b.score - a.score)
    .slice(0, input.limit ?? 5)
}

/** 问题统计：解决率、超期数、平均处理时长（小时）。 */
export async function problemStats(input: {
  storeIds: string[] | null
  from: Date
  to: Date
}): Promise<{
  total: number
  archived: number
  cancelled: number
  open: number
  overdue: number
  resolveRate: string
  avgHandleHours: string | null
  byStatus: { status: string; statusName: string; count: number }[]
  byCategory: { category: string; categoryName: string; count: number }[]
  byPriority: { priority: string; priorityName: string; count: number }[]
}> {
  const where: Prisma.ProblemReportWhereInput = {
    createdAt: { gte: input.from, lte: input.to },
    ...(input.storeIds === null ? {} : { storeId: { in: input.storeIds } }),
  }
  const rows = await prisma.problemReport.findMany({
    where,
    select: {
      status: true,
      category: true,
      priority: true,
      dueDate: true,
      createdAt: true,
      closedAt: true,
    },
  })

  const total = rows.length
  const archived = rows.filter((r) => r.status === 'ARCHIVED').length
  const cancelled = rows.filter((r) => r.status === 'CANCELLED').length
  const open = total - archived - cancelled
  const overdue = rows.filter((r) => isOverdue(r.dueDate, r.status)).length

  const handled = rows.filter((r) => r.status === 'ARCHIVED' && r.closedAt)
  const avgHours = handled.length
    ? handled.reduce((acc, r) => {
        const h = (r.closedAt!.getTime() - r.createdAt.getTime()) / 3_600_000
        return acc + Math.max(0, h)
      }, 0) / handled.length
    : null

  const count = <T extends string>(key: (r: (typeof rows)[number]) => T) => {
    const m = new Map<T, number>()
    for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1)
    return m
  }

  const statusMap = count((r) => r.status)
  const catMap = count((r) => r.category)
  const priMap = count((r) => r.priority)

  // 解决率 = 已归档 ÷（总数 − 已取消）
  const denom = total - cancelled
  const resolveRate = denom > 0 ? ((archived / denom) * 100).toFixed(1) : '0.0'

  return {
    total,
    archived,
    cancelled,
    open,
    overdue,
    resolveRate,
    avgHandleHours: avgHours === null ? null : avgHours.toFixed(1),
    byStatus: PROBLEM_STATUSES.map((s) => ({
      status: s,
      statusName: PROBLEM_STATUS_NAMES[s],
      count: statusMap.get(s) ?? 0,
    })),
    byCategory: PROBLEM_CATEGORIES.map((c) => ({
      category: c.code,
      categoryName: c.name,
      count: catMap.get(c.code) ?? 0,
    })),
    byPriority: PROBLEM_PRIORITIES.map((p) => ({
      priority: p.code,
      priorityName: p.name,
      count: priMap.get(p.code) ?? 0,
    })),
  }
}
