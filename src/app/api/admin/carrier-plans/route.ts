import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { PLAN_TYPES } from '@/lib/carrier'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const PLAN_TYPE_CODES = PLAN_TYPES.map((t) => t.code) as [string, ...string[]]

const createSchema = z.object({
  carrierId: z.string().uuid('请选择运营商'),
  type: z.enum(PLAN_TYPE_CODES),
  name: z.string().trim().min(1, '请填写套餐名称').max(80),
  monthlyFee: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '月费格式应为两位小数以内')
    .default('0'),
  contractMonths: z.coerce.number().int().min(0).max(120).optional().nullable(),
  notes: z.string().trim().max(200).optional(),
})

/** GET /api/admin/carrier-plans —— 套餐字典。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('carrier.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const carrierId = url.searchParams.get('carrierId')
  const type = url.searchParams.get('type')
  const all = url.searchParams.get('all') === '1'

  const where: Record<string, unknown> = {}
  if (carrierId) where.carrierId = carrierId
  if (type) where.type = type
  if (!all) where.isActive = true

  const plans = await prisma.carrierPlan.findMany({
    where: where as never,
    include: { carrier: { select: { name: true } } },
    orderBy: [{ carrier: { sortOrder: 'asc' } }, { name: 'asc' }],
  })

  return NextResponse.json({
    plans: plans.map((p) => ({
      id: p.id,
      carrierId: p.carrierId,
      carrierName: p.carrier.name,
      type: p.type,
      name: p.name,
      monthlyFee: p.monthlyFee.toFixed(2),
      contractMonths: p.contractMonths,
      isActive: p.isActive,
      notes: p.notes,
    })),
  })
}

/** POST /api/admin/carrier-plans —— 新增套餐。 */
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

  const carrier = await prisma.carrier.findUnique({ where: { id: data.carrierId } })
  if (!carrier) return NextResponse.json({ error: '运营商不存在' }, { status: 400 })

  const dup = await prisma.carrierPlan.findFirst({
    where: { carrierId: data.carrierId, type: data.type, name: data.name },
  })
  if (dup) {
    return NextResponse.json({ error: '该运营商下已存在同名套餐' }, { status: 409 })
  }

  const plan = await prisma.carrierPlan.create({
    data: {
      carrierId: data.carrierId,
      type: data.type,
      name: data.name,
      monthlyFee: data.monthlyFee,
      contractMonths: data.contractMonths ?? null,
      notes: data.notes || null,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CARRIER_PLAN_CREATED',
    module: '运营商',
    targetType: 'carrier_plan',
    targetId: plan.id,
    detail: { carrier: carrier.name, type: data.type, name: data.name },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: plan.id }, { status: 201 })
}
