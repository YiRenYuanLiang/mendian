import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  canEditLog,
  hasAnyContent,
  normalizeInput,
  toWorkLogRow,
  WORKLOG_FIELDS,
  type WorkLogInput,
} from '@/lib/worklog'

export const dynamic = 'force-dynamic'

const fieldSchema = z.string().max(5000).nullable().optional()

const upsertSchema = z.object({
  storeId: z.string().uuid(),
  logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  content: fieldSchema,
  salesSummary: fieldSchema,
  recycleSummary: fieldSchema,
  repairSummary: fieldSchema,
  doneItems: fieldSchema,
  issues: fieldSchema,
  causes: fieldSchema,
  solutions: fieldSchema,
  pendingItems: fieldSchema,
  tomorrowPlan: fieldSchema,
  needBossHelp: fieldSchema,
  submit: z.boolean().optional(),
})

/** 解析日期字符串为本地零点，避免时区偏移导致跨日。 */
function parseDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function toInput(data: z.infer<typeof upsertSchema>): WorkLogInput {
  const out: WorkLogInput = {}
  for (const f of WORKLOG_FIELDS) {
    out[f.key] = data[f.key] ?? null
  }
  return out
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const status = url.searchParams.get('status')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const mine = url.searchParams.get('mine') === '1'
  const authorId = url.searchParams.get('authorId')
  const keyword = url.searchParams.get('keyword')?.trim()
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 100) || 100, 500)

  if (storeId && !canAccessStore(ctx, storeId)) {
    return NextResponse.json({ error: '无权查看该门店日志' }, { status: 403 })
  }

  const canReadOthers = ctx.isSuperAdmin || ctx.permissions.has('worklog.read')
  if (!canReadOthers && !mine && !authorId) {
    // 无查看他人权限时强制只看本人
    return NextResponse.json({ error: '无权限查看他人日志' }, { status: 403 })
  }

  const where: Record<string, unknown> = {}
  if (storeId) where.storeId = storeId
  else if (!ctx.isSuperAdmin && ctx.storeIds !== null) where.storeId = { in: ctx.storeIds }

  if (mine || !canReadOthers) where.authorId = ctx.userId
  else if (authorId) where.authorId = authorId

  if (status === 'DRAFT' || status === 'SUBMITTED') where.status = status
  if (from || to) {
    where.logDate = {
      ...(from ? { gte: parseDate(from) } : {}),
      ...(to ? { lte: parseDate(to) } : {}),
    }
  }
  if (keyword) {
    where.OR = WORKLOG_FIELDS.map((f) => ({
      [f.key]: { contains: keyword, mode: 'insensitive' as const },
    }))
  }

  const rows = await prisma.workLog.findMany({
    where,
    include: { store: { select: { name: true } }, _count: { select: { comments: true } } },
    orderBy: [{ logDate: 'desc' }, { createdAt: 'desc' }],
    take: limit,
  })

  const ids = rows.map((r) => r.id)
  const attCounts = ids.length
    ? await prisma.attachment.groupBy({
        by: ['ownerId'],
        where: { ownerType: 'WORK_LOG', ownerId: { in: ids } },
        _count: { _all: true },
      })
    : []
  const countMap = new Map(attCounts.map((a) => [a.ownerId, a._count._all]))

  return NextResponse.json({
    logs: rows.map((r) => toWorkLogRow(r, countMap.get(r.id) ?? 0)),
  })
}

/** 新建或覆盖当天日志（每人每天一份）。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('worklog.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = upsertSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!canAccessStore(ctx, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店提交日志' }, { status: 403 })
  }

  const logDate = parseDate(data.logDate)
  // 不允许补录未来日期
  const today = new Date()
  today.setHours(23, 59, 59, 999)
  if (logDate.getTime() > today.getTime()) {
    return NextResponse.json({ error: '不能提交未来日期的日志' }, { status: 400 })
  }

  const input = normalizeInput(toInput(data))
  if (!hasAnyContent(input)) {
    return NextResponse.json({ error: '请至少填写一项日志内容' }, { status: 400 })
  }

  const existing = await prisma.workLog.findUnique({
    where: { authorId_logDate: { authorId: ctx.userId, logDate } },
  })
  if (existing) {
    if (existing.storeId !== data.storeId) {
      return NextResponse.json(
        { error: '该日期已有一份属于其他门店的日志，请直接编辑现有日志' },
        { status: 409 },
      )
    }
    if (!canEditLog(ctx, existing)) {
      return NextResponse.json({ error: '该日期的日志已提交，不能修改' }, { status: 409 })
    }
  }

  const submit = data.submit === true
  const submittedAt = submit ? new Date() : null
  const status = submit ? 'SUBMITTED' : 'DRAFT'

  const saved = existing
    ? await prisma.workLog.update({
        where: { id: existing.id },
        data: { ...input, status, submittedAt },
      })
    : await prisma.workLog.create({
        data: {
          storeId: data.storeId,
          authorId: ctx.userId,
          authorName: ctx.displayName || ctx.username,
          logDate,
          ...input,
          status,
          submittedAt,
        },
      })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: submit ? 'WORKLOG_SUBMITTED' : 'WORKLOG_SAVED',
    module: '工作日志',
    targetType: 'work_log',
    targetId: saved.id,
    detail: { logDate: data.logDate, status },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: saved.id, status }, { status: existing ? 200 : 201 })
}
