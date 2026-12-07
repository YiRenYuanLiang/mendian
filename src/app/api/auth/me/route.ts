import { NextResponse } from 'next/server'

import { getAuthContext } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const ctx = await getAuthContext()
  if (!ctx) {
    return NextResponse.json({ authenticated: false }, { status: 401 })
  }
  return NextResponse.json({
    authenticated: true,
    userId: ctx.userId,
    username: ctx.username,
    displayName: ctx.displayName,
    roleCodes: ctx.roleCodes,
    permissions: Array.from(ctx.permissions),
    storeIds: ctx.storeIds,
    isSuperAdmin: ctx.isSuperAdmin,
  })
}
