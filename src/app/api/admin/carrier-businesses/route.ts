import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import {
  CARRIER_BUSINESS_TYPES,
  calcGrossProfit,
  commissionBusinessType,
  contractEndDate,
} from '@/lib/carrier'
import { prisma } from '@/lib/db'
import { applyAccountMovement, parseDateOnly, toDateOnly, toDateString } from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'
import { PAYMENT_METHODS, accountTypeForMethod, calcCommission, findCommissionRule, ruleSnapshot } from '@/lib/sales'

export const dynamic = 'force-dynamic'

const TYPE_CODES = CARRIER_BUSINESS_TYPES.map((t) => t.code) as [string, ...string[]]
const METHOD_CODES = PAYMENT_METHODS.map((m) => m.code) as [string, ...string[]]

const amountField = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
  .optional()

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  carrierId: z.string().uuid('请选择运营商'),
  type: z.enum(TYPE_CODES),
  status: z.enum(['PENDING', 'COMPLETED']).default('COMPLETED'),
  bizDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  customerId: z.string().uuid().optional().nullable(),
  customerName: z.string().trim().max(50).optional(),
  customerPhone: z.string().trim().max(20).optional(),
  employeeId: z.string().uuid().optional().nullable(),
  phoneNumber: z.string().trim().max(30).optional(),
  planId: z.string().uuid().optional().nullable(),
  planName: z.string().trim().max(80).optional(),
  monthlyFee: amountField,
  contractMonths: z.coerce.number().int().min(0).max(120).optional().nullable(),
  amount: amountField,
  costAmount: amountField,
  payMethod: z.enum(METHOD_CODES).optional().nullable(),
  salesOrderId: z.string().uuid().optional().nullable(),
  serialNumberId: z.string().uuid().optional().nullable(),
  expectedRebate: amountField,
  expectedRebateDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  notes: z.string().trim().max(300).optional(),
})

