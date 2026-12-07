'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Sheet } from '@/components/ui/sheet'
import { TableSkeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { COMMON_FAULTS, REPAIR_STATUS_NAMES } from '@/lib/repair'

type Store = { id: string; name: string }
type Employee = { id: string; name: string; storeId: string }
type Product = {
  id: string
  name: string
  sku: string
  storeId: string
  salePrice: string
  stock: Record<string, number>
}

type PartRow = {
  id: string
  productId: string
  productName: string
  quantity: number
  unitPrice: string
  amount: string
  partsIssued: boolean
}

type Row = {
  id: string
  orderNo: string
  storeId: string
  storeName: string
  status: string
  statusName: string
  receivedDate: string
  completedAt: string | null
  deliveredAt: string | null
  customerName: string | null
  customerPhone: string | null
  deviceBrand: string | null
  deviceModel: string | null
  deviceImei: string | null
  deviceColor: string | null
  faultDesc: string
  diagnosis: string | null
  repairResult: string | null
  technicianId: string | null
  technicianName: string | null
  laborAmount: string
  partsAmount: string
  quotedAmount: string
  paidAmount: string
  partsCost: string
  grossProfit: string
  payMethod: string | null
  warrantyDays: number
  warrantyUntil: string | null
  notes: string | null
  parts: PartRow[]
  commissionAmount: string
}

type Summary = {
  byStatus: { status: string; statusName: string; count: number }[]
  paidTotal: string
  profitTotal: string
  commissionTotal: string
}

type PartDraft = { productId: string; quantity: string; unitPrice: string }

const STATUS_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'RECEIVED', label: '已接单' },
  { value: 'COMPLETED', label: '已完工' },
  { value: 'DELIVERED', label: '已取机' },
  { value: 'CANCELLED', label: '已取消' },
]

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'secondary' | 'danger'> = {
  RECEIVED: 'secondary',
  IN_REPAIR: 'warning',
  COMPLETED: 'warning',
  DELIVERED: 'success',
  CANCELLED: 'danger',
}

/** 下一步可执行的动作文案。三段式：已接单 → 已完工 → 已取机。 */
const NEXT_ACTION: Record<string, { to: string; label: string }> = {
  RECEIVED: { to: 'COMPLETED', label: '完工' },
  COMPLETED: { to: 'DELIVERED', label: '客户取机' },
}

/**
 * 可以一键结单的状态：把「完工 → 取机」压成一次提交。
 * IN_REPAIR 只对历史工单有效，新工单不会再进入该状态。
 */
function canQuickFinish(status: string): boolean {
  return status === 'RECEIVED' || status === 'IN_REPAIR'
}

const PAY_METHODS = [
  { code: 'CASH', name: '现金' },
  { code: 'WECHAT', name: '微信' },
  { code: 'ALIPAY', name: '支付宝' },
  { code: 'BANK_CARD', name: '银行卡' },
  { code: 'OTHER', name: '其他' },
]

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

