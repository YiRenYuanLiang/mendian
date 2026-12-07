import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { applyAccountMovement, InsufficientBalanceError, toDateOnly } from '@/lib/finance'
import { SerialUnavailableError } from '@/lib/imei'
import { applyMovement, InsufficientStockError, nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'
import {
  accountTypeForMethod,
  assertDiscountAllowed,
  businessTypeOfCategory,
  calcCommission,
  DiscountLimitError,
  findCommissionRule,
  PAYMENT_METHODS,
  ruleSnapshot,
} from '@/lib/sales'

export const dynamic = 'force-dynamic'

/** 审批单并发占用冲突：一张审批单只能用于一张销售单。 */
class ApprovalConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApprovalConflictError'
  }
}

const paymentSchema = z.object({
  method: z.enum(['CASH', 'WECHAT', 'ALIPAY', 'BANK_CARD', 'OTHER']),
  amount: amountSchema,
  referenceNo: z.string().trim().max(100).optional(),
  /** DEPOSIT 定金 | BALANCE 尾款 | FULL 全款 */
  stage: z.enum(['DEPOSIT', 'BALANCE', 'FULL']).optional(),
})

const itemSchema = z.object({
  productId: z.string().uuid('请选择商品'),
  serialNumberId: z.string().uuid().optional(),
  quantity: z.number().int().positive('数量必须为正整数'),
  unitPrice: amountSchema,
  discountAmount: amountSchema.optional(),
  notes: z.string().trim().max(200).optional(),
})

/** 参与人：主销售 + 协助销售，按比例分业绩。 */
const participantSchema = z.object({
  employeeId: z.string().uuid(),
  role: z.enum(['ROLE_MAIN', 'ROLE_ASSIST']).default('ROLE_MAIN'),
  /** 业绩分配比例，0.6 表示 60% */
  shareRatio: z.number().gt(0).lte(1),
})

/** 赠品：系统内商品（走库存）或随手送的小东西。 */
const giftSchema = z.object({
  productId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  quantity: z.number().int().positive().default(1),
  notes: z.string().trim().max(200).optional(),
})

