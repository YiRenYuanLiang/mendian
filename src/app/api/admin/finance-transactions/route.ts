import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  DOCUMENT_TYPE_NAMES,
  FINANCE_CATEGORY_NAMES,
  parseDateOnly,
  toDateString,
} from '@/lib/finance'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const accountId = url.searchParams.get('accountId')
  const direction = url.searchParams.get('direction')
  const category = url.searchParams.get('category')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const keyword = url.searchParams.get('keyword')?.trim()
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 200) || 200, 500)

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (accountId) where.accountId = accountId
  if (direction === 'IN' || direction === 'OUT') where.direction = direction
  if (category) where.category = category
  if (from || to) {
    const fromDate = from ? parseDateOnly(from) : null
    const toDate = to ? parseDateOnly(to) : null
    if (from && !fromDate) return NextResponse.json({ error: '开始日期格式错误' }, { status: 400 })
    if (to && !toDate) return NextResponse.json({ error: '结束日期格式错误' }, { status: 400 })
    where.transactionDate = {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    }
  }
  if (keyword) {
    where.OR = [
      { documentNo: { contains: keyword, mode: 'insensitive' } },
      { counterparty: { contains: keyword, mode: 'insensitive' } },
      { notes: { contains: keyword, mode: 'insensitive' } },
    ]
  }

  const [rows, inSum, outSum] = await Promise.all([
    prisma.financeTransaction.findMany({
      where: where as never,
      include: {
        store: { select: { name: true } },
        account: { select: { name: true, type: true } },
        expenseCategory: { select: { name: true } },
      },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    }),
    prisma.financeTransaction.aggregate({
      where: { ...where, direction: 'IN' } as never,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.financeTransaction.aggregate({
      where: { ...where, direction: 'OUT' } as never,
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ])

  const totalIn = dec(inSum._sum.amount?.toString() ?? '0')
  const totalOut = dec(outSum._sum.amount?.toString() ?? '0')

  return NextResponse.json({
    transactions: rows.map((t) => ({
      id: t.id,
      storeId: t.storeId,
      storeName: t.store.name,
      accountId: t.accountId,
      accountName: t.account.name,
      accountType: t.account.type,
      direction: t.direction,
      category: t.category,
      categoryName: FINANCE_CATEGORY_NAMES[t.category] ?? t.category,
      amount: t.amount.toFixed(2),
      balanceAfter: t.balanceAfter.toFixed(2),
      documentType: t.documentType,
      documentTypeName: DOCUMENT_TYPE_NAMES[t.documentType] ?? t.documentType,
      documentId: t.documentId,
      documentNo: t.documentNo,
      transactionDate: toDateString(t.transactionDate),
      expenseCategoryName: t.expenseCategory?.name ?? null,
      counterparty: t.counterparty,
      notes: t.notes,
      operator: t.operator,
      createdAt: t.createdAt.toISOString(),
    })),
    summary: {
      totalIn: toDbAmount(totalIn),
      totalOut: toDbAmount(totalOut),
      net: toDbAmount(totalIn.minus(totalOut)),
      inCount: inSum._count._all,
      outCount: outSum._count._all,
      returned: rows.length,
      truncated: rows.length >= limit,
    },
  })
}
