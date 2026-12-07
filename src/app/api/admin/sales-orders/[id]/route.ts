import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const { id } = await context.params
  if (!isUuid(id)) return invalidIdResponse()
  const order = await prisma.salesOrder.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      customer: { select: { id: true, name: true, phone: true } },
      salesperson: { select: { id: true, name: true } },
      items: {
        include: {
          product: { select: { name: true, sku: true } },
          serialNumber: { select: { imei: true, grade: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
      payments: { orderBy: { createdAt: 'asc' } },
      returns: {
        include: {
          items: {
            include: {
              product: { select: { name: true } },
              serialNumber: { select: { imei: true } },
            },
          },
          payments: true,
        },
        orderBy: { createdAt: 'desc' },
      },
      commissions: {
        include: { employee: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!order) return NextResponse.json({ error: '销售单不存在' }, { status: 404 })
  if (auth.ctx.storeIds !== null && !auth.ctx.storeIds.includes(order.storeId)) {
    return NextResponse.json({ error: '无权查看该门店单据' }, { status: 403 })
  }

  return NextResponse.json({
    order: {
      id: order.id,
      orderNo: order.orderNo,
      storeId: order.storeId,
      storeName: order.store.name,
      status: order.status,
      orderDate: order.orderDate.toISOString().slice(0, 10),
      subtotalAmount: order.subtotalAmount.toFixed(2),
      discountAmount: order.discountAmount.toFixed(2),
      totalAmount: order.totalAmount.toFixed(2),
      paidAmount: order.paidAmount.toFixed(2),
      refundedAmount: order.refundedAmount.toFixed(2),
      costAmount: order.costAmount.toFixed(2),
      grossProfit: order.grossProfit.toFixed(2),
      discountRate: order.discountRate?.toFixed(4) ?? null,
      notes: order.notes,
      createdBy: order.createdBy,
      createdAt: order.createdAt.toISOString(),
      customer: order.customer,
      salesperson: order.salesperson,
      items: order.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        sku: i.product.sku,
        serialNumberId: i.serialNumberId,
        imei: i.serialNumber?.imei ?? null,
        grade: i.serialNumber?.grade ?? null,
        quantity: i.quantity,
        refundedQty: i.refundedQty,
        unitPrice: i.unitPrice.toFixed(2),
        discountAmount: i.discountAmount.toFixed(2),
        amount: i.amount.toFixed(2),
        unitCost: i.unitCost.toFixed(4),
        costAmount: i.costAmount.toFixed(2),
        grossProfit: i.grossProfit.toFixed(2),
        notes: i.notes,
      })),
      payments: order.payments.map((p) => ({
        id: p.id,
        type: p.type,
        method: p.method,
        amount: p.amount.toFixed(2),
        referenceNo: p.referenceNo,
        createdAt: p.createdAt.toISOString(),
      })),
      returns: order.returns.map((r) => ({
        id: r.id,
        returnNo: r.returnNo,
        status: r.status,
        returnDate: r.returnDate.toISOString().slice(0, 10),
        totalAmount: r.totalAmount.toFixed(2),
        costAmount: r.costAmount.toFixed(2),
        reason: r.reason,
        createdBy: r.createdBy,
        createdAt: r.createdAt.toISOString(),
        items: r.items.map((ri) => ({
          id: ri.id,
          orderItemId: ri.orderItemId,
          productName: ri.product.name,
          imei: ri.serialNumber?.imei ?? null,
          quantity: ri.quantity,
          amount: ri.amount.toFixed(2),
          unitCost: ri.unitCost.toFixed(4),
          costAmount: ri.costAmount.toFixed(2),
        })),
        payments: r.payments.map((p) => ({
          id: p.id,
          method: p.method,
          amount: p.amount.toFixed(2),
          referenceNo: p.referenceNo,
        })),
      })),
      commissions: order.commissions.map((c) => ({
        id: c.id,
        employeeName: c.employee.name,
        baseAmount: c.baseAmount.toFixed(2),
        commissionAmount: c.commissionAmount.toFixed(2),
        status: c.status,
        ruleSnapshot: c.ruleSnapshot,
      })),
    },
  })
}
