import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId')
  const productId = url.searchParams.get('productId')
  const type = url.searchParams.get('type')
  const documentNo = url.searchParams.get('documentNo')?.trim()
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize')) || 50))

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (storeId) {
    if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (productId) where.productId = productId
  if (type) where.type = type
  if (documentNo) where.documentNo = { contains: documentNo, mode: 'insensitive' }
  if (from || to) {
    const createdAt: Record<string, Date> = {}
    if (from) createdAt.gte = new Date(from)
    if (to) {
      const end = new Date(to)
      end.setHours(23, 59, 59, 999)
      createdAt.lte = end
    }
    where.createdAt = createdAt
  }

  const [rows, total] = await Promise.all([
    prisma.inventoryTransaction.findMany({
      where: where as never,
      include: {
        store: { select: { name: true } },
        product: { select: { sku: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.inventoryTransaction.count({ where: where as never }),
  ])

  return NextResponse.json({
    total,
    page,
    pageSize,
    items: rows.map((r) => ({
      id: r.id,
      storeId: r.storeId,
      storeName: r.store.name,
      productId: r.productId,
      sku: r.product.sku,
      productName: r.product.name,
      type: r.type,
      quantity: r.quantity,
      beforeQty: r.beforeQty,
      afterQty: r.afterQty,
      unitCost: r.unitCost.toFixed(4),
      beforeCost: r.beforeCost.toFixed(4),
      afterCost: r.afterCost.toFixed(4),
      amount: r.amount.toFixed(2),
      documentType: r.documentType,
      documentId: r.documentId,
      documentNo: r.documentNo,
      reason: r.reason,
      operator: r.operator,
      serialNumberId: r.serialNumberId,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}
