import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const settleSchema = z.object({
  employeeId: z.string().uuid('请选择员工'),
  from: z.string().min(1, '请选择起始日期'),
  to: z.string().min(1, '请选择截止日期'),
  notes: z.string().trim().max(200).optional(),
})

/** 提成发放：把指定员工在期间内的待发放记录标记为已发放（按月汇总发放）。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('commission.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = settleSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const from = new Date(data.from)
  const to = new Date(`${data.to}T23:59:59.999Z`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return NextResponse.json({ error: '日期格式错误' }, { status: 400 })
  }

  const where = {
    employeeId: data.employeeId,
    status: 'PENDING',
    createdAt: { gte: from, lte: to },
    ...(auth.ctx.storeIds !== null ? { storeId: { in: auth.ctx.storeIds } } : {}),
  }

  const targets = await prisma.commissionRecord.findMany({
    where,
    select: { id: true, commissionAmount: true },
  })
  if (targets.length === 0) {
    return NextResponse.json({ error: '该期间内没有待发放的提成记录' }, { status: 400 })
  }

  const total = targets.reduce((acc, t) => acc.plus(dec(t.commissionAmount.toString())), dec(0))

  const result = await prisma.commissionRecord.updateMany({
    where: { id: { in: targets.map((t) => t.id) } },
    data: {
      status: 'SETTLED',
      settledAt: new Date(),
      notes: data.notes || '按期汇总发放',
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'COMMISSION_SETTLED',
    module: '销售',
    targetType: 'commission_record',
    targetId: data.employeeId,
    detail: {
      employeeId: data.employeeId,
      from: data.from,
      to: data.to,
      count: result.count,
      amount: toDbAmount(total),
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({
    ok: true,
    count: result.count,
    amount: toDbAmount(total),
  })
}
