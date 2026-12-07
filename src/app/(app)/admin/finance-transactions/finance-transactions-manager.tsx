'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Store = { id: string; name: string }

type Account = { id: string; storeId: string; storeName: string; name: string }

type Txn = {
  id: string
  storeName: string
  accountName: string
  direction: string
  category: string
  categoryName: string
  amount: string
  balanceAfter: string
  documentTypeName: string
  documentNo: string
  transactionDate: string | null
  expenseCategoryName: string | null
  counterparty: string | null
  notes: string | null
  operator: string
  createdAt: string
}

type Summary = {
  totalIn: string
  totalOut: string
  net: string
  inCount: number
  outCount: number
  returned: number
  truncated: boolean
}

const CATEGORIES = [
  { code: '', name: '全部类别' },
  { code: 'SALE', name: '销售收款' },
  { code: 'SALE_REFUND', name: '销售退款' },
  { code: 'EXPENSE', name: '日常支出' },
  { code: 'OTHER_INCOME', name: '其他收入' },
  { code: 'RECEIVABLE_RECEIPT', name: '应收收款' },
  { code: 'PAYABLE_PAYMENT', name: '应付付款' },
  { code: 'TRANSFER_IN', name: '账户转入' },
  { code: 'TRANSFER_OUT', name: '账户转出' },
  { code: 'OPENING', name: '期初余额' },
  { code: 'ADJUST', name: '对账调整' },
]

export function FinanceTransactionsManager({ stores }: { stores: Store[] }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [rows, setRows] = useState<Txn[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [storeId, setStoreId] = useState('')
  const [accountId, setAccountId] = useState('')
  const [direction, setDirection] = useState('')
  const [category, setCategory] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (storeId) params.set('storeId', storeId)
        if (accountId) params.set('accountId', accountId)
        if (direction) params.set('direction', direction)
        if (category) params.set('category', category)
        if (from) params.set('from', from)
        if (to) params.set('to', to)
        if (keyword.trim()) params.set('keyword', keyword.trim())
        const res = await fetch(`/api/admin/finance-transactions?${params.toString()}`)
        const data = await res.json()
        if (!res.ok) {
          setError(data.error ?? '查询失败')
          return
        }
        setRows(data.transactions ?? [])
        setSummary(data.summary ?? null)
      } catch {
        setError('网络错误，流水未加载')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [storeId, accountId, direction, category, from, to, keyword],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  useEffect(() => {
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch('/api/admin/finance-accounts')
          const data = await res.json()
          setAccounts(data.accounts ?? [])
        } catch {
          // 账户列表加载失败不影响流水查询
        }
      })()
    }, 0)
    return () => clearTimeout(timer)
  }, [])

  const visibleAccounts = storeId ? accounts.filter((a) => a.storeId === storeId) : accounts

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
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
              <option value="">全部门店</option>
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
              <option value="">全部账户</option>
              {visibleAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.storeName}｜{a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">方向</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
            >
              <option value="">全部</option>
              <option value="IN">收入</option>
              <option value="OUT">支出</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">类别</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">业务日期（起）</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">业务日期（止）</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">单号/对方/备注</Label>
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="如 XS-2026…"
            />
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" onClick={() => void load()}>
              查询
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setStoreId('')
                setAccountId('')
                setDirection('')
                setCategory('')
                setFrom('')
                setTo('')
                setKeyword('')
              }}
            >
              重置
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">期间收入（{summary.inCount} 笔）</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-red-600">
                ¥{summary.totalIn}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">期间支出（{summary.outCount} 笔）</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-green-600">
                ¥{summary.totalOut}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">净额</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">¥{summary.net}</p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            流水明细（显示 {rows.length} 条{summary?.truncated ? '，已达上限，请缩小范围' : ''}）
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">没有符合条件的流水。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">业务日期</th>
                    <th className="py-2 pr-3">门店/账户</th>
                    <th className="py-2 pr-3">类别</th>
                    <th className="py-2 pr-3">费用分类</th>
                    <th className="py-2 pr-3 text-right">金额</th>
                    <th className="py-2 pr-3 text-right">变动后余额</th>
                    <th className="py-2 pr-3">来源单据</th>
                    <th className="py-2 pr-3">对方</th>
                    <th className="py-2 pr-3">备注</th>
                    <th className="py-2">操作人</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className="border-b">
                      <td className="py-2 pr-3 whitespace-nowrap">{t.transactionDate}</td>
                      <td className="py-2 pr-3">
                        {t.storeName}｜{t.accountName}
                      </td>
                      <td className="py-2 pr-3">{t.categoryName}</td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {t.expenseCategoryName ?? '—'}
                      </td>
                      <td
                        className={`py-2 pr-3 text-right tabular-nums ${
                          t.direction === 'IN' ? 'text-red-600' : 'text-green-600'
                        }`}
                      >
                        {t.direction === 'IN' ? '+' : '-'}
                        {t.amount}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{t.balanceAfter}</td>
                      <td className="py-2 pr-3">
                        {t.documentTypeName} {t.documentNo}
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{t.counterparty ?? '—'}</td>
                      <td className="py-2 pr-3 text-muted-foreground">{t.notes ?? '—'}</td>
                      <td className="py-2 text-muted-foreground">{t.operator}</td>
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
