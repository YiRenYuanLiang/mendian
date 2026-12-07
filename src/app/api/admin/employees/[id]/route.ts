import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'
import { revokeAllUserSessions } from '@/lib/session'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

const patchSchema = z.object({
  employeeNo: z.string().trim().max(30).nullable().optional(),
  name: z.string().trim().min(1).max(50).optional(),
  position: z.string().trim().max(50).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  status: z.enum(['ACTIVE', 'LEFT']).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('employee.write')
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()
  const existing = await prisma.employee.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: '员工档案不存在' }, { status: 404 })
  // 门店范围校验：不能修改其他门店的员工档案（离职还会连带停用其登录账号）
  if (!assertStoreAccess(auth.ctx.storeIds, existing.storeId)) {
    return NextResponse.json({ error: '无权修改该门店的员工档案' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (data.employeeNo && data.employeeNo !== existing.employeeNo) {
    const dup = await prisma.employee.findUnique({ where: { employeeNo: data.employeeNo } })
    if (dup) return NextResponse.json({ error: '工号已存在' }, { status: 409 })
  }

  await prisma.employee.update({
    where: { id },
    data: {
      ...data,
      hireDate: data.hireDate === undefined ? undefined : data.hireDate ? new Date(data.hireDate) : null,
    },
  })

  // 员工离职时，同步停用关联登录账号并撤销会话
  if (data.status === 'LEFT' && existing.userId) {
    await prisma.user.update({ where: { id: existing.userId }, data: { status: 'DISABLED' } })
    await revokeAllUserSessions(existing.userId)
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: data.status === 'LEFT' ? 'EMPLOYEE_LEFT' : 'EMPLOYEE_UPDATED',
    module: '员工',
    targetType: 'employee',
    targetId: id,
    detail: data as Record<string, unknown>,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
