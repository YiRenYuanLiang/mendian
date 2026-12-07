'use client'

import { Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Sheet } from '@/components/ui/sheet'
import { TableSkeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { CARRIER_TYPE_NAMES, PLAN_TYPES } from '@/lib/carrier'

type Carrier = { id: string; name: string }

type Plan = {
  id: string
  carrierId: string
  carrierName: string
  type: string
  name: string
  monthlyFee: string
  contractMonths: number | null
  isActive: boolean
  notes: string | null
}

const emptyForm = {
  carrierId: '',
  type: 'SIM_CARD',
  name: '',
  monthlyFee: '',
  contractMonths: '',
  notes: '',
}

export function PlansManager({
  carriers,
  canWrite,
}: {
  carriers: Carrier[]
  canWrite: boolean
}) {
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [carrierId, setCarrierId] = useState('')
  const [type, setType] = useState('')

  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ all: '1' })
    if (carrierId) params.set('carrierId', carrierId)
    if (type) params.set('type', type)
    try {
      const res = await fetch(`/api/admin/carrier-plans?${params.toString()}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '加载失败')
      setPlans(data.plans)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [carrierId, type])

  useEffect(() => {
    // 延后一拍再拉数据：避免在 effect 里同步 setState 触发级联渲染
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  async function submit() {
    setSubmitting(true)
    setError(null)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/carrier-plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          carrierId: form.carrierId,
          type: form.type,
          name: form.name,
          monthlyFee: form.monthlyFee || '0',
          contractMonths: form.contractMonths ? Number(form.contractMonths) : null,
          notes: form.notes || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '新增失败')
      setMessage(`已新增套餐「${form.name}」`)
      setOpen(false)
      setForm({ ...emptyForm, carrierId: carriers[0]?.id ?? '' })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '新增失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleActive(plan: Plan) {
    setError(null)
    try {
      const res = await fetch(`/api/admin/carrier-plans/${plan.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !plan.isActive }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? '操作失败')
      setMessage(plan.isActive ? `已停用「${plan.name}」` : `已启用「${plan.name}」`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40">
            <Label className="text-xs text-muted-foreground">运营商</Label>
            <Select value={carrierId} onChange={(e) => setCarrierId(e.target.value)} className="mt-1">
              <option value="">全部</option>
              {carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-40">
            <Label className="text-xs text-muted-foreground">适用类型</Label>
            <Select value={type} onChange={(e) => setType(e.target.value)} className="mt-1">
              <option value="">全部</option>
              {PLAN_TYPES.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
          {canWrite && (
            <Button
              className="ml-auto"
              onClick={() => {
                setForm({ ...emptyForm, carrierId: carriers[0]?.id ?? '' })
                setOpen(true)
              }}
            >
              <Plus className="h-4 w-4" />
              新增套餐
            </Button>
          )}
        </div>
      </Card>

      {error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {message && (
        <p className="rounded-xl bg-success-soft px-3 py-2 text-sm text-success">{message}</p>
      )}

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : plans.length === 0 ? (
        <EmptyState
          title="还没有套餐"
          description="先把常办的套餐录进来，登记业务时就能直接选，不用每次手输月费。"
          action={
            canWrite ? (
              <Button
                onClick={() => {
                  setForm({ ...emptyForm, carrierId: carriers[0]?.id ?? '' })
                  setOpen(true)
                }}
              >
                <Plus className="h-4 w-4" />
                新增第一个套餐
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>运营商</TableHead>
              <TableHead>适用类型</TableHead>
              <TableHead>套餐名称</TableHead>
              <TableHead className="text-right">月费</TableHead>
              <TableHead className="text-right">合约月数</TableHead>
              <TableHead>状态</TableHead>
              {canWrite && <TableHead className="text-right">操作</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {plans.map((p) => (
              <TableRow key={p.id}>
                <TableCell>{p.carrierName}</TableCell>
                <TableCell>{CARRIER_TYPE_NAMES[p.type] ?? p.type}</TableCell>
                <TableCell className="font-medium">
                  {p.name}
                  {p.notes && <p className="text-xs font-normal text-muted-foreground">{p.notes}</p>}
                </TableCell>
                <TableCell className="text-right tabular-nums">¥{p.monthlyFee}</TableCell>
                <TableCell className="text-right tabular-nums">{p.contractMonths ?? '—'}</TableCell>
                <TableCell>
                  <Badge variant={p.isActive ? 'success' : 'secondary'}>
                    {p.isActive ? '启用' : '停用'}
                  </Badge>
                </TableCell>
                {canWrite && (
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => toggleActive(p)}>
                      {p.isActive ? '停用' : '启用'}
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="新增套餐"
        description="停用的套餐不会出现在业务登记的下拉里，但历史业务不受影响。"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={submit} disabled={submitting}>
              {submitting ? '提交中…' : '新增'}
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>运营商</Label>
            <Select
              value={form.carrierId}
              onChange={(e) => setForm({ ...form, carrierId: e.target.value })}
              className="mt-1"
            >
              {carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>适用类型</Label>
            <Select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="mt-1"
            >
              {PLAN_TYPES.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-2">
            <Label>套餐名称</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mt-1"
              placeholder="如 5G 畅享 128 元套餐"
            />
          </div>
          <div>
            <Label>月费</Label>
            <Input
              inputMode="decimal"
              value={form.monthlyFee}
              onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })}
              className="mt-1"
              placeholder="0.00"
            />
          </div>
          <div>
            <Label>合约月数</Label>
            <Input
              inputMode="numeric"
              value={form.contractMonths}
              onChange={(e) => setForm({ ...form, contractMonths: e.target.value })}
              className="mt-1"
              placeholder="如 24"
            />
          </div>
          <div className="sm:col-span-2">
            <Label>备注</Label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="mt-1"
              placeholder="选填"
            />
          </div>
        </div>
      </Sheet>
    </div>
  )
}
