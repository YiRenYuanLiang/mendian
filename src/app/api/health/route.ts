import { NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return NextResponse.json({ status: 'ok', database: 'connected', time: new Date().toISOString() })
  } catch (error) {
    logger.error({ err: error }, '健康检查失败')
    return NextResponse.json(
      { status: 'error', database: 'disconnected' },
      { status: 503 },
    )
  }
}
