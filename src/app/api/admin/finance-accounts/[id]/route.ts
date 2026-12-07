import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec } from '@/lib/money'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  name: z.string().trim().min(1, '请填写账户名称').max(50).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  notes: z.string().trim().max(300).nullable().optional(),
})

/** 账户余额只能通过流水变动，这里只允许改名称、状态、备注。 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: '账户不存在' }, { status: 404 })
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

  const account = await prisma.financeAccount.findUnique({ where: { id } })
  if (!account) return NextResponse.json({ error: '账户不存在' }, { status: 404 })
  if (!assertStoreAccess(auth.ctx.storeIds, account.storeId)) {
    return NextResponse.json({ error: '无权操作该门店账户' }, { status: 403 })
  }

  // 停用前必须先结清余额，否则会出现无法解释的挂账
  if (data.status === 'INACTIVE' && !dec(account.balance.toString()).isZero()) {
    return NextResponse.json(
      { error: `账户「${account.name}」仍有余额 ${account.balance.toFixed(2)}，请先转账结清再停用` },
      { status: 409 },
    )
  }

  if (data.name && data.name !== account.name) {
    const dup = await prisma.financeAccount.findFirst({
      where: { storeId: account.storeId, name: data.name, id: { not: id } },
    })
    if (dup) return NextResponse.json({ error: '该门店已存在同名账户' }, { status: 409 })
  }

  const updated = await prisma.financeAccount.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'FINANCE_ACCOUNT_UPDATED',
    module: '财务',
    targetType: 'finance_account',
    targetId: id,
    detail: { name: updated.name, status: updated.status, notes: updated.notes },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({
    ok: true,
    account: {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      balance: updated.balance.toFixed(2),
      status: updated.status,
      notes: updated.notes,
    },
  })
}
