import { NextResponse } from 'next/server'

import { APP_VERSION, APK_DIR } from '@/config/app-version'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * APP 版本信息（公开接口，无需登录）。
 *
 * 客户端启动时调用，比对 versionCode 决定是否提示更新。
 * 下载地址优先取反向代理透传的真实 Host（Cloudflare 隧道场景下
 * request.url 的 origin 会变成内部地址），保证手机拿到可用的公网链接。
 */
export async function GET(request: Request) {
  const { versionCode, versionName, changelog, forceUpdate, fileName } = APP_VERSION

  // 附带 APK 文件大小，便于客户端展示与校验；文件缺失时不影响版本查询
  let size: number | null = null
  try {
    const { stat } = await import('node:fs/promises')
    const path = await import('node:path')
    const s = await stat(path.join(/* turbopackIgnore: true */ APK_DIR, fileName))
    size = s.size
  } catch (error) {
    logger.warn({ err: error }, 'APK 文件不存在或不可读，版本接口仍返回版本信息')
  }

  return NextResponse.json({
    versionCode,
    versionName,
    changelog,
    forceUpdate,
    downloadUrl: `${resolveOrigin(request)}/api/app/download`,
    size,
  })
}

/**
 * 推断客户端真正访问的 origin。
 * 优先使用代理透传的 Host 头，缺失时回退到 request.url。
 */
function resolveOrigin(request: Request): string {
  const url = new URL(request.url)
  const forwardedHost = request.headers.get('x-forwarded-host')
  const host = forwardedHost?.split(',')[0]?.trim() || request.headers.get('host')
  if (!host) return url.origin

  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwardedProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : url.protocol.replace(':', ''))
  return `${proto}://${host}`
}
