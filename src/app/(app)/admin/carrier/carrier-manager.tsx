'use client'

import { Plus } from 'lucide-react'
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
import { CARRIER_STATUS_NAMES, CARRIER_TYPE_NAMES } from '@/lib/carrier'

type Store = { id: string; name: string }
type Employee = { id: string; name: string; storeId: string }
type Carrier = { id: string; name: string }
type Plan = {
  id: string
  carrierId: string
  type: string
  name: string
  monthlyFee: string
  contractMonths: number | null
}

type Row = {
  id: string
  bizNo: string
  storeId: string
  storeName: string
  carrierId: string
  carrierName: string
  type: string
  status: string
  bizDate: string
  customerName: string | null
  customerPhone: string | null
  employeeId: string | null
  employeeName: string | null
  phoneNumber: string | null
  planName: string | null
  monthlyFee: string
  contractMonths: number | null
  contractEndDate: string | null
  amount: string
  costAmount: string
  grossProfit: string
  payMethod: string | null
  salesOrderNo: string | null
  notes: string | null
  rebate: { id: string; expectedAmount: string; receivedAmount: string; status: string } | null
  commissionAmount: string
}

type Summary = {
  byType: { type: string; count: number; amount: string; profit: string }[]
  rebatePending: string
  rebateReceived: string
  commissionTotal: string
}

const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'SIM_CARD', label: '号卡/套餐' },
  { value: 'CONTRACT_PHONE', label: '合约机' },
  { value: 'BROADBAND', label: '宽带' },
  { value: 'TOPUP', label: '话费充值' },
]

const PAY_METHODS = [
  { code: 'CASH', name: '现金' },
  { code: 'WECHAT', name: '微信' },
  { code: 'ALIPAY', name: '支付宝' },
  { code: 'BANK_CARD', name: '银行卡' },
  { code: 'OTHER', name: '其他' },
]

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'secondary'> = {
  COMPLETED: 'success',
  PENDING: 'warning',
  CANCELLED: 'secondary',
}

const REBATE_VARIANT: Record<string, 'success' | 'warning' | 'secondary' | 'danger'> = {
  RECEIVED: 'success',
  PARTIAL: 'warning',
  PENDING: 'danger',
  CANCELLED: 'secondary',
}

