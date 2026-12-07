'use client'

import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet } from '@/components/ui/sheet'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

export type Category = {
  id: string
  code: string
  name: string
  description: string | null
  sortOrder: number
  isSystem: boolean
  productCount: number
}

type Props = {
  open: boolean
  onClose: () => void
  categories: Category[]
  canWrite: boolean
  /** 新增/改名/删除成功后由父组件重新拉取列表 */
  onChanged: () => Promise<void> | void
  /** 新增成功后回调，便于父组件把新品类选中 */
  onCreated?: (category: Category) => void
}

/**
 * 品类管理面板：新增自建品类，改名、删除自建品类。
 * 系统内置品类只读——它们的编码驱动收银台 IMEI 校验、提成业务类型与 SKU 前缀。
 */
export function CategoryManagerSheet({
  open,
  onClose,
  categories,
  canWrite,
  onChanged,
  onCreated,
}: Props) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  async function create() {
    if (!name.trim()) {
      setError('请输入品类名称')
      return
    }
    setError('')
    setSaving(true)
    try {
      const res = await fetch('/api/admin/product-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim() || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '新增失败')
      setName('')
      setDescription('')
      await onChanged()
      onCreated?.(data.category as Category)
    } catch (e) {
      setError(e instanceof Error ? e.message : '新增失败')
    } finally {
      setSaving(false)
    }
  }

  async function rename(id: string) {
    if (!editingName.trim()) {
      setError('请输入品类名称')
      return
    }
    setError('')
    setBusyId(id)
    try {
      const res = await fetch(`/api/admin/product-categories/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editingName.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '修改失败')
      setEditingId(null)
      await onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : '修改失败')
    } finally {
      setBusyId(null)
    }
  }

  async function remove(c: Category) {
    setError('')
    setBusyId(c.id)
    try {
      const res = await fetch(`/api/admin/product-categories/${c.id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '删除失败')
      await onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="品类管理"
      description="品类全门店共享。新增的品类可立即用于商品建档。"
      maxWidthClassName="sm:max-w-xl"
    >
      <div className="space-y-4">
        {error && <Alert variant="danger">{error}</Alert>}

        {canWrite && (
          <div className="space-y-3 rounded-2xl bg-secondary/50 p-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="cat-name">新增品类</Label>
              <Input
                id="cat-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：智能穿戴、运营商终端"
                maxLength={40}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-desc">说明（选填）</Label>
              <Input
                id="cat-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="用于区分统计口径"
                maxLength={200}
              />
            </div>
            <Button onClick={create} disabled={saving} size="sm">
              <Plus className="h-3.5 w-3.5" />
              {saving ? '添加中…' : '添加品类'}
            </Button>
          </div>
        )}

        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3.5 py-3">
              <div className="min-w-0 flex-1">
                {editingId === c.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      maxLength={40}
                      autoFocus
                    />
                    <Button size="sm" onClick={() => rename(c.id)} disabled={busyId === c.id}>
                      保存
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                      disabled={busyId === c.id}
                    >
                      取消
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{c.name}</span>
                      {c.isSystem && (
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                          内置
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">{c.productCount} 个商品</span>
                    </div>
                    {c.description && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {c.description}
                      </p>
                    )}
                  </>
                )}
              </div>

              {canWrite && !c.isSystem && editingId !== c.id && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`改名 ${c.name}`}
                    onClick={() => {
                      setError('')
                      setEditingId(c.id)
                      setEditingName(c.name)
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`删除 ${c.name}`}
                    onClick={() => remove(c)}
                    disabled={busyId === c.id}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-danger" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>

        <p className="text-xs text-muted-foreground">
          内置品类不可修改或删除：它们的编码决定收银台是否强制选择设备档案、提成业务类型与商品编码前缀。
          自建品类下有商品时也不可删除。
        </p>
      </div>
    </Sheet>
  )
}
