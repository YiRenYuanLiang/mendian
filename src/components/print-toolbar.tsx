'use client'

import Link from 'next/link'

/** 打印页工具条：打印时整体隐藏。 */
export function PrintToolbar({ backHref }: { backHref: string }) {
  return (
    <div className="no-print mb-4 flex items-center gap-3">
      <button
        type="button"
        onClick={() => window.print()}
        className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
      >
        打印
      </button>
      <Link
        href={backHref}
        className="rounded-md border border-zinc-300 px-4 py-2 text-sm text-zinc-700 hover:bg-zinc-50"
      >
        返回
      </Link>
      <span className="text-xs text-zinc-500">
        提示：在打印对话框中把「页边距」设为默认或最小，纸张选 A4。
      </span>
    </div>
  )
}
