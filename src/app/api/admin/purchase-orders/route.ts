import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

const itemSchema = z.object({
  productId: z.string().uuid('请选择商品'),
  quantity: z.number().int().positive('数量必须为正整数'),
  unitCost: amountSchema,
  notes: z.string().trim().max(200).optional(),
})

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  supplierId: z.string().uuid('请选择供应商'),
  orderDate: z.string().min(1, '请选择订单日期'),
  items: z.array(itemSchema).min(1, '至少添加一个商品明细'),
  notes: z.string().trim().max(500).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('purchase.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const storeId = url.searchParams.get('storeId')
  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (status) where.status = status
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }

  const orders = await prisma.purchaseOrder.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      supplier: { select: { name: true } },
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    orders: orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      storeId: o.storeId,
      storeName: o.store.name,
      supplierId: o.supplierId,
      supplierName: o.supplier.name,
      status: o.status,
      orderDate: o.orderDate.toISOString().slice(0, 10),
      totalAmount: o.totalAmount.toFixed(2),
      receivedAmount: o.receivedAmount.toFixed(2),
      itemCount: o._count.items,
      notes: o.notes,
      createdAt: o.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('purchase.write')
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
    return NextResponse.json({ error: '无权在该门店创建采购单' }, { status: 403 })
  }

  const orderDate = new Date(data.orderDate)
  if (Number.isNaN(orderDate.getTime())) {
    return NextResponse.json({ error: '订单日期格式错误' }, { status: 400 })
  }

  // 校验供应商与商品都属于该门店
  const [supplier, store] = await Promise.all([
    prisma.supplier.findUnique({ where: { id: data.supplierId } }),
    prisma.store.findUnique({ where: { id: data.storeId } }),
  ])
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }
  if (!supplier || supplier.storeId !== data.storeId) {
    return NextResponse.json({ error: '供应商不存在或不属于该门店' }, { status: 400 })
  }

  const productIds = [...new Set(data.items.map((i) => i.productId))]
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, storeId: true, status: true },
  })
  const productMap = new Map(products.map((p) => [p.id, p]))
  for (const item of data.items) {
    const p = productMap.get(item.productId)
    if (!p || p.storeId !== data.storeId) {
      return NextResponse.json({ error: `商品 ${item.productId} 不属于该门店` }, { status: 400 })
    }
  }

  let orderId = ''
  let orderNo = ''
  try {
    await prisma.$transaction(async (tx) => {
      orderNo = await nextDocNo(tx, 'CG')
      const totalAmount = data.items.reduce(
        (sum, i) => sum.plus(dec(i.quantity).times(dec(i.unitCost))),
        dec(0),
      )
      const order = await tx.purchaseOrder.create({
        data: {
          orderNo,
          storeId: data.storeId,
          supplierId: data.supplierId,
          status: 'DRAFT',
          orderDate,
          totalAmount: toDbAmount(totalAmount),
          notes: data.notes || null,
          createdBy: auth.ctx.username,
          items: {
            create: data.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              unitCost: i.unitCost,
              amount: toDbAmount(dec(i.quantity).times(dec(i.unitCost))),
              notes: i.notes || null,
            })),
          },
        },
      })
      orderId = order.id
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : '创建采购单失败' }, { status: 500 })
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PURCHASE_ORDER_CREATED',
    module: '采购',
    targetType: 'purchase_order',
    targetId: orderId,
    detail: { orderNo, storeId: data.storeId, supplierId: data.supplierId, itemCount: data.items.length },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: orderId, orderNo }, { status: 201 })
}
