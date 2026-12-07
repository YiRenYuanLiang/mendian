'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }
type Account = { id: string; storeId: string; name: string; balance: string }

type Row = {
  id: string
  reconcileNo: string
  storeName: string
  accountName: string
  reconcileDate: string | null
  systemBalance: string
  actualBalance: string
  diffAmount: string
  adjusted: boolean
  notes: string | null
  createdBy: string | null
}

export function ReconciliationsManager({
  stores,
  accounts,
  canWrite,
}: {
  stores: Store[]
  accounts: Account[]
  canWrite: boolean
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [accountId, setAccountId] = useState('')
  const [reconcileDate, setReconcileDate] = useState(localDateStr())
  const [actualBalance, setActualBalance] = useState('')
  const [adjust, setAdjust] = useState(false)
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await fetch('/api/admin/reconciliations')
      const data = await res.json()
      setRows(data.reconciliations ?? [])
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const storeAccounts = accounts.filter((a) => a.storeId === storeId)
  const selected = storeAccounts.find((a) => a.id === accountId)

  const submit = async () => {
    setError(null)
    setDone(null)
    if (!accountId) {
      setError('请选择资金账户')
      return
    }
    if (!actualBalance.trim()) {
      setError('请填写实盘金额')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/reconciliations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          accountId,
          reconcileDate,
          actualBalance: actualBalance.trim(),
          adjust,
          notes: notes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '对账失败')
        return
      }
      setDone(
        `对账单 ${data.reconcileNo} 已生成：系统 ${data.systemBalance}，实盘 ${data.actualBalance}，差异 ${data.diffAmount}${data.adjusted ? '，已生成调整流水' : ''}`,
      )
      setActualBalance('')
      setNotes('')
      setAdjust(false)
      await load()
    } catch {
      setError('网络错误，未对账')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>新建对账</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">门店</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value)
                  setAccountId('')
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
              <Label className="text-xs text-muted-foreground">资金账户</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                <option value="">请选择</option>
                {storeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}（系统余额 ¥{a.balance}）
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">对账日期</Label>
              <Input
                type="date"
                value={reconcileDate}
                onChange={(e) => setReconcileDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">
                实盘金额{selected ? `（系统 ¥${selected.balance}）` : ''}
              </Label>
              <Input
                value={actualBalance}
                onChange={(e) => setActualBalance(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs text-muted-foreground">备注</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={adjust}
                  onChange={(e) => setAdjust(e.target.checked)}
                />
                按差异生成调整流水
              </label>
            </div>
            <div className="flex items-end">
              <Button type="button" onClick={submit} disabled={submitting}>
                {submitting ? '提交中…' : '提交对账'}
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
      {done && (
        <div className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
          {done}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>对账记录（{rows.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无对账记录。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">单号</th>
                    <th className="py-2 pr-3">日期</th>
                    <th className="py-2 pr-3">门店/账户</th>
                    <th className="py-2 pr-3 text-right">系统余额</th>
                    <th className="py-2 pr-3 text-right">实盘</th>
                    <th className="py-2 pr-3 text-right">差异</th>
                    <th className="py-2 pr-3">已调整</th>
                    <th className="py-2 pr-3">备注</th>
                    <th className="py-2">操作人</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b">
                      <td className="py-2 pr-3 font-mono text-xs">{r.reconcileNo}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{r.reconcileDate}</td>
                      <td className="py-2 pr-3">
                        {r.storeName}｜{r.accountName}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.systemBalance}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.actualBalance}</td>
                      <td
                        className={`py-2 pr-3 text-right tabular-nums ${
                          Number(r.diffAmount) === 0
                            ? ''
                            : Number(r.diffAmount) > 0
                              ? 'text-red-600'
                              : 'text-green-600'
                        }`}
                      >
                        {r.diffAmount}
                      </td>
                      <td className="py-2 pr-3">{r.adjusted ? '是' : '否'}</td>
                      <td className="py-2 pr-3 text-muted-foreground">{r.notes ?? '—'}</td>
                      <td className="py-2 text-muted-foreground">{r.createdBy ?? '—'}</td>
                    </tr>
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
