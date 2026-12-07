'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { CARRIER_TYPE_NAMES, REBATE_STATUS_NAMES } from '@/lib/carrier'

type Store = { id: string; name: string }
type Carrier = { id: string; name: string }
type Account = { id: string; name: string; storeId: string }

type Row = {
  id: string
  bizNo: string
  bizType: string
  bizDate: string
  phoneNumber: string | null
  customerName: string | null
  planName: string | null
  storeId: string
  storeName: string
  carrierName: string
  expectedAmount: string
  receivedAmount: string
  outstanding: string
  expectedDate: string | null
  receivedDate: string | null
  status: string
  notes: string | null
}

type Summary = { pending: string; received: string; overdueCount: number; total: number }

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'secondary'> = {
  RECEIVED: 'success',
  PARTIAL: 'warning',
  PENDING: 'danger',
  CANCELLED: 'secondary',
}

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function money(v: string | number): string {
  return `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function isOverdue(r: Row): boolean {
  return r.status !== 'RECEIVED' && r.status !== 'CANCELLED' && !!r.expectedDate && r.expectedDate < todayStr()
}

export function RebatesManager({
  stores,
  carriers,
  accounts,
  canReceive,
}: {
  stores: Store[]
  carriers: Carrier[]
  accounts: Account[]
  canReceive: boolean
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [status, setStatus] = useState('')
  const [carrierId, setCarrierId] = useState('')
  const [storeId, setStoreId] = useState('')
  const [keyword, setKeyword] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const [target, setTarget] = useState<Row | null>(null)
  const [form, setForm] = useState({ amount: '', accountId: '', receivedDate: todayStr(), notes: '' })
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (carrierId) params.set('carrierId', carrierId)
    if (storeId) params.set('storeId', storeId)
    if (keyword.trim()) params.set('keyword', keyword.trim())
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/carrier-rebates?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '加载失败')
      setRows(data.rebates)
      setSummary(data.summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [status, carrierId, storeId, keyword, from, to])

  useEffect(() => {
    // 延后一拍再拉数据：避免在 effect 里同步 setState 触发级联渲染
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const targetAccounts = useMemo(
    () => accounts.filter((a) => !target || a.storeId === target.storeId),
    [accounts, target],
  )

  function openReceive(row: Row) {
    setTarget(row)
    setForm({
      amount: row.outstanding,
      accountId: accounts.find((a) => a.storeId === row.storeId)?.id ?? '',
      receivedDate: todayStr(),
      notes: '',
    })
  }

  async function submitReceive() {
    if (!target) return
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const res = await fetch(`/api/admin/carrier-rebates/${target.id}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '核销失败')
      setMessage(
        data.status === 'RECEIVED'
          ? `${target.bizNo} 返利已全额到账`
          : `${target.bizNo} 已登记部分到账`,
      )
      setTarget(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '核销失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      {summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">待收返利</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-red-600">
              {money(summary.pending)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">共 {summary.total} 条记录</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">已到账</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{money(summary.received)}</p>
            <p className="mt-1 text-xs text-muted-foreground">已写入财务流水</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">逾期未收</p>
            <p
              className={`mt-1 text-2xl font-semibold tabular-nums ${
                summary.overdueCount > 0 ? 'text-red-600' : ''
              }`}
            >
              {summary.overdueCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">超过预计到账日</p>
          </Card>
        </div>
      )}

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label className="text-xs text-muted-foreground">状态</Label>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1">
              <option value="">全部</option>
              <option value="PENDING">待收</option>
              <option value="PARTIAL">部分收</option>
              <option value="RECEIVED">已收</option>
              <option value="CANCELLED">已作废</option>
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
            <Label className="text-xs text-muted-foreground">预计到账起</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" />
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">预计到账止</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" />
          </div>
        </div>
        <Input
          className="mt-3"
          placeholder="搜索业务单号 / 号码 / 客户"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </Card>

      {error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {message && (
        <p className="rounded-xl bg-success-soft px-3 py-2 text-sm text-success">{message}</p>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="暂无返利记录"
          description="登记运营商业务时填写「预计返利」，这里就会生成待收台账。"
        />
      ) : (
        <>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>业务单</TableHead>
                  <TableHead>运营商 / 套餐</TableHead>
                  <TableHead>客户 / 号码</TableHead>
                  <TableHead className="text-right">应收返利</TableHead>
                  <TableHead className="text-right">已收</TableHead>
                  <TableHead className="text-right">未收</TableHead>
                  <TableHead>预计到账</TableHead>
                  <TableHead>状态</TableHead>
                  {canReceive && <TableHead className="text-right">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <p className="font-medium">{r.bizNo}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.bizDate} · {r.storeName} · {CARRIER_TYPE_NAMES[r.bizType] ?? r.bizType}
                      </p>
                    </TableCell>
                    <TableCell>
                      <p>{r.carrierName}</p>
                      {r.planName && <p className="text-xs text-muted-foreground">{r.planName}</p>}
                    </TableCell>
                    <TableCell>
                      <p>{r.customerName || '—'}</p>
                      <p className="text-xs text-muted-foreground">{r.phoneNumber || '—'}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(r.expectedAmount)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(r.receivedAmount)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {money(r.outstanding)}
                    </TableCell>
                    <TableCell>
                      <span className={isOverdue(r) ? 'font-medium text-red-600' : ''}>
                        {r.expectedDate ?? '—'}
                      </span>
                      {isOverdue(r) && <p className="text-xs text-red-600">已逾期</p>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>
                        {REBATE_STATUS_NAMES[r.status] ?? r.status}
                      </Badge>
                    </TableCell>
                    {canReceive && (
                      <TableCell className="text-right">
                        {r.status === 'PENDING' || r.status === 'PARTIAL' ? (
                          <Button size="sm" onClick={() => openReceive(r)}>
                            核销到账
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {r.receivedDate ?? '—'}
                          </span>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="space-y-2.5 lg:hidden">
            {rows.map((r) => (
              <Card key={r.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{r.bizNo}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {r.bizDate} · {r.storeName} · {r.carrierName}
                    </p>
                  </div>
                  <Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>
                    {REBATE_STATUS_NAMES[r.status] ?? r.status}
                  </Badge>
                </div>
                <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                  <p>
                    {CARRIER_TYPE_NAMES[r.bizType] ?? r.bizType}
                    {r.planName ? ` · ${r.planName}` : ''}
                  </p>
                  <p>
                    客户 {r.customerName || '—'} · 号码 {r.phoneNumber || '—'}
                  </p>
                  <p>
                    应收 {money(r.expectedAmount)} · 已收 {money(r.receivedAmount)} · 未收{' '}
                    <span className="font-medium text-foreground">{money(r.outstanding)}</span>
                  </p>
                  <p className={isOverdue(r) ? 'text-red-600' : ''}>
                    预计到账 {r.expectedDate ?? '—'}
                    {isOverdue(r) ? '（已逾期）' : ''}
                  </p>
                </div>
                {canReceive && (r.status === 'PENDING' || r.status === 'PARTIAL') && (
                  <div className="mt-3">
                    <Button size="sm" onClick={() => openReceive(r)}>
                      核销到账
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}

      <Sheet
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={target ? `核销到账 · ${target.bizNo}` : '核销到账'}
        description="到账金额会记入所选资金账户并生成财务流水；可分多次核销。"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setTarget(null)}>
              取消
            </Button>
            <Button onClick={submitReceive} disabled={submitting}>
              {submitting ? '提交中…' : '确认到账'}
            </Button>
          </div>
        }
      >
        {target && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {target.carrierName}
              {target.planName ? ` · ${target.planName}` : ''} · 未收 {money(target.outstanding)}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>到账金额</Label>
                <Input
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <Label>到账日期</Label>
                <Input
                  type="date"
                  value={form.receivedDate}
                  onChange={(e) => setForm({ ...form, receivedDate: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div className="sm:col-span-2">
                <Label>入账账户</Label>
                <Select
                  value={form.accountId}
                  onChange={(e) => setForm({ ...form, accountId: e.target.value })}
                  className="mt-1"
                >
                  <option value="">请选择</option>
                  {targetAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Label>备注</Label>
                <Input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="mt-1"
                  placeholder="如 移动 11 月返利"
                />
              </div>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  )
}
