'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }

type Order = {
  id: string
  orderNo: string
  storeId: string
  storeName: string
  customerName: string | null
  salespersonName: string | null
  status: string
  orderDate: string
  totalAmount: string
  paidAmount: string
  refundedAmount: string
  costAmount: string
  grossProfit: string
  discountRate: string | null
  itemCount: number
}

type OrderDetail = {
  id: string
  orderNo: string
  status: string
  orderDate: string
  subtotalAmount: string
  discountAmount: string
  totalAmount: string
  paidAmount: string
  refundedAmount: string
  costAmount: string
  grossProfit: string
  discountRate: string | null
  createdBy: string | null
  customer: { name: string; phone: string | null } | null
  salesperson: { name: string } | null
  items: {
    id: string
    productName: string
    sku: string
    imei: string | null
    quantity: number
    refundedQty: number
    unitPrice: string
    discountAmount: string
    amount: string
    unitCost: string
    costAmount: string
    grossProfit: string
  }[]
  payments: { id: string; type: string; method: string; amount: string; referenceNo: string | null }[]
  returns: {
    id: string
    returnNo: string
    returnDate: string
    totalAmount: string
    reason: string | null
    items: { id: string; productName: string; imei: string | null; quantity: number; amount: string }[]
    payments: { id: string; method: string; amount: string }[]
  }[]
  commissions: {
    id: string
    employeeName: string
    baseAmount: string
    commissionAmount: string
    status: string
  }[]
}

const STATUS_LABEL: Record<string, string> = {
  COMPLETED: '已完成',
  PARTIAL_REFUNDED: '部分退货',
  REFUNDED: '已退货',
  CANCELLED: '已取消',
}

const METHOD_LABEL: Record<string, string> = {
  CASH: '现金',
  WECHAT: '微信',
  ALIPAY: '支付宝',
  BANK_CARD: '银行卡',
  OTHER: '其他',
}

const PAYMENT_OPTIONS = ['CASH', 'WECHAT', 'ALIPAY', 'BANK_CARD', 'OTHER']

