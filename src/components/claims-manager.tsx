'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { Fragment, useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }
type Account = { id: string; storeId: string; storeName: string; name: string; balance: string }
type Party = { id: string; name: string; storeId: string; phone: string | null }

type Claim = {
  id: string
  no: string
  storeId: string
  storeName: string
  partyName: string
  partyPhone: string | null
  amount: string
  settledAmount: string
  outstanding: string
  status: string
  statusName: string
  dueDate: string | null
  overdue: boolean
  notes: string | null
  createdAt: string
}

type SettleRecord = {
  id: string
  direction: string
  amount: string
  balanceAfter: string
  transactionDate: string | null
  accountName: string
  notes: string | null
  operator: string
}

type Summary = {
  count: number
  totalAmount: string
  settledAmount: string
  outstanding: string
}

const STATUS_OPTIONS = [
  { code: '', name: '全部状态' },
  { code: 'OPEN', name: '未结' },
  { code: 'PARTIAL', name: '部分结' },
  { code: 'SETTLED', name: '已结清' },
  { code: 'CANCELLED', name: '已取消' },
]

export function ClaimsManager({
  kind,
  stores,
  accounts,
  parties,
  canWrite,
}: {
  kind: 'RECEIVABLE' | 'PAYABLE'
  stores: Store[]
  accounts: Account[]
  parties: Party[]
  canWrite: boolean
}) {
  const isReceivable = kind === 'RECEIVABLE'
  const api = isReceivable ? '/api/admin/receivables' : '/api/admin/payables'
  const label = isReceivable ? '应收' : '应付'
  const partyLabel = isReceivable ? '客户' : '供应商'

  const [claims, setClaims] = useState<Claim[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [filterStoreId, setFilterStoreId] = useState('')
  const [status, setStatus] = useState('')
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // 新建表单
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [partyId, setPartyId] = useState('')
  const [partyName, setPartyName] = useState('')
  const [partyPhone, setPartyPhone] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // 核销面板
  const [settleId, setSettleId] = useState<string | null>(null)
  const [settleAccountId, setSettleAccountId] = useState('')
  const [settleAmount, setSettleAmount] = useState('')
  const [settleDate, setSettleDate] = useState(localDateStr())
  const [settleNotes, setSettleNotes] = useState('')
  const [settling, setSettling] = useState(false)
  const [records, setRecords] = useState<Record<string, SettleRecord[]>>({})

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (filterStoreId) params.set('storeId', filterStoreId)
        if (status) params.set('status', status)
        if (keyword.trim()) params.set('keyword', keyword.trim())
        const res = await fetch(`${api}?${params.toString()}`)
        const data = await res.json()
        if (!res.ok) {
          setError(data.error ?? '查询失败')
          return
        }
        setClaims(data.claims ?? [])
        setSummary(data.summary ?? null)
      } catch {
        setError('网络错误，列表未加载')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [api, filterStoreId, status, keyword],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const loadRecords = async (id: string) => {
    try {
      const res = await fetch(`${api}/${id}`)
      const data = await res.json()
      if (res.ok) {
        setRecords((prev) => ({ ...prev, [id]: data.transactions ?? [] }))
      }
    } catch {
      // 明细加载失败不影响核销
    }
  }

  const create = async () => {
    setError(null)
    if (!storeId) {
      setError('请选择门店')
      return
    }
    if (!partyName.trim()) {
      setError(`请填写${partyLabel}名称`)
      return
    }
    if (!amount.trim()) {
      setError('请填写金额')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          partyId: partyId || undefined,
          partyName: partyName.trim(),
          partyPhone: partyPhone.trim() || undefined,
          amount: amount.trim(),
          dueDate: dueDate || undefined,
          notes: notes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '创建失败')
        return
      }
      setPartyId('')
      setPartyName('')
      setPartyPhone('')
      setAmount('')
      setDueDate('')
      setNotes('')
      await load()
    } catch {
      setError('网络错误，单据未创建')
    } finally {
      setSubmitting(false)
    }
  }

  const openSettle = async (c: Claim) => {
    if (settleId === c.id) {
      setSettleId(null)
      return
    }
    setSettleId(c.id)
    setSettleAmount(c.outstanding)
    setSettleNotes('')
    const accs = accounts.filter((a) => a.storeId === c.storeId)
    setSettleAccountId(accs[0]?.id ?? '')
    await loadRecords(c.id)
  }

  const settle = async (c: Claim) => {
    setError(null)
    if (!settleAccountId) {
      setError('请选择资金账户')
      return
    }
    if (!settleAmount.trim()) {
      setError('请填写核销金额')
      return
    }
    setSettling(true)
    try {
      const res = await fetch(`${api}/${c.id}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: settleAccountId,
          amount: settleAmount.trim(),
          transactionDate: settleDate,
          notes: settleNotes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '核销失败')
        return
      }
      setSettleId(null)
      await load()
    } catch {
      setError('网络错误，未核销')
    } finally {
      setSettling(false)
    }
  }

  const cancel = async (c: Claim) => {
    setError(null)
    const res = await fetch(`${api}/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    if (!res.ok) {
      const data = await res.json()
      setError(data.error ?? '取消失败')
      return
    }
    await load()
  }

  const storeParties = parties.filter((p) => p.storeId === storeId)

  return (
    <div className="space-y-6">
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>
              新建{label}单（{isReceivable ? '客户欠款' : '欠供应商/其他方款项'}）
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">门店</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value)
                  setPartyId('')
                }}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{partyLabel}档案（可空）</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={partyId}
                onChange={(e) => {
                  const id = e.target.value
                  setPartyId(id)
                  const p = storeParties.find((x) => x.id === id)
                  if (p) {
                    setPartyName(p.name)
                    setPartyPhone(p.phone ?? '')
                  }
                }}
              >
                <option value="">不关联档案</option>
                {storeParties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">对方名称</Label>
              <Input value={partyName} onChange={(e) => setPartyName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">联系电话</Label>
              <Input value={partyPhone} onChange={(e) => setPartyPhone(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">金额（元）</Label>
              <Input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">到期日（可空）</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">备注</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button type="button" onClick={create} disabled={submitting}>
                {submitting ? '提交中…' : `保存${label}单`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>筛选</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">门店</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={filterStoreId}
              onChange={(e) => setFilterStoreId(e.target.value)}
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
              {STATUS_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">对方/单号</Label>
            <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="button" onClick={() => void load()}>
              查询
            </Button>
          </div>
        </CardContent>
      </Card>

      {summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{label}单据数</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{summary.count}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">单据总额</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">¥{summary.totalAmount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">未结金额</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-red-600">
                ¥{summary.outstanding}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {label}列表（{claims.length}）
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : claims.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无{label}单据。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">单号</th>
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">对方</th>
                    <th className="py-2 pr-3 text-right">金额</th>
                    <th className="py-2 pr-3 text-right">已{isReceivable ? '收' : '付'}</th>
                    <th className="py-2 pr-3 text-right">未结</th>
                    <th className="py-2 pr-3">到期日</th>
                    <th className="py-2 pr-3">状态</th>
                    {canWrite && <th className="py-2">操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {claims.map((c) => (
                    <Fragment key={c.id}>
                      <tr className="border-b">
                        <td className="py-2 pr-3 font-mono text-xs">{c.no}</td>
                        <td className="py-2 pr-3">{c.storeName}</td>
                        <td className="py-2 pr-3">
                          {c.partyName}
                          {c.partyPhone ? (
                            <span className="text-muted-foreground">（{c.partyPhone}）</span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">{c.amount}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{c.settledAmount}</td>
                        <td className="py-2 pr-3 text-right tabular-nums font-medium">
                          {c.outstanding}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {c.dueDate ?? '—'}
                          {c.overdue && <span className="ml-1 text-xs text-destructive">逾期</span>}
                        </td>
                        <td className="py-2 pr-3">{c.statusName}</td>
                        {canWrite && (
                          <td className="py-2">
                            <div className="flex gap-1">
                              {c.status !== 'SETTLED' && c.status !== 'CANCELLED' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void openSettle(c)}
                                >
                                  {settleId === c.id ? '收起' : isReceivable ? '收款' : '付款'}
                                </Button>
                              )}
                              {c.status === 'OPEN' && c.settledAmount === '0.00' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void cancel(c)}
                                >
                                  取消
                                </Button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                      {settleId === c.id && (
                        <tr className="border-b bg-secondary/40">
                          <td colSpan={canWrite ? 9 : 8} className="px-3 py-3">
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                              <div className="space-y-1">
                                <Label className="text-xs text-muted-foreground">资金账户</Label>
                                <select
                                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                                  value={settleAccountId}
                                  onChange={(e) => setSettleAccountId(e.target.value)}
                                >
                                  <option value="">请选择</option>
                                  {accounts
                                    .filter((a) => a.storeId === c.storeId)
                                    .map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.name}（¥{a.balance}）
                                      </option>
                                    ))}
                                </select>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs text-muted-foreground">
                                  {isReceivable ? '收款' : '付款'}金额（未结 {c.outstanding}）
                                </Label>
                                <Input
                                  value={settleAmount}
                                  onChange={(e) => setSettleAmount(e.target.value)}
                                  inputMode="decimal"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs text-muted-foreground">业务日期</Label>
                                <Input
                                  type="date"
                                  value={settleDate}
                                  onChange={(e) => setSettleDate(e.target.value)}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs text-muted-foreground">备注</Label>
                                <Input
                                  value={settleNotes}
                                  onChange={(e) => setSettleNotes(e.target.value)}
                                />
                              </div>
                              <div className="flex items-end">
                                <Button type="button" onClick={() => void settle(c)} disabled={settling}>
                                  {settling ? '提交中…' : '确认核销'}
                                </Button>
                              </div>
                            </div>
                            {records[c.id] && records[c.id].length > 0 && (
                              <div className="mt-3 text-xs text-muted-foreground">
                                已核销记录：
                                {records[c.id].map((r) => (
                                  <span key={r.id} className="mr-3">
                                    {r.transactionDate} {r.accountName}{' '}
                                    {r.direction === 'IN' ? '+' : '-'}
                                    {r.amount}（{r.operator}）
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
