import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  ACCOUNT_TYPE_NAMES,
  ACCOUNT_TYPES,
  applyAccountMovement,
  InsufficientBalanceError,
  toDateOnly,
} from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  name: z.string().trim().min(1, '请填写账户名称').max(50),
  type: z.enum(['CASH', 'WECHAT', 'ALIPAY', 'BANK', 'OTHER']),
  initialBalance: amountSchema.optional(),
  notes: z.string().trim().max(300).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const includeInactive = url.searchParams.get('all') === '1'
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (!includeInactive) where.status = 'ACTIVE'
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }

  const accounts = await prisma.financeAccount.findMany({
    where: where as never,
    include: { store: { select: { name: true } } },
    orderBy: [{ storeId: 'asc' }, { type: 'asc' }, { createdAt: 'asc' }],
  })

  return NextResponse.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      storeId: a.storeId,
      storeName: a.store.name,
      name: a.name,
      type: a.type,
      typeName: ACCOUNT_TYPE_NAMES[a.type] ?? a.type,
      balance: a.balance.toFixed(2),
      status: a.status,
      notes: a.notes,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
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
    return NextResponse.json({ error: '无权在该门店建账户' }, { status: 403 })
  }
  if (!ACCOUNT_TYPES.some((t) => t.code === data.type)) {
    return NextResponse.json({ error: '账户类型不正确' }, { status: 400 })
  }

  const store = await prisma.store.findUnique({ where: { id: data.storeId } })
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  const dup = await prisma.financeAccount.findFirst({
    where: { storeId: data.storeId, name: data.name },
  })
  if (dup) {
    return NextResponse.json({ error: '该门店已存在同名账户' }, { status: 409 })
  }

  const opening = data.initialBalance ? dec(data.initialBalance) : dec(0)

  let accountId = ''
  let openingNo = ''
  try {
    await prisma.$transaction(async (tx) => {
      const account = await tx.financeAccount.create({
        data: {
          storeId: data.storeId,
          name: data.name,
          type: data.type,
          balance: '0.00',
          status: 'ACTIVE',
          notes: data.notes || null,
        },
      })
      accountId = account.id

      // 期初余额必须走流水，保证账户余额可追溯
      if (opening.gt(0)) {
        openingNo = await nextDocNo(tx, 'SZ')
        await applyAccountMovement(tx, {
          storeId: data.storeId,
          accountId: account.id,
          direction: 'IN',
          amount: toDbAmount(opening),
          category: 'OPENING',
          documentType: 'ACCOUNT_OPENING',
          documentId: account.id,
          documentNo: openingNo,
          transactionDate: toDateOnly(new Date()),
          notes: `账户「${data.name}」期初余额`,
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
      }
    })
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '建账户失败，事务已回滚' },
      { status: 500 },
    )
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'FINANCE_ACCOUNT_CREATED',
    module: '财务',
    targetType: 'finance_account',
    targetId: accountId,
    detail: {
      storeId: data.storeId,
      name: data.name,
      type: data.type,
      initialBalance: toDbAmount(opening),
      openingNo,
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: accountId, openingNo }, { status: 201 })
}
