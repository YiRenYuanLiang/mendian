import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** 系统内置品类编码，自建品类不得使用同名。「维修配件」已下线，不再保留。 */
const RESERVED_CODES = ['NEW_PHONE', 'USED_PHONE', 'ACCESSORY', 'OTHER']

const patchSchema = z.object({
  name: z.string().trim().min(1, '请输入品类名称').max(40, '品类名称最多 40 个字符').optional(),
  description: z.string().trim().max(200, '说明最多 200 个字符').optional().nullable(),
})

/**
 * PATCH /api/admin/product-categories/[id] —— 改名或改说明。
 * 系统内置品类（isSystem）不允许改，避免影响收银台校验与提成映射。
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('product.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  const existing = await prisma.productCategory.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: '品类不存在' }, { status: 404 })
  if (existing.isSystem) {
    return NextResponse.json({ error: '系统内置品类不可修改' }, { status: 403 })
  }

  const update: Record<string, unknown> = {}
  if (data.name !== undefined && data.name !== existing.name) {
    if (RESERVED_CODES.includes(data.name.toUpperCase())) {
      return NextResponse.json({ error: '该名称为系统保留，请换一个' }, { status: 409 })
    }
    const dup = await prisma.productCategory.findFirst({
      where: { name: { equals: data.name, mode: 'insensitive' }, id: { not: id } },
      select: { id: true },
    })
    if (dup) return NextResponse.json({ error: '品类名称已存在' }, { status: 409 })
    update.name = data.name
  }
  if (data.description !== undefined) update.description = data.description || null

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: '没有需要修改的内容' }, { status: 400 })
  }

  await prisma.productCategory.update({ where: { id }, data: update as never })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PRODUCT_CATEGORY_UPDATED',
    module: '商品',
    targetType: 'product_category',
    targetId: id,
    detail: { name: existing.name, fields: Object.keys(update) },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}

/**
 * DELETE /api/admin/product-categories/[id] —— 删除自建品类。
 * 仅允许删除自建且没有商品引用的品类，避免历史单据失去分类。
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('product.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params

  const existing = await prisma.productCategory.findUnique({
    where: { id },
    include: { _count: { select: { products: true } } },
  })
  if (!existing) return NextResponse.json({ error: '品类不存在' }, { status: 404 })
  if (existing.isSystem) {
    return NextResponse.json({ error: '系统内置品类不可删除' }, { status: 403 })
  }
  if (existing._count.products > 0) {
    return NextResponse.json(
      { error: `该品类下已有 ${existing._count.products} 个商品，请先转移或删除这些商品` },
      { status: 409 },
    )
  }

  await prisma.productCategory.delete({ where: { id } })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'PRODUCT_CATEGORY_DELETED',
    module: '商品',
    targetType: 'product_category',
    targetId: id,
    detail: { code: existing.code, name: existing.name },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
