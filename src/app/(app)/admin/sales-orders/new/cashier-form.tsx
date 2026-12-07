'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { ImeiScanInput } from '@/components/imei-scan-input'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { validateImei } from '@/lib/imei-format'

type Store = { id: string; name: string }

type StockItem = {
  productId: string
  sku: string
  productName: string
  categoryCode: string
  categoryName: string
  quantity: number
  salePrice: string | null
  avgCost: string
}

type SerialItem = {
  id: string
  imei: string
  grade: string | null
  purchaseCost: string | null
}

type Employee = { id: string; name: string; position: string | null }

type Customer = {
  id: string
  name: string
  phone: string | null
  customerType?: string | null
  orderCount?: number
}

type CustomerHistory = {
  customerId: string
  customerName: string
  customerType: string | null
  orders: {
    id: string
    orderNo: string
    date: string
    totalAmount: string
    paidAmount: string
    status: string
    itemCount: number
  }[]
  repairs: {
    id: string
    repairNo: string
    date: string
    status: string
    quotedAmount: string
    deviceModel: string | null
    faultDesc: string
  }[]
}

type Participant = {
  key: string
  employeeId: string
  role: 'ROLE_MAIN' | 'ROLE_ASSIST'
  shareRatio: string
}

type Gift = {
  key: string
  productId: string
  name: string
  quantity: number
}

type TradeIn = {
  brand: string
  model: string
  imei: string
  grade: string
  inspectionNotes: string
  recyclePrice: string
  deductAmount: string
}

type Approval = {
  id: string
  approvalNo: string
  subtotalAmount: string
  totalAmount: string
  discountRate: string
  reason: string
  status: string
}

type Line = {
  key: string
  productId: string
  serialNumberId: string
  quantity: number
  unitPrice: string
  discountAmount: string
  /** 扫码加入的明细：商品与数量锁定，只读展示 IMEI。 */
  imei?: string
  locked?: boolean
}

type PaymentLine = {
  key: string
  method: string
  amount: string
  referenceNo: string
  stage: 'DEPOSIT' | 'BALANCE' | 'FULL'
}

const STAGE_OPTIONS = [
  { code: 'FULL', name: '全款' },
  { code: 'DEPOSIT', name: '定金' },
  { code: 'BALANCE', name: '尾款' },
]

const PAYMENT_OPTIONS = [
  { code: 'CASH', name: '现金' },
  { code: 'WECHAT', name: '微信' },
  { code: 'ALIPAY', name: '支付宝' },
  { code: 'BANK_CARD', name: '银行卡' },
  { code: 'OTHER', name: '其他' },
]

/** 金额按分做整数运算，避免前端浮点误差。 */
function toCents(value: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100)
}

function fromCents(cents: number): string {
  return (cents / 100).toFixed(2)
}

