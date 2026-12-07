'use client'

import { EmptyState } from '@/components/ui/empty-state'
import { Alert } from '@/components/ui/alert'
import { LoadingState } from '@/components/ui/skeleton'
import { Pencil, Plus, Search, Tags } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { CategoryManagerSheet, type Category } from './category-manager'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatAmount } from '@/lib/money'

type Option = { id: string; name: string }
type Supplier = Option & { storeId: string }
type Product = {
  id: string
  sku: string
  name: string
  brand: string | null
  model: string | null
  color: string | null
  capacity: string | null
  purchaseCost: string | null
  salePrice: string | null
  status: string
  storeId: string
  storeName: string
  categoryId: string
  categoryName: string
  categoryCode: string
  supplierId: string | null
  supplierName: string | null
  serialCount: number
  notes: string | null
}

type FormState = {
  id?: string
  sku: string
  name: string
  brand: string
  model: string
  color: string
  capacity: string
  categoryId: string
  storeId: string
  supplierId: string
  purchaseCost: string
  salePrice: string
  notes: string
  mode: 'create' | 'edit'
}

const emptyForm = (defaultStoreId: string, categoryId: string): FormState => ({
  sku: '',
  name: '',
  brand: '',
  model: '',
  color: '',
  capacity: '',
  categoryId,
  storeId: defaultStoreId,
  supplierId: '',
  purchaseCost: '',
  salePrice: '',
  notes: '',
  mode: 'create',
})

type Props = {
  categories: Category[]
  stores: Option[]
  suppliers: Supplier[]
  canWrite: boolean
  defaultStoreId: string
}

