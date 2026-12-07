'use client'

import { EmptyState } from '@/components/ui/empty-state'
import { Alert } from '@/components/ui/alert'
import { Pencil, Plus, UserRoundX } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Option = { id: string; name: string }
type UserOption = { id: string; username: string; displayName: string }
type Employee = {
  id: string
  employeeNo: string | null
  name: string
  storeId: string
  storeName: string
  userId: string | null
  username: string | null
  accountStatus: string | null
  position: string | null
  phone: string | null
  email: string | null
  hireDate: string | null
  status: string
  notes: string | null
}

type FormState = {
  id?: string
  employeeNo: string
  name: string
  storeId: string
  userId: string
  position: string
  phone: string
  email: string
  hireDate: string
  notes: string
  mode: 'create' | 'edit'
}

type Props = {
  stores: Option[]
  users: UserOption[]
  initialEmployees: Employee[]
  canWrite: boolean
  defaultStoreId: string
}

export function EmployeesManager({ stores, users, initialEmployees, canWrite, defaultStoreId }: Props) {
  const router = useRouter()
  const [employees, setEmployees] = useState(initialEmployees)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function openCreate() {
    setError('')
    setForm({
      employeeNo: '',
      name: '',
      storeId: defaultStoreId,
      userId: '',
      position: '',
      phone: '',
      email: '',
      hireDate: '',
      notes: '',
      mode: 'create',
    })
  }

  function openEdit(e: Employee) {
    setError('')
    setForm({
      id: e.id,
      employeeNo: e.employeeNo ?? '',
      name: e.name,
      storeId: e.storeId,
      userId: e.userId ?? '',
      position: e.position ?? '',
      phone: e.phone ?? '',
      email: e.email ?? '',
      hireDate: e.hireDate ?? '',
      notes: e.notes ?? '',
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
              ...(form.employeeNo ? { employeeNo: form.employeeNo } : {}),
              name: form.name,
              storeId: form.storeId,
              ...(form.userId ? { userId: form.userId } : {}),
              ...(form.position ? { position: form.position } : {}),
              ...(form.phone ? { phone: form.phone } : {}),
              ...(form.email ? { email: form.email } : {}),
              ...(form.hireDate ? { hireDate: form.hireDate } : {}),
              ...(form.notes ? { notes: form.notes } : {}),
            }
          : {
              employeeNo: form.employeeNo || null,
              name: form.name,
              position: form.position || null,
              phone: form.phone || null,
              email: form.email || null,
              hireDate: form.hireDate || null,
              notes: form.notes || null,
            }
      const res = await fetch(
        form.mode === 'create' ? '/api/admin/employees' : `/api/admin/employees/${form.id}`,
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

  async function setStatus(e: Employee, status: 'ACTIVE' | 'LEFT') {
    if (status === 'LEFT' && !confirm(`确认将 ${e.name} 标记为离职？其关联登录账号将被停用。`)) return
    setError('')
    try {
      const res = await fetch(`/api/admin/employees/${e.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? '操作失败')
      }
      setEmployees((prev) => prev.map((x) => (x.id === e.id ? { ...x, status } : x)))
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {canWrite && (
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            新增员工
          </Button>
        )}
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      {employees.length === 0 ? (
        <EmptyState
          title="暂无员工档案"
          description={canWrite ? '点击「新增员工」开始建档。' : undefined}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {employees.map((e) => (
            <Card key={e.id}>
              <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{e.name}</span>
                    {e.employeeNo && <span className="text-xs text-muted-foreground">{e.employeeNo}</span>}
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs ${
                        e.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {e.status === 'ACTIVE' ? '在职' : '离职'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {e.storeName} · 岗位 {e.position ?? '—'} · 入职 {e.hireDate ?? '—'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    联系电话 {e.phone ?? '—'} · 登录账号{' '}
                    {e.username ? `${e.username}（${e.accountStatus === 'ACTIVE' ? '启用' : '停用'}）` : '未关联'}
                  </p>
                </div>
                {canWrite && (
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => openEdit(e)}>
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      编辑
                    </Button>
                    {e.status === 'ACTIVE' ? (
                      <Button variant="outline" size="sm" onClick={() => setStatus(e, 'LEFT')}>
                        <UserRoundX className="mr-1 h-3.5 w-3.5" />
                        离职
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => setStatus(e, 'ACTIVE')}>
                        复职
                      </Button>
                    )}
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
                {form.mode === 'create' ? '新增员工' : `编辑 ${form.name}`}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="e-name">姓名 *</Label>
                  <Input id="e-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="e-no">工号</Label>
                  <Input
                    id="e-no"
                    value={form.employeeNo}
                    onChange={(e) => setForm({ ...form, employeeNo: e.target.value })}
                    disabled={form.mode === 'edit'}
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="e-store">所属门店 *</Label>
                  <select
                    id="e-store"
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
                  <Label htmlFor="e-position">岗位</Label>
                  <Input
                    id="e-position"
                    value={form.position}
                    onChange={(e) => setForm({ ...form, position: e.target.value })}
                    placeholder="如 销售 / 店长 / 财务"
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="e-phone">联系电话</Label>
                  <Input id="e-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="e-email">邮箱</Label>
                  <Input id="e-email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="e-hire">入职日期</Label>
                  <Input
                    id="e-hire"
                    type="date"
                    value={form.hireDate}
                    onChange={(e) => setForm({ ...form, hireDate: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="e-user">关联登录账号</Label>
                  <select
                    id="e-user"
                    value={form.userId}
                    onChange={(e) => setForm({ ...form, userId: e.target.value })}
                    disabled={form.mode === 'edit'}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">不关联</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>{u.displayName}（{u.username}）</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="e-notes">备注</Label>
                <Input id="e-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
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
