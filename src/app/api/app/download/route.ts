import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'

import { NextResponse } from 'next/server'

import { APP_VERSION, APK_DIR } from '@/config/app-version'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * APK 下载（公开接口）。
 *
 * - 支持 Range 请求，手机浏览器与下载器可断点续传
 * - 返回标准 MIME，触发系统安装器
 * - 文件名固定为配置中的 fileName，避免中文名在部分浏览器乱码
 */
export async function GET(request: Request) {
  const filePath = path.join(/* turbopackIgnore: true */ APK_DIR, APP_VERSION.fileName)

  let size: number
  let mtime: Date
  try {
    const s = await stat(filePath)
    if (!s.isFile()) throw new Error('not a file')
    size = s.size
    mtime = s.mtime
  } catch (error) {
    logger.error({ err: error, filePath }, 'APK 文件不存在')
    return NextResponse.json({ error: '安装包不存在，请联系管理员' }, { status: 404 })
  }

  const range = request.headers.get('range')
  const etag = `"${size}-${mtime.getTime()}"`
  const commonHeaders: Record<string, string> = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${APP_VERSION.fileName}"`,
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'Last-Modified': mtime.toUTCString(),
    'Cache-Control': 'no-cache',
  }

  // 未带 Range：整文件返回
  if (!range) {
    const stream = createReadStream(filePath)
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: { ...commonHeaders, 'Content-Length': String(size) },
    })
  }

  // 解析 Range: bytes=start-end
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  if (!match) {
    return new NextResponse(null, {
      status: 416,
      headers: { ...commonHeaders, 'Content-Range': `bytes */${size}` },
    })
  }

  const startStr = match[1]
  const endStr = match[2]
  let start: number
  let end: number

  if (startStr === '' && endStr === '') {
    return new NextResponse(null, {
      status: 416,
      headers: { ...commonHeaders, 'Content-Range': `bytes */${size}` },
    })
  } else if (startStr === '') {
    // 后缀范围：最后 N 字节
    const suffix = Number(endStr)
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(startStr)
    end = endStr === '' ? size - 1 : Math.min(Number(endStr), size - 1)
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return new NextResponse(null, {
      status: 416,
      headers: { ...commonHeaders, 'Content-Range': `bytes */${size}` },
    })
  }

  const chunkSize = end - start + 1
  const stream = createReadStream(filePath, { start, end })
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 206,
    headers: {
      ...commonHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(chunkSize),
    },
  })
}
