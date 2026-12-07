import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  businessType: z.enum(['NEW_PHONE', 'USED_PHONE', 'ACCESSORY', 'REPAIR', 'OTHER']),
  storeId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  method: z.enum(['FIXED', 'RATE_SALES', 'RATE_PROFIT']),
  value: z.string().trim().min(1, '请填写提成数值'),
  effectiveFrom: z.string().min(1, '请选择生效日期'),
  notes: z.string().trim().max(300).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('commission.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const businessType = url.searchParams.get('businessType')
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = {}
  if (businessType) where.businessType = businessType
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  } else if (auth.ctx.storeIds !== null) {
    // 非超管：可见全局规则 + 授权门店规则
    where.OR = [{ storeId: null }, { storeId: { in: auth.ctx.storeIds } }]
  }

  const rules = await prisma.commissionRule.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      employee: { select: { name: true } },
    },
    orderBy: [{ businessType: 'asc' }, { version: 'desc' }],
    take: 300,
  })

  return NextResponse.json({
    rules: rules.map((r) => ({
      id: r.id,
      businessType: r.businessType,
      storeId: r.storeId,
      storeName: r.store?.name ?? '全门店',
      employeeId: r.employeeId,
      employeeName: r.employee?.name ?? '全员工',
      method: r.method,
      value: r.value.toFixed(4),
      version: r.version,
      isActive: r.isActive,
      effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
      effectiveTo: r.effectiveTo?.toISOString().slice(0, 10) ?? null,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('commission.write')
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

  const value = Number(data.value)
  if (!Number.isFinite(value) || value < 0) {
    return NextResponse.json({ error: '提成数值必须为非负数' }, { status: 400 })
  }
  if (data.method !== 'FIXED' && value > 1) {
    return NextResponse.json({ error: '比例类提成数值不能大于 1（如 0.03 表示 3%）' }, { status: 400 })
  }
  if (data.storeId && !assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权配置该门店提成规则' }, { status: 403 })
  }
  if (data.employeeId) {
    const emp = await prisma.employee.findUnique({ where: { id: data.employeeId } })
    if (!emp) return NextResponse.json({ error: '员工不存在' }, { status: 400 })
    if (data.storeId && emp.storeId !== data.storeId) {
      return NextResponse.json({ error: '员工不属于所选门店' }, { status: 400 })
    }
  }

  const effectiveFrom = new Date(data.effectiveFrom)
  if (Number.isNaN(effectiveFrom.getTime())) {
    return NextResponse.json({ error: '生效日期格式错误' }, { status: 400 })
  }

  // 同一「业务类型 + 门店 + 员工」组合自动递增版本号，保留历史版本
  const prev = await prisma.commissionRule.findFirst({
    where: {
      businessType: data.businessType,
      storeId: data.storeId ?? null,
      employeeId: data.employeeId ?? null,
    },
    orderBy: { version: 'desc' },
    select: { version: true },
  })
  const version = (prev?.version ?? 0) + 1

  const rule = await prisma.commissionRule.create({
    data: {
      businessType: data.businessType,
      storeId: data.storeId ?? null,
      employeeId: data.employeeId ?? null,
      method: data.method,
      value: value.toFixed(4),
      version,
      isActive: true,
      effectiveFrom,
      notes: data.notes || null,
      createdBy: auth.ctx.username,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'COMMISSION_RULE_CREATED',
    module: '销售',
    targetType: 'commission_rule',
    targetId: rule.id,
    detail: {
      businessType: data.businessType,
      method: data.method,
      value: value.toFixed(4),
      version,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: rule.id, version }, { status: 201 })
}
