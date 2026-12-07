import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { parseDateOnly, toDateString } from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'
import { calcQuoted, REPAIR_STATUS_NAMES } from '@/lib/repair'

export const dynamic = 'force-dynamic'

const amountField = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
  .optional()

const partSchema = z.object({
  productId: z.string().uuid('请选择配件'),
  quantity: z.coerce.number().int().min(1, '数量至少 1').max(999),
  unitPrice: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, '配件单价格式错误'),
  notes: z.string().trim().max(200).optional(),
})

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  customerId: z.string().uuid().optional().nullable(),
  customerName: z.string().trim().max(50).optional(),
  customerPhone: z.string().trim().max(20).optional(),
  deviceBrand: z.string().trim().max(40).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  deviceImei: z.string().trim().max(20).optional(),
  deviceColor: z.string().trim().max(30).optional(),
  faultDesc: z.string().trim().min(1, '请填写故障描述').max(500),
  diagnosis: z.string().trim().max(500).optional(),
  technicianId: z.string().uuid().optional().nullable(),
  laborAmount: amountField,
  warrantyDays: z.coerce.number().int().min(0).max(3650).optional(),
  notes: z.string().trim().max(300).optional(),
  /** 接单时即可登记预估用料，此时不出库。 */
  parts: z.array(partSchema).max(20).optional(),
})

