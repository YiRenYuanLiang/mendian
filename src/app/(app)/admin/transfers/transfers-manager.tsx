'use client'

import { Alert } from '@/components/ui/alert'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Option = { id: string; name: string }
type Product = { id: string; storeId: string; sku: string; name: string }
type Transfer = {
  id: string; transferNo: string; fromStoreName: string; toStoreName: string
  status: string; transferDate: string; itemCount: number
}
type Line = { key: number; productId: string; quantity: string }

async function api(path: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `请求失败 (${res.status})`)
  return data
}

export function TransfersManager({ stores, products, initialTransfers, canWrite, defaultStoreId }: {
  stores: Option[]; products: Product[]; initialTransfers: Transfer[]; canWrite: boolean; defaultStoreId: string
}) {
  const router = useRouter()
  const [showCreate, setShowCreate] = useState(false)
  const [fromStore, setFromStore] = useState(defaultStoreId)
  const [toStore, setToStore] = useState('')
  const [date, setDate] = useState(localDateStr())
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', quantity: '1' }])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const storeProducts = products.filter((p) => p.storeId === fromStore)

  function openCreate() {
    setError('')
    setFromStore(defaultStoreId)
    setToStore('')
    setDate(localDateStr())
    setNotes('')
    setLines([{ key: 1, productId: '', quantity: '1' }])
    setShowCreate(true)
  }

  async function submit() {
    setError('')
    if (!fromStore || !toStore) return setError('请选择调出门店与调入门店')
    if (fromStore === toStore) return setError('调出与调入门店不能相同')
    if (lines.some((l) => !l.productId || !(Number(l.quantity) > 0))) {
      return setError('请完整填写商品与数量')
    }
    setSaving(true)
    try {
      await api('/api/admin/transfers', 'POST', {
        fromStoreId: fromStore,
        toStoreId: toStore,
        transferDate: date,
        notes,
        items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity) })),
      })
      setShowCreate(false)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '调拨失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground">共 {initialTransfers.length} 笔调拨</div>
        {canWrite && <Button onClick={openCreate}>新建调拨</Button>}
      </div>

      {showCreate && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label>调出门店</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={fromStore} onChange={(e) => { setFromStore(e.target.value); setLines((p) => p.map((l) => ({ ...l, productId: '' }))) }}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <Label>调入门店</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={toStore} onChange={(e) => setToStore(e.target.value)}>
                  <option value="">请选择</option>
                  {stores.filter((s) => s.id !== fromStore).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <Label>调拨日期</Label>
                <Input className="mt-1" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_100px_36px] gap-2 text-xs text-muted-foreground">
                <span>商品（调出门店库存）</span><span>数量</span><span></span>
              </div>
              {lines.map((line) => (
                <div key={line.key} className="grid grid-cols-[1fr_100px_36px] gap-2">
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={line.productId}
                    onChange={(e) => setLines((prev) => prev.map((l) => l.key === line.key ? { ...l, productId: e.target.value } : l))}>
                    <option value="">请选择商品</option>
                    {storeProducts.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
                  </select>
                  <Input className="h-9" type="number" min="1" value={line.quantity}
                    onChange={(e) => setLines((prev) => prev.map((l) => l.key === line.key ? { ...l, quantity: e.target.value } : l))} />
                  <Button variant="ghost" size="sm" disabled={lines.length === 1}
                    onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}>✕</Button>
                </div>
              ))}
              <Button variant="outline" size="sm"
                onClick={() => setLines((prev) => [...prev, { key: Date.now(), productId: '', quantity: '1' }])}>+ 添加明细</Button>
            </div>

            <div>
              <Label>备注</Label>
              <Input className="mt-1" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="可选" />
            </div>

            {error && <Alert variant="danger">{error}</Alert>}

            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowCreate(false)}>取消</Button>
              <Button onClick={submit} disabled={saving}>{saving ? '处理中…' : '确认调拨'}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">调拨单号</th><th className="px-4 py-3">调出</th>
                  <th className="px-4 py-3">调入</th><th className="px-4 py-3">日期</th>
                  <th className="px-4 py-3">明细数</th><th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {initialTransfers.map((t) => (
                  <tr key={t.id} className="border-t">
                    <td className="px-4 py-3 font-medium">{t.transferNo}</td>
                    <td className="px-4 py-3">{t.fromStoreName}</td>
                    <td className="px-4 py-3">{t.toStoreName}</td>
                    <td className="px-4 py-3">{t.transferDate}</td>
                    <td className="px-4 py-3">{t.itemCount}</td>
                    <td className="px-4 py-3">{t.status === 'TRANSFERRED' ? '已调拨' : t.status === 'CANCELLED' ? '已取消' : '草稿'}</td>
                    <td className="px-4 py-3">
                      <a
                        href={`/print/transfer/${t.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center rounded-md px-3 text-sm hover:bg-muted"
                      >
                        打印
                      </a>
                    </td>
                  </tr>
                ))}
                {initialTransfers.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">暂无调拨记录</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
