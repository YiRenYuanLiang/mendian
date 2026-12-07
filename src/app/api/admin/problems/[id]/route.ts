import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, requireApiAuth } from '@/lib/auth'
import { listAttachments } from '@/lib/attachments'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'
import {
  canPerform,
  findSimilarProblems,
  isProblemStatus,
  performAction,
  ProblemError,
  PROBLEM_ACTIONS,
  PROBLEM_ACTION_NAMES,
  toProblemRow,
  type ProblemAction,
} from '@/lib/problems'

export const dynamic = 'force-dynamic'

const actionSchema = z.object({
  action: z.enum(PROBLEM_ACTIONS),
  rootCause: z.string().max(5000).nullable().optional(),
  solution: z.string().max(5000).nullable().optional(),
  executionFeedback: z.string().max(5000).nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
    .nullable()
    .optional(),
  reviewComment: z.string().max(2000).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
})

const commentSchema = z.object({
  content: z.string().trim().min(1, '请填写处理记录').max(2000),
})

type Ctx = { params: Promise<{ id: string }> }

async function loadProblem(id: string) {
  return prisma.problemReport.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      _count: { select: { comments: true } },
    },
  })
}

export async function GET(_request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('problem.read')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const problem = await loadProblem(id)
  if (!problem) return NextResponse.json({ error: '问题单不存在' }, { status: 404 })
  if (!canAccessStore(ctx, problem.storeId)) {
    return NextResponse.json({ error: '无权查看该门店问题' }, { status: 403 })
  }

  const [attachments, comments, assignments, similar] = await Promise.all([
    listAttachments('PROBLEM', id),
    prisma.problemComment.findMany({
      where: { problemId: id },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.problemAssignment.findMany({
      where: { problemId: id },
      orderBy: { createdAt: 'asc' },
    }),
    findSimilarProblems({ storeId: problem.storeId, title: problem.title, excludeId: id, limit: 5 }),
  ])

  const availableActions = PROBLEM_ACTIONS.filter((a) => {
    try {
      return canPerform(ctx, a, problem).ok
    } catch {
      return false
    }
  }).map((a) => ({ action: a, name: PROBLEM_ACTION_NAMES[a] }))

  return NextResponse.json({
    problem: toProblemRow(problem, attachments.length),
    attachments,
    comments: comments.map((c) => ({
      id: c.id,
      userId: c.userId,
      username: c.username,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
    })),
    assignments: assignments.map((a) => ({
      id: a.id,
      assigneeId: a.assigneeId,
      assigneeName: a.assigneeName,
      assignedByName: a.assignedByName,
      deadline: a.deadline ? a.deadline.toISOString().slice(0, 10) : null,
      note: a.note,
      createdAt: a.createdAt.toISOString(),
    })),
    similar,
    availableActions,
  })
}

/** 执行状态流转。 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('problem.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  try {
    const result = await performAction(ctx, id, {
      action: data.action as ProblemAction,
      rootCause: data.rootCause,
      solution: data.solution,
      executionFeedback: data.executionFeedback,
      assigneeId: data.assigneeId,
      dueDate: data.dueDate === undefined ? undefined : data.dueDate ? new Date(`${data.dueDate}T00:00:00Z`) : null,
      reviewComment: data.reviewComment,
      note: data.note,
    })

    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: `PROBLEM_${data.action}`,
      module: '问题',
      targetType: 'problem_report',
      targetId: id,
      detail: { status: result.status },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof ProblemError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}

/** 追加处理记录（不改变状态）。 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('problem.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const problem = await loadProblem(id)
  if (!problem) return NextResponse.json({ error: '问题单不存在' }, { status: 404 })
  if (!canAccessStore(ctx, problem.storeId)) {
    return NextResponse.json({ error: '无权操作该门店问题' }, { status: 403 })
  }
  if (!isProblemStatus(problem.status) || problem.status === 'CANCELLED') {
    return NextResponse.json({ error: '已取消的问题单不能追加记录' }, { status: 409 })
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

  const created = await prisma.problemComment.create({
    data: {
      problemId: id,
      userId: ctx.userId,
      username: ctx.displayName || ctx.username,
      content: parsed.data.content,
    },
  })

  // 处理记录是问题闭环的证据，需与工作日志点评一样留痕
  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'PROBLEM_COMMENTED',
    module: '问题',
    targetType: 'problem_report',
    targetId: id,
    detail: { problemNo: problem.problemNo, commentId: created.id },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: created.id }, { status: 201 })
}
