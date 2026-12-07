import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { applyAccountMovement, parseDateOnly } from '@/lib/finance'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const receiveSchema = z.object({
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内'),
  accountId: z.string().uuid('请选择到账账户'),
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  notes: z.string().trim().max(200).optional(),
})

/** POST /api/admin/carrier-rebates/[id]/receive —— 返利到账核销（支持部分到账）。 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('carrier.rebate')
  if (!auth.ok) return auth.response

  const { id } = await context.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = receiveSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  const rebate = await prisma.carrierRebate.findUnique({
    where: { id },
    include: { business: { select: { bizNo: true } } },
  })
  if (!rebate) return NextResponse.json({ error: '返利记录不存在' }, { status: 404 })

  // 门店范围校验：不能核销其他门店的返利
  if (!assertStoreAccess(auth.ctx.storeIds, rebate.storeId)) {
    return NextResponse.json({ error: '无权核销该门店的返利' }, { status: 403 })
  }
  if (rebate.status === 'CANCELLED') {
    return NextResponse.json({ error: '该返利已作废' }, { status: 400 })
  }
  if (rebate.status === 'RECEIVED') {
    return NextResponse.json({ error: '该返利已全额到账' }, { status: 409 })
  }

  const receivedDate = parseDateOnly(data.receivedDate)
  if (!receivedDate) return NextResponse.json({ error: '日期格式错误' }, { status: 400 })

  const amount = dec(data.amount)
  if (amount.lte(0)) return NextResponse.json({ error: '到账金额必须大于 0' }, { status: 400 })

  const expected = dec(rebate.expectedAmount.toString())
  const already = dec(rebate.receivedAmount.toString())
  const remaining = expected.minus(already)
  if (amount.gt(remaining)) {
    return NextResponse.json(
      { error: `到账金额 ${toDbAmount(amount)} 超过未收余额 ${toDbAmount(remaining)}` },
      { status: 400 },
    )
  }

  const account = await prisma.financeAccount.findUnique({ where: { id: data.accountId } })
  if (!account || account.storeId !== rebate.storeId) {
    return NextResponse.json({ error: '资金账户不存在或不属于该门店' }, { status: 400 })
  }
  if (account.status !== 'ACTIVE') {
    return NextResponse.json({ error: `账户「${account.name}」已停用` }, { status: 400 })
  }

  const total = already.plus(amount)
  const newStatus = total.gte(expected) ? 'RECEIVED' : 'PARTIAL'

  try {
    await prisma.$transaction(async (tx) => {
      await applyAccountMovement(tx, {
        storeId: rebate.storeId,
        accountId: account.id,
        direction: 'IN',
        amount: toDbAmount(amount),
        category: 'CARRIER_REBATE',
        documentType: 'CARRIER_REBATE',
        documentId: rebate.id,
        documentNo: rebate.business.bizNo,
        transactionDate: receivedDate,
        carrierRebateId: rebate.id,
        notes: data.notes || '运营商返利到账',
        operator: auth.ctx.username,
        operatorId: auth.ctx.userId,
      })

      await tx.carrierRebate.update({
        where: { id: rebate.id },
        data: {
          receivedAmount: toDbAmount(total),
          receivedDate,
          status: newStatus,
          notes: data.notes || rebate.notes,
        },
      })
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '核销失败，事务已回滚' },
      { status: 400 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CARRIER_REBATE_RECEIVED',
    module: '运营商',
    targetType: 'carrier_rebate',
    targetId: rebate.id,
    detail: {
      bizNo: rebate.business.bizNo,
      amount: toDbAmount(amount),
      status: newStatus,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, status: newStatus })
}