export function SalesOrdersManager({
  stores,
  canWrite,
}: {
  stores: Store[]
  canWrite: boolean
}) {
  const [orders, setOrders] = useState<Order[]>([])
  const [storeId, setStoreId] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<OrderDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 退货表单
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({})
  const [refundMethod, setRefundMethod] = useState('CASH')
  const [refundAmount, setRefundAmount] = useState('')
  const [returnReason, setReturnReason] = useState('')
  const [returnDate, setReturnDate] = useState(localDateStr())
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const params = new URLSearchParams()
    if (storeId) params.set('storeId', storeId)
    if (status) params.set('status', status)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/sales-orders?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        return
      }
      setOrders(data.orders ?? [])
    } catch {
      setError('网络错误，加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [storeId, status, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const openDetail = async (id: string) => {
    setDetailLoading(true)
    setError(null)
    setReturnQtys({})
    setRefundAmount('')
    setReturnReason('')
    try {
      const res = await fetch(`/api/admin/sales-orders/${id}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载详情失败')
        return
      }
      setDetail(data.order)
    } catch {
      setError('网络错误，加载详情失败')
    } finally {
      setDetailLoading(false)
    }
  }

  // 应退金额：按原行实收单价折算
  const refundExpect = detail
    ? detail.items.reduce((sum, item) => {
        const qty = returnQtys[item.id] ?? 0
        if (qty <= 0) return sum
        const unitNet = Number(item.amount) / item.quantity
        return sum + Math.round(unitNet * qty * 100) / 100
      }, 0)
    : 0

  const submitReturn = async () => {
    if (!detail) return
    const items = Object.entries(returnQtys)
      .filter(([, q]) => q > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }))
    if (items.length === 0) {
      setError('请填写退货数量')
      return
    }
    if (Number(refundAmount).toFixed(2) !== refundExpect.toFixed(2)) {
      setError(`退款金额 ${refundAmount} 与应退金额 ${refundExpect.toFixed(2)} 不一致`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/sales-orders/return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: detail.id,
          returnDate,
          items,
          refundPayments: [{ method: refundMethod, amount: refundAmount }],
          reason: returnReason || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '退货失败')
        return
      }
      await openDetail(detail.id)
      await load()
    } catch {
      setError('网络错误，退货未提交')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* 筛选 */}
      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">门店</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
            >
              <option value="">全部门店</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">状态</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">全部</option>
              {Object.entries(STATUS_LABEL).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">起始日期</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">截止日期</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="button" variant="outline" onClick={() => void load()}>
              查询
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* 列表 */}
      <Card>
        <CardHeader>
          <CardTitle>订单列表（{orders.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无销售单据。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">单号</th>
                    <th className="py-2 pr-3">日期</th>
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">客户 / 销售员</th>
                    <th className="py-2 pr-3">应收</th>
                    <th className="py-2 pr-3">毛利</th>
                    <th className="py-2 pr-3">折扣</th>
                    <th className="py-2 pr-3">状态</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b">
                      <td className="py-2 pr-3 font-medium">{o.orderNo}</td>
                      <td className="py-2 pr-3">{o.orderDate}</td>
                      <td className="py-2 pr-3">{o.storeName}</td>
                      <td className="py-2 pr-3">
                        {o.customerName ?? '散客'}
                        {o.salespersonName ? ` / ${o.salespersonName}` : ''}
                      </td>
                      <td className="py-2 pr-3">{o.totalAmount}</td>
                      <td className="py-2 pr-3">{o.grossProfit}</td>
                      <td className="py-2 pr-3">
                        {o.discountRate ? `${(Number(o.discountRate) * 10).toFixed(2)} 折` : '—'}
                      </td>
                      <td className="py-2 pr-3">{STATUS_LABEL[o.status] ?? o.status}</td>
                      <td className="py-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void openDetail(o.id)}
                        >
                          详情
                        </Button>
                        <a
                          href={`/print/sales-order/${o.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-1 inline-flex h-8 items-center rounded-md px-3 text-sm hover:bg-muted"
                        >
                          打印
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 详情与退货 */}
      {detailLoading && <p className="text-sm text-muted-foreground">加载详情中…</p>}
      {detail && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>
              {detail.orderNo}（{STATUS_LABEL[detail.status] ?? detail.status}）
            </CardTitle>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDetail(null)}>
              关闭
            </Button>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>销售日期：{detail.orderDate}</div>
              <div>
                客户：{detail.customer?.name ?? '散客'}
                {detail.customer?.phone ? `（${detail.customer.phone}）` : ''}
              </div>
              <div>销售员：{detail.salesperson?.name ?? '未指定'}</div>
              <div>开单人：{detail.createdBy ?? '—'}</div>
              <div>折扣前小计：{detail.subtotalAmount}</div>
              <div>折扣合计：{detail.discountAmount}</div>
              <div>应收：{detail.totalAmount}</div>
              <div>实收：{detail.paidAmount}</div>
              <div>成本：{detail.costAmount}</div>
              <div>毛利：{detail.grossProfit}</div>
              <div>已退款：{detail.refundedAmount}</div>
              <div>
                折扣率：
                {detail.discountRate ? `${(Number(detail.discountRate) * 10).toFixed(2)} 折` : '—'}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold">销售明细</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-1.5 pr-3">商品</th>
                      <th className="py-1.5 pr-3">IMEI</th>
                      <th className="py-1.5 pr-3">数量</th>
                      <th className="py-1.5 pr-3">单价</th>
                      <th className="py-1.5 pr-3">金额</th>
                      <th className="py-1.5 pr-3">成本</th>
                      <th className="py-1.5 pr-3">毛利</th>
                      <th className="py-1.5 pr-3">已退</th>
                      {canWrite && <th className="py-1.5">退货数量</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.map((i) => {
                      const remaining = i.quantity - i.refundedQty
                      return (
                        <tr key={i.id} className="border-b">
                          <td className="py-1.5 pr-3">{i.productName}</td>
                          <td className="py-1.5 pr-3">{i.imei ?? '—'}</td>
                          <td className="py-1.5 pr-3">{i.quantity}</td>
                          <td className="py-1.5 pr-3">{i.unitPrice}</td>
                          <td className="py-1.5 pr-3">{i.amount}</td>
                          <td className="py-1.5 pr-3">{i.costAmount}</td>
                          <td className="py-1.5 pr-3">{i.grossProfit}</td>
                          <td className="py-1.5 pr-3">{i.refundedQty}</td>
                          {canWrite && (
                            <td className="py-1.5">
                              {remaining > 0 ? (
                                <Input
                                  type="number"
                                  min={0}
                                  max={remaining}
                                  className="h-8 w-20"
                                  value={returnQtys[i.id] ?? 0}
                                  onChange={(e) =>
                                    setReturnQtys((prev) => ({
                                      ...prev,
                                      [i.id]: Math.min(
                                        remaining,
                                        Math.max(0, Number(e.target.value) || 0),
                                      ),
                                    }))
                                  }
                                />
                              ) : (
                                <span className="text-muted-foreground">已退完</span>
                              )}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-semibold">收款 / 退款</h3>
                <ul className="space-y-1 text-sm">
                  {detail.payments.map((p) => (
                    <li key={p.id}>
                      {p.type === 'REFUND' ? '退款' : '收款'} · {METHOD_LABEL[p.method] ?? p.method} ·{' '}
                      {p.amount}
                      {p.referenceNo ? `（流水号 ${p.referenceNo}）` : ''}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">提成</h3>
                {detail.commissions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">无提成记录</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {detail.commissions.map((c) => (
                      <li key={c.id}>
                        {c.employeeName} · 基数 {c.baseAmount} · 提成 {c.commissionAmount} ·{' '}
                        {c.status === 'PENDING'
                          ? '待发放'
                          : c.status === 'SETTLED'
                            ? '已发放'
                            : '已冲销'}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {detail.returns.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">退货记录</h3>
                <div className="space-y-2 text-sm">
                  {detail.returns.map((r) => (
                    <div key={r.id} className="rounded-md border p-2">
                      <div className="font-medium">
                        {r.returnNo} · {r.returnDate} · 退款 {r.totalAmount}
                      </div>
                      <div className="text-muted-foreground">
                        {r.items
                          .map((ri) => `${ri.productName}${ri.imei ? `（${ri.imei}）` : ''} ×${ri.quantity}`)
                          .join('、')}
                      </div>
                      {r.reason && <div className="text-muted-foreground">原因：{r.reason}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {canWrite && ['COMPLETED', 'PARTIAL_REFUNDED'].includes(detail.status) && (
              <div className="space-y-3 rounded-md border p-3">
                <h3 className="text-sm font-semibold">办理退货退款</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">退货日期</Label>
                    <Input
                      type="date"
                      value={returnDate}
                      onChange={(e) => setReturnDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">退款方式</Label>
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={refundMethod}
                      onChange={(e) => setRefundMethod(e.target.value)}
                    >
                      {PAYMENT_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {METHOD_LABEL[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      退款金额（应退 {refundExpect.toFixed(2)}）
                    </Label>
                    <Input
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                      placeholder={refundExpect.toFixed(2)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">退货原因</Label>
                    <Input
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                    />
                  </div>
                </div>
                <Button type="button" onClick={submitReturn} disabled={submitting}>
                  {submitting ? '提交中…' : '确认退货退款'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
