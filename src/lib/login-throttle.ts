/**
 * 登录限流（可插拔后端）。
 *
 * 【安全修复】原逻辑只按账号累计失败次数，攻击者可针对已知账号反复输错密码，
 * 把他人账号锁死（DoS）。这里增加 IP 维度与「IP+账号」维度的双重限流：
 * 高频尝试在到达账号锁定逻辑前就被 429 拦下，既防暴力破解，也大幅提高
 * 恶意锁号的成本。
 *
 * 后端选择：
 *  - 配置 REDIS_URL：使用 Redis 有序集合实现滑动窗口，多实例共享计数（推荐生产）。
 *  - 未配置：进程内滑动窗口，适合单机部署，零外部依赖。
 *  - Redis 连接/命令失败：自动降级到进程内，避免限流组件故障拖垮登录可用性。
 *
 * ip 为 null（未配置 TRUST_PROXY）时跳过 IP 维度限流，避免所有请求共用同一个 key。
 */

import { logger } from '@/lib/logger'

const WINDOW_MS = 15 * 60 * 1000 // 统计窗口 15 分钟
const IP_MAX = 60 // 单个 IP 15 分钟内最多 60 次登录尝试
const IP_ACCOUNT_MAX = 20 // 单个 IP 对同一账号 15 分钟内最多 20 次
const MAX_KEYS = 5000 // 进程内模式防止内存无限增长的上限

// ── 进程内滑动窗口（默认 / Redis 故障降级） ─────────────────────────
type Bucket = { count: number; resetAt: number }
const buckets = new Map<string, Bucket>()

function hitLocal(key: string, limit: number): boolean {
  const now = Date.now()
  const cur = buckets.get(key)
  if (!cur || cur.resetAt <= now) {
    // 顺带清理全部过期桶，避免内存泄漏
    if (buckets.size > MAX_KEYS) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k)
      }
    }
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS })
    return true
  }
  cur.count += 1
  return cur.count <= limit
}

// ── Redis 滑动窗口（多实例共享） ────────────────────────────────────
type RedisLike = {
  eval: (script: string, numKeys: number, ...args: Array<string | number>) => Promise<unknown>
  on: (event: string, listener: (err: unknown) => void) => void
}

let redisPromise: Promise<RedisLike | null> | null = null

/** 惰性创建 Redis 客户端：仅在配置了 REDIS_URL 时才动态加载依赖。 */
function getRedis(): Promise<RedisLike | null> {
  const url = process.env.REDIS_URL
  if (!url) return Promise.resolve(null)
  if (!redisPromise) {
    redisPromise = import('ioredis')
      .then(({ default: Redis }) => {
        const client = new Redis(url, {
          // 快速连接 + 快速失败：Redis 不可用时第一时间降级，不拖慢登录响应。
          connectTimeout: 1000,
          maxRetriesPerRequest: 1,
          retryStrategy: (times: number) => (times > 2 ? null : Math.min(times * 200, 1000)),
        })
        client.on('error', (err: unknown) => {
          logger.error({ err }, 'Redis 登录限流连接错误')
        })
        return client as unknown as RedisLike
      })
      .catch((err: unknown) => {
        logger.error({ err }, 'Redis 登录限流依赖加载失败，降级为进程内限流')
        return null
      })
  }
  return redisPromise
}

/**
 * 原子滑动窗口：清理窗口外记录 → 计数 → 未超限则写入并设过期。
 * ZSET member 用时间戳+随机后缀保证同一毫秒内多次尝试不会互相覆盖。
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  return 0
end
redis.call('ZADD', key, now, tostring(now) .. '-' .. tostring(math.random()))
redis.call('PEXPIRE', key, window)
return 1
`

async function hitRedis(redis: RedisLike, key: string, limit: number): Promise<boolean | null> {
  try {
    const result = await redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      Date.now(),
      WINDOW_MS,
      limit,
    )
    return Number(result) === 1
  } catch (err) {
    logger.warn({ err, key }, 'Redis 限流命令失败，降级为进程内限流')
    return null
  }
}

/**
 * 记录一次登录尝试，返回是否允许继续。
 * 两个维度短路判断：IP 先超限则不再消耗「IP+账号」配额。
 */
export async function allowLoginAttempt(ip: string | null, username: string): Promise<boolean> {
  if (!ip) return true

  const checks = [
    { key: `login:throttle:ip:${ip}`, limit: IP_MAX },
    { key: `login:throttle:ipa:${ip}:${username}`, limit: IP_ACCOUNT_MAX },
  ]

  const redis = await getRedis()
  if (!redis) {
    return checks.every((c) => hitLocal(c.key, c.limit))
  }

  let usedFallback = false
  for (const c of checks) {
    const allowed = await hitRedis(redis, c.key, c.limit)
    if (allowed === null) {
      usedFallback = true
      break
    }
    if (!allowed) return false
  }
  // Redis 中途故障时，用进程内计数补齐本次判断（保证不误放行）
  if (usedFallback) {
    return checks.every((c) => hitLocal(c.key, c.limit))
  }
  return true
}
