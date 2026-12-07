'use client'

import { Alert } from '@/components/ui/alert'
import { Eye, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Fragment, useState } from 'react'

import { ImeiScanInput } from '@/components/imei-scan-input'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { validateImei } from '@/lib/imei-format'
import { localDateStr } from '@/lib/local-date'

type Option = { id: string; name: string }
type Product = { id: string; storeId: string; sku: string; name: string; brand: string | null; model: string | null }
type Supplier = { id: string; storeId: string; name: string }
type Order = {
  id: string; orderNo: string; storeId: string; storeName: string; supplierName: string
  status: string; orderDate: string; totalAmount: string; receivedAmount: string; itemCount: number
}
type DetailItem = {
  id: string; sku: string; productName: string; quantity: number; receivedQty: number
  returnedQty: number; unitCost: string; amount: string
}
type Detail = {
  orderNo: string; status: string; storeId: string; items: DetailItem[]
}

type DraftLine = { key: number; productId: string; quantity: string; unitCost: string }
type ActionLine = { itemId: string; quantity: string }

const STATUS_LABEL: Record<string, string> = {
  DRAFT: '草稿', ORDERED: '已下单', PARTIAL: '部分入库', RECEIVED: '已入库', RETURNED: '有退货', CANCELLED: '已取消',
}

