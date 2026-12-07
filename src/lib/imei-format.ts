/**
 * IMEI 纯函数工具（不依赖数据库，客户端组件可安全引入）。
 * 服务端唯一性校验见 `@/lib/imei`。
 */

export const IMEI_LENGTH = 15

/** 设备状态中文名，接口与页面共用。 */
export const SERIAL_STATUS_LABEL: Record<string, string> = {
  IN_STOCK: '在库',
  SOLD: '已售出',
  REPAIR: '维修中',
  TRANSFER: '调拨中',
  DISABLED: '已停用',
}

export function serialStatusLabel(status: string): string {
  return SERIAL_STATUS_LABEL[status] ?? status
}

/**
 * 规范化：全角转半角，去掉空格与连字符，统一大写。
 * 扫码枪可能带前后空格或分隔符，中文输入法下手动输入可能产生全角字符，
 * 入库前必须先归一，否则同一台设备会被当成两个码。
 */
export function normalizeImei(raw: string): string {
  return (raw ?? '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-_]/g, '')
    .toUpperCase()
}

export type ImeiCheck =
  | { ok: true; imei: string }
  | { ok: false; error: string }

/** 格式校验：必须是 15 位纯数字（标准 IMEI）。 */
export function validateImei(raw: string): ImeiCheck {
  const imei = normalizeImei(raw)
  if (!imei) return { ok: false, error: 'IMEI 不能为空' }
  if (!/^\d+$/.test(imei)) {
    return { ok: false, error: `IMEI「${raw}」包含非法字符，必须是 ${IMEI_LENGTH} 位纯数字` }
  }
  if (imei.length !== IMEI_LENGTH) {
    return {
      ok: false,
      error: `IMEI「${imei}」长度为 ${imei.length} 位，必须是 ${IMEI_LENGTH} 位纯数字`,
    }
  }
  return { ok: true, imei }
}

/**
 * 找出列表中的重复项，用于提交前拦截同一批里扫了两次的情况。
 * 内部先规范化，调用方传原始值或已规范化的值都可以。
 */
export function findDuplicateImeis(imeis: string[]): string[] {
  const seen = new Set<string>()
  const duplicates: string[] = []
  for (const raw of imeis) {
    const imei = normalizeImei(raw)
    if (seen.has(imei)) {
      if (!duplicates.includes(imei)) duplicates.push(imei)
    } else {
      seen.add(imei)
    }
  }
  return duplicates
}
