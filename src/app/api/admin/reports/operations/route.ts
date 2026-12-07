import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { problemStats } from '@/lib/problems'
import { workLogStats } from '@/lib/worklog'

export const dynamic = 'force-dynamic'

/** 默认统计近 30 天，上限 3 年。 */
function parseRange(url: URL): { ok: true; from: Date; to: Date } | { ok: false; error: string } {
  const toStr = url.searchParams.get('to')
  const fromStr = url.searchParams.get('from')
  const now = new Date()

  const to = toStr ? new Date(`${toStr}T23:59:59.999Z`) : now
  const from = fromStr
    ? new Date(`${fromStr}T00:00:00.000Z`)
    : new Date(to.getTime() - 30 * 24 * 3600 * 1000)

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { ok: false, error: '日期格式错误' }
  }
  if (from.getTime() > to.getTime()) {
    return { ok: false, error: '起始日期不能晚于结束日期' }
  }
  if (to.getTime() - from.getTime() > 3 * 365 * 24 * 3600 * 1000) {
    return { ok: false, error: '查询区间不能超过 3 年' }
  }
  return { ok: true, from, to }
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('report.view')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  const url = new URL(request.url)
  const range = parseRange(url)
  if (!range.ok) {
    return NextResponse.json({ error: range.error }, { status: 400 })
  }

  const storeId = url.searchParams.get('storeId')
  if (storeId && !ctx.isSuperAdmin && !(ctx.storeIds ?? []).includes(storeId)) {
    return NextResponse.json({ error: '无权查看该门店统计' }, { status: 403 })
  }

  let storeIds: string[] | null = null
  if (storeId) storeIds = [storeId]
  else if (!ctx.isSuperAdmin && ctx.storeIds !== null) storeIds = ctx.storeIds

  const [logs, problems, knowledge] = await Promise.all([
    workLogStats({ storeIds, from: range.from, to: range.to }),
    problemStats({ storeIds, from: range.from, to: range.to }),
    prisma.knowledgeArticle.groupBy({
      by: ['status'],
      where: storeIds === null ? {} : { OR: [{ storeId: null }, { storeId: { in: storeIds } }] },
      _count: { _all: true },
    }),
  ])

  return NextResponse.json({
    range: {
      from: range.from.toISOString().slice(0, 10),
      to: range.to.toISOString().slice(0, 10),
    },
    workLogs: logs,
    problems,
    knowledge: knowledge.map((k) => ({ status: k.status, count: k._count._all })),
  })
}
