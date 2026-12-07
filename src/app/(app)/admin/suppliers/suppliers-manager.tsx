'use client'

import { EmptyState } from '@/components/ui/empty-state'
import { Alert } from '@/components/ui/alert'
import { Pencil, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Option = { id: string; name: string }
type Supplier = {
  id: string
  code: string
  name: string
  contactPerson: string | null
  phone: string | null
  address: string | null
  bankAccount: string | null
  status: string
  storeId: string
  storeName: string
  notes: string | null
}

type FormState = {
  id?: string
  code: string
  name: string
  contactPerson: string
  phone: string
  address: string
  bankAccount: string
  storeId: string
  notes: string
  mode: 'create' | 'edit'
}

type Props = {
  stores: Option[]
  initialSuppliers: Supplier[]
  canWrite: boolean
  defaultStoreId: string
}

export function SuppliersManager({ stores, initialSuppliers, canWrite, defaultStoreId }: Props) {
  const router = useRouter()
  const [suppliers, setSuppliers] = useState(initialSuppliers)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function openCreate() {
    setError('')
    setForm({
      code: '',
      name: '',
      contactPerson: '',
      phone: '',
      address: '',
      bankAccount: '',
      storeId: defaultStoreId,
      notes: '',
      mode: 'create',
    })
  }

  function openEdit(s: Supplier) {
    setError('')
    setForm({
      id: s.id,
      code: s.code,
      name: s.name,
      contactPerson: s.contactPerson ?? '',
      phone: s.phone ?? '',
      address: s.address ?? '',
      bankAccount: s.bankAccount ?? '',
      storeId: s.storeId,
      notes: s.notes ?? '',
      mode: 'edit',
    })
  }

  async function save() {
    if (!form) return
    setError('')
    setSaving(true)
    try {
      const payload =
        form.mode === 'create'
          ? {
              code: form.code,
              name: form.name,
              contactPerson: form.contactPerson || undefined,
              phone: form.phone || undefined,
              address: form.address || undefined,
              bankAccount: form.bankAccount || undefined,
              storeId: form.storeId,
              notes: form.notes || undefined,
            }
          : {
              name: form.name,
              contactPerson: form.contactPerson || null,
              phone: form.phone || null,
              address: form.address || null,
              bankAccount: form.bankAccount || null,
              notes: form.notes || null,
            }
      const res = await fetch(
        form.mode === 'create' ? '/api/admin/suppliers' : `/api/admin/suppliers/${form.id}`,
        {
          method: form.mode === 'create' ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '保存失败')
      setForm(null)
      router.refresh()
      setTimeout(() => router.refresh(), 300)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function toggleStatus(s: Supplier) {
    setError('')
    try {
      const res = await fetch(`/api/admin/suppliers/${s.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: s.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? '操作失败')
      }
      setSuppliers((prev) =>
        prev.map((x) => (x.id === s.id ? { ...x, status: x.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } : x)),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {canWrite && (
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            新增供应商
          </Button>
        )}
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      {suppliers.length === 0 ? (
        <EmptyState
          title="暂无供应商档案"
          description={canWrite ? '点击「新增供应商」开始建档。' : undefined}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {suppliers.map((s) => (
            <Card key={s.id}>
              <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{s.name}</span>
                    <span className="text-xs text-muted-foreground">{s.code}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs ${
                        s.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {s.status === 'ACTIVE' ? '合作中' : '停用'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {s.storeName} · 联系人 {s.contactPerson ?? '—'} · {s.phone ?? '—'}
                  </p>
                  {s.address && <p className="text-xs text-muted-foreground">地址：{s.address}</p>}
                  {s.bankAccount && <p className="text-xs text-muted-foreground">账号：{s.bankAccount}</p>}
                </div>
                {canWrite && (
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => openEdit(s)}>
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      编辑
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => toggleStatus(s)}>
                      {s.status === 'ACTIVE' ? '停用' : '启用'}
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
          <Card className="ios-shadow-pop ios-animate-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:ios-animate-scale sm:rounded-2xl">
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />
            <CardContent className="space-y-4 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">
                {form.mode === 'create' ? '新增供应商' : `编辑 ${form.name}`}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="v-code">供应商编码 *</Label>
                  <Input
                    id="v-code"
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    disabled={form.mode === 'edit'}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="v-name">供应商名称 *</Label>
                  <Input id="v-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="v-contact">联系人</Label>
                  <Input
                    id="v-contact"
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="v-phone">联系电话</Label>
                  <Input id="v-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="v-address">地址</Label>
                <Input id="v-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="v-store">所属门店 *</Label>
                  <select
                    id="v-store"
                    value={form.storeId}
                    onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                    disabled={form.mode === 'edit'}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="v-bank">银行账号</Label>
                  <Input
                    id="v-bank"
                    value={form.bankAccount}
                    onChange={(e) => setForm({ ...form, bankAccount: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="v-notes">备注</Label>
                <Input id="v-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>取消</Button>
                <Button onClick={save} disabled={saving}>{saving ? '保存中…' : '保存'}</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
