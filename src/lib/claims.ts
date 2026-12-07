import type { Prisma } from '@/generated/prisma/client'

import type { AuthContext } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
  applyAccountMovement,
  CLAIM_STATUS_NAMES,
  claimStatus,
  DOCUMENT_TYPE_NAMES,
  parseDateOnly,
  toDateOnly,
  toDateString,
} from '@/lib/finance'
import { nextDocNo } from '@/lib/inventory'
import { dec, toDbAmount } from '@/lib/money'

/** 应收 / 应付。两者结构一致，区别在方向、对方档案与核销时的流水方向。 */
export type ClaimKind = 'RECEIVABLE' | 'PAYABLE'

export class ClaimError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'ClaimError'
    this.status = status
  }
}

export type ClaimRow = {
  id: string
  no: string
  storeId: string
  storeName: string
  partyId: string | null
  partyName: string
  partyPhone: string | null
  sourceType: string
  sourceNo: string | null
  amount: string
  settledAmount: string
  outstanding: string
  status: string
  statusName: string
  dueDate: string | null
  overdue: boolean
  notes: string | null
  createdBy: string | null
  createdAt: string
}

export type ClaimFilters = {
  storeId?: string
  status?: string
  keyword?: string
}

export type CreateClaimInput = {
  storeId: string
  partyId?: string
  partyName: string
  partyPhone?: string
  amount: string
  dueDate?: string
  sourceType?: string
  sourceId?: string
  sourceNo?: string
  notes?: string
}

export type SettleClaimInput = {
  accountId: string
  amount: string
  transactionDate: string
  notes?: string
}

function isReceivable(kind: ClaimKind) {
  return kind === 'RECEIVABLE'
}

function todayDateOnly(): Date {
  return toDateOnly(new Date())
}

function buildRow(params: {
  id: string
  no: string
  storeId: string
  storeName: string
  partyId: string | null
  partyName: string
  partyPhone: string | null
  sourceType: string
  sourceNo: string | null
  amount: string
  settled: string
  status: string
  dueDate: Date | null
  notes: string | null
  createdBy: string | null
  createdAt: Date
}): ClaimRow {
  const amount = dec(params.amount)
  const settled = dec(params.settled)
  const outstanding = amount.minus(settled)
  const due = params.dueDate
  const open = params.status === 'OPEN' || params.status === 'PARTIAL'
  return {
    id: params.id,
    no: params.no,
    storeId: params.storeId,
    storeName: params.storeName,
    partyId: params.partyId,
    partyName: params.partyName,
    partyPhone: params.partyPhone,
    sourceType: params.sourceType,
    sourceNo: params.sourceNo,
    amount: toDbAmount(amount),
    settledAmount: toDbAmount(settled),
    outstanding: toDbAmount(outstanding),
    status: params.status,
    statusName: CLAIM_STATUS_NAMES[params.status] ?? params.status,
    dueDate: toDateString(due),
    overdue: open && !!due && due.getTime() < todayDateOnly().getTime(),
    notes: params.notes,
    createdBy: params.createdBy,
    createdAt: params.createdAt.toISOString(),
  }
}

function baseWhere(ctx: AuthContext, kind: ClaimKind, f: ClaimFilters): Record<string, unknown> {
  const where: Record<string, unknown> = ctx.isSuperAdmin || ctx.storeIds === null
    ? {}
    : { storeId: { in: ctx.storeIds } }
  if (f.storeId) where.storeId = f.storeId
  if (f.status) where.status = f.status
  if (f.keyword) {
    where.OR = [
      { partyName: { contains: f.keyword, mode: 'insensitive' } },
      isReceivable(kind)
        ? { receivableNo: { contains: f.keyword, mode: 'insensitive' } }
        : { payableNo: { contains: f.keyword, mode: 'insensitive' } },
    ]
  }
  return where
}

