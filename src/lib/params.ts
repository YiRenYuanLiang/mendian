import { NextResponse } from 'next/server'

/** 标准 UUID（8-4-4-4-12，十六进制）。 */
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

/** 判断路径参数是否为合法 UUID。 */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

/**
 * 路径参数不是合法 UUID 时的统一响应。
 * 直接把非法 id 交给 Prisma 会抛 P2023（Error creating UUID）并返回 500，
 * 因此在查询前拦截，按「记录不存在」返回 404。
 */
export function invalidIdResponse(message = '记录不存在') {
  return NextResponse.json({ error: message }, { status: 404 })
}
