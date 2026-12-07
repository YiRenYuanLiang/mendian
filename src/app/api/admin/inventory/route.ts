import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const keyword = url.searchParams.get('keyword')?.trim()
  const storeId = url.searchParams.get('storeId')
  const lowStockOnly = url.searchParams.get('lowStock') === '1'

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (storeId) {
    if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) {
    where.product = {
      OR: [
        { name: { contains: keyword, mode: 'insensitive' } },
        { sku: { contains: keyword, mode: 'insensitive' } },
        { brand: { contains: keyword, mode: 'insensitive' } },
        { model: { contains: keyword, mode: 'insensitive' } },
      ],
    }
  }

  const rows = await prisma.inventory.findMany({
    where: where as never,
    include: {
      store: { select: { id: true, name: true } },
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          brand: true,
          model: true,
          salePrice: true,
          category: { select: { name: true, code: true } },
        },
      },
    },
    orderBy: [{ quantity: 'asc' }, { totalCost: 'desc' }],
    take: 500,
  })

  let items = rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    storeName: r.store.name,
    productId: r.productId,
    sku: r.product.sku,
    productName: r.product.name,
    brand: r.product.brand,
    model: r.product.model,
    categoryName: r.product.category.name,
    categoryCode: r.product.category.code,
    salePrice: r.product.salePrice?.toFixed(2) ?? null,
    quantity: r.quantity,
    lockedQuantity: r.lockedQuantity,
    available: r.quantity - r.lockedQuantity,
    avgCost: r.avgCost.toFixed(4),
    totalCost: r.totalCost.toFixed(2),
  }))

  if (lowStockOnly) items = items.filter((i) => i.quantity <= 5)

  const summary = {
    skuCount: items.length,
    totalQuantity: items.reduce((s, i) => s + i.quantity, 0),
    totalValue: toFixed2(items.reduce((s, i) => s + Number(i.totalCost), 0)),
    lowStockCount: items.filter((i) => i.quantity <= 5).length,
  }

  return NextResponse.json({ items, summary })
}

function toFixed2(n: number): string {
  return n.toFixed(2)
}
