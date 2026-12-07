import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  csvResponse,
  fetchOrders,
  prepareReport,
  storeWhere,
  toCsv,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

const EXPORT_TYPES = ['sales', 'inventory', 'finance', 'employees'] as const
type ExportType = (typeof EXPORT_TYPES)[number]

/**
 * 报表导出（CSV，带 UTF-8 BOM）。
 * 导出范围与页面查询一致：受门店权限与日期区间约束，单次最多 10000 行。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr, url } = prep
  const scope = storeWhere(storeIds)

  const type = url.searchParams.get('type') ?? 'sales'
  if (!(EXPORT_TYPES as readonly string[]).includes(type)) {
    return NextResponse.json({ error: '不支持的导出类型' }, { status: 400 })
  }
  const exportType = type as ExportType
  const stamp = `${fromStr}_${toStr}`

  if (exportType === 'sales') {
    // 【性能修复】把 10000 行上限下推到 SQL 的 take，不再先拉全量再 slice
    const orders = await fetchOrders({ storeIds, from, to, take: 10000 })
    const body = toCsv(
      ['销售单号', '开单日期', '门店', '销售员', '净销售额', '成本', '毛利', '累计退款', '净数量'],
      orders.map((o) => [
        o.orderNo,
        o.orderDate.toISOString().slice(0, 10),
        o.storeName,
        o.salespersonName ?? '',
        o.totalAmount,
        o.costAmount,
        o.grossProfit,
        o.refundedAmount,
        o.itemCount,
      ]),
    )
    return csvResponse(`sales_${stamp}.csv`, body)
  }

  if (exportType === 'inventory') {
    const rows = await prisma.inventory.findMany({
      where: { ...scope, quantity: { gt: 0 } },
      select: {
        quantity: true,
        avgCost: true,
        totalCost: true,
        store: { select: { name: true } },
        product: {
          select: { sku: true, name: true, category: { select: { name: true } } },
        },
      },
      orderBy: [{ storeId: 'asc' }, { totalCost: 'desc' }],
      take: 10000,
    })
    const body = toCsv(
      ['门店', 'SKU', '商品名称', '分类', '在库数量', '平均成本', '库存金额'],
      rows.map((r) => [
        r.store.name,
        r.product.sku,
        r.product.name,
        r.product.category.name,
        r.quantity,
        r.avgCost.toString(),
        r.totalCost.toString(),
      ]),
    )
    return csvResponse(`inventory_${stamp}.csv`, body)
  }

  if (exportType === 'finance') {
    const rows = await prisma.financeTransaction.findMany({
      where: {
        ...scope,
        transactionDate: { gte: from, lte: to },
      },
      select: {
        transactionDate: true,
        direction: true,
        category: true,
        amount: true,
        balanceAfter: true,
        documentType: true,
        documentNo: true,
        counterparty: true,
        notes: true,
        operator: true,
        store: { select: { name: true } },
        account: { select: { name: true } },
        expenseCategory: { select: { name: true } },
      },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      take: 10000,
    })
    const body = toCsv(
      [
        '业务日期',
        '门店',
        '账户',
        '方向',
        '类别',
        '费用分类',
        '金额',
        '变动后余额',
        '单据类型',
        '单号',
        '对方单位',
        '备注',
        '操作人',
      ],
      rows.map((r) => [
        r.transactionDate.toISOString().slice(0, 10),
        r.store.name,
        r.account.name,
        r.direction === 'IN' ? '收入' : '支出',
        r.category,
        r.expenseCategory?.name ?? '',
        r.amount.toString(),
        r.balanceAfter.toString(),
        r.documentType,
        r.documentNo,
        r.counterparty ?? '',
        r.notes ?? '',
        r.operator,
      ]),
    )
    return csvResponse(`finance_${stamp}.csv`, body)
  }

  // employees
  const orders = await fetchOrders({ storeIds, from, to })
  const byEmployee = new Map<
    string,
    {
      name: string
      storeName: string
      orderCount: number
      sales: ReturnType<typeof dec>
      profit: ReturnType<typeof dec>
    }
  >()
  for (const o of orders) {
    if (!o.salespersonId) continue
    const cur = byEmployee.get(o.salespersonId) ?? {
      name: o.salespersonName ?? '未知',
      storeName: o.storeName,
      orderCount: 0,
      sales: dec(0),
      profit: dec(0),
    }
    cur.orderCount += 1
    cur.sales = cur.sales.plus(dec(o.totalAmount))
    cur.profit = cur.profit.plus(dec(o.grossProfit))
    byEmployee.set(o.salespersonId, cur)
  }
  const body = toCsv(
    ['销售员', '门店', '订单数', '净销售额', '毛利'],
    [...byEmployee.values()]
      .sort((a, b) => b.sales.comparedTo(a.sales))
      .map((e) => [
        e.name,
        e.storeName,
        e.orderCount,
        toDbAmount(e.sales),
        toDbAmount(e.profit),
      ]),
  )
  return csvResponse(`employees_${stamp}.csv`, body)
}
