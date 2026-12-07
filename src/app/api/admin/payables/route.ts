import { NextRequest } from 'next/server'

import { handleCreateClaim, handleListClaims } from '@/lib/claims-api'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return handleListClaims('PAYABLE', request)
}

export async function POST(request: NextRequest) {
  return handleCreateClaim('PAYABLE', request)
}
