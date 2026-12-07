import { NextRequest } from 'next/server'

import { handleSettleClaim } from '@/lib/claims-api'

export const dynamic = 'force-dynamic'

/** 应付付款核销：写财务流水（OUT）并推进已付金额。 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleSettleClaim('PAYABLE', id, request)
}
