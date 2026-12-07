import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  isActive: z.boolean().optional(),
  effectiveTo: z.string().optional(),
  notes: z.string().trim().max(300).optional(),
})

/**
 * 提成规则只允许停用/设定失效日期/改备注。
 * 计提方式与数值不可修改——需要调整时新建版本，保证历史提成可追溯。
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('commission.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params
  if (!isUuid(id)) return invalidIdResponse()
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

  const rule = await prisma.commissionRule.findUnique({ where: { id } })
  if (!rule) return NextResponse.json({ error: '提成规则不存在' }, { status: 404 })
  if (rule.storeId && auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(rule.storeId)) {
    return NextResponse.json({ error: '无权管理该门店提成规则' }, { status: 403 })
  }

  let effectiveTo: Date | null | undefined
  if (data.effectiveTo !== undefined) {
    if (data.effectiveTo === '') {
      effectiveTo = null
    } else {
      effectiveTo = new Date(data.effectiveTo)
      if (Number.isNaN(effectiveTo.getTime())) {
        return NextResponse.json({ error: '失效日期格式错误' }, { status: 400 })
      }
    }
  }

  const updated = await prisma.commissionRule.update({
    where: { id },
    data: {
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(effectiveTo !== undefined ? { effectiveTo } : {}),
      ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'COMMISSION_RULE_UPDATED',
    module: '销售',
    targetType: 'commission_rule',
    targetId: id,
    detail: { isActive: updated.isActive, version: updated.version },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: updated.id, isActive: updated.isActive })
}