export async function listClaims(
  ctx: AuthContext,
  kind: ClaimKind,
  f: ClaimFilters,
): Promise<{ rows: ClaimRow[]; summary: { count: number; totalAmount: string; settledAmount: string; outstanding: string } }> {
  const where = baseWhere(ctx, kind, f)

  const rows = isReceivable(kind)
    ? (
        await prisma.receivable.findMany({
          where: where as never,
          include: { store: { select: { name: true } } },
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 300,
        })
      ).map((r) =>
        buildRow({
          id: r.id,
          no: r.receivableNo,
          storeId: r.storeId,
          storeName: r.store.name,
          partyId: r.customerId,
          partyName: r.partyName,
          partyPhone: r.partyPhone,
          sourceType: r.sourceType,
          sourceNo: r.sourceNo,
          amount: r.amount.toString(),
          settled: r.receivedAmount.toString(),
          status: r.status,
          dueDate: r.dueDate,
          notes: r.notes,
          createdBy: r.createdBy,
          createdAt: r.createdAt,
        }),
      )
    : (
        await prisma.payable.findMany({
          where: where as never,
          include: { store: { select: { name: true } } },
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 300,
        })
      ).map((p) =>
        buildRow({
          id: p.id,
          no: p.payableNo,
          storeId: p.storeId,
          storeName: p.store.name,
          partyId: p.supplierId,
          partyName: p.partyName,
          partyPhone: p.partyPhone,
          sourceType: p.sourceType,
          sourceNo: p.sourceNo,
          amount: p.amount.toString(),
          settled: p.paidAmount.toString(),
          status: p.status,
          dueDate: p.dueDate,
          notes: p.notes,
          createdBy: p.createdBy,
          createdAt: p.createdAt,
        }),
      )

  // 汇总只统计未取消的单据
  let totalAmount = dec(0)
  let settledAmount = dec(0)
  for (const r of rows) {
    if (r.status === 'CANCELLED') continue
    totalAmount = totalAmount.plus(dec(r.amount))
    settledAmount = settledAmount.plus(dec(r.settledAmount))
  }

  return {
    rows,
    summary: {
      count: rows.length,
      totalAmount: toDbAmount(totalAmount),
      settledAmount: toDbAmount(settledAmount),
      outstanding: toDbAmount(totalAmount.minus(settledAmount)),
    },
  }
}

export async function createClaim(
  ctx: AuthContext,
  kind: ClaimKind,
  input: CreateClaimInput,
): Promise<{ id: string; no: string }> {
  const amount = dec(input.amount)
  if (amount.lte(0)) throw new ClaimError('金额必须大于 0')

  const dueDate = input.dueDate ? parseDateOnly(input.dueDate) : null
  if (input.dueDate && !dueDate) throw new ClaimError('到期日格式错误')

  // 对方档案必须属于该门店
  if (input.partyId) {
    if (isReceivable(kind)) {
      const c = await prisma.customer.findUnique({ where: { id: input.partyId } })
      if (!c || c.storeId !== input.storeId) throw new ClaimError('客户不存在或不属于该门店')
    } else {
      const s = await prisma.supplier.findUnique({ where: { id: input.partyId } })
      if (!s || s.storeId !== input.storeId) throw new ClaimError('供应商不存在或不属于该门店')
    }
  }

  let id = ''
  let no = ''
  await prisma.$transaction(async (tx) => {
    no = await nextDocNo(tx, isReceivable(kind) ? 'YS' : 'YF')
    if (isReceivable(kind)) {
      const r = await tx.receivable.create({
        data: {
          receivableNo: no,
          storeId: input.storeId,
          customerId: input.partyId ?? null,
          partyName: input.partyName,
          partyPhone: input.partyPhone || null,
          sourceType: input.sourceType || 'MANUAL',
          sourceId: input.sourceId || null,
          sourceNo: input.sourceNo || null,
          amount: toDbAmount(amount),
          receivedAmount: '0.00',
          status: 'OPEN',
          dueDate,
          notes: input.notes || null,
          createdBy: ctx.username,
        },
      })
      id = r.id
    } else {
      const p = await tx.payable.create({
        data: {
          payableNo: no,
          storeId: input.storeId,
          supplierId: input.partyId ?? null,
          partyName: input.partyName,
          partyPhone: input.partyPhone || null,
          sourceType: input.sourceType || 'MANUAL',
          sourceId: input.sourceId || null,
          sourceNo: input.sourceNo || null,
          amount: toDbAmount(amount),
          paidAmount: '0.00',
          status: 'OPEN',
          dueDate,
          notes: input.notes || null,
          createdBy: ctx.username,
        },
      })
      id = p.id
    }
  })

  return { id, no }
}

