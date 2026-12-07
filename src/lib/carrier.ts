import { dec, toDbAmount, type Amount } from '@/lib/money'

/**
 * 运营商业务（M8）的领域常量与纯函数。
 * 业务类型、状态、提成业务类型映射都集中在这里，接口与页面共用。
 */

/** 业务类型。 */
export const CARRIER_BUSINESS_TYPES = [
  { code: 'SIM_CARD', name: '号卡/套餐' },
  { code: 'CONTRACT_PHONE', name: '合约机' },
  { code: 'BROADBAND', name: '宽带' },
  { code: 'TOPUP', name: '话费充值' },
] as const

export type CarrierBusinessType = (typeof CARRIER_BUSINESS_TYPES)[number]['code']

export const CARRIER_TYPE_NAMES: Record<string, string> = Object.fromEntries(
  CARRIER_BUSINESS_TYPES.map((t) => [t.code, t.name]),
)

/** 业务状态。 */
export const CARRIER_STATUS_NAMES: Record<string, string> = {
  PENDING: '待办理',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
}

/** 返利台账状态。 */
export const REBATE_STATUS_NAMES: Record<string, string> = {
  PENDING: '待收',
  PARTIAL: '部分收',
  RECEIVED: '已收',
  CANCELLED: '已取消',
}

/** 套餐字典适用的业务类型（话费充值没有套餐）。 */
export const PLAN_TYPES = CARRIER_BUSINESS_TYPES.filter((t) => t.code !== 'TOPUP')

/**
 * 运营商业务类型 → 提成规则的业务类型。
 * 提成规则按 businessType 匹配，运营商单独一套编码，避免与商品分类混淆。
 */
export function commissionBusinessType(type: string): string {
  return `CARRIER_${type}`
}

/** 提成规则页可选的运营商业务类型。 */
export const CARRIER_COMMISSION_TYPES = CARRIER_BUSINESS_TYPES.map((t) => ({
  code: commissionBusinessType(t.code),
  name: `运营商·${t.name}`,
}))

/** 合约到期日 = 办理日期 + 合约月数（按自然月推算，date 列）。 */
export function contractEndDate(bizDate: Date, months: number | null | undefined): Date | null {
  if (!months || months <= 0) return null
  const d = new Date(
    Date.UTC(bizDate.getUTCFullYear(), bizDate.getUTCMonth() + months, bizDate.getUTCDate()),
  )
  return Number.isNaN(d.getTime()) ? null : d
}

/** 毛利 = 客户实付 − 门店成本。 */
export function calcGrossProfit(amount: Amount, cost: Amount): Amount {
  return amount.minus(cost)
}

/** 返利台账状态：按应收与已收推导。 */
export function rebateStatus(expected: Amount, received: Amount): 'PENDING' | 'PARTIAL' | 'RECEIVED' {
  if (received.gte(expected)) return 'RECEIVED'
  if (received.gt(0)) return 'PARTIAL'
  return 'PENDING'
}

/** 金额两位小数字符串，供接口返回。 */
export function amountText(v: Amount): string {
  return toDbAmount(v)
}

/** 解析两位小数金额字符串，非法返回 null。 */
export function parseAmount(value: string | number | null | undefined): Amount | null {
  if (value === null || value === undefined || value === '') return null
  const s = String(value).trim()
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null
  const d = dec(s)
  return d.isFinite() ? d : null
}
