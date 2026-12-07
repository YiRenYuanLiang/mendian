import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { nextDocNo } from '@/lib/inventory'
import { dec } from '@/lib/money'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  subtotalAmount: amountSchema,
  totalAmount: amountSchema,
  reason: z.string().trim().min(2, '请填写申请理由').max(200),
})

const decideSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectReason: z.string().trim().max(200).optional(),
})

/**
 * 折扣 / 溢价审批单。
 *
 * 员工折扣低于权限，或申报价高于商品档案售价（溢价开单）时，
 * 先在这里建审批单，由有权限的人批准，批准后开单时带上 approvalId。
 * 审批通过后实际折扣不能比申请时更狠，且一张审批单只能用一次。
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (status) where.status = status
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }

  const list = await prisma.discountApproval.findMany({
    where: where as never,
    include: { store: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  })

  return NextResponse.json({
    approvals: list.map((a) => ({
      id: a.id,
      approvalNo: a.approvalNo,
      storeId: a.storeId,
      storeName: a.store.name,
      subtotalAmount: a.subtotalAmount.toFixed(2),
      totalAmount: a.totalAmount.toFixed(2),
      discountRate: a.discountRate.toFixed(4),
      reason: a.reason,
      status: a.status,
      requestedBy: a.requestedBy,
      approvedBy: a.approvedBy,
      approvedAt: a.approvedAt?.toISOString() ?? null,
      rejectReason: a.rejectReason,
      orderId: a.orderId,
      createdAt: a.createdAt.toISOString(),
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
    return NextResponse.json({ error: '无权在该门店申请审批' }, { status: 403 })
  }

  const subtotal = dec(data.subtotalAmount)
  const total = dec(data.totalAmount)
  if (subtotal.lte(0) || total.lte(0)) {
    return NextResponse.json({ error: '金额不合理：原价与审批金额都必须大于 0' }, { status: 400 })
  }
  // 【业务调整】允许 total > subtotal：溢价开单（申报价高于档案售价）也要走审批，
  // 此时审批单记录的是「牌价 → 溢价成交价」，discountRate 会大于 1。
  // 开单校验要求实际 rate 不低于审批 rate，因此不会放宽折扣权限。


  const employee = await prisma.employee.findFirst({
    where: { userId: auth.ctx.userId, storeId: data.storeId },
    select: { id: true },
  })

  const approvalNo = await prisma.$transaction((tx) => nextDocNo(tx, 'SP'))
  const created = await prisma.discountApproval.create({
    data: {
      approvalNo,
      storeId: data.storeId,
      subtotalAmount: subtotal.toFixed(2),
      totalAmount: total.toFixed(2),
      discountRate: total.div(subtotal).toDecimalPlaces(4).toFixed(4),
      reason: data.reason,
      status: 'PENDING',
      requestedBy: auth.ctx.username,
      requestedByEmployeeId: employee?.id ?? null,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'DISCOUNT_APPROVAL_REQUESTED',
    module: '销售',
    targetType: 'discount_approval',
    targetId: created.id,
    detail: { approvalNo, discountRate: created.discountRate.toFixed(4) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: created.id, approvalNo }, { status: 201 })
}

/** 审批：只有不受折扣限制的人（老板/超管/店长权限内）能批。 */
export async function PATCH(request: NextRequest) {
  const auth = await requireApiAuth('sale.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const url = new URL(request.url)
  const id = url.searchParams.get('id') ?? (body as { id?: string })?.id
  if (!id) {
    return NextResponse.json({ error: '缺少审批单 id' }, { status: 400 })
  }

  const parsed = decideSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const { decision, rejectReason } = parsed.data

  const approval = await prisma.discountApproval.findUnique({ where: { id } })
  if (!approval) {
    return NextResponse.json({ error: '审批单不存在' }, { status: 404 })
  }
  if (!assertStoreAccess(auth.ctx.storeIds, approval.storeId)) {
    return NextResponse.json({ error: '无权审批该门店的申请' }, { status: 403 })
  }
  if (approval.status !== 'PENDING') {
    return NextResponse.json({ error: `审批单状态为 ${approval.status}，不能重复处理` }, { status: 400 })
  }
  // 申请人不能自己批自己的单
  if (approval.requestedBy === auth.ctx.username && !auth.ctx.isSuperAdmin) {
    return NextResponse.json({ error: '不能审批自己提交的申请' }, { status: 403 })
  }

  // 审批人权限必须高于申请时的折扣：只有不受限或店长及以上能批
  if (!auth.ctx.isSuperAdmin && !auth.ctx.roleCodes.includes('STORE_MANAGER')) {
    return NextResponse.json({ error: '折扣审批需要店长或更高权限' }, { status: 403 })
  }

  const updated = await prisma.discountApproval.update({
    where: { id },
    data: {
      status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      approvedBy: auth.ctx.username,
      approvedAt: new Date(),
      rejectReason: decision === 'REJECT' ? (rejectReason ?? null) : null,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: decision === 'APPROVE' ? 'DISCOUNT_APPROVED' : 'DISCOUNT_REJECTED',
    module: '销售',
    targetType: 'discount_approval',
    targetId: id,
    detail: { approvalNo: updated.approvalNo, discountRate: updated.discountRate.toFixed(4) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, status: updated.status })
}
