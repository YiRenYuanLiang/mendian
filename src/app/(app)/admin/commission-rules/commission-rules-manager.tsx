'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }
type Employee = { id: string; name: string; storeId: string }

type Rule = {
  id: string
  businessType: string
  storeName: string
  employeeName: string
  method: string
  value: string
  version: number
  isActive: boolean
  effectiveFrom: string
  effectiveTo: string | null
  notes: string | null
}

const BUSINESS_TYPES = [
  { code: 'NEW_PHONE', name: '新机' },
  { code: 'USED_PHONE', name: '二手机' },
  { code: 'ACCESSORY', name: '配件' },
  { code: 'REPAIR', name: '维修' },
  { code: 'OTHER', name: '其他' },
  { code: 'CARRIER_SIM_CARD', name: '运营商·号卡/套餐' },
  { code: 'CARRIER_CONTRACT_PHONE', name: '运营商·合约机' },
  { code: 'CARRIER_BROADBAND', name: '运营商·宽带' },
  { code: 'CARRIER_TOPUP', name: '运营商·话费充值' },
]

const METHODS = [
  { code: 'FIXED', name: '固定金额（元/台）' },
  { code: 'RATE_SALES', name: '销售额比例' },
  { code: 'RATE_PROFIT', name: '利润比例' },
]

const BUSINESS_LABEL: Record<string, string> = Object.fromEntries(
  BUSINESS_TYPES.map((b) => [b.code, b.name]),
)
const METHOD_LABEL: Record<string, string> = Object.fromEntries(
  METHODS.map((m) => [m.code, m.name]),
)

export function CommissionRulesManager({
  stores,
  employees,
}: {
  stores: Store[]
  employees: Employee[]
}) {
  const [rules, setRules] = useState<Rule[]>([])
  const [businessType, setBusinessType] = useState('NEW_PHONE')
  const [storeId, setStoreId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [method, setMethod] = useState('RATE_SALES')
  const [value, setValue] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState(localDateStr())
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await fetch('/api/admin/commission-rules')
      const data = await res.json()
      setRules(data.rules ?? [])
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
    if (!value.trim()) {
      setError('请填写提成数值')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/commission-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessType,
          storeId: storeId || undefined,
          employeeId: employeeId || undefined,
          method,
          value: value.trim(),
          effectiveFrom,
          notes: notes || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '创建失败')
        return
      }
      setValue('')
      setNotes('')
      await load()
    } catch {
      setError('网络错误，规则未提交')
    } finally {
      setSubmitting(false)
    }
  }

  const toggleActive = async (rule: Rule) => {
    setError(null)
    const res = await fetch(`/api/admin/commission-rules/${rule.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !rule.isActive }),
    })
    if (!res.ok) {
      const data = await res.json()
      setError(data.error ?? '操作失败')
      return
    }
    await load()
  }

  const filteredEmployees = storeId
    ? employees.filter((e) => e.storeId === storeId)
    : employees

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>新建规则版本</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">业务类型</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
            >
              {BUSINESS_TYPES.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">门店（留空=全门店）</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={storeId}
              onChange={(e) => {
                setStoreId(e.target.value)
                setEmployeeId('')
              }}
            >
              <option value="">全门店</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">员工（留空=全员工）</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">全员工</option>
              {filteredEmployees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">计提方式</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {METHODS.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">
              {method === 'FIXED' ? '金额（元）' : '比例（如 0.03 = 3%）'}
            </Label>
            <Input value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">生效日期</Label>
            <Input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">备注</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="button" onClick={create} disabled={submitting}>
              {submitting ? '提交中…' : '保存为新版本'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>规则列表（{rules.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              暂无提成规则。未配置规则时销售开单不会生成提成记录。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">业务</th>
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">员工</th>
                    <th className="py-2 pr-3">方式</th>
                    <th className="py-2 pr-3">数值</th>
                    <th className="py-2 pr-3">版本</th>
                    <th className="py-2 pr-3">生效期</th>
                    <th className="py-2 pr-3">状态</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-b">
                      <td className="py-2 pr-3">{BUSINESS_LABEL[r.businessType] ?? r.businessType}</td>
                      <td className="py-2 pr-3">{r.storeName}</td>
                      <td className="py-2 pr-3">{r.employeeName}</td>
                      <td className="py-2 pr-3">{METHOD_LABEL[r.method] ?? r.method}</td>
                      <td className="py-2 pr-3">
                        {r.method === 'FIXED' ? r.value : `${(Number(r.value) * 100).toFixed(2)}%`}
                      </td>
                      <td className="py-2 pr-3">v{r.version}</td>
                      <td className="py-2 pr-3">
                        {r.effectiveFrom} ~ {r.effectiveTo ?? '长期'}
                      </td>
                      <td className="py-2 pr-3">{r.isActive ? '启用' : '停用'}</td>
                      <td className="py-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void toggleActive(r)}
                        >
                          {r.isActive ? '停用' : '启用'}
                        </Button>
                      </td>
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
