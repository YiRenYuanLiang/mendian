import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, '缺少 DATABASE_URL'),
  // 【已废弃】会话使用随机 token + SHA-256 摘要存储，不依赖密钥签名。
  // 保留为可选仅为兼容已有 .env，新部署无需配置。
  SESSION_SECRET: z.string().optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  STORAGE_DIR: z.string().default('./storage'),
  LOG_LEVEL: z.string().default('info'),
})

export const env = envSchema.parse(process.env)
