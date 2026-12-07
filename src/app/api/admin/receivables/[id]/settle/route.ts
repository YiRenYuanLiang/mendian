import { NextRequest } from 'next/server'

import { handleSettleClaim } from '@/lib/claims-api'

export const dynamic = 'force-dynamic'

/** 应收收款核销：写财务流水（IN）并推进已收金额。 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleSettleClaim('RECEIVABLE', id, request)
}
