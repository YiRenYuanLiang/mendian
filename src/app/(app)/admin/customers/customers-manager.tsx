'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Store = { id: string; name: string }

type Customer = {
  id: string
  storeName: string
  name: string
  phone: string | null
  source: string | null
  orderCount: number
  createdAt: string
}

export function CustomersManager({
  stores,
  canWrite,
}: {
  stores: Store[]
  canWrite: boolean
}) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [keyword, setKeyword] = useState('')
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [source, setSource] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const params = new URLSearchParams()
    if (storeId) params.set('storeId', storeId)
    if (keyword) params.set('keyword', keyword)
    try {
      const res = await fetch(`/api/admin/customers?${params.toString()}`)
      const data = await res.json()
      setCustomers(data.customers ?? [])
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [storeId, keyword])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const create = async () => {
    if (!name.trim()) {
      setError('请填写客户姓名')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          name: name.trim(),
          phone: phone.trim() || undefined,
          source: source.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '建档失败')
        return
      }
      setName('')
      setPhone('')
      setSource('')
      await load()
    } catch {
      setError('网络错误，建档未提交')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>新增客户</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">门店</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">姓名</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">电话</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">来源</Label>
              <Input
                value={source}
                placeholder="自然客流 / 老客介绍"
                onChange={(e) => setSource(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button type="button" onClick={create} disabled={submitting}>
                {submitting ? '提交中…' : '建档'}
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
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>客户列表（{customers.length}）</CardTitle>
          <Input
            className="h-9 w-48"
            placeholder="按姓名或电话搜索"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : customers.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无客户档案。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">姓名</th>
                    <th className="py-2 pr-3">电话</th>
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">来源</th>
                    <th className="py-2 pr-3">成交次数</th>
                    <th className="py-2">建档时间</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id} className="border-b">
                      <td className="py-2 pr-3 font-medium">{c.name}</td>
                      <td className="py-2 pr-3">{c.phone ?? '—'}</td>
                      <td className="py-2 pr-3">{c.storeName}</td>
                      <td className="py-2 pr-3">{c.source ?? '—'}</td>
                      <td className="py-2 pr-3">{c.orderCount}</td>
                      <td className="py-2">{c.createdAt.slice(0, 10)}</td>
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
