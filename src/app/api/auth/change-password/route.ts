import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/password'
import { revokeAllUserSessions, setSessionCookie, createSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

const schema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
})

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: '参数错误' }, { status: 400 })
  }

  const strength = validatePasswordStrength(parsed.data.newPassword)
  if (!strength.ok) {
    return NextResponse.json({ error: strength.message }, { status: 400 })
  }

  const user = await prisma.user.findUnique({ where: { id: auth.ctx.userId } })
  if (!user) {
    return NextResponse.json({ error: '用户不存在' }, { status: 404 })
  }

  const valid = await verifyPassword(parsed.data.currentPassword, user.passwordHash)
  if (!valid) {
    return NextResponse.json({ error: '当前密码不正确' }, { status: 400 })
  }

  const newHash = await hashPassword(parsed.data.newPassword)
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: newHash,
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      failedAttempts: 0,
      lockedUntil: null,
    },
  })

  // 改密后撤销所有旧会话，签发新会话保持当前登录
  await revokeAllUserSessions(user.id)
  const { token } = await createSession({
    userId: user.id,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })
  await setSessionCookie(token, request)

  await writeAudit({
    userId: user.id,
    username: user.username,
    action: 'PASSWORD_CHANGED',
    module: '认证',
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
