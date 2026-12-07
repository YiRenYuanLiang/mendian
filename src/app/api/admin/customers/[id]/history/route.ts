import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/**
 * 客户历史摘要（开单页展示用）。
 * 遵循最小必要原则：只返回单据号、日期、金额、状态，
 * 不返回成本、毛利、提成等敏感字段，也不返回其他门店的数据。
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const { id } = await params
  const customer = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, storeId: true, name: true, customerType: true },
  })
  if (!customer) {
    return NextResponse.json({ error: '客户不存在' }, { status: 404 })
  }
  if (!assertStoreAccess(auth.ctx.storeIds, customer.storeId)) {
    return NextResponse.json({ error: '无权查看该客户' }, { status: 403 })
  }

  const [orders, repairs] = await Promise.all([
    prisma.salesOrder.findMany({
      where: {
        customerId: id,
        ...storeScopeFilter(auth.ctx),
        status: { not: 'CANCELLED' },
      },
      select: {
        id: true,
        orderNo: true,
        orderDate: true,
        totalAmount: true,
        paidAmount: true,
        status: true,
        _count: { select: { items: true } },
      },
      orderBy: { orderDate: 'desc' },
      take: 20,
    }),
    prisma.repairOrder.findMany({
      where: { customerId: id, ...storeScopeFilter(auth.ctx) },
      select: {
        id: true,
        orderNo: true,
        receivedDate: true,
        status: true,
        quotedAmount: true,
        deviceModel: true,
        faultDesc: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ])

  return NextResponse.json({
    customerId: customer.id,
    customerName: customer.name,
    customerType: customer.customerType,
    orders: orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      date: o.orderDate.toISOString().slice(0, 10),
      totalAmount: o.totalAmount.toFixed(2),
      paidAmount: o.paidAmount.toFixed(2),
      status: o.status,
      itemCount: o._count.items,
    })),
    repairs: repairs.map((r) => ({
      id: r.id,
      repairNo: r.orderNo,
      date: r.receivedDate.toISOString().slice(0, 10),
      status: r.status,
      quotedAmount: r.quotedAmount.toFixed(2),
      deviceModel: r.deviceModel,
      faultDesc: r.faultDesc,
    })),
  })
}
