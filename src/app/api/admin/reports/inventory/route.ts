import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  fetchOrders,
  prepareReport,
  rate,
  storeWhere,
} from '@/lib/reports'

export const dynamic = 'force-dynamic'

/** 库龄分段（天）。 */
const AGE_BUCKETS = [
  { key: '0-30', label: '30 天内', min: 0, max: 30 },
  { key: '31-60', label: '31–60 天', min: 31, max: 60 },
  { key: '61-90', label: '61–90 天', min: 61, max: 90 },
  { key: '91-180', label: '91–180 天', min: 91, max: 180 },
  { key: '180+', label: '180 天以上', min: 181, max: Number.MAX_SAFE_INTEGER },
]

/**
 * 库存分析：库存金额、库龄分布、滞销清单、周转率、低库存预警。
 * 库龄 = 当前日期 − 该门店该商品最近一次入库日期（采购入库 / 调拨入库 / 盘盈）。
 * 周转率 = 期间销售成本 ÷ 期末库存成本（管理口径，期末库存为近似平均库存）。
 */
export async function GET(request: Request) {
  const prep = await prepareReport(request)
  if (!prep.ok) return prep.response
  const { storeIds, from, to, fromStr, toStr } = prep
  const scope = storeWhere(storeIds)

  const [inventoryRows, orders, lastInRows, serialRows] = await Promise.all([
    prisma.inventory.findMany({
      where: { ...scope, quantity: { gt: 0 } },
      select: {
        storeId: true,
        productId: true,
        quantity: true,
        avgCost: true,
        totalCost: true,
        store: { select: { name: true } },
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            salePrice: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    }),
    fetchOrders({ storeIds, from, to }),
    prisma.inventoryTransaction.groupBy({
      by: ['storeId', 'productId'],
      where: {
        ...scope,
        type: { in: ['PURCHASE_IN', 'TRANSFER_IN', 'STOCKTAKE_GAIN'] },
      },
      _max: { createdAt: true },
    }),
    prisma.productSerialNumber.findMany({
      where: { ...scope, status: 'IN_STOCK' },
      select: { id: true, storeId: true, productId: true, createdAt: true, purchaseCost: true },
    }),
  ])

  const lastInMap = new Map<string, Date>()
  for (const r of lastInRows) {
    if (r._max.createdAt) lastInMap.set(`${r.storeId}:${r.productId}`, r._max.createdAt)
  }

  // 期间内各商品销售成本与销量
  const orderIds = orders.map((o) => o.id)
  const soldMap = new Map<string, { quantity: number; cost: ReturnType<typeof dec>; amount: ReturnType<typeof dec> }>()
  if (orderIds.length) {
    const items = await prisma.salesItem.findMany({
      where: { orderId: { in: orderIds } },
      select: {
        productId: true,
        quantity: true,
        refundedQty: true,
        amount: true,
        costAmount: true,
        order: { select: { storeId: true } },
      },
    })
    for (const it of items) {
      const netQty = it.quantity - it.refundedQty
      if (netQty <= 0) continue
      const ratio = dec(netQty).div(it.quantity)
      const key = `${it.order.storeId}:${it.productId}`
      const cur = soldMap.get(key) ?? { quantity: 0, cost: dec(0), amount: dec(0) }
      cur.quantity += netQty
      cur.cost = cur.cost.plus(dec(it.costAmount.toString()).times(ratio))
      cur.amount = cur.amount.plus(dec(it.amount.toString()).times(ratio))
      soldMap.set(key, cur)
    }
  }

  const now = Date.now()
  const dayMs = 86400000

  const totalCost = inventoryRows.reduce(
    (acc, r) => acc.plus(dec(r.totalCost.toString())),
    dec(0),
  )
  const totalQty = inventoryRows.reduce((acc, r) => acc + r.quantity, 0)

  const byStore = new Map<string, { storeName: string; quantity: number; cost: ReturnType<typeof dec> }>()
  const byCategory = new Map<string, { name: string; quantity: number; cost: ReturnType<typeof dec> }>()
  const buckets = new Map<string, { label: string; quantity: number; cost: ReturnType<typeof dec> }>()
  for (const b of AGE_BUCKETS) {
    buckets.set(b.key, { label: b.label, quantity: 0, cost: dec(0) })
  }

  const slowMoving: {
    storeName: string
    productName: string
    sku: string
    quantity: number
    cost: string
    ageDays: number | null
    lastInDate: string | null
  }[] = []

  for (const r of inventoryRows) {
    const cost = dec(r.totalCost.toString())
    const st = byStore.get(r.storeId) ?? { storeName: r.store.name, quantity: 0, cost: dec(0) }
    st.quantity += r.quantity
    st.cost = st.cost.plus(cost)
    byStore.set(r.storeId, st)

    const cat = byCategory.get(r.product.category.id) ?? {
      name: r.product.category.name,
      quantity: 0,
      cost: dec(0),
    }
    cat.quantity += r.quantity
    cat.cost = cat.cost.plus(cost)
    byCategory.set(r.product.category.id, cat)

    const lastIn = lastInMap.get(`${r.storeId}:${r.productId}`)
    const ageDays = lastIn ? Math.floor((now - lastIn.getTime()) / dayMs) : null
    const bucket = AGE_BUCKETS.find(
      (b) => ageDays !== null && ageDays >= b.min && ageDays <= b.max,
    )
    if (bucket) {
      const bk = buckets.get(bucket.key)!
      bk.quantity += r.quantity
      bk.cost = bk.cost.plus(cost)
    }

    const sold = soldMap.get(`${r.storeId}:${r.productId}`)
    if (!sold && r.quantity > 0) {
      slowMoving.push({
        storeName: r.store.name,
        productName: r.product.name,
        sku: r.product.sku,
        quantity: r.quantity,
        cost: toDbAmount(cost),
        ageDays,
        lastInDate: lastIn ? lastIn.toISOString().slice(0, 10) : null,
      })
    }
  }

  slowMoving.sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0))

  const soldCostTotal = [...soldMap.values()].reduce((acc, v) => acc.plus(v.cost), dec(0))
  const turnover = totalCost.isZero()
    ? '0.00'
    : soldCostTotal.div(totalCost).toDecimalPlaces(2).toFixed(2)

  // 在库设备（二手机等单台设备）库龄
  const serialAge = new Map<string, { label: string; count: number }>()
  for (const b of AGE_BUCKETS) serialAge.set(b.key, { label: b.label, count: 0 })
  for (const s of serialRows) {
    const ageDays = Math.floor((now - s.createdAt.getTime()) / dayMs)
    const bucket = AGE_BUCKETS.find((b) => ageDays >= b.min && ageDays <= b.max)
    if (bucket) serialAge.get(bucket.key)!.count += 1
  }

  return NextResponse.json({
    period: { from: fromStr, to: toStr },
    total: {
      skuCount: inventoryRows.length,
      quantity: totalQty,
      cost: toDbAmount(totalCost),
    },
    turnover: {
      soldCost: toDbAmount(soldCostTotal),
      inventoryCost: toDbAmount(totalCost),
      rate: turnover,
      note: '周转率 = 期间销售成本 ÷ 期末库存成本（管理口径）',
    },
    byStore: [...byStore.entries()]
      .map(([storeId, s]) => ({
        storeId,
        storeName: s.storeName,
        quantity: s.quantity,
        cost: toDbAmount(s.cost),
        share: rate(s.cost, totalCost),
      }))
      .sort((a, b) => Number(b.cost) - Number(a.cost)),
    byCategory: [...byCategory.entries()]
      .map(([categoryId, c]) => ({
        categoryId,
        name: c.name,
        quantity: c.quantity,
        cost: toDbAmount(c.cost),
        share: rate(c.cost, totalCost),
      }))
      .sort((a, b) => Number(b.cost) - Number(a.cost)),
    ageBuckets: [...buckets.entries()].map(([key, b]) => ({
      key,
      label: b.label,
      quantity: b.quantity,
      cost: toDbAmount(b.cost),
      share: rate(b.cost, totalCost),
    })),
    serialAge: [...serialAge.entries()].map(([key, v]) => ({
      key,
      label: v.label,
      count: v.count,
    })),
    serialInStock: serialRows.length,
    slowMoving: slowMoving.slice(0, 100),
    slowMovingCount: slowMoving.length,
    slowMovingCost: toDbAmount(
      slowMoving.reduce((acc, s) => acc.plus(dec(s.cost)), dec(0)),
    ),
  })
}
