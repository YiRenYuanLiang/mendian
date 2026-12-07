'use client'

import { Alert } from '@/components/ui/alert'
import { KeyRound, Pencil, Plus, UserX } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type RoleOption = { id: string; name: string; code: string }
type StoreOption = { id: string; name: string }
type UserRow = {
  id: string
  username: string
  displayName: string
  phone: string | null
  status: string
  mustChangePassword: boolean
  lastLoginAt: string | null
  roles: RoleOption[]
  stores: StoreOption[]
}

type FormState = {
  id?: string
  username: string
  displayName: string
  phone: string
  password: string
  roleIds: string[]
  storeIds: string[]
  mode: 'create' | 'edit'
}

const emptyForm: FormState = {
  username: '',
  displayName: '',
  phone: '',
  password: '',
  roleIds: [],
  storeIds: [],
  mode: 'create',
}

type Props = {
  initialUsers: UserRow[]
  roles: RoleOption[]
  stores: StoreOption[]
  currentUserId: string
}

export function UsersManager({ initialUsers, roles, stores, currentUserId }: Props) {
  const router = useRouter()
  const [users, setUsers] = useState(initialUsers)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [resetFor, setResetFor] = useState<UserRow | null>(null)
  const [resetPw, setResetPw] = useState('')
  const [busyId, setBusyId] = useState('')

  function refresh() {
    router.refresh()
  }

  function openCreate() {
    setError('')
    setForm({ ...emptyForm, roleIds: [], storeIds: [] })
  }

  function openEdit(u: UserRow) {
    setError('')
    setForm({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      phone: u.phone ?? '',
      password: '',
      roleIds: u.roles.map((r) => r.id),
      storeIds: u.stores.map((s) => s.id),
      mode: 'edit',
    })
  }

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
  }

  async function saveForm() {
    if (!form) return
    setError('')
    setSaving(true)
    try {
      if (form.mode === 'create') {
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: form.username,
            displayName: form.displayName,
            phone: form.phone || undefined,
            password: form.password,
            roleIds: form.roleIds,
            storeIds: form.storeIds,
          }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error ?? '创建失败')
      } else {
        const res = await fetch(`/api/admin/users/${form.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            displayName: form.displayName,
            phone: form.phone || null,
            roleIds: form.roleIds,
            storeIds: form.storeIds,
            ...(form.password ? { resetPassword: form.password } : {}),
          }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error ?? '保存失败')
      }
      setForm(null)
      refresh()
      setTimeout(refresh, 300)
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setSaving(false)
    }
  }

  async function toggleStatus(u: UserRow) {
    if (u.id === currentUserId) return
    setBusyId(u.id)
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? '操作失败')
      }
      setUsers((prev) =>
        prev.map((x) =>
          x.id === u.id ? { ...x, status: x.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } : x,
        ),
      )
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusyId('')
    }
  }

  async function submitReset() {
    if (!resetFor) return
    setBusyId(resetFor.id)
    setError('')
    try {
      const res = await fetch(`/api/admin/users/${resetFor.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetPassword: resetPw }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '重置失败')
      setResetFor(null)
      setResetPw('')
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          新建账号
        </Button>
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      <div className="space-y-3">
        {users.map((u) => (
          <Card key={u.id}>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{u.displayName}</span>
                  <span className="text-sm text-muted-foreground">@{u.username}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${
                      u.status === 'ACTIVE'
                        ? 'bg-green-100 text-green-700'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {u.status === 'ACTIVE' ? '启用' : '停用'}
                  </span>
                  {u.mustChangePassword && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700">
                      待改密
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  角色：{u.roles.map((r) => r.name).join('、') || '未分配'} · 门店：
                  {u.stores.map((s) => s.name).join('、') || '未分配'}
                </p>
                <p className="text-xs text-muted-foreground">
                  最后登录：{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('zh-CN') : '从未登录'}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={() => openEdit(u)}>
                  <Pencil className="mr-1 h-3.5 w-3.5" />
                  编辑
                </Button>
                <Button variant="outline" size="sm" onClick={() => { setResetFor(u); setResetPw(''); setError('') }}>
                  <KeyRound className="mr-1 h-3.5 w-3.5" />
                  重置密码
                </Button>
                {u.id !== currentUserId && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => toggleStatus(u)}
                    disabled={busyId === u.id}
                  >
                    <UserX className="mr-1 h-3.5 w-3.5" />
                    {u.status === 'ACTIVE' ? '停用' : '启用'}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 新建/编辑弹窗 */}
      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4">
          <Card className="ios-shadow-pop ios-animate-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:ios-animate-scale sm:rounded-2xl">
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />
            <CardContent className="space-y-4 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">
                {form.mode === 'create' ? '新建账号' : `编辑 ${form.username}`}
              </h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="f-username">账号</Label>
                  <Input
                    id="f-username"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    disabled={form.mode === 'edit'}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="f-displayName">姓名</Label>
                  <Input
                    id="f-displayName"
                    value={form.displayName}
                    onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="f-phone">手机号（可选）</Label>
                <Input
                  id="f-phone"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="f-password">
                  {form.mode === 'create' ? '初始密码' : '重置密码（不填则不修改）'}
                </Label>
                <Input
                  id="f-password"
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="至少 8 位，含字母和数字"
                />
              </div>

              <div className="space-y-2">
                <Label>角色</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {roles.map((r) => (
                    <label
                      key={r.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                        form.roleIds.includes(r.id) ? 'border-primary bg-primary/5' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={form.roleIds.includes(r.id)}
                        onChange={() => setForm({ ...form, roleIds: toggle(form.roleIds, r.id) })}
                      />
                      {r.name}
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>可访问门店</Label>
                <div className="flex flex-wrap gap-2">
                  {stores.map((s) => (
                    <label
                      key={s.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                        form.storeIds.includes(s.id) ? 'border-primary bg-primary/5' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={form.storeIds.includes(s.id)}
                        onChange={() => setForm({ ...form, storeIds: toggle(form.storeIds, s.id) })}
                      />
                      {s.name}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  老板与系统管理员角色自动拥有全部门店权限，无需勾选。
                </p>
              </div>

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>
                  取消
                </Button>
                <Button onClick={saveForm} disabled={saving}>
                  {saving ? '保存中…' : '保存'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 重置密码弹窗 */}
      {resetFor && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4">
          <Card className="ios-shadow-pop ios-animate-sheet w-full max-w-md overflow-y-auto rounded-t-3xl sm:ios-animate-scale sm:rounded-2xl">
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />
            <CardContent className="space-y-4 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">重置 {resetFor.username} 的密码</h2>
              <p className="text-sm text-muted-foreground">
                重置后该账号所有会话立即失效，用户下次登录需修改密码。
              </p>
              <div className="space-y-2">
                <Label htmlFor="reset-pw">新密码</Label>
                <Input
                  id="reset-pw"
                  type="password"
                  value={resetPw}
                  onChange={(e) => setResetPw(e.target.value)}
                  placeholder="至少 8 位，含字母和数字"
                />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setResetFor(null)} disabled={busyId === resetFor.id}>
                  取消
                </Button>
                <Button onClick={submitReset} disabled={busyId === resetFor.id}>
                  {busyId === resetFor.id ? '处理中…' : '确认重置'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
