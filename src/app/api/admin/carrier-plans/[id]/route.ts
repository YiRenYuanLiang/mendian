import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  monthlyFee: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '月费格式应为两位小数以内')
    .optional(),
  contractMonths: z.coerce.number().int().min(0).max(120).optional().nullable(),
  isActive: z.boolean().optional(),
  notes: z.string().trim().max(200).optional().nullable(),
})

/** PATCH /api/admin/carrier-plans/[id] —— 改套餐或停用。 */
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

  const existing = await prisma.carrierPlan.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: '套餐不存在' }, { status: 404 })

  const update: Record<string, unknown> = {}
  if (data.name !== undefined) update.name = data.name
  if (data.monthlyFee !== undefined) update.monthlyFee = data.monthlyFee
  if (data.contractMonths !== undefined) update.contractMonths = data.contractMonths
  if (data.isActive !== undefined) update.isActive = data.isActive
  if (data.notes !== undefined) update.notes = data.notes || null

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: '没有需要修改的内容' }, { status: 400 })
  }

  await prisma.carrierPlan.update({ where: { id }, data: update as never })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CARRIER_PLAN_UPDATED',
    module: '运营商',
    targetType: 'carrier_plan',
    targetId: id,
    detail: { name: existing.name, fields: Object.keys(update) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
