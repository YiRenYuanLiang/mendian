'use client'

import { Alert } from '@/components/ui/alert'
import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type StoreOption = { id: string; name: string }
type UserOption = { id: string; name: string }

type ProblemRow = {
  id: string
  problemNo: string
  storeId: string
  storeName: string
  reporterName: string
  category: string
  categoryName: string
  priority: string
  priorityName: string
  title: string
  description: string
  status: string
  statusName: string
  assigneeId: string | null
  assigneeName: string | null
  dueDate: string | null
  rootCause: string | null
  solution: string | null
  executionFeedback: string | null
  reviewedByName: string | null
  reviewComment: string | null
  closedAt: string | null
  isOverdue: boolean
  createdAt: string
  commentCount: number
  attachmentCount: number
}

type Detail = {
  problem: ProblemRow
  attachments: { id: string; fileName: string; sizeBytes: number }[]
  comments: { id: string; username: string; content: string; createdAt: string }[]
  assignments: {
    id: string
    assigneeName: string
    assignedByName: string
    deadline: string | null
    note: string | null
    createdAt: string
  }[]
  similar: { id: string; problemNo: string; title: string; status: string; score: number }[]
  availableActions: { action: string; name: string }[]
}

const CATEGORIES = [
  { code: 'SALES', name: '销售' },
  { code: 'INVENTORY', name: '库存' },
  { code: 'FINANCE', name: '财务' },
  { code: 'SYSTEM', name: '系统' },
  { code: 'SERVICE', name: '客户服务' },
  { code: 'OTHER', name: '其他' },
]

const PRIORITIES = [
  { code: 'LOW', name: '低' },
  { code: 'MEDIUM', name: '中' },
  { code: 'HIGH', name: '高' },
  { code: 'URGENT', name: '紧急' },
]

const STATUSES = [
  { code: 'SUBMITTED', name: '已提交' },
  { code: 'ANALYZING', name: '原因分析' },
  { code: 'ASSIGNED', name: '已指派' },
  { code: 'PROCESSING', name: '处理中' },
  { code: 'REVIEWING', name: '待审核' },
  { code: 'ARCHIVED', name: '已归档' },
  { code: 'CANCELLED', name: '已取消' },
]

/** 各动作需要的表单字段。 */
const ACTION_FIELDS: Record<string, { key: string; label: string; required: boolean }[]> = {
  ANALYZE: [{ key: 'rootCause', label: '原因分析', required: true }],
  ASSIGN: [
    { key: 'assigneeId', label: '负责人', required: true },
    { key: 'dueDate', label: '截止日期', required: false },
  ],
  START: [{ key: 'solution', label: '处理方案', required: true }],
  FEEDBACK: [{ key: 'executionFeedback', label: '执行反馈', required: true }],
  APPROVE: [{ key: 'reviewComment', label: '审核意见（选填）', required: false }],
  REJECT: [{ key: 'reviewComment', label: '退回原因', required: true }],
  CANCEL: [],
}

