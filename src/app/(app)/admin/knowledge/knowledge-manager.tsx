'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type StoreOption = { id: string; name: string }

type ArticleRow = {
  id: string
  storeId: string | null
  storeName: string
  sourceProblemNo: string | null
  category: string
  categoryName: string
  title: string
  keywords: string | null
  content: string
  status: string
  statusName: string
  authorName: string
  reviewedByName: string | null
  reviewComment: string | null
  viewCount: number
  updatedAt: string
  attachmentCount: number
}

type Detail = {
  article: ArticleRow
  attachments: { id: string; fileName: string; sizeBytes: number }[]
  canEdit: boolean
  canReview: boolean
}

const CATEGORIES = [
  { code: 'SOP', name: '标准流程 SOP' },
  { code: 'SALES', name: '销售技巧' },
  { code: 'INVENTORY', name: '库存管理' },
  { code: 'FINANCE', name: '财务规范' },
  { code: 'SYSTEM', name: '系统操作' },
  { code: 'SERVICE', name: '客户服务' },
  { code: 'EXPERIENCE', name: '经验分享' },
  { code: 'OTHER', name: '其他' },
]

const STATUSES = [
  { code: 'DRAFT', name: '草稿' },
  { code: 'PENDING_REVIEW', name: '待审核' },
  { code: 'PUBLISHED', name: '已发布' },
  { code: 'ARCHIVED', name: '已归档' },
]

