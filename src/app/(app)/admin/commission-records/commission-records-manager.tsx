'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Employee = { id: string; name: string }

type CommissionRow = {
  id: string
  /** SALES_ORDER 销售单 | CARRIER 运营商业务 */
  source: string
  carrierType: string | null
  orderNo: string
  orderDate: string
  employeeName: string
  storeName: string
  baseAmount: string
  commissionAmount: string
  status: string
  notes: string | null
}

type Summary = {
  employeeId: string
  employeeName: string
  pending: string
  settled: string
  cancelled: string
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: '待发放',
  SETTLED: '已发放',
  CANCELLED: '已冲销',
}

export function CommissionRecordsManager({
  employees,
  canSettle,
}: {
  employees: Employee[]
  canSettle: boolean
}) {
  const [records, setRecords] = useState<CommissionRow[]>([])
  const [summary, setSummary] = useState<Summary[]>([])
  const [employeeId, setEmployeeId] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const params = new URLSearchParams()
    if (employeeId) params.set('employeeId', employeeId)
    if (status) params.set('status', status)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    try {
      const res = await fetch(`/api/admin/commission-records?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '加载失败')
        return
      }
      setRecords(data.records ?? [])
      setSummary(data.summary ?? [])
    } catch {
      setError('网络错误，加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [employeeId, status, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const settle = async () => {
    if (!employeeId) {
      setError('请先选择要发放的员工')
      return
    }
    if (!from || !to) {
      setError('请选择发放期间')
      return
    }
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/commission-records/settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, from, to }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '发放失败')
        return
      }
      setMessage(`已发放 ${data.count} 笔，合计 ${data.amount} 元`)
      await load()
    } catch {
      setError('网络错误，发放未提交')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">员工</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">全部员工</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">状态</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">全部</option>
              {Object.entries(STATUS_LABEL).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">起始日期</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">截止日期</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" variant="outline" onClick={() => void load()}>
              查询
            </Button>
            {canSettle && (
              <Button type="button" onClick={settle} disabled={submitting}>
                {submitting ? '处理中…' : '按期间发放'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md border border-primary/50 bg-primary/10 px-3 py-2 text-sm">
          {message}
        </div>
      )}

      {summary.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>按员工汇总</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">员工</th>
                    <th className="py-2 pr-3">待发放</th>
                    <th className="py-2 pr-3">已发放</th>
                    <th className="py-2">已冲销</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((s) => (
                    <tr key={s.employeeId} className="border-b">
                      <td className="py-2 pr-3 font-medium">{s.employeeName}</td>
                      <td className="py-2 pr-3">{s.pending}</td>
                      <td className="py-2 pr-3">{s.settled}</td>
                      <td className="py-2">{s.cancelled}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>提成明细（{records.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : records.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无提成记录。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">来源单号</th>
                    <th className="py-2 pr-3">日期</th>
                    <th className="py-2 pr-3">员工</th>
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">计提基数</th>
                    <th className="py-2 pr-3">提成</th>
                    <th className="py-2 pr-3">状态</th>
                    <th className="py-2">备注</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id} className="border-b">
                      <td className="py-2 pr-3 font-medium">
                        {r.orderNo}
                        {r.source === 'CARRIER' && (
                          <span className="ml-2 rounded-full bg-info-soft px-2 py-0.5 text-xs font-normal text-info">
                            运营商
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">{r.orderDate}</td>
                      <td className="py-2 pr-3">{r.employeeName}</td>
                      <td className="py-2 pr-3">{r.storeName}</td>
                      <td className="py-2 pr-3">{r.baseAmount}</td>
                      <td className="py-2 pr-3">{r.commissionAmount}</td>
                      <td className="py-2 pr-3">{STATUS_LABEL[r.status] ?? r.status}</td>
                      <td className="py-2 text-muted-foreground">{r.notes ?? '—'}</td>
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
