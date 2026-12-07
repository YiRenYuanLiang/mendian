import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'
import { allowLoginAttempt } from '@/lib/login-throttle'
import { verifyPassword } from '@/lib/password'
import { createSession, purgeExpiredSessions, setSessionCookie } from '@/lib/session'

export const dynamic = 'force-dynamic'

const loginSchema = z.object({
  username: z.string().trim().min(1, '请输入账号').max(50),
  password: z.string().min(1, '请输入密码').max(200),
})

const MAX_FAILED = 5
const LOCK_MINUTES = 15

export async function POST(request: NextRequest) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }

  const parsed = loginSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  const { username, password } = parsed.data
  const ip = getClientIp(request.headers)
  const userAgent = request.headers.get('user-agent')

  // 【安全修复】IP 维度限流：在查库/校验密码前拦截高频尝试，
  // 防止暴力破解与「反复输错密码锁死他人账号」的恶意锁定。
  if (!(await allowLoginAttempt(ip, username))) {
    await writeAudit({
      username,
      action: 'LOGIN_THROTTLED',
      module: '认证',
      detail: { reason: '登录尝试过于频繁' },
      ip,
      userAgent,
    })
    return NextResponse.json({ error: '登录尝试过于频繁，请稍后再试' }, { status: 429 })
  }

  const user = await prisma.user.findUnique({ where: { username } })

  // 账号不存在或已停用：统一返回模糊错误，防止账号枚举
  if (!user || user.status !== 'ACTIVE') {
    await writeAudit({
      username,
      action: 'LOGIN_FAILED',
      module: '认证',
      detail: { reason: user ? '账号停用' : '账号不存在' },
      ip,
      userAgent,
    })
    return NextResponse.json({ error: '账号或密码错误' }, { status: 401 })
  }

  // 锁定检查
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000)
    return NextResponse.json({ error: `账号已锁定，请在 ${minutes} 分钟后重试` }, { status: 429 })
  }

  const valid = await verifyPassword(password, user.passwordHash)
  if (!valid) {
    const failedAttempts = user.failedAttempts + 1
    const shouldLock = failedAttempts >= MAX_FAILED
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedAttempts,
        lockedUntil: shouldLock ? new Date(Date.now() + LOCK_MINUTES * 60000) : null,
      },
    })
    await writeAudit({
      userId: user.id,
      username: user.username,
      action: shouldLock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
      module: '认证',
      detail: { reason: '密码错误', failedAttempts },
      ip,
      userAgent,
    })
    logger.warn({ username, failedAttempts }, '登录密码错误')
    return NextResponse.json(
      { error: shouldLock ? `密码错误次数过多，账号锁定 ${LOCK_MINUTES} 分钟` : '账号或密码错误' },
      { status: 401 },
    )
  }

  // 登录成功：清零失败计数，创建会话，更新最后登录信息
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
      lastLoginIp: ip,
    },
  })

  const { token } = await createSession({ userId: user.id, ip, userAgent })
  await setSessionCookie(token, request)

  // 顺带清理已过期会话，避免长期运行后无限累积（失败不影响登录）
  await purgeExpiredSessions()

  await writeAudit({
    userId: user.id,
    username: user.username,
    action: 'LOGIN_SUCCESS',
    module: '认证',
    ip,
    userAgent,
  })

  return NextResponse.json({
    ok: true,
    mustChangePassword: user.mustChangePassword,
    displayName: user.displayName,
  })
}
