import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { findDuplicateImeis, serialStatusLabel, validateImei } from '@/lib/imei-format'

export const dynamic = 'force-dynamic'

const batchSchema = z.object({
  imeis: z.array(z.string().min(1)).min(1, '请至少提供一个 IMEI').max(200, '一次最多校验 200 个 IMEI'),
})

/**
 * 扫码查询：按 IMEI 查单台设备档案。
 * 仅要求登录，门店范围逐条校验；查不到返回 found:false（不抛 404，便于前端统一处理）。
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const checked = validateImei(url.searchParams.get('imei') ?? '')
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400 })
  }

  const serial = await prisma.productSerialNumber.findFirst({
    where: { OR: [{ imei: checked.imei }, { imei2: checked.imei }] },
    include: {
      store: { select: { id: true, name: true } },
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          brand: true,
          model: true,
          salePrice: true,
          status: true,
          category: { select: { code: true, name: true } },
        },
      },
    },
  })

  if (!serial) {
    return NextResponse.json({ found: false, imei: checked.imei })
  }
  if (!assertStoreAccess(auth.ctx.storeIds, serial.storeId)) {
    return NextResponse.json({ error: '无权查看该门店设备' }, { status: 403 })
  }

  return NextResponse.json({
    found: true,
    serial: {
      id: serial.id,
      imei: serial.imei,
      imei2: serial.imei2,
      status: serial.status,
      statusLabel: serialStatusLabel(serial.status),
      grade: serial.grade,
      purchaseCost: serial.purchaseCost?.toFixed(2) ?? null,
      notes: serial.notes,
      storeId: serial.storeId,
      storeName: serial.store.name,
      productId: serial.productId,
      productSku: serial.product.sku,
      productName: serial.product.name,
      brand: serial.product.brand,
      model: serial.product.model,
      salePrice: serial.product.salePrice?.toFixed(2) ?? null,
      productStatus: serial.product.status,
      categoryCode: serial.product.category.code,
      categoryName: serial.product.category.name,
    },
  })
}

/**
 * 批量校验：入库前预检一批 IMEI 是否可用。
 * 返回逐条结果，不中断整批；跨门店的冲突只提示「已存在」，不泄露具体门店信息。
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth()
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = batchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  const normalized: string[] = []
  const results: Array<{
    input: string
    imei: string | null
    valid: boolean
    error?: string
    exists: boolean
    conflict?: { storeName: string; productName: string; status: string; statusLabel: string }
  }> = []

  for (const raw of parsed.data.imeis) {
    const checked = validateImei(raw)
    if (!checked.ok) {
      results.push({ input: raw, imei: null, valid: false, error: checked.error, exists: false })
      continue
    }
    normalized.push(checked.imei)
    results.push({ input: raw, imei: checked.imei, valid: true, exists: false })
  }

  const duplicates = findDuplicateImeis(normalized)
  if (duplicates.length > 0) {
    for (const r of results) {
      if (r.imei && duplicates.includes(r.imei)) {
        r.valid = false
        r.error = '本次提交中重复出现'
      }
    }
  }

  const unique = [...new Set(normalized)]
  const rows = unique.length
    ? await prisma.productSerialNumber.findMany({
        where: { OR: [{ imei: { in: unique } }, { imei2: { in: unique } }] },
        include: {
          store: { select: { name: true } },
          product: { select: { name: true } },
        },
      })
    : []

  for (const r of results) {
    if (!r.imei) continue
    const hit = rows.find((row) => row.imei === r.imei || row.imei2 === r.imei)
    if (!hit) continue
    r.exists = true
    if (assertStoreAccess(auth.ctx.storeIds, hit.storeId)) {
      r.conflict = {
        storeName: hit.store.name,
        productName: hit.product.name,
        status: hit.status,
        statusLabel: serialStatusLabel(hit.status),
      }
    } else {
      r.conflict = {
        storeName: '其他门店',
        productName: '（无权查看）',
        status: hit.status,
        statusLabel: serialStatusLabel(hit.status),
      }
    }
  }

  return NextResponse.json({ results })
}
