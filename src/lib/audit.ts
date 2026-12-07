import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'

export type AuditInput = {
  userId?: string | null
  /** 门店归属；全局操作（登录/用户管理等）留空。 */
  storeId?: string | null
  username: string
  action: string
  module: string
  targetType?: string
  targetId?: string
  detail?: Record<string, unknown>
  ip?: string | null
  userAgent?: string | null
}

/** 从 detail 中提取门店 ID：兼容现有大量在 detail 里写 storeId 的调用点。 */
function extractStoreId(input: AuditInput): string | null {
  if (input.storeId) return input.storeId
  const fromDetail = input.detail?.storeId
  return typeof fromDetail === 'string' && fromDetail.length > 0 ? fromDetail : null
}

/** 写入审计日志。日志只增不改，失败时记录错误但不阻断业务。 */
export async function writeAudit(input: AuditInput) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        storeId: extractStoreId(input),
        username: input.username,
        action: input.action,
        module: input.module,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        detail: input.detail ? (input.detail as object) : undefined,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    })
  } catch (err) {
    logger.error({ err, action: input.action }, '审计日志写入失败')
  }
}

/**
 * 从请求中提取客户端 IP。
 *
 * 【安全修复】X-Forwarded-For / X-Real-IP 是客户端可伪造的头，
 * 只有在明确配置 TRUST_PROXY 时才采信（值 = 可信代理层数，如 1 表示
 * 前面只有一层反代）。未配置时不信任任何代理头，避免伪造审计 IP
 * 干扰溯源，或被用于绕过基于 IP 的限流判断。
 */
export function getClientIp(headers: Headers): string | null {
  const trustProxy = Number(process.env.TRUST_PROXY ?? '0')
  if (!Number.isFinite(trustProxy) || trustProxy <= 0) return null

  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const hops = forwarded.split(',').map((s) => s.trim()).filter(Boolean)
    // 从右往左数第 trustProxy 个，是被最外层可信代理追加的真实客户端 IP
    const idx = hops.length - trustProxy
    return idx >= 0 ? hops[idx] : hops[0]
  }
  return headers.get('x-real-ip') ?? null
}
