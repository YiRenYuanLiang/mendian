'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type StoreOption = { id: string; name: string }

type LogRow = {
  id: string
  storeId: string
  storeName: string
  authorId: string
  authorName: string
  logDate: string
  status: string
  submittedAt: string | null
  commentCount: number
  attachmentCount: number
  content: string | null
  salesSummary: string | null
  recycleSummary: string | null
  repairSummary: string | null
  doneItems: string | null
  issues: string | null
  causes: string | null
  solutions: string | null
  pendingItems: string | null
  tomorrowPlan: string | null
  needBossHelp: string | null
}

type Comment = { id: string; username: string; content: string; createdAt: string }
type Attachment = { id: string; fileName: string; sizeBytes: number; createdAt: string }

const FIELDS: { key: keyof LogRow; label: string }[] = [
  { key: 'content', label: '今日工作内容' },
  { key: 'salesSummary', label: '今日销售情况' },
  { key: 'recycleSummary', label: '今日回收情况' },
  { key: 'repairSummary', label: '今日维修情况' },
  { key: 'doneItems', label: '今日完成事项' },
  { key: 'issues', label: '今日遇到的问题' },
  { key: 'causes', label: '问题产生原因' },
  { key: 'solutions', label: '解决方案' },
  { key: 'pendingItems', label: '未完成事项' },
  { key: 'tomorrowPlan', label: '明日工作计划' },
  { key: 'needBossHelp', label: '需要老板协助的事项' },
]

