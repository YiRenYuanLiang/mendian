import { NextRequest, NextResponse } from 'next/server'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, hasPermission, requireApiAuth } from '@/lib/auth'
import {
  AttachmentError,
  isAttachmentOwnerType,
  MAX_ATTACHMENT_BYTES,
  saveAttachment,
  toRow,
} from '@/lib/attachments'
import { prisma } from '@/lib/db'
import { canEditArticle, visibilityWhere } from '@/lib/knowledge'
import { canEditLog, canViewLog } from '@/lib/worklog'

export const dynamic = 'force-dynamic'

/**
 * 校验当前用户是否可向目标对象上传附件。
 * 规则：日志仅作者本人；问题单为门店范围内有 problem.write 的用户；知识文章为可编辑者。
 */
async function assertCanAttach(
  ctx: Parameters<typeof canAccessStore>[0],
  ownerType: string,
  ownerId: string,
): Promise<void> {
  if (ownerType === 'WORK_LOG') {
    const log = await prisma.workLog.findUnique({
      where: { id: ownerId },
      select: { authorId: true, storeId: true, status: true },
    })
    if (!log) throw new AttachmentError('日志不存在', 404)
    if (!canViewLog(ctx, log)) throw new AttachmentError('无权访问该日志', 403)
    if (!canEditLog(ctx, log)) {
      throw new AttachmentError('只有本人未提交的日志可以上传附件', 403)
    }
    return
  }

  if (ownerType === 'PROBLEM') {
    const problem = await prisma.problemReport.findUnique({
      where: { id: ownerId },
      select: { storeId: true, status: true },
    })
    if (!problem) throw new AttachmentError('问题单不存在', 404)
    if (!canAccessStore(ctx, problem.storeId)) {
      throw new AttachmentError('无权访问该门店问题', 403)
    }
    if (problem.status === 'CANCELLED') {
      throw new AttachmentError('已取消的问题单不能上传附件', 409)
    }
    if (!ctx.isSuperAdmin && !ctx.permissions.has('problem.write')) {
      throw new AttachmentError('缺少 problem.write 权限', 403)
    }
    return
  }

  if (ownerType === 'KNOWLEDGE') {
    const article = await prisma.knowledgeArticle.findUnique({
      where: { id: ownerId },
      select: { authorId: true, status: true, storeId: true },
    })
    if (!article) throw new AttachmentError('文章不存在', 404)
    const visible = await prisma.knowledgeArticle.findFirst({
      where: { AND: [{ id: ownerId }, visibilityWhere(ctx)] },
      select: { id: true },
    })
    if (!visible) throw new AttachmentError('无权访问该文章', 403)
    if (!canEditArticle(ctx, article)) {
      throw new AttachmentError('无权编辑该文章，不能上传附件', 403)
    }
    return
  }

  throw new AttachmentError('附件归属类型无效', 400)
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: '请求必须为 multipart/form-data' }, { status: 400 })
  }

  const ownerType = form.get('ownerType')
  const ownerId = form.get('ownerId')
  const file = form.get('file')

  if (!isAttachmentOwnerType(ownerType)) {
    return NextResponse.json({ error: 'ownerType 无效' }, { status: 400 })
  }
  if (typeof ownerId !== 'string' || !ownerId) {
    return NextResponse.json({ error: '缺少 ownerId' }, { status: 400 })
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: '请选择要上传的文件' }, { status: 400 })
  }
  // 【安全修复】在读取文件内容前先用 File.size 校验，避免超大请求把
  // 整份文件读进内存后才被拒绝（formData/arrayBuffer 会一次性加载全文件）。
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      { error: `附件不能超过 ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB` },
      { status: 413 },
    )
  }

  try {
    await assertCanAttach(ctx, ownerType, ownerId)

    const buffer = Buffer.from(await file.arrayBuffer())
    // 二次校验：以实际读到的字节数为准，防止 size 头与实际内容不一致
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json({ error: '附件体积超限' }, { status: 413 })
    }
    const saved = await saveAttachment({
      ownerType,
      ownerId,
      fileName: file.name,
      mimeType: file.type,
      buffer,
      uploadedById: ctx.userId,
      uploadedByName: ctx.displayName || ctx.username,
    })

    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: 'ATTACHMENT_UPLOADED',
      module: '附件',
      targetType: ownerType.toLowerCase(),
      targetId: ownerId,
      detail: { fileName: saved.fileName, sizeBytes: saved.sizeBytes },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, attachment: saved }, { status: 201 })
  } catch (err) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}

/** 列出某对象的附件（需通过归属对象的可见性校验）。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const url = new URL(request.url)
  const ownerType = url.searchParams.get('ownerType')
  const ownerId = url.searchParams.get('ownerId')
  if (!isAttachmentOwnerType(ownerType) || !ownerId) {
    return NextResponse.json({ error: '参数错误' }, { status: 400 })
  }

  try {
    // 上传权限已含可见性；此处放宽为「可访问即可查看」
    if (ownerType === 'WORK_LOG') {
      const log = await prisma.workLog.findUnique({
        where: { id: ownerId },
        select: { authorId: true, storeId: true, status: true },
      })
      if (!log) throw new AttachmentError('日志不存在', 404)
      if (!canViewLog(ctx, log)) throw new AttachmentError('无权访问该日志', 403)
    } else if (ownerType === 'PROBLEM') {
      const problem = await prisma.problemReport.findUnique({
        where: { id: ownerId },
        select: { storeId: true },
      })
      if (!problem) throw new AttachmentError('问题单不存在', 404)
      if (!hasPermission(ctx, 'problem.read')) {
        throw new AttachmentError('缺少 problem.read 权限', 403)
      }
      if (!canAccessStore(ctx, problem.storeId)) {
        throw new AttachmentError('无权访问该门店问题', 403)
      }
    } else {
      const visible = await prisma.knowledgeArticle.findFirst({
        where: { AND: [{ id: ownerId }, visibilityWhere(ctx)] },
        select: { id: true },
      })
      if (!visible) throw new AttachmentError('无权访问该文章', 403)
    }

    const rows = await prisma.attachment.findMany({
      where: { ownerType, ownerId },
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json({ attachments: rows.map(toRow) })
  } catch (err) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}
