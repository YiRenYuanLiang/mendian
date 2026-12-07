import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  shortName: z.string().trim().max(50).nullable().optional(),
  managerId: z.string().uuid().nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
})

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, '门店编码至少 2 位')
    .max(10, '门店编码最多 10 位')
    .regex(/^[A-Za-z0-9]+$/, '门店编码只能包含字母与数字'),
  name: z.string().trim().min(1, '请填写门店名称').max(50, '门店名称最多 50 字'),
  shortName: z.string().trim().max(50, '简称最多 50 字').nullable().optional(),
  type: z.enum(['HEADQUARTERS', 'BRANCH']).default('BRANCH'),
  managerId: z.string().uuid('负责人不正确').nullable().optional(),
  phone: z.string().trim().max(20, '联系电话最多 20 位').nullable().optional(),
  address: z.string().trim().max(200, '地址最多 200 字').nullable().optional(),
  createDefaultAccounts: z.boolean().default(true),
})

/** 新门店的预置收款账户，与 prisma/seed.ts 保持一致（余额一律为 0）。 */
const DEFAULT_ACCOUNTS = [
  { type: 'CASH', name: '现金' },
  { type: 'WECHAT', name: '微信收款' },
  { type: 'ALIPAY', name: '支付宝收款' },
  { type: 'BANK', name: '银行卡' },
] as const

/** 门店列表。超级管理员看全部；普通用户仅看授权门店。 */
export async function GET() {
  const auth = await requireApiAuth('store.read')
  if (!auth.ok) return auth.response

  const where = auth.ctx.isSuperAdmin
    ? {}
    : { id: { in: auth.ctx.storeIds ?? [] } }

  const stores = await prisma.store.findMany({
    where,
    include: {
      manager: { select: { id: true, displayName: true } },
      _count: { select: { userStoreAccess: true } },
    },
    orderBy: { sortOrder: 'asc' },
  })

  return NextResponse.json({
    stores: stores.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      shortName: s.shortName,
      type: s.type,
      status: s.status,
      manager: s.manager,
      userCount: s._count.userStoreAccess,
      phone: s.phone,
      address: s.address,
    })),
  })
}

/** 更新门店档案（负责人、状态、联系方式）。编码与类型不允许随意改。 */
export async function PATCH(request: NextRequest) {
  const auth = await requireApiAuth('store.write')
  if (!auth.ok) return auth.response
  if (!auth.ctx.isSuperAdmin) {
    return NextResponse.json({ error: '仅系统管理员可修改门店' }, { status: 403 })
  }

  const url = new URL(request.url)
  const id = url.searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少门店 ID' }, { status: 400 })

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

  const store = await prisma.store.update({
    where: { id },
    data: parsed.data,
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'STORE_UPDATED',
    module: '权限',
    targetType: 'store',
    targetId: id,
    detail: parsed.data as Record<string, unknown>,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, store: { id: store.id, name: store.name } })
}

/**
 * 新增门店。仅系统管理员可操作。
 * 编码唯一且创建后不可修改；默认在同一个事务内预置 4 个收款账户，
 * 否则新门店开单收款时没有账户可选。
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('store.write')
  if (!auth.ok) return auth.response
  if (!auth.ctx.isSuperAdmin) {
    return NextResponse.json({ error: '仅系统管理员可新增门店' }, { status: 403 })
  }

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
  const code = data.code.toUpperCase()

  const dup = await prisma.store.findUnique({ where: { code }, select: { id: true } })
  if (dup) {
    return NextResponse.json({ error: `门店编码 ${code} 已存在` }, { status: 409 })
  }

  if (data.managerId) {
    const manager = await prisma.user.findUnique({
      where: { id: data.managerId },
      select: { id: true, status: true },
    })
    if (!manager || manager.status !== 'ACTIVE') {
      return NextResponse.json({ error: '负责人不存在或已停用' }, { status: 400 })
    }
  }

  const agg = await prisma.store.aggregate({ _max: { sortOrder: true } })
  const sortOrder = (agg._max.sortOrder ?? 0) + 1

  try {
    const store = await prisma.$transaction(async (tx) => {
      const created = await tx.store.create({
        data: {
          code,
          name: data.name,
          shortName: data.shortName ?? null,
          type: data.type,
          status: 'ACTIVE',
          managerId: data.managerId ?? null,
          phone: data.phone ?? null,
          address: data.address ?? null,
          sortOrder,
        },
      })
      if (data.createDefaultAccounts) {
        await tx.financeAccount.createMany({
          data: DEFAULT_ACCOUNTS.map((a) => ({
            storeId: created.id,
            name: a.name,
            type: a.type,
            balance: '0.00',
          })),
        })
      }
      return created
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'STORE_CREATED',
      module: '权限',
      targetType: 'store',
      targetId: store.id,
      detail: {
        code: store.code,
        name: store.name,
        type: store.type,
        defaultAccounts: data.createDefaultAccounts ? DEFAULT_ACCOUNTS.map((a) => a.type) : [],
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json(
      { ok: true, store: { id: store.id, code: store.code, name: store.name } },
      { status: 201 },
    )
  } catch (e) {
    // 并发下同一编码可能同时通过查重，由数据库唯一约束兜底
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return NextResponse.json({ error: `门店编码 ${code} 已存在` }, { status: 409 })
    }
    throw e
  }
}
