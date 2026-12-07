import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

const updateSchema = z.object({
  status: z.enum(['CANCELLED']),
})

type Params = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('purchase.read')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  const order = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      store: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true, contactPerson: true, phone: true } },
      items: {
        include: { product: { select: { sku: true, name: true, brand: true, model: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!order) return NextResponse.json({ error: '采购单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权查看该门店单据' }, { status: 403 })
  }

  return NextResponse.json({
    order: {
      id: order.id,
      orderNo: order.orderNo,
      storeId: order.storeId,
      storeName: order.store.name,
      supplierId: order.supplierId,
      supplierName: order.supplier.name,
      contactPerson: order.supplier.contactPerson,
      supplierPhone: order.supplier.phone,
      status: order.status,
      orderDate: order.orderDate.toISOString().slice(0, 10),
      totalAmount: order.totalAmount.toFixed(2),
      receivedAmount: order.receivedAmount.toFixed(2),
      notes: order.notes,
      createdBy: order.createdBy,
      createdAt: order.createdAt.toISOString(),
      items: order.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        productName: i.product.name,
        brand: i.product.brand,
        model: i.product.model,
        quantity: i.quantity,
        receivedQty: i.receivedQty,
        returnedQty: i.returnedQty,
        unitCost: i.unitCost.toFixed(2),
        amount: i.amount.toFixed(2),
        notes: i.notes,
      })),
    },
  })
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('purchase.write')
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: '仅支持取消草稿/已下单状态的采购单' }, { status: 400 })
  }

  const order = await prisma.purchaseOrder.findUnique({ where: { id } })
  if (!order) return NextResponse.json({ error: '采购单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权操作该门店单据' }, { status: 403 })
  }
  if (!['DRAFT', 'ORDERED'].includes(order.status)) {
    return NextResponse.json({ error: '已入库/部分入库的采购单不能取消' }, { status: 409 })
  }

  await prisma.purchaseOrder.update({
    where: { id },
    data: { status: 'CANCELLED' },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PURCHASE_ORDER_CANCELLED',
    module: '采购',
    targetType: 'purchase_order',
    targetId: id,
    detail: { orderNo: order.orderNo },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