/** 以旧换新：旧机回收信息。 */
const tradeInSchema = z.object({
  brand: z.string().trim().max(50).optional(),
  model: z.string().trim().max(80).optional(),
  imei: z.string().trim().max(40).optional(),
  grade: z.enum(['GRADE_A', 'GRADE_B', 'GRADE_C', 'REJECTED']).default('GRADE_A'),
  inspectionNotes: z.string().trim().max(300).optional(),
  /** 回收价（我们付给客户的收购成本） */
  recyclePrice: amountSchema,
  /** 实际抵扣金额，不能超过回收价 */
  deductAmount: amountSchema,
})

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  customerId: z.string().uuid().optional(),
  customerName: z.string().trim().max(50).optional(),
  customerPhone: z.string().trim().max(30).optional(),
  customerSource: z.string().trim().max(50).optional(),
  salespersonId: z.string().uuid().optional(),
  orderDate: z.string().min(1, '请选择销售日期'),
  items: z.array(itemSchema).min(1, '至少添加一个商品明细'),
  orderDiscountAmount: amountSchema.optional(),
  /** 优惠原因：折扣低于权限或金额较大时必填 */
  discountReason: z.string().trim().max(200).optional(),
  /** 超权限折扣审批单：折扣低于权限时必须带，且必须已批准 */
  approvalId: z.string().uuid().optional(),
  payments: z.array(paymentSchema).min(1, '至少登记一笔收款'),
  /** 参与人（多人分业绩）；不传则按主销售 100% 处理 */
  participants: z.array(participantSchema).optional(),
  gifts: z.array(giftSchema).optional(),
  tradeIn: tradeInSchema.optional(),
  warrantyDays: z.number().int().min(0).max(3650).optional(),
  afterSalesPromise: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
  /**
   * 幂等键：前端每次打开开单页生成一个随机串，重复提交时带上同一个值。
   * 后端靠它拦截「网络卡了一下用户连点两次」造成的重复开单。
   */
  idempotencyKey: z.string().trim().min(8).max(64).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const storeId = url.searchParams.get('storeId')
  const keyword = url.searchParams.get('keyword')?.trim()
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (status) where.status = status
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) where.orderNo = { contains: keyword, mode: 'insensitive' }
  if (from || to) {
    where.orderDate = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    }
  }

  const orders = await prisma.salesOrder.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      customer: { select: { name: true, phone: true, customerType: true } },
      salesperson: { select: { name: true } },
      participants: { include: { employee: { select: { name: true } } } },
      _count: { select: { items: true, gifts: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    orders: orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      storeId: o.storeId,
      storeName: o.store.name,
      customerName: o.customer?.name ?? null,
      customerPhone: o.customer?.phone ?? null,
      customerType: o.customer?.customerType ?? null,
      salespersonName: o.salesperson?.name ?? null,
      participants: o.participants.map((p) => ({
        employeeName: p.employee.name,
        role: p.role,
        shareRatio: p.shareRatio.toFixed(4),
      })),
      status: o.status,
      orderType: o.orderType,
      orderDate: o.orderDate.toISOString().slice(0, 10),
      subtotalAmount: o.subtotalAmount.toFixed(2),
      discountAmount: o.discountAmount.toFixed(2),
      totalAmount: o.totalAmount.toFixed(2),
      paidAmount: o.paidAmount.toFixed(2),
      tradeInAmount: o.tradeInAmount.toFixed(2),
      refundedAmount: o.refundedAmount.toFixed(2),
      costAmount: o.costAmount.toFixed(2),
      grossProfit: o.grossProfit.toFixed(2),
      discountRate: o.discountRate?.toFixed(4) ?? null,
      itemCount: o._count.items,
      giftCount: o._count.gifts,
      notes: o.notes,
      createdAt: o.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('sale.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店开单' }, { status: 403 })
  }

  const orderDate = new Date(data.orderDate)
  if (Number.isNaN(orderDate.getTime())) {
    return NextResponse.json({ error: '销售日期格式错误' }, { status: 400 })
  }

  const store = await prisma.store.findUnique({ where: { id: data.storeId } })
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  // 校验商品归属与分类
  const productIds = [...new Set(data.items.map((i) => i.productId))]
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    include: { category: { select: { code: true } } },
  })
  const productMap = new Map(products.map((p) => [p.id, p]))
  for (const item of data.items) {
    const p = productMap.get(item.productId)
    if (!p || p.storeId !== data.storeId) {
      return NextResponse.json({ error: '商品不存在或不属于该门店' }, { status: 400 })
    }
    if (p.status !== 'ACTIVE') {
      return NextResponse.json({ error: `商品「${p.name}」已停用，不能销售` }, { status: 400 })
    }
    if (item.serialNumberId && item.quantity !== 1) {
      return NextResponse.json({ error: '单台设备明细数量必须为 1' }, { status: 400 })
    }
  }

  // 同一订单不允许重复销售同一台设备
  const serialIds = data.items.map((i) => i.serialNumberId).filter((v): v is string => !!v)
  if (new Set(serialIds).size !== serialIds.length) {
    return NextResponse.json({ error: '同一台设备不能在同一订单中重复出现' }, { status: 400 })
  }

  // 销售员校验
  if (data.salespersonId) {
    const sp = await prisma.employee.findUnique({ where: { id: data.salespersonId } })
    if (!sp || sp.storeId !== data.storeId || sp.status !== 'ACTIVE') {
      return NextResponse.json({ error: '销售员不存在、不属于该门店或已离职' }, { status: 400 })
    }
  }

  // 金额计算（Decimal 精确运算）
  //
  // 【安全修复】折扣权限必须以服务端商品档案里的 salePrice 为基准，
  // 不能相信客户端传来的 unitPrice。否则把 unitPrice 改成 0.01，
  // subtotal 与 total 同比例缩小，折扣率恒为 1，权限/审批全部失效。
  // 这里同时计算两个口径：
  //   - listSubtotal：按商品档案售价计算的「牌价小计」，仅用于折扣率计算与权限校验
  //   - subtotal：按客户端申报单价计算的小计，保留原财务口径（应收/成本/毛利按实际成交价）
  //
  // 【业务调整】申报单价高于档案售价属于「溢价开单」，不直接拒绝，
  // 而是记为 overPriceLines 并在下方要求携带已批准的审批单。
  //
  // 【安全修复】salePrice 为 null 的商品无法提供可信的牌价基准，
  // 折扣率会退化成以客户端申报价为分母（与修复前同样可被压价绕过），
  // 因此这类商品也必须走审批，不能只靠显式 discountAmount 约束。
  let subtotal = dec(0)
  let listSubtotal = dec(0)
  let lineDiscountTotal = dec(0)
  let priceError = ''
  const overPriceLines: Array<{ name: string; unitPrice: string; listPrice: string }> = []
  const unpricedLines: string[] = []
  const lines = data.items.map((item) => {
    const product = productMap.get(item.productId)!
    const listPrice = product.salePrice ? dec(product.salePrice.toString()) : dec(0)
    const clientPrice = dec(item.unitPrice)
    if (listPrice.lte(0)) {
      unpricedLines.push(product.name)
    } else if (clientPrice.gt(listPrice)) {
      overPriceLines.push({
        name: product.name,
        unitPrice: clientPrice.toFixed(2),
        listPrice: listPrice.toFixed(2),
      })
    }
    const lineSubtotal = dec(item.quantity).times(clientPrice)
    const lineListSubtotal = dec(item.quantity).times(listPrice.gt(0) ? listPrice : clientPrice)
    const lineDiscount = item.discountAmount ? dec(item.discountAmount) : dec(0)
    if (lineDiscount.gt(lineSubtotal) && !priceError) {
      priceError = '行折扣不能超过行金额'
    }
    const lineAmount = lineSubtotal.minus(lineDiscount)
    subtotal = subtotal.plus(lineSubtotal)
    listSubtotal = listSubtotal.plus(lineListSubtotal)
    lineDiscountTotal = lineDiscountTotal.plus(lineDiscount)
    return { item, lineSubtotal, lineListSubtotal, lineDiscount, lineAmount }
  })
  if (priceError) {
    return NextResponse.json({ error: priceError }, { status: 400 })
  }
  const needsPriceApproval = overPriceLines.length > 0
  const orderDiscount = data.orderDiscountAmount ? dec(data.orderDiscountAmount) : dec(0)
  if (orderDiscount.gt(subtotal.minus(lineDiscountTotal))) {
    return NextResponse.json({ error: '整单折扣不能超过折扣后金额' }, { status: 400 })
  }
  const discountTotal = lineDiscountTotal.plus(orderDiscount)
  const total = subtotal.minus(discountTotal)
  if (total.lte(0)) {
    return NextResponse.json({ error: '应收金额必须大于 0' }, { status: 400 })
  }

  // 以旧换新：抵扣金额校验。
  // 【财务口径】抵扣金额绝不能计入 discountAmount —— 旧机是收购成本，
  // 混进折扣会让毛利、业绩、提成全部算错。
  const tradeInDeduct = data.tradeIn ? dec(data.tradeIn.deductAmount) : dec(0)
  const tradeInRecycle = data.tradeIn ? dec(data.tradeIn.recyclePrice) : dec(0)
  if (data.tradeIn) {
    if (tradeInDeduct.gt(tradeInRecycle)) {
      return NextResponse.json(
        { error: `抵扣金额 ${toDbAmount(tradeInDeduct)} 不能超过回收价 ${toDbAmount(tradeInRecycle)}` },
        { status: 400 },
      )
    }
    if (tradeInDeduct.gt(total)) {
      return NextResponse.json(
        { error: `抵扣金额 ${toDbAmount(tradeInDeduct)} 不能超过应收金额 ${toDbAmount(total)}` },
        { status: 400 },
      )
    }
  }

  // 折扣权限校验（员工 9 折 / 店长 8 折 / 低于需审批）
  // 【安全修复】基准用服务端牌价小计，客户端改 unitPrice 无法再扭曲折扣率
  let needApproval = false
  let approvalReason = ''
  try {
    assertDiscountAllowed(auth.ctx, listSubtotal, total)
  } catch (err) {
    if (err instanceof DiscountLimitError) {
      // 低于权限：必须带一张已批准的审批单，否则拒绝。
      // 这样员工无法靠改前端价格绕过权限。
      if (!data.approvalId) {
        return NextResponse.json(
          { error: `${err.message}。请先提交折扣审批并由有权限的人批准`, needApproval: true },
          { status: 403 },
        )
      }
      needApproval = true
      approvalReason = '超权限折扣'
    } else {
      throw err
    }
  }

  // 【业务调整】溢价开单不拦截，与超权限折扣一样必须携带已批准的审批单。
  if (needsPriceApproval) {
    if (!data.approvalId) {
      const first = overPriceLines[0]
      const extra = overPriceLines.length > 1 ? `（另有 ${overPriceLines.length - 1} 项）` : ''
      return NextResponse.json(
        {
          error:
            `商品「${first.name}」申报价 ¥${first.unitPrice} 高于档案售价 ¥${first.listPrice}${extra}，` +
            '请选择一张已批准的审批单后开单',
          needApproval: true,
          overPriceLines,
        },
        { status: 403 },
      )
    }
    needApproval = true
    approvalReason = approvalReason ? `${approvalReason} + 溢价销售` : '溢价销售'
  }

  // 【安全修复】未维护档案售价的商品没有可信牌价基准，同样必须携带审批单。
  if (unpricedLines.length > 0) {
    if (!data.approvalId) {
      const extra = unpricedLines.length > 1 ? `（另有 ${unpricedLines.length - 1} 项）` : ''
      return NextResponse.json(
        {
          error: `商品「${unpricedLines[0]}」未维护档案售价，无法自动校验折扣${extra}，请选择一张已批准的审批单后开单`,
          needApproval: true,
          unpricedLines,
        },
        { status: 403 },
      )
    }
    needApproval = true
    approvalReason = approvalReason ? `${approvalReason} + 未维护售价商品` : '未维护售价商品'
  }

  if (needApproval) {
    const approval = await prisma.discountApproval.findUnique({ where: { id: data.approvalId } })
    if (!approval || approval.storeId !== data.storeId) {
      return NextResponse.json({ error: '审批单不存在或不属于该门店' }, { status: 400 })
    }
    if (approval.status !== 'APPROVED') {
      return NextResponse.json(
        { error: `审批单状态为 ${approval.status}，尚未批准，不能开单` },
        { status: 403 },
      )
    }
    // 审批通过后，实际折扣不能比申请时更狠（同样以服务端牌价为基准）
    const approvedRate = dec(approval.discountRate.toString())
    const actualRate = total.div(listSubtotal)
    if (actualRate.lt(approvedRate)) {
      return NextResponse.json(
        {
          error: `实际折扣 ${actualRate.toDecimalPlaces(4).toFixed(4)} 低于审批通过的 ${approvedRate.toFixed(4)}，请重新审批`,
        },
        { status: 403 },
      )
    }
    // 溢价单 / 无售价单额外校验：审批金额必须覆盖本次实际应收，
    // 防止审批后临时改单（加数量/换高价商品）套用旧审批。
    if ((needsPriceApproval || unpricedLines.length > 0) && dec(approval.totalAmount).lt(total)) {
      return NextResponse.json(
        {
          error:
            `本次应收 ${toDbAmount(total)} 超过审批单批准金额 ${dec(approval.totalAmount).toFixed(2)}，请重新申请审批`,
        },
        { status: 403 },
      )
    }
    if (approval.orderId) {
      return NextResponse.json({ error: '该审批单已被使用过，不能重复开单' }, { status: 400 })
    }
  }

  if (needApproval && !data.discountReason?.trim()) {
    return NextResponse.json({ error: '超权限折扣或溢价开单必须填写原因' }, { status: 400 })
  }

  // 参与人校验：比例合计必须为 100%，且不能重复
  const participants = data.participants ?? []
  if (participants.length > 0) {
    const empIds = participants.map((p) => p.employeeId)
    if (new Set(empIds).size !== empIds.length) {
      return NextResponse.json({ error: '同一员工不能重复参与' }, { status: 400 })
    }
    const ratioSum = participants.reduce((acc, p) => acc.plus(dec(p.shareRatio)), dec(0))
    if (!ratioSum.equals(dec(1))) {
      return NextResponse.json(
        { error: `业绩分配比例合计必须为 100%，当前为 ${ratioSum.times(100).toFixed(2)}%` },
        { status: 400 },
      )
    }
    const emps = await prisma.employee.findMany({ where: { id: { in: empIds } } })
    const empMap = new Map(emps.map((e) => [e.id, e]))
    for (const p of participants) {
      const e = empMap.get(p.employeeId)
      if (!e || e.storeId !== data.storeId || e.status !== 'ACTIVE') {
        return NextResponse.json({ error: '参与员工不存在、不属于该门店或已离职' }, { status: 400 })
      }
    }
  }

  // 实收校验：允许定金/部分付款（欠款走应收模块），但不能超收
  const paidTotal = data.payments.reduce((acc, p) => acc.plus(dec(p.amount)), dec(0))
  if (paidTotal.gt(total)) {
    return NextResponse.json(
      { error: `实收金额 ${toDbAmount(paidTotal)} 不能超过应收金额 ${toDbAmount(total)}` },
      { status: 400 },
    )
  }
  // 客户实际要掏的钱 = 应收 - 旧机抵扣；实收不能超过这个数
  const cashDue = total.minus(tradeInDeduct)
  if (paidTotal.gt(cashDue)) {
    return NextResponse.json(
      {
        error: `实收金额 ${toDbAmount(paidTotal)} 超过客户应付 ${toDbAmount(cashDue)}（应收 ${toDbAmount(total)} - 旧机抵扣 ${toDbAmount(tradeInDeduct)}）`,
      },
      { status: 400 },
    )
  }
  const unpaid = cashDue.minus(paidTotal)
  // 欠款必须挂到客户名下，否则没法催收
  if (unpaid.gt(0) && !data.customerId && !data.customerName) {
    return NextResponse.json({ error: '有欠款时必须填写客户信息' }, { status: 400 })
  }

  // 幂等：同一个 key 重复提交直接返回已建好的单
  if (data.idempotencyKey) {
    const dup = await prisma.salesOrder.findFirst({
      where: { idempotencyKey: data.idempotencyKey },
      select: { id: true, orderNo: true },
    })
    if (dup) {
      return NextResponse.json({
        ok: true,
        id: dup.id,
        orderNo: dup.orderNo,
        duplicated: true,
      })
    }
  }

  const validMethods = new Set<string>(PAYMENT_METHODS.map((m) => m.code))

  let orderId = ''
  let orderNo = ''
  let commissionTotal = dec(0)
  try {
    await prisma.$transaction(async (tx) => {
      orderNo = await nextDocNo(tx, 'XS')

      // 客户：已有客户直接关联，否则按最小必要原则快速建档
      let customerId = data.customerId ?? null
      let isNewCustomer = false
      if (customerId) {
        const c = await tx.customer.findUnique({ where: { id: customerId } })
        if (!c || c.storeId !== data.storeId) {
          throw new Error('客户不存在或不属于该门店')
        }
        // 老客户判定：本门店是否已有过成交
        const prev = await tx.salesOrder.count({
          where: { customerId, storeId: data.storeId, status: { not: 'CANCELLED' } },
        })
        isNewCustomer = prev === 0
        if (isNewCustomer) {
          await tx.customer.update({ where: { id: customerId }, data: { customerType: 'NEW' } })
        } else if (c.customerType !== 'RETURNING') {
          await tx.customer.update({ where: { id: customerId }, data: { customerType: 'RETURNING' } })
        }
      } else if (data.customerName) {
        const c = await tx.customer.create({
          data: {
            storeId: data.storeId,
            name: data.customerName,
            phone: data.customerPhone || null,
            source: data.customerSource || '门店销售',
            customerType: 'NEW',
            createdBy: auth.ctx.username,
          },
        })
        customerId = c.id
        isNewCustomer = true
      }

      // 开单员工：当前登录用户对应的员工档案
      const creatorEmployee = await tx.employee.findFirst({
        where: { userId: auth.ctx.userId, storeId: data.storeId },
        select: { id: true },
      })

      // 3. 创建销售订单
      const order = await tx.salesOrder.create({
        data: {
          orderNo,
          storeId: data.storeId,
          customerId,
          salespersonId: data.salespersonId ?? null,
          createdByEmployeeId: creatorEmployee?.id ?? null,
          // 有欠款时状态为部分付款，收齐后在应收模块核销
          status: unpaid.gt(0) ? 'PARTIAL_PAID' : 'COMPLETED',
          orderType: data.tradeIn ? 'TRADE_IN' : 'NORMAL',
          orderDate,
          subtotalAmount: toDbAmount(subtotal),
          discountAmount: toDbAmount(discountTotal),
          totalAmount: toDbAmount(total),
          paidAmount: toDbAmount(paidTotal),
          tradeInAmount: toDbAmount(tradeInDeduct),
          discountRate: subtotal.gt(0) ? total.div(subtotal).toDecimalPlaces(4).toFixed(4) : null,
          discountReason: data.discountReason || null,
          approvalId: needApproval ? (data.approvalId ?? null) : null,
          idempotencyKey: data.idempotencyKey ?? null,
          warrantyDays: data.warrantyDays ?? 0,
          afterSalesPromise: data.afterSalesPromise || null,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
        },
      })
      orderId = order.id

      // 审批单标记为已使用，防止一张审批单开多张单。
      // 【安全修复】用条件更新 + 影响行数校验，与开单处于同一事务：
      // 两个并发请求只有一个能成功占用，避免审批单被复用开多张超权限折扣单。
      if (needApproval && data.approvalId) {
        const claimed = await tx.discountApproval.updateMany({
          where: { id: data.approvalId, status: 'APPROVED', orderId: null },
          data: { orderId: order.id },
        })
        if (claimed.count !== 1) {
          throw new ApprovalConflictError('该审批单已被使用或状态变更，请重新选择')
        }
      }

      // 参与人：没传则主销售独占 100%
      const participantList =
        participants.length > 0
          ? participants
          : data.salespersonId
            ? [{ employeeId: data.salespersonId, role: 'ROLE_MAIN' as const, shareRatio: 1 }]
            : []
      for (const p of participantList) {
        await tx.salesParticipant.create({
          data: {
            orderId: order.id,
            employeeId: p.employeeId,
            role: p.role,
            shareRatio: p.shareRatio.toFixed(4),
          },
        })
      }

      let costTotal = dec(0)

      for (const line of lines) {
        const product = productMap.get(line.item.productId)!

        // 2. 锁定设备防重卖：仅当状态为在库时置为已售
        if (line.item.serialNumberId) {
          const locked = await tx.productSerialNumber.updateMany({
            where: {
              id: line.item.serialNumberId,
              productId: line.item.productId,
              storeId: data.storeId,
              status: 'IN_STOCK',
            },
            data: { status: 'SOLD' },
          })
          if (locked.count !== 1) {
            throw new SerialUnavailableError('设备不存在、不属于该商品，或已被售出/锁定')
          }
        }

        // 4. 记录销售价格与明细
        const businessType = businessTypeOfCategory(product.category.code)
        const salesItem = await tx.salesItem.create({
          data: {
            orderId: order.id,
            productId: line.item.productId,
            serialNumberId: line.item.serialNumberId ?? null,
            businessType,
            // 商品资料快照：日后改价、改名、停用，历史单据仍能还原当时卖的是什么
            productSnapshot: {
              sku: product.sku,
              name: product.name,
              brand: product.brand,
              model: product.model,
              color: product.color,
              capacity: product.capacity,
              categoryCode: product.category.code,
            },
            quantity: line.item.quantity,
            unitPrice: line.item.unitPrice,
            discountAmount: toDbAmount(line.lineDiscount),
            amount: toDbAmount(line.lineAmount),
            unitCost: '0.0000',
            costAmount: '0.00',
            grossProfit: '0.00',
            notes: line.item.notes || null,
          },
        })

        // 1 + 6. 检查库存并扣减，写入 SALE_OUT 流水（行锁防并发）
        const movement = await applyMovement(tx, {
          storeId: data.storeId,
          productId: line.item.productId,
          serialNumberId: line.item.serialNumberId ?? null,
          quantity: -line.item.quantity,
          type: 'SALE_OUT',
          documentType: 'SALES_ORDER',
          documentId: order.id,
          documentNo: orderNo,
          reason: '销售出库',
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })

        // 5. 关联出库成本并计算行毛利
        const unitCost = dec(movement.avgCost)
        const lineCost = unitCost.times(line.item.quantity)
        const lineProfit = line.lineAmount.minus(lineCost)
        costTotal = costTotal.plus(lineCost)

        await tx.salesItem.update({
          where: { id: salesItem.id },
          data: {
            unitCost: unitCost.toDecimalPlaces(4).toFixed(4),
            costAmount: toDbAmount(lineCost),
            grossProfit: toDbAmount(lineProfit),
          },
        })

        // 10. 按规则生成提成记录（规则快照防篡改）
        // 多人参与时按业绩分配比例拆分到每个人，各自从自己的规则算。
        for (const p of participantList) {
          const rule = await findCommissionRule(
            tx,
            businessType,
            data.storeId,
            p.employeeId,
            orderDate,
          )
          if (!rule) continue
          const share = dec(p.shareRatio)
          // 基数按比例拆分：RATE_PROFIT 用行毛利，其余用行实收
          const base = (rule.method === 'RATE_PROFIT' ? lineProfit : line.lineAmount).times(share)
          const quantity = rule.method === 'FIXED' ? line.item.quantity : 1
          const commission = calcCommission(rule, base, quantity)
          if (commission.lte(0)) continue
          await tx.commissionRecord.create({
            data: {
              orderId: order.id,
              orderItemId: salesItem.id,
              employeeId: p.employeeId,
              storeId: data.storeId,
              ruleId: rule.id,
              ruleSnapshot: { ...ruleSnapshot(rule), shareRatio: p.shareRatio, role: p.role },
              baseAmount: toDbAmount(base),
              commissionAmount: toDbAmount(commission),
              status: 'PENDING',
            },
          })
          commissionTotal = commissionTotal.plus(commission)
        }
      }

      // 赠品：扣库存、记成本，但不计收入、不进提成基数
      let giftCostTotal = dec(0)
      for (const g of data.gifts ?? []) {
        let unitCost = dec(0)
        if (g.productId) {
          const gp = await tx.product.findUnique({ where: { id: g.productId } })
          if (!gp || gp.storeId !== data.storeId) {
            throw new Error(`赠品「${g.name}」不存在或不属于该门店`)
          }
          const movement = await applyMovement(tx, {
            storeId: data.storeId,
            productId: g.productId,
            serialNumberId: null,
            quantity: -g.quantity,
            type: 'SALE_OUT',
            documentType: 'SALES_ORDER',
            documentId: order.id,
            documentNo: orderNo,
            reason: '赠品出库',
            operator: auth.ctx.username,
            operatorId: auth.ctx.userId,
          })
          unitCost = dec(movement.avgCost)
        }
        const giftCost = unitCost.times(g.quantity)
        giftCostTotal = giftCostTotal.plus(giftCost)
        await tx.salesGift.create({
          data: {
            orderId: order.id,
            productId: g.productId ?? null,
            name: g.name,
            quantity: g.quantity,
            unitCost: unitCost.toDecimalPlaces(4).toFixed(4),
            costAmount: toDbAmount(giftCost),
            notes: g.notes || null,
          },
        })
      }
      // 赠品成本并入订单成本（拉低毛利），但不影响应收与提成
      costTotal = costTotal.plus(giftCostTotal)

      // 以旧换新：旧机回收单独记账，不进销售折扣
      if (data.tradeIn) {
        const tradeInNo = await nextDocNo(tx, 'HS')
        await tx.tradeIn.create({
          data: {
            tradeInNo,
            storeId: data.storeId,
            orderId: order.id,
            customerId,
            brand: data.tradeIn.brand || null,
            model: data.tradeIn.model || null,
            imei: data.tradeIn.imei || null,
            grade: data.tradeIn.grade,
            inspectionNotes: data.tradeIn.inspectionNotes || null,
            recyclePrice: toDbAmount(tradeInRecycle),
            deductAmount: toDbAmount(tradeInDeduct),
            status: data.tradeIn.grade === 'REJECTED' ? 'REJECTED' : 'ACCEPTED',
            createdBy: auth.ctx.username,
          },
        })
      }

      // 7 + 8. 创建收款记录并生成财务流水（统一走 applyAccountMovement：行锁 + 余额 + 只增流水）
      for (const p of data.payments) {
        if (!validMethods.has(p.method)) throw new Error('不支持的支付方式')
        const accountType = accountTypeForMethod(p.method)
        const account = await tx.financeAccount.findFirst({
          where: { storeId: data.storeId, type: accountType, status: 'ACTIVE' },
        })
        if (!account) {
          throw new Error(`门店未配置可用的${accountType}收款账户`)
        }
        await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId: account.id,
          direction: 'IN',
          amount: p.amount,
          category: 'SALE',
          documentType: 'SALES_ORDER',
          documentId: order.id,
          documentNo: orderNo,
          transactionDate: toDateOnly(orderDate),
          notes: `销售收款（${p.method}）`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        await tx.salesPayment.create({
          data: {
            orderId: order.id,
            type: 'PAYMENT',
            method: p.method,
            // 未指定阶段时：有欠款算定金，全清算全款
            stage: p.stage ?? (unpaid.gt(0) ? 'DEPOSIT' : 'FULL'),
            amount: p.amount,
            accountId: account.id,
            referenceNo: p.referenceNo || null,
            operatorEmployeeId: creatorEmployee?.id ?? null,
            createdBy: auth.ctx.username,
          },
        })
      }

      // 欠款生成应收单：后续在应收模块收尾款，订单状态随之更新
      if (unpaid.gt(0)) {
        const receivableNo = await nextDocNo(tx, 'YS')
        const customer = customerId
          ? await tx.customer.findUnique({ where: { id: customerId } })
          : null
        await tx.receivable.create({
          data: {
            receivableNo,
            storeId: data.storeId,
            customerId,
            partyName: customer?.name ?? data.customerName ?? '未知客户',
            partyPhone: customer?.phone ?? data.customerPhone ?? null,
            sourceType: 'SALES_ORDER',
            sourceId: order.id,
            sourceNo: orderNo,
            amount: toDbAmount(unpaid),
            receivedAmount: '0.00',
            status: 'OPEN',
            notes: `销售单 ${orderNo} 未收尾款`,
            createdBy: auth.ctx.username,
          },
        })
      }

      // 9. 回写订单成本与毛利（业绩由销售员 + 明细承载）
      // 毛利 = 应收 - 成本。旧机抵扣是收购成本，不在这里重复扣减。
      await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          costAmount: toDbAmount(costTotal),
          grossProfit: toDbAmount(total.minus(costTotal)),
        },
      })
    })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof SerialUnavailableError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof DiscountLimitError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof ApprovalConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    // 两个请求几乎同时提交、带着同一个幂等键：后到的撞唯一约束，
    // 查出先到的那张单返回，对用户来说等同于「只开了一张」。
    if (
      data.idempotencyKey &&
      err instanceof Error &&
      (err.message.includes('Unique constraint') || err.message.includes('idempotency_key'))
    ) {
      const dup = await prisma.salesOrder.findFirst({
        where: { idempotencyKey: data.idempotencyKey },
        select: { id: true, orderNo: true },
      })
      if (dup) {
        return NextResponse.json({ ok: true, id: dup.id, orderNo: dup.orderNo, duplicated: true })
      }
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '开单失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'SALES_ORDER_CREATED',
    module: '销售',
    targetType: 'sales_order',
    targetId: orderId,
    detail: {
      orderNo,
      storeId: data.storeId,
      itemCount: data.items.length,
      totalAmount: toDbAmount(total),
      paidAmount: toDbAmount(paidTotal),
      unpaidAmount: toDbAmount(unpaid),
      // 【安全修复】记录相对服务端牌价的真实折扣率，
      // 便于审计发现「压低申报单价」式的变相折扣（订单自身 discountRate 按成交价口径）
      effectiveDiscountRate: listSubtotal.gt(0)
        ? total.div(listSubtotal).toDecimalPlaces(4).toFixed(4)
        : null,
      listSubtotal: toDbAmount(listSubtotal),
      tradeInAmount: toDbAmount(tradeInDeduct),
      commissionAmount: toDbAmount(commissionTotal),
      participantCount: participants.length || (data.salespersonId ? 1 : 0),
      needApproval,
      approvalReason: needApproval ? approvalReason : null,
      overPriceLines,
      unpricedLines,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json(
    {
      ok: true,
      id: orderId,
      orderNo,
      commissionAmount: toDbAmount(commissionTotal),
      unpaidAmount: toDbAmount(unpaid),
    },
    { status: 201 },
  )
}
