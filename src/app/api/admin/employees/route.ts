import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  employeeNo: z.string().trim().max(30).optional(),
  name: z.string().trim().min(1, '请输入员工姓名').max(50),
  storeId: z.string().uuid('请选择门店'),
  userId: z.string().uuid().optional(),
  position: z.string().trim().max(50).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '入职日期格式错误').optional(),
  notes: z.string().trim().max(500).optional(),
})

export async function GET() {
  const auth = await requireApiAuth('employee.read')
  if (!auth.ok) return auth.response

  const employees = await prisma.employee.findMany({
    where: storeScopeFilter(auth.ctx),
    include: {
      store: { select: { id: true, name: true } },
      user: { select: { id: true, username: true, status: true } },
    },
    orderBy: [{ storeId: 'asc' }, { createdAt: 'asc' }],
  })

  return NextResponse.json({
    employees: employees.map((e) => ({
      id: e.id,
      employeeNo: e.employeeNo,
      name: e.name,
      storeId: e.storeId,
      storeName: e.store.name,
      userId: e.userId,
      username: e.user?.username ?? null,
      accountStatus: e.user?.status ?? null,
      position: e.position,
      phone: e.phone,
      email: e.email,
      hireDate: e.hireDate?.toISOString().slice(0, 10) ?? null,
      status: e.status,
      notes: e.notes,
      createdAt: e.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('employee.write')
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
    return NextResponse.json({ error: '无权在该门店创建员工档案' }, { status: 403 })
  }
  const store = await prisma.store.findUnique({ where: { id: data.storeId } })
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  if (data.employeeNo) {
    const dup = await prisma.employee.findUnique({ where: { employeeNo: data.employeeNo } })
    if (dup) return NextResponse.json({ error: '工号已存在' }, { status: 409 })
  }
  if (data.userId) {
    const user = await prisma.user.findUnique({ where: { id: data.userId } })
    if (!user) return NextResponse.json({ error: '关联账号不存在' }, { status: 400 })
    const occupied = await prisma.employee.findUnique({ where: { userId: data.userId } })
    if (occupied) return NextResponse.json({ error: '该登录账号已关联其他员工' }, { status: 409 })
    // 账号门店范围须包含员工门店（超管账号无门店限制）
    if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
      return NextResponse.json({ error: '无权关联该门店账号' }, { status: 403 })
    }
  }

  const employee = await prisma.employee.create({
    data: {
      employeeNo: data.employeeNo || null,
      name: data.name,
      storeId: data.storeId,
      userId: data.userId || null,
      position: data.position || null,
      phone: data.phone || null,
      email: data.email || null,
      hireDate: data.hireDate ? new Date(data.hireDate) : null,
      notes: data.notes || null,
      createdBy: auth.ctx.username,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'EMPLOYEE_CREATED',
    module: '员工',
    targetType: 'employee',
    targetId: employee.id,
    detail: { name: employee.name, storeId: employee.storeId, employeeNo: employee.employeeNo },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: employee.id }, { status: 201 })
}
