/**
 * IMEI 服务端校验：格式 + 批内去重 + 全局唯一性（含 imei2 交叉）。
 *
 * 唯一性口径：只要提交的 IMEI 与库中任意记录的 imei 或 imei2 相同，即视为重复。
 * 数据库对 imei 有唯一约束兜底，这里负责给出可读的错误信息。
 */
import type { Prisma } from '@/generated/prisma/client'

import { prisma } from '@/lib/db'
import { findDuplicateImeis, serialStatusLabel, validateImei } from '@/lib/imei-format'

export {
  findDuplicateImeis,
  normalizeImei,
  serialStatusLabel,
  validateImei,
} from '@/lib/imei-format'

type DbClient = Prisma.TransactionClient | typeof prisma

export type ImeiConflict = {
  /** 本次提交的 IMEI。 */
  imei: string
  /** 库中已存在的记录。 */
  existingImei: string
  existingImei2: string | null
  status: string
  storeName: string
  productName: string
}

/** IMEI 校验失败（格式错误、批内重复、已存在）。 */
export class ImeiValidationError extends Error {
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'ImeiValidationError'
    this.status = status
  }
}

/** 设备当前不可销售（已售出、维修中、调拨中、停用，或不属于该商品/门店）。 */
export class SerialUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SerialUnavailableError'
  }
}

/**
 * 查询库中与给定 IMEI 冲突的记录。
 * 传入事务客户端时在事务内查询，可配合数据库唯一约束防止并发写入。
 * excludeId 用于编辑场景：排除正在修改的那条记录自身。
 */
export async function findImeiConflicts(
  imeis: string[],
  client: DbClient = prisma,
  excludeId?: string,
): Promise<ImeiConflict[]> {
  const unique = [...new Set(imeis)]
  if (unique.length === 0) return []

  const rows = await client.productSerialNumber.findMany({
    where: {
      OR: [{ imei: { in: unique } }, { imei2: { in: unique } }],
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    include: {
      store: { select: { name: true } },
      product: { select: { name: true } },
    },
  })

  const conflicts: ImeiConflict[] = []
  for (const imei of unique) {
    for (const row of rows) {
      if (row.imei !== imei && row.imei2 !== imei) continue
      conflicts.push({
        imei,
        existingImei: row.imei,
        existingImei2: row.imei2,
        status: row.status,
        storeName: row.store.name,
        productName: row.product.name,
      })
    }
  }
  return conflicts
}

export function describeConflict(conflict: ImeiConflict, label = 'IMEI'): string {
  return `${label} ${conflict.imei} 已存在（${conflict.storeName} · ${conflict.productName} · ${serialStatusLabel(
    conflict.status,
  )}），不能重复建档`
}

/**
 * 校验一批待入库的 IMEI，返回规范化后的列表。
 * 任何一项不通过都抛 ImeiValidationError，调用方直接转成 400/409 响应。
 */
export async function assertImeisAvailable(
  rawImeis: string[],
  client: DbClient = prisma,
): Promise<string[]> {
  const normalized: string[] = []
  for (const raw of rawImeis) {
    const checked = validateImei(raw)
    if (!checked.ok) throw new ImeiValidationError(checked.error, 400)
    normalized.push(checked.imei)
  }

  const duplicates = findDuplicateImeis(normalized)
  if (duplicates.length > 0) {
    throw new ImeiValidationError(
      `本次提交中 IMEI 重复：${duplicates.join('、')}（同一台设备只能入库一次）`,
      400,
    )
  }

  const conflicts = await findImeiConflicts(normalized, client)
  if (conflicts.length > 0) {
    throw new ImeiValidationError(conflicts.map((c) => describeConflict(c)).join('；'), 409)
  }

  return normalized
}
