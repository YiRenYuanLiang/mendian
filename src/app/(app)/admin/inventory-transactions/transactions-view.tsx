'use client'

import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

type Item = {
  storeName: string; sku: string; productName: string; type: string; quantity: number
  beforeQty: number; afterQty: number; unitCost: string; amount: string
  documentNo: string; reason: string | null; operator: string; createdAt: string
}

const TYPE_LABEL: Record<string, string> = {
  PURCHASE_IN: '采购入库', PURCHASE_RETURN: '采购退货', TRANSFER_OUT: '调拨出库',
  TRANSFER_IN: '调拨入库', STOCKTAKE_GAIN: '盘盈', STOCKTAKE_LOSS: '盘亏',
  SALE_OUT: '销售出库', SALE_RETURN: '销售退货', ADJUST: '手工调整',
}

function fmtMoney(v: string) {
  return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function TransactionsView({ initialItems }: { stores: { id: string; name: string }[]; initialItems: Item[] }) {
  const [keyword, setKeyword] = useState('')
  const [type, setType] = useState('')

  const items = useMemo(() => initialItems.filter((i) => {
    if (type && i.type !== type) return false
    if (keyword) {
      const k = keyword.toLowerCase()
      return [i.sku, i.productName, i.documentNo, i.operator].some((v) => v?.toLowerCase().includes(k))
    }
    return true
  }), [initialItems, keyword, type])

  const typeOptions = [...new Set(initialItems.map((i) => i.type))]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="搜索商品 / 单号 / 操作人" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        </div>
        <select className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">全部类型</option>
          {typeOptions.map((t) => <option key={t} value={t}>{TYPE_LABEL[t] ?? t}</option>)}
        </select>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-3">时间</th><th className="px-3 py-3">门店</th><th className="px-3 py-3">商品</th>
                  <th className="px-3 py-3">类型</th><th className="px-3 py-3">变动</th>
                  <th className="px-3 py-3">库存(前→后)</th><th className="px-3 py-3">单价</th>
                  <th className="px-3 py-3">金额</th><th className="px-3 py-3">单号</th><th className="px-3 py-3">操作人</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.createdAt + i.documentNo + i.sku + i.quantity} className="border-t">
                    <td className="px-3 py-2 text-xs">{new Date(i.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
                    <td className="px-3 py-2">{i.storeName}</td>
                    <td className="px-3 py-2">{i.sku}<br /><span className="text-xs text-muted-foreground">{i.productName}</span></td>
                    <td className="px-3 py-2">{TYPE_LABEL[i.type] ?? i.type}</td>
                    <td className={`px-3 py-2 font-semibold ${i.quantity > 0 ? 'text-green-600' : 'text-red-600'}`}>
                      {i.quantity > 0 ? '+' : ''}{i.quantity}
                    </td>
                    <td className="px-3 py-2 text-xs">{i.beforeQty} → {i.afterQty}</td>
                    <td className="px-3 py-2">¥{i.unitCost}</td>
                    <td className="px-3 py-2">¥{fmtMoney(i.amount)}</td>
                    <td className="px-3 py-2 font-mono text-xs">{i.documentNo}</td>
                    <td className="px-3 py-2">{i.operator}</td>
                  </tr>
                ))}
                {items.length === 0 && <tr><td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">暂无流水记录</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
