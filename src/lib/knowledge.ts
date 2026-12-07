import { Prisma } from '@/generated/prisma/client'

import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'

/** 文章状态：草稿 → 待审核 → 已发布 → 已归档。 */
export const ARTICLE_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'ARCHIVED'] as const
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number]

export const ARTICLE_STATUS_NAMES: Record<ArticleStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  PUBLISHED: '已发布',
  ARCHIVED: '已归档',
}

export const ARTICLE_CATEGORIES = [
  { code: 'SOP', name: '标准流程 SOP' },
  { code: 'SALES', name: '销售技巧' },
  { code: 'INVENTORY', name: '库存管理' },
  { code: 'FINANCE', name: '财务规范' },
  { code: 'SYSTEM', name: '系统操作' },
  { code: 'SERVICE', name: '客户服务' },
  { code: 'EXPERIENCE', name: '经验分享' },
  { code: 'OTHER', name: '其他' },
] as const
export type ArticleCategory = (typeof ARTICLE_CATEGORIES)[number]['code']

export function isArticleStatus(v: unknown): v is ArticleStatus {
  return typeof v === 'string' && (ARTICLE_STATUSES as readonly string[]).includes(v)
}
export function isArticleCategory(v: unknown): v is ArticleCategory {
  return typeof v === 'string' && ARTICLE_CATEGORIES.some((c) => c.code === v)
}
export function articleCategoryName(code: string): string {
  return ARTICLE_CATEGORIES.find((c) => c.code === code)?.name ?? code
}
export function articleStatusName(code: string): string {
  return isArticleStatus(code) ? ARTICLE_STATUS_NAMES[code] : code
}

export class KnowledgeError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'KnowledgeError'
    this.status = status
  }
}

export type ArticleRow = {
  id: string
  storeId: string | null
  storeName: string
  sourceProblemId: string | null
  sourceProblemNo: string | null
  category: string
  categoryName: string
  title: string
  keywords: string | null
  content: string
  status: string
  statusName: string
  authorId: string
  authorName: string
  reviewedByName: string | null
  reviewedAt: string | null
  reviewComment: string | null
  viewCount: number
  createdAt: string
  updatedAt: string
  attachmentCount: number
}

type ArticleRecord = {
  id: string
  storeId: string | null
  sourceProblemId: string | null
  category: string
  title: string
  keywords: string | null
  content: string
  status: string
  authorId: string
  authorName: string
  reviewedByName: string | null
  reviewedAt: Date | null
  reviewComment: string | null
  viewCount: number
  createdAt: Date
  updatedAt: Date
  store?: { name: string } | null
  sourceProblem?: { problemNo: string } | null
}

export function toArticleRow(row: ArticleRecord, attachmentCount = 0): ArticleRow {
  return {
    id: row.id,
    storeId: row.storeId,
    storeName: row.store?.name ?? '全公司共享',
    sourceProblemId: row.sourceProblemId,
    sourceProblemNo: row.sourceProblem?.problemNo ?? null,
    category: row.category,
    categoryName: articleCategoryName(row.category),
    title: row.title,
    keywords: row.keywords,
    content: row.content,
    status: row.status,
    statusName: articleStatusName(row.status),
    authorId: row.authorId,
    authorName: row.authorName,
    reviewedByName: row.reviewedByName,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    reviewComment: row.reviewComment,
    viewCount: row.viewCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    attachmentCount,
  }
}

/**
 * 可见性过滤：
 * - 已发布：全员可见（企业知识库跨店共享）
 * - 草稿/待审核：仅作者本人与有审核权限的管理者（本门店或全公司）
 * - 已归档：与已发布一致（历史可查），但不再出现在默认列表
 */
export function visibilityWhere(ctx: AuthContext): Prisma.KnowledgeArticleWhereInput {
  if (ctx.isSuperAdmin) return {}
  const isReviewer = ctx.permissions.has('knowledge.review')
  const storeIds = ctx.storeIds ?? []
  if (isReviewer) {
    return {
      OR: [
        { status: { in: ['PUBLISHED', 'ARCHIVED'] } },
        { authorId: ctx.userId },
        { storeId: null },
        { storeId: { in: storeIds } },
      ],
    }
  }
  return {
    OR: [{ status: { in: ['PUBLISHED', 'ARCHIVED'] } }, { authorId: ctx.userId }],
  }
}

/** 是否可编辑：作者本人且未发布，或有审核权限。 */
export function canEditArticle(
  ctx: AuthContext,
  article: { authorId: string; status: string },
): boolean {
  if (ctx.isSuperAdmin) return true
  if (ctx.permissions.has('knowledge.review')) return true
  return article.authorId === ctx.userId && article.status !== 'PUBLISHED' && article.status !== 'ARCHIVED'
}

/** 是否可审核：需要 knowledge.review。 */
export function canReviewArticle(ctx: AuthContext): boolean {
  return ctx.isSuperAdmin || ctx.permissions.has('knowledge.review')
}

/** 由已归档问题生成知识文章草稿。 */
export async function createFromProblem(
  ctx: AuthContext,
  problemId: string,
): Promise<{ id: string }> {
  const problem = await prisma.problemReport.findUnique({
    where: { id: problemId },
    select: {
      id: true,
      storeId: true,
      problemNo: true,
      title: true,
      description: true,
      category: true,
      rootCause: true,
      solution: true,
      executionFeedback: true,
      status: true,
    },
  })
  if (!problem) throw new KnowledgeError('问题单不存在', 404)
  if (problem.status !== 'ARCHIVED') {
    throw new KnowledgeError('只有已归档的问题才能转为知识库文章', 409)
  }
  if (!ctx.isSuperAdmin && !(ctx.storeIds ?? []).includes(problem.storeId)) {
    throw new KnowledgeError('无权访问其他门店的问题单', 403)
  }

  const existing = await prisma.knowledgeArticle.findFirst({
    where: { sourceProblemId: problemId },
    select: { id: true },
  })
  if (existing) {
    throw new KnowledgeError('该问题已生成过知识文章，请直接编辑现有文章', 409)
  }

  const parts = [
    `## 问题描述\n\n${problem.description}`,
    problem.rootCause ? `## 原因分析\n\n${problem.rootCause}` : null,
    problem.solution ? `## 处理方案\n\n${problem.solution}` : null,
    problem.executionFeedback ? `## 执行反馈\n\n${problem.executionFeedback}` : null,
  ].filter(Boolean)

  const categoryMap: Record<string, ArticleCategory> = {
    SALES: 'SALES',
    INVENTORY: 'INVENTORY',
    FINANCE: 'FINANCE',
    SYSTEM: 'SYSTEM',
    SERVICE: 'SERVICE',
    OTHER: 'OTHER',
  }

  const created = await prisma.knowledgeArticle.create({
    data: {
      storeId: null, // 知识跨店共享
      sourceProblemId: problem.id,
      category: categoryMap[problem.category] ?? 'OTHER',
      title: problem.title,
      keywords: problem.problemNo,
      content: parts.join('\n\n'),
      status: 'DRAFT',
      authorId: ctx.userId,
      authorName: ctx.displayName || ctx.username,
    },
  })
  return { id: created.id }
}
