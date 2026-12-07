import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** GET /api/admin/carriers —— 运营商字典（默认只返回启用项）。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('carrier.read')
  if (!auth.ok) return auth.response

  const all = new URL(request.url).searchParams.get('all') === '1'
  const carriers = await prisma.carrier.findMany({
    where: all ? {} : { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, code: true, name: true, isActive: true },
  })

  return NextResponse.json({ carriers })
}