/** 核销：收（付）款写财务流水，同时推进应收（应付）已结金额与状态。整笔事务。 */
export async function settleClaim(
  ctx: AuthContext,
  kind: ClaimKind,
  id: string,
  input: SettleClaimInput,
): Promise<{
  id: string
  no: string
  status: string
  settledAmount: string
  outstanding: string
  transactionId: string
  balanceAfter: string
}> {
  const payAmount = dec(input.amount)
  if (payAmount.lte(0)) throw new ClaimError('金额必须大于 0')

  const transactionDate = parseDateOnly(input.transactionDate)
  if (!transactionDate) throw new ClaimError('业务日期格式错误')

  const account = await prisma.financeAccount.findUnique({ where: { id: input.accountId } })
  if (!account) throw new ClaimError('资金账户不存在')

  let result: {
    id: string
    no: string
    status: string
    settledAmount: string
    outstanding: string
    transactionId: string
    balanceAfter: string
  } | null = null

  await prisma.$transaction(async (tx) => {
    // 行锁，防止并发核销超额
    const locked = isReceivable(kind)
      ? await tx.$queryRaw<
          { id: string; no: string; store_id: string; party_name: string; amount: string; settled: string; status: string }[]
        >`
          SELECT id, receivable_no AS no, store_id::text AS store_id, party_name,
                 amount::text AS amount, received_amount::text AS settled, status
          FROM receivables WHERE id = ${id}::uuid FOR UPDATE
        `
      : await tx.$queryRaw<
          { id: string; no: string; store_id: string; party_name: string; amount: string; settled: string; status: string }[]
        >`
          SELECT id, payable_no AS no, store_id::text AS store_id, party_name,
                 amount::text AS amount, paid_amount::text AS settled, status
          FROM payables WHERE id = ${id}::uuid FOR UPDATE
        `

    const row = locked[0]
    if (!row) throw new ClaimError('单据不存在', 404)
    if (!ctx.isSuperAdmin && ctx.storeIds !== null && !ctx.storeIds.includes(row.store_id)) {
      throw new ClaimError('无权操作该门店单据', 403)
    }
    if (row.status === 'CANCELLED') throw new ClaimError('单据已取消，不能核销', 409)
    if (row.status === 'SETTLED') throw new ClaimError('单据已结清，无需再核销', 409)
    if (account.storeId !== row.store_id) throw new ClaimError('资金账户不属于该门店')

    const total = dec(row.amount)
    const settledBefore = dec(row.settled)
    const remaining = total.minus(settledBefore)
    if (payAmount.gt(remaining)) {
      throw new ClaimError(`核销金额 ${toDbAmount(payAmount)} 超过未结金额 ${toDbAmount(remaining)}`)
    }

    const movement = await applyAccountMovement(tx, {
      storeId: row.store_id,
      accountId: account.id,
      direction: isReceivable(kind) ? 'IN' : 'OUT',
      amount: toDbAmount(payAmount),
      category: isReceivable(kind) ? 'RECEIVABLE_RECEIPT' : 'PAYABLE_PAYMENT',
      documentType: isReceivable(kind) ? 'RECEIVABLE' : 'PAYABLE',
      documentId: row.id,
      documentNo: row.no,
      transactionDate,
      counterparty: row.party_name,
      receivableId: isReceivable(kind) ? row.id : null,
      payableId: isReceivable(kind) ? null : row.id,
      notes: input.notes || (isReceivable(kind) ? '应收收款核销' : '应付付款核销'),
      operator: ctx.username,
      operatorId: ctx.userId,
    })

    const settledAfter = settledBefore.plus(payAmount)
    const status = claimStatus(total, settledAfter)

    if (isReceivable(kind)) {
      await tx.receivable.update({
        where: { id: row.id },
        data: { receivedAmount: toDbAmount(settledAfter), status },
      })
    } else {
      await tx.payable.update({
        where: { id: row.id },
        data: { paidAmount: toDbAmount(settledAfter), status },
      })
    }

    result = {
      id: row.id,
      no: row.no,
      status,
      settledAmount: toDbAmount(settledAfter),
      outstanding: toDbAmount(total.minus(settledAfter)),
      transactionId: movement.transactionId,
      balanceAfter: movement.balanceAfter,
    }
  })

  if (!result) throw new ClaimError('核销失败', 500)
  return result
}