function fmtMoney(v: string | number) {
  return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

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

type Props = {
  stores: Option[]
  products: Product[]
  suppliers: Supplier[]
  initialOrders: Order[]
  canWrite: boolean
  defaultStoreId: string
}

export function PurchaseOrdersManager({ stores, products, suppliers, initialOrders, canWrite, defaultStoreId }: Props) {
  const router = useRouter()
  const [orders] = useState(initialOrders)
  const [showCreate, setShowCreate] = useState(false)
  const [formStore, setFormStore] = useState(defaultStoreId)
  const [formSupplier, setFormSupplier] = useState('')
  const [formDate, setFormDate] = useState(localDateStr())
  const [formNotes, setFormNotes] = useState('')
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, productId: '', quantity: '1', unitCost: '' }])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailOrderId, setDetailOrderId] = useState('')
  const [action, setAction] = useState<'receive' | 'return'>('receive')
  const [actionLines, setActionLines] = useState<ActionLine[]>([])
  const [actionNotes, setActionNotes] = useState('')
  /** 入库模式下按明细收集的 IMEI：itemId → IMEI 列表。 */
  const [scanImeis, setScanImeis] = useState<Record<string, string[]>>({})
  const [scanError, setScanError] = useState('')

  const storeProducts = products.filter((p) => p.storeId === formStore)
  const storeSuppliers = suppliers.filter((s) => s.storeId === formStore)
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0)

  function refresh() {
    router.refresh()
  }

  function openCreate() {
    setError('')
    setFormStore(defaultStoreId)
    setFormSupplier('')
    setFormDate(localDateStr())
    setFormNotes('')
    setLines([{ key: 1, productId: '', quantity: '1', unitCost: '' }])
    setShowCreate(true)
  }

  function updateLine(key: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  async function submitCreate() {
    setError('')
    if (!formStore || !formSupplier) return setError('请选择门店和供应商')
    if (lines.some((l) => !l.productId || !(Number(l.quantity) > 0) || !(Number(l.unitCost) >= 0))) {
      return setError('请完整填写明细的商品、数量与单价')
    }
    setSaving(true)
    try {
      await api('/api/admin/purchase-orders', 'POST', {
        storeId: formStore,
        supplierId: formSupplier,
        orderDate: formDate,
        notes: formNotes,
        items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), unitCost: l.unitCost })),
      })
      setShowCreate(false)
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
    } finally {
      setSaving(false)
    }
  }

  async function openDetail(order: Order) {
    setError('')
    setScanError('')
    setDetail(null)
    setDetailOrderId(order.id)
    setActionLines([])
    setActionNotes('')
    setScanImeis({})
    try {
      const data = await api(`/api/admin/purchase-orders/${order.id}`, 'GET')
      setDetail(data.order)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载详情失败')
    }
  }

  function startAction(mode: 'receive' | 'return') {
    setAction(mode)
    setScanImeis({})
    setScanError('')
    if (!detail) return
    setActionLines(
      detail.items
        .filter((i) => (mode === 'receive' ? i.quantity - i.receivedQty > 0 : i.receivedQty - i.returnedQty > 0))
        .map((i) => ({
          itemId: i.id,
          quantity: String(mode === 'receive' ? i.quantity - i.receivedQty : i.receivedQty - i.returnedQty),
        })),
    )
  }

  /** 扫描 IMEI 加入指定明细；入库前先查重，已存在的一律拒绝。 */
  async function handleScan(itemId: string, raw: string) {
    setScanError('')
    const checked = validateImei(raw)
    if (!checked.ok) {
      setScanError(checked.error)
      return
    }
    if ((scanImeis[itemId] ?? []).includes(checked.imei)) {
      setScanError(`IMEI ${checked.imei} 已在该明细的列表中`)
      return
    }
    for (const [otherId, list] of Object.entries(scanImeis)) {
      if (otherId !== itemId && list.includes(checked.imei)) {
        setScanError(`IMEI ${checked.imei} 已扫到其他明细，同一台设备只能入库一次`)
        return
      }
    }
    try {
      const res = await fetch(`/api/admin/serial-numbers/lookup?imei=${encodeURIComponent(checked.imei)}`)
      if (res.status === 403) {
        setScanError(`IMEI ${checked.imei} 已存在于其他门店，不能重复入库`)
        return
      }
      const data = await res.json()
      if (!res.ok) {
        setScanError(data.error ?? '查询失败')
        return
      }
      if (data.found) {
        const s = data.serial
        setScanError(
          `IMEI ${checked.imei} 已存在（${s.storeName} · ${s.productName} · ${s.statusLabel}），不能重复入库`,
        )
        return
      }
    } catch {
      setScanError('网络错误，未能校验该 IMEI')
      return
    }
    setScanImeis((prev) => ({ ...prev, [itemId]: [...(prev[itemId] ?? []), checked.imei] }))
  }

  async function submitAction() {
    setError('')
    const valid = actionLines.filter((l) => Number(l.quantity) > 0)
    if (valid.length === 0) return setError('没有可处理的明细')

    // 入库模式下把扫码结果一并提交；扫码数量必须等于该明细本次入库数量
    const serials =
      action === 'receive'
        ? valid
            .map((l) => ({ itemId: l.itemId, imeis: scanImeis[l.itemId] ?? [] }))
            .filter((s) => s.imeis.length > 0)
        : []

    if (action === 'receive') {
      for (const s of serials) {
        const qty = Number(valid.find((l) => l.itemId === s.itemId)?.quantity ?? 0)
        if (s.imeis.length !== qty) {
          const item = detail?.items.find((i) => i.id === s.itemId)
          return setError(
            `「${item?.productName ?? s.itemId}」本次入库 ${qty} 台，但扫码 ${s.imeis.length} 个，两者必须一致`,
          )
        }
      }
    }

    setSaving(true)
    try {
      await api(`/api/admin/purchase-orders/${action}`, 'POST', {
        orderId: detailOrderId,
        items: valid.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity) })),
        serials: serials.length > 0 ? serials : undefined,
        notes: actionNotes,
      })
      const data = await api(`/api/admin/purchase-orders/${detailOrderId}`, 'GET')
      setDetail(data.order)
      setScanImeis({})
      setScanError('')
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground">共 {orders.length} 张采购单</div>
        {canWrite && <Button onClick={openCreate}><Plus className="h-4 w-4" />新建采购单</Button>}
      </div>

      {showCreate && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label>门店</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={formStore} onChange={(e) => { setFormStore(e.target.value); setFormSupplier('') }}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <Label>供应商</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={formSupplier} onChange={(e) => setFormSupplier(e.target.value)}>
                  <option value="">请选择</option>
                  {storeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <Label>订单日期</Label>
                <Input className="mt-1" type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_80px_100px_36px] gap-2 text-xs text-muted-foreground">
                <span>商品</span><span>数量</span><span>单价</span><span></span>
              </div>
              {lines.map((line) => (
                <div key={line.key} className="grid grid-cols-[1fr_80px_100px_36px] gap-2">
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={line.productId} onChange={(e) => updateLine(line.key, { productId: e.target.value })}>
                    <option value="">请选择商品</option>
                    {storeProducts.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                    ))}
                  </select>
                  <Input className="h-9" type="number" min="1" value={line.quantity}
                    onChange={(e) => updateLine(line.key, { quantity: e.target.value })} />
                  <Input className="h-9" type="number" min="0" step="0.01" placeholder="单价" value={line.unitCost}
                    onChange={(e) => updateLine(line.key, { unitCost: e.target.value })} />
                  <Button variant="ghost" size="sm" disabled={lines.length === 1}
                    onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}>✕</Button>
                </div>
              ))}
              <Button variant="outline" size="sm"
                onClick={() => setLines((prev) => [...prev, { key: Date.now(), productId: '', quantity: '1', unitCost: '' }])}>
                + 添加明细
              </Button>
            </div>

            <div>
              <Label>备注</Label>
              <Input className="mt-1" value={formNotes} onChange={(e) => setFormNotes(e.target.value)} placeholder="可选" />
            </div>

            <div className="flex items-center justify-between">
              <div className="text-sm">合计金额：<strong className="text-base">¥{fmtMoney(total)}</strong></div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setShowCreate(false)}>取消</Button>
                <Button onClick={submitCreate} disabled={saving}>{saving ? '保存中…' : '保存采购单'}</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {error && <Alert variant="danger">{error}</Alert>}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">采购单号</th><th className="px-4 py-3">门店</th>
                  <th className="px-4 py-3">供应商</th><th className="px-4 py-3">日期</th>
                  <th className="px-4 py-3">金额</th><th className="px-4 py-3">状态</th><th className="px-4 py-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-t">
                    <td className="px-4 py-3 font-medium">{o.orderNo}</td>
                    <td className="px-4 py-3">{o.storeName}</td>
                    <td className="px-4 py-3">{o.supplierName}</td>
                    <td className="px-4 py-3">{o.orderDate}</td>
                    <td className="px-4 py-3">¥{fmtMoney(o.totalAmount)}</td>
                    <td className="px-4 py-3">{STATUS_LABEL[o.status] ?? o.status}</td>
                    <td className="px-4 py-3">
                      <Button variant="ghost" size="sm" onClick={() => openDetail(o)}><Eye className="h-4 w-4" />详情</Button>
                      <a
                        href={`/print/purchase-order/${o.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-1 inline-flex h-8 items-center rounded-md px-3 text-sm hover:bg-muted"
                      >
                        打印
                      </a>
                    </td>
                  </tr>
                ))}
                {orders.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">暂无采购单</td></tr>}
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
                <h2 className="text-lg font-semibold">{detail.orderNo}</h2>
                <p className="text-xs text-muted-foreground">状态：{STATUS_LABEL[detail.status] ?? detail.status}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setDetail(null)}>关闭</Button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">商品</th><th className="px-3 py-2">订购</th>
                    <th className="px-3 py-2">已入库</th><th className="px-3 py-2">已退货</th>
                    <th className="px-3 py-2">单价</th>
                    {canWrite && <th className="px-3 py-2">本次数量</th>}
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((item) => {
                    const act = actionLines.find((l) => l.itemId === item.id)
                    const scanned = scanImeis[item.id] ?? []
                    const showScan = action === 'receive' && canWrite && !!act && Number(act.quantity) > 0
                    return (
                      <Fragment key={item.id}>
                        <tr className="border-t">
                          <td className="px-3 py-2">{item.sku} · {item.productName}</td>
                          <td className="px-3 py-2">{item.quantity}</td>
                          <td className="px-3 py-2">{item.receivedQty}</td>
                          <td className="px-3 py-2">{item.returnedQty}</td>
                          <td className="px-3 py-2">¥{fmtMoney(item.unitCost)}</td>
                          {canWrite && (
                            <td className="px-3 py-2">
                              {act && (
                                <Input className="h-8 w-20" type="number" min="0" value={act.quantity}
                                  onChange={(e) => setActionLines((prev) => prev.map((l) =>
                                    l.itemId === item.id ? { ...l, quantity: e.target.value } : l))} />
                              )}
                            </td>
                          )}
                        </tr>
                        {showScan && (
                          <tr className="border-t bg-muted/20">
                            <td colSpan={canWrite ? 6 : 5} className="px-3 py-2">
                              <div className="space-y-2">
                                <ImeiScanInput
                                  onScan={(raw) => handleScan(item.id, raw)}
                                  placeholder="扫描该商品的 IMEI，回车确认"
                                />
                                <p className="text-xs text-muted-foreground">
                                  已扫 {scanned.length} 个 / 本次入库 {act?.quantity} 台，扫码数量必须与入库数量一致。
                                  不扫码也可以直接入库（按数量入库，不建单台档案）。
                                </p>
                                {scanned.length > 0 && (
                                  <div className="flex flex-wrap gap-2">
                                    {scanned.map((imei) => (
                                      <span key={imei}
                                        className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs">
                                        {imei}
                                        <button type="button"
                                          className="text-muted-foreground hover:text-destructive"
                                          aria-label={`移除 ${imei}`}
                                          onClick={() => setScanImeis((prev) => ({
                                            ...prev,
                                            [item.id]: (prev[item.id] ?? []).filter((x) => x !== imei),
                                          }))}>
                                          ✕
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {scanError && <Alert variant="danger">{scanError}</Alert>}

            {canWrite && (
              <div className="flex flex-wrap items-end gap-3 border-t pt-4">
                <div className="flex gap-2">
                  <Button variant={action === 'receive' ? 'default' : 'outline'} size="sm"
                    onClick={() => startAction('receive')} disabled={!['DRAFT', 'ORDERED', 'PARTIAL'].includes(detail.status)}>入库模式</Button>
                  <Button variant={action === 'return' ? 'default' : 'outline'} size="sm"
                    onClick={() => startAction('return')} disabled={!['PARTIAL', 'RECEIVED', 'RETURNED'].includes(detail.status)}>退货模式</Button>
                </div>
                <div className="flex-1 min-w-[160px]">
                  <Label>备注</Label>
                  <Input className="mt-1" value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} placeholder="可选" />
                </div>
                <Button size="sm" onClick={submitAction} disabled={saving}>
                  {saving ? '处理中…' : `确认${action === 'receive' ? '入库' : '退货'}`}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
