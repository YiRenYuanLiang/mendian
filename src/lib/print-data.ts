import { notFound } from 'next/navigation'

import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, formatAmount } from '@/lib/money'
import { isUuid } from '@/lib/params'

/** 可打印的单据类型。 */
export const PRINT_TYPES = ['sales-order', 'purchase-order', 'stocktaking', 'transfer'] as const
export type PrintType = (typeof PRINT_TYPES)[number]

export function isPrintType(value: string): value is PrintType {
  return (PRINT_TYPES as readonly string[]).includes(value)
}

/** 各单据类型对应的读取权限。 */
export const PRINT_PERMISSION: Record<PrintType, string> = {
  'sales-order': 'sale.read',
  'purchase-order': 'purchase.read',
  stocktaking: 'inventory.read',
  transfer: 'inventory.read',
}

export type PrintSection = {
  title: string
  columns: string[]
  rows: string[][]
}

export type PrintDocument = {
  title: string
  docNo: string
  status: string
  date: string
  meta: { label: string; value: string }[]
  sections: PrintSection[]
  totals: { label: string; value: string }[]
  notes: string | null
  signatures: string[]
}

const SALES_STATUS: Record<string, string> = {
  COMPLETED: '已完成',
  PARTIAL_REFUNDED: '部分退货',
  REFUNDED: '已退货',
  CANCELLED: '已取消',
}

const PURCHASE_STATUS: Record<string, string> = {
  DRAFT: '草稿',
  ORDERED: '已下单',
  PARTIAL: '部分入库',
  RECEIVED: '已入库',
  RETURNED: '已退货',
  CANCELLED: '已取消',
}

const STOCKTAKING_STATUS: Record<string, string> = {
  DRAFT: '草稿',
  CONFIRMED: '已确认',
  CANCELLED: '已取消',
}

const TRANSFER_STATUS: Record<string, string> = {
  DRAFT: '草稿',
  TRANSFERRED: '已调拨',
  CANCELLED: '已取消',
}

const PAYMENT_METHOD: Record<string, string> = {
  CASH: '现金',
  WECHAT: '微信',
  ALIPAY: '支付宝',
  BANK_CARD: '银行卡',
  OTHER: '其他',
}

