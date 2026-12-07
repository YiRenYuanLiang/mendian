import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess, suggestSku } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  sku: z.string().trim().max(50).optional(),
  categoryId: z.string().uuid('请选择商品分类'),
  storeId: z.string().uuid('请选择门店'),
  name: z.string().trim().min(1, '请输入商品名称').max(150),
  brand: z.string().trim().max(50).optional(),
  model: z.string().trim().max(80).optional(),
  color: z.string().trim().max(30).optional(),
  capacity: z.string().trim().max(30).optional(),
  supplierId: z.string().uuid().optional(),
  purchaseCost: amountSchema.optional(),
  salePrice: amountSchema.optional(),
  notes: z.string().trim().max(500).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('product.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const categoryId = url.searchParams.get('categoryId')
  const keyword = url.searchParams.get('keyword')?.trim()
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (categoryId) where.categoryId = categoryId
  if (storeId) {
    // 额外指定门店时必须仍在授权范围内
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) {
    where.OR = [
      { name: { contains: keyword, mode: 'insensitive' } },
      { sku: { contains: keyword, mode: 'insensitive' } },
      { brand: { contains: keyword, mode: 'insensitive' } },
      { model: { contains: keyword, mode: 'insensitive' } },
    ]
  }

  const products = await prisma.product.findMany({
    where: where as never,
    include: {
      category: { select: { code: true, name: true } },
      store: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
      _count: { select: { serialNumbers: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    products: products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      brand: p.brand,
      model: p.model,
      color: p.color,
      capacity: p.capacity,
      purchaseCost: p.purchaseCost?.toFixed(2) ?? null,
      salePrice: p.salePrice?.toFixed(2) ?? null,
      status: p.status,
      storeId: p.storeId,
      storeName: p.store.name,
      categoryId: p.categoryId,
      categoryName: p.category.name,
      categoryCode: p.category.code,
      supplierId: p.supplierId,
      supplierName: p.supplier?.name ?? null,
      serialCount: p._count.serialNumbers,
      notes: p.notes,
      createdAt: p.createdAt.toISOString(),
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

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店创建商品' }, { status: 403 })
  }

  const [category, store] = await Promise.all([
    prisma.productCategory.findUnique({ where: { id: data.categoryId } }),
    prisma.store.findUnique({ where: { id: data.storeId } }),
  ])
  if (!category) return NextResponse.json({ error: '商品分类不存在' }, { status: 400 })
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  if (data.supplierId) {
    const supplier = await prisma.supplier.findUnique({ where: { id: data.supplierId } })
    if (!supplier) return NextResponse.json({ error: '供应商不存在' }, { status: 400 })
  }

  // SKU：未提供则按规则生成建议值（品类前缀-型号-颜色容量-4位流水）
  let sku = data.sku
  if (!sku) {
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    const countToday = await prisma.product.count({
      where: { categoryId: data.categoryId, createdAt: { gte: todayStart } },
    })
    sku = suggestSku({
      categoryCode: category.code,
      model: data.model,
      capacity: data.capacity,
      color: data.color,
      sequence: countToday + 1,
    })
    // 若建议值已存在，追加时间戳后缀保证唯一
    const exists = await prisma.product.findUnique({ where: { sku } })
    if (exists) sku = `${sku}-${Date.now().toString().slice(-4)}`
  } else {
    const exists = await prisma.product.findUnique({ where: { sku } })
    if (exists) return NextResponse.json({ error: '商品编码已存在' }, { status: 409 })
  }

  const product = await prisma.product.create({
    data: {
      sku,
      categoryId: data.categoryId,
      storeId: data.storeId,
      name: data.name,
      brand: data.brand || null,
      model: data.model || null,
      color: data.color || null,
      capacity: data.capacity || null,
      supplierId: data.supplierId || null,
      purchaseCost: data.purchaseCost ?? null,
      salePrice: data.salePrice ?? null,
      notes: data.notes || null,
      createdBy: auth.ctx.username,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PRODUCT_CREATED',
    module: '商品',
    targetType: 'product',
    targetId: product.id,
    detail: { sku: product.sku, name: product.name, storeId: product.storeId },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: product.id, sku: product.sku }, { status: 201 })
}