/** GET /api/admin/repair-orders —— 工单列表 + 汇总。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('repair.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const storeId = url.searchParams.get('storeId')
  const technicianId = url.searchParams.get('technicianId')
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
  if (technicianId) where.technicianId = technicianId
  if (keyword) {
    where.OR = [
      { orderNo: { contains: keyword, mode: 'insensitive' } },
      { customerName: { contains: keyword, mode: 'insensitive' } },
      { customerPhone: { contains: keyword, mode: 'insensitive' } },
      { deviceModel: { contains: keyword, mode: 'insensitive' } },
      { deviceImei: { contains: keyword, mode: 'insensitive' } },
      { faultDesc: { contains: keyword, mode: 'insensitive' } },
    ]
  }
  if (from || to) {
    where.receivedDate = {
      ...(from ? { gte: parseDateOnly(from) ?? undefined } : {}),
      ...(to ? { lte: parseDateOnly(to) ?? undefined } : {}),
    }
  }

  const rows = await prisma.repairOrder.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      technician: { select: { name: true } },
      parts: {
        select: {
          id: true,
          productId: true,
          productName: true,
          quantity: true,
          unitPrice: true,
          amount: true,
          partsIssued: true,
        },
      },
      commissions: { select: { commissionAmount: true, status: true } },
    },
    orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }],
    take: 300,
  })

  // 汇总：在修量、已完工待取机、已取机营收与毛利、提成合计
  const byStatus = new Map<string, number>()
  let paidTotal = dec(0)
  let profitTotal = dec(0)
  let commissionTotal = dec(0)

  for (const r of rows) {
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1)
    if (r.status === 'DELIVERED') {
      paidTotal = paidTotal.plus(dec(r.paidAmount.toString()))
      profitTotal = profitTotal.plus(dec(r.grossProfit.toString()))
    }
    for (const c of r.commissions) {
      if (c.status !== 'CANCELLED') {
        commissionTotal = commissionTotal.plus(dec(c.commissionAmount.toString()))
      }
    }
  }

  return NextResponse.json({
    orders: rows.map((r) => ({
      id: r.id,
      orderNo: r.orderNo,
      storeId: r.storeId,
      storeName: r.store.name,
      status: r.status,
      statusName: REPAIR_STATUS_NAMES[r.status] ?? r.status,
      receivedDate: toDateString(r.receivedDate),
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      customerId: r.customerId,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      deviceBrand: r.deviceBrand,
      deviceModel: r.deviceModel,
      deviceImei: r.deviceImei,
      deviceColor: r.deviceColor,
      faultDesc: r.faultDesc,
      diagnosis: r.diagnosis,
      repairResult: r.repairResult,
      technicianId: r.technicianId,
      technicianName: r.technician?.name ?? null,
      laborAmount: r.laborAmount.toFixed(2),
      partsAmount: r.partsAmount.toFixed(2),
      quotedAmount: r.quotedAmount.toFixed(2),
      paidAmount: r.paidAmount.toFixed(2),
      partsCost: r.partsCost.toFixed(2),
      grossProfit: r.grossProfit.toFixed(2),
      payMethod: r.payMethod,
      warrantyDays: r.warrantyDays,
      warrantyUntil: toDateString(r.warrantyUntil),
      notes: r.notes,
      parts: r.parts.map((p) => ({
        id: p.id,
        productId: p.productId,
        productName: p.productName,
        quantity: p.quantity,
        unitPrice: p.unitPrice.toFixed(2),
        amount: p.amount.toFixed(2),
        partsIssued: p.partsIssued,
      })),
      commissionAmount: r.commissions
        .filter((c) => c.status !== 'CANCELLED')
        .reduce((acc, c) => acc + Number(c.commissionAmount), 0)
        .toFixed(2),
      createdAt: r.createdAt.toISOString(),
    })),
    summary: {
      byStatus: [...byStatus.entries()].map(([status, count]) => ({
        status,
        statusName: REPAIR_STATUS_NAMES[status] ?? status,
        count,
      })),
      paidTotal: toDbAmount(paidTotal),
      profitTotal: toDbAmount(profitTotal),
      commissionTotal: toDbAmount(commissionTotal),
    },
  })
}

/** POST /api/admin/repair-orders —— 接单登记（状态固定为已接单，不收款不出库）。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('repair.write')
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
    return NextResponse.json({ error: '无权在该门店接单' }, { status: 403 })
  }

  const receivedDate = parseDateOnly(data.receivedDate)
  if (!receivedDate) return NextResponse.json({ error: '日期格式错误' }, { status: 400 })

  const labor = dec(data.laborAmount ?? '0')
  if (labor.lt(0)) return NextResponse.json({ error: '手工费不能为负' }, { status: 400 })

  let orderId = ''
  let orderNo = ''

  try {
    await prisma.$transaction(async (tx) => {
      // 客户档案：选了必须属于该门店
      if (data.customerId) {
        const c = await tx.customer.findUnique({ where: { id: data.customerId } })
        if (!c || c.storeId !== data.storeId) throw new Error('客户不存在或不属于该门店')
      }

      // 维修师傅：必须属于该门店且在职
      if (data.technicianId) {
        const emp = await tx.employee.findUnique({ where: { id: data.technicianId } })
        if (!emp || emp.storeId !== data.storeId) throw new Error('维修师傅不存在或不属于该门店')
        if (emp.status !== 'ACTIVE') throw new Error('该员工已离职，不能作为维修师傅')
      }

      orderNo = await nextDocNo(tx, 'WX')

      // 预估用料：只登记报价，不出库（出库在完工时统一做）
      let partsAmount = dec(0)
      const partRows: {
        productId: string
        productName: string
        quantity: number
        unitPrice: string
        amount: string
        notes: string | null
      }[] = []

      for (const p of data.parts ?? []) {
        const prod = await tx.product.findUnique({ where: { id: p.productId } })
        if (!prod || prod.storeId !== data.storeId) {
          throw new Error('配件不存在或不属于该门店')
        }
        const unitPrice = dec(p.unitPrice)
        const amount = unitPrice.times(p.quantity)
        partsAmount = partsAmount.plus(amount)
        partRows.push({
          productId: prod.id,
          productName: prod.name,
          quantity: p.quantity,
          unitPrice: toDbAmount(unitPrice),
          amount: toDbAmount(amount),
          notes: p.notes || null,
        })
      }

      const quoted = calcQuoted(labor, partsAmount)

      const order = await tx.repairOrder.create({
        data: {
          orderNo,
          storeId: data.storeId,
          status: 'RECEIVED',
          receivedDate,
          customerId: data.customerId ?? null,
          customerName: data.customerName || null,
          customerPhone: data.customerPhone || null,
          deviceBrand: data.deviceBrand || null,
          deviceModel: data.deviceModel || null,
          deviceImei: data.deviceImei || null,
          deviceColor: data.deviceColor || null,
          faultDesc: data.faultDesc,
          diagnosis: data.diagnosis || null,
          technicianId: data.technicianId ?? null,
          laborAmount: toDbAmount(labor),
          partsAmount: toDbAmount(partsAmount),
          quotedAmount: toDbAmount(quoted),
          warrantyDays: data.warrantyDays ?? 0,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
        },
      })
      orderId = order.id

      for (const p of partRows) {
        await tx.repairPart.create({
          data: {
            repairOrderId: order.id,
            productId: p.productId,
            productName: p.productName,
            quantity: p.quantity,
            unitPrice: p.unitPrice,
            unitCost: '0.0000',
            amount: p.amount,
            costAmount: '0.00',
            partsIssued: false,
            notes: p.notes,
          },
        })
      }
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '接单失败，事务已回滚' },
      { status: 400 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'REPAIR_ORDER_CREATED',
    module: '维修',
    targetType: 'repair_order',
    targetId: orderId,
    detail: {
      orderNo,
      storeId: data.storeId,
      customerName: data.customerName || null,
      faultDesc: data.faultDesc,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: orderId, orderNo }, { status: 201 })
}
