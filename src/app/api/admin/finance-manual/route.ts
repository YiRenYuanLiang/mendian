import { randomUUID } from 'node:crypto'

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  applyAccountMovement,
  InsufficientBalanceError,
  parseDateOnly,
} from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const manualSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  /** 收入/支出：入账或出账账户。 */
  accountId: z.string().uuid().optional(),
  /** 转账：转出账户。 */
  fromAccountId: z.string().uuid().optional(),
  /** 转账：转入账户。 */
  toAccountId: z.string().uuid().optional(),
  amount: amountSchema,
  expenseCategoryId: z.string().uuid().optional(),
  counterparty: z.string().trim().max(100).optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择业务日期'),
  notes: z.string().trim().max(500).optional(),
})

/** 日常收支登记与账户间转账。全部写只增流水，账户余额随之变动。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = manualSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店记账' }, { status: 403 })
  }

  const transactionDate = parseDateOnly(data.transactionDate)
  if (!transactionDate) {
    return NextResponse.json({ error: '业务日期格式错误' }, { status: 400 })
  }

  const amount = dec(data.amount)
  if (amount.lte(0)) {
    return NextResponse.json({ error: '金额必须大于 0' }, { status: 400 })
  }

  if (data.type === 'TRANSFER') {
    if (!data.fromAccountId || !data.toAccountId) {
      return NextResponse.json({ error: '请选择转出与转入账户' }, { status: 400 })
    }
    if (data.fromAccountId === data.toAccountId) {
      return NextResponse.json({ error: '转出与转入账户不能相同' }, { status: 400 })
    }
  } else if (!data.accountId) {
    return NextResponse.json({ error: '请选择资金账户' }, { status: 400 })
  }

  // 账户必须属于该门店
  const accountIds =
    data.type === 'TRANSFER'
      ? [data.fromAccountId!, data.toAccountId!]
      : [data.accountId!]
  const accounts = await prisma.financeAccount.findMany({
    where: { id: { in: accountIds }, storeId: data.storeId },
    select: { id: true, name: true, status: true },
  })
  if (accounts.length !== accountIds.length) {
    return NextResponse.json({ error: '资金账户不存在或不属于该门店' }, { status: 400 })
  }
  const inactive = accounts.find((a) => a.status !== 'ACTIVE')
  if (inactive) {
    return NextResponse.json({ error: `账户「${inactive.name}」已停用，不能记账` }, { status: 409 })
  }

  // 费用分类方向校验
  let categoryName: string | null = null
  if (data.expenseCategoryId) {
    const cat = await prisma.expenseCategory.findUnique({ where: { id: data.expenseCategoryId } })
    if (!cat || !cat.isActive) {
      return NextResponse.json({ error: '费用分类不存在或已停用' }, { status: 400 })
    }
    const expected = data.type === 'INCOME' ? 'IN' : 'OUT'
    if (data.type !== 'TRANSFER' && cat.direction !== expected) {
      return NextResponse.json(
        { error: `分类「${cat.name}」是${cat.direction === 'IN' ? '收入' : '支出'}类，不能用于本次登记` },
        { status: 400 },
      )
    }
    categoryName = cat.name
  }
  if (data.type === 'EXPENSE' && !data.expenseCategoryId) {
    return NextResponse.json({ error: '支出必须选择费用分类' }, { status: 400 })
  }

  const documentId = randomUUID()
  let documentNo = ''
  const created: { id: string; direction: string; accountId: string; balanceAfter: string }[] = []

  try {
    await prisma.$transaction(async (tx) => {
      documentNo = await nextDocNo(tx, 'SZ')

      if (data.type === 'TRANSFER') {
        const out = await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId: data.fromAccountId!,
          direction: 'OUT',
          amount: data.amount,
          category: 'TRANSFER_OUT',
          documentType: 'MANUAL',
          documentId,
          documentNo,
          transactionDate,
          counterparty: accounts.find((a) => a.id === data.toAccountId)?.name ?? null,
          notes: data.notes || '账户间转账（转出）',
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        created.push({
          id: out.transactionId,
          direction: 'OUT',
          accountId: out.accountId,
          balanceAfter: out.balanceAfter,
        })

        const inn = await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId: data.toAccountId!,
          direction: 'IN',
          amount: data.amount,
          category: 'TRANSFER_IN',
          documentType: 'MANUAL',
          documentId,
          documentNo,
          transactionDate,
          counterparty: accounts.find((a) => a.id === data.fromAccountId)?.name ?? null,
          notes: data.notes || '账户间转账（转入）',
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
        created.push({
          id: inn.transactionId,
          direction: 'IN',
          accountId: inn.accountId,
          balanceAfter: inn.balanceAfter,
        })
        return
      }

      const movement = await applyAccountMovement(tx, {
        storeId: data.storeId,
        accountId: data.accountId!,
        direction: data.type === 'INCOME' ? 'IN' : 'OUT',
        amount: data.amount,
        category: data.type === 'INCOME' ? 'OTHER_INCOME' : 'EXPENSE',
        documentType: 'MANUAL',
        documentId,
        documentNo,
        transactionDate,
        expenseCategoryId: data.expenseCategoryId ?? null,
        counterparty: data.counterparty || null,
        notes: data.notes || categoryName,
        operator: auth.ctx.username,
        operatorId: auth.ctx.userId,
      })
      created.push({
        id: movement.transactionId,
        direction: data.type === 'INCOME' ? 'IN' : 'OUT',
        accountId: movement.accountId,
        balanceAfter: movement.balanceAfter,
      })
    })
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '登记失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'FINANCE_MANUAL_CREATED',
    module: '财务',
    targetType: 'finance_transaction',
    targetId: documentId,
    detail: {
      documentNo,
      type: data.type,
      storeId: data.storeId,
      amount: toDbAmount(amount),
      expenseCategoryName: categoryName,
      counterparty: data.counterparty ?? null,
      transactionDate: data.transactionDate,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, documentNo, transactions: created }, { status: 201 })
}
