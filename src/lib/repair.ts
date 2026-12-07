import { dec, toDbAmount, type Amount } from '@/lib/money'

/**
 * 手机维修业务（M9）的领域常量与纯函数。
 * 工单状态、流转规则、金额口径都集中在这里，接口与页面共用。
 */

/** 工单状态。三段式流转，取消是终态。 */
export const REPAIR_STATUSES = [
  { code: 'RECEIVED', name: '已接单' },
  { code: 'COMPLETED', name: '已完工' },
  { code: 'DELIVERED', name: '已取机' },
  { code: 'CANCELLED', name: '已取消' },
] as const

export type RepairStatus = (typeof REPAIR_STATUSES)[number]['code']

/**
 * 历史状态：早期版本有「维修中」，现已并入「已接单」。
 * 保留名称映射，老数据（备份恢复、其它环境）仍能正常显示。
 */
const LEGACY_REPAIR_STATUS_NAMES: Record<string, string> = { IN_REPAIR: '维修中' }

export const REPAIR_STATUS_NAMES: Record<string, string> = {
  ...Object.fromEntries(REPAIR_STATUSES.map((s) => [s.code, s.name])),
  ...LEGACY_REPAIR_STATUS_NAMES,
}

/**
 * 允许的状态流转。只能前进，不能跳级回退：
 * 已接单 → 已完工 → 已取机；任何未取机状态都可取消。
 * 已取机与已取消是终态，不能再变。
 * IN_REPAIR 只作为历史数据的出口（可完工、可取消），新工单不会再进入该状态。
 */
export const REPAIR_TRANSITIONS: Record<string, string[]> = {
  RECEIVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
  IN_REPAIR: ['COMPLETED', 'CANCELLED'],
}

/** 是否允许从 from 流转到 to。 */
export function canTransition(from: string, to: string): boolean {
  return (REPAIR_TRANSITIONS[from] ?? []).includes(to)
}

/** 流转是否需要指定维修师傅（完工时必须有人负责，提成要归属到人）。 */
export function requiresTechnician(to: string): boolean {
  return to === 'COMPLETED'
}

/** 流转是否需要登记配件（完工时用料必须确定）。 */
export function requiresParts(to: string): boolean {
  return to === 'COMPLETED'
}

/** 流转是否需要收款信息（取机时钱要落账）。 */
export function requiresPayment(to: string): boolean {
  return to === 'DELIVERED'
}

/** 提成业务类型：维修统一走 REPAIR，与提成规则表已有编码一致。 */
export const REPAIR_COMMISSION_TYPE = 'REPAIR'

/** 常见故障（页面快捷选择用）。 */
export const COMMON_FAULTS = [
  '屏幕碎裂/显示异常',
  '电池续航差/鼓包',
  '充电口接触不良',
  '无法开机',
  '进水受潮',
  '扬声器/听筒无声',
  '摄像头模糊/无法对焦',
  '指纹/面容失效',
  '系统卡顿/死机',
  '其他',
] as const

/** 报价合计 = 手工费 + 配件费。 */
export function calcQuoted(labor: Amount, parts: Amount): Amount {
  return labor.plus(parts)
}

/** 毛利 = 实收 − 配件成本（手工费不摊成本）。 */
export function calcGrossProfit(paid: Amount, partsCost: Amount): Amount {
  return paid.minus(partsCost)
}

/** 保修到期日 = 取机日期 + 保修天数（按自然日推算，date 列）。 */
export function warrantyUntil(deliveredAt: Date, days: number): Date | null {
  if (!days || days <= 0) return null
  const d = new Date(
    Date.UTC(
      deliveredAt.getUTCFullYear(),
      deliveredAt.getUTCMonth(),
      deliveredAt.getUTCDate() + days,
    ),
  )
  return Number.isNaN(d.getTime()) ? null : d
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