export function ProductsManager({
  categories: initialCategories,
  stores,
  suppliers,
  canWrite,
  defaultStoreId,
}: Props) {
  const [categories, setCategories] = useState<Category[]>(initialCategories)
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (keyword) params.set('keyword', keyword)
      if (categoryFilter) params.set('categoryId', categoryFilter)
      const res = await fetch(`/api/admin/products?${params.toString()}`)
      const data = await res.json()
      if (res.ok) setProducts(data.products)
    } finally {
      setLoading(false)
    }
  }, [keyword, categoryFilter])

  useEffect(() => {
    const timer = setTimeout(load, 300)
    return () => clearTimeout(timer)
  }, [load])

  const reloadCategories = useCallback(async () => {
    const res = await fetch('/api/admin/product-categories')
    if (!res.ok) return
    const data = await res.json()
    setCategories(data.categories)
  }, [])

  function openCreate() {
    setError('')
    setForm(emptyForm(defaultStoreId || stores[0]?.id || '', categories[0]?.id ?? ''))
  }

  function openEdit(p: Product) {
    setError('')
    setForm({
      id: p.id,
      sku: p.sku,
      name: p.name,
      brand: p.brand ?? '',
      model: p.model ?? '',
      color: p.color ?? '',
      capacity: p.capacity ?? '',
      categoryId: p.categoryId,
      storeId: p.storeId,
      supplierId: p.supplierId ?? '',
      purchaseCost: p.purchaseCost ?? '',
      salePrice: p.salePrice ?? '',
      notes: p.notes ?? '',
      mode: 'edit',
    })
  }

  async function save() {
    if (!form) return
    setError('')
    setSaving(true)
    try {
      const payload = {
        ...(form.mode === 'create'
          ? {
              ...(form.sku ? { sku: form.sku } : {}),
              categoryId: form.categoryId,
              storeId: form.storeId,
            }
          : {}),
        name: form.name,
        brand: form.brand || null,
        model: form.model || null,
        color: form.color || null,
        capacity: form.capacity || null,
        supplierId: form.supplierId || null,
        purchaseCost: form.purchaseCost || null,
        salePrice: form.salePrice || null,
        notes: form.notes || null,
      }
      const res = await fetch(
        form.mode === 'create' ? '/api/admin/products' : `/api/admin/products/${form.id}`,
        {
          method: form.mode === 'create' ? 'POST' : 'PATCH',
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

  async function toggleStatus(p: Product) {
    setError('')
    try {
      const res = await fetch(`/api/admin/products/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? '操作失败')
      }
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    }
  }

  const visibleSuppliers = form ? suppliers.filter((s) => s.storeId === form.storeId) : []

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="搜索名称 / 编码 / 品牌 / 型号"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-10 rounded-md border border-input bg-background px-3 text-sm sm:w-40"
        >
          <option value="">全部分类</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {canWrite && (
          <>
            <Button variant="outline" onClick={() => setCategorySheetOpen(true)}>
              <Tags className="mr-2 h-4 w-4" />
              品类管理
            </Button>
            <Button onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" />
              新增商品
            </Button>
          </>
        )}
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      {loading ? (
        <LoadingState />
      ) : products.length === 0 ? (
        <EmptyState
          title="暂无商品档案"
          description={canWrite ? '点击「新增商品」开始建档。' : undefined}
        />
      ) : (
        <div className="space-y-3">
          {products.map((p) => (
            <Card key={p.id}>
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                      {p.categoryName}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs ${
                        p.status === 'ACTIVE'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {p.status === 'ACTIVE' ? '启用' : '停用'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    编码 {p.sku} · {p.storeName}
                    {p.brand ? ` · ${p.brand}` : ''}
                    {p.model ? ` ${p.model}` : ''}
                    {p.color ? ` · ${p.color}` : ''}
                    {p.capacity ? ` · ${p.capacity}` : ''}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    采购价 {p.purchaseCost ? `¥${formatAmount(p.purchaseCost)}` : '—'} · 售价{' '}
                    {p.salePrice ? `¥${formatAmount(p.salePrice)}` : '—'} · 供应商{' '}
                    {p.supplierName ?? '—'} · 单台档案 {p.serialCount} 台
                  </p>
                </div>
                {canWrite && (
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => openEdit(p)}>
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      编辑
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => toggleStatus(p)}>
                      {p.status === 'ACTIVE' ? '停用' : '启用'}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4">
          <Card className="ios-shadow-pop ios-animate-sheet max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl sm:ios-animate-scale sm:rounded-2xl">
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />
            <CardContent className="space-y-4 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">
                {form.mode === 'create' ? '新增商品' : `编辑 ${form.sku}`}
              </h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="p-name">商品名称 *</Label>
                  <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-sku">商品编码（留空自动生成）</Label>
                  <Input
                    id="p-sku"
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    disabled={form.mode === 'edit'}
                    placeholder="如 NEW-IP15P-256-BLK-0001"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="p-category">商品分类 *</Label>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setCategorySheetOpen(true)}
                        className="text-xs text-primary hover:underline"
                      >
                        + 管理品类
                      </button>
                    )}
                  </div>
                  <select
                    id="p-category"
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                    disabled={form.mode === 'edit'}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-store">所属门店 *</Label>
                  <select
                    id="p-store"
                    value={form.storeId}
                    onChange={(e) => setForm({ ...form, storeId: e.target.value, supplierId: '' })}
                    disabled={form.mode === 'edit'}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="p-brand">品牌</Label>
                  <Input id="p-brand" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-model">型号</Label>
                  <Input id="p-model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-color">颜色</Label>
                  <Input id="p-color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-capacity">容量</Label>
                  <Input id="p-capacity" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="p-purchase">采购成本</Label>
                  <Input
                    id="p-purchase"
                    inputMode="decimal"
                    value={form.purchaseCost}
                    onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })}
                    placeholder="0.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-sale">销售价格</Label>
                  <Input
                    id="p-sale"
                    inputMode="decimal"
                    value={form.salePrice}
                    onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
                    placeholder="0.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-supplier">供应商</Label>
                  <select
                    id="p-supplier"
                    value={form.supplierId}
                    onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">未指定</option>
                    {visibleSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="p-notes">备注</Label>
                <Input id="p-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>取消</Button>
                <Button onClick={save} disabled={saving}>{saving ? '保存中…' : '保存'}</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <CategoryManagerSheet
        open={categorySheetOpen}
        onClose={() => setCategorySheetOpen(false)}
        categories={categories}
        canWrite={canWrite}
        onChanged={reloadCategories}
        onCreated={(c) => {
          // 新增商品时直接把刚建的品类选中，省一次下拉操作
          setForm((prev) => (prev && prev.mode === 'create' ? { ...prev, categoryId: c.id } : prev))
        }}
      />

      <p className="text-xs text-muted-foreground">
        共 {products.length} 条（最多显示 200 条）。所有金额以精确小数存储，不使用浮点运算。
      </p>
    </div>
  )
}
