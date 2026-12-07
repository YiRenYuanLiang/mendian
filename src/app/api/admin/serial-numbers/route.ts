import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { describeConflict, findImeiConflicts, ImeiValidationError } from '@/lib/imei'
import { validateImei } from '@/lib/imei-format'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  // 格式与唯一性统一交给 validateImei / 下方唯一性校验，这里只做基础类型约束
  imei: z.string().trim().min(1, '请填写 IMEI'),
  imei2: z.string().trim().optional(),
  productId: z.string().uuid('请选择关联商品'),
  storeId: z.string().uuid('请选择门店'),
  grade: z.string().trim().max(30).optional(),
  purchaseCost: amountSchema.optional(),
  notes: z.string().trim().max(500).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('product.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const productId = url.searchParams.get('productId')
  const status = url.searchParams.get('status')
  const keyword = url.searchParams.get('keyword')?.trim()
  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (productId) where.productId = productId
  if (status) where.status = status
  if (keyword) {
    where.OR = [
      { imei: { contains: keyword, mode: 'insensitive' } },
      { imei2: { contains: keyword, mode: 'insensitive' } },
      { product: { name: { contains: keyword, mode: 'insensitive' } } },
    ]
  }

  const serials = await prisma.productSerialNumber.findMany({
    where: where as never,
    include: {
      product: { select: { sku: true, name: true, brand: true, model: true } },
      store: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
  })

  return NextResponse.json({
    serialNumbers: serials.map((s) => ({
      id: s.id,
      imei: s.imei,
      imei2: s.imei2,
      status: s.status,
      grade: s.grade,
      purchaseCost: s.purchaseCost?.toFixed(2) ?? null,
      storeId: s.storeId,
      storeName: s.store.name,
      productId: s.productId,
      productName: s.product.name,
      productSku: s.product.sku,
      notes: s.notes,
      createdAt: s.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('product.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const imeiChecked = validateImei(data.imei)
  if (!imeiChecked.ok) {
    return NextResponse.json({ error: imeiChecked.error }, { status: 400 })
  }
  const imei = imeiChecked.imei

  let imei2: string | null = null
  if (data.imei2) {
    const imei2Checked = validateImei(data.imei2)
    if (!imei2Checked.ok) {
      return NextResponse.json({ error: `IMEI2 ${imei2Checked.error}` }, { status: 400 })
    }
    if (imei2Checked.imei === imei) {
      return NextResponse.json({ error: 'IMEI 与 IMEI2 不能相同' }, { status: 400 })
    }
    imei2 = imei2Checked.imei
  }

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店创建设备' }, { status: 403 })
  }

  const product = await prisma.product.findUnique({ where: { id: data.productId } })
  if (!product) return NextResponse.json({ error: '关联商品不存在' }, { status: 400 })
  if (product.storeId !== data.storeId) {
    return NextResponse.json({ error: '商品与设备不属于同一门店' }, { status: 400 })
  }

  // IMEI 唯一性校验：imei 与 imei2 交叉比对库中任意记录（数据库另有 imei 唯一约束兜底）
  // 与建档放在同一事务里，缩小并发写入的竞态窗口
  let serial
  try {
    serial = await prisma.$transaction(async (tx) => {
      const conflicts = await findImeiConflicts(imei2 ? [imei, imei2] : [imei], tx)
      if (conflicts.length > 0) {
        throw new ImeiValidationError(
          conflicts.map((c) => describeConflict(c, c.imei === imei ? 'IMEI' : 'IMEI2')).join('；'),
          409,
        )
      }
      return tx.productSerialNumber.create({
        data: {
          imei,
          imei2,
          productId: data.productId,
          storeId: data.storeId,
          grade: data.grade || null,
          purchaseCost: data.purchaseCost ?? null,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
        },
      })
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
    action: 'SERIAL_CREATED',
    module: '商品',
    targetType: 'serial',
    targetId: serial.id,
    detail: { imei: serial.imei, productId: serial.productId, storeId: serial.storeId },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: serial.id }, { status: 201 })
}
