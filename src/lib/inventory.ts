import { Prisma } from '@/generated/prisma/client'

import { prisma } from '@/lib/db'
import { dec, toDbAmount, type Amount } from '@/lib/money'

/** 成本字段统一转 4 位小数字符串（avg_cost / unit_cost 等为 Decimal(18,4)）。 */
function toDbCost(value: Amount): string {
  return value.toDecimalPlaces(4).toFixed(4)
}

/** 单号前缀：CG 采购、RK 扫码入库、DB 调拨、PD 盘点、XS 销售、TH 销售退货、YS 应收、YF 应付、SZ 日常收支、DZ 收银对账、WT 问题单、YY 运营商业务、WX 维修工单。日期格式 YYYYMMDD。 */
export type DocPrefix =
  | 'CG'
  | 'RK'
  | 'DB'
  | 'PD'
  | 'XS'
  | 'TH'
  | 'YS'
  | 'YF'
  /** 以旧换新回收单 */
  | 'HS'
  /** 超权限折扣审批单 */
  | 'SP'
  | 'SZ'
  | 'DZ'
  | 'WT'
  | 'YY'
  | 'WX'

function todayCompact(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/**
 * 生成单号：前缀-YYYYMMDD-3位流水（如 CG-20261205-001）。
 * 用 doc_sequences 表按 key=前缀+日期 原子自增，UPDATE...RETURNING 保证并发不重复。
 * 必须在事务内调用，传入 tx 客户端。
 */
export async function nextDocNo(tx: Prisma.TransactionClient, prefix: DocPrefix): Promise<string> {
  const key = `${prefix}-${todayCompact()}`
  const rows = await tx.$queryRaw<{ next_val: number }[]>`
    INSERT INTO doc_sequences (key, next_val)
    VALUES (${key}, 2)
    ON CONFLICT (key) DO UPDATE SET next_val = doc_sequences.next_val + 1
    RETURNING next_val
  `
  const seq = Number(rows[0]?.next_val ?? 1) - 1
  return `${key}-${String(seq).padStart(3, '0')}`
}

/** 库存变动类型。入库类使 quantity 增加，出库类减少。 */
export type MovementType =
  | 'PURCHASE_IN'
  | 'PURCHASE_RETURN'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'STOCKTAKE_GAIN'
  | 'STOCKTAKE_LOSS'
  | 'SALE_OUT'
  | 'SALE_RETURN'
  | 'REPAIR_OUT'
  | 'REPAIR_RETURN'
  | 'ADJUST'

export type StockMovementInput = {
  storeId: string
  productId: string
  /** 有符号数量：入库为正，出库为负。 */
  quantity: number
  /** 本次变动单价（入库采购价）。出库场景可不传，缺省按变动前移动平均成本结转。 */
  unitCost?: string
  type: MovementType
  documentType: 'PURCHASE_ORDER' | 'INVENTORY_TRANSFER' | 'STOCKTAKING' | 'SALES_ORDER' | 'REPAIR_ORDER' | 'MANUAL'
  documentId: string
  documentNo: string
  serialNumberId?: string | null
  reason?: string | null
  operator: string
  operatorId?: string | null
}

export type MovementResult = {
  beforeQty: number
  afterQty: number
  avgCost: string
  amount: string
}

/** 库存不足错误（出库量超过可用库存）。 */
export class InsufficientStockError extends Error {
  constructor(productId: string, available: number, requested: number) {
    super(`库存不足：商品 ${productId} 可用 ${available}，本次需出库 ${requested}`)
    this.name = 'InsufficientStockError'
  }
}

/**
 * 应用一次库存变动：更新库存台账（移动加权平均成本）+ 写入一条不可变流水。
 * 必须在 prisma.$transaction 内调用；对 inventory 行加 FOR UPDATE 行锁防并发。
 *
 * 移动加权平均：
 *   入库：newAvg = (beforeQty*beforeAvg + qty*unitCost) / (beforeQty+qty)
 *   出库：newAvg 不变（按变动前平均成本结转），库存为 0 时平均成本归零
 */
export async function applyMovement(
  tx: Prisma.TransactionClient,
  input: StockMovementInput,
): Promise<MovementResult> {
  if (!Number.isInteger(input.quantity) || input.quantity === 0) {
    throw new Error('库存变动数量必须是非零整数')
  }

  // 1. 确保库存行存在并对它加行锁（同一事务内串行化该 SKU 的变动）
  await tx.$executeRaw`
    INSERT INTO inventory (id, store_id, product_id, quantity, locked_quantity, avg_cost, total_cost, created_at, updated_at)
    VALUES (gen_random_uuid(), ${input.storeId}::uuid, ${input.productId}::uuid, 0, 0, 0, 0, now(), now())
    ON CONFLICT (store_id, product_id) DO NOTHING
  `
  const locked = await tx.$queryRaw<{ quantity: number; avg_cost: Prisma.Decimal }[]>`
    SELECT quantity, avg_cost FROM inventory
    WHERE store_id = ${input.storeId}::uuid AND product_id = ${input.productId}::uuid
    FOR UPDATE
  `
  const row = locked[0]
  if (!row) throw new Error('库存行初始化失败')
  const beforeQty = Number(row.quantity)
  const beforeCost = dec(row.avg_cost.toString())
  const available = beforeQty

  if (input.quantity < 0 && Math.abs(input.quantity) > available) {
    throw new InsufficientStockError(input.productId, available, Math.abs(input.quantity))
  }

  const qty = dec(input.quantity)
  const ucost = input.unitCost === undefined ? beforeCost : dec(input.unitCost)
  const afterQty = beforeQty + input.quantity

  let afterCost
  if (input.quantity > 0) {
    // 入库：移动加权平均
    const totalBefore = dec(beforeQty).times(beforeCost)
    const totalIn = qty.times(ucost)
    afterCost = totalBefore.plus(totalIn).div(dec(afterQty))
  } else {
    // 出库：平均成本不变；清零时归零
    afterCost = afterQty === 0 ? dec(0) : beforeCost
  }

  const totalCost = dec(afterQty).times(afterCost)
  const amount = qty.abs().times(ucost)

  await tx.inventory.update({
    where: { storeId_productId: { storeId: input.storeId, productId: input.productId } },
    data: {
      quantity: afterQty,
      avgCost: toDbCost(afterCost),
      totalCost: toDbAmount(totalCost),
    },
  })

  await tx.inventoryTransaction.create({
    data: {
      storeId: input.storeId,
      productId: input.productId,
      serialNumberId: input.serialNumberId ?? null,
      type: input.type,
      quantity: input.quantity,
      beforeQty,
      afterQty,
      unitCost: toDbCost(ucost),
      beforeCost: toDbCost(beforeCost),
      afterCost: toDbCost(afterCost),
      amount: toDbAmount(amount),
      documentType: input.documentType,
      documentId: input.documentId,
      documentNo: input.documentNo,
      reason: input.reason ?? null,
      operatorId: input.operatorId ?? null,
      operator: input.operator,
    },
  })

  return {
    beforeQty,
    afterQty,
    avgCost: toDbCost(afterCost),
    amount: toDbAmount(amount),
  }
}

/** 读取当前库存快照（不存在返回 0）。 */
export async function getInventorySnapshot(storeId: string, productId: string) {
  const inv = await prisma.inventory.findUnique({
    where: { storeId_productId: { storeId, productId } },
  })
  return {
    quantity: inv?.quantity ?? 0,
    lockedQuantity: inv?.lockedQuantity ?? 0,
    avgCost: inv?.avgCost.toFixed(4) ?? '0.0000',
    totalCost: inv?.totalCost.toFixed(2) ?? '0.00',
  }
}
