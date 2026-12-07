import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth } from '@/lib/auth'
import { calcGrossProfit, commissionBusinessType, contractEndDate } from '@/lib/carrier'
import { prisma } from '@/lib/db'
import { applyAccountMovement, parseDateOnly, toDateOnly } from '@/lib/finance'
import { dec, toDbAmount } from '@/lib/money'
import {
  PAYMENT_METHODS,
  accountTypeForMethod,
  calcCommission,
  findCommissionRule,
  ruleSnapshot,
} from '@/lib/sales'

export const dynamic = 'force-dynamic'

const METHOD_CODES = PAYMENT_METHODS.map((m) => m.code) as [string, ...string[]]

const amountField = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
  .optional()

const patchSchema = z.object({
  /** COMPLETE：把待办理业务办结（收款 + 提成 + 返利台账）；CANCEL：取消并冲销 */
  action: z.enum(['COMPLETE', 'CANCEL']).optional(),
  bizDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  customerName: z.string().trim().max(50).optional().nullable(),
  customerPhone: z.string().trim().max(20).optional().nullable(),
  employeeId: z.string().uuid().optional().nullable(),
  phoneNumber: z.string().trim().max(30).optional().nullable(),
  planName: z.string().trim().max(80).optional().nullable(),
  monthlyFee: amountField,
  contractMonths: z.coerce.number().int().min(0).max(120).optional().nullable(),
  amount: amountField,
  costAmount: amountField,
  payMethod: z.enum(METHOD_CODES).optional().nullable(),
  expectedRebate: amountField,
  expectedRebateDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
})

