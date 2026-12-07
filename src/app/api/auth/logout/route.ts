import { NextRequest, NextResponse } from 'next/server'

import { writeAudit } from '@/lib/audit'
import { getAuthContext, logoutCurrentSession } from '@/lib/auth'
import { getClientIp } from '@/lib/audit'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const ctx = await getAuthContext()
  if (ctx) {
    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: 'LOGOUT',
      module: '认证',
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })
  }
  await logoutCurrentSession()
  return NextResponse.json({ ok: true })
}
