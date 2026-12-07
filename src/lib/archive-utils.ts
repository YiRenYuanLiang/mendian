import { z } from 'zod'

import { toDbAmount } from '@/lib/money'

/** 金额输入校验：接受数字或字符串，两位小数，非负。 */
export const amountSchema = z
  .union([z.number(), z.string()])
  .refine((v) => {
    const s = String(v).trim()
    return /^\d+(\.\d{1,2})?$/.test(s) && Number(s) >= 0
  }, '金额格式错误（最多两位小数，不能为负）')
  .transform((v) => toDbAmount(v))

/** SKU 品类前缀。规则：品类前缀-型号-颜色容量-4位流水，如 NEW-IP15P-256-BLK-0001。 */
const CATEGORY_PREFIX: Record<string, string> = {
  NEW_PHONE: 'NEW',
  USED_PHONE: 'USED',
  ACCESSORY: 'ACC',
  REPAIR_PART: 'REP',
  OTHER: 'OTH',
}

function slugify(value: string | null | undefined, max: number): string {
  if (!value) return ''
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9\u4e00-\u9fa5]/g, '')
    .slice(0, max)
}

/**
 * 生成 SKU 建议值。流水号由调用方传入（该前缀当日已有数量 + 1）。
 * 只需保证建议值可读、可编辑；唯一性由数据库约束 + API 校验保证。
 */
export function suggestSku(params: {
  categoryCode: string
  model?: string | null
  capacity?: string | null
  color?: string | null
  sequence: number
}): string {
  const prefix = CATEGORY_PREFIX[params.categoryCode] ?? 'OTH'
  const model = slugify(params.model, 8) || 'GEN'
  const spec = [slugify(params.capacity, 6), slugify(params.color, 6)].filter(Boolean).join('-') || 'STD'
  const seq = String(params.sequence).padStart(4, '0')
  return `${prefix}-${model}-${spec}-${seq}`
}

/** 校验用户是否有权访问指定门店。 */
export function assertStoreAccess(
  allowedStoreIds: string[] | null,
  targetStoreId: string,
): boolean {
  if (allowedStoreIds === null) return true
  return allowedStoreIds.includes(targetStoreId)
}