export function ProblemsManager({
  stores,
  users,
  canWrite,
  canManage,
  currentUserId,
}: {
  stores: StoreOption[]
  users: UserOption[]
  canWrite: boolean
  canManage: boolean
  currentUserId: string
}) {
  const [problems, setProblems] = useState<ProblemRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const [statusFilter, setStatusFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [storeFilter, setStoreFilter] = useState('')
  const [keyword, setKeyword] = useState('')
  const [overdueOnly, setOverdueOnly] = useState(false)

  // 新建
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    storeId: stores[0]?.id ?? '',
    category: 'OTHER',
    priority: 'MEDIUM',
    title: '',
    description: '',
    dueDate: '',
  })
  const [similarHint, setSimilarHint] = useState<Detail['similar']>([])
  const [submitting, setSubmitting] = useState(false)

  // 详情与流转
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [action, setAction] = useState<string>('')
  const [actionForm, setActionForm] = useState<Record<string, string>>({})
  const [noteText, setNoteText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [toKnowledgeMsg, setToKnowledgeMsg] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (scope === 'mine') qs.set('mine', '1')
      if (statusFilter) qs.set('status', statusFilter)
      if (categoryFilter) qs.set('category', categoryFilter)
      if (storeFilter) qs.set('storeId', storeFilter)
      if (keyword.trim()) qs.set('keyword', keyword.trim())
      if (overdueOnly) qs.set('overdue', '1')
      const res = await fetch(`/api/admin/problems?${qs.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        setProblems([])
      } else {
        setError(null)
        setProblems(data.problems ?? [])
      }
    } catch {
      setError('加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [scope, statusFilter, categoryFilter, storeFilter, keyword, overdueOnly])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const create = async (checkDuplicate: boolean) => {
    setError(null)
    setSimilarHint([])
    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/problems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          dueDate: form.dueDate || null,
          checkDuplicate,
        }),
      })
      const data = await res.json()
      if (res.status === 409 && data.similar) {
        setSimilarHint(data.similar)
        setError(data.error ?? '发现相似问题')
        return
      }
      if (!res.ok) {
        setError(data.error ?? '提交失败')
        return
      }
      setCreating(false)
      setForm({ ...form, title: '', description: '', dueDate: '' })
      await load(true)
    } catch {
      setError('提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  const openDetail = async (id: string) => {
    setDetailId(id)
    setDetail(null)
    setAction('')
    setActionForm({})
    setToKnowledgeMsg(null)
    try {
      const res = await fetch(`/api/admin/problems/${id}`)
      const data = await res.json()
      if (res.ok) setDetail(data)
      else setError(data.error ?? '加载详情失败')
    } catch {
      setError('加载详情失败')
    }
  }

  const runAction = async () => {
    if (!detailId || !action) return
    setError(null)
    const body: Record<string, unknown> = { action }
    for (const f of ACTION_FIELDS[action] ?? []) {
      body[f.key] = actionForm[f.key] ?? ''
    }
    const res = await fetch(`/api/admin/problems/${detailId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok) {
      setError(data.error ?? '操作失败')
      return
    }
    setAction('')
    setActionForm({})
    await openDetail(detailId)
    await load(true)
  }

  const addNote = async () => {
    if (!detailId || !noteText.trim()) return
    const res = await fetch(`/api/admin/problems/${detailId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: noteText.trim() }),
    })
    const data = await res.json()
    if (!res.ok) {
      setError(data.error ?? '添加记录失败')
      return
    }
    setNoteText('')
    await openDetail(detailId)
    await load(true)
  }

  const uploadFile = async (file: File) => {
    if (!detailId) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('ownerType', 'PROBLEM')
      fd.append('ownerId', detailId)
      fd.append('file', file)
      const res = await fetch('/api/admin/attachments', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '上传失败')
        return
      }
      await openDetail(detailId)
      await load(true)
    } finally {
      setUploading(false)
    }
  }

  const toKnowledge = async () => {
    if (!detailId) return
    setToKnowledgeMsg(null)
    const res = await fetch('/api/admin/knowledge/from-problem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemId: detailId }),
    })
    const data = await res.json()
    if (!res.ok) {
      setToKnowledgeMsg(data.error ?? '生成知识文章失败')
      return
    }
    setToKnowledgeMsg('已生成知识库草稿，可在「知识库」中编辑并提交审核')
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>查询</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-6">
          <div>
            <Label>范围</Label>
            <select
              className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'all' | 'mine')}
            >
              <option value="all">全部（授权门店）</option>
              <option value="mine">我提交或负责的</option>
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
          <div>
            <Label>关键词</Label>
            <Input
              value={keyword}
              placeholder="标题/描述/单号"
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" onClick={() => void load()}>
              查询
            </Button>
            {canWrite && (
              <Button type="button" variant="outline" onClick={() => setCreating(true)}>
                提交问题
              </Button>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
            />
            只看超期未归档
          </label>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {creating && (
        <Card>
          <CardHeader>
            <CardTitle>提交问题</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-4">
              <div>
                <Label>门店</Label>
                <select
                  className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                  value={form.storeId}
                  onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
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
                <Label>优先级</Label>
                <select
                  className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>期望解决日期（选填）</Label>
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                />
              </div>
            </div>
            <div>
              <Label>标题</Label>
              <Input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="一句话描述问题"
              />
            </div>
            <div>
              <Label>详细描述</Label>
              <textarea
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                rows={4}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>

            {similarHint.length > 0 && (
              <Alert variant="warning" title="发现相似问题：">
                <ul className="mt-1 space-y-1">
                  {similarHint.map((s) => (
                    <li key={s.id}>
                      {s.problemNo} · {s.title}（相似度 {(s.score * 100).toFixed(0)}%）
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  确认不是重复问题，可点「仍然提交」。
                </p>
              </Alert>
            )}

            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={submitting} onClick={() => void create(true)}>
                提交（先查重）
              </Button>
              {similarHint.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => void create(false)}
                >
                  仍然提交
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                取消
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>问题列表（{problems.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : problems.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无问题</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="py-2">单号</th>
                    <th className="py-2">标题</th>
                    <th className="py-2">门店</th>
                    <th className="py-2">分类</th>
                    <th className="py-2">优先级</th>
                    <th className="py-2">状态</th>
                    <th className="py-2">负责人</th>
                    <th className="py-2">截止</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map((p) => (
                    <tr key={p.id} className="border-b">
                      <td className="py-2">{p.problemNo}</td>
                      <td className="max-w-xs truncate py-2">{p.title}</td>
                      <td className="py-2">{p.storeName}</td>
                      <td className="py-2">{p.categoryName}</td>
                      <td className="py-2">{p.priorityName}</td>
                      <td className="py-2">{p.statusName}</td>
                      <td className="py-2">{p.assigneeName ?? '—'}</td>
                      <td className="py-2">
                        {p.dueDate ?? '—'}
                        {p.isOverdue && <span className="ml-1 text-red-600">超期</span>}
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          className="text-primary underline"
                          onClick={() => void openDetail(p.id)}
                        >
                          详情
                        </button>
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
            <CardTitle>问题详情</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!detail ? (
              <LoadingState />
            ) : (
              <>
                <div className="text-sm text-muted-foreground">
                  {detail.problem.problemNo} · {detail.problem.storeName} · 提交人{' '}
                  {detail.problem.reporterName} · {detail.problem.createdAt.slice(0, 16).replace('T', ' ')}
                </div>
                <div>
                  <div className="text-lg font-medium">{detail.problem.title}</div>
                  <div className="mt-1 text-sm">
                    分类 {detail.problem.categoryName} · 优先级 {detail.problem.priorityName} · 状态{' '}
                    {detail.problem.statusName}
                    {detail.problem.isOverdue && <span className="ml-2 text-red-600">已超期</span>}
                  </div>
                </div>

                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">问题描述</div>
                  <div className="mt-1 whitespace-pre-wrap text-sm">
                    {detail.problem.description}
                  </div>
                </div>

                {detail.problem.rootCause && (
                  <div className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">原因分析</div>
                    <div className="mt-1 whitespace-pre-wrap text-sm">
                      {detail.problem.rootCause}
                    </div>
                  </div>
                )}
                {detail.problem.solution && (
                  <div className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">处理方案</div>
                    <div className="mt-1 whitespace-pre-wrap text-sm">{detail.problem.solution}</div>
                  </div>
                )}
                {detail.problem.executionFeedback && (
                  <div className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">执行反馈</div>
                    <div className="mt-1 whitespace-pre-wrap text-sm">
                      {detail.problem.executionFeedback}
                    </div>
                  </div>
                )}
                {detail.problem.reviewComment && (
                  <div className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">
                      审核意见（{detail.problem.reviewedByName}）
                    </div>
                    <div className="mt-1 whitespace-pre-wrap text-sm">
                      {detail.problem.reviewComment}
                    </div>
                  </div>
                )}

                {detail.assignments.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">指派记录</div>
                    <ul className="space-y-1 text-sm">
                      {detail.assignments.map((a) => (
                        <li key={a.id} className="text-muted-foreground">
                          {a.createdAt.slice(0, 10)} · {a.assignedByName} 指派给 {a.assigneeName}
                          {a.deadline ? `，截止 ${a.deadline}` : ''}
                          {a.note ? `（${a.note}）` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {detail.similar.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">相似问题（重复识别）</div>
                    <ul className="space-y-1 text-sm">
                      {detail.similar.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            className="text-primary underline"
                            onClick={() => void openDetail(s.id)}
                          >
                            {s.problemNo} · {s.title}
                          </button>
                          <span className="ml-2 text-muted-foreground">
                            相似度 {(s.score * 100).toFixed(0)}%
                          </span>
                        </li>
                      ))}
                    </ul>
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
                  {canWrite && detail.problem.status !== 'CANCELLED' && (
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

                <div>
                  <div className="mb-2 text-sm font-medium">
                    处理记录（{detail.comments.length}）
                  </div>
                  {detail.comments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">暂无记录</p>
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
                  {canWrite && detail.problem.status !== 'CANCELLED' && (
                    <div className="mt-3 space-y-2">
                      <textarea
                        className="w-full rounded-md border px-3 py-2 text-sm"
                        rows={2}
                        placeholder="补充处理记录（不改变状态）"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                      />
                      <Button type="button" variant="outline" onClick={() => void addNote()}>
                        添加记录
                      </Button>
                    </div>
                  )}
                </div>

                {canWrite && detail.availableActions.length > 0 && (
                  <div className="rounded-md border p-3">
                    <div className="mb-2 text-sm font-medium">流转操作</div>
                    <div className="flex flex-wrap gap-2">
                      {detail.availableActions.map((a) => (
                        <Button
                          key={a.action}
                          type="button"
                          variant={action === a.action ? 'default' : 'outline'}
                          onClick={() => {
                            setAction(a.action)
                            setActionForm({})
                          }}
                        >
                          {a.name}
                        </Button>
                      ))}
                    </div>
                    {action && (
                      <div className="mt-3 space-y-3">
                        {(ACTION_FIELDS[action] ?? []).map((f) => (
                          <div key={f.key}>
                            <Label>
                              {f.label}
                              {f.required && <span className="text-red-600"> *</span>}
                            </Label>
                            {f.key === 'assigneeId' ? (
                              <select
                                className="mt-1 w-full rounded-md border px-2 py-2 text-sm"
                                value={actionForm[f.key] ?? ''}
                                onChange={(e) =>
                                  setActionForm({ ...actionForm, [f.key]: e.target.value })
                                }
                              >
                                <option value="">请选择</option>
                                {users.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name}
                                    {u.id === currentUserId ? '（我）' : ''}
                                  </option>
                                ))}
                              </select>
                            ) : f.key === 'dueDate' ? (
                              <Input
                                type="date"
                                value={actionForm[f.key] ?? ''}
                                onChange={(e) =>
                                  setActionForm({ ...actionForm, [f.key]: e.target.value })
                                }
                              />
                            ) : (
                              <textarea
                                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                                rows={3}
                                value={actionForm[f.key] ?? ''}
                                onChange={(e) =>
                                  setActionForm({ ...actionForm, [f.key]: e.target.value })
                                }
                              />
                            )}
                          </div>
                        ))}
                        <div className="flex gap-2">
                          <Button type="button" onClick={() => void runAction()}>
                            确认执行
                          </Button>
                          <Button type="button" variant="ghost" onClick={() => setAction('')}>
                            取消
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {canManage && detail.problem.status === 'ARCHIVED' && (
                  <div className="space-y-2">
                    <Button type="button" variant="outline" onClick={() => void toKnowledge()}>
                      转为知识库文章
                    </Button>
                    {toKnowledgeMsg && (
                      <p className="text-sm text-muted-foreground">{toKnowledgeMsg}</p>
                    )}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
