'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Store = { id: string; name: string }

type Stats = {
  total: {
    orderCount: number
    salesAmount: string
    costAmount: string
    grossProfit: string
    refundAmount: string
    grossMargin: string
  }
  byStore: { storeId: string; storeName: string; orderCount: number; salesAmount: string; grossProfit: string }[]
  byMethod: { method: string; methodName: string; amount: string }[]
  bySalesperson: {
    employeeId: string
    name: string
    orderCount: number
    salesAmount: string
    grossProfit: string
    commission: string
  }[]
}

export function SalesStatsView({ stores }: { stores: Store[] }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [storeId, setStoreId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const params = new URLSearchParams()
    if (storeId) params.set('storeId', storeId)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/sales-stats?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        return
      }
      setStats(data)
    } catch {
      setError('网络错误，加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [storeId, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-4">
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

      {loading && <LoadingState />}

      {stats && !loading && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">订单数</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{stats.total.orderCount}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">净销售额</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{stats.total.salesAmount}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">销售成本</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{stats.total.costAmount}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">毛利</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{stats.total.grossProfit}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">毛利率</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{stats.total.grossMargin}%</CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>按门店</CardTitle>
            </CardHeader>
            <CardContent>
              {stats.byStore.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无数据</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3">门店</th>
                      <th className="py-2 pr-3">订单数</th>
                      <th className="py-2 pr-3">销售额</th>
                      <th className="py-2">毛利</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byStore.map((s) => (
                      <tr key={s.storeId} className="border-b">
                        <td className="py-2 pr-3 font-medium">{s.storeName}</td>
                        <td className="py-2 pr-3">{s.orderCount}</td>
                        <td className="py-2 pr-3">{s.salesAmount}</td>
                        <td className="py-2">{s.grossProfit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>按支付方式（净额）</CardTitle>
              </CardHeader>
              <CardContent>
                {stats.byMethod.length === 0 ? (
                  <p className="text-sm text-muted-foreground">暂无数据</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {stats.byMethod.map((m) => (
                      <li key={m.method} className="flex justify-between">
                        <span>{m.methodName}</span>
                        <span className="font-medium">{m.amount}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>按销售员</CardTitle>
              </CardHeader>
              <CardContent>
                {stats.bySalesperson.length === 0 ? (
                  <p className="text-sm text-muted-foreground">暂无数据</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-1.5 pr-3">销售员</th>
                        <th className="py-1.5 pr-3">单数</th>
                        <th className="py-1.5 pr-3">销售额</th>
                        <th className="py-1.5 pr-3">毛利</th>
                        <th className="py-1.5">提成</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.bySalesperson.map((s) => (
                        <tr key={s.employeeId} className="border-b">
                          <td className="py-1.5 pr-3 font-medium">{s.name}</td>
                          <td className="py-1.5 pr-3">{s.orderCount}</td>
                          <td className="py-1.5 pr-3">{s.salesAmount}</td>
                          <td className="py-1.5 pr-3">{s.grossProfit}</td>
                          <td className="py-1.5">{s.commission}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
