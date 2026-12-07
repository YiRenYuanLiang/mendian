import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import { REPAIR_STATUS_NAMES } from '@/lib/repair'
import { completeRepair, deliverRepair, resolveTechnician } from '@/lib/repair-flow'
import { PAYMENT_METHODS } from '@/lib/sales'

export const dynamic = 'force-dynamic'

const METHOD_CODES = PAYMENT_METHODS.map((m) => m.code) as [string, ...string[]]

const partSchema = z.object({
  productId: z.string().uuid('请选择配件'),
  quantity: z.coerce.number().int().min(1, '数量至少 1').max(999),
  unitPrice: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, '配件单价格式错误'),
  notes: z.string().trim().max(200).optional(),
})

const quickFinishSchema = z.object({
  technicianId: z.string().uuid().optional().nullable(),
  diagnosis: z.string().trim().max(500).optional(),
  repairResult: z.string().trim().max(500).optional(),
  laborAmount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
    .optional(),
  /** 用料清单：会替换接单时的预估用料。 */
  parts: z.array(partSchema).max(20).optional(),
  paidAmount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
    .optional(),
  payMethod: z.enum(METHOD_CODES).optional().nullable(),
  warrantyDays: z.coerce.number().int().min(0).max(3650).optional(),
  notes: z.string().trim().max(300).optional(),
})

/** 允许一键结单的起始状态：已接单直接跳到已取机；已完工只差收款。IN_REPAIR 是历史数据出口。 */
const QUICK_FROM = ['RECEIVED', 'IN_REPAIR', 'COMPLETED']

/**
 * POST /api/admin/repair-orders/[id]/quick-finish —— 一键结单。
 *
 * 把「完工 → 取机」压成一次提交，副作用与逐段流转完全一致：
 * - 配件按本次报料出库（REPAIR_OUT），回写成本与毛利
 * - 收款入账（REPAIR_INCOME），按维修规则给师傅计提成
 * - 计算保修到期日
 * 全部同事务，任一步失败整体回滚。
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth('repair.write')
  if (!auth.ok) return auth.response

  const { id } = await context.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = quickFinishSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? '参数错误' },
      { status: 400 },
    )
  }
  const data = parsed.data

  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.repairOrder.findUnique({
        where: { id },
        include: { parts: true },
      })
      if (!order) throw new Error('工单不存在')

      if (!assertStoreAccess(auth.ctx.storeIds, order.storeId)) {
        throw new Error('无权操作该门店的工单')
      }
      if (!QUICK_FROM.includes(order.status)) {
        throw new Error(
          `「${REPAIR_STATUS_NAMES[order.status] ?? order.status}」的工单不能再结单`,
        )
      }

      const operator = { username: auth.ctx.username, userId: auth.ctx.userId }
      const update: Record<string, unknown> = { status: 'DELIVERED' }
      let technicianId = order.technicianId
      let partsCost = dec(order.partsCost.toString())
      /** 未填实收时按报价收；本次刚出库的话要用新报价，不能读工单上的旧报价。 */
      let quotedText: string | undefined

      // 还没完工的工单：先派师傅、出库用料
      if (order.status !== 'COMPLETED') {
        const nextTech = await resolveTechnician(tx, order, data.technicianId)
        technicianId = nextTech
        update.technicianId = nextTech

        const done = await completeRepair(
          tx,
          order,
          {
            parts: data.parts,
            laborAmount: data.laborAmount,
            repairResult: data.repairResult,
          },
          operator,
        )
        Object.assign(update, done.update)
        partsCost = done.partsCost
        quotedText = toDbAmount(done.quoted)
      }

      if (data.diagnosis !== undefined) update.diagnosis = data.diagnosis || null

      const delivered = await deliverRepair(
        tx,
        order,
        {
          paidAmount: data.paidAmount ?? quotedText,
          payMethod: data.payMethod,
          warrantyDays: data.warrantyDays,
          notes: data.notes,
        },
        { partsCost, technicianId },
        operator,
      )
      Object.assign(update, delivered.update)

      await tx.repairOrder.update({ where: { id: order.id }, data: update as never })

      return {
        orderNo: order.orderNo,
        from: order.status,
        to: 'DELIVERED',
        paidAmount: toDbAmount(delivered.paid),
        commissionAmount: toDbAmount(delivered.commissionAmount),
      }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'REPAIR_ORDER_QUICK_FINISHED',
      module: '维修',
      targetType: 'repair_order',
      targetId: id,
      detail: result,
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    const message = err instanceof Error ? err.message : '结单失败，事务已回滚'
    const status = message === '工单不存在' ? 404 : message.startsWith('无权') ? 403 : 400
    return NextResponse.json({ error: message }, { status })
  }
}
