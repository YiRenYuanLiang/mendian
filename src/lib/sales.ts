import type { Prisma } from '@/generated/prisma/client'

import type { AuthContext } from '@/lib/auth'
import { dec, type Amount } from '@/lib/money'

/** 支付方式及对应资金账户类型（收银结算用）。 */
export const PAYMENT_METHODS = [
  { code: 'CASH', name: '现金', accountType: 'CASH' },
  { code: 'WECHAT', name: '微信', accountType: 'WECHAT' },
  { code: 'ALIPAY', name: '支付宝', accountType: 'ALIPAY' },
  { code: 'BANK_CARD', name: '银行卡', accountType: 'BANK' },
  { code: 'OTHER', name: '其他', accountType: 'CASH' },
] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['code']

export const PAYMENT_METHOD_NAMES: Record<string, string> = Object.fromEntries(
  PAYMENT_METHODS.map((m) => [m.code, m.name]),
)

/** 支付方式 → 资金账户类型（未匹配时归入现金账户）。 */
export function accountTypeForMethod(method: string): string {
  return PAYMENT_METHODS.find((m) => m.code === method)?.accountType ?? 'CASH'
}

/** 商品分类编码 → 提成业务类型。 */
export function businessTypeOfCategory(categoryCode: string): string {
  switch (categoryCode) {
    case 'NEW_PHONE':
      return 'NEW_PHONE'
    case 'USED_PHONE':
      return 'USED_PHONE'
    case 'ACCESSORY':
      return 'ACCESSORY'
    case 'REPAIR_PART':
      return 'REPAIR'
    default:
      return 'OTHER'
  }
}

export const BUSINESS_TYPE_NAMES: Record<string, string> = {
  NEW_PHONE: '新机',
  USED_PHONE: '二手机',
  ACCESSORY: '配件',
  REPAIR: '维修',
  OTHER: '其他',
  CARRIER_SIM_CARD: '运营商·号卡/套餐',
  CARRIER_CONTRACT_PHONE: '运营商·合约机',
  CARRIER_BROADBAND: '运营商·宽带',
  CARRIER_TOPUP: '运营商·话费充值',
}

export const COMMISSION_METHOD_NAMES: Record<string, string> = {
  FIXED: '固定金额',
  RATE_SALES: '销售额比例',
  RATE_PROFIT: '利润比例',
}

/**
 * 折扣权限（已确认规则）：员工最低 9 折，店长/总店负责人最低 8 折，
 * 低于权限必须走审批；老板与系统管理员不受限。
 * 返回允许的最低综合折扣率，null 表示不限制。
 */
export function minAllowedDiscountRate(ctx: AuthContext): Amount | null {
  if (ctx.isSuperAdmin) return null
  if (ctx.roleCodes.includes('STORE_MANAGER')) return dec('0.8')
  return dec('0.9')
}

/** 折扣超出权限错误。 */
export class DiscountLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DiscountLimitError'
  }
}

/**
 * 校验综合折扣率是否在当前用户权限内。
 * 综合折扣率 = 应收金额 / 折扣前小计（1 表示无折扣）。
 */
export function assertDiscountAllowed(ctx: AuthContext, subtotal: Amount, total: Amount): void {
  const min = minAllowedDiscountRate(ctx)
  if (min === null) return
  if (subtotal.lte(0)) return
  const rate = total.div(subtotal)
  if (rate.lt(min)) {
    const roleLabel = ctx.roleCodes.includes('STORE_MANAGER') ? '店长' : '员工'
    throw new DiscountLimitError(
      `折扣超出权限：当前综合折扣 ${rate.toDecimalPlaces(4).toFixed(4)}，${roleLabel}最低可批 ${min.toFixed(2)}（${min.times(10).toFixed(0)} 折），低于该折扣需老板审批`,
    )
  }
}

type RuleLite = {
  id: string
  businessType: string
  storeId: string | null
  employeeId: string | null
  method: string
  value: Prisma.Decimal
  version: number
}

/**
 * 按「业务类型 + 门店 + 员工」三维匹配提成规则。
 * 优先级：员工+门店 > 员工 > 门店 > 全局（同优先级取最新创建）。
 */
export async function findCommissionRule(
  tx: Prisma.TransactionClient,
  businessType: string,
  storeId: string,
  employeeId: string | null,
  at: Date,
): Promise<RuleLite | null> {
  if (!employeeId) return null
  const rules = await tx.commissionRule.findMany({
    where: {
      businessType,
      isActive: true,
      effectiveFrom: { lte: at },
      AND: [
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }] },
        { OR: [{ storeId: null }, { storeId }] },
        { OR: [{ employeeId: null }, { employeeId }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
  })
  if (rules.length === 0) return null
  const score = (r: RuleLite) => (r.employeeId ? 2 : 0) + (r.storeId ? 1 : 0)
  return [...rules].sort((a, b) => score(b) - score(a))[0]
}

/**
 * 计算提成金额。
 * FIXED 固定金额按数量计；RATE_SALES / RATE_PROFIT 按基数（销售额或利润）乘比例。
 */
export function calcCommission(rule: RuleLite, base: Amount, quantity: number): Amount {
  const value = dec(rule.value.toString())
  if (rule.method === 'FIXED') return value.times(quantity)
  if (rule.method === 'RATE_SALES' || rule.method === 'RATE_PROFIT') return base.times(value)
  return dec(0)
}

/** 规则快照：写入提成记录，后续改规则不影响历史提成。 */
export function ruleSnapshot(rule: RuleLite) {
  return {
    ruleId: rule.id,
    businessType: rule.businessType,
    storeId: rule.storeId,
    employeeId: rule.employeeId,
    method: rule.method,
    value: rule.value.toString(),
    version: rule.version,
  }
}
