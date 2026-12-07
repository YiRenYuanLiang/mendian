import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { prisma } from '@/lib/db'

/** 附件所属对象类型。 */
export const ATTACHMENT_OWNER_TYPES = ['WORK_LOG', 'PROBLEM', 'KNOWLEDGE'] as const
export type AttachmentOwnerType = (typeof ATTACHMENT_OWNER_TYPES)[number]

export function isAttachmentOwnerType(value: unknown): value is AttachmentOwnerType {
  return typeof value === 'string' && (ATTACHMENT_OWNER_TYPES as readonly string[]).includes(value)
}

/** 单个附件大小上限：10 MB。 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

/**
 * 允许上传的类型白名单（按扩展名 + MIME 双校验）。
 * 明确禁止可执行与脚本类文件，避免被当作代码执行。
 */
const ALLOWED: Record<string, string[]> = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
  '.gif': ['image/gif'],
  '.pdf': ['application/pdf'],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.xls': ['application/vnd.ms-excel'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.doc': ['application/msword'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
}

export class AttachmentError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'AttachmentError'
    this.status = status
  }
}

/** 存储根目录：优先环境变量 STORAGE_DIR，默认项目下 storage/。 */
export function storageRoot(): string {
  const dir = process.env.STORAGE_DIR?.trim() || './storage'
  // 附件目录在运行时由 STORAGE_DIR 决定，不参与构建期文件追踪。
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), dir)
}

/** 校验文件名并返回安全扩展名（小写）。拒绝无扩展名与路径穿越。 */
export function safeExtension(fileName: string): string {
  const base = path.basename(fileName)
  const ext = path.extname(base).toLowerCase()
  if (!ext) throw new AttachmentError('文件必须带扩展名')
  if (!(ext in ALLOWED)) {
    throw new AttachmentError(`不支持的文件类型 ${ext}（允许：图片、PDF、Office 文档、TXT/CSV、ZIP）`)
  }
  return ext
}

/** 判断 MIME 是否与扩展名匹配（部分客户端会传 application/octet-stream，予以放行）。 */
function mimeMatches(ext: string, mimeType: string): boolean {
  if (!mimeType || mimeType === 'application/octet-stream') return true
  return ALLOWED[ext].includes(mimeType)
}

export type AttachmentRow = {
  id: string
  ownerType: string
  ownerId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  uploadedById: string
  uploadedByName: string
  createdAt: string
}

/**
 * 保存上传文件：白名单校验 → 大小校验 → 计算 sha256 → 写入磁盘 → 登记数据库。
 * 磁盘路径为 `<root>/<ownerType小写>/<yyyy>/<mm>/<uuid><ext>`，不保留原始文件名，避免路径穿越。
 */
export async function saveAttachment(input: {
  ownerType: AttachmentOwnerType
  ownerId: string
  fileName: string
  mimeType: string
  buffer: Buffer
  uploadedById: string
  uploadedByName: string
}): Promise<AttachmentRow> {
  const ext = safeExtension(input.fileName)
  if (!mimeMatches(ext, input.mimeType)) {
    throw new AttachmentError(`文件内容类型 ${input.mimeType} 与扩展名 ${ext} 不匹配`)
  }
  if (input.buffer.length === 0) throw new AttachmentError('文件内容为空')
  if (input.buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError('单个附件不能超过 10 MB')
  }

  const sha256 = createHash('sha256').update(input.buffer).digest('hex')
  const now = new Date()
  const relDir = path.join(
    input.ownerType.toLowerCase(),
    String(now.getFullYear()),
    String(now.getMonth() + 1).padStart(2, '0'),
  )
  const storedName = `${randomUUID()}${ext}`
  const relPath = path.join(relDir, storedName)
  const absDir = path.join(/* turbopackIgnore: true */ storageRoot(), relDir)

  // 二次确认落盘目录仍在存储根内，防止任何形式的越界写入
  const root = storageRoot()
  const absPath = path.resolve(/* turbopackIgnore: true */ root, relPath)
  if (!absPath.startsWith(root + path.sep)) {
    throw new AttachmentError('存储路径非法', 400)
  }

  await mkdir(absDir, { recursive: true })
  await writeFile(absPath, input.buffer)

  try {
    const row = await prisma.attachment.create({
      data: {
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        fileName: path.basename(input.fileName).slice(0, 200),
        storedPath: relPath.split(path.sep).join('/'),
        mimeType: input.mimeType || 'application/octet-stream',
        sizeBytes: input.buffer.length,
        sha256,
        uploadedById: input.uploadedById,
        uploadedByName: input.uploadedByName,
      },
    })
    return toRow(row)
  } catch (err) {
    // 数据库登记失败时清理已落盘文件，避免孤儿文件
    await unlink(absPath).catch(() => undefined)
    throw err
  }
}

/** 读取附件二进制内容；文件缺失时抛 404。 */
export async function readAttachmentBuffer(storedPath: string): Promise<Buffer> {
  const root = storageRoot()
  const absPath = path.resolve(/* turbopackIgnore: true */ root, storedPath)
  if (!absPath.startsWith(root + path.sep)) {
    throw new AttachmentError('存储路径非法', 400)
  }
  try {
    return await readFile(absPath)
  } catch {
    throw new AttachmentError('附件文件不存在或已被移除', 404)
  }
}

/** 删除附件：先删数据库记录，再删磁盘文件（磁盘缺失不报错）。 */
export async function deleteAttachment(id: string): Promise<void> {
  const row = await prisma.attachment.findUnique({ where: { id } })
  if (!row) throw new AttachmentError('附件不存在', 404)
  await prisma.attachment.delete({ where: { id } })
  const root = storageRoot()
  const absPath = path.resolve(/* turbopackIgnore: true */ root, row.storedPath)
  if (absPath.startsWith(root + path.sep)) {
    await unlink(absPath).catch(() => undefined)
  }
}

/** 列出某对象下的全部附件。 */
export async function listAttachments(
  ownerType: AttachmentOwnerType,
  ownerId: string,
): Promise<AttachmentRow[]> {
  const rows = await prisma.attachment.findMany({
    where: { ownerType, ownerId },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map(toRow)
}

export function toRow(row: {
  id: string
  ownerType: string
  ownerId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  uploadedById: string
  uploadedByName: string
  createdAt: Date
}): AttachmentRow {
  return {
    id: row.id,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedById: row.uploadedById,
    uploadedByName: row.uploadedByName,
    createdAt: row.createdAt.toISOString(),
  }
}
