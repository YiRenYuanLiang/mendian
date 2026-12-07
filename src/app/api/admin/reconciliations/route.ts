import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  applyAccountMovement,
  InsufficientBalanceError,
  parseDateOnly,
  toDateString,
} from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  accountId: z.string().uuid('请选择资金账户'),
  reconcileDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择对账日期'),
  actualBalance: amountSchema,
  /** 是否按差异生成调整流水，使系统余额与实盘一致。 */
  adjust: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const accountId = url.searchParams.get('accountId')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (accountId) where.accountId = accountId
  if (from || to) {
    const fromDate = from ? parseDateOnly(from) : null
    const toDate = to ? parseDateOnly(to) : null
    if (from && !fromDate) return NextResponse.json({ error: '开始日期格式错误' }, { status: 400 })
    if (to && !toDate) return NextResponse.json({ error: '结束日期格式错误' }, { status: 400 })
    where.reconcileDate = {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    }
  }

  const rows = await prisma.cashReconciliation.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      account: { select: { name: true, type: true } },
    },
    orderBy: [{ reconcileDate: 'desc' }, { createdAt: 'desc' }],
    take: 200,
  })

  return NextResponse.json({
    reconciliations: rows.map((r) => ({
      id: r.id,
      reconcileNo: r.reconcileNo,
      storeId: r.storeId,
      storeName: r.store.name,
      accountId: r.accountId,
      accountName: r.account.name,
      accountType: r.account.type,
      reconcileDate: toDateString(r.reconcileDate),
      systemBalance: r.systemBalance.toFixed(2),
      actualBalance: r.actualBalance.toFixed(2),
      diffAmount: r.diffAmount.toFixed(2),
      adjusted: r.adjusted,
      notes: r.notes,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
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
    return NextResponse.json({ error: '无权在该门店对账' }, { status: 403 })
  }

  const reconcileDate = parseDateOnly(data.reconcileDate)
  if (!reconcileDate) {
    return NextResponse.json({ error: '对账日期格式错误' }, { status: 400 })
  }

  const account = await prisma.financeAccount.findUnique({ where: { id: data.accountId } })
  if (!account || account.storeId !== data.storeId) {
    return NextResponse.json({ error: '资金账户不存在或不属于该门店' }, { status: 400 })
  }

  const actual = dec(data.actualBalance)

  let recordId = ''
  let reconcileNo = ''
  let systemBalance = dec(0)
  let diff = dec(0)
  let adjusted = false

  try {
    await prisma.$transaction(async (tx) => {
      // 锁定账户后取系统余额快照，保证对账与调整之间不被并发插入打乱
      const locked = await tx.$queryRaw<{ balance: string }[]>`
        SELECT balance::text AS balance FROM finance_accounts
        WHERE id = ${data.accountId}::uuid
        FOR UPDATE
      `
      systemBalance = dec(locked[0]?.balance ?? '0')
      diff = actual.minus(systemBalance)

      reconcileNo = await nextDocNo(tx, 'DZ')
      const record = await tx.cashReconciliation.create({
        data: {
          reconcileNo,
          storeId: data.storeId,
          accountId: data.accountId,
          reconcileDate,
          systemBalance: toDbAmount(systemBalance),
          actualBalance: toDbAmount(actual),
          diffAmount: toDbAmount(diff),
          adjusted: false,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
        },
      })
      recordId = record.id

      if (data.adjust && !diff.isZero()) {
        await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId: data.accountId,
          direction: diff.gt(0) ? 'IN' : 'OUT',
          amount: toDbAmount(diff.abs()),
          category: 'ADJUST',
          documentType: 'RECONCILIATION',
          documentId: record.id,
          documentNo: reconcileNo,
          transactionDate: reconcileDate,
          notes: `收银对账调整（${diff.gt(0) ? '盘盈' : '盘亏'}）`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        adjusted = true
        await tx.cashReconciliation.update({
          where: { id: record.id },
          data: { adjusted: true },
        })
      }
    })
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '对账失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CASH_RECONCILIATION_CREATED',
    module: '财务',
    targetType: 'cash_reconciliation',
    targetId: recordId,
    detail: {
      reconcileNo,
      storeId: data.storeId,
      accountId: data.accountId,
      systemBalance: toDbAmount(systemBalance),
      actualBalance: toDbAmount(actual),
      diffAmount: toDbAmount(diff),
      adjusted,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json(
    {
      ok: true,
      id: recordId,
      reconcileNo,
      systemBalance: toDbAmount(systemBalance),
      actualBalance: toDbAmount(actual),
      diffAmount: toDbAmount(diff),
      adjusted,
    },
    { status: 201 },
  )
}
