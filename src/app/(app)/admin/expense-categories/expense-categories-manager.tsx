'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Category = {
  id: string
  code: string
  name: string
  direction: string
  sortOrder: number
  isSystem: boolean
  isActive: boolean
}

export function ExpenseCategoriesManager({ canWrite }: { canWrite: boolean }) {
  const [categories, setCategories] = useState<Category[]>([])
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [direction, setDirection] = useState<'IN' | 'OUT'>('OUT')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await fetch('/api/admin/expense-categories?all=1')
      const data = await res.json()
      setCategories(data.categories ?? [])
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const create = async () => {
    setError(null)
    if (!code.trim() || !name.trim()) {
      setError('请填写编码和名称')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/expense-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          name: name.trim(),
          direction,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '创建失败')
        return
      }
      setCode('')
      setName('')
      await load()
    } catch {
      setError('网络错误，分类未创建')
    } finally {
      setSubmitting(false)
    }
  }

  const toggle = async (c: Category) => {
    setError(null)
    const res = await fetch(`/api/admin/expense-categories/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !c.isActive }),
    })
    if (!res.ok) {
      const data = await res.json()
      setError(data.error ?? '操作失败')
      return
    }
    await load()
  }

  return (
    <div className="space-y-6">
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>新增分类</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">编码（大写字母/数字/下划线）</Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="如 OFFICE"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">名称</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 办公用品" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">方向</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'IN' | 'OUT')}
              >
                <option value="OUT">支出类</option>
                <option value="IN">收入类</option>
              </select>
            </div>
            <div className="flex items-end">
              <Button type="button" onClick={create} disabled={submitting}>
                {submitting ? '提交中…' : '保存'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>分类列表（{categories.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无分类。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">编码</th>
                    <th className="py-2 pr-3">名称</th>
                    <th className="py-2 pr-3">方向</th>
                    <th className="py-2 pr-3">来源</th>
                    <th className="py-2 pr-3">状态</th>
                    {canWrite && <th className="py-2">操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id} className="border-b">
                      <td className="py-2 pr-3 font-mono text-xs">{c.code}</td>
                      <td className="py-2 pr-3">{c.name}</td>
                      <td className="py-2 pr-3">{c.direction === 'IN' ? '收入' : '支出'}</td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {c.isSystem ? '系统内置' : '自定义'}
                      </td>
                      <td className="py-2 pr-3">{c.isActive ? '启用' : '停用'}</td>
                      {canWrite && (
                        <td className="py-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void toggle(c)}
                            disabled={c.isSystem}
                          >
                            {c.isActive ? '停用' : '启用'}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
