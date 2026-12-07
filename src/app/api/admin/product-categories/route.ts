import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  name: z.string().trim().min(1, '请输入品类名称').max(40, '品类名称最多 40 个字符'),
  description: z.string().trim().max(200, '说明最多 200 个字符').optional(),
})

/**
 * 系统内置品类编码。这些编码驱动收银台 IMEI 校验、提成业务类型与 SKU 前缀，
 * 自建品类不得使用同名，避免出现「看起来一样、行为却不同」的品类。
 * 「维修配件」（REPAIR_PART）已按业务要求下线，不再保留。
 */
const RESERVED_CODES = ['NEW_PHONE', 'USED_PHONE', 'ACCESSORY', 'OTHER']

/** 固定排在最后的兜底品类，新增自建品类必须插到它前面。 */
const TAIL_CODE = 'OTHER'

/**
 * 自建品类的编码。品类编码会驱动收银台 IMEI 校验、提成业务类型与 SKU 前缀，
 * 因此不允许用户自定义，统一用 CUSTOM_ 前缀自动生成，杜绝与系统内置编码冲突。
 */
function generateCode(): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `CUSTOM_${Date.now().toString(36).toUpperCase()}${rand}`
}

/** 商品分类字典，全门店共享。 */
export async function GET() {
  const auth = await requireApiAuth('product.read')
  if (!auth.ok) return auth.response

  const categories = await prisma.productCategory.findMany({
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      sortOrder: true,
      isSystem: true,
      _count: { select: { products: true } },
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  })

  return NextResponse.json({
    categories: categories.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      description: c.description,
      sortOrder: c.sortOrder,
      isSystem: c.isSystem,
      productCount: c._count.products,
    })),
  })
}

/** POST /api/admin/product-categories —— 新增自建品类（全门店共享）。 */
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
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  if (RESERVED_CODES.includes(data.name.toUpperCase())) {
    return NextResponse.json({ error: '该名称为系统保留，请换一个' }, { status: 409 })
  }

  const dup = await prisma.productCategory.findFirst({
    where: { name: { equals: data.name, mode: 'insensitive' } },
    select: { id: true },
  })
  if (dup) {
    return NextResponse.json({ error: '品类名称已存在' }, { status: 409 })
  }

  // 新品类插在「其他商品」之前：取除兜底品类外的最大排序值 +1。
  const max = await prisma.productCategory.aggregate({
    _max: { sortOrder: true },
    where: { code: { not: TAIL_CODE } },
  })
  const sortOrder = (max._max.sortOrder ?? 0) + 1

  // 若与兜底品类排序值撞车，把兜底品类整体后移，保证它永远排最后。
  const tail = await prisma.productCategory.findUnique({
    where: { code: TAIL_CODE },
    select: { id: true, sortOrder: true },
  })
  if (tail && tail.sortOrder <= sortOrder) {
    await prisma.productCategory.update({
      where: { id: tail.id },
      data: { sortOrder: sortOrder + 1 },
    })
  }

  // 编码理论上不会撞库，仍做一次重试保证唯一
  let code = generateCode()
  for (let i = 0; i < 3; i++) {
    const exists = await prisma.productCategory.findUnique({
      where: { code },
      select: { id: true },
    })
    if (!exists) break
    code = generateCode()
  }

  const category = await prisma.productCategory.create({
    data: {
      code,
      name: data.name,
      description: data.description || null,
      sortOrder,
      isSystem: false,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PRODUCT_CATEGORY_CREATED',
    module: '商品',
    targetType: 'product_category',
    targetId: category.id,
    detail: { code: category.code, name: category.name },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json(
    {
      ok: true,
      category: {
        id: category.id,
        code: category.code,
        name: category.name,
        description: category.description,
        sortOrder: category.sortOrder,
        isSystem: category.isSystem,
        productCount: 0,
      },
    },
    { status: 201 },
  )
}