function today(): string {
  return localDateStr()
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function WorkLogsManager({
  stores,
  canReadOthers,
  canReview,
  currentUserId,
}: {
  stores: StoreOption[]
  canReadOthers: boolean
  canReview: boolean
  currentUserId: string
}) {
  const [logs, setLogs] = useState<LogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [statusFilter, setStatusFilter] = useState('')
  const [storeFilter, setStoreFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  // 编辑区
  const [editing, setEditing] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [formStoreId, setFormStoreId] = useState(stores[0]?.id ?? '')
  const [formDate, setFormDate] = useState(today())
  const [form, setForm] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  // 详情区
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<{
    log: LogRow
    attachments: Attachment[]
    comments: Comment[]
    canEdit: boolean
    canComment: boolean
  } | null>(null)
  const [commentText, setCommentText] = useState('')
  const [uploading, setUploading] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (scope === 'mine' || !canReadOthers) qs.set('mine', '1')
      if (statusFilter) qs.set('status', statusFilter)
      if (storeFilter) qs.set('storeId', storeFilter)
      if (from) qs.set('from', from)
      if (to) qs.set('to', to)
      const res = await fetch(`/api/admin/work-logs?${qs.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        setLogs([])
      } else {
        setError(null)
        setLogs(data.logs ?? [])
      }
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [scope, canReadOthers, statusFilter, storeFilter, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const openNew = () => {
    setEditId(null)
    setFormStoreId(stores[0]?.id ?? '')
    setFormDate(today())
    setForm({})
    setEditing(true)
  }

  const openEdit = async (row: LogRow) => {
    setEditId(row.id)
    setFormStoreId(row.storeId)
    setFormDate(row.logDate)
    const next: Record<string, string> = {}
    for (const f of FIELDS) next[f.key] = (row[f.key] as string | null) ?? ''
    setForm(next)
    setEditing(true)
  }

  const save = async (submit: boolean) => {
    setError(null)
    setSubmitting(true)
    try {
      const body: Record<string, unknown> = {
        storeId: formStoreId,
        logDate: formDate,
        submit,
      }
      for (const f of FIELDS) body[f.key] = form[f.key] ?? ''

      const res = await fetch(editId ? `/api/admin/work-logs/${editId}` : '/api/admin/work-logs', {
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
    try {
      const res = await fetch(`/api/admin/work-logs/${id}`)
      const data = await res.json()
      if (res.ok) setDetail(data)
      else setError(data.error ?? '加载详情失败')
    } catch {
      setError('加载详情失败')
    }
  }

  const addComment = async () => {
    if (!detailId || !commentText.trim()) return
    const res = await fetch(`/api/admin/work-logs/${detailId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: commentText.trim() }),
    })
    const data = await res.json()
    if (!res.ok) {
      setError(data.error ?? '点评失败')
      return
    }
    setCommentText('')
    await openDetail(detailId)
    await load(true)
  }

  const uploadFile = async (file: File) => {
    if (!editId) {
      setError('请先保存草稿，再上传附件')
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('ownerType', 'WORK_LOG')
      fd.append('ownerId', editId)
      fd.append('file', file)
      const res = await fetch('/api/admin/attachments', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '上传失败')
        return
      }
      setError(null)
      await openDetail(editId)
      await load(true)
    } finally {
      setUploading(false)
    }
  }

  const removeAttachment = async (id: string) => {
    const res = await fetch(`/api/admin/attachments/${id}`, { method: 'DELETE' })
    if (res.ok && detailId) {
      await openDetail(detailId)
      await load(true)
    }
  }

  const removeDraft = async (id: string) => {
    const res = await fetch(`/api/admin/work-logs/${id}`, { method: 'DELETE' })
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
          <CardTitle>查询</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-6">
          {canReadOthers && (
            <div>
              <Label>范围</Label>
              <select
                className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                value={scope}
                onChange={(e) => setScope(e.target.value as 'mine' | 'all')}
              >
                <option value="mine">我的日志</option>
                <option value="all">全部（授权门店）</option>
              </select>
            </div>
          )}
          <div>
            <Label>状态</Label>
            <select
              className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">全部</option>
              <option value="DRAFT">草稿</option>
              <option value="SUBMITTED">已提交</option>
            </select>
          </div>
          {canReadOthers && (
            <div>
              <Label>门店</Label>
              <select
                className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
              >
                <option value="">全部门店</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <Label>起始日期</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label>结束日期</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" onClick={() => void load()}>
              查询
            </Button>
            <Button type="button" variant="outline" onClick={openNew}>
              写日志
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {editing && (
        <Card>
          <CardHeader>
            <CardTitle>{editId ? '编辑日志草稿' : '新建日志'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label>门店</Label>
                <select
                  className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                  value={formStoreId}
                  onChange={(e) => setFormStoreId(e.target.value)}
                  disabled={Boolean(editId)}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>日期</Label>
                <Input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  disabled={Boolean(editId)}
                />
              </div>
            </div>

            {FIELDS.map((f) => (
              <div key={f.key}>
                <Label>{f.label}</Label>
                <textarea
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                  rows={2}
                  value={form[f.key] ?? ''}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                />
              </div>
            ))}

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
                提交（提交后不可修改）
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                取消
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              提示：先存草稿后可上传图片或附件；提交后内容锁定，仅可由店长或老板点评。
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>日志列表（{logs.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无日志</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="py-2">日期</th>
                    <th className="py-2">门店</th>
                    <th className="py-2">提交人</th>
                    <th className="py-2">状态</th>
                    <th className="py-2">工作内容</th>
                    <th className="py-2">附件</th>
                    <th className="py-2">点评</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-b">
                      <td className="py-2">{l.logDate}</td>
                      <td className="py-2">{l.storeName}</td>
                      <td className="py-2">{l.authorName}</td>
                      <td className="py-2">
                        <span
                          className={
                            l.status === 'SUBMITTED' ? 'text-green-700' : 'text-muted-foreground'
                          }
                        >
                          {l.status === 'SUBMITTED' ? '已提交' : '草稿'}
                        </span>
                      </td>
                      <td className="max-w-xs truncate py-2">{l.content ?? '—'}</td>
                      <td className="py-2">{l.attachmentCount}</td>
                      <td className="py-2">{l.commentCount}</td>
                      <td className="space-x-2 py-2">
                        <button
                          type="button"
                          className="text-primary underline"
                          onClick={() => void openDetail(l.id)}
                        >
                          详情
                        </button>
                        {l.status === 'DRAFT' && l.authorId === currentUserId && (
                          <>
                            <button
                              type="button"
                              className="text-primary underline"
                              onClick={() => void openEdit(l)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="text-red-600 underline"
                              onClick={() => void removeDraft(l.id)}
                            >
                              删除
                            </button>
                          </>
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
            <CardTitle>日志详情</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!detail ? (
              <LoadingState />
            ) : (
              <>
                <div className="text-sm text-muted-foreground">
                  {detail.log.logDate} · {detail.log.storeName} · {detail.log.authorName} ·{' '}
                  {detail.log.status === 'SUBMITTED' ? '已提交' : '草稿'}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {FIELDS.map((f) => {
                    const v = detail.log[f.key] as string | null
                    if (!v) return null
                    return (
                      <div key={f.key} className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">{f.label}</div>
                        <div className="mt-1 whitespace-pre-wrap text-sm">{v}</div>
                      </div>
                    )
                  })}
                </div>

                <div>
                  <div className="mb-2 text-sm font-medium">附件（{detail.attachments.length}）</div>
                  {detail.attachments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">无附件</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {detail.attachments.map((a) => (
                        <li key={a.id} className="flex items-center gap-3">
                          <a
                            className="text-primary underline"
                            href={`/api/admin/attachments/${a.id}`}
                          >
                            {a.fileName}
                          </a>
                          <span className="text-muted-foreground">{formatSize(a.sizeBytes)}</span>
                          {detail.canEdit && (
                            <button
                              type="button"
                              className="text-red-600 underline"
                              onClick={() => void removeAttachment(a.id)}
                            >
                              删除
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {detail.canEdit && (
                    <div className="mt-2">
                      <Label>上传附件（图片/PDF/Office/TXT/CSV/ZIP，≤10 MB）</Label>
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

                <div>
                  <div className="mb-2 text-sm font-medium">点评（{detail.comments.length}）</div>
                  {detail.comments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">暂无点评</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {detail.comments.map((c) => (
                        <li key={c.id} className="rounded-md border p-2">
                          <div className="text-xs text-muted-foreground">
                            {c.username} · {c.createdAt.slice(0, 16).replace('T', ' ')}
                          </div>
                          <div className="mt-1 whitespace-pre-wrap">{c.content}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {detail.canComment && canReview && (
                    <div className="mt-3 space-y-2">
                      <textarea
                        className="w-full rounded-md border px-3 py-2 text-sm"
                        rows={2}
                        placeholder="填写点评或指导意见"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                      />
                      <Button type="button" onClick={() => void addComment()}>
                        提交点评
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