const REBATE_LABEL: Record<string, string> = {
  PENDING: '返利待收',
  PARTIAL: '返利部分收',
  RECEIVED: '返利已收',
  CANCELLED: '返利作废',
}

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function money(v: string | number): string {
  return `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const emptyForm = {
  storeId: '',
  carrierId: '',
  type: 'SIM_CARD',
  status: 'COMPLETED',
  bizDate: todayStr(),
  customerName: '',
  customerPhone: '',
  phoneNumber: '',
  planId: '',
  planName: '',
  monthlyFee: '',
  contractMonths: '',
  amount: '',
  costAmount: '',
  payMethod: 'WECHAT',
  employeeId: '',
  expectedRebate: '',
  expectedRebateDate: '',
  notes: '',
}

export function CarrierManager({
  stores,
  employees,
  carriers,
  plans,
  canWrite,
  canRebate,
}: {
  stores: Store[]
  employees: Employee[]
  carriers: Carrier[]
  plans: Plan[]
  canWrite: boolean
  canRebate: boolean
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // 筛选
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [carrierId, setCarrierId] = useState('')
  const [storeId, setStoreId] = useState('')
  const [keyword, setKeyword] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  // 表单
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Row | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [submitting, setSubmitting] = useState(false)

  // 办结 / 取消
  const [completeTarget, setCompleteTarget] = useState<Row | null>(null)
  const [completeForm, setCompleteForm] = useState({
    amount: '',
    costAmount: '',
    payMethod: 'WECHAT',
    employeeId: '',
    expectedRebate: '',
    expectedRebateDate: '',
  })
  const [cancelTarget, setCancelTarget] = useState<Row | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    if (type) params.set('type', type)
    if (status) params.set('status', status)
    if (carrierId) params.set('carrierId', carrierId)
    if (storeId) params.set('storeId', storeId)
    if (keyword.trim()) params.set('keyword', keyword.trim())
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/carrier-businesses?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '加载失败')
      setRows(data.businesses)
      setSummary(data.summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [type, status, carrierId, storeId, keyword, from, to])

  useEffect(() => {
    // 延后一拍再拉数据：避免在 effect 里同步 setState 触发级联渲染
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const formPlans = useMemo(
    () => plans.filter((p) => p.carrierId === form.carrierId && p.type === form.type),
    [plans, form.carrierId, form.type],
  )

  const formEmployees = useMemo(
    () => employees.filter((e) => !form.storeId || e.storeId === form.storeId),
    [employees, form.storeId],
  )

  function openCreate() {
    setEditing(null)
    setForm({
      ...emptyForm,
      storeId: stores[0]?.id ?? '',
      carrierId: carriers[0]?.id ?? '',
      bizDate: todayStr(),
    })
    setFormOpen(true)
  }

  function openEdit(row: Row) {
    setEditing(row)
    setForm({
      storeId: row.storeId,
      carrierId: row.carrierId,
      type: row.type,
      status: row.status,
      bizDate: row.bizDate,
      customerName: row.customerName ?? '',
      customerPhone: row.customerPhone ?? '',
      phoneNumber: row.phoneNumber ?? '',
      planId: '',
      planName: row.planName ?? '',
      monthlyFee: row.monthlyFee,
      contractMonths: row.contractMonths ? String(row.contractMonths) : '',
      amount: row.amount,
      costAmount: row.costAmount,
      payMethod: row.payMethod ?? 'WECHAT',
      employeeId: row.employeeId ?? '',
      expectedRebate: row.rebate?.expectedAmount ?? '',
      expectedRebateDate: '',
      notes: row.notes ?? '',
    })
    setFormOpen(true)
  }

  async function submitForm() {
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const payload = {
        ...form,
        planId: form.planId || null,
        employeeId: form.employeeId || null,
        contractMonths: form.contractMonths ? Number(form.contractMonths) : null,
        amount: form.amount || '0',
        costAmount: form.costAmount || '0',
        expectedRebate: form.expectedRebate || '0',
        expectedRebateDate: form.expectedRebateDate || null,
        monthlyFee: form.monthlyFee || '0',
        payMethod: Number(form.amount || 0) > 0 ? form.payMethod : null,
      }
      const res = await fetch(
        editing ? `/api/admin/carrier-businesses/${editing.id}` : '/api/admin/carrier-businesses',
        {
          method: editing ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '提交失败')
      setMessage(editing ? '已保存修改' : `已登记业务 ${data.bizNo}`)
      setFormOpen(false)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitComplete() {
    if (!completeTarget) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/carrier-businesses/${completeTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'COMPLETE',
          amount: completeForm.amount || '0',
          costAmount: completeForm.costAmount || '0',
          payMethod: Number(completeForm.amount || 0) > 0 ? completeForm.payMethod : null,
          employeeId: completeForm.employeeId || null,
          expectedRebate: completeForm.expectedRebate || '0',
          expectedRebateDate: completeForm.expectedRebateDate || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '办结失败')
      setMessage(`已办结 ${completeTarget.bizNo}`)
      setCompleteTarget(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '办结失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitCancel() {
    if (!cancelTarget) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/carrier-businesses/${cancelTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CANCEL' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '取消失败')
      setMessage(`已取消 ${cancelTarget.bizNo}，收款与提成已冲销`)
      setCancelTarget(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '取消失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* 汇总 */}
      {summary && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">业务笔数</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.byType.reduce((acc, t) => acc + t.count, 0)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {summary.byType
                .map((t) => `${CARRIER_TYPE_NAMES[t.type] ?? t.type} ${t.count}`)
                .join(' · ') || '暂无'}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">客户实付合计</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {money(summary.byType.reduce((acc, t) => acc + Number(t.amount), 0).toFixed(2))}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              毛利 {money(summary.byType.reduce((acc, t) => acc + Number(t.profit), 0).toFixed(2))}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">待收返利</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-red-600">
              {money(summary.rebatePending)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">已到账 {money(summary.rebateReceived)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">产生提成</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {money(summary.commissionTotal)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">随业务自动计提</p>
          </Card>
        </div>
      )}

      {/* 筛选栏 */}
      <Card className="p-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              options={TYPE_OPTIONS}
              value={type}
              onChange={setType}
              aria-label="业务类型"
              size="sm"
            />
            {canWrite && (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" />
                登记业务
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <Label className="text-xs text-muted-foreground">状态</Label>
              <Select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1">
                <option value="">全部</option>
                <option value="PENDING">待办理</option>
                <option value="COMPLETED">已完成</option>
                <option value="CANCELLED">已取消</option>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">运营商</Label>
              <Select value={carrierId} onChange={(e) => setCarrierId(e.target.value)} className="mt-1">
                <option value="">全部</option>
                {carriers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            {stores.length > 1 && (
              <div>
                <Label className="text-xs text-muted-foreground">门店</Label>
                <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="mt-1">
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
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">截止日期</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" />
            </div>
          </div>
          <Input
            placeholder="搜索单号 / 手机号 / 客户 / 套餐"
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
          title="暂无运营商业务"
          description="登记号卡、合约机、宽带或话费充值后，这里会显示明细与返利状态。"
          action={
            canWrite ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" />
                登记第一笔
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
                  <TableHead>类型</TableHead>
                  <TableHead>运营商 / 套餐</TableHead>
                  <TableHead>客户 / 号码</TableHead>
                  <TableHead className="text-right">实付</TableHead>
                  <TableHead className="text-right">毛利</TableHead>
                  <TableHead>返利</TableHead>
                  <TableHead>办理人</TableHead>
                  <TableHead>状态</TableHead>
                  {canWrite && <TableHead className="text-right">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <p className="font-medium">{r.bizNo}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.bizDate} · {r.storeName}
                      </p>
                    </TableCell>
                    <TableCell>{CARRIER_TYPE_NAMES[r.type] ?? r.type}</TableCell>
                    <TableCell>
                      <p>{r.carrierName}</p>
                      {r.planName && <p className="text-xs text-muted-foreground">{r.planName}</p>}
                    </TableCell>
                    <TableCell>
                      <p>{r.customerName || '—'}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.phoneNumber || r.customerPhone || '—'}
                      </p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.amount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.grossProfit)}</TableCell>
                    <TableCell>
                      {r.rebate ? (
                        <div className="space-y-1">
                          <Badge variant={REBATE_VARIANT[r.rebate.status] ?? 'secondary'}>
                            {REBATE_LABEL[r.rebate.status] ?? r.rebate.status}
                          </Badge>
                          <p className="text-xs tabular-nums text-muted-foreground">
                            {money(r.rebate.receivedAmount)} / {money(r.rebate.expectedAmount)}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">无</span>
                      )}
                    </TableCell>
                    <TableCell>{r.employeeName ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>
                        {CARRIER_STATUS_NAMES[r.status] ?? r.status}
                      </Badge>
                    </TableCell>
                    {canWrite && (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          {r.status === 'PENDING' && (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => openEdit(r)}>
                                编辑
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  setCompleteTarget(r)
                                  setCompleteForm({
                                    amount: r.amount,
                                    costAmount: r.costAmount,
                                    payMethod: r.payMethod ?? 'WECHAT',
                                    employeeId: r.employeeId ?? '',
                                    expectedRebate: r.rebate?.expectedAmount ?? '',
                                    expectedRebateDate: '',
                                  })
                                }}
                              >
                                办结
                              </Button>
                            </>
                          )}
                          {r.status !== 'CANCELLED' && (
                            <Button size="sm" variant="ghost" onClick={() => setCancelTarget(r)}>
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
          <div className="space-y-2.5 lg:hidden">
            {rows.map((r) => (
              <Card key={r.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{r.bizNo}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {r.bizDate} · {r.storeName} · {CARRIER_TYPE_NAMES[r.type] ?? r.type}
                    </p>
                  </div>
                  <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>
                    {CARRIER_STATUS_NAMES[r.status] ?? r.status}
                  </Badge>
                </div>
                <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                  <p>
                    {r.carrierName}
                    {r.planName ? ` · ${r.planName}` : ''}
                  </p>
                  <p>
                    客户 {r.customerName || '—'} · 号码 {r.phoneNumber || r.customerPhone || '—'}
                  </p>
                  <p>
                    实付 {money(r.amount)} · 毛利 {money(r.grossProfit)} · 办理人{' '}
                    {r.employeeName ?? '—'}
                  </p>
                  {r.rebate && (
                    <p>
                      {REBATE_LABEL[r.rebate.status] ?? r.rebate.status}：
                      {money(r.rebate.receivedAmount)} / {money(r.rebate.expectedAmount)}
                    </p>
                  )}
                </div>
                {canWrite && r.status !== 'CANCELLED' && (
                  <div className="mt-3 flex gap-2">
                    {r.status === 'PENDING' && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(r)}>
                          编辑
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            setCompleteTarget(r)
                            setCompleteForm({
                              amount: r.amount,
                              costAmount: r.costAmount,
                              payMethod: r.payMethod ?? 'WECHAT',
                              employeeId: r.employeeId ?? '',
                              expectedRebate: r.rebate?.expectedAmount ?? '',
                              expectedRebateDate: '',
                            })
                          }}
                        >
                          办结
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setCancelTarget(r)}>
                      取消
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}

      {/* 登记 / 编辑表单 */}
      <Sheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `编辑 ${editing.bizNo}` : '登记运营商业务'}
        description="已完成业务会立即入账并计提提成；待办理可先登记，办结时再收款。"
        maxWidthClassName="sm:max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              关闭
            </Button>
            <Button onClick={submitForm} disabled={submitting}>
              {submitting ? '提交中…' : editing ? '保存' : '登记'}
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>门店</Label>
            <Select
              value={form.storeId}
              onChange={(e) => setForm({ ...form, storeId: e.target.value, employeeId: '' })}
              className="mt-1"
              disabled={Boolean(editing)}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>运营商</Label>
            <Select
              value={form.carrierId}
              onChange={(e) => setForm({ ...form, carrierId: e.target.value, planId: '' })}
              className="mt-1"
              disabled={Boolean(editing)}
            >
              {carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>业务类型</Label>
            <Select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value, planId: '' })}
              className="mt-1"
              disabled={Boolean(editing)}
            >
              {TYPE_OPTIONS.filter((t) => t.value).map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>办理日期</Label>
            <Input
              type="date"
              value={form.bizDate}
              onChange={(e) => setForm({ ...form, bizDate: e.target.value })}
              className="mt-1"
            />
          </div>
          {!editing && (
            <div>
              <Label>办理状态</Label>
              <Select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="mt-1"
              >
                <option value="COMPLETED">已完成（立即收款）</option>
                <option value="PENDING">待办理（稍后办结）</option>
              </Select>
            </div>
          )}
          <div>
            <Label>办理员工（提成归属）</Label>
            <Select
              value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
              className="mt-1"
            >
              <option value="">不指定</option>
              {formEmployees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>客户姓名</Label>
            <Input
              value={form.customerName}
              onChange={(e) => setForm({ ...form, customerName: e.target.value })}
              className="mt-1"
              placeholder="选填"
            />
          </div>
          <div>
            <Label>客户电话</Label>
            <Input
              value={form.customerPhone}
              onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
              className="mt-1"
              placeholder="选填"
            />
          </div>
          <div>
            <Label>号码 / 宽带账号</Label>
            <Input
              value={form.phoneNumber}
              onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
              className="mt-1"
              placeholder="办卡的手机号或宽带账号"
            />
          </div>
          {form.type !== 'TOPUP' && (
            <>
              <div>
                <Label>套餐</Label>
                <Select
                  value={form.planId}
                  onChange={(e) => {
                    const plan = plans.find((p) => p.id === e.target.value)
                    setForm({
                      ...form,
                      planId: e.target.value,
                      planName: plan?.name ?? form.planName,
                      monthlyFee: plan?.monthlyFee ?? form.monthlyFee,
                      contractMonths: plan?.contractMonths ? String(plan.contractMonths) : form.contractMonths,
                    })
                  }}
                  className="mt-1"
                >
                  <option value="">手动填写</option>
                  {formPlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}（月费 {p.monthlyFee}）
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>套餐名称</Label>
                <Input
                  value={form.planName}
                  onChange={(e) => setForm({ ...form, planName: e.target.value })}
                  className="mt-1"
                  placeholder="如 5G 畅享 128 元"
                />
              </div>
              <div>
                <Label>月费</Label>
                <Input
                  inputMode="decimal"
                  value={form.monthlyFee}
                  onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })}
                  className="mt-1"
                  placeholder="0.00"
                />
              </div>
              <div>
                <Label>合约月数</Label>
                <Input
                  inputMode="numeric"
                  value={form.contractMonths}
                  onChange={(e) => setForm({ ...form, contractMonths: e.target.value })}
                  className="mt-1"
                  placeholder="如 24"
                />
              </div>
            </>
          )}
          <div>
            <Label>客户实付</Label>
            <Input
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              className="mt-1"
              placeholder="0.00"
            />
          </div>
          <div>
            <Label>门店成本</Label>
            <Input
              inputMode="decimal"
              value={form.costAmount}
              onChange={(e) => setForm({ ...form, costAmount: e.target.value })}
              className="mt-1"
              placeholder="代充成本、装机成本等"
            />
          </div>
          {Number(form.amount || 0) > 0 && (
            <div>
              <Label>支付方式</Label>
              <Select
                value={form.payMethod}
                onChange={(e) => setForm({ ...form, payMethod: e.target.value })}
                className="mt-1"
              >
                {PAY_METHODS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label>预计返利</Label>
            <Input
              inputMode="decimal"
              value={form.expectedRebate}
              onChange={(e) => setForm({ ...form, expectedRebate: e.target.value })}
              className="mt-1"
              placeholder="0.00"
            />
          </div>
          <div>
            <Label>预计返利日期</Label>
            <Input
              type="date"
              value={form.expectedRebateDate}
              onChange={(e) => setForm({ ...form, expectedRebateDate: e.target.value })}
              className="mt-1"
            />
          </div>
          <div className="sm:col-span-2">
            <Label>备注</Label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="mt-1"
              placeholder="选填"
            />
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          收款会按支付方式自动记入对应资金账户；预计返利大于 0 时自动生成返利台账。
          {canRebate ? '' : '（当前账号没有返利核销权限）'}
        </p>
      </Sheet>

      {/* 办结 */}
      <Sheet
        open={Boolean(completeTarget)}
        onClose={() => setCompleteTarget(null)}
        title={completeTarget ? `办结 ${completeTarget.bizNo}` : '办结'}
        description="办结后立即收款、计提提成并生成返利台账。"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCompleteTarget(null)}>
              取消
            </Button>
            <Button onClick={submitComplete} disabled={submitting}>
              {submitting ? '提交中…' : '确认办结'}
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>客户实付</Label>
            <Input
              inputMode="decimal"
              value={completeForm.amount}
              onChange={(e) => setCompleteForm({ ...completeForm, amount: e.target.value })}
              className="mt-1"
            />
          </div>
          <div>
            <Label>门店成本</Label>
            <Input
              inputMode="decimal"
              value={completeForm.costAmount}
              onChange={(e) => setCompleteForm({ ...completeForm, costAmount: e.target.value })}
              className="mt-1"
            />
          </div>
          {Number(completeForm.amount || 0) > 0 && (
            <div>
              <Label>支付方式</Label>
              <Select
                value={completeForm.payMethod}
                onChange={(e) => setCompleteForm({ ...completeForm, payMethod: e.target.value })}
                className="mt-1"
              >
                {PAY_METHODS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label>办理员工</Label>
            <Select
              value={completeForm.employeeId}
              onChange={(e) => setCompleteForm({ ...completeForm, employeeId: e.target.value })}
              className="mt-1"
            >
              <option value="">不指定</option>
              {employees
                .filter((emp) => !completeTarget || emp.storeId === completeTarget.storeId)
                .map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
            </Select>
          </div>
          <div>
            <Label>预计返利</Label>
            <Input
              inputMode="decimal"
              value={completeForm.expectedRebate}
              onChange={(e) => setCompleteForm({ ...completeForm, expectedRebate: e.target.value })}
              className="mt-1"
            />
          </div>
          <div>
            <Label>预计返利日期</Label>
            <Input
              type="date"
              value={completeForm.expectedRebateDate}
              onChange={(e) =>
                setCompleteForm({ ...completeForm, expectedRebateDate: e.target.value })
              }
              className="mt-1"
            />
          </div>
        </div>
      </Sheet>

      {/* 取消确认 */}
      <Sheet
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title={cancelTarget ? `取消 ${cancelTarget.bizNo}` : '取消业务'}
        description="取消后已收款会原路冲销，提成与返利台账同步作废。返利已到账的业务不能取消。"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCancelTarget(null)}>
              再想想
            </Button>
            <Button variant="destructive" onClick={submitCancel} disabled={submitting}>
              {submitting ? '处理中…' : '确认取消'}
            </Button>
          </div>
        }
      >
        {cancelTarget && (
          <div className="space-y-1 text-sm">
            <p>
              {CARRIER_TYPE_NAMES[cancelTarget.type] ?? cancelTarget.type} ·{' '}
              {cancelTarget.carrierName}
              {cancelTarget.planName ? ` · ${cancelTarget.planName}` : ''}
            </p>
            <p className="text-muted-foreground">
              客户实付 {money(cancelTarget.amount)} · 办理人 {cancelTarget.employeeName ?? '—'}
            </p>
          </div>
        )}
      </Sheet>
    </div>
  )
}