function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function fmtDateTime(d: Date): string {
  const iso = d.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

function money(value: unknown): string {
  return formatAmount(dec(value as string | number))
}

function inScope(ctx: AuthContext, storeId: string): boolean {
  return ctx.isSuperAdmin || (ctx.storeIds ?? []).includes(storeId)
}

async function loadSalesOrder(id: string, ctx: AuthContext): Promise<PrintDocument | null> {
  const order = await prisma.salesOrder.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      customer: { select: { name: true, phone: true } },
      salesperson: { select: { name: true } },
      items: {
        include: {
          product: { select: { name: true, sku: true } },
          serialNumber: { select: { imei: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
      payments: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!order || !inScope(ctx, order.storeId)) return null

  const itemRows = order.items.map((it, i) => [
    String(i + 1),
    it.product.name,
    it.product.sku,
    it.serialNumber?.imei ?? '—',
    String(it.quantity),
    money(it.unitPrice),
    money(it.discountAmount),
    money(it.amount),
  ])

  const paymentRows = order.payments.map((p, i) => [
    String(i + 1),
    p.type === 'REFUND' ? '退款' : '收款',
    PAYMENT_METHOD[p.method] ?? p.method,
    money(p.amount),
    p.referenceNo ?? '—',
    fmtDateTime(p.createdAt),
  ])

  const sections: PrintSection[] = [
    {
      title: '商品明细',
      columns: ['序号', '商品名称', 'SKU', 'IMEI', '数量', '单价', '行折扣', '实收金额'],
      rows: itemRows,
    },
  ]
  if (paymentRows.length > 0) {
    sections.push({
      title: '收退款明细',
      columns: ['序号', '类型', '方式', '金额', '流水号', '时间'],
      rows: paymentRows,
    })
  }

  return {
    title: '销售单',
    docNo: order.orderNo,
    status: SALES_STATUS[order.status] ?? order.status,
    date: fmtDate(order.orderDate),
    meta: [
      { label: '门店', value: order.store.name },
      { label: '客户', value: order.customer ? order.customer.name : '散客' },
      { label: '客户电话', value: order.customer?.phone ?? '—' },
      { label: '销售员', value: order.salesperson?.name ?? '—' },
      { label: '制单人', value: order.createdBy ?? '—' },
      { label: '开单时间', value: fmtDateTime(order.createdAt) },
    ],
    sections,
    totals: [
      { label: '折扣前小计', value: money(order.subtotalAmount) },
      { label: '折扣合计', value: money(order.discountAmount) },
      { label: '应收金额', value: money(order.totalAmount) },
      { label: '实收金额', value: money(order.paidAmount) },
      { label: '已退款', value: money(order.refundedAmount) },
    ],
    notes: order.notes,
    signatures: ['经办人', '客户签字', '门店复核'],
  }
}

async function loadPurchaseOrder(id: string, ctx: AuthContext): Promise<PrintDocument | null> {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      supplier: { select: { name: true, contactPerson: true, phone: true } },
      items: {
        include: { product: { select: { name: true, sku: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!order || !inScope(ctx, order.storeId)) return null

  const rows = order.items.map((it, i) => [
    String(i + 1),
    it.product.name,
    it.product.sku,
    String(it.quantity),
    String(it.receivedQty),
    String(it.returnedQty),
    money(it.unitCost),
    money(it.amount),
  ])

  return {
    title: '采购单',
    docNo: order.orderNo,
    status: PURCHASE_STATUS[order.status] ?? order.status,
    date: fmtDate(order.orderDate),
    meta: [
      { label: '门店', value: order.store.name },
      { label: '供应商', value: order.supplier.name },
      { label: '联系人', value: order.supplier.contactPerson ?? '—' },
      { label: '联系电话', value: order.supplier.phone ?? '—' },
      { label: '制单人', value: order.createdBy ?? '—' },
      { label: '创建时间', value: fmtDateTime(order.createdAt) },
    ],
    sections: [
      {
        title: '采购明细',
        columns: ['序号', '商品名称', 'SKU', '订购数量', '已入库', '已退货', '单价', '金额'],
        rows,
      },
    ],
    totals: [
      { label: '订单金额', value: money(order.totalAmount) },
      { label: '已入库金额', value: money(order.receivedAmount) },
    ],
    notes: order.notes,
    signatures: ['制单人', '供应商签字', '门店验收'],
  }
}

async function loadStocktaking(id: string, ctx: AuthContext): Promise<PrintDocument | null> {
  const record = await prisma.stocktakingRecord.findUnique({
    where: { id },
    include: {
      store: { select: { name: true } },
      items: {
        include: { product: { select: { name: true, sku: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!record || !inScope(ctx, record.storeId)) return null

  const rows = record.items.map((it, i) => [
    String(i + 1),
    it.product.name,
    it.product.sku,
    String(it.systemQty),
    String(it.actualQty),
    it.difference > 0 ? `+${it.difference}` : String(it.difference),
    money(dec(it.unitCost).times(it.difference)),
  ])

  const diffQty = record.items.reduce((acc, it) => acc + it.difference, 0)
  const diffAmount = record.items.reduce(
    (acc, it) => acc.plus(dec(it.unitCost).times(it.difference)),
    dec(0),
  )

  return {
    title: '库存盘点单',
    docNo: record.recordNo,
    status: STOCKTAKING_STATUS[record.status] ?? record.status,
    date: fmtDate(record.takingDate),
    meta: [
      { label: '门店', value: record.store.name },
      { label: '制单人', value: record.createdBy ?? '—' },
      { label: '确认人', value: record.confirmedBy ?? '—' },
      { label: '确认时间', value: record.confirmedAt ? fmtDateTime(record.confirmedAt) : '—' },
      { label: '创建时间', value: fmtDateTime(record.createdAt) },
    ],
    sections: [
      {
        title: '盘点明细',
        columns: ['序号', '商品名称', 'SKU', '账面数量', '实盘数量', '差异', '差异金额'],
        rows,
      },
    ],
    totals: [
      { label: '差异数量合计', value: diffQty > 0 ? `+${diffQty}` : String(diffQty) },
      { label: '差异金额合计', value: money(diffAmount) },
    ],
    notes: record.notes,
    signatures: ['盘点人', '复核人', '门店负责人'],
  }
}

async function loadTransfer(id: string, ctx: AuthContext): Promise<PrintDocument | null> {
  const transfer = await prisma.inventoryTransfer.findUnique({
    where: { id },
    include: {
      fromStore: { select: { name: true } },
      toStore: { select: { name: true } },
      items: {
        include: { product: { select: { name: true, sku: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!transfer) return null
  // 调出或调入任一门店在授权范围内即可查看
  if (!inScope(ctx, transfer.fromStoreId) && !inScope(ctx, transfer.toStoreId)) return null

  const rows = transfer.items.map((it, i) => [
    String(i + 1),
    it.product.name,
    it.product.sku,
    String(it.quantity),
    money(it.unitCost),
    money(dec(it.unitCost).times(it.quantity)),
  ])

  const totalQty = transfer.items.reduce((acc, it) => acc + it.quantity, 0)
  const totalAmount = transfer.items.reduce(
    (acc, it) => acc.plus(dec(it.unitCost).times(it.quantity)),
    dec(0),
  )

  return {
    title: '门店调拨单',
    docNo: transfer.transferNo,
    status: TRANSFER_STATUS[transfer.status] ?? transfer.status,
    date: fmtDate(transfer.transferDate),
    meta: [
      { label: '调出门店', value: transfer.fromStore.name },
      { label: '调入门店', value: transfer.toStore.name },
      { label: '制单人', value: transfer.createdBy ?? '—' },
      { label: '创建时间', value: fmtDateTime(transfer.createdAt) },
    ],
    sections: [
      {
        title: '调拨明细',
        columns: ['序号', '商品名称', 'SKU', '数量', '单位成本', '金额'],
        rows,
      },
    ],
    totals: [
      { label: '数量合计', value: String(totalQty) },
      { label: '金额合计', value: money(totalAmount) },
    ],
    notes: transfer.notes,
    signatures: ['调出方', '调入方', '制单人'],
  }
}

/**
 * 加载可打印单据。非法 id、类型不符、记录不存在或超出门店范围时统一 notFound()。
 * 调用方负责先做页面鉴权（requirePageAuth）。
 */
export async function loadPrintDocument(
  type: string,
  id: string,
  ctx: AuthContext,
): Promise<PrintDocument> {
  if (!isPrintType(type) || !isUuid(id)) notFound()

  let doc: PrintDocument | null = null
  if (type === 'sales-order') doc = await loadSalesOrder(id, ctx)
  else if (type === 'purchase-order') doc = await loadPurchaseOrder(id, ctx)
  else if (type === 'stocktaking') doc = await loadStocktaking(id, ctx)
  else doc = await loadTransfer(id, ctx)

  if (!doc) notFound()
  return doc
}
