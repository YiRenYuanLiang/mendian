'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }

type Overview = {
  accounts: {
    id: string
    storeName: string
    name: string
    typeName: string
    balance: string
  }[]
  totalBalance: string
  period: { totalIn: string; totalOut: string; net: string }
  byCategory: {
    category: string
    categoryName: string
    direction: string
    amount: string
    count: number
  }[]
  byExpenseCategory: { categoryId: string | null; name: string; amount: string; count: number }[]
  byStore: { storeId: string; storeName: string; totalIn: string; totalOut: string; net: string }[]
  receivables: { openCount: number; totalAmount: string; outstanding: string }
  payables: { openCount: number; totalAmount: string; outstanding: string }
}

function firstDayOfMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

export function FinanceOverviewManager({ stores }: { stores: Store[] }) {
  const [data, setData] = useState<Overview | null>(null)
  const [storeId, setStoreId] = useState('')
  const [from, setFrom] = useState(firstDayOfMonth())
  const [to, setTo] = useState(localDateStr())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (storeId) params.set('storeId', storeId)
        if (from) params.set('from', from)
        if (to) params.set('to', to)
        const res = await fetch(`/api/admin/finance-overview?${params.toString()}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as Overview)
      } catch {
        setError('网络错误，总览未加载')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [storeId, from, to],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>期间与范围</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
            <Label className="text-xs text-muted-foreground">业务日期（起）</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">业务日期（止）</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="button" onClick={() => void load()}>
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

      {loading && !data && <LoadingState />}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">账户余额合计</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">¥{data.totalBalance}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">期间收入</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-red-600">
                  ¥{data.period.totalIn}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">期间支出</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-green-600">
                  ¥{data.period.totalOut}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">期间净额</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">¥{data.period.net}</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">
                  未结应收（{data.receivables.openCount} 单）
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  ¥{data.receivables.outstanding}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">
                  未结应付（{data.payables.openCount} 单）
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  ¥{data.payables.outstanding}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>资金账户余额</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3">门店</th>
                      <th className="py-2 pr-3">账户</th>
                      <th className="py-2 pr-3">类型</th>
                      <th className="py-2 text-right">余额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.accounts.map((a) => (
                      <tr key={a.id} className="border-b">
                        <td className="py-2 pr-3">{a.storeName}</td>
                        <td className="py-2 pr-3">{a.name}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{a.typeName}</td>
                        <td className="py-2 text-right tabular-nums">¥{a.balance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>期间收支构成</CardTitle>
              </CardHeader>
              <CardContent>
                {data.byCategory.length === 0 ? (
                  <p className="text-sm text-muted-foreground">期间内没有流水。</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">类别</th>
                        <th className="py-2 pr-3">方向</th>
                        <th className="py-2 pr-3 text-right">笔数</th>
                        <th className="py-2 text-right">金额</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byCategory.map((c) => (
                        <tr key={`${c.category}-${c.direction}`} className="border-b">
                          <td className="py-2 pr-3">{c.categoryName}</td>
                          <td className="py-2 pr-3">{c.direction === 'IN' ? '收入' : '支出'}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{c.count}</td>
                          <td
                            className={`py-2 text-right tabular-nums ${
                              c.direction === 'IN' ? 'text-red-600' : 'text-green-600'
                            }`}
                          >
                            {c.direction === 'IN' ? '+' : '-'}
                            {c.amount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>费用分类占比</CardTitle>
              </CardHeader>
              <CardContent>
                {data.byExpenseCategory.length === 0 ? (
                  <p className="text-sm text-muted-foreground">期间内没有登记费用。</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">分类</th>
                        <th className="py-2 pr-3 text-right">笔数</th>
                        <th className="py-2 text-right">金额</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byExpenseCategory.map((c) => (
                        <tr key={c.categoryId ?? c.name} className="border-b">
                          <td className="py-2 pr-3">{c.name}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{c.count}</td>
                          <td className="py-2 text-right tabular-nums">¥{c.amount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>分门店期间收支</CardTitle>
            </CardHeader>
            <CardContent>
              {data.byStore.length === 0 ? (
                <p className="text-sm text-muted-foreground">期间内没有流水。</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3">门店</th>
                      <th className="py-2 pr-3 text-right">收入</th>
                      <th className="py-2 pr-3 text-right">支出</th>
                      <th className="py-2 text-right">净额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byStore.map((s) => (
                      <tr key={s.storeId} className="border-b">
                        <td className="py-2 pr-3">{s.storeName}</td>
                        <td className="py-2 pr-3 text-right tabular-nums text-red-600">
                          {s.totalIn}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums text-green-600">
                          {s.totalOut}
                        </td>
                        <td className="py-2 text-right tabular-nums">{s.net}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