export function KnowledgeManager({
  stores,
  canWrite,
  canReview,
  currentUserId,
}: {
  stores: StoreOption[]
  canWrite: boolean
  canReview: boolean
  currentUserId: string
}) {
  const [articles, setArticles] = useState<ArticleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [keyword, setKeyword] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  // 新建/编辑
  const [editing, setEditing] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState({
    storeId: '',
    category: 'EXPERIENCE',
    title: '',
    keywords: '',
    content: '',
  })
  const [submitting, setSubmitting] = useState(false)

  // 详情
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [reviewComment, setReviewComment] = useState('')
  const [uploading, setUploading] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (keyword.trim()) qs.set('keyword', keyword.trim())
      if (categoryFilter) qs.set('category', categoryFilter)
      if (statusFilter) qs.set('status', statusFilter)
      const res = await fetch(`/api/admin/knowledge?${qs.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        setArticles([])
      } else {
        setError(null)
        setArticles(data.articles ?? [])
      }
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [keyword, categoryFilter, statusFilter])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const openNew = () => {
    setEditId(null)
    setForm({ storeId: '', category: 'EXPERIENCE', title: '', keywords: '', content: '' })
    setEditing(true)
  }

  const openEdit = (a: ArticleRow) => {
    setEditId(a.id)
    setForm({
      storeId: a.storeId ?? '',
      category: a.category,
      title: a.title,
      keywords: a.keywords ?? '',
      content: a.content,
    })
    setEditing(true)
  }

  const save = async (submit: boolean) => {
    setError(null)
    setSubmitting(true)
    try {
      const body = {
        storeId: form.storeId || null,
        category: form.category,
        title: form.title,
        keywords: form.keywords || null,
        content: form.content,
        submit,
      }
      const res = await fetch(editId ? `/api/admin/knowledge/${editId}` : '/api/admin/knowledge', {
        method: editId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '保存失败')
        return
      }
      setEditing(false)
      await load(true)
    } catch {
      setError('保存失败')
    } finally {
      setSubmitting(false)
    }
  }

  const openDetail = async (id: string) => {
    setDetailId(id)
    setDetail(null)
    setReviewComment('')
    try {
      const res = await fetch(`/api/admin/knowledge/${id}`)
      const data = await res.json()
      if (res.ok) setDetail(data)
      else setError(data.error ?? '加载详情失败')
    } catch {
      setError('加载详情失败')
    }
  }

  const review = async (decision: 'APPROVE' | 'REJECT' | 'ARCHIVE') => {
    if (!detailId) return
    setError(null)
    const res = await fetch(`/api/admin/knowledge/${detailId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ review: decision, reviewComment: reviewComment || null }),
    })
    const data = await res.json()
    if (!res.ok) {
      setError(data.error ?? '审核失败')
      return
    }
    await openDetail(detailId)
    await load(true)
  }

  const uploadFile = async (file: File) => {
    if (!detailId) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('ownerType', 'KNOWLEDGE')
      fd.append('ownerId', detailId)
      fd.append('file', file)
      const res = await fetch('/api/admin/attachments', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '上传失败')
        return
      }
      await openDetail(detailId)
    } finally {
      setUploading(false)
    }
  }

  const removeDraft = async (id: string) => {
    const res = await fetch(`/api/admin/knowledge/${id}`, { method: 'DELETE' })
    const data = await res.json()
    if (!res.ok) {
      setError(data.error ?? '删除失败')
      return
    }
    if (detailId === id) setDetailId(null)
    await load(true)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>搜索</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-5">
          <div className="md:col-span-2">
            <Label>关键词</Label>
            <Input
              value={keyword}
              placeholder="标题 / 正文 / 关键词"
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          <div>
            <Label>分类</Label>
            <select
              className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">全部</option>
              {CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>状态</Label>
            <select
              className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">全部</option>
              {STATUSES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" onClick={() => void load()}>
              搜索
            </Button>
            {canWrite && (
              <Button type="button" variant="outline" onClick={openNew}>
                写文章
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {editing && (
        <Card>
          <CardHeader>
            <CardTitle>{editId ? '编辑文章' : '新建文章'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <Label>分类</Label>
                <select
                  className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>归属</Label>
                <select
                  className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                  value={form.storeId}
                  onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                  disabled={!canReview}
                >
                  <option value="">全公司共享</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>关键词（逗号分隔）</Label>
                <Input
                  value={form.keywords}
                  onChange={(e) => setForm({ ...form, keywords: e.target.value })}
                />
              </div>
            </div>
            <div>
              <Label>标题</Label>
              <Input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div>
              <Label>正文</Label>
              <textarea
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                rows={10}
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={submitting} onClick={() => void save(false)}>
                存为草稿
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => void save(true)}
              >
                提交审核
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                取消
              </Button>
            </div>
            {!canReview && (
              <p className="text-xs text-muted-foreground">
                全公司共享文章仅管理者可创建；普通成员请选择具体门店。
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>文章列表（{articles.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : articles.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无文章</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="py-2">标题</th>
                    <th className="py-2">分类</th>
                    <th className="py-2">归属</th>
                    <th className="py-2">状态</th>
                    <th className="py-2">作者</th>
                    <th className="py-2">来源问题</th>
                    <th className="py-2">浏览</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {articles.map((a) => (
                    <tr key={a.id} className="border-b">
                      <td className="max-w-xs truncate py-2">{a.title}</td>
                      <td className="py-2">{a.categoryName}</td>
                      <td className="py-2">{a.storeName}</td>
                      <td className="py-2">{a.statusName}</td>
                      <td className="py-2">{a.authorName}</td>
                      <td className="py-2">{a.sourceProblemNo ?? '—'}</td>
                      <td className="py-2">{a.viewCount}</td>
                      <td className="space-x-2 py-2">
                        <button
                          type="button"
                          className="text-primary underline"
                          onClick={() => void openDetail(a.id)}
                        >
                          查看
                        </button>
                        {a.status === 'DRAFT' && canWrite && (
                          <button
                            type="button"
                            className="text-red-600 underline"
                            onClick={() => void removeDraft(a.id)}
                          >
                            删除
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {detailId && (
        <Card>
          <CardHeader>
            <CardTitle>文章详情</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!detail ? (
              <LoadingState />
            ) : (
              <>
                <div className="text-sm text-muted-foreground">
                  {detail.article.categoryName} · {detail.article.storeName} · 作者{' '}
                  {detail.article.authorName} · {detail.article.statusName} · 浏览{' '}
                  {detail.article.viewCount}
                  {detail.article.sourceProblemNo
                    ? ` · 来源问题 ${detail.article.sourceProblemNo}`
                    : ''}
                </div>
                <div className="text-lg font-medium">{detail.article.title}</div>
                {detail.article.keywords && (
                  <div className="text-sm text-muted-foreground">
                    关键词：{detail.article.keywords}
                  </div>
                )}
                <div className="whitespace-pre-wrap rounded-md border p-4 text-sm">
                  {detail.article.content}
                </div>

                {detail.article.reviewComment && (
                  <div className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">
                      审核意见（{detail.article.reviewedByName}）
                    </div>
                    <div className="mt-1 whitespace-pre-wrap text-sm">
                      {detail.article.reviewComment}
                    </div>
                  </div>
                )}

                <div>
                  <div className="mb-2 text-sm font-medium">
                    附件（{detail.attachments.length}）
                  </div>
                  {detail.attachments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">无附件</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {detail.attachments.map((a) => (
                        <li key={a.id}>
                          <a
                            className="text-primary underline"
                            href={`/api/admin/attachments/${a.id}`}
                          >
                            {a.fileName}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                  {detail.canEdit && (
                    <div className="mt-2">
                      <Label>上传附件（≤10 MB）</Label>
                      <Input
                        type="file"
                        disabled={uploading}
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void uploadFile(f)
                          e.target.value = ''
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {detail.canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        openEdit(detail.article)
                        setDetailId(null)
                      }}
                    >
                      编辑
                    </Button>
                  )}
                  {detail.canReview && detail.article.status === 'PENDING_REVIEW' && (
                    <>
                      <Button type="button" onClick={() => void review('APPROVE')}>
                        审核通过并发布
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void review('REJECT')}
                      >
                        退回修改
                      </Button>
                    </>
                  )}
                  {detail.canReview && detail.article.status === 'PUBLISHED' && (
                    <Button type="button" variant="outline" onClick={() => void review('ARCHIVE')}>
                      归档
                    </Button>
                  )}
                </div>

                {detail.canReview && detail.article.status === 'PENDING_REVIEW' && (
                  <div>
                    <Label>审核意见（退回时必填）</Label>
                    <textarea
                      className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                      rows={2}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                    />
                  </div>
                )}

                <p className="text-xs text-muted-foreground">
                  当前登录账号 ID：{currentUserId.slice(0, 8)}…（仅用于核对权限）
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
