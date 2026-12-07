'use client'

import { Alert } from '@/components/ui/alert'
import { Eye, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Option = { id: string; name: string }
type RecordRow = { id: string; recordNo: string; storeName: string; status: string; takingDate: string; itemCount: number }
type DetailItem = { id: string; sku: string; productName: string; systemQty: number; actualQty: number; difference: number; unitCost: string }
type Detail = { recordNo: string; status: string; items: DetailItem[] }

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

export function StocktakingsManager({ stores, initialRecords, canWrite, defaultStoreId }: {
  stores: Option[]; initialRecords: RecordRow[]; canWrite: boolean; defaultStoreId: string
}) {
  const router = useRouter()
  const [showCreate, setShowCreate] = useState(false)
  const [storeId, setStoreId] = useState(defaultStoreId)
  const [date, setDate] = useState(localDateStr())
  const [notes, setNotes] = useState('')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailId, setDetailId] = useState('')
  const [actualMap, setActualMap] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function openCreate() {
    setError('')
    setStoreId(defaultStoreId)
    setDate(localDateStr())
    setNotes('')
    setShowCreate(true)
  }

  async function submitCreate() {
    setError('')
    if (!storeId) return setError('请选择门店')
    setSaving(true)
    try {
      await api('/api/admin/stocktakings', 'POST', { storeId, takingDate: date, notes })
      setShowCreate(false)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
    } finally {
      setSaving(false)
    }
  }

  async function openDetail(r: RecordRow) {
    setError('')
    setDetail(null)
    setDetailId(r.id)
    try {
      const data = await api(`/api/admin/stocktakings/${r.id}`, 'GET')
      setDetail(data.record)
      setActualMap(Object.fromEntries(data.record.items.map((i: DetailItem) => [i.id, String(i.actualQty)])))
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载详情失败')
    }
  }

  async function saveActuals() {
    setError('')
    if (!detail) return
    setSaving(true)
    try {
      await api(`/api/admin/stocktakings/${detailId}`, 'PATCH', {
        items: detail.items.map((i) => ({ itemId: i.id, actualQty: Number(actualMap[i.id] ?? i.actualQty) })),
      })
      const data = await api(`/api/admin/stocktakings/${detailId}`, 'GET')
      setDetail(data.record)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function confirm() {
    setError('')
    setSaving(true)
    try {
      await api(`/api/admin/stocktakings/${detailId}`, 'POST')
      const data = await api(`/api/admin/stocktakings/${detailId}`, 'GET')
      setDetail(data.record)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '确认失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground">共 {initialRecords.length} 张盘点单</div>
        {canWrite && <Button onClick={openCreate}><Plus className="h-4 w-4" />新建盘点</Button>}
      </div>

      {showCreate && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label>门店</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <Label>盘点日期</Label>
                <Input className="mt-1" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <div>
              <Label>备注</Label>
              <Input className="mt-1" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="可选" />
            </div>
            <p className="text-xs text-muted-foreground">建单后将自动快照该门店当前所有库存的账面数量。</p>
            {error && <Alert variant="danger">{error}</Alert>}
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowCreate(false)}>取消</Button>
              <Button onClick={submitCreate} disabled={saving}>{saving ? '创建中…' : '创建盘点单'}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && !showCreate && <Alert variant="danger">{error}</Alert>}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">盘点单号</th><th className="px-4 py-3">门店</th>
                  <th className="px-4 py-3">日期</th><th className="px-4 py-3">明细数</th>
                  <th className="px-4 py-3">状态</th><th className="px-4 py-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {initialRecords.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="px-4 py-3 font-medium">{r.recordNo}</td>
                    <td className="px-4 py-3">{r.storeName}</td>
                    <td className="px-4 py-3">{r.takingDate}</td>
                    <td className="px-4 py-3">{r.itemCount}</td>
                    <td className="px-4 py-3">{r.status === 'CONFIRMED' ? '已确认' : r.status === 'CANCELLED' ? '已取消' : '草稿'}</td>
                    <td className="px-4 py-3">
                      <Button variant="ghost" size="sm" onClick={() => openDetail(r)}><Eye className="h-4 w-4" />详情</Button>
                      <a
                        href={`/print/stocktaking/${r.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-1 inline-flex h-8 items-center rounded-md px-3 text-sm hover:bg-muted"
                      >
                        打印
                      </a>
                    </td>
                  </tr>
                ))}
                {initialRecords.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">暂无盘点单</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {detail && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{detail.recordNo}</h2>
                <p className="text-xs text-muted-foreground">状态：{detail.status === 'CONFIRMED' ? '已确认' : '草稿'}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setDetail(null)}>关闭</Button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">商品</th><th className="px-3 py-2">账面</th>
                    <th className="px-3 py-2">实盘</th><th className="px-3 py-2">差异</th><th className="px-3 py-2">成本</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((i) => {
                    const actual = Number(actualMap[i.id] ?? i.actualQty)
                    const diff = actual - i.systemQty
                    return (
                      <tr key={i.id} className="border-t">
                        <td className="px-3 py-2">{i.sku} · {i.productName}</td>
                        <td className="px-3 py-2">{i.systemQty}</td>
                        <td className="px-3 py-2">
                          {detail.status === 'DRAFT' && canWrite ? (
                            <Input className="h-8 w-20" type="number" min="0" value={actualMap[i.id] ?? i.actualQty}
                              onChange={(e) => setActualMap((prev) => ({ ...prev, [i.id]: e.target.value }))} />
                          ) : actual}
                        </td>
                        <td className={`px-3 py-2 font-semibold ${diff > 0 ? 'text-green-600' : diff < 0 ? 'text-red-600' : ''}`}>
                          {diff > 0 ? '+' : ''}{diff}
                        </td>
                        <td className="px-3 py-2">¥{Number(i.unitCost).toFixed(4)}</td>
                      </tr>
                    )
                  })}
                  {detail.items.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">该门店暂无库存，无需盘点</td></tr>}
                </tbody>
              </table>
            </div>

            {detail.status === 'DRAFT' && canWrite && (
              <div className="flex gap-2 justify-end border-t pt-4">
                <Button variant="outline" size="sm" onClick={saveActuals} disabled={saving}>保存实盘数</Button>
                <Button size="sm" onClick={confirm} disabled={saving}>{saving ? '处理中…' : '确认盘点'}</Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
