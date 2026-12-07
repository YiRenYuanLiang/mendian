import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)

const KEY_LENGTH = 64
const SALT_LENGTH = 16
const PREFIX = 'scrypt'

/**
 * 使用 Node 内置 scrypt 生成密码哈希。
 * 格式：scrypt$<saltHex>$<hashHex>
 * 不依赖任何第三方原生模块，避免 Windows 环境编译问题。
 */
export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) {
    throw new Error('密码长度至少 8 位')
  }
  const salt = randomBytes(SALT_LENGTH)
  const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer
  return `${PREFIX}$${salt.toString('hex')}$${derived.toString('hex')}`
}

/**
 * 校验密码。恒定时间比较，防止时序攻击。
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== PREFIX) return false

  const salt = Buffer.from(parts[1], 'hex')
  const expected = Buffer.from(parts[2], 'hex')
  if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH) return false

  const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer
  return timingSafeEqual(derived, expected)
}

/** 初始密码强度校验：至少 8 位，含字母和数字。 */
export function validatePasswordStrength(password: string): { ok: boolean; message?: string } {
  if (password.length < 8) return { ok: false, message: '密码长度至少 8 位' }
  if (!/[A-Za-z]/.test(password)) return { ok: false, message: '密码必须包含字母' }
  if (!/\d/.test(password)) return { ok: false, message: '密码必须包含数字' }
  return { ok: true }
}
