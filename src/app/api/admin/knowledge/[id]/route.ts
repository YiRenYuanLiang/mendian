import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { listAttachments } from '@/lib/attachments'
import { prisma } from '@/lib/db'
import {
  canEditArticle,
  canReviewArticle,
  isArticleCategory,
  toArticleRow,
  visibilityWhere,
} from '@/lib/knowledge'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  category: z.string().refine(isArticleCategory, '分类无效').optional(),
  title: z.string().trim().min(2).max(150).optional(),
  keywords: z.string().trim().max(300).nullable().optional(),
  content: z.string().trim().min(2).max(50000).optional(),
  /** 提交审核 */
  submit: z.boolean().optional(),
  /** 审核动作：APPROVE 发布 / REJECT 退回草稿 / ARCHIVE 归档 */
  review: z.enum(['APPROVE', 'REJECT', 'ARCHIVE']).optional(),
  reviewComment: z.string().max(2000).nullable().optional(),
})

type Ctx = { params: Promise<{ id: string }> }

async function loadArticle(id: string) {
  return prisma.knowledgeArticle.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      sourceProblem: { select: { problemNo: true } },
    },
  })
}

export async function GET(_request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('knowledge.read')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const article = await loadArticle(id)
  if (!article) return NextResponse.json({ error: '文章不存在' }, { status: 404 })

  // 可见性校验：必须满足列表同样的条件
  const visible = await prisma.knowledgeArticle.findFirst({
    where: { AND: [{ id }, visibilityWhere(ctx)] },
    select: { id: true },
  })
  if (!visible) return NextResponse.json({ error: '无权查看该文章' }, { status: 403 })

  // 浏览次数自增（不阻塞响应）
  await prisma.knowledgeArticle
    .update({ where: { id }, data: { viewCount: { increment: 1 } } })
    .catch(() => undefined)

  const attachments = await listAttachments('KNOWLEDGE', id)

  return NextResponse.json({
    article: toArticleRow({ ...article, viewCount: article.viewCount + 1 }, attachments.length),
    attachments,
    canEdit: canEditArticle(ctx, article),
    canReview: canReviewArticle(ctx),
  })
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('knowledge.write')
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
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const article = await loadArticle(id)
  if (!article) return NextResponse.json({ error: '文章不存在' }, { status: 404 })

  // 审核分支
  if (data.review) {
    if (!canReviewArticle(ctx)) {
      return NextResponse.json({ error: '无审核权限' }, { status: 403 })
    }
    if (data.review === 'ARCHIVE') {
      if (article.status !== 'PUBLISHED') {
        return NextResponse.json({ error: '只有已发布的文章可以归档' }, { status: 409 })
      }
    } else if (article.status !== 'PENDING_REVIEW') {
      return NextResponse.json({ error: '只有待审核的文章可以审核' }, { status: 409 })
    }
    if (data.review === 'REJECT' && !data.reviewComment?.trim()) {
      return NextResponse.json({ error: '退回时请填写审核意见' }, { status: 400 })
    }

    const status =
      data.review === 'APPROVE' ? 'PUBLISHED' : data.review === 'REJECT' ? 'DRAFT' : 'ARCHIVED'

    const updated = await prisma.knowledgeArticle.update({
      where: { id },
      data: {
        status,
        reviewedBy: ctx.userId,
        reviewedByName: ctx.displayName || ctx.username,
        reviewedAt: new Date(),
        reviewComment: data.reviewComment ?? null,
      },
    })

    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: `KNOWLEDGE_${data.review}`,
      module: '知识库',
      targetType: 'knowledge_article',
      targetId: id,
      detail: { status },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, id, status: updated.status })
  }

  // 编辑分支
  if (!canEditArticle(ctx, article)) {
    return NextResponse.json({ error: '无权编辑该文章' }, { status: 403 })
  }
  if (article.status === 'ARCHIVED') {
    return NextResponse.json({ error: '已归档的文章不能编辑' }, { status: 409 })
  }

  const updateData: Record<string, unknown> = {}
  if (data.category !== undefined) updateData.category = data.category
  if (data.title !== undefined) updateData.title = data.title
  if (data.keywords !== undefined) updateData.keywords = data.keywords
  if (data.content !== undefined) updateData.content = data.content
  if (data.submit) {
    if (article.status === 'PUBLISHED') {
      return NextResponse.json({ error: '文章已发布，无需重复提交' }, { status: 409 })
    }
    updateData.status = 'PENDING_REVIEW'
  }

  const updated = await prisma.knowledgeArticle.update({ where: { id }, data: updateData })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: data.submit ? 'KNOWLEDGE_SUBMITTED' : 'KNOWLEDGE_UPDATED',
    module: '知识库',
    targetType: 'knowledge_article',
    targetId: id,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id, status: updated.status })
}

/** 删除文章：仅草稿可删，已发布/归档保留。 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth('knowledge.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const article = await loadArticle(id)
  if (!article) return NextResponse.json({ error: '文章不存在' }, { status: 404 })
  if (article.status !== 'DRAFT') {
    return NextResponse.json({ error: '只有草稿可以删除；已发布或归档的文章请用归档操作' }, { status: 409 })
  }
  if (article.authorId !== ctx.userId && !canReviewArticle(ctx)) {
    return NextResponse.json({ error: '只能删除本人的草稿' }, { status: 403 })
  }

  const { deleteAttachment } = await import('@/lib/attachments')
  const attachments = await listAttachments('KNOWLEDGE', id)
  for (const a of attachments) {
    await deleteAttachment(a.id)
  }
  await prisma.knowledgeArticle.delete({ where: { id } })

  await writeAudit({
    userId: ctx.userId,
    username: ctx.username,
    action: 'KNOWLEDGE_DELETED',
    module: '知识库',
    targetType: 'knowledge_article',
    targetId: id,
    detail: { title: article.title },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
