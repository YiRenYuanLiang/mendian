import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'

import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'

export const SESSION_COOKIE = 'yl_session'
export const SESSION_MAX_AGE = 8 * 60 * 60 // 8 小时（秒）

/** 生成随机会话 token，返回明文 token 与其 SHA-256 摘要。 */
export function createSessionToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url')
  const hash = createHash('sha256').update(token).digest('hex')
  return { token, hash }
}

/** 将明文 token 转为摘要，用于数据库查询。 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** 在数据库创建会话记录。 */
export async function createSession(params: {
  userId: string
  ip?: string | null
  userAgent?: string | null
}) {
  const { token, hash } = createSessionToken()
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000)

  await prisma.session.create({
    data: {
      tokenHash: hash,
      userId: params.userId,
      expiresAt,
      ip: params.ip ?? null,
      userAgent: params.userAgent ?? null,
    },
  })

  return { token, expiresAt }
}

/**
 * 判断会话 Cookie 是否应标记为 Secure。
 *
 * 不能简单绑定 NODE_ENV：正式部署后若通过内网 / VPN 以 HTTP 访问（当前方案），
 * Secure Cookie 会被浏览器丢弃，导致登录后所有接口返回 401。
 * 因此按「实际请求协议」判断，并允许用 SESSION_COOKIE_SECURE 强制覆盖
 * （例如前面挂了 HTTPS 反向代理但未透传协议头时设为 true）。
 */
export function shouldUseSecureCookie(request?: NextRequest): boolean {
  // 【安全修复】以显式配置为准；不再采信客户端可伪造的 X-Forwarded-Proto。
  // 反代场景请显式设置 SESSION_COOKIE_SECURE=true。
  const override = process.env.SESSION_COOKIE_SECURE
  if (override !== undefined && override !== '') {
    return override === 'true' || override === '1'
  }
  if (!request) return false
  return request.nextUrl.protocol === 'https:'
}

/** 设置会话 Cookie（只能在 Server Action 或 Route Handler 中调用）。 */
export async function setSessionCookie(token: string, request?: NextRequest) {
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  })
}

/** 清除会话 Cookie。 */
export async function clearSessionCookie() {
  const cookieStore = await cookies()
  cookieStore.delete(SESSION_COOKIE)
}

/** 从请求（Route Handler）或 Cookie Store（Server Component）读取 token。 */
export async function readSessionToken(request?: NextRequest): Promise<string | null> {
  if (request) {
    return request.cookies.get(SESSION_COOKIE)?.value ?? null
  }
  const cookieStore = await cookies()
  return cookieStore.get(SESSION_COOKIE)?.value ?? null
}

/** 校验会话，返回有效用户 ID；无效返回 null。会自动清理过期会话。 */
export async function validateSession(token: string): Promise<string | null> {
  const hash = hashToken(token)
  const session = await prisma.session.findUnique({
    where: { tokenHash: hash },
    include: { user: true },
  })

  if (!session) return null
  if (session.revokedAt) return null
  if (session.expiresAt <= new Date()) {
    // 惰性清理过期会话
    await prisma.session.deleteMany({ where: { tokenHash: hash } }).catch((err) => {
      logger.warn({ err }, '清理过期会话失败')
    })
    return null
  }
  if (session.user.status !== 'ACTIVE') return null

  // 滑动续期：更新最后使用时间
  await prisma.session
    .update({
      where: { tokenHash: hash },
      data: { lastUsedAt: new Date() },
    })
    .catch((err) => {
      logger.warn({ err }, '更新会话最后使用时间失败')
    })

  return session.userId
}

/** 撤销指定会话。 */
export async function revokeSession(token: string) {
  const hash = hashToken(token)
  await prisma.session.updateMany({
    where: { tokenHash: hash, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

/** 撤销用户所有会话（改密、停用账号时调用）。 */
export async function revokeAllUserSessions(userId: string) {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

/**
 * 清理已过期的会话记录。
 * 过期会话原本只在被命中时逐条删除，长期运行会不断累积；
 * 登录成功后顺带清一次即可，无需额外的定时任务。
 * 失败不影响登录主流程。
 */
export async function purgeExpiredSessions() {
  try {
    const { count } = await prisma.session.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    })
    if (count > 0) logger.info({ count }, '已清理过期会话')
    return count
  } catch (err) {
    logger.warn({ err }, '清理过期会话失败')
    return 0
  }
}
