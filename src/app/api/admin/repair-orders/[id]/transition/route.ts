import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dec, toDbAmount } from '@/lib/money'
import {
  canTransition,
  REPAIR_STATUS_NAMES,
  requiresPayment,
  requiresParts,
} from '@/lib/repair'
import { cancelRepair, completeRepair, deliverRepair, resolveTechnician } from '@/lib/repair-flow'
import { PAYMENT_METHODS } from '@/lib/sales'

export const dynamic = 'force-dynamic'

const METHOD_CODES = PAYMENT_METHODS.map((m) => m.code) as [string, ...string[]]

const partSchema = z.object({
  productId: z.string().uuid('请选择配件'),
  quantity: z.coerce.number().int().min(1, '数量至少 1').max(999),
  unitPrice: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, '配件单价格式错误'),
  notes: z.string().trim().max(200).optional(),
})

const transitionSchema = z.object({
  to: z.enum(['COMPLETED', 'DELIVERED', 'CANCELLED']),
  technicianId: z.string().uuid().optional().nullable(),
  diagnosis: z.string().trim().max(500).optional(),
  repairResult: z.string().trim().max(500).optional(),
  laborAmount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
    .optional(),
  /** 完工时重报用料清单：会替换接单时的预估用料。 */
  parts: z.array(partSchema).max(20).optional(),
  paidAmount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, '金额格式应为两位小数以内')
    .optional(),
  payMethod: z.enum(METHOD_CODES).optional().nullable(),
  warrantyDays: z.coerce.number().int().min(0).max(3650).optional(),
  notes: z.string().trim().max(300).optional(),
  cancelReason: z.string().trim().max(300).optional(),
})

/**
 * POST /api/admin/repair-orders/[id]/transition —— 工单状态流转。
 *
 * 各阶段副作用（全部同事务，失败整体回滚）：
 * - COMPLETED：必须指定维修师傅；替换用料清单并从库存出库（REPAIR_OUT），回写配件成本与毛利
 * - DELIVERED：收款入账（REPAIR_INCOME）+ 计提维修师傅提成 + 计算保修到期日
 * - CANCELLED：已出库的配件原路退回库存（REPAIR_RETURN），冲销提成
 *
 * 「维修中」已并入「已接单」，新工单不会再进入该状态；历史工单仍可完工或取消。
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
  const parsed = transitionSchema.safeParse(body)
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

      if (order.status === data.to) {
        throw new Error(`工单已经是「${REPAIR_STATUS_NAMES[data.to]}」状态`)
      }
      if (!canTransition(order.status, data.to)) {
        throw new Error(
          `不能从「${REPAIR_STATUS_NAMES[order.status] ?? order.status}」流转到「${
            REPAIR_STATUS_NAMES[data.to] ?? data.to
          }」`,
        )
      }

      const operator = { username: auth.ctx.username, userId: auth.ctx.userId }
      const update: Record<string, unknown> = { status: data.to }
      let commissionAmount = dec(0)

      if (data.diagnosis !== undefined) update.diagnosis = data.diagnosis || null

      // ---------- 完工：指定师傅 + 替换用料并出库 ----------
      if (requiresParts(data.to)) {
        update.technicianId = await resolveTechnician(tx, order, data.technicianId)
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
      }

      // ---------- 取机：收款 + 提成 ----------
      if (requiresPayment(data.to)) {
        const delivered = await deliverRepair(
          tx,
          order,
          {
            paidAmount: data.paidAmount,
            payMethod: data.payMethod,
            warrantyDays: data.warrantyDays,
          },
          {
            partsCost: dec(order.partsCost.toString()),
            technicianId: order.technicianId,
          },
          operator,
        )
        Object.assign(update, delivered.update)
        commissionAmount = delivered.commissionAmount
      }

      // ---------- 取消：退回已出库配件、冲销提成 ----------
      if (data.to === 'CANCELLED') {
        Object.assign(update, await cancelRepair(tx, order, data.cancelReason, operator))
      }

      if (data.notes !== undefined) update.notes = data.notes || null

      await tx.repairOrder.update({ where: { id: order.id }, data: update as never })

      return {
        orderNo: order.orderNo,
        from: order.status,
        to: data.to,
        commissionAmount: toDbAmount(commissionAmount),
      }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'REPAIR_ORDER_TRANSITIONED',
      module: '维修',
      targetType: 'repair_order',
      targetId: id,
      detail: result,
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    const message = err instanceof Error ? err.message : '流转失败，事务已回滚'
    const status = message === '工单不存在' ? 404 : message.startsWith('无权') ? 403 : 400
    return NextResponse.json({ error: message }, { status })
  }
}