/** PATCH /api/admin/carrier-businesses/[id] —— 改资料、办结、取消冲销。 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('carrier.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  const existing = await prisma.carrierBusiness.findUnique({
    where: { id },
    include: { rebate: true },
  })
  if (!existing) return NextResponse.json({ error: '业务单不存在' }, { status: 404 })

  // 门店范围校验：不能改其他门店的业务单
  if (!assertStoreAccess(auth.ctx.storeIds, existing.storeId)) {
    return NextResponse.json({ error: '无权修改该门店的业务单' }, { status: 403 })
  }
  if (existing.status === 'CANCELLED') {
    return NextResponse.json({ error: '业务单已取消，不能再修改' }, { status: 400 })
  }

  // ---------- 取消：冲销收款、提成与返利台账 ----------
  if (data.action === 'CANCEL') {
    if (existing.rebate && Number(existing.rebate.receivedAmount) > 0) {
      return NextResponse.json(
        { error: '该业务的返利已到账，请先冲销返利后再取消' },
        { status: 409 },
      )
    }

    try {
      await prisma.$transaction(async (tx) => {
        // 已收过款的，把钱原路退回
        if (existing.status === 'COMPLETED' && existing.accountId && Number(existing.amount) > 0) {
          await applyAccountMovement(tx, {
            storeId: existing.storeId,
            accountId: existing.accountId,
            direction: 'OUT',
            amount: existing.amount.toFixed(2),
            category: 'CARRIER_INCOME',
            documentType: 'CARRIER_BUSINESS',
            documentId: existing.id,
            documentNo: existing.bizNo,
            transactionDate: toDateOnly(new Date()),
            notes: '运营商业务取消冲销',
            operator: auth.ctx.username,
            operatorId: auth.ctx.userId,
          })
        }

        await tx.commissionRecord.updateMany({
          where: { carrierBusinessId: existing.id, status: 'PENDING' },
          data: { status: 'CANCELLED', notes: '业务单取消，冲销提成' },
        })
        await tx.carrierRebate.updateMany({
          where: { businessId: existing.id },
          data: { status: 'CANCELLED' },
        })
        await tx.carrierBusiness.update({
          where: { id: existing.id },
          data: { status: 'CANCELLED', notes: data.notes ?? existing.notes },
        })
      })
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '取消失败，事务已回滚' },
        { status: 400 },
      )
    }

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'CARRIER_BUSINESS_CANCELLED',
      module: '运营商',
      targetType: 'carrier_business',
      targetId: existing.id,
      detail: { bizNo: existing.bizNo, amount: existing.amount.toFixed(2) },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true })
  }

  // ---------- 办结：收款 + 提成 + 返利台账 ----------
  if (data.action === 'COMPLETE') {
    if (existing.status !== 'PENDING') {
      return NextResponse.json({ error: '只有待办理的业务才能办结' }, { status: 400 })
    }

    const amount = data.amount !== undefined ? dec(data.amount) : dec(existing.amount.toString())
    const cost = data.costAmount !== undefined ? dec(data.costAmount) : dec(existing.costAmount.toString())
    const payMethod = data.payMethod ?? existing.payMethod
    const bizDate = data.bizDate ? (parseDateOnly(data.bizDate) ?? existing.bizDate) : existing.bizDate
    const employeeId = data.employeeId !== undefined ? data.employeeId : existing.employeeId
    const expectedRebate =
      data.expectedRebate !== undefined
        ? dec(data.expectedRebate)
        : existing.rebate
          ? dec(existing.rebate.expectedAmount.toString())
          : dec(0)

    if (amount.gt(0) && !payMethod) {
      return NextResponse.json({ error: '有收款金额时必须选择支付方式' }, { status: 400 })
    }

    let commissionAmount = dec(0)

    try {
      await prisma.$transaction(async (tx) => {
        let accountId: string | null = null
        if (amount.gt(0) && payMethod) {
          const accountType = accountTypeForMethod(payMethod)
          const account = await tx.financeAccount.findFirst({
            where: { storeId: existing.storeId, type: accountType, status: 'ACTIVE' },
          })
          if (!account) throw new Error(`门店未配置可用的${accountType}收款账户`)
          accountId = account.id
        }

        const grossProfit = calcGrossProfit(amount, cost)
        const contractMonths =
          data.contractMonths !== undefined ? data.contractMonths : existing.contractMonths

        await tx.carrierBusiness.update({
          where: { id: existing.id },
          data: {
            status: 'COMPLETED',
            bizDate,
            employeeId: employeeId ?? null,
            phoneNumber: data.phoneNumber ?? existing.phoneNumber,
            planName: data.planName ?? existing.planName,
            monthlyFee:
              data.monthlyFee !== undefined
                ? toDbAmount(dec(data.monthlyFee))
                : existing.monthlyFee,
            contractMonths: contractMonths ?? null,
            contractEndDate: contractEndDate(bizDate, contractMonths),
            amount: toDbAmount(amount),
            costAmount: toDbAmount(cost),
            grossProfit: toDbAmount(grossProfit),
            payMethod: payMethod ?? null,
            accountId,
            notes: data.notes ?? existing.notes,
          },
        })

        if (accountId && payMethod) {
          await applyAccountMovement(tx, {
            storeId: existing.storeId,
            accountId,
            direction: 'IN',
            amount: toDbAmount(amount),
            category: 'CARRIER_INCOME',
            documentType: 'CARRIER_BUSINESS',
            documentId: existing.id,
            documentNo: existing.bizNo,
            transactionDate: toDateOnly(bizDate),
            notes: `运营商业务收款（${payMethod}）`,
            operator: auth.ctx.username,
            operatorId: auth.ctx.userId,
          })
        }

        if (employeeId) {
          const rule = await findCommissionRule(
            tx,
            commissionBusinessType(existing.type),
            existing.storeId,
            employeeId,
            bizDate,
          )
          if (rule) {
            const base = rule.method === 'RATE_PROFIT' ? grossProfit : amount
            const commission = calcCommission(rule, base, 1)
            if (commission.gt(0)) {
              await tx.commissionRecord.create({
                data: {
                  carrierBusinessId: existing.id,
                  employeeId,
                  storeId: existing.storeId,
                  ruleId: rule.id,
                  ruleSnapshot: ruleSnapshot(rule),
                  baseAmount: toDbAmount(base),
                  commissionAmount: toDbAmount(commission),
                  status: 'PENDING',
                  notes: `运营商业务 ${existing.bizNo}`,
                },
              })
              commissionAmount = commission
            }
          }
        }

        if (expectedRebate.gt(0) && !existing.rebate) {
          await tx.carrierRebate.create({
            data: {
              businessId: existing.id,
              storeId: existing.storeId,
              carrierId: existing.carrierId,
              expectedAmount: toDbAmount(expectedRebate),
              expectedDate: data.expectedRebateDate ? parseDateOnly(data.expectedRebateDate) : null,
              status: 'PENDING',
              createdBy: auth.ctx.username,
            },
          })
        }
      })
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '办结失败，事务已回滚' },
        { status: 400 },
      )
    }

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'CARRIER_BUSINESS_COMPLETED',
      module: '运营商',
      targetType: 'carrier_business',
      targetId: existing.id,
      detail: {
        bizNo: existing.bizNo,
        amount: toDbAmount(amount),
        commissionAmount: toDbAmount(commissionAmount),
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, commissionAmount: toDbAmount(commissionAmount) })
  }

  // ---------- 普通修改：已完成业务只允许改非金额资料 ----------
  const moneyFieldTouched =
    data.amount !== undefined ||
    data.costAmount !== undefined ||
    data.payMethod !== undefined ||
    data.expectedRebate !== undefined ||
    data.employeeId !== undefined ||
    data.bizDate !== undefined

  if (existing.status === 'COMPLETED' && moneyFieldTouched) {
    return NextResponse.json(
      { error: '业务已办结，金额与办理人不能修改；如需更正请先取消再重新登记' },
      { status: 409 },
    )
  }

  const update: Record<string, unknown> = {}
  if (data.customerName !== undefined) update.customerName = data.customerName || null
  if (data.customerPhone !== undefined) update.customerPhone = data.customerPhone || null
  if (data.phoneNumber !== undefined) update.phoneNumber = data.phoneNumber || null
  if (data.planName !== undefined) update.planName = data.planName || null
  if (data.notes !== undefined) update.notes = data.notes || null
  if (existing.status === 'PENDING') {
    if (data.bizDate !== undefined) {
      const d = parseDateOnly(data.bizDate)
      if (d) update.bizDate = d
    }
    if (data.employeeId !== undefined) update.employeeId = data.employeeId
    if (data.monthlyFee !== undefined) update.monthlyFee = toDbAmount(dec(data.monthlyFee))
    if (data.contractMonths !== undefined) {
      update.contractMonths = data.contractMonths
      const base = (update.bizDate as Date | undefined) ?? existing.bizDate
      update.contractEndDate = contractEndDate(base, data.contractMonths)
    }
    if (data.amount !== undefined) update.amount = toDbAmount(dec(data.amount))
    if (data.costAmount !== undefined) {
      const cost = dec(data.costAmount)
      update.costAmount = toDbAmount(cost)
      const amount =
        data.amount !== undefined ? dec(data.amount) : dec(existing.amount.toString())
      update.grossProfit = toDbAmount(calcGrossProfit(amount, cost))
    }
    if (data.payMethod !== undefined) update.payMethod = data.payMethod
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: '没有需要修改的内容' }, { status: 400 })
  }

  await prisma.carrierBusiness.update({ where: { id: existing.id }, data: update as never })

  // 待办理阶段允许调整预计返利
  if (existing.status === 'PENDING' && data.expectedRebate !== undefined) {
    const expected = dec(data.expectedRebate)
    if (expected.gt(0)) {
      await prisma.carrierRebate.upsert({
        where: { businessId: existing.id },
        update: {
          expectedAmount: toDbAmount(expected),
          expectedDate: data.expectedRebateDate ? parseDateOnly(data.expectedRebateDate) : null,
        },
        create: {
          businessId: existing.id,
          storeId: existing.storeId,
          carrierId: existing.carrierId,
          expectedAmount: toDbAmount(expected),
          expectedDate: data.expectedRebateDate ? parseDateOnly(data.expectedRebateDate) : null,
          status: 'PENDING',
          createdBy: auth.ctx.username,
        },
      })
    }
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CARRIER_BUSINESS_UPDATED',
    module: '运营商',
    targetType: 'carrier_business',
    targetId: existing.id,
    detail: { bizNo: existing.bizNo, fields: Object.keys(update) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
