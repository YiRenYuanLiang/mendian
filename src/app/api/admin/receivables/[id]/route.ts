import { NextRequest } from 'next/server'

import { handleCancelClaim, handleGetClaim } from '@/lib/claims-api'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleGetClaim('RECEIVABLE', id)
}

/** 取消应收单（仅未收款的可取消）。 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleCancelClaim('RECEIVABLE', id, request)
}
