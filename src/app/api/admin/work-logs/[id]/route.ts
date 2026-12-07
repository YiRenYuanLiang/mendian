import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { deleteAttachment, listAttachments } from '@/lib/attachments'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'
import {
  canCommentLog,
  canEditLog,
  canViewLog,
  hasAnyContent,
  normalizeInput,
  toWorkLogRow,
  WORKLOG_FIELDS,
  type WorkLogInput,
} from '@/lib/worklog'

export const dynamic = 'force-dynamic'

const fieldSchema = z.string().max(5000).nullable().optional()

const patchSchema = z.object({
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

const commentSchema = z.object({
  content: z.string().trim().min(1, '请填写点评内容').max(2000),
})

type Ctx = { params: Promise<{ id: string }> }

async function loadLog(id: string) {
  return prisma.workLog.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      _count: { select: { comments: true } },
    },
  })
}

export async function GET(_request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const log = await loadLog(id)
  if (!log) return NextResponse.json({ error: '日志不存在' }, { status: 404 })
  if (!canViewLog(ctx, log)) {
    return NextResponse.json({ error: '无权查看该日志' }, { status: 403 })
  }

  const [attachments, comments] = await Promise.all([
    listAttachments('WORK_LOG', id),
    prisma.workLogComment.findMany({
      where: { logId: id },
      orderBy: { createdAt: 'asc' },
    }),
  ])

  return NextResponse.json({
    log: toWorkLogRow(log, attachments.length),
    attachments,
    comments: comments.map((c) => ({
      id: c.id,
      userId: c.userId,
      username: c.username,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
    })),
    canEdit: canEditLog(ctx, log),
    canComment: canCommentLog(ctx, log),
  })
}

/** 修改草稿或提交。 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('worklog.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const log = await loadLog(id)
  if (!log) return NextResponse.json({ error: '日志不存在' }, { status: 404 })
  if (!canEditLog(ctx, log)) {
    return NextResponse.json({ error: '只有本人未提交的日志可以修改' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const raw: WorkLogInput = {}
  for (const f of WORKLOG_FIELDS) {
    if (data[f.key] !== undefined) raw[f.key] = data[f.key] ?? null
  }
  const input = normalizeInput(raw)

  // 合并后校验内容非空
  const merged: WorkLogInput = {}
  for (const f of WORKLOG_FIELDS) {
    merged[f.key] = f.key in input ? (input[f.key] ?? null) : (log[f.key] ?? null)
  }
  if (!hasAnyContent(merged)) {
    return NextResponse.json({ error: '请至少填写一项日志内容' }, { status: 400 })
  }

  const submit = data.submit === true
  const updated = await prisma.workLog.update({
    where: { id },
    data: {
      ...input,
      ...(submit ? { status: 'SUBMITTED', submittedAt: new Date() } : {}),
    },
  })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: submit ? 'WORKLOG_SUBMITTED' : 'WORKLOG_UPDATED',
    module: '工作日志',
    targetType: 'work_log',
    targetId: id,
    detail: { submit },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: updated.id, status: updated.status })
}

/** 点评日志。 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('worklog.review')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const log = await loadLog(id)
  if (!log) return NextResponse.json({ error: '日志不存在' }, { status: 404 })
  if (!canCommentLog(ctx, log)) {
    return NextResponse.json({ error: '无权点评该日志（需已提交且在门店范围内）' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = commentSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  const created = await prisma.workLogComment.create({
    data: {
      logId: id,
      userId: ctx.userId,
      username: ctx.displayName || ctx.username,
      content: parsed.data.content,
    },
  })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'WORKLOG_COMMENTED',
    module: '工作日志',
    targetType: 'work_log',
    targetId: id,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: created.id }, { status: 201 })
}

/** 删除草稿（已提交的日志不可删除，保留审计痕迹）。 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('worklog.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const log = await loadLog(id)
  if (!log) return NextResponse.json({ error: '日志不存在' }, { status: 404 })
  if (log.authorId !== ctx.userId && !ctx.isSuperAdmin) {
    return NextResponse.json({ error: '只能删除本人的日志草稿' }, { status: 403 })
  }
  if (log.status !== 'DRAFT') {
    return NextResponse.json({ error: '已提交的日志不能删除' }, { status: 409 })
  }

  const attachments = await listAttachments('WORK_LOG', id)
  for (const a of attachments) {
    await deleteAttachment(a.id)
  }
  await prisma.workLog.delete({ where: { id } })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'WORKLOG_DELETED',
    module: '工作日志',
    targetType: 'work_log',
    targetId: id,
    detail: { logDate: log.logDate.toISOString().slice(0, 10) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
