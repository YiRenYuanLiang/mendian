'use client'

import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateStr } from '@/lib/local-date'

type Store = { id: string; name: string }
type Account = { id: string; storeId: string; storeName: string; name: string; balance: string }
type Category = { id: string; name: string; direction: string }

export function FinanceManualManager({ stores }: { stores: Store[] }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [type, setType] = useState<'INCOME' | 'EXPENSE' | 'TRANSFER'>('EXPENSE')
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '')
  const [accountId, setAccountId] = useState('')
  const [fromAccountId, setFromAccountId] = useState('')
  const [toAccountId, setToAccountId] = useState('')
  const [amount, setAmount] = useState('')
  const [expenseCategoryId, setExpenseCategoryId] = useState('')
  const [counterparty, setCounterparty] = useState('')
  const [transactionDate, setTransactionDate] = useState(localDateStr())
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [accRes, catRes] = await Promise.all([
        fetch('/api/admin/finance-accounts'),
        fetch('/api/admin/expense-categories'),
      ])
      const accData = await accRes.json()
      const catData = await catRes.json()
      setAccounts(accData.accounts ?? [])
      setCategories(catData.categories ?? [])
    } catch {
      setError('账户或分类加载失败')
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const storeAccounts = accounts.filter((a) => a.storeId === storeId)
  const usableCategories = categories.filter((c) =>
    type === 'INCOME' ? c.direction === 'IN' : c.direction === 'OUT',
  )

  const submit = async () => {
    setError(null)
    setDone(null)
    if (!storeId) {
      setError('请选择门店')
      return
    }
    if (!amount.trim()) {
      setError('请填写金额')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/finance-manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId,
          type,
          accountId: type === 'TRANSFER' ? undefined : accountId || undefined,
          fromAccountId: type === 'TRANSFER' ? fromAccountId || undefined : undefined,
          toAccountId: type === 'TRANSFER' ? toAccountId || undefined : undefined,
          amount: amount.trim(),
          expenseCategoryId:
            type === 'TRANSFER' ? undefined : expenseCategoryId || undefined,
          counterparty: counterparty.trim() || undefined,
          transactionDate,
          notes: notes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '登记失败')
        return
      }
      setDone(`已登记，单号 ${data.documentNo}`)
      setAmount('')
      setCounterparty('')
      setNotes('')
      await load()
    } catch {
      setError('网络错误，未登记')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>登记一笔</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">类型</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={type}
              onChange={(e) => {
                setType(e.target.value as 'INCOME' | 'EXPENSE' | 'TRANSFER')
                setExpenseCategoryId('')
              }}
            >
              <option value="EXPENSE">支出</option>
              <option value="INCOME">收入</option>
              <option value="TRANSFER">账户间转账</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">门店</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={storeId}
              onChange={(e) => {
                setStoreId(e.target.value)
                setAccountId('')
                setFromAccountId('')
                setToAccountId('')
              }}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {type === 'TRANSFER' ? (
            <>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">转出账户</Label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(e.target.value)}
                >
                  <option value="">请选择</option>
                  {storeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}（¥{a.balance}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">转入账户</Label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                >
                  <option value="">请选择</option>
                  {storeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}（¥{a.balance}）
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">
                  {type === 'INCOME' ? '收款账户' : '付款账户'}
                </Label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  <option value="">请选择</option>
                  {storeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}（¥{a.balance}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">
                  {type === 'INCOME' ? '收入分类（可空）' : '费用分类（必选）'}
                </Label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={expenseCategoryId}
                  onChange={(e) => setExpenseCategoryId(e.target.value)}
                >
                  <option value="">请选择</option>
                  {usableCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">金额（元）</Label>
            <Input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              inputMode="decimal"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">业务日期</Label>
            <Input
              type="date"
              value={transactionDate}
              onChange={(e) => setTransactionDate(e.target.value)}
            />
          </div>
          {type !== 'TRANSFER' && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">对方单位/个人</Label>
              <Input
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder="如 房东、物业公司"
              />
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">备注</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <Button type="button" onClick={submit} disabled={submitting}>
              {submitting ? '提交中…' : '提交登记'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {done && (
        <div className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
          {done}　可在「收支流水」中查看与核对。
        </div>
      )}
    </div>
  )
}
