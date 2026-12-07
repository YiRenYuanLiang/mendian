import { NextRequest, NextResponse } from 'next/server'

import { getClientIp, writeAudit } from '@/lib/audit'
import { canAccessStore, hasPermission, requireApiAuth } from '@/lib/auth'
import {
  AttachmentError,
  deleteAttachment,
  readAttachmentBuffer,
} from '@/lib/attachments'
import { prisma } from '@/lib/db'
import { visibilityWhere } from '@/lib/knowledge'
import { invalidIdResponse, isUuid } from '@/lib/params'
import { canViewLog } from '@/lib/worklog'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/** 校验当前用户是否可读取该附件（沿用归属对象的可见性规则）。 */
async function assertCanRead(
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
    return
  }
  if (ownerType === 'PROBLEM') {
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
    return
  }
  if (ownerType === 'KNOWLEDGE') {
    const visible = await prisma.knowledgeArticle.findFirst({
      where: { AND: [{ id: ownerId }, visibilityWhere(ctx)] },
      select: { id: true },
    })
    if (!visible) throw new AttachmentError('无权访问该文章', 403)
    return
  }
  throw new AttachmentError('附件归属类型无效', 400)
}

export async function GET(_request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const row = await prisma.attachment.findUnique({ where: { id } })
  if (!row) return NextResponse.json({ error: '附件不存在' }, { status: 404 })

  try {
    await assertCanRead(ctx, row.ownerType, row.ownerId)
    const buffer = await readAttachmentBuffer(row.storedPath)

    // 文件名做 RFC 5987 编码，避免中文乱码；强制下载并禁止浏览器内联执行
    const encoded = encodeURIComponent(row.fileName)
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': row.mimeType || 'application/octet-stream',
        'Content-Length': String(buffer.length),
        'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response
  const { ctx } = auth
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const row = await prisma.attachment.findUnique({ where: { id } })
  if (!row) return NextResponse.json({ error: '附件不存在' }, { status: 404 })

  // 删除权限：上传人本人，或对应模块的管理权限
  const isUploader = row.uploadedById === ctx.userId
  let canManage = ctx.isSuperAdmin
  if (!canManage) {
    if (row.ownerType === 'WORK_LOG') canManage = ctx.permissions.has('worklog.review')
    else if (row.ownerType === 'PROBLEM') canManage = ctx.permissions.has('problem.manage')
    else canManage = ctx.permissions.has('knowledge.review')
  }
  if (!isUploader && !canManage) {
    return NextResponse.json({ error: '只能删除本人上传的附件' }, { status: 403 })
  }

  try {
    await assertCanRead(ctx, row.ownerType, row.ownerId)
    await deleteAttachment(id)

    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: 'ATTACHMENT_DELETED',
      module: '附件',
      targetType: row.ownerType.toLowerCase(),
      targetId: row.ownerId,
      detail: { fileName: row.fileName, attachmentId: id },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}
