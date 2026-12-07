import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  isArticleCategory,
  toArticleRow,
  visibilityWhere,
} from '@/lib/knowledge'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid().nullable().optional(),
  category: z.string().refine(isArticleCategory, '分类无效'),
  title: z.string().trim().min(2, '标题至少 2 个字').max(150),
  keywords: z.string().trim().max(300).nullable().optional(),
  content: z.string().trim().min(2, '请填写正文').max(50000),
  submit: z.boolean().optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('knowledge.read')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const url = new URL(request.url)
  const category = url.searchParams.get('category')
  const status = url.searchParams.get('status')
  const keyword = url.searchParams.get('keyword')?.trim()
  const mine = url.searchParams.get('mine') === '1'
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 100) || 100, 500)

  const where: Record<string, unknown> = { AND: [visibilityWhere(ctx)] }
  if (category) where.category = category
  if (status) where.status = status
  if (mine) where.authorId = ctx.userId
  if (keyword) {
    ;(where.AND as unknown[]).push({
      OR: [
        { title: { contains: keyword, mode: 'insensitive' } },
        { content: { contains: keyword, mode: 'insensitive' } },
        { keywords: { contains: keyword, mode: 'insensitive' } },
      ],
    })
  }

  const rows = await prisma.knowledgeArticle.findMany({
    where,
    include: {
      store: { select: { name: true } },
      sourceProblem: { select: { problemNo: true } },
    },
    orderBy: [{ updatedAt: 'desc' }],
    take: limit,
  })

  const ids = rows.map((r) => r.id)
  const attCounts = ids.length
    ? await prisma.attachment.groupBy({
        by: ['ownerId'],
        where: { ownerType: 'KNOWLEDGE', ownerId: { in: ids } },
        _count: { _all: true },
      })
    : []
  const countMap = new Map(attCounts.map((a) => [a.ownerId, a._count._all]))

  return NextResponse.json({
    articles: rows.map((r) => toArticleRow(r, countMap.get(r.id) ?? 0)),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('knowledge.write')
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

  // storeId 为空表示全公司共享，仅管理者可发布共享文章
  if (data.storeId) {
    if (!canAccessStore(ctx, data.storeId)) {
      return NextResponse.json({ error: '无权在该门店创建文章' }, { status: 403 })
    }
  } else if (!ctx.isSuperAdmin && !ctx.permissions.has('knowledge.review')) {
    return NextResponse.json({ error: '只有管理者可以创建全公司共享文章' }, { status: 403 })
  }

  const created = await prisma.knowledgeArticle.create({
    data: {
      storeId: data.storeId ?? null,
      category: data.category,
      title: data.title,
      keywords: data.keywords ?? null,
      content: data.content,
      status: data.submit ? 'PENDING_REVIEW' : 'DRAFT',
      authorId: ctx.userId,
      authorName: ctx.displayName || ctx.username,
    },
  })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'KNOWLEDGE_CREATED',
    module: '知识库',
    targetType: 'knowledge_article',
    targetId: created.id,
    detail: { title: created.title, status: created.status },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: created.id }, { status: 201 })
}
