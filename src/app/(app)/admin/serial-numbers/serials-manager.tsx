'use client'

import { Pencil, Plus, Search, Smartphone } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { CopyButton } from '@/components/copy-button'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Sheet } from '@/components/ui/sheet'
import { TableSkeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatAmount } from '@/lib/money'

type Option = { id: string; name: string }
type Product = { id: string; sku: string; name: string; storeId: string }
type Serial = {
  id: string
  imei: string
  imei2: string | null
  status: string
  grade: string | null
  purchaseCost: string | null
  storeId: string
  storeName: string
  productId: string
  productName: string
  productSku: string
  notes: string | null
}

const STATUS_LABEL: Record<string, string> = {
  IN_STOCK: '在库',
  SOLD: '已售',
  REPAIR: '维修中',
  TRANSFER: '调拨中',
  DISABLED: '停用',
}

/** 状态色标：在库绿、已售灰、维修黄、调拨蓝、停用红 */
const STATUS_VARIANT: Record<string, 'success' | 'secondary' | 'warning' | 'info' | 'danger'> = {
  IN_STOCK: 'success',
  SOLD: 'secondary',
  REPAIR: 'warning',
  TRANSFER: 'info',
  DISABLED: 'danger',
}

const STATUS_OPTIONS = Object.entries(STATUS_LABEL)

type FormState = {
  imei: string
  imei2: string
  productId: string
  storeId: string
  grade: string
  purchaseCost: string
  notes: string
  mode: 'create' | 'edit'
  id?: string
}

type Props = {
  products: Product[]
  stores: Option[]
  canWrite: boolean
  defaultStoreId: string
}

