import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  createProblem,
  findSimilarProblems,
  isProblemCategory,
  isProblemPriority,
  toProblemRow,
} from '@/lib/problems'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid(),
  category: z.string().refine(isProblemCategory, '问题分类无效'),
  priority: z.string().refine(isProblemPriority, '优先级无效'),
  title: z.string().trim().min(2, '标题至少 2 个字').max(120),
  description: z.string().trim().min(2, '请填写问题描述').max(5000),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
    .nullable()
    .optional(),
  /** 提交前先做重复识别；为 true 时命中相似问题则返回 409 并列出候选。 */
  checkDuplicate: z.boolean().optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('problem.read')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const status = url.searchParams.get('status')
  const category = url.searchParams.get('category')
  const priority = url.searchParams.get('priority')
  const assigneeId = url.searchParams.get('assigneeId')
  const mine = url.searchParams.get('mine') === '1'
  const overdue = url.searchParams.get('overdue') === '1'
  const keyword = url.searchParams.get('keyword')?.trim()
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 100) || 100, 500)

  if (storeId && !canAccessStore(ctx, storeId)) {
    return NextResponse.json({ error: '无权查看该门店问题' }, { status: 403 })
  }

  const where: Record<string, unknown> = {}
  if (storeId) where.storeId = storeId
  else if (!ctx.isSuperAdmin && ctx.storeIds !== null) where.storeId = { in: ctx.storeIds }

  if (mine) {
    where.OR = [{ reporterId: ctx.userId }, { assigneeId: ctx.userId }]
  } else if (assigneeId) {
    where.assigneeId = assigneeId
  }
  if (status) where.status = status
  if (category) where.category = category
  if (priority) where.priority = priority
  if (keyword) {
    where.AND = [
      {
        OR: [
          { title: { contains: keyword, mode: 'insensitive' } },
          { description: { contains: keyword, mode: 'insensitive' } },
          { problemNo: { contains: keyword, mode: 'insensitive' } },
        ],
      },
    ]
  }
  if (overdue) {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    where.dueDate = { lt: today }
    where.status = { notIn: ['ARCHIVED', 'CANCELLED'] }
  }

  const rows = await prisma.problemReport.findMany({
    where,
    include: { store: { select: { name: true } }, _count: { select: { comments: true } } },
    orderBy: [{ createdAt: 'desc' }],
    take: limit,
  })

  const ids = rows.map((r) => r.id)
  const attCounts = ids.length
    ? await prisma.attachment.groupBy({
        by: ['ownerId'],
        where: { ownerType: 'PROBLEM', ownerId: { in: ids } },
        _count: { _all: true },
      })
    : []
  const countMap = new Map(attCounts.map((a) => [a.ownerId, a._count._all]))

  return NextResponse.json({
    problems: rows.map((r) => toProblemRow(r, countMap.get(r.id) ?? 0)),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('problem.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!canAccessStore(ctx, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店提交问题' }, { status: 403 })
  }

  const dueDate = data.dueDate ? new Date(`${data.dueDate}T00:00:00Z`) : null

  if (data.checkDuplicate) {
    const similar = await findSimilarProblems({ storeId: data.storeId, title: data.title })
    if (similar.length > 0) {
      return NextResponse.json(
        { error: '发现相似问题，请确认是否重复提交', similar },
        { status: 409 },
      )
    }
  }

  const created = await createProblem(ctx, {
    storeId: data.storeId,
    category: data.category,
    priority: data.priority,
    title: data.title,
    description: data.description,
    dueDate,
  })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'PROBLEM_CREATED',
    module: '问题',
    targetType: 'problem_report',
    targetId: created.id,
    detail: { problemNo: created.problemNo, category: data.category, priority: data.priority },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, ...created }, { status: 201 })
}
