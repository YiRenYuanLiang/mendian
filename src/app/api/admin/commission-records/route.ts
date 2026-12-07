import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('commission.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const storeId = url.searchParams.get('storeId')
  const employeeId = url.searchParams.get('employeeId')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (status) where.status = status
  if (employeeId) where.employeeId = employeeId
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    }
  }

  const records = await prisma.commissionRecord.findMany({
    where: where as never,
    include: {
      employee: { select: { name: true } },
      store: { select: { name: true } },
      order: { select: { orderNo: true, orderDate: true } },
      carrierBusiness: { select: { bizNo: true, bizDate: true, type: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
  })

  // 汇总：按员工聚合待发放与已发放
  const summary = new Map<
    string,
    { employeeName: string; pending: number; settled: number; cancelled: number }
  >()
  for (const r of records) {
    const key = r.employeeId
    const cur = summary.get(key) ?? {
      employeeName: r.employee.name,
      pending: 0,
      settled: 0,
      cancelled: 0,
    }
    const amount = Number(r.commissionAmount.toFixed(2))
    if (r.status === 'PENDING') cur.pending += amount
    else if (r.status === 'SETTLED') cur.settled += amount
    else cur.cancelled += amount
    summary.set(key, cur)
  }

  return NextResponse.json({
    records: records.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      // 运营商业务没有销售单，单号与日期取业务单
      source: r.order ? 'SALES_ORDER' : 'CARRIER',
      orderNo: r.order?.orderNo ?? r.carrierBusiness?.bizNo ?? '—',
      orderDate: (r.order?.orderDate ?? r.carrierBusiness?.bizDate ?? r.createdAt)
        .toISOString()
        .slice(0, 10),
      carrierType: r.carrierBusiness?.type ?? null,
      employeeId: r.employeeId,
      employeeName: r.employee.name,
      storeId: r.storeId,
      storeName: r.store.name,
      baseAmount: r.baseAmount.toFixed(2),
      commissionAmount: r.commissionAmount.toFixed(2),
      status: r.status,
      settledAt: r.settledAt?.toISOString() ?? null,
      ruleSnapshot: r.ruleSnapshot,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
    })),
    summary: [...summary.entries()].map(([employeeId, s]) => ({
      employeeId,
      employeeName: s.employeeName,
      pending: s.pending.toFixed(2),
      settled: s.settled.toFixed(2),
      cancelled: s.cancelled.toFixed(2),
    })),
  })
}
