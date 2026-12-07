import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  cancelClaim,
  ClaimError,
  createClaim,
  getClaim,
  listClaims,
  settleClaim,
  type ClaimKind,
} from '@/lib/claims'
import { InsufficientBalanceError } from '@/lib/finance'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  partyId: z.string().uuid().optional(),
  partyName: z.string().trim().min(1, '请填写对方名称').max(100),
  partyPhone: z.string().trim().max(30).optional(),
  amount: amountSchema,
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '到期日格式错误').optional(),
  sourceType: z.string().trim().max(30).optional(),
  sourceId: z.string().trim().max(100).optional(),
  sourceNo: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
})

const settleSchema = z.object({
  accountId: z.string().uuid('请选择资金账户'),
  amount: amountSchema,
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择业务日期'),
  notes: z.string().trim().max(300).optional(),
})

function kindLabel(kind: ClaimKind) {
  return kind === 'RECEIVABLE' ? '应收' : '应付'
}

function errorResponse(err: unknown) {
  if (err instanceof ClaimError) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  if (err instanceof InsufficientBalanceError) {
    return NextResponse.json({ error: err.message }, { status: 409 })
  }
  return NextResponse.json(
    { error: err instanceof Error ? err.message : '操作失败' },
    { status: 500 },
  )
}

async function readBody(request: NextRequest): Promise<unknown | NextResponse> {
  try {
    return await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
}

export async function handleListClaims(kind: ClaimKind, request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const storeId = url.searchParams.get('storeId') || undefined
  const status = url.searchParams.get('status') || undefined
  const keyword = url.searchParams.get('keyword')?.trim() || undefined

  if (storeId && !assertStoreAccess(auth.ctx.storeIds, storeId)) {
    return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
  }

  try {
    const { rows, summary } = await listClaims(auth.ctx, kind, { storeId, status, keyword })
    return NextResponse.json({ claims: rows, summary })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function handleCreateClaim(kind: ClaimKind, request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response

  const body = await readBody(request)
  if (body instanceof NextResponse) return body
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店建单' }, { status: 403 })
  }

  const store = await prisma.store.findUnique({ where: { id: data.storeId } })
  if (!store || store.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  try {
    const created = await createClaim(auth.ctx, kind, data)
    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: kind === 'RECEIVABLE' ? 'RECEIVABLE_CREATED' : 'PAYABLE_CREATED',
      module: '财务',
      targetType: kind === 'RECEIVABLE' ? 'receivable' : 'payable',
      targetId: created.id,
      detail: {
        no: created.no,
        storeId: data.storeId,
        partyName: data.partyName,
        amount: data.amount,
        dueDate: data.dueDate ?? null,
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })
    return NextResponse.json({ ok: true, id: created.id, no: created.no }, { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function handleGetClaim(kind: ClaimKind, id: string) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: '单据不存在' }, { status: 404 })
  }
  try {
    const detail = await getClaim(auth.ctx, kind, id)
    return NextResponse.json(detail)
  } catch (err) {
    return errorResponse(err)
  }
}

export async function handleCancelClaim(kind: ClaimKind, id: string, request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: '单据不存在' }, { status: 404 })
  }
  try {
    const result = await cancelClaim(auth.ctx, kind, id)
    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: kind === 'RECEIVABLE' ? 'RECEIVABLE_CANCELLED' : 'PAYABLE_CANCELLED',
      module: '财务',
      targetType: kind === 'RECEIVABLE' ? 'receivable' : 'payable',
      targetId: id,
      detail: { no: result.no },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })
    return NextResponse.json({ ok: true, id: result.id, no: result.no })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function handleSettleClaim(kind: ClaimKind, id: string, request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
  if (!auth.ok) return auth.response
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: '单据不存在' }, { status: 404 })
  }

  const body = await readBody(request)
  if (body instanceof NextResponse) return body
  const parsed = settleSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  try {
    const result = await settleClaim(auth.ctx, kind, id, data)
    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: kind === 'RECEIVABLE' ? 'RECEIVABLE_SETTLED' : 'PAYABLE_SETTLED',
      module: '财务',
      targetType: kind === 'RECEIVABLE' ? 'receivable' : 'payable',
      targetId: id,
      detail: {
        no: result.no,
        kind: kindLabel(kind),
        amount: data.amount,
        accountId: data.accountId,
        status: result.status,
        outstanding: result.outstanding,
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return errorResponse(err)
  }
}