/** 取消：仅允许未发生任何收（付）款的单据取消，历史流水保持不变。 */
export async function cancelClaim(
  ctx: AuthContext,
  kind: ClaimKind,
  id: string,
): Promise<{ id: string; no: string }> {
  const row = isReceivable(kind)
    ? await prisma.receivable.findUnique({ where: { id } })
    : await prisma.payable.findUnique({ where: { id } })
  if (!row) throw new ClaimError('单据不存在', 404)
  if (!ctx.isSuperAdmin && ctx.storeIds !== null && !ctx.storeIds.includes(row.storeId)) {
    throw new ClaimError('无权操作该门店单据', 403)
  }

  const settled = dec(
    (isReceivable(kind)
      ? (row as { receivedAmount: Prisma.Decimal }).receivedAmount
      : (row as { paidAmount: Prisma.Decimal }).paidAmount
    ).toString(),
  )
  if (settled.gt(0)) {
    throw new ClaimError('已有收（付）款记录，不能取消；请用反向收支冲抵', 409)
  }
  if (row.status === 'CANCELLED') throw new ClaimError('单据已取消', 409)

  const no = isReceivable(kind)
    ? (row as { receivableNo: string }).receivableNo
    : (row as { payableNo: string }).payableNo

  if (isReceivable(kind)) {
    await prisma.receivable.update({ where: { id }, data: { status: 'CANCELLED' } })
  } else {
    await prisma.payable.update({ where: { id }, data: { status: 'CANCELLED' } })
  }

  return { id, no }
}

/** 单据详情 + 核销流水。 */
export async function getClaim(
  ctx: AuthContext,
  kind: ClaimKind,
  id: string,
): Promise<{ claim: ClaimRow; transactions: { id: string; direction: string; amount: string; balanceAfter: string; transactionDate: string | null; accountName: string; documentTypeName: string; notes: string | null; operator: string; createdAt: string }[] }> {
  const where: Record<string, unknown> = { id }
  if (!ctx.isSuperAdmin && ctx.storeIds !== null) where.storeId = { in: ctx.storeIds }

  const transactions = await prisma.financeTransaction.findMany({
    where: isReceivable(kind) ? { receivableId: id } : { payableId: id },
    include: { account: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  })

  const row = isReceivable(kind)
    ? await prisma.receivable.findFirst({
        where: where as never,
        include: { store: { select: { name: true } } },
      })
    : await prisma.payable.findFirst({
        where: where as never,
        include: { store: { select: { name: true } } },
      })

  if (!row) throw new ClaimError('单据不存在', 404)

  const claim = isReceivable(kind)
    ? buildRow({
        id: row.id,
        no: (row as { receivableNo: string }).receivableNo,
        storeId: row.storeId,
        storeName: row.store.name,
        partyId: (row as { customerId: string | null }).customerId,
        partyName: row.partyName,
        partyPhone: row.partyPhone,
        sourceType: row.sourceType,
        sourceNo: row.sourceNo,
        amount: row.amount.toString(),
        settled: (row as { receivedAmount: Prisma.Decimal }).receivedAmount.toString(),
        status: row.status,
        dueDate: row.dueDate,
        notes: row.notes,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
      })
    : buildRow({
        id: row.id,
        no: (row as { payableNo: string }).payableNo,
        storeId: row.storeId,
        storeName: row.store.name,
        partyId: (row as { supplierId: string | null }).supplierId,
        partyName: row.partyName,
        partyPhone: row.partyPhone,
        sourceType: row.sourceType,
        sourceNo: row.sourceNo,
        amount: row.amount.toString(),
        settled: (row as { paidAmount: Prisma.Decimal }).paidAmount.toString(),
        status: row.status,
        dueDate: row.dueDate,
        notes: row.notes,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
      })

  return {
    claim,
    transactions: transactions.map((t) => ({
      id: t.id,
      direction: t.direction,
      amount: t.amount.toFixed(2),
      balanceAfter: t.balanceAfter.toFixed(2),
      transactionDate: toDateString(t.transactionDate),
      accountName: t.account.name,
      documentTypeName: DOCUMENT_TYPE_NAMES[t.documentType] ?? t.documentType,
      notes: t.notes,
      operator: t.operator,
      createdAt: t.createdAt.toISOString(),
    })),
  }
}
