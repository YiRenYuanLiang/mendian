import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  ACCOUNT_TYPE_NAMES,
  FINANCE_CATEGORY_NAMES,
  parseDateOnly,
} from '@/lib/finance'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

/** 财务总览：账户余额、期间收支、分类构成、应收应付余额。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  if (storeId && !assertStoreAccess(auth.ctx.storeIds, storeId)) {
    return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
  }

  const scope = storeScopeFilter(auth.ctx)
  const fromDate = from ? parseDateOnly(from) : null
  const toDate = to ? parseDateOnly(to) : null
  if (from && !fromDate) return NextResponse.json({ error: '开始日期格式错误' }, { status: 400 })
  if (to && !toDate) return NextResponse.json({ error: '结束日期格式错误' }, { status: 400 })

  const ledgerWhere: Record<string, unknown> = {
    ...scope,
    ...(storeId ? { storeId } : {}),
  }
  if (fromDate || toDate) {
    ledgerWhere.transactionDate = {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    }
  }

  const claimWhere: Record<string, unknown> = {
    ...scope,
    ...(storeId ? { storeId } : {}),
    status: { in: ['OPEN', 'PARTIAL'] },
  }

  const [
    accounts,
    byCategory,
    byExpenseCategory,
    byStore,
    receivables,
    payables,
  ] = await Promise.all([
    prisma.financeAccount.findMany({
      where: { ...scope, ...(storeId ? { storeId } : {}), status: 'ACTIVE' } as never,
      include: { store: { select: { name: true } } },
      orderBy: [{ storeId: 'asc' }, { type: 'asc' }],
    }),
    prisma.financeTransaction.groupBy({
      by: ['category', 'direction'],
      where: ledgerWhere as never,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.financeTransaction.groupBy({
      by: ['expenseCategoryId'],
      where: { ...ledgerWhere, category: 'EXPENSE', expenseCategoryId: { not: null } } as never,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.financeTransaction.groupBy({
      by: ['storeId', 'direction'],
      where: ledgerWhere as never,
      _sum: { amount: true },
    }),
    prisma.receivable.aggregate({
      where: claimWhere as never,
      _sum: { amount: true, receivedAmount: true },
      _count: { _all: true },
    }),
    prisma.payable.aggregate({
      where: claimWhere as never,
      _sum: { amount: true, paidAmount: true },
      _count: { _all: true },
    }),
  ])

  // 费用分类名称
  const categoryIds = byExpenseCategory
    .map((g) => g.expenseCategoryId)
    .filter((v): v is string => !!v)
  const categoryNames = new Map<string, string>()
  if (categoryIds.length > 0) {
    const cats = await prisma.expenseCategory.findMany({
      where: { id: { in: categoryIds } },
      select: { id: true, name: true },
    })
    for (const c of cats) categoryNames.set(c.id, c.name)
  }

  // 门店名称
  const storeIds = [...new Set(byStore.map((g) => g.storeId))]
  const storeNames = new Map<string, string>()
  if (storeIds.length > 0) {
    const stores = await prisma.store.findMany({
      where: { id: { in: storeIds } },
      select: { id: true, name: true },
    })
    for (const s of stores) storeNames.set(s.id, s.name)
  }

  let totalIn = dec(0)
  let totalOut = dec(0)
  for (const g of byCategory) {
    const amount = dec(g._sum.amount?.toString() ?? '0')
    if (g.direction === 'IN') totalIn = totalIn.plus(amount)
    else totalOut = totalOut.plus(amount)
  }

  let totalBalance = dec(0)
  for (const a of accounts) totalBalance = totalBalance.plus(dec(a.balance.toString()))

  const storeSummary = new Map<string, { storeName: string; in: ReturnType<typeof dec>; out: ReturnType<typeof dec> }>()
  for (const g of byStore) {
    const cur = storeSummary.get(g.storeId) ?? {
      storeName: storeNames.get(g.storeId) ?? g.storeId,
      in: dec(0),
      out: dec(0),
    }
    const amount = dec(g._sum.amount?.toString() ?? '0')
    if (g.direction === 'IN') cur.in = cur.in.plus(amount)
    else cur.out = cur.out.plus(amount)
    storeSummary.set(g.storeId, cur)
  }

  const recvAmount = dec(receivables._sum.amount?.toString() ?? '0')
  const recvSettled = dec(receivables._sum.receivedAmount?.toString() ?? '0')
  const payAmount = dec(payables._sum.amount?.toString() ?? '0')
  const paySettled = dec(payables._sum.paidAmount?.toString() ?? '0')

  return NextResponse.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      storeId: a.storeId,
      storeName: a.store.name,
      name: a.name,
      type: a.type,
      typeName: ACCOUNT_TYPE_NAMES[a.type] ?? a.type,
      balance: a.balance.toFixed(2),
    })),
    totalBalance: toDbAmount(totalBalance),
    period: {
      totalIn: toDbAmount(totalIn),
      totalOut: toDbAmount(totalOut),
      net: toDbAmount(totalIn.minus(totalOut)),
    },
    byCategory: byCategory
      .map((g) => ({
        category: g.category,
        categoryName: FINANCE_CATEGORY_NAMES[g.category] ?? g.category,
        direction: g.direction,
        amount: toDbAmount(g._sum.amount?.toString() ?? '0'),
        count: g._count._all,
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
    byExpenseCategory: byExpenseCategory
      .map((g) => ({
        categoryId: g.expenseCategoryId,
        name: (g.expenseCategoryId && categoryNames.get(g.expenseCategoryId)) ?? '未分类',
        amount: toDbAmount(g._sum.amount?.toString() ?? '0'),
        count: g._count._all,
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
    byStore: [...storeSummary.entries()].map(([id, s]) => ({
      storeId: id,
      storeName: s.storeName,
      totalIn: toDbAmount(s.in),
      totalOut: toDbAmount(s.out),
      net: toDbAmount(s.in.minus(s.out)),
    })),
    receivables: {
      openCount: receivables._count._all,
      totalAmount: toDbAmount(recvAmount),
      outstanding: toDbAmount(recvAmount.minus(recvSettled)),
    },
    payables: {
      openCount: payables._count._all,
      totalAmount: toDbAmount(payAmount),
      outstanding: toDbAmount(payAmount.minus(paySettled)),
    },
  })
}
