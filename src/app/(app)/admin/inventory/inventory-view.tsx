'use client'

import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

type Item = {
  storeId: string; storeName: string; sku: string; productName: string
  brand: string | null; model: string | null; categoryName: string
  quantity: number; lockedQuantity: number; avgCost: string; totalCost: string
}

function fmtMoney(v: string | number) {
  return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function InventoryView({ stores, initialItems }: { stores: { id: string; name: string }[]; initialItems: Item[] }) {
  const [keyword, setKeyword] = useState('')
  const [storeId, setStoreId] = useState('')
  const [lowOnly, setLowOnly] = useState(false)

  const items = useMemo(() => initialItems.filter((i) => {
    if (storeId && i.storeId !== storeId) return false
    if (lowOnly && i.quantity > 5) return false
    if (keyword) {
      const k = keyword.toLowerCase()
      return [i.sku, i.productName, i.brand, i.model].some((v) => v?.toLowerCase().includes(k))
    }
    return true
  }), [initialItems, keyword, storeId, lowOnly])

  const totalQty = items.reduce((s, i) => s + i.quantity, 0)
  const totalValue = items.reduce((s, i) => s + Number(i.totalCost), 0)

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">SKU 数</div><div className="text-2xl font-semibold">{items.length}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">库存总数量</div><div className="text-2xl font-semibold">{totalQty}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">库存总金额</div><div className="text-2xl font-semibold">¥{fmtMoney(totalValue)}</div></CardContent></Card>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="搜索 SKU / 商品名称 / 品牌型号" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        </div>
        <select className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">全部门店</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          仅看低库存（≤5）
        </label>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">门店</th><th className="px-4 py-3">SKU</th><th className="px-4 py-3">商品</th>
                  <th className="px-4 py-3">分类</th><th className="px-4 py-3">在库</th>
                  <th className="px-4 py-3">锁定</th><th className="px-4 py-3">平均成本</th><th className="px-4 py-3">库存金额</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i, idx) => (
                  <tr key={`${i.storeId}-${i.sku}-${idx}`} className="border-t">
                    <td className="px-4 py-3">{i.storeName}</td>
                    <td className="px-4 py-3 font-mono text-xs">{i.sku}</td>
                    <td className="px-4 py-3">{i.productName}</td>
                    <td className="px-4 py-3">{i.categoryName}</td>
                    <td className="px-4 py-3">
                      <span className={i.quantity <= 5 ? 'font-semibold text-red-600' : ''}>{i.quantity}</span>
                    </td>
                    <td className="px-4 py-3">{i.lockedQuantity}</td>
                    <td className="px-4 py-3">¥{i.avgCost}</td>
                    <td className="px-4 py-3">¥{fmtMoney(i.totalCost)}</td>
                  </tr>
                ))}
                {items.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">暂无库存记录，采购入库后显示</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
