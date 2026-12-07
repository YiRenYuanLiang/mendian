import { NextRequest, NextResponse } from 'next/server'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { parseDateOnly, toDateString } from '@/lib/finance'
import { dec, toDbAmount } from '@/lib/money'

export const dynamic = 'force-dynamic'

/** GET /api/admin/carrier-rebates —— 返利台账列表 + 汇总。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('carrier.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const status = url.searchParams.get('status')
  const carrierId = url.searchParams.get('carrierId')
  const storeId = url.searchParams.get('storeId')
  const keyword = url.searchParams.get('keyword')?.trim()
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (status) where.status = status
  if (carrierId) where.carrierId = carrierId
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) {
    where.business = {
      OR: [
        { bizNo: { contains: keyword, mode: 'insensitive' } },
        { phoneNumber: { contains: keyword, mode: 'insensitive' } },
        { customerName: { contains: keyword, mode: 'insensitive' } },
      ],
    }
  }
  if (from || to) {
    where.expectedDate = {
      ...(from ? { gte: parseDateOnly(from) ?? undefined } : {}),
      ...(to ? { lte: parseDateOnly(to) ?? undefined } : {}),
    }
  }

  const rows = await prisma.carrierRebate.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      carrier: { select: { name: true } },
      business: {
        select: {
          bizNo: true,
          type: true,
          bizDate: true,
          phoneNumber: true,
          customerName: true,
          planName: true,
          status: true,
        },
      },
    },
    orderBy: [{ status: 'asc' }, { expectedDate: 'asc' }, { createdAt: 'desc' }],
    take: 300,
  })

  const today = new Date()
  let pending = dec(0)
  let received = dec(0)
  let overdueCount = 0

  for (const r of rows) {
    if (r.status === 'CANCELLED') continue
    const expected = dec(r.expectedAmount.toString())
    const got = dec(r.receivedAmount.toString())
    received = received.plus(got)
    pending = pending.plus(expected.minus(got))
    if (r.status !== 'RECEIVED' && r.expectedDate && r.expectedDate < today) overdueCount += 1
  }

  return NextResponse.json({
    rebates: rows.map((r) => ({
      id: r.id,
      businessId: r.businessId,
      bizNo: r.business.bizNo,
      bizType: r.business.type,
      bizDate: toDateString(r.business.bizDate),
      phoneNumber: r.business.phoneNumber,
      customerName: r.business.customerName,
      planName: r.business.planName,
      businessStatus: r.business.status,
      storeId: r.storeId,
      storeName: r.store.name,
      carrierId: r.carrierId,
      carrierName: r.carrier.name,
      expectedAmount: r.expectedAmount.toFixed(2),
      receivedAmount: r.receivedAmount.toFixed(2),
      outstanding: dec(r.expectedAmount.toString()).minus(dec(r.receivedAmount.toString())).toFixed(2),
      expectedDate: toDateString(r.expectedDate),
      receivedDate: toDateString(r.receivedDate),
      status: r.status,
      notes: r.notes,
    })),
    summary: {
      pending: toDbAmount(pending),
      received: toDbAmount(received),
      overdueCount,
      total: rows.length,
    },
  })
}
