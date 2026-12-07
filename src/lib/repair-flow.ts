import type { Prisma } from '@/generated/prisma/client'

import { applyAccountMovement, toDateOnly } from '@/lib/finance'
import { applyMovement } from '@/lib/inventory'
import { dec, toDbAmount, type Amount } from '@/lib/money'
import {
  calcGrossProfit,
  calcQuoted,
  REPAIR_COMMISSION_TYPE,
  warrantyUntil,
} from '@/lib/repair'
import { accountTypeForMethod, calcCommission, findCommissionRule, ruleSnapshot } from '@/lib/sales'

/**
 * 维修工单的「完工出库」与「取机收款」两段副作用。
 *
 * 逐段流转接口（transition）和一键结单接口（quick-finish）共用这里的实现，
 * 保证无论走哪条路径，库存出库、收款入账、提成计提、保修起算的口径完全一致。
 * 所有函数都在调用方的事务里执行，抛错即整体回滚。
 */

export type FlowPartInput = {
  productId: string
  quantity: number
  unitPrice: string
  notes?: string
}

export type FlowOperator = { username: string; userId: string }

/** 两段副作用只需要工单的这些字段。 */
export type OrderForFlow = {
  id: string
  orderNo: string
  storeId: string
  customerName: string | null
  technicianId: string | null
  laborAmount: Prisma.Decimal
  quotedAmount: Prisma.Decimal
  partsCost: Prisma.Decimal
  warrantyDays: number
  parts: { productId: string; quantity: number; partsIssued: boolean }[]
}

/**
 * 校验并返回维修师傅：必须属于该门店且在职。
 * 传入的 id 优先，没传则沿用工单上已有的；两者都没有就拦下。
 */
export async function resolveTechnician(
  tx: Prisma.TransactionClient,
  order: { storeId: string; technicianId: string | null },
  technicianId?: string | null,
): Promise<string> {
  const next = technicianId ?? order.technicianId
  if (!next) throw new Error('必须指定维修师傅')
  const emp = await tx.employee.findUnique({ where: { id: next } })
  if (!emp || emp.storeId !== order.storeId) throw new Error('维修师傅不存在或不属于该门店')
  if (emp.status !== 'ACTIVE') throw new Error('该员工已离职，不能作为维修师傅')
  return next
}

/**
 * 完工：替换用料清单并从库存出库（REPAIR_OUT），回写配件成本、报价与毛利。
 * 若此前已出库过，先原路退回，避免重复扣库存。
 */
export async function completeRepair(
  tx: Prisma.TransactionClient,
  order: OrderForFlow,
  input: { parts?: FlowPartInput[]; laborAmount?: string; repairResult?: string },
  operator: FlowOperator,
): Promise<{
  update: Record<string, unknown>
  partsAmount: Amount
  partsCost: Amount
  quoted: Amount
  profit: Amount
}> {
  const update: Record<string, unknown> = {}
  if (input.repairResult !== undefined) update.repairResult = input.repairResult || null

  // 1) 此前已出库的旧配件先退回（重复完工理论上不会发生，防御性处理）
  for (const old of order.parts) {
    if (!old.partsIssued) continue
    await applyMovement(tx, {
      storeId: order.storeId,
      productId: old.productId,
      quantity: old.quantity,
      type: 'REPAIR_RETURN',
      documentType: 'REPAIR_ORDER',
      documentId: order.id,
      documentNo: order.orderNo,
      reason: '维修用料重报，旧配件退回',
      operator: operator.username,
      operatorId: operator.userId,
    })
  }
  await tx.repairPart.deleteMany({ where: { repairOrderId: order.id } })

  // 2) 按本次报料重新出库
  let partsAmount = dec(0)
  let partsCost = dec(0)

  for (const p of input.parts ?? []) {
    const prod = await tx.product.findUnique({ where: { id: p.productId } })
    if (!prod || prod.storeId !== order.storeId) {
      throw new Error('配件不存在或不属于该门店')
    }

    // 出库（库存不足会抛 InsufficientStockError，整单回滚）
    const moved = await applyMovement(tx, {
      storeId: order.storeId,
      productId: prod.id,
      quantity: -p.quantity,
      type: 'REPAIR_OUT',
      documentType: 'REPAIR_ORDER',
      documentId: order.id,
      documentNo: order.orderNo,
      reason: `维修用料（${order.orderNo}）`,
      operator: operator.username,
      operatorId: operator.userId,
    })

    const unitCost = dec(moved.avgCost)
    const unitPrice = dec(p.unitPrice)
    const amount = unitPrice.times(p.quantity)
    const costAmount = unitCost.times(p.quantity)
    partsAmount = partsAmount.plus(amount)
    partsCost = partsCost.plus(costAmount)

    await tx.repairPart.create({
      data: {
        repairOrderId: order.id,
        productId: prod.id,
        productName: prod.name,
        quantity: p.quantity,
        unitPrice: toDbAmount(unitPrice),
        unitCost: unitCost.toDecimalPlaces(4).toFixed(4),
        amount: toDbAmount(amount),
        costAmount: toDbAmount(costAmount),
        partsIssued: true,
        notes: p.notes || null,
      },
    })
  }

  const labor = dec(input.laborAmount ?? order.laborAmount.toString())
  if (labor.lt(0)) throw new Error('手工费不能为负')
  const quoted = calcQuoted(labor, partsAmount)
  // 完工时毛利按报价预估，取机收款后再按实收修正
  const profit = calcGrossProfit(quoted, partsCost)

  update.laborAmount = toDbAmount(labor)
  update.partsAmount = toDbAmount(partsAmount)
  update.quotedAmount = toDbAmount(quoted)
  update.partsCost = toDbAmount(partsCost)
  update.grossProfit = toDbAmount(profit)
  update.completedAt = new Date()

  return { update, partsAmount, partsCost, quoted, profit }
}

