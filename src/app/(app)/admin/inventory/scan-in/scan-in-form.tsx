'use client'

import { useCallback, useMemo, useState } from 'react'

import { ImeiScanInput } from '@/components/imei-scan-input'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { validateImei } from '@/lib/imei-format'

type Store = { id: string; name: string }
type Product = {
  id: string
  storeId: string
  sku: string
  name: string
  brand: string | null
  model: string | null
  purchaseCost: string | null
  categoryName: string
}

export function ScanInForm({ stores, products }: { stores: Store[]; products: Product[] }) {
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [productId, setProductId] = useState('')
  const [unitCost, setUnitCost] = useState('')
  const [grade, setGrade] = useState('')
  const [notes, setNotes] = useState('')
  const [imeis, setImeis] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const storeProducts = useMemo(
    () => products.filter((p) => p.storeId === storeId),
    [products, storeId],
  )

  const onStoreChange = (sid: string) => {
    setStoreId(sid)
    setProductId('')
    setUnitCost('')
    setImeis([])
    setError(null)
    setSuccess(null)
  }

  const onProductChange = (pid: string) => {
    setProductId(pid)
    const p = storeProducts.find((x) => x.id === pid)
    setUnitCost(p?.purchaseCost ?? '')
    setError(null)
  }

  const handleScan = useCallback(
    async (raw: string) => {
      setError(null)
      setSuccess(null)
      const checked = validateImei(raw)
      if (!checked.ok) {
        setError(checked.error)
        return
      }
      if (imeis.includes(checked.imei)) {
        setError(`IMEI ${checked.imei} 已在本次列表中，不要重复扫描`)
        return
      }
      // 入库前预检：已存在直接拒绝，避免整批提交才报错
      try {
        const res = await fetch(
          `/api/admin/serial-numbers/lookup?imei=${encodeURIComponent(checked.imei)}`,
        )
        if (res.status === 403) {
          setError(`IMEI ${checked.imei} 已存在于其他门店，不能重复入库`)
          return
        }
        const data = await res.json()
        if (!res.ok) {
          setError(data.error ?? '查询失败')
          return
        }
        if (data.found) {
          const s = data.serial
          setError(
            `IMEI ${checked.imei} 已存在（${s.storeName} · ${s.productName} · ${s.statusLabel}），不能重复入库`,
          )
          return
        }
      } catch {
        setError('网络错误，未能校验该 IMEI')
        return
      }
      setImeis((prev) => [...prev, checked.imei])
    },
    [imeis],
  )

  const removeImei = (imei: string) => {
    setImeis((prev) => prev.filter((x) => x !== imei))
  }

  const handleSubmit = async () => {
    setError(null)
    setSuccess(null)
    if (!storeId) return setError('请选择门店')
    if (!productId) return setError('请选择商品')
    if (!/^\d+(\.\d{1,2})?$/.test(unitCost.trim())) return setError('请填写正确的入库单价（最多两位小数）')
    if (imeis.length === 0) return setError('请至少扫描一个 IMEI')

    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/inventory/scan-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          productId,
          unitCost: unitCost.trim(),
          imeis,
          grade: grade.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '入库失败')
        return
      }
      setSuccess(`入库完成：单号 ${data.docNo}，共 ${data.count} 台`)
      setImeis([])
      setNotes('')
    } catch {
      setError('网络错误，入库未提交')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>入库信息</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="store">门店</Label>
            {/* 门店不多时用 iOS 分段控制器，点一下就切；超过 4 家仍用下拉 */}
            {stores.length <= 4 ? (
              <SegmentedControl
                aria-label="门店"
                value={storeId}
                onChange={onStoreChange}
                options={stores.map((s) => ({ value: s.id, label: s.name }))}
              />
            ) : (
              <Select
                id="store"
                value={storeId}
                onChange={(e) => onStoreChange(e.target.value)}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="product">商品</Label>
            <Select
              id="product"
              value={productId}
              onChange={(e) => onProductChange(e.target.value)}
            >
              <option value="">请选择商品</option>
              {storeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}（{p.categoryName}）
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="unitCost">入库单价</Label>
            <Input
              id="unitCost"
              className="h-9"
              value={unitCost}
              placeholder="0.00"
              onChange={(e) => setUnitCost(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="grade">成色（选填）</Label>
            <Input
              id="grade"
              className="h-9"
              value={grade}
              placeholder="如 99新 / 95新"
              onChange={(e) => setGrade(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
            <Label htmlFor="notes">备注（选填）</Label>
            <Input
              id="notes"
              className="h-9"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>扫描 IMEI（已扫 {imeis.length} 台）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ImeiScanInput onScan={handleScan} autoFocus scanned={imeis} />
          {imeis.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              用扫码枪扫描，或手动输入 15 位 IMEI 后回车。也可以点「摄像头」用摄像头识别。
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {imeis.map((imei) => (
                <span
                  key={imei}
                  className="inline-flex items-center gap-1.5 rounded-full border bg-secondary/40 px-2.5 py-1 text-sm tabular-nums"
                >
                  {imei}
                  <button
                    type="button"
                    className="rounded-full px-1 text-muted-foreground transition-colors hover:text-destructive"
                    onClick={() => removeImei(imei)}
                    aria-label={`移除 ${imei}`}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}

          {error && <Alert variant="danger">{error}</Alert>}
          {success && <Alert variant="success">{success}</Alert>}

          <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
            <Button
              type="button"
              className="h-10"
              onClick={handleSubmit}
              disabled={submitting || imeis.length === 0}
            >
              {submitting ? '入库中…' : `确认入库（${imeis.length} 台）`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10"
              disabled={imeis.length === 0 || submitting}
              onClick={() => {
                setImeis([])
                setError(null)
              }}
            >
              清空列表
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
