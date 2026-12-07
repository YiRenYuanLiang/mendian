import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const t = await prisma.inventoryTransfer.findUnique({
    where: { id },
    include: {
      fromStore: { select: { id: true, name: true } },
      toStore: { select: { id: true, name: true } },
      items: {
        include: { product: { select: { sku: true, name: true, brand: true, model: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!t) return NextResponse.json({ error: '调拨单不存在' }, { status: 404 })
  if (
    auth.ctx.storeIds !== null &&
    !auth.ctx.storeIds.includes(t.fromStoreId) &&
    !auth.ctx.storeIds.includes(t.toStoreId)
  ) {
    return NextResponse.json({ error: '无权查看该调拨单' }, { status: 403 })
  }

  return NextResponse.json({
    transfer: {
      id: t.id,
      transferNo: t.transferNo,
      fromStoreId: t.fromStoreId,
      fromStoreName: t.fromStore.name,
      toStoreId: t.toStoreId,
      toStoreName: t.toStore.name,
      status: t.status,
      transferDate: t.transferDate.toISOString().slice(0, 10),
      notes: t.notes,
      createdBy: t.createdBy,
      createdAt: t.createdAt.toISOString(),
      items: t.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        productName: i.product.name,
        brand: i.product.brand,
        model: i.product.model,
        quantity: i.quantity,
        unitCost: i.unitCost.toFixed(4),
      })),
    },
  })
}
