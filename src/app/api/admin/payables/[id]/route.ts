import { NextRequest } from 'next/server'

import { handleCancelClaim, handleGetClaim } from '@/lib/claims-api'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleGetClaim('PAYABLE', id)
}

/** 取消应付单（仅未付款的可取消）。 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  return handleCancelClaim('PAYABLE', id, request)
}