/**
 * 取机：收款入账（REPAIR_INCOME）+ 计提维修师傅提成 + 计算保修到期日。
 * partsCost / technicianId 由调用方传入：一键结单时用的是刚出库的结果，
 * 不能读工单上的旧值。
 */
export async function deliverRepair(
  tx: Prisma.TransactionClient,
  order: OrderForFlow,
  input: {
    paidAmount?: string
    payMethod?: string | null
    warrantyDays?: number
    notes?: string
  },
  ctx: { partsCost: Amount; technicianId: string | null },
  operator: FlowOperator,
): Promise<{
  update: Record<string, unknown>
  commissionAmount: Amount
  paid: Amount
  profit: Amount
}> {
  const update: Record<string, unknown> = {}
  const paid = dec(input.paidAmount ?? order.quotedAmount.toString())
  if (paid.lt(0)) throw new Error('实收金额不能为负')
  if (paid.gt(0) && !input.payMethod) throw new Error('有收款金额时必须选择支付方式')

  const profit = calcGrossProfit(paid, ctx.partsCost)

  let accountId: string | null = null
  if (paid.gt(0) && input.payMethod) {
    const accountType = accountTypeForMethod(input.payMethod)
    const account = await tx.financeAccount.findFirst({
      where: { storeId: order.storeId, type: accountType, status: 'ACTIVE' },
    })
    if (!account) throw new Error(`门店未配置可用的${accountType}收款账户`)
    accountId = account.id

    await applyAccountMovement(tx, {
      storeId: order.storeId,
      accountId,
      direction: 'IN',
      amount: toDbAmount(paid),
      category: 'REPAIR_INCOME',
      documentType: 'REPAIR_ORDER',
      documentId: order.id,
      documentNo: order.orderNo,
      transactionDate: toDateOnly(new Date()),
      counterparty: order.customerName || null,
      notes: `维修收款（${input.payMethod}）`,
      operator: operator.username,
      operatorId: operator.userId,
    })
  }

  update.paidAmount = toDbAmount(paid)
  update.grossProfit = toDbAmount(profit)
  update.payMethod = input.payMethod ?? null
  update.accountId = accountId
  update.deliveredAt = new Date()

  const warrantyDays = input.warrantyDays ?? order.warrantyDays
  update.warrantyDays = warrantyDays
  update.warrantyUntil = warrantyUntil(new Date(), warrantyDays)
  if (input.notes !== undefined) update.notes = input.notes || null

  // 提成：归属维修师傅，规则快照防篡改
  let commissionAmount = dec(0)
  if (ctx.technicianId && paid.gt(0)) {
    const rule = await findCommissionRule(
      tx,
      REPAIR_COMMISSION_TYPE,
      order.storeId,
      ctx.technicianId,
      new Date(),
    )
    if (rule) {
      const base = rule.method === 'RATE_PROFIT' ? profit : paid
      const commission = calcCommission(rule, base, 1)
      if (commission.gt(0)) {
        await tx.commissionRecord.create({
          data: {
            repairOrderId: order.id,
            employeeId: ctx.technicianId,
            storeId: order.storeId,
            ruleId: rule.id,
            ruleSnapshot: ruleSnapshot(rule),
            baseAmount: toDbAmount(base),
            commissionAmount: toDbAmount(commission),
            status: 'PENDING',
            notes: `维修工单 ${order.orderNo}`,
          },
        })
        commissionAmount = commission
      }
    }
  }

  return { update, commissionAmount, paid, profit }
}

/**
 * 取消：已出库的配件原路退回库存，冲销未发放的提成。
 */
export async function cancelRepair(
  tx: Prisma.TransactionClient,
  order: OrderForFlow & { parts: { id: string; productId: string; quantity: number; partsIssued: boolean }[] },
  cancelReason: string | undefined,
  operator: FlowOperator,
): Promise<Record<string, unknown>> {
  for (const part of order.parts) {
    if (!part.partsIssued) continue
    await applyMovement(tx, {
      storeId: order.storeId,
      productId: part.productId,
      quantity: part.quantity,
      type: 'REPAIR_RETURN',
      documentType: 'REPAIR_ORDER',
      documentId: order.id,
      documentNo: order.orderNo,
      reason: cancelReason || '工单取消，配件退回库存',
      operator: operator.username,
      operatorId: operator.userId,
    })
    await tx.repairPart.update({ where: { id: part.id }, data: { partsIssued: false } })
  }

  // 冲销该工单下未发放的提成
  await tx.commissionRecord.updateMany({
    where: { repairOrderId: order.id, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  })

  return { cancelledAt: new Date(), grossProfit: toDbAmount(dec(0)) }
}
