import { Prisma } from '@/generated/prisma/client'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { amountSchema, assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { assertImeisAvailable, ImeiValidationError } from '@/lib/imei'
import { applyMovement, InsufficientStockError, nextDocNo } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

const scanInSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  productId: z.string().uuid('请选择商品'),
  /** 本次入库单价（采购成本），写入设备档案与库存流水。 */
  unitCost: amountSchema,
  imeis: z.array(z.string().min(1)).min(1, '请至少扫描一个 IMEI').max(200, '一次最多入库 200 台'),
  grade: z.string().trim().max(30).optional(),
  notes: z.string().trim().max(200).optional(),
})

/**
 * 扫码快速入库：不走采购单，直接按商品 + IMEI 批量建档入库。
 * 每台设备各写一条库存流水，单号前缀 RK，documentType 为 MANUAL。
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('inventory.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = scanInSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店入库' }, { status: 403 })
  }

  const product = await prisma.product.findUnique({ where: { id: data.productId } })
  if (!product || product.storeId !== data.storeId) {
    return NextResponse.json({ error: '商品不存在或不属于该门店' }, { status: 400 })
  }
  if (product.status !== 'ACTIVE') {
    return NextResponse.json({ error: `商品「${product.name}」已停用，不能入库` }, { status: 400 })
  }

  let imeis: string[]
  try {
    imeis = await assertImeisAvailable(data.imeis)
  } catch (err) {
    if (err instanceof ImeiValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const docNo = await nextDocNo(tx, 'RK')

      for (const imei of imeis) {
        const serial = await tx.productSerialNumber.create({
          data: {
            imei,
            productId: data.productId,
            storeId: data.storeId,
            status: 'IN_STOCK',
            grade: data.grade || null,
            purchaseCost: data.unitCost,
            notes: data.notes || null,
            createdBy: auth.ctx.username,
          },
        })

        await applyMovement(tx, {
          storeId: data.storeId,
          productId: data.productId,
          quantity: 1,
          unitCost: data.unitCost,
          type: 'PURCHASE_IN',
          documentType: 'MANUAL',
          documentId: docNo,
          documentNo: docNo,
          serialNumberId: serial.id,
          reason: data.notes || '扫码入库',
          operator: auth.ctx.username,
          operatorId: auth.ctx.userId,
        })
      }

      return { docNo, count: imeis.length }
    })

    await writeAudit({
      userId: auth.ctx.userId,
      username: auth.ctx.username,
      action: 'SCAN_IN',
      module: '库存',
      targetType: 'scan_in',
      targetId: result.docNo,
      detail: {
        docNo: result.docNo,
        storeId: data.storeId,
        productId: data.productId,
        productSku: product.sku,
        count: result.count,
        unitCost: data.unitCost,
      },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, ...result }, { status: 201 })
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return NextResponse.json({ error: 'IMEI 已存在，不能重复入库' }, { status: 409 })
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '入库失败，事务已回滚' },
      { status: 500 },
    )
  }
}
