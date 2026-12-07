'use client'

import { useCallback, useEffect, useState } from 'react'

import {
  MetricCard,
  ReportError,
  ReportFilters,
  type StoreOption,
} from '@/components/report-widgets'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { localDateOffset, localDateStr } from '@/lib/local-date'

type OpsData = {
  range: { from: string; to: string }
  workLogs: {
    total: number
    submitted: number
    draft: number
    needBossHelp: number
    commented: number
    byStore: { storeId: string; storeName: string; total: number; submitted: number }[]
    byDate: { date: string; total: number; submitted: number }[]
  }
  problems: {
    total: number
    archived: number
    cancelled: number
    open: number
    overdue: number
    resolveRate: string
    avgHandleHours: string | null
    byStatus: { status: string; statusName: string; count: number }[]
    byCategory: { category: string; categoryName: string; count: number }[]
    byPriority: { priority: string; priorityName: string; count: number }[]
  }
  knowledge: { status: string; count: number }[]
}

function shiftDays(days: number): string {
  return localDateOffset(days)
}

const KNOWLEDGE_STATUS_NAMES: Record<string, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  PUBLISHED: '已发布',
  ARCHIVED: '已归档',
}

export function OperationsReportView({ stores }: { stores: StoreOption[] }) {
  const [storeId, setStoreId] = useState('')
  const [from, setFrom] = useState(shiftDays(-29))
  const [to, setTo] = useState(localDateStr())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<OpsData | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({ from, to })
      if (storeId) qs.set('storeId', storeId)
      const res = await fetch(`/api/admin/reports/operations?${qs.toString()}`)
      const json = await res.json()
      if (!res.ok) {
        setError(json.error ?? '查询失败')
        setData(null)
      } else {
        setError(null)
        setData(json)
      }
    } catch {
      setError('查询失败')
    } finally {
      setLoading(false)
    }
  }, [storeId, from, to])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  return (
    <div className="space-y-6">
      <ReportFilters
        stores={stores}
        storeId={storeId}
        from={from}
        to={to}
        loading={loading}
        onStoreChange={setStoreId}
        onFromChange={setFrom}
        onToChange={setTo}
        onQuery={() => void load()}
      />

      <ReportError message={error} />

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="日志提交率"
              value={
                data.workLogs.total > 0
                  ? `${((data.workLogs.submitted / data.workLogs.total) * 100).toFixed(1)}%`
                  : '—'
              }
              hint={`${data.workLogs.submitted}/${data.workLogs.total} 份`}
            />
            <MetricCard
              label="问题解决率"
              value={`${data.problems.resolveRate}%`}
              hint={`已归档 ${data.problems.archived} / 未取消 ${data.problems.total - data.problems.cancelled}`}
            />
            <MetricCard
              label="超期未归档"
              value={String(data.problems.overdue)}
              hint={`未结 ${data.problems.open}`}
            />
            <MetricCard
              label="平均处理时长"
              value={data.problems.avgHandleHours ? `${data.problems.avgHandleHours} 小时` : '—'}
              hint="仅统计已归档"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard label="需老板协助" value={String(data.workLogs.needBossHelp)} />
            <MetricCard label="已点评日志" value={String(data.workLogs.commented)} />
            <MetricCard label="草稿日志" value={String(data.workLogs.draft)} />
            <MetricCard
              label="知识库文章"
              value={String(data.knowledge.reduce((a, k) => a + k.count, 0))}
              hint={data.knowledge
                .map((k) => `${KNOWLEDGE_STATUS_NAMES[k.status] ?? k.status} ${k.count}`)
                .join(' / ')}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>日志提交情况（按门店）</CardTitle>
            </CardHeader>
            <CardContent>
              {data.workLogs.byStore.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内无日志</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-2">门店</th>
                      <th className="py-2">日志数</th>
                      <th className="py-2">已提交</th>
                      <th className="py-2">提交率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workLogs.byStore.map((s) => (
                      <tr key={s.storeId} className="border-b">
                        <td className="py-2">{s.storeName}</td>
                        <td className="py-2">{s.total}</td>
                        <td className="py-2">{s.submitted}</td>
                        <td className="py-2">
                          {s.total > 0 ? `${((s.submitted / s.total) * 100).toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>问题状态分布</CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="py-2">状态</th>
                    <th className="py-2">数量</th>
                    <th className="py-2">分类</th>
                    <th className="py-2">数量</th>
                    <th className="py-2">优先级</th>
                    <th className="py-2">数量</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({
                    length: Math.max(
                      data.problems.byStatus.length,
                      data.problems.byCategory.length,
                      data.problems.byPriority.length,
                    ),
                  }).map((_, i) => {
                    const s = data.problems.byStatus[i]
                    const c = data.problems.byCategory[i]
                    const p = data.problems.byPriority[i]
                    return (
                      <tr key={i} className="border-b">
                        <td className="py-2">{s?.statusName ?? ''}</td>
                        <td className="py-2">{s?.count ?? ''}</td>
                        <td className="py-2">{c?.categoryName ?? ''}</td>
                        <td className="py-2">{c?.count ?? ''}</td>
                        <td className="py-2">{p?.priorityName ?? ''}</td>
                        <td className="py-2">{p?.count ?? ''}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>日志提交趋势</CardTitle>
            </CardHeader>
            <CardContent>
              {data.workLogs.byDate.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内无日志</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-2">日期</th>
                      <th className="py-2">日志数</th>
                      <th className="py-2">已提交</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workLogs.byDate.map((d) => (
                      <tr key={d.date} className="border-b">
                        <td className="py-2">{d.date}</td>
                        <td className="py-2">{d.total}</td>
                        <td className="py-2">{d.submitted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
