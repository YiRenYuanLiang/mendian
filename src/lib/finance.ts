import type { Prisma } from '@/generated/prisma/client'

import { dec, toDbAmount, type Amount } from '@/lib/money'

/** 财务流水类别（category）中文名。 */
export const FINANCE_CATEGORY_NAMES: Record<string, string> = {
  SALE: '销售收款',
  SALE_REFUND: '销售退款',
  EXPENSE: '日常支出',
  OTHER_INCOME: '其他收入',
  RECEIVABLE_RECEIPT: '应收收款',
  PAYABLE_PAYMENT: '应付付款',
  TRANSFER_IN: '账户转入',
  TRANSFER_OUT: '账户转出',
  OPENING: '期初余额',
  ADJUST: '对账调整',
  CARRIER_INCOME: '运营商业务收款',
  CARRIER_REBATE: '运营商返利到账',
  REPAIR_INCOME: '维修收款',
}

export type FinanceCategory =
  | 'SALE'
  | 'SALE_REFUND'
  | 'EXPENSE'
  | 'OTHER_INCOME'
  | 'RECEIVABLE_RECEIPT'
  | 'PAYABLE_PAYMENT'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'OPENING'
  | 'ADJUST'
  | 'CARRIER_INCOME'
  | 'CARRIER_REBATE'
  | 'REPAIR_INCOME'

/** 流水来源单据类型中文名。 */
export const DOCUMENT_TYPE_NAMES: Record<string, string> = {
  SALES_ORDER: '销售单',
  SALES_RETURN: '退货单',
  MANUAL: '日常收支',
  RECEIVABLE: '应收单',
  PAYABLE: '应付单',
  RECONCILIATION: '对账单',
  ACCOUNT_OPENING: '账户期初',
  CARRIER_BUSINESS: '运营商业务单',
  CARRIER_REBATE: '运营商返利',
  REPAIR_ORDER: '维修工单',
}

export type FinanceDocumentType =
  | 'SALES_ORDER'
  | 'SALES_RETURN'
  | 'MANUAL'
  | 'RECEIVABLE'
  | 'PAYABLE'
  | 'RECONCILIATION'
  | 'ACCOUNT_OPENING'
  | 'CARRIER_BUSINESS'
  | 'CARRIER_REBATE'
  | 'REPAIR_ORDER'

/** 资金账户类型。 */
export const ACCOUNT_TYPES = [
  { code: 'CASH', name: '现金' },
  { code: 'WECHAT', name: '微信收款' },
  { code: 'ALIPAY', name: '支付宝收款' },
  { code: 'BANK', name: '银行卡' },
  { code: 'OTHER', name: '其他账户' },
] as const

export const ACCOUNT_TYPE_NAMES: Record<string, string> = Object.fromEntries(
  ACCOUNT_TYPES.map((t) => [t.code, t.name]),
)

/** 应收/应付状态中文名。 */
export const CLAIM_STATUS_NAMES: Record<string, string> = {
  OPEN: '未结',
  PARTIAL: '部分结',
  SETTLED: '已结清',
  CANCELLED: '已取消',
}

/** 账户余额不足错误。 */
export class InsufficientBalanceError extends Error {
  constructor(accountName: string, available: string, requested: string) {
    super(`账户「${accountName}」余额不足：可用 ${available}，本次支出 ${requested}`)
    this.name = 'InsufficientBalanceError'
  }
}

export type AccountMovementInput = {
  storeId: string
  accountId: string
  direction: 'IN' | 'OUT'
  /** 两位小数字符串，必须大于 0。 */
  amount: string
  category: FinanceCategory
  documentType: FinanceDocumentType
  documentId: string
  documentNo: string
  /** 业务发生日期（date 列，按 UTC 零点存储）。 */
  transactionDate: Date
  expenseCategoryId?: string | null
  counterparty?: string | null
  receivableId?: string | null
  payableId?: string | null
  carrierRebateId?: string | null
  notes?: string | null
  operator: string
  operatorId?: string | null
}

export type AccountMovementResult = {
  accountId: string
  balanceBefore: string
  balanceAfter: string
  amount: string
  transactionId: string
}

/**
 * 资金账户变动的唯一入口：行锁 → 校验 → 更新余额 → 写一条只增不改的财务流水。
 * 必须在 prisma.$transaction 内调用。销售收款、退款、日常收支、应收应付核销、
 * 对账调整、账户期初余额全部走这里，保证余额与流水永远一致。
 */
export async function applyAccountMovement(
  tx: Prisma.TransactionClient,
  input: AccountMovementInput,
): Promise<AccountMovementResult> {
  const amount = dec(input.amount)
  if (amount.lte(0)) throw new Error('金额必须大于 0')

  const locked = await tx.$queryRaw<
    { id: string; name: string; status: string; store_id: string; balance: string }[]
  >`
    SELECT id, name, status, store_id::text AS store_id, balance::text AS balance
    FROM finance_accounts
    WHERE id = ${input.accountId}::uuid
    FOR UPDATE
  `
  const row = locked[0]
  if (!row) throw new Error('资金账户不存在')
  if (row.store_id !== input.storeId) throw new Error('资金账户不属于该门店')
  if (row.status !== 'ACTIVE') throw new Error(`账户「${row.name}」已停用，不能记账`)

  const before = dec(row.balance)
  const after = input.direction === 'IN' ? before.plus(amount) : before.minus(amount)
  if (after.lt(0)) {
    throw new InsufficientBalanceError(row.name, toDbAmount(before), toDbAmount(amount))
  }

  await tx.financeAccount.update({
    where: { id: input.accountId },
    data: { balance: toDbAmount(after) },
  })

  const trx = await tx.financeTransaction.create({
    data: {
      storeId: input.storeId,
      accountId: input.accountId,
      direction: input.direction,
      category: input.category,
      amount: toDbAmount(amount),
      balanceAfter: toDbAmount(after),
      documentType: input.documentType,
      documentId: input.documentId,
      documentNo: input.documentNo,
      transactionDate: input.transactionDate,
      expenseCategoryId: input.expenseCategoryId ?? null,
      counterparty: input.counterparty ?? null,
      receivableId: input.receivableId ?? null,
      payableId: input.payableId ?? null,
      carrierRebateId: input.carrierRebateId ?? null,
      notes: input.notes ?? null,
      operatorId: input.operatorId ?? null,
      operator: input.operator,
    },
  })

  return {
    accountId: input.accountId,
    balanceBefore: toDbAmount(before),
    balanceAfter: toDbAmount(after),
    amount: toDbAmount(amount),
    transactionId: trx.id,
  }
}

/** 解析 YYYY-MM-DD 为 UTC 零点 Date（date 列用）。非法返回 null。 */
export function parseDateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** date 列输出为 YYYY-MM-DD。 */
export function toDateString(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null
}

/** 把任意 Date 归一化为 UTC 零点（写入 date 列前使用，避免时区偏移）。 */
export function toDateOnly(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
}

/** 应收/应付状态：按已收（付）金额推导。 */
export function claimStatus(amount: Amount, settled: Amount): 'OPEN' | 'PARTIAL' | 'SETTLED' {
  if (settled.gte(amount)) return 'SETTLED'
  if (settled.gt(0)) return 'PARTIAL'
  return 'OPEN'
}
