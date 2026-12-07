import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { describeConflict, findImeiConflicts, ImeiValidationError } from '@/lib/imei'
import { validateImei } from '@/lib/imei-format'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

const patchSchema = z.object({
  imei2: z.string().trim().nullable().optional(),
  grade: z.string().trim().max(30).nullable().optional(),
  purchaseCost: amountSchema.nullable().optional(),
  status: z.enum(['IN_STOCK', 'SOLD', 'REPAIR', 'TRANSFER', 'DISABLED']).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('product.write')
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()
  const existing = await prisma.productSerialNumber.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: '设备档案不存在' }, { status: 404 })
  // 门店范围校验：不能修改其他门店的设备档案
  if (!assertStoreAccess(auth.ctx.storeIds, existing.storeId)) {
    return NextResponse.json({ error: '无权修改该门店的设备档案' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  const patchData = { ...parsed.data }
  if (typeof patchData.imei2 === 'string' && patchData.imei2 !== '') {
    const checked = validateImei(patchData.imei2)
    if (!checked.ok) {
      return NextResponse.json({ error: `IMEI2 ${checked.error}` }, { status: 400 })
    }
    if (checked.imei === existing.imei) {
      return NextResponse.json({ error: 'IMEI 与 IMEI2 不能相同' }, { status: 400 })
    }
    patchData.imei2 = checked.imei
  } else if (patchData.imei2 === '') {
    // 空字符串统一按“清除 IMEI2”处理，避免库里出现空串
    patchData.imei2 = null
  }

  // IMEI2 全局唯一性：不能与任何其他记录的 imei / imei2 重复（排除本机）
  // 与更新放在同一事务里，缩小并发写入的竞态窗口
  let serial
  try {
    serial = await prisma.$transaction(async (tx) => {
      if (patchData.imei2) {
        const conflicts = await findImeiConflicts([patchData.imei2], tx, id)
        if (conflicts.length > 0) {
          throw new ImeiValidationError(
            conflicts.map((c) => describeConflict(c, 'IMEI2')).join('；'),
            409,
          )
        }
      }
      return tx.productSerialNumber.update({ where: { id }, data: patchData })
    })
  } catch (error) {
    if (error instanceof ImeiValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: serial.status === 'DISABLED' ? 'SERIAL_DISABLED' : 'SERIAL_UPDATED',
    module: '商品',
    targetType: 'serial',
    targetId: id,
    detail: patchData as Record<string, unknown>,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
