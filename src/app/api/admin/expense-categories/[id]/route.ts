import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  name: z.string().trim().min(1, '请填写分类名称').max(50).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
})

/** 分类编码与方向不可修改（历史流水已引用），只允许改名称、排序、启停。 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: '分类不存在' }, { status: 404 })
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
  const data = parsed.data

  const category = await prisma.expenseCategory.findUnique({ where: { id } })
  if (!category) return NextResponse.json({ error: '分类不存在' }, { status: 404 })

  if (category.isSystem && data.isActive === false) {
    return NextResponse.json({ error: '系统内置分类不能停用' }, { status: 409 })
  }

  const updated = await prisma.expenseCategory.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'EXPENSE_CATEGORY_UPDATED',
    module: '财务',
    targetType: 'expense_category',
    targetId: id,
    detail: { code: updated.code, name: updated.name, isActive: updated.isActive },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({
    ok: true,
    category: {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      direction: updated.direction,
      isActive: updated.isActive,
      sortOrder: updated.sortOrder,
    },
  })
}
