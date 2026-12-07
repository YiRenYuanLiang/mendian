import { requirePageAuth } from '@/lib/auth'
import {
  isPrintType,
  loadPrintDocument,
  PRINT_PERMISSION,
  type PrintType,
} from '@/lib/print-data'
import { PrintToolbar } from '@/components/print-toolbar'

export const dynamic = 'force-dynamic'

/** 各单据类型打印后「返回」按钮的目标页。 */
const BACK_HREF: Record<PrintType, string> = {
  'sales-order': '/admin/sales-orders',
  'purchase-order': '/admin/purchase-orders',
  stocktaking: '/admin/stocktakings',
  transfer: '/admin/transfers',
}

export default async function PrintPage({
  params,
}: {
  params: Promise<{ type: string; id: string }>
}) {
  const { type, id } = await params

  // 先按单据类型鉴权（未登录跳登录、无权限跳无权限页），再做数据加载与门店范围校验
  const ctx = await requirePageAuth(isPrintType(type) ? PRINT_PERMISSION[type] : undefined)
  const doc = await loadPrintDocument(type, id, ctx)

  const printedAt = new Date().toISOString().replace('T', ' ').slice(0, 16)

  return (
    <div className="mx-auto max-w-[210mm] px-6 py-8 print:max-w-none print:p-0">
      <PrintToolbar backHref={isPrintType(type) ? BACK_HREF[type] : '/'} />

      <div className="print-sheet rounded-md border border-zinc-300 bg-white p-8 print:border-0 print:p-0">
        <header className="border-b-2 border-zinc-900 pb-3">
          <div className="flex items-end justify-between">
            <h1 className="text-2xl font-bold tracking-wide">{doc.title}</h1>
            <div className="text-right text-sm">
              <div className="font-mono text-base font-semibold">{doc.docNo}</div>
              <div className="text-zinc-600">状态：{doc.status}</div>
            </div>
          </div>
          <div className="mt-1 text-sm text-zinc-600">单据日期：{doc.date}</div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
          {doc.meta.map((m) => (
            <div key={m.label} className="flex gap-2">
              <span className="w-24 shrink-0 text-zinc-500">{m.label}</span>
              <span className="font-medium">{m.value}</span>
            </div>
          ))}
        </section>

        {doc.sections.map((section) => (
          <section key={section.title} className="mt-6">
            <h2 className="mb-2 text-sm font-semibold">{section.title}</h2>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  {section.columns.map((c) => (
                    <th
                      key={c}
                      className="border border-zinc-400 bg-zinc-100 px-2 py-1.5 text-left font-medium"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={section.columns.length}
                      className="border border-zinc-400 px-2 py-3 text-center text-zinc-500"
                    >
                      无明细
                    </td>
                  </tr>
                ) : (
                  section.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="border border-zinc-400 px-2 py-1 align-top">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        ))}

        <section className="mt-6 flex justify-end">
          <table className="w-64 border-collapse text-sm">
            <tbody>
              {doc.totals.map((t) => (
                <tr key={t.label}>
                  <td className="border border-zinc-400 bg-zinc-100 px-3 py-1 text-zinc-600">
                    {t.label}
                  </td>
                  <td className="border border-zinc-400 px-3 py-1 text-right font-medium">
                    {t.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {doc.notes ? (
          <section className="mt-6 text-sm">
            <span className="text-zinc-500">备注：</span>
            <span className="whitespace-pre-wrap">{doc.notes}</span>
          </section>
        ) : null}

        <section className="mt-10 grid grid-cols-3 gap-8 text-sm">
          {doc.signatures.map((s) => (
            <div key={s} className="border-t border-zinc-400 pt-2 text-center text-zinc-600">
              {s}
            </div>
          ))}
        </section>

        <footer className="mt-6 flex justify-between border-t border-zinc-200 pt-2 text-xs text-zinc-500">
          <span>元良科技手机门店经营管理系统</span>
          <span>
            打印人：{ctx.displayName}（{ctx.username}）　打印时间：{printedAt}
          </span>
        </footer>
      </div>
    </div>
  )
}