export function CashierForm({
  stores,
  minDiscountRate,
}: {
  stores: Store[]
  minDiscountRate: string | null
}) {
  const router = useRouter()
  const errorRef = useRef<HTMLDivElement>(null)
  const now = new Date()
  // 本地日期，避免 toISOString() 在 GMT+8 凌晨取到前一天
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [orderDate, setOrderDate] = useState(today)
  const [salespersonId, setSalespersonId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerSource, setCustomerSource] = useState('')
  const [orderDiscount, setOrderDiscount] = useState('0.00')
  const [discountReason, setDiscountReason] = useState('')
  const [notes, setNotes] = useState('')
  const [warrantyDays, setWarrantyDays] = useState('0')
  const [afterSalesPromise, setAfterSalesPromise] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [payments, setPayments] = useState<PaymentLine[]>([
    { key: 'p1', method: 'CASH', amount: '0.00', referenceNo: '', stage: 'FULL' },
  ])
  const [participants, setParticipants] = useState<Participant[]>([])
  const [gifts, setGifts] = useState<Gift[]>([])
  const [tradeIn, setTradeIn] = useState<TradeIn | null>(null)
  const [approvalId, setApprovalId] = useState('')
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [customerHistory, setCustomerHistory] = useState<CustomerHistory | null>(null)
  /** 每次进页面生成一次，重复提交后端据此去重。 */
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )

  const [stock, setStock] = useState<StockItem[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [serialsByProduct, setSerialsByProduct] = useState<Record<string, SerialItem[]>>({})
  /** 扫码带出、但不在库存列表里的商品信息（用于渲染）。 */
  const [extraStock, setExtraStock] = useState<Record<string, StockItem>>({})
  const [scanMessage, setScanMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadBase = useCallback(async (sid: string, silent = false) => {
    if (!sid) return
    if (!silent) setLoading(true)
    try {
      const [invRes, empRes, cusRes, apprRes] = await Promise.all([
        fetch(`/api/admin/inventory?storeId=${sid}`),
        fetch(`/api/admin/employees?storeId=${sid}`),
        fetch(`/api/admin/customers?storeId=${sid}`),
        fetch(`/api/admin/discount-approvals?storeId=${sid}&status=APPROVED`),
      ])
      const inv = await invRes.json()
      const emp = await empRes.json()
      const cus = await cusRes.json()
      const appr = apprRes.ok ? await apprRes.json() : { approvals: [] }
      const items: StockItem[] = (inv.items ?? []).filter((i: StockItem) => i.quantity > 0)
      setStock(items)
      setEmployees((emp.employees ?? []).filter((e: { status?: string }) => e.status !== 'LEFT'))
      setCustomers(cus.customers ?? [])
      setApprovals(appr.approvals ?? [])
    } catch {
      setError('加载门店数据失败，请重试')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadBase(storeId, true)
    }, 0)
    return () => clearTimeout(timer)
  }, [storeId, loadBase])

  /** 客户历史：按最小必要原则只取购买与维修摘要。 */
  useEffect(() => {
    if (!customerId) return
    let cancelled = false
    void fetch(`/api/admin/customers/${customerId}/history`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setCustomerHistory(data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [customerId])

  /** 切换客户后旧历史不能直接显示：用 id 比对代替 effect 内同步 setState。 */
  const visibleHistory =
    customerHistory && customerHistory.customerId === customerId ? customerHistory : null

  /** 切换门店时清空已选明细与客户。 */
  const onStoreChange = (sid: string) => {
    setStoreId(sid)
    setLines([])
    setSalespersonId('')
    setCustomerId('')
    setSerialsByProduct({})
    setExtraStock({})
    setScanMessage(null)
    setError(null)
    setCustomerHistory(null)
    setApprovalId('')
    setParticipants([])
    setGifts([])
    setTradeIn(null)
  }

  const loadSerials = useCallback(async (productId: string) => {
    const res = await fetch(`/api/admin/serial-numbers?productId=${productId}&status=IN_STOCK`)
    if (!res.ok) return
    const data = await res.json()
    setSerialsByProduct((prev) => ({ ...prev, [productId]: data.serialNumbers ?? [] }))
  }, [])

  /** 明细里已锁定的 IMEI：摄像头扫码时据此提前拦截重复。 */
  const scannedImeis = useMemo(
    () => lines.map((l) => l.imei).filter((v): v is string => Boolean(v)),
    [lines],
  )

  /** 扫码开单：按 IMEI 查设备档案，校验通过后自动加入明细。 */
  const handleScan = useCallback(
    async (raw: string) => {
      setScanMessage(null)
      if (!storeId) {
        setScanMessage({ type: 'error', text: '请先选择门店' })
        return
      }
      const checked = validateImei(raw)
      if (!checked.ok) {
        setScanMessage({ type: 'error', text: checked.error })
        return
      }
      if (lines.some((l) => l.imei === checked.imei)) {
        setScanMessage({ type: 'error', text: `设备 ${checked.imei} 已在明细中，不要重复扫描` })
        return
      }
      try {
        const res = await fetch(
          `/api/admin/serial-numbers/lookup?imei=${encodeURIComponent(checked.imei)}`,
        )
        if (res.status === 403) {
          setScanMessage({ type: 'error', text: '无权查看该设备所属门店' })
          return
        }
        const data = await res.json()
        if (!res.ok) {
          setScanMessage({ type: 'error', text: data.error ?? '查询失败' })
          return
        }
        if (!data.found) {
          setScanMessage({
            type: 'error',
            text: `未找到 IMEI ${checked.imei} 的设备档案，无法扫码开单（请先入库建档）`,
          })
          return
        }
        const s = data.serial
        if (s.storeId !== storeId) {
          setScanMessage({
            type: 'error',
            text: `设备 ${s.imei} 属于「${s.storeName}」，不能在当前门店销售`,
          })
          return
        }
        if (s.status !== 'IN_STOCK') {
          setScanMessage({
            type: 'error',
            text: `设备 ${s.imei} 当前状态为「${s.statusLabel}」，不可销售`,
          })
          return
        }
        if (s.productStatus !== 'ACTIVE') {
          setScanMessage({ type: 'error', text: `商品「${s.productName}」已停用，不能销售` })
          return
        }

        setLines((prev) => [
          ...prev,
          {
            key: `scan-${s.id}`,
            productId: s.productId,
            serialNumberId: s.id,
            quantity: 1,
            unitPrice: s.salePrice ?? '0.00',
            discountAmount: '0.00',
            imei: s.imei,
            locked: true,
          },
        ])
        setExtraStock((prev) =>
          prev[s.productId]
            ? prev
            : {
                ...prev,
                [s.productId]: {
                  productId: s.productId,
                  sku: s.productSku,
                  productName: s.productName,
                  categoryCode: s.categoryCode,
                  categoryName: s.categoryName,
                  quantity: 1,
                  salePrice: s.salePrice,
                  avgCost: '0.0000',
                },
              },
        )
        setScanMessage({ type: 'ok', text: `已加入：${s.productName}（IMEI ${s.imei}）` })
      } catch {
        setScanMessage({ type: 'error', text: '网络错误，未能查询该 IMEI' })
      }
    },
    [storeId, lines],
  )

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: `l${Date.now()}${prev.length}`,
        productId: '',
        serialNumberId: '',
        quantity: 1,
        unitPrice: '0.00',
        discountAmount: '0.00',
      },
    ])
  }

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key))
  }

  const updateLine = (key: string, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  const onProductChange = (key: string, productId: string) => {
    const item = stock.find((s) => s.productId === productId)
    updateLine(key, {
      productId,
      serialNumberId: '',
      quantity: 1,
      unitPrice: item?.salePrice ?? '0.00',
    })
    if (item?.categoryCode === 'USED_PHONE') {
      void loadSerials(productId)
    }
  }

  const updatePayment = (key: string, patch: Partial<PaymentLine>) => {
    setPayments((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  }

  // 金额汇总
  const totals = useMemo(() => {
    let subtotal = 0
    let lineDiscount = 0
    for (const l of lines) {
      const sub = toCents(l.unitPrice) * Math.max(0, Math.floor(l.quantity || 0))
      const dis = Math.min(toCents(l.discountAmount), sub)
      subtotal += sub
      lineDiscount += dis
    }
    const orderDis = toCents(orderDiscount)
    const afterLine = subtotal - lineDiscount
    const appliedOrderDis = Math.min(orderDis, afterLine)
    const total = afterLine - appliedOrderDis
    const discountTotal = lineDiscount + appliedOrderDis
    const rate = subtotal > 0 ? total / subtotal : 1
    return { subtotal, discountTotal, appliedOrderDis, total, rate }
  }, [lines, orderDiscount])

  const paidTotal = useMemo(
    () => payments.reduce((acc, p) => acc + toCents(p.amount), 0),
    [payments],
  )
  const tradeInDeduct = tradeIn ? toCents(tradeIn.deductAmount) : 0
  /** 旧机抵扣不是销售折扣，从应收里单独减掉，后端也是这个口径。 */
  const receivableTotal = Math.max(0, totals.total - tradeInDeduct)
  const unpaidTotal = Math.max(0, receivableTotal - paidTotal)
  const participantSum = participants.reduce((a, p) => a + Math.round(Number(p.shareRatio) * 100), 0)

  const rateBelowLimit =
    minDiscountRate !== null && totals.subtotal > 0 && totals.rate < Number(minDiscountRate)

  /** 溢价开单：申报价高于商品档案售价，与超权限折扣一样需要审批单。 */
  const overPriceCount = useMemo(
    () =>
      lines.filter((l) => {
        const listPrice =
          stock.find((s) => s.productId === l.productId)?.salePrice ?? extraStock[l.productId]?.salePrice
        return !!listPrice && toCents(l.unitPrice) > toCents(listPrice)
      }).length,
    [lines, stock, extraStock],
  )

  /** 未维护档案售价的商品：服务端没有可信牌价基准，必须走审批。 */
  const unpricedCount = useMemo(
    () =>
      lines.filter((l) => {
        const item = stock.find((s) => s.productId === l.productId) ?? extraStock[l.productId]
        return !!item && item.salePrice === null
      }).length,
    [lines, stock, extraStock],
  )

  /** 设置错误并把页面滚到顶部提示，避免手机端填错却看不到报错。 */
  const fail = (message: string) => {
    setError(message)
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  const handleSubmit = async () => {
    setError(null)
    if (lines.length === 0) {
      fail('请至少添加一个商品明细')
      return
    }
    for (const [index, l] of lines.entries()) {
      if (!l.productId) {
        fail(`第 ${index + 1} 行未选择商品`)
        return
      }
      const item = stock.find((s) => s.productId === l.productId) ?? extraStock[l.productId]
      if (!l.serialNumberId && item?.categoryCode === 'USED_PHONE') {
        fail(`二手机「${item.productName}」必须选择具体设备（IMEI）`)
        return
      }
      if (!Number.isFinite(Number(l.unitPrice)) || Number(l.unitPrice) <= 0) {
        fail(`第 ${index + 1} 行单价必须大于 0`)
        return
      }
      if (!Number.isFinite(Number(l.discountAmount)) || Number(l.discountAmount) < 0) {
        fail(`第 ${index + 1} 行折扣金额无效`)
        return
      }
      // 扫码明细是具体的一台设备，数量固定为 1，不再做库存数量校验
      if (!l.locked && item && l.quantity > item.quantity) {
        fail(`「${item.productName}」库存不足（可用 ${item.quantity}）`)
        return
      }
    }
    for (const [index, p] of payments.entries()) {
      if (!Number.isFinite(Number(p.amount)) || Number(p.amount) <= 0) {
        fail(`第 ${index + 1} 笔收款金额必须大于 0（无收款请删除该行）`)
        return
      }
    }
    if (totals.total <= 0) {
      fail('应收金额必须大于 0')
      return
    }
    if (paidTotal > receivableTotal) {
      fail(
        `实收合计 ${fromCents(paidTotal)} 超过应收 ${fromCents(receivableTotal)}` +
          (tradeInDeduct ? '（已扣除旧机抵扣）' : ''),
      )
      return
    }
    if (participants.length > 0 && participantSum !== 100) {
      fail(`业绩分配比例合计必须为 100%，当前 ${(participantSum / 100).toFixed(2)}%`)
      return
    }
    if (rateBelowLimit && !approvalId) {
      fail('折扣超出您的权限，请先提交折扣审批并选择已批准的审批单')
      return
    }
    if (overPriceCount > 0 && !approvalId) {
      fail('存在高于档案售价的申报价（溢价开单），请选择已批准的审批单后开单')
      return
    }
    if (unpricedCount > 0 && !approvalId) {
      fail('有商品未维护档案售价，无法自动校验折扣，请选择已批准的审批单后开单')
      return
    }
    if (tradeIn && toCents(tradeIn.deductAmount) > toCents(tradeIn.recyclePrice)) {
      fail('旧机抵扣金额不能超过回收价')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/sales-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          orderDate,
          salespersonId: salespersonId || undefined,
          customerId: customerId || undefined,
          customerName: customerId ? undefined : customerName || undefined,
          customerPhone: customerId ? undefined : customerPhone || undefined,
          customerSource: customerSource || undefined,
          orderDiscountAmount: fromCents(totals.appliedOrderDis),
          discountReason: discountReason || undefined,
          approvalId: approvalId || undefined,
          warrantyDays: Number(warrantyDays) || 0,
          afterSalesPromise: afterSalesPromise || undefined,
          notes: notes || undefined,
          idempotencyKey,
          items: lines.map((l) => ({
            productId: l.productId,
            serialNumberId: l.serialNumberId || undefined,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountAmount: l.discountAmount,
          })),
          payments: payments.map((p) => ({
            method: p.method,
            amount: p.amount,
            referenceNo: p.referenceNo || undefined,
            stage: p.stage,
          })),
          participants:
            participants.length > 0
              ? participants.map((p) => ({
                  employeeId: p.employeeId,
                  role: p.role,
                  shareRatio: Number(p.shareRatio),
                }))
              : undefined,
          gifts:
            gifts.length > 0
              ? gifts.map((g) => ({
                  ...(g.productId ? { productId: g.productId } : {}),
                  name: g.name,
                  quantity: g.quantity,
                }))
              : undefined,
          tradeIn: tradeIn
            ? {
                ...(tradeIn.brand ? { brand: tradeIn.brand } : {}),
                ...(tradeIn.model ? { model: tradeIn.model } : {}),
                ...(tradeIn.imei ? { imei: tradeIn.imei } : {}),
                grade: tradeIn.grade,
                inspectionNotes: tradeIn.inspectionNotes || undefined,
                recyclePrice: tradeIn.recyclePrice,
                deductAmount: tradeIn.deductAmount,
              }
            : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        fail(data.error ?? '开单失败')
        return
      }
      router.push(`/admin/sales-orders?created=${data.orderNo}`)
      router.refresh()
    } catch {
      fail('网络错误，开单未提交')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div ref={errorRef} className="scroll-mt-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      )}

      {/* 基本信息 */}
      <Card>
        <CardHeader>
          <CardTitle>基本信息</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="store">门店</Label>
            <select
              id="store"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={storeId}
              onChange={(e) => onStoreChange(e.target.value)}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="orderDate">销售日期</Label>
            <Input
              id="orderDate"
              type="date"
              value={orderDate}
              onChange={(e) => setOrderDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="salesperson">销售员</Label>
            <select
              id="salesperson"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={salespersonId}
              onChange={(e) => setSalespersonId(e.target.value)}
            >
              <option value="">不指定</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.position ? `（${e.position}）` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="customer">客户</Label>
            <select
              id="customer"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">新客户 / 散客</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone ? `（${c.phone}）` : ''}
                </option>
              ))}
            </select>
          </div>
          {!customerId && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="customerName">新客户姓名（选填）</Label>
                <Input
                  id="customerName"
                  value={customerName}
                  placeholder="填写后自动建档"
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="customerPhone">联系电话（选填）</Label>
                <Input
                  id="customerPhone"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="customerSource">客户来源（选填）</Label>
            <Input
              id="customerSource"
              value={customerSource}
              placeholder="如：门店自然客流 / 老客介绍 / 线上"
              onChange={(e) => setCustomerSource(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* 客户历史：只展示购买与维修摘要，不含成本/毛利 */}
      {customerId && visibleHistory && (
        <Card>
          <CardHeader>
            <CardTitle>
              客户历史记录
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {visibleHistory.customerType === 'RETURNING' ? '老客户' : '新客户'} ·{' '}
                购买 {visibleHistory.orders.length} 单 · 维修 {visibleHistory.repairs.length} 单
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">历史购买（最近 20 单）</p>
              {visibleHistory.orders.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无购买记录</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {visibleHistory.orders.map((o) => (
                    <li key={o.id} className="flex justify-between gap-2 rounded bg-muted/30 px-2 py-1">
                      <span>
                        {o.date} {o.orderNo}（{o.itemCount} 件）
                      </span>
                      <span>
                        ¥{o.totalAmount} / 收 ¥{o.paidAmount}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">历史维修（最近 20 单）</p>
              {visibleHistory.repairs.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无维修记录</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {visibleHistory.repairs.map((r) => (
                    <li key={r.id} className="flex justify-between gap-2 rounded bg-muted/30 px-2 py-1">
                      <span>
                        {r.date} {r.repairNo} {r.deviceModel ?? ''}
                      </span>
                      <span>报价 ¥{r.quotedAmount}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 扫码开单 */}
      <Card>
        <CardHeader>
          <CardTitle>扫码开单</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <ImeiScanInput
            onScan={handleScan}
            placeholder="扫描设备 IMEI（回车确认），自动加入明细"
            scanned={scannedImeis}
          />
          <p className="text-xs text-muted-foreground">
            仅支持已建档且在库的单台设备。扫到后自动带出商品与售价，数量固定为 1。
          </p>
          {scanMessage && (
            <Alert variant={scanMessage.type === 'error' ? 'danger' : 'success'}>
              {scanMessage.text}
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* 商品明细 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>商品明细</CardTitle>
          <Button type="button" size="sm" onClick={addLine} disabled={loading}>
            添加商品
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {lines.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {loading ? '正在加载门店库存…' : '点击「添加商品」开始开单。只列出当前有库存的商品。'}
            </p>
          )}
          {lines.map((line) => {
            const item =
              stock.find((s) => s.productId === line.productId) ?? extraStock[line.productId]
            const isUsed = item?.categoryCode === 'USED_PHONE'
            const serials = serialsByProduct[line.productId] ?? []
            const lineSub = toCents(line.unitPrice) * Math.max(0, Math.floor(line.quantity || 0))
            const lineDis = Math.min(toCents(line.discountAmount), lineSub)
            return (
              <div
                key={line.key}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1.4fr_80px_110px_110px_90px_40px]"
              >
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">商品</Label>
                  {line.locked ? (
                    <div className="flex h-9 items-center rounded-md border bg-muted/30 px-2 text-sm">
                      {item ? `${item.productName}（${item.categoryName}）` : '—'}
                    </div>
                  ) : (
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={line.productId}
                      onChange={(e) => onProductChange(line.key, e.target.value)}
                    >
                      <option value="">请选择</option>
                      {stock.map((s) => (
                        <option key={s.productId} value={s.productId}>
                          {s.productName}（{s.categoryName}，库存 {s.quantity}）
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    {line.locked
                      ? '设备（扫码）'
                      : isUsed
                        ? '设备（IMEI，必选）'
                        : '设备（仅二手机）'}
                  </Label>
                  {line.locked ? (
                    <div className="flex h-9 items-center rounded-md border bg-muted/30 px-2 font-mono text-sm">
                      {line.imei}
                    </div>
                  ) : isUsed ? (
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={line.serialNumberId}
                      onChange={(e) => updateLine(line.key, { serialNumberId: e.target.value })}
                    >
                      <option value="">请选择设备</option>
                      {serials.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.imei}
                          {s.grade ? `（${s.grade}）` : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input value="—" disabled />
                  )}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">数量</Label>
                  <Input
                    type="number"
                    min={1}
                    max={isUsed || line.locked ? 1 : item?.quantity ?? 1}
                    value={line.quantity}
                    disabled={isUsed || line.locked}
                    onChange={(e) =>
                      updateLine(line.key, { quantity: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">单价</Label>
                  <Input
                    value={line.unitPrice}
                    onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">行折扣</Label>
                  <Input
                    value={line.discountAmount}
                    onChange={(e) => updateLine(line.key, { discountAmount: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">行金额</Label>
                  <div className="flex h-9 items-center text-sm font-medium">
                    {fromCents(lineSub - lineDis)}
                  </div>
                </div>
                <div className="flex items-end">
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeLine(line.key)}>
                    删除
                  </Button>
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* 多员工业绩分配 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>员工业绩分配</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setParticipants((prev) => [
                ...prev,
                {
                  key: `pa${Date.now()}${prev.length}`,
                  employeeId: '',
                  role: prev.length === 0 ? 'ROLE_MAIN' : 'ROLE_ASSIST',
                  shareRatio: prev.length === 0 ? '1' : '0',
                },
              ])
            }
            disabled={loading}
          >
            添加参与人
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">
            不填写则默认全部业绩归主销售。填写后比例合计必须为 100%，提成按各自规则拆分。
          </p>
          {participants.map((p) => (
            <div key={p.key} className="grid gap-2 sm:grid-cols-[1fr_120px_100px_48px]">
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={p.employeeId}
                onChange={(e) =>
                  setParticipants((prev) =>
                    prev.map((x) => (x.key === p.key ? { ...x, employeeId: e.target.value } : x)),
                  )
                }
              >
                <option value="">请选择员工</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={p.role}
                onChange={(e) =>
                  setParticipants((prev) =>
                    prev.map((x) =>
                      x.key === p.key
                        ? { ...x, role: e.target.value as 'ROLE_MAIN' | 'ROLE_ASSIST' }
                        : x,
                    )
                  )
                }
              >
                <option value="ROLE_MAIN">主销售</option>
                <option value="ROLE_ASSIST">协助销售</option>
              </select>
              <Input
                value={p.shareRatio}
                onChange={(e) =>
                  setParticipants((prev) =>
                    prev.map((x) => (x.key === p.key ? { ...x, shareRatio: e.target.value } : x)),
                  )
                }
                placeholder="比例 0~1"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setParticipants((prev) => prev.filter((x) => x.key !== p.key))}
              >
                删
              </Button>
            </div>
          ))}
          {participants.length > 0 && (
            <p className={participantSum === 100 ? 'text-sm' : 'text-sm text-destructive'}>
              合计 {(participantSum / 100).toFixed(0)}%{participantSum !== 100 ? '（必须为 100%）' : ''}
            </p>
          )}
        </CardContent>
      </Card>

      {/* 赠品 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>赠品</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setGifts((prev) => [
                ...prev,
                { key: `g${Date.now()}${prev.length}`, productId: '', name: '', quantity: 1 },
              ])
            }
          >
            添加赠品
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">
            选择系统内商品会扣减库存并计入成本；随手送的小物件直接填名称即可。
          </p>
          {gifts.map((g) => (
            <div key={g.key} className="grid gap-2 sm:grid-cols-[1fr_1fr_80px_48px]">
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={g.productId}
                onChange={(e) => {
                  const item = stock.find((s) => s.productId === e.target.value)
                  setGifts((prev) =>
                    prev.map((x) =>
                      x.key === g.key
                        ? { ...x, productId: e.target.value, name: item?.productName ?? x.name }
                        : x,
                    ),
                  )
                }}
              >
                <option value="">不关联商品</option>
                {stock.map((s) => (
                  <option key={s.productId} value={s.productId}>
                    {s.productName}（库存 {s.quantity}）
                  </option>
                ))}
              </select>
              <Input
                value={g.name}
                onChange={(e) =>
                  setGifts((prev) =>
                    prev.map((x) => (x.key === g.key ? { ...x, name: e.target.value } : x)),
                  )
                }
                placeholder="赠品名称"
              />
              <Input
                type="number"
                min={1}
                value={g.quantity}
                onChange={(e) =>
                  setGifts((prev) =>
                    prev.map((x) =>
                      x.key === g.key ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x,
                    ),
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setGifts((prev) => prev.filter((x) => x.key !== g.key))}
              >
                删
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 以旧换新 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>以旧换新（旧机回收）</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setTradeIn(
                tradeIn
                  ? null
                  : {
                      brand: '',
                      model: '',
                      imei: '',
                      grade: 'GRADE_A',
                      inspectionNotes: '',
                      recyclePrice: '0.00',
                      deductAmount: '0.00',
                    },
              )
            }
          >
            {tradeIn ? '取消回收' : '添加旧机'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {!tradeIn ? (
            <p className="text-sm text-muted-foreground">本单没有旧机回收。</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                旧机按回收单独立记账：回收价是收购成本，抵扣金额从客户应付中扣除，不进商品折扣。
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label>旧机品牌</Label>
                  <Input
                    value={tradeIn.brand}
                    onChange={(e) => setTradeIn({ ...tradeIn, brand: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>旧机型号</Label>
                  <Input
                    value={tradeIn.model}
                    onChange={(e) => setTradeIn({ ...tradeIn, model: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>旧机 IMEI（选填）</Label>
                  <Input
                    value={tradeIn.imei}
                    onChange={(e) => setTradeIn({ ...tradeIn, imei: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>验机等级</Label>
                  <select
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={tradeIn.grade}
                    onChange={(e) => setTradeIn({ ...tradeIn, grade: e.target.value })}
                  >
                    <option value="GRADE_A">A 级（成色好）</option>
                    <option value="GRADE_B">B 级（有使用痕迹）</option>
                    <option value="GRADE_C">C 级（明显瑕疵）</option>
                    <option value="REJECTED">拒收</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label>回收价（收购成本）</Label>
                  <Input
                    value={tradeIn.recyclePrice}
                    onChange={(e) => setTradeIn({ ...tradeIn, recyclePrice: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>实际抵扣金额</Label>
                  <Input
                    value={tradeIn.deductAmount}
                    onChange={(e) => setTradeIn({ ...tradeIn, deductAmount: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>验机备注</Label>
                  <Input
                    value={tradeIn.inspectionNotes}
                    placeholder="如：屏幕划痕、电池老化"
                    onChange={(e) => setTradeIn({ ...tradeIn, inspectionNotes: e.target.value })}
                  />
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* 售后与折扣审批 */}
      <Card>
        <CardHeader>
          <CardTitle>售后与折扣审批</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="warrantyDays">保修天数</Label>
            <Input
              id="warrantyDays"
              type="number"
              min={0}
              value={warrantyDays}
              onChange={(e) => setWarrantyDays(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="afterSalesPromise">售后承诺</Label>
            <Input
              id="afterSalesPromise"
              value={afterSalesPromise}
              placeholder="如：7 天无理由退货"
              onChange={(e) => setAfterSalesPromise(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="discountReason">原因说明（折扣较大或溢价开单时必填）</Label>
            <Input
              id="discountReason"
              value={discountReason}
              onChange={(e) => setDiscountReason(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="approval">已批准的折扣 / 溢价审批单</Label>
            <select
              id="approval"
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={approvalId}
              onChange={(e) => setApprovalId(e.target.value)}
            >
              <option value="">不使用审批单</option>
              {approvals.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.approvalNo} · 原价 ¥{a.subtotalAmount} → 审批 ¥{a.totalAmount}（
                  {Number(a.discountRate) > 1
                    ? `溢价 ${((Number(a.discountRate) - 1) * 100).toFixed(0)}%`
                    : `${(Number(a.discountRate) * 10).toFixed(2)} 折`}
                  ）
                </option>
              ))}
            </select>
            {rateBelowLimit && !approvalId && (
              <p className="text-sm text-destructive">
                当前折扣低于您的权限，必须选择一张已批准的审批单才能开单。
              </p>
            )}
            {overPriceCount > 0 && !approvalId && (
              <p className="text-sm text-destructive">
                有 {overPriceCount} 项申报价高于档案售价（溢价开单），必须选择已批准的审批单。
              </p>
            )}
            {unpricedCount > 0 && !approvalId && (
              <p className="text-sm text-destructive">
                有 {unpricedCount} 项商品未维护档案售价，必须选择已批准的审批单。
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 金额与收款 */}
      <Card>
        <CardHeader>
          <CardTitle>金额与收款</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="orderDiscount">整单折扣</Label>
              <Input
                id="orderDiscount"
                value={orderDiscount}
                onChange={(e) => setOrderDiscount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>折扣前小计</Label>
              <div className="flex h-9 items-center text-sm">{fromCents(totals.subtotal)}</div>
            </div>
            <div className="space-y-1.5">
              <Label>折扣合计</Label>
              <div className="flex h-9 items-center text-sm">{fromCents(totals.discountTotal)}</div>
            </div>
            <div className="space-y-1.5">
              <Label>应收金额</Label>
              <div className="flex h-9 items-center text-lg font-semibold">
                {fromCents(receivableTotal)}
              </div>
              {tradeInDeduct > 0 && (
                <span className="text-xs text-muted-foreground">
                  商品 ¥{fromCents(totals.total)} − 旧机抵扣 ¥{fromCents(tradeInDeduct)}
                </span>
              )}
            </div>
          </div>

          <div className="text-sm">
            综合折扣率：
            <span className={rateBelowLimit ? 'font-semibold text-destructive' : 'font-medium'}>
              {' '}
              {(totals.rate * 10).toFixed(2)} 折
            </span>
            {minDiscountRate && (
              <span className="ml-2 text-muted-foreground">
                （您的权限最低 {(Number(minDiscountRate) * 10).toFixed(0)} 折，低于需老板审批）
              </span>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>收款方式（可组合）</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setPayments((prev) => [
                    ...prev,
                    {
                      key: `p${Date.now()}${prev.length}`,
                      method: 'WECHAT',
                      amount: '0.00',
                      referenceNo: '',
                      stage: 'FULL',
                    },
                  ])
                }
              >
                添加收款
              </Button>
            </div>
            {payments.map((p, pIndex) => (
              <div
                key={p.key}
                className="grid gap-2 rounded-md border p-2 sm:border-0 sm:p-0 sm:grid-cols-[120px_110px_140px_1fr_60px]"
              >
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground sm:hidden">第 {pIndex + 1} 笔 · 方式</Label>
                  <select
                    aria-label={`第 ${pIndex + 1} 笔支付方式`}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={p.method}
                    onChange={(e) => updatePayment(p.key, { method: e.target.value })}
                  >
                    {PAYMENT_OPTIONS.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground sm:hidden">收款阶段</Label>
                  <select
                    aria-label={`第 ${pIndex + 1} 笔收款阶段`}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={p.stage}
                    onChange={(e) =>
                      updatePayment(p.key, {
                        stage: e.target.value as 'DEPOSIT' | 'BALANCE' | 'FULL',
                      })
                    }
                  >
                    {STAGE_OPTIONS.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground sm:hidden">金额</Label>
                  <Input
                    aria-label={`第 ${pIndex + 1} 笔金额`}
                    value={p.amount}
                    onChange={(e) => updatePayment(p.key, { amount: e.target.value })}
                    placeholder="金额"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground sm:hidden">流水号（选填）</Label>
                  <Input
                    aria-label={`第 ${pIndex + 1} 笔支付流水号`}
                    value={p.referenceNo}
                    onChange={(e) => updatePayment(p.key, { referenceNo: e.target.value })}
                    placeholder="支付流水号（选填）"
                  />
                </div>
                {payments.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPayments((prev) => prev.filter((x) => x.key !== p.key))}
                  >
                    删除
                  </Button>
                )}
              </div>
            ))}
            <div className="flex items-center gap-3 text-sm">
              <span>
                实收合计：<span className="font-medium">{fromCents(paidTotal)}</span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setPayments((prev) =>
                    prev.map((p, i) =>
                      i === 0 ? { ...p, amount: fromCents(receivableTotal), stage: 'FULL' } : p,
                    ),
                  )
                }
              >
                首笔填应收
              </Button>
              {paidTotal > receivableTotal ? (
                <span className="text-destructive">
                  超出应收 {fromCents(paidTotal - receivableTotal)}
                </span>
              ) : unpaidTotal > 0 ? (
                <span className="text-amber-600">
                  未收 {fromCents(unpaidTotal)}（自动生成应收单，后续在应收模块收款）
                </span>
              ) : (
                <span className="text-muted-foreground">已收齐</span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">备注</Label>
            <Input id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
            <Button
              type="button"
              className="h-10"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? '提交中…' : unpaidTotal > 0 ? '确认开单（部分收款）' : '确认开单并收款'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => router.push('/admin/sales-orders')}
            >
              取消
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