/** GET /api/admin/carrier-businesses —— 列表 + 汇总。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('carrier.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const type = url.searchParams.get('type')
  const status = url.searchParams.get('status')
  const carrierId = url.searchParams.get('carrierId')
  const storeId = url.searchParams.get('storeId')
  const keyword = url.searchParams.get('keyword')?.trim()
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (type) where.type = type
  if (status) where.status = status
  if (carrierId) where.carrierId = carrierId
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) {
    where.OR = [
      { bizNo: { contains: keyword, mode: 'insensitive' } },
      { phoneNumber: { contains: keyword, mode: 'insensitive' } },
      { customerName: { contains: keyword, mode: 'insensitive' } },
      { customerPhone: { contains: keyword, mode: 'insensitive' } },
      { planName: { contains: keyword, mode: 'insensitive' } },
    ]
  }
  if (from || to) {
    where.bizDate = {
      ...(from ? { gte: parseDateOnly(from) ?? undefined } : {}),
      ...(to ? { lte: parseDateOnly(to) ?? undefined } : {}),
    }
  }

  const rows = await prisma.carrierBusiness.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      carrier: { select: { name: true } },
      employee: { select: { name: true } },
      rebate: {
        select: { id: true, expectedAmount: true, receivedAmount: true, status: true },
      },
      salesOrder: { select: { orderNo: true } },
      commissions: { select: { commissionAmount: true, status: true } },
    },
    orderBy: [{ bizDate: 'desc' }, { createdAt: 'desc' }],
    take: 300,
  })

  // 汇总：按类型统计笔数与金额，以及待收返利
  const byType = new Map<string, { count: number; amount: number; profit: number }>()
  let rebatePending = dec(0)
  let rebateReceived = dec(0)
  let commissionTotal = dec(0)

  for (const r of rows) {
    if (r.status === 'CANCELLED') continue
    const cur = byType.get(r.type) ?? { count: 0, amount: 0, profit: 0 }
    cur.count += 1
    cur.amount += Number(r.amount)
    cur.profit += Number(r.grossProfit)
    byType.set(r.type, cur)

    if (r.rebate && r.rebate.status !== 'CANCELLED') {
      rebatePending = rebatePending.plus(dec(r.rebate.expectedAmount.toString()).minus(dec(r.rebate.receivedAmount.toString())))
      rebateReceived = rebateReceived.plus(dec(r.rebate.receivedAmount.toString()))
    }
    for (const c of r.commissions) {
      if (c.status !== 'CANCELLED') commissionTotal = commissionTotal.plus(dec(c.commissionAmount.toString()))
    }
  }

  return NextResponse.json({
    businesses: rows.map((r) => ({
      id: r.id,
      bizNo: r.bizNo,
      storeId: r.storeId,
      storeName: r.store.name,
      carrierId: r.carrierId,
      carrierName: r.carrier.name,
      type: r.type,
      status: r.status,
      bizDate: toDateString(r.bizDate),
      customerId: r.customerId,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      employeeId: r.employeeId,
      employeeName: r.employee?.name ?? null,
      phoneNumber: r.phoneNumber,
      planName: r.planName,
      monthlyFee: r.monthlyFee.toFixed(2),
      contractMonths: r.contractMonths,
      contractEndDate: toDateString(r.contractEndDate),
      amount: r.amount.toFixed(2),
      costAmount: r.costAmount.toFixed(2),
      grossProfit: r.grossProfit.toFixed(2),
      payMethod: r.payMethod,
      salesOrderId: r.salesOrderId,
      salesOrderNo: r.salesOrder?.orderNo ?? null,
      serialNumberId: r.serialNumberId,
      notes: r.notes,
      rebate: r.rebate
        ? {
            id: r.rebate.id,
            expectedAmount: r.rebate.expectedAmount.toFixed(2),
            receivedAmount: r.rebate.receivedAmount.toFixed(2),
            status: r.rebate.status,
          }
        : null,
      commissionAmount: r.commissions
        .filter((c) => c.status !== 'CANCELLED')
        .reduce((acc, c) => acc + Number(c.commissionAmount), 0)
        .toFixed(2),
      createdAt: r.createdAt.toISOString(),
    })),
    summary: {
      byType: [...byType.entries()].map(([type, v]) => ({
        type,
        count: v.count,
        amount: v.amount.toFixed(2),
        profit: v.profit.toFixed(2),
      })),
      rebatePending: toDbAmount(rebatePending),
      rebateReceived: toDbAmount(rebateReceived),
      commissionTotal: toDbAmount(commissionTotal),
    },
  })
}

/** POST /api/admin/carrier-businesses —— 登记一笔运营商业务。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('carrier.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店登记业务' }, { status: 403 })
  }

  const bizDate = parseDateOnly(data.bizDate)
  if (!bizDate) return NextResponse.json({ error: '日期格式错误' }, { status: 400 })

  const amount = dec(data.amount ?? '0')
  const cost = dec(data.costAmount ?? '0')
  if (amount.lt(0) || cost.lt(0)) {
    return NextResponse.json({ error: '金额不能为负' }, { status: 400 })
  }
  const expectedRebate = dec(data.expectedRebate ?? '0')
  if (expectedRebate.lt(0)) {
    return NextResponse.json({ error: '预计返利不能为负' }, { status: 400 })
  }

  // 已完成且有收款时必须指定支付方式
  if (data.status === 'COMPLETED' && amount.gt(0) && !data.payMethod) {
    return NextResponse.json({ error: '有收款金额时必须选择支付方式' }, { status: 400 })
  }

  let bizId = ''
  let bizNo = ''
  let commissionAmount = dec(0)

  try {
    await prisma.$transaction(async (tx) => {
      const carrier = await tx.carrier.findUnique({ where: { id: data.carrierId } })
      if (!carrier || !carrier.isActive) throw new Error('运营商不存在或已停用')

      // 套餐：选中则以后端字典为准，覆盖前端传值
      let planName = data.planName || null
      let monthlyFee = dec(data.monthlyFee ?? '0')
      let contractMonths = data.contractMonths ?? null
      if (data.planId) {
        const plan = await tx.carrierPlan.findUnique({ where: { id: data.planId } })
        if (!plan || plan.carrierId !== data.carrierId) throw new Error('套餐不存在或不属于该运营商')
        planName = plan.name
        monthlyFee = dec(plan.monthlyFee.toString())
        if (plan.contractMonths) contractMonths = plan.contractMonths
      }

      // 客户：已有档案直接关联，否则只存姓名电话（不强制建档）
      const customerId = data.customerId ?? null
      if (customerId) {
        const c = await tx.customer.findUnique({ where: { id: customerId } })
        if (!c || c.storeId !== data.storeId) throw new Error('客户不存在或不属于该门店')
      }

      // 员工必须属于该门店且在职
      if (data.employeeId) {
        const emp = await tx.employee.findUnique({ where: { id: data.employeeId } })
        if (!emp || emp.storeId !== data.storeId) throw new Error('员工不存在或不属于该门店')
        if (emp.status !== 'ACTIVE') throw new Error('员工已离职，不能作为办理人')
      }

      // 合约机可关联销售单与设备，用于对账
      if (data.salesOrderId) {
        const o = await tx.salesOrder.findUnique({ where: { id: data.salesOrderId } })
        if (!o || o.storeId !== data.storeId) throw new Error('销售单不存在或不属于该门店')
      }
      if (data.serialNumberId) {
        const s = await tx.productSerialNumber.findUnique({ where: { id: data.serialNumberId } })
        if (!s || s.storeId !== data.storeId) throw new Error('设备不存在或不属于该门店')
      }

      bizNo = await nextDocNo(tx, 'YY')

      // 收款账户：按支付方式匹配门店账户
      let accountId: string | null = null
      if (data.status === 'COMPLETED' && amount.gt(0) && data.payMethod) {
        const accountType = accountTypeForMethod(data.payMethod)
        const account = await tx.financeAccount.findFirst({
          where: { storeId: data.storeId, type: accountType, status: 'ACTIVE' },
        })
        if (!account) throw new Error(`门店未配置可用的${accountType}收款账户`)
        accountId = account.id
      }

      const grossProfit = calcGrossProfit(amount, cost)

      const biz = await tx.carrierBusiness.create({
        data: {
          bizNo,
          storeId: data.storeId,
          carrierId: data.carrierId,
          type: data.type,
          status: data.status,
          bizDate,
          customerId,
          customerName: data.customerName || null,
          customerPhone: data.customerPhone || null,
          employeeId: data.employeeId ?? null,
          phoneNumber: data.phoneNumber || null,
          planId: data.planId ?? null,
          planName,
          monthlyFee: toDbAmount(monthlyFee),
          contractMonths,
          contractEndDate: contractEndDate(bizDate, contractMonths),
          amount: toDbAmount(amount),
          costAmount: toDbAmount(cost),
          grossProfit: toDbAmount(grossProfit),
          payMethod: data.payMethod ?? null,
          accountId,
          salesOrderId: data.salesOrderId ?? null,
          serialNumberId: data.serialNumberId ?? null,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
        },
      })
      bizId = biz.id

      // 收款入账
      if (accountId && data.payMethod) {
        await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId,
          direction: 'IN',
          amount: toDbAmount(amount),
          category: 'CARRIER_INCOME',
          documentType: 'CARRIER_BUSINESS',
          documentId: biz.id,
          documentNo: bizNo,
          transactionDate: toDateOnly(bizDate),
          counterparty: data.customerName || null,
          notes: `运营商业务收款（${data.payMethod}）`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
      }

      // 提成：仅已完成业务计提，规则快照防篡改
      if (data.status === 'COMPLETED' && data.employeeId) {
        const rule = await findCommissionRule(
          tx,
          commissionBusinessType(data.type),
          data.storeId,
          data.employeeId,
          bizDate,
        )
        if (rule) {
          const base = rule.method === 'RATE_PROFIT' ? grossProfit : amount
          const commission = calcCommission(rule, base, 1)
          if (commission.gt(0)) {
            await tx.commissionRecord.create({
              data: {
                carrierBusinessId: biz.id,
                employeeId: data.employeeId,
                storeId: data.storeId,
                ruleId: rule.id,
                ruleSnapshot: ruleSnapshot(rule),
                baseAmount: toDbAmount(base),
                commissionAmount: toDbAmount(commission),
                status: 'PENDING',
                notes: `运营商业务 ${bizNo}`,
              },
            })
            commissionAmount = commission
          }
        }
      }

      // 返利台账：预计返利大于 0 才建
      if (expectedRebate.gt(0)) {
        await tx.carrierRebate.create({
          data: {
            businessId: biz.id,
            storeId: data.storeId,
            carrierId: data.carrierId,
            expectedAmount: toDbAmount(expectedRebate),
            expectedDate: data.expectedRebateDate ? parseDateOnly(data.expectedRebateDate) : null,
            status: 'PENDING',
            notes: data.notes || null,
            createdBy: auth.ctx.username,
          },
        })
      }
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '登记失败，事务已回滚' },
      { status: 400 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CARRIER_BUSINESS_CREATED',
    module: '运营商',
    targetType: 'carrier_business',
    targetId: bizId,
    detail: {
      bizNo,
      storeId: data.storeId,
      type: data.type,
      amount: toDbAmount(amount),
      commissionAmount: toDbAmount(commissionAmount),
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json(
    { ok: true, id: bizId, bizNo, commissionAmount: toDbAmount(commissionAmount) },
    { status: 201 },
  )
}
