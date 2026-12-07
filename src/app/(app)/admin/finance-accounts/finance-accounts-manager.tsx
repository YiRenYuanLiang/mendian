'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Store = { id: string; name: string }

type Account = {
  id: string
  storeId: string
  storeName: string
  name: string
  type: string
  typeName: string
  balance: string
  status: string
  notes: string | null
}

const ACCOUNT_TYPES = [
  { code: 'CASH', name: '现金' },
  { code: 'WECHAT', name: '微信收款' },
  { code: 'ALIPAY', name: '支付宝收款' },
  { code: 'BANK', name: '银行卡' },
  { code: 'OTHER', name: '其他账户' },
]

export function FinanceAccountsManager({
  stores,
  canWrite,
}: {
  stores: Store[]
  canWrite: boolean
}) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [name, setName] = useState('')
  const [type, setType] = useState('CASH')
  const [initialBalance, setInitialBalance] = useState('')
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await fetch('/api/admin/finance-accounts?all=1')
      const data = await res.json()
      setAccounts(data.accounts ?? [])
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
    if (!storeId) {
      setError('请选择门店')
      return
    }
    if (!name.trim()) {
      setError('请填写账户名称')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/finance-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          name: name.trim(),
          type,
          initialBalance: initialBalance.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '创建失败')
        return
      }
      setName('')
      setInitialBalance('')
      setNotes('')
      await load()
    } catch {
      setError('网络错误，账户未创建')
    } finally {
      setSubmitting(false)
    }
  }

  const toggleStatus = async (account: Account) => {
    setError(null)
    const res = await fetch(`/api/admin/finance-accounts/${account.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: account.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }),
    })
    if (!res.ok) {
      const data = await res.json()
      setError(data.error ?? '操作失败')
      return
    }
    await load()
  }

  const total = accounts
    .filter((a) => a.status === 'ACTIVE')
    .reduce((sum, a) => sum + Number(a.balance), 0)

  return (
    <div className="space-y-6">
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>新建账户</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">门店</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">账户类型</Label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                {ACCOUNT_TYPES.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">账户名称</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 备用金" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">期初余额（可空）</Label>
              <Input
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">备注</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="sm:col-span-2 lg:col-span-5">
              <Button type="button" onClick={create} disabled={submitting}>
                {submitting ? '提交中…' : '创建账户'}
              </Button>
              <span className="ml-3 text-xs text-muted-foreground">
                期初余额会写一条「期初余额」流水，便于以后对账追溯。
              </span>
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
          <CardTitle>
            账户列表（{accounts.length}）｜启用账户余额合计 ¥{total.toFixed(2)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState />
          ) : accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无资金账户。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">门店</th>
                    <th className="py-2 pr-3">账户</th>
                    <th className="py-2 pr-3">类型</th>
                    <th className="py-2 pr-3 text-right">余额</th>
                    <th className="py-2 pr-3">状态</th>
                    <th className="py-2 pr-3">备注</th>
                    {canWrite && <th className="py-2">操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.id} className="border-b">
                      <td className="py-2 pr-3">{a.storeName}</td>
                      <td className="py-2 pr-3 font-medium">{a.name}</td>
                      <td className="py-2 pr-3">{a.typeName}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">¥{a.balance}</td>
                      <td className="py-2 pr-3">{a.status === 'ACTIVE' ? '启用' : '停用'}</td>
                      <td className="py-2 pr-3 text-muted-foreground">{a.notes ?? '—'}</td>
                      {canWrite && (
                        <td className="py-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void toggleStatus(a)}
                          >
                            {a.status === 'ACTIVE' ? '停用' : '启用'}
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