export function SerialsManager({ products, stores, canWrite, defaultStoreId }: Props) {
  const [serials, setSerials] = useState<Serial[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [storeFilter, setStoreFilter] = useState('')
  const [productFilter, setProductFilter] = useState('')
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = keyword ? `?keyword=${encodeURIComponent(keyword)}` : ''
      const res = await fetch(`/api/admin/serial-numbers${params}`)
      const data = await res.json()
      if (res.ok) setSerials(data.serialNumbers)
    } finally {
      setLoading(false)
    }
  }, [keyword])

  useEffect(() => {
    const timer = setTimeout(load, 300)
    return () => clearTimeout(timer)
  }, [load])

  // 状态/门店/商品在前端过滤：接口一次最多返回 300 条，够门店日常核对
  const filtered = useMemo(() => {
    return serials.filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false
      if (storeFilter && s.storeId !== storeFilter) return false
      if (productFilter && s.productId !== productFilter) return false
      return true
    })
  }, [serials, statusFilter, storeFilter, productFilter])

  const counts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const s of filtered) map[s.status] = (map[s.status] ?? 0) + 1
    return map
  }, [filtered])

  const hasFilter = Boolean(keyword || statusFilter || storeFilter || productFilter)

  function resetFilters() {
    setKeyword('')
    setStatusFilter('')
    setStoreFilter('')
    setProductFilter('')
  }

  function openCreate() {
    setError('')
    const storeId = defaultStoreId || stores[0]?.id || ''
    setForm({
      imei: '',
      imei2: '',
      productId: products.find((p) => p.storeId === storeId)?.id ?? products[0]?.id ?? '',
      storeId,
      grade: '',
      purchaseCost: '',
      notes: '',
      mode: 'create',
    })
  }

  function openEdit(s: Serial) {
    setError('')
    setForm({
      imei: s.imei,
      imei2: s.imei2 ?? '',
      productId: s.productId,
      storeId: s.storeId,
      grade: s.grade ?? '',
      purchaseCost: s.purchaseCost ?? '',
      notes: s.notes ?? '',
      mode: 'edit',
      id: s.id,
    })
  }

  async function save() {
    if (!form) return
    setError('')
    setSaving(true)
    try {
      // 新建走 POST，编辑走 PATCH（仅允许改 imei2/成色/成本/备注）
      const isCreate = form.mode === 'create'
      const payload = isCreate
        ? {
            imei: form.imei,
            ...(form.imei2 ? { imei2: form.imei2 } : {}),
            productId: form.productId,
            storeId: form.storeId,
            ...(form.grade ? { grade: form.grade } : {}),
            ...(form.purchaseCost ? { purchaseCost: form.purchaseCost } : {}),
            ...(form.notes ? { notes: form.notes } : {}),
          }
        : {
            imei2: form.imei2 || null,
            grade: form.grade || null,
            purchaseCost: form.purchaseCost || null,
            notes: form.notes || null,
          }
      const res = await fetch(
        isCreate ? '/api/admin/serial-numbers' : `/api/admin/serial-numbers/${form.id}`,
        {
          method: isCreate ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '保存失败')
      setForm(null)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const visibleProducts = form ? products.filter((p) => p.storeId === form.storeId) : []
  const filterProducts = storeFilter
    ? products.filter((p) => p.storeId === storeFilter)
    : products

  return (
    <div className="space-y-4">
      {/* 筛选栏：移动端两列，桌面端一行 */}
      <div className="grid gap-2 sm:grid-cols-2 lg:flex lg:items-center">
        <div className="relative sm:col-span-2 lg:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="搜索 IMEI 或 IMEI2"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="lg:w-32"
          aria-label="按状态筛选"
        >
          <option value="">全部状态</option>
          {STATUS_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          value={storeFilter}
          onChange={(e) => {
            setStoreFilter(e.target.value)
            setProductFilter('')
          }}
          className="lg:w-36"
          aria-label="按门店筛选"
        >
          <option value="">全部门店</option>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select
          value={productFilter}
          onChange={(e) => setProductFilter(e.target.value)}
          className="sm:col-span-2 lg:w-48"
          aria-label="按商品筛选"
        >
          <option value="">全部商品</option>
          {filterProducts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        {canWrite && (
          <Button onClick={openCreate} disabled={products.length === 0} className="sm:col-span-2 lg:w-auto">
            <Plus className="h-4 w-4" />
            新增设备
          </Button>
        )}
      </div>

      {products.length === 0 && (
        <Alert variant="warning">请先创建至少一个商品档案，才能为设备建档。</Alert>
      )}

      {/* 数量概览：筛选后还剩多少台，一眼可见 */}
      {!loading && filtered.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>共 {filtered.length} 台</span>
          {STATUS_OPTIONS.map(([value, label]) =>
            counts[value] ? (
              <span key={value} className="inline-flex items-center gap-1">
                <Badge variant={STATUS_VARIANT[value]}>
                  {label} {counts[value]}
                </Badge>
              </span>
            ) : null,
          )}
          {hasFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="underline underline-offset-2 hover:text-foreground"
            >
              清除筛选
            </button>
          )}
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Smartphone}
          title={hasFilter ? '没有符合条件的设备' : '暂无设备档案'}
          description={
            hasFilter
              ? '换个筛选条件或清除筛选再试。'
              : '每台二手机按 IMEI 独立建档，可扫码入库自动生成，也可手工新增。'
          }
          action={
            hasFilter ? (
              <Button variant="outline" onClick={resetFilters}>
                清除筛选
              </Button>
            ) : canWrite && products.length > 0 ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" />
                新增设备
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          {/* 桌面端：密集表格，便于比对与复制 */}
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>IMEI</TableHead>
                  <TableHead>IMEI2</TableHead>
                  <TableHead>商品</TableHead>
                  <TableHead>门店</TableHead>
                  <TableHead>成色</TableHead>
                  <TableHead className="text-right">单台成本</TableHead>
                  <TableHead>状态</TableHead>
                  {canWrite && <TableHead className="text-right">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                        {s.imei}
                        <CopyButton value={s.imei} title="复制 IMEI" />
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {s.imei2 ? (
                        <span className="inline-flex items-center gap-1">
                          {s.imei2}
                          <CopyButton value={s.imei2} title="复制 IMEI2" />
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="block max-w-[16rem] truncate" title={s.productName}>
                        {s.productName}
                      </span>
                      <span className="text-xs text-muted-foreground">{s.productSku}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{s.storeName}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {s.grade ?? '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {s.purchaseCost ? `¥${formatAmount(s.purchaseCost)}` : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[s.status] ?? 'secondary'}>
                        {STATUS_LABEL[s.status] ?? s.status}
                      </Badge>
                    </TableCell>
                    {canWrite && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(s)}>
                          <Pencil className="h-3.5 w-3.5" />
                          编辑
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* 移动端：卡片，避免表格横向滚动 */}
          <div className="grid gap-3 lg:hidden">
            {filtered.map((s) => (
              <Card key={s.id}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                      {s.imei}
                      <CopyButton value={s.imei} title="复制 IMEI" />
                    </span>
                    <Badge variant={STATUS_VARIANT[s.status] ?? 'secondary'}>
                      {STATUS_LABEL[s.status] ?? s.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {s.productName}（{s.productSku}）· {s.storeName}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    IMEI2 {s.imei2 ?? '—'} · 成色 {s.grade ?? '—'} · 成本{' '}
                    {s.purchaseCost ? `¥${formatAmount(s.purchaseCost)}` : '—'}
                  </p>
                  {s.notes && <p className="text-xs text-muted-foreground">备注：{s.notes}</p>}
                  {canWrite && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => openEdit(s)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      编辑
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>

          {serials.length >= 300 && (
            <p className="text-xs text-muted-foreground">
              最多显示最近 300 条，请用搜索或筛选缩小范围。
            </p>
          )}
        </>
      )}

      <Sheet
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={form?.mode === 'create' ? '新增设备档案' : `编辑 IMEI ${form?.imei ?? ''}`}
        description={
          form?.mode === 'edit'
            ? 'IMEI、门店与商品建档后不可修改；如需更换请停用后重新建档。'
            : undefined
        }
        footer={
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-11 flex-1"
              onClick={() => setForm(null)}
              disabled={saving}
            >
              取消
            </Button>
            <Button className="h-11 flex-1" onClick={save} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </div>
        }
      >
        {form && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="s-imei">IMEI *</Label>
              <Input
                id="s-imei"
                value={form.imei}
                onChange={(e) => setForm({ ...form, imei: e.target.value })}
                disabled={form.mode === 'edit'}
                inputMode="numeric"
                placeholder="15 位纯数字，全局唯一"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="s-imei2">IMEI2（双卡机）</Label>
              <Input
                id="s-imei2"
                value={form.imei2}
                onChange={(e) => setForm({ ...form, imei2: e.target.value })}
                inputMode="numeric"
                placeholder="15 位纯数字，可留空"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="s-store">门店 *</Label>
                <Select
                  id="s-store"
                  value={form.storeId}
                  onChange={(e) => {
                    const storeId = e.target.value
                    setForm({
                      ...form,
                      storeId,
                      productId: products.find((p) => p.storeId === storeId)?.id ?? '',
                    })
                  }}
                  disabled={form.mode === 'edit'}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-product">关联商品 *</Label>
                <Select
                  id="s-product"
                  value={form.productId}
                  onChange={(e) => setForm({ ...form, productId: e.target.value })}
                  disabled={form.mode === 'edit'}
                >
                  {visibleProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="s-grade">成色（二手机）</Label>
                <Input
                  id="s-grade"
                  value={form.grade}
                  onChange={(e) => setForm({ ...form, grade: e.target.value })}
                  placeholder="如 95新"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-cost">单台成本</Label>
                <Input
                  id="s-cost"
                  inputMode="decimal"
                  value={form.purchaseCost}
                  onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })}
                  placeholder="0.00"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="s-notes">备注</Label>
              <Input
                id="s-notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </div>
            {error && <Alert variant="danger">{error}</Alert>}
          </div>
        )}
      </Sheet>
    </div>
  )
}