function money(v: string | number): string {
  return `¥${Number(v).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

const emptyForm = {
  storeId: '',
  receivedDate: todayStr(),
  customerName: '',
  customerPhone: '',
  deviceBrand: '',
  deviceModel: '',
  deviceImei: '',
  deviceColor: '',
  faultDesc: '',
  diagnosis: '',
  technicianId: '',
  laborAmount: '',
  warrantyDays: '90',
  notes: '',
}

export function RepairManager({
  stores,
  employees,
  products,
  canWrite,
}: {
  stores: Store[]
  employees: Employee[]
  products: Product[]
  canWrite: boolean
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // 筛选
  const [status, setStatus] = useState('')
  const [storeId, setStoreId] = useState('')
  const [keyword, setKeyword] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  // 接单表单
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [formParts, setFormParts] = useState<PartDraft[]>([])

  // 流转面板
  const [flowTarget, setFlowTarget] = useState<Row | null>(null)
  const [flowTo, setFlowTo] = useState('')
  const [flowForm, setFlowForm] = useState({
    technicianId: '',
    diagnosis: '',
    repairResult: '',
    laborAmount: '',
    paidAmount: '',
    payMethod: 'WECHAT',
    warrantyDays: '90',
    cancelReason: '',
    notes: '',
  })
  const [flowParts, setFlowParts] = useState<PartDraft[]>([])

  // 一键结单面板：一次填完师傅、用料、收款，直接从已接单/维修中跳到已取机
  const [quickTarget, setQuickTarget] = useState<Row | null>(null)
  const [quickForm, setQuickForm] = useState({
    technicianId: '',
    laborAmount: '',
    repairResult: '',
    payMethod: 'WECHAT',
    warrantyDays: '90',
    notes: '',
  })
  const [quickParts, setQuickParts] = useState<PartDraft[]>([])
  /** 用户手改过实收金额后覆盖自动报价；null 表示跟随报价。 */
  const [paidOverride, setPaidOverride] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (storeId) params.set('storeId', storeId)
    if (keyword.trim()) params.set('keyword', keyword.trim())
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/repair-orders?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '加载失败')
      setRows(data.orders)
      setSummary(data.summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [status, storeId, keyword, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const formEmployees = useMemo(
    () => employees.filter((e) => !form.storeId || e.storeId === form.storeId),
    [employees, form.storeId],
  )

  const formProducts = useMemo(
    () => products.filter((p) => !form.storeId || p.storeId === form.storeId),
    [products, form.storeId],
  )

  const flowProducts = useMemo(
    () => products.filter((p) => !flowTarget || p.storeId === flowTarget.storeId),
    [products, flowTarget],
  )

  const flowEmployees = useMemo(
    () => employees.filter((e) => !flowTarget || e.storeId === flowTarget.storeId),
    [employees, flowTarget],
  )

  const quickProducts = useMemo(
    () => products.filter((p) => !quickTarget || p.storeId === quickTarget.storeId),
    [products, quickTarget],
  )

  const quickEmployees = useMemo(
    () => employees.filter((e) => !quickTarget || e.storeId === quickTarget.storeId),
    [employees, quickTarget],
  )

  /** 一键结单的实时报价 = 手工费 + 配件合计。 */
  const quickQuote = useMemo(() => {
    const labor = Number(quickForm.laborAmount) || 0
    const parts = quickParts.reduce(
      (sum, p) => sum + (Number(p.unitPrice) || 0) * (Number(p.quantity) || 0),
      0,
    )
    return labor + parts
  }, [quickForm.laborAmount, quickParts])

  /** 实收默认等于报价，省一次输入；手改后以手改为准。 */
  const quickPaidText = paidOverride ?? quickQuote.toFixed(2)

  function stockOf(p: Product, sid: string): number {
    return p.stock[sid] ?? 0
  }

  function openCreate() {
    setForm({ ...emptyForm, storeId: stores[0]?.id ?? '', receivedDate: todayStr() })
    setFormParts([])
    setFormOpen(true)
  }

  function addPart(setter: (v: PartDraft[]) => void, list: PartDraft[]) {
    setter([...list, { productId: '', quantity: '1', unitPrice: '' }])
  }

  function updatePart(
    setter: (v: PartDraft[]) => void,
    list: PartDraft[],
    idx: number,
    patch: Partial<PartDraft>,
  ) {
    setter(list.map((p, i) => (i === idx ? { ...p, ...patch } : p)))
  }

  function removePart(setter: (v: PartDraft[]) => void, list: PartDraft[], idx: number) {
    setter(list.filter((_, i) => i !== idx))
  }

  /** 选配件时带出默认售价。 */
  function pickProduct(
    setter: (v: PartDraft[]) => void,
    list: PartDraft[],
    idx: number,
    productId: string,
  ) {
    const prod = products.find((p) => p.id === productId)
    updatePart(setter, list, idx, { productId, unitPrice: prod?.salePrice ?? '' })
  }

  /** 渲染配件编辑表格。 */
  function renderPartsEditor(
    list: PartDraft[],
    setter: (v: PartDraft[]) => void,
    available: Product[],
    sid: string,
  ) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-muted-foreground">用料清单</Label>
          <Button size="sm" variant="ghost" onClick={() => addPart(setter, list)}>
            <Plus className="h-3.5 w-3.5" />
            加配件
          </Button>
        </div>
        {list.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            暂无配件。纯手工维修可留空，完工时再报料也行。
          </p>
        ) : (
          list.map((p, idx) => (
            <div key={idx} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-6">
                <Select
                  value={p.productId}
                  onChange={(e) => pickProduct(setter, list, idx, e.target.value)}
                >
                  <option value="">选择配件</option>
                  {available.map((prod) => (
                    <option key={prod.id} value={prod.id}>
                      {prod.name}（库存 {stockOf(prod, sid)}）
                    </option>
                  ))}
                </Select>
              </div>
              <div className="col-span-2">
                <Input
                  type="number"
                  min={1}
                  value={p.quantity}
                  onChange={(e) => updatePart(setter, list, idx, { quantity: e.target.value })}
                  placeholder="数量"
                />
              </div>
              <div className="col-span-3">
                <Input
                  inputMode="decimal"
                  value={p.unitPrice}
                  onChange={(e) => updatePart(setter, list, idx, { unitPrice: e.target.value })}
                  placeholder="单价"
                />
              </div>
              <div className="col-span-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => removePart(setter, list, idx)}
                  aria-label="移除配件"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    )
  }

  async function submitCreate() {
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const parts = formParts
        .filter((p) => p.productId)
        .map((p) => ({
          productId: p.productId,
          quantity: Number(p.quantity) || 1,
          unitPrice: p.unitPrice || '0',
          notes: '',
        }))
      const res = await fetch('/api/admin/repair-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          technicianId: form.technicianId || null,
          laborAmount: form.laborAmount || '0',
          warrantyDays: Number(form.warrantyDays) || 0,
          parts,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '接单失败')
      setMessage(`已接单 ${data.orderNo}`)
      setFormOpen(false)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '接单失败')
    } finally {
      setSubmitting(false)
    }
  }

  /** 打开流转面板，按目标状态预填。 */
  function openFlow(row: Row, to: string) {
    setFlowTarget(row)
    setFlowTo(to)
    setFlowForm({
      technicianId: row.technicianId ?? '',
      diagnosis: row.diagnosis ?? '',
      repairResult: row.repairResult ?? '',
      laborAmount: row.laborAmount,
      paidAmount: row.quotedAmount,
      payMethod: 'WECHAT',
      warrantyDays: String(row.warrantyDays || 90),
      cancelReason: '',
      notes: row.notes ?? '',
    })
    setFlowParts(
      row.parts.map((p) => ({
        productId: p.productId,
        quantity: String(p.quantity),
        unitPrice: p.unitPrice,
      })),
    )
  }

  async function submitFlow() {
    if (!flowTarget) return
    if (flowTo === 'COMPLETED' && !flowForm.technicianId) {
      setError('完工前请先选择维修师傅')
      return
    }
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const payload: Record<string, unknown> = { to: flowTo }
      if (flowTo === 'COMPLETED') {
        payload.technicianId = flowForm.technicianId
        payload.diagnosis = flowForm.diagnosis
        payload.repairResult = flowForm.repairResult
        payload.laborAmount = flowForm.laborAmount || '0'
        payload.parts = flowParts
          .filter((p) => p.productId)
          .map((p) => ({
            productId: p.productId,
            quantity: Number(p.quantity) || 1,
            unitPrice: p.unitPrice || '0',
            notes: '',
          }))
      }
      if (flowTo === 'DELIVERED') {
        payload.paidAmount = flowForm.paidAmount || '0'
        payload.payMethod = Number(flowForm.paidAmount || 0) > 0 ? flowForm.payMethod : null
        payload.warrantyDays = Number(flowForm.warrantyDays) || 0
        payload.notes = flowForm.notes
      }
      if (flowTo === 'CANCELLED') {
        payload.cancelReason = flowForm.cancelReason
      }

      const res = await fetch(`/api/admin/repair-orders/${flowTarget.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '操作失败')
      setMessage(
        `${flowTarget.orderNo} 已更新为「${REPAIR_STATUS_NAMES[flowTo] ?? flowTo}」`,
      )
      setFlowTarget(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setSubmitting(false)
    }
  }

  /** 打开一键结单面板：带出已有师傅、用料和报价。 */
  function openQuick(row: Row) {
    setQuickTarget(row)
    setPaidOverride(null)
    setQuickForm({
      technicianId: row.technicianId ?? '',
      laborAmount: row.laborAmount,
      repairResult: row.repairResult ?? '',
      payMethod: 'WECHAT',
      warrantyDays: String(row.warrantyDays || 90),
      notes: row.notes ?? '',
    })
    setQuickParts(
      row.parts.map((p) => ({
        productId: p.productId,
        quantity: String(p.quantity),
        unitPrice: p.unitPrice,
      })),
    )
  }

  async function submitQuick() {
    if (!quickTarget) return
    if (!quickForm.technicianId) {
      setError('请先选择维修师傅')
      return
    }
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const paid = Number(quickPaidText || 0)
      const res = await fetch(`/api/admin/repair-orders/${quickTarget.id}/quick-finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          technicianId: quickForm.technicianId,
          laborAmount: quickForm.laborAmount || '0',
          repairResult: quickForm.repairResult,
          parts: quickParts
            .filter((p) => p.productId)
            .map((p) => ({
              productId: p.productId,
              quantity: Number(p.quantity) || 1,
              unitPrice: p.unitPrice || '0',
              notes: '',
            })),
          paidAmount: quickPaidText || '0',
          payMethod: paid > 0 ? quickForm.payMethod : null,
          warrantyDays: Number(quickForm.warrantyDays) || 0,
          notes: quickForm.notes,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '结单失败')
      setMessage(`${quickTarget.orderNo} 已结单，实收 ${money(data.paidAmount ?? '0')}`)
      setQuickTarget(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '结单失败')
    } finally {
      setSubmitting(false)
    }
  }

  const waitingCount = summary?.byStatus.find((s) => s.status === 'COMPLETED')?.count ?? 0
  const receivedCount = summary?.byStatus.find((s) => s.status === 'RECEIVED')?.count ?? 0

  return (
    <div className="space-y-4">
      {/* 汇总 */}
      {summary && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">待修设备</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{receivedCount}</p>
            <p className="mt-1 text-xs text-muted-foreground">已接单未完工</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">完工待取机</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-amber-600">
              {waitingCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">已完工未收款</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">已取机营收</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {money(summary.paidTotal)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">毛利 {money(summary.profitTotal)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">产生提成</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {money(summary.commissionTotal)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">归属维修师傅</p>
          </Card>
        </div>
      )}

      {/* 筛选栏 */}
      <Card className="p-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              options={STATUS_OPTIONS}
              value={status}
              onChange={setStatus}
              aria-label="工单状态"
              size="sm"
            />
            {canWrite && (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" />
                接单
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {stores.length > 1 && (
              <div>
                <Label className="text-xs text-muted-foreground">门店</Label>
                <Select
                  value={storeId}
                  onChange={(e) => setStoreId(e.target.value)}
                  className="mt-1"
                >
                  <option value="">全部</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label className="text-xs text-muted-foreground">起始日期</Label>
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">截止日期</Label>
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <Input
            placeholder="搜索单号 / 客户 / 手机号 / 机型 / IMEI / 故障"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
      </Card>

      {error && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>
      )}
      {message && (
        <p className="rounded-xl bg-success-soft px-3 py-2 text-sm text-success">{message}</p>
      )}

      {/* 列表 */}
      {loading ? (
        <TableSkeleton rows={6} cols={7} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="暂无维修工单"
          description="接单登记后，这里会显示工单流转进度、配件用料与收款情况。"
          action={
            canWrite ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" />
                接第一单
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* 桌面端表格 */}
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>单号 / 日期</TableHead>
                  <TableHead>客户</TableHead>
                  <TableHead>送修设备</TableHead>
                  <TableHead>故障</TableHead>
                  <TableHead>师傅</TableHead>
                  <TableHead className="text-right">报价</TableHead>
                  <TableHead className="text-right">实收 / 毛利</TableHead>
                  <TableHead>状态</TableHead>
                  {canWrite && <TableHead className="text-right">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <p className="font-medium">{r.orderNo}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.receivedDate} · {r.storeName}
                      </p>
                    </TableCell>
                    <TableCell>
                      <p>{r.customerName || '—'}</p>
                      <p className="text-xs text-muted-foreground">{r.customerPhone || '—'}</p>
                    </TableCell>
                    <TableCell>
                      <p>
                        {[r.deviceBrand, r.deviceModel].filter(Boolean).join(' ') || '—'}
                      </p>
                      {r.deviceImei && (
                        <p className="text-xs text-muted-foreground">IMEI {r.deviceImei}</p>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[220px]">
                      <p className="truncate" title={r.faultDesc}>
                        {r.faultDesc}
                      </p>
                      {r.parts.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          用料 {r.parts.length} 项
                          {r.parts.some((p) => p.partsIssued) ? '（已出库）' : ''}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>{r.technicianName ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(r.quotedAmount)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.status === 'DELIVERED' ? (
                        <>
                          <p>{money(r.paidAmount)}</p>
                          <p className="text-xs text-muted-foreground">
                            毛利 {money(r.grossProfit)}
                          </p>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">未收款</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>
                        {r.statusName}
                      </Badge>
                      {r.warrantyUntil && r.status === 'DELIVERED' && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          保修至 {r.warrantyUntil}
                        </p>
                      )}
                    </TableCell>
                    {canWrite && (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          {canQuickFinish(r.status) && (
                            <Button size="sm" onClick={() => openQuick(r)}>
                              一键结单
                            </Button>
                          )}
                          {NEXT_ACTION[r.status] && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openFlow(r, NEXT_ACTION[r.status].to)}
                            >
                              {NEXT_ACTION[r.status].label}
                            </Button>
                          )}
                          {r.status !== 'DELIVERED' && r.status !== 'CANCELLED' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openFlow(r, 'CANCELLED')}
                            >
                              取消
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* 移动端卡片 */}
          <div className="space-y-2 lg:hidden">
            {rows.map((r) => (
              <Card key={r.id} className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{r.orderNo}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.receivedDate} · {r.storeName}
                    </p>
                  </div>
                  <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>{r.statusName}</Badge>
                </div>
                <p className="mt-2 text-sm">
                  {[r.deviceBrand, r.deviceModel].filter(Boolean).join(' ') || '未填机型'}
                </p>
                <p className="text-xs text-muted-foreground">{r.faultDesc}</p>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {r.customerName || '—'} · {r.technicianName || '未指定师傅'}
                  </span>
                  <span className="tabular-nums">报价 {money(r.quotedAmount)}</span>
                </div>
                {canWrite && (
                  <div className="mt-2 flex gap-2">
                    {canQuickFinish(r.status) && (
                      <Button size="sm" className="flex-1" onClick={() => openQuick(r)}>
                        一键结单
                      </Button>
                    )}
                    {NEXT_ACTION[r.status] && (
                      <Button
                        size="sm"
                        variant={canQuickFinish(r.status) ? 'ghost' : 'default'}
                        className={canQuickFinish(r.status) ? '' : 'flex-1'}
                        onClick={() => openFlow(r, NEXT_ACTION[r.status].to)}
                      >
                        {NEXT_ACTION[r.status].label}
                      </Button>
                    )}
                    {r.status !== 'DELIVERED' && r.status !== 'CANCELLED' && (
                      <Button size="sm" variant="ghost" onClick={() => openFlow(r, 'CANCELLED')}>
                        取消
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}

      {/* 接单面板 */}
      <Sheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title="接单登记"
        description="登记送修设备与故障。此时不收款、不出库。"
        maxWidthClassName="sm:max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button onClick={submitCreate} disabled={submitting}>
              {submitting ? '提交中…' : '确认接单'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs text-muted-foreground">门店</Label>
              <Select
                value={form.storeId}
                onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                className="mt-1"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">接单日期</Label>
              <Input
                type="date"
                value={form.receivedDate}
                onChange={(e) => setForm({ ...form, receivedDate: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">客户姓名</Label>
              <Input
                value={form.customerName}
                onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                placeholder="选填"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">联系电话</Label>
              <Input
                value={form.customerPhone}
                onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                placeholder="选填"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">品牌</Label>
              <Input
                value={form.deviceBrand}
                onChange={(e) => setForm({ ...form, deviceBrand: e.target.value })}
                placeholder="如 华为 / 苹果"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">型号</Label>
              <Input
                value={form.deviceModel}
                onChange={(e) => setForm({ ...form, deviceModel: e.target.value })}
                placeholder="如 Mate 60"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">IMEI</Label>
              <Input
                value={form.deviceImei}
                onChange={(e) => setForm({ ...form, deviceImei: e.target.value })}
                placeholder="选填"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">颜色</Label>
              <Input
                value={form.deviceColor}
                onChange={(e) => setForm({ ...form, deviceColor: e.target.value })}
                placeholder="选填"
                className="mt-1"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">故障描述</Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {COMMON_FAULTS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setForm({ ...form, faultDesc: f })}
                  className="rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70"
                >
                  {f}
                </button>
              ))}
            </div>
            <Input
              value={form.faultDesc}
              onChange={(e) => setForm({ ...form, faultDesc: e.target.value })}
              placeholder="客户描述的故障，必填"
              className="mt-2"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label className="text-xs text-muted-foreground">维修师傅</Label>
              <Select
                value={form.technicianId}
                onChange={(e) => setForm({ ...form, technicianId: e.target.value })}
                className="mt-1"
              >
                <option value="">暂不指定</option>
                {formEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">手工费（元）</Label>
              <Input
                inputMode="decimal"
                value={form.laborAmount}
                onChange={(e) => setForm({ ...form, laborAmount: e.target.value })}
                placeholder="0.00"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">保修天数</Label>
              <Input
                type="number"
                min={0}
                value={form.warrantyDays}
                onChange={(e) => setForm({ ...form, warrantyDays: e.target.value })}
                className="mt-1"
              />
            </div>
          </div>

          {renderPartsEditor(formParts, setFormParts, formProducts, form.storeId)}

          <div>
            <Label className="text-xs text-muted-foreground">备注</Label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="选填"
              className="mt-1"
            />
          </div>
        </div>
      </Sheet>

      {/* 流转面板 */}
      <Sheet
        open={flowTarget !== null}
        onClose={() => setFlowTarget(null)}
        title={
          flowTo === 'CANCELLED'
            ? '取消工单'
            : `流转到「${REPAIR_STATUS_NAMES[flowTo] ?? flowTo}」`
        }
        description={flowTarget ? `${flowTarget.orderNo} · ${flowTarget.faultDesc}` : undefined}
        maxWidthClassName="sm:max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFlowTarget(null)}>
              返回
            </Button>
            <Button
              onClick={submitFlow}
              disabled={submitting}
              variant={flowTo === 'CANCELLED' ? 'destructive' : 'default'}
            >
              {submitting ? '提交中…' : '确认'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {flowTo === 'COMPLETED' && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs text-muted-foreground">维修师傅（必填）</Label>
                  <Select
                    value={flowForm.technicianId}
                    onChange={(e) => setFlowForm({ ...flowForm, technicianId: e.target.value })}
                    className="mt-1"
                  >
                    <option value="">请选择</option>
                    {flowEmployees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">手工费（元）</Label>
                  <Input
                    inputMode="decimal"
                    value={flowForm.laborAmount}
                    onChange={(e) => setFlowForm({ ...flowForm, laborAmount: e.target.value })}
                    className="mt-1"
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">检测结论</Label>
                <Input
                  value={flowForm.diagnosis}
                  onChange={(e) => setFlowForm({ ...flowForm, diagnosis: e.target.value })}
                  placeholder="选填，师傅检测后的判断"
                  className="mt-1"
                />
              </div>
              {renderPartsEditor(
                flowParts,
                setFlowParts,
                flowProducts,
                flowTarget?.storeId ?? '',
              )}
              <p className="text-xs text-muted-foreground">
                确认后配件立即从库存出库，库存不足会拦截。
              </p>
              <div>
                <Label className="text-xs text-muted-foreground">维修结果</Label>
                <Input
                  value={flowForm.repairResult}
                  onChange={(e) => setFlowForm({ ...flowForm, repairResult: e.target.value })}
                  placeholder="如 更换屏幕总成，测试正常"
                  className="mt-1"
                />
              </div>
            </>
          )}

          {flowTo === 'DELIVERED' && (
            <>
              <div className="rounded-xl bg-muted px-3 py-2 text-sm">
                报价 {money(flowTarget?.quotedAmount ?? '0')}（手工费{' '}
                {money(flowTarget?.laborAmount ?? '0')} + 配件{' '}
                {money(flowTarget?.partsAmount ?? '0')}）
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs text-muted-foreground">实收金额（元）</Label>
                  <Input
                    inputMode="decimal"
                    value={flowForm.paidAmount}
                    onChange={(e) => setFlowForm({ ...flowForm, paidAmount: e.target.value })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">支付方式</Label>
                  <Select
                    value={flowForm.payMethod}
                    onChange={(e) => setFlowForm({ ...flowForm, payMethod: e.target.value })}
                    className="mt-1"
                  >
                    {PAY_METHODS.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">保修天数</Label>
                  <Input
                    type="number"
                    min={0}
                    value={flowForm.warrantyDays}
                    onChange={(e) => setFlowForm({ ...flowForm, warrantyDays: e.target.value })}
                    className="mt-1"
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">备注</Label>
                <Input
                  value={flowForm.notes}
                  onChange={(e) => setFlowForm({ ...flowForm, notes: e.target.value })}
                  className="mt-1"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                确认后收款入账，并按「维修」提成规则给师傅计提。
              </p>
            </>
          )}

          {flowTo === 'CANCELLED' && (
            <>
              <div>
                <Label className="text-xs text-muted-foreground">取消原因</Label>
                <Input
                  value={flowForm.cancelReason}
                  onChange={(e) => setFlowForm({ ...flowForm, cancelReason: e.target.value })}
                  placeholder="如 客户放弃维修"
                  className="mt-1"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                已出库的配件会自动退回库存，未发放的提成一并冲销。
              </p>
            </>
          )}
        </div>
      </Sheet>

      {/* 一键结单面板 */}
      <Sheet
        open={quickTarget !== null}
        onClose={() => setQuickTarget(null)}
        title="一键结单"
        description={
          quickTarget
            ? `${quickTarget.orderNo} · ${[quickTarget.deviceBrand, quickTarget.deviceModel]
                .filter(Boolean)
                .join(' ') || '未填机型'} · ${quickTarget.faultDesc}`
            : undefined
        }
        maxWidthClassName="sm:max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setQuickTarget(null)}>
              返回
            </Button>
            <Button onClick={submitQuick} disabled={submitting}>
              {submitting ? '提交中…' : '确认结单并收款'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs text-muted-foreground">维修师傅（必填）</Label>
              <Select
                value={quickForm.technicianId}
                onChange={(e) => setQuickForm({ ...quickForm, technicianId: e.target.value })}
                className="mt-1"
              >
                <option value="">请选择</option>
                {quickEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">手工费（元）</Label>
              <Input
                inputMode="decimal"
                value={quickForm.laborAmount}
                onChange={(e) => setQuickForm({ ...quickForm, laborAmount: e.target.value })}
                placeholder="0.00"
                className="mt-1"
              />
            </div>
          </div>

          {renderPartsEditor(
            quickParts,
            setQuickParts,
            quickProducts,
            quickTarget?.storeId ?? '',
          )}

          <div className="rounded-xl bg-muted px-3 py-2 text-sm">
            报价 {money(quickQuote)}（手工费 {money(quickForm.laborAmount || 0)} + 配件{' '}
            {money(quickQuote - (Number(quickForm.laborAmount) || 0))}）
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label className="text-xs text-muted-foreground">实收金额（元）</Label>
              <Input
                inputMode="decimal"
                value={quickPaidText}
                onChange={(e) => setPaidOverride(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">支付方式</Label>
              <Select
                value={quickForm.payMethod}
                onChange={(e) => setQuickForm({ ...quickForm, payMethod: e.target.value })}
                className="mt-1"
              >
                {PAY_METHODS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">保修天数</Label>
              <Input
                type="number"
                min={0}
                value={quickForm.warrantyDays}
                onChange={(e) => setQuickForm({ ...quickForm, warrantyDays: e.target.value })}
                className="mt-1"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs text-muted-foreground">维修结果</Label>
              <Input
                value={quickForm.repairResult}
                onChange={(e) => setQuickForm({ ...quickForm, repairResult: e.target.value })}
                placeholder="选填，如 更换屏幕总成，测试正常"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">备注</Label>
              <Input
                value={quickForm.notes}
                onChange={(e) => setQuickForm({ ...quickForm, notes: e.target.value })}
                placeholder="选填"
                className="mt-1"
              />
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            确认后配件立即出库（库存不足会拦截），收款入账，并按「维修」提成规则给师傅计提。
          </p>
        </div>
      </Sheet>
    </div>
  )
}
