'use client'

import { Pencil, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type StoreRow = {
  id: string
  code: string
  name: string
  shortName: string | null
  type: string
  status: string
  phone: string | null
  address: string | null
  managerId: string | null
  managerName: string | null
}

type Props = {
  stores: StoreRow[]
  users: { id: string; displayName: string; username: string }[]
  canEdit: boolean
}

export function StoresManager({ stores, users, canEdit }: Props) {
  const router = useRouter()
  const [mode, setMode] = useState<'edit' | 'create' | null>(null)
  const [editing, setEditing] = useState<StoreRow | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [shortName, setShortName] = useState('')
  const [type, setType] = useState<'HEADQUARTERS' | 'BRANCH'>('BRANCH')
  const [managerId, setManagerId] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [createDefaultAccounts, setCreateDefaultAccounts] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function openCreate() {
    setEditing(null)
    setCode('')
    setName('')
    setShortName('')
    setType('BRANCH')
    setManagerId('')
    setPhone('')
    setAddress('')
    setCreateDefaultAccounts(true)
    setError('')
    setMode('create')
  }

  function openEdit(s: StoreRow) {
    setEditing(s)
    setName(s.name)
    setShortName(s.shortName ?? '')
    setManagerId(s.managerId ?? '')
    setPhone(s.phone ?? '')
    setAddress(s.address ?? '')
    setError('')
    setMode('edit')
  }

  function close() {
    setMode(null)
    setEditing(null)
    setError('')
  }

  async function save() {
    if (!mode) return
    setSaving(true)
    setError('')
    try {
      const res =
        mode === 'create'
          ? await fetch('/api/admin/stores', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                code: code.trim().toUpperCase(),
                name,
                shortName: shortName || null,
                type,
                managerId: managerId || null,
                phone: phone || null,
                address: address || null,
                createDefaultAccounts,
              }),
            })
          : await fetch(`/api/admin/stores?id=${editing?.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name,
                shortName: shortName || null,
                managerId: managerId || null,
                phone: phone || null,
                address: address || null,
              }),
            })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '保存失败')
      close()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={openCreate}>
            <Plus className="mr-1 h-3.5 w-3.5" />
            新增门店
          </Button>
        </div>
      )}

      {stores.map((s) => (
        <Card key={s.id}>
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{s.name}</span>
                <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                  {s.type === 'HEADQUARTERS' ? '总店' : '分店'}
                </span>
                <span className="text-xs text-muted-foreground">{s.code}</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-xs ${
                    s.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {s.status === 'ACTIVE' ? '营业中' : '停用'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                负责人：{s.managerName ?? '未指定'}
                {s.phone ? ` · ${s.phone}` : ''}
              </p>
              {s.address && <p className="text-xs text-muted-foreground">地址：{s.address}</p>}
            </div>
            {canEdit && (
              <Button variant="outline" size="sm" onClick={() => openEdit(s)}>
                <Pencil className="mr-1 h-3.5 w-3.5" />
                编辑
              </Button>
            )}
          </CardContent>
        </Card>
      ))}

      {mode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4">
          <Card className="ios-shadow-pop ios-animate-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:ios-animate-scale sm:rounded-2xl">
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />
            <CardContent className="space-y-4 p-5 sm:p-6">
              <h2 className="text-lg font-semibold">
                {mode === 'create' ? '新增门店' : `编辑 ${editing?.name ?? ''}`}
              </h2>

              {mode === 'create' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="s-code">门店编码</Label>
                    <Input
                      id="s-code"
                      value={code}
                      maxLength={10}
                      placeholder="如 CZ、LC"
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                    />
                    <p className="text-xs text-muted-foreground">
                      2–10 位字母或数字，创建后不可修改。
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="s-type">门店类型</Label>
                    <select
                      id="s-type"
                      value={type}
                      onChange={(e) => setType(e.target.value as 'HEADQUARTERS' | 'BRANCH')}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      <option value="BRANCH">分店</option>
                      <option value="HEADQUARTERS">总店</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="s-name">门店名称</Label>
                  <Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="s-short">简称</Label>
                  <Input id="s-short" value={shortName} onChange={(e) => setShortName(e.target.value)} />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="s-manager">负责人</Label>
                <select
                  id="s-manager"
                  value={managerId}
                  onChange={(e) => setManagerId(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">未指定</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}（{u.username}）
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  无店长时负责人留空，审批由老板处理。
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="s-phone">联系电话</Label>
                  <Input id="s-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="s-address">地址</Label>
                  <Input id="s-address" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
              </div>

              {mode === 'create' && (
                <div className="space-y-2 rounded-md border border-input p-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-primary"
                      checked={createDefaultAccounts}
                      onChange={(e) => setCreateDefaultAccounts(e.target.checked)}
                    />
                    <span>
                      同时创建默认收款账户
                      <span className="block text-xs text-muted-foreground">
                        现金、微信收款、支付宝收款、银行卡，初始余额均为 0。不勾选则新门店开单时没有收款账户可选，需先到「资金账户」手动添加。
                      </span>
                    </span>
                  </label>
                  <p className="text-xs text-muted-foreground">
                    新门店创建后仅老板与系统管理员可见；其他员工需在「用户管理」新建账号时授权该门店。
                  </p>
                </div>
              )}

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={close} disabled={saving}>
                  取消
                </Button>
                <Button onClick={save} disabled={saving}>
                  {saving ? '保存中…' : mode === 'create' ? '创建' : '保存'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
