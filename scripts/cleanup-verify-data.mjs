/**
 * 彻底清除销售验收测试门店及其全部数据。
 *
 * 背景：verify-sales.mjs 末尾的清理不彻底——「流水只增不可删」导致
 * finance_transactions / inventory_transactions 等残留在测试门店下，
 * 商品/设备/账号只能停用归档，测试用户也只能置 INACTIVE。
 * 多次验收后这些垃圾数据会污染报表（尤其费用/经营利润按门店归集后）。
 *
 * 本脚本用一个事务完成：
 *   1) 事务内临时 DISABLE 三个不可变流水触发器（事务性 DDL，提交后自动恢复）；
 *   2) 只删 store_id = VERIFY_SALES_ONLY 门店的数据 + TEST_ 用户/审计日志；
 *   3) 显式 ENABLE 恢复触发器后 COMMIT。
 * 全程不碰真实门店数据。
 *
 * 用法：
 *   npx tsx scripts/cleanup-verify-data.mjs --dry-run   # 只打印将删除的数据量，不删
 *   npx tsx scripts/cleanup-verify-data.mjs             # 实际删除
 */
import { PrismaPg } from '@prisma/adapter-pg'
import { loadEnvConfig } from '@next/env'
import { PrismaClient } from '../src/generated/prisma/client.ts'

loadEnvConfig(process.cwd())

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  }),
})
const STORE_CODE = 'VERIFY_SALES_ONLY'
const dryRun = process.argv.includes('--dry-run')

// 只删 store_id 指向测试门店的表；audit_logs 无 store_id，按 TEST_ 用户名删；
// inventory_transfers 用 from_store_id/to_store_id。
const STORE_TABLES = [
  'sales_returns',
  'trade_ins',
  'receivables',
  'discount_approvals',
  'commission_records',
  'commission_rules',
  'finance_transactions',
  'inventory_transactions',
  'sales_orders',
  'inventory',
  'product_serial_numbers',
  'products',
  'cash_reconciliations',
  'finance_accounts',
  'employees',
  'customers',
  'user_roles',
  'user_store_access',
  'carrier_businesses',
  'carrier_rebates',
  'payables',
  'problem_reports',
  'purchase_orders',
  'repair_orders',
  'stocktaking_records',
  'suppliers',
  'work_logs',
]

async function main() {
  const store = await prisma.$queryRawUnsafe(
    `SELECT id::text FROM stores WHERE code = $1`,
    STORE_CODE,
  )
  if (!store.length) {
    console.log(`测试门店 ${STORE_CODE} 不存在，无需清理。`)
    return
  }
  const sid = store[0].id

  console.log(`\n=== 测试门店 ${STORE_CODE} (${sid}) 待清理数据 ===\n`)

  let total = 0
  const counts = []
  for (const table of STORE_TABLES) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT count(*)::int AS n FROM "${table}" WHERE store_id = $1::uuid`,
      sid,
    )
    const n = rows[0]?.n ?? 0
    if (n > 0) counts.push([table, n])
    total += n
  }
  const transfers = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM inventory_transfers
     WHERE from_store_id = $1::uuid OR to_store_id = $1::uuid`,
    sid,
  )
  if (transfers[0]?.n > 0) counts.push(['inventory_transfers', transfers[0].n])
  total += transfers[0]?.n ?? 0

  const audit = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM audit_logs WHERE username LIKE 'TEST_%'`,
  )
  if (audit[0]?.n > 0) counts.push(['audit_logs (TEST_ 用户)', audit[0].n])
  total += audit[0]?.n ?? 0

  const users = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM users WHERE username LIKE 'TEST_%'`,
  )
  if (users[0]?.n > 0) counts.push(['users (TEST_ 账号)', users[0].n])
  total += users[0]?.n ?? 0

  const sessions = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM sessions
     WHERE user_id IN (SELECT id FROM users WHERE username LIKE 'TEST_%')`,
  )
  if (sessions[0]?.n > 0) counts.push(['sessions (TEST_ 会话)', sessions[0].n])
  total += sessions[0]?.n ?? 0

  for (const [name, n] of counts) console.log(`  ${name}: ${n}`)
  console.log(`\n合计 ${total} 条记录 + 测试门店本身`)

  if (dryRun) {
    console.log('\n[dry-run] 未做任何修改。')
    return
  }

  await prisma.$executeRawUnsafe(`BEGIN`)
  try {
    // 1) 事务内禁用不可变触发器
    await prisma.$executeRawUnsafe(
      `ALTER TABLE finance_transactions DISABLE TRIGGER finance_transactions_immutable`,
    )
    await prisma.$executeRawUnsafe(
      `ALTER TABLE inventory_transactions DISABLE TRIGGER inventory_transactions_immutable`,
    )
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_immutable`,
    )

    // 2) 按依赖顺序删除测试门店数据
    for (const table of STORE_TABLES) {
      await prisma.$executeRawUnsafe(
        `DELETE FROM "${table}" WHERE store_id = $1::uuid`,
        sid,
      )
    }
    await prisma.$executeRawUnsafe(
      `DELETE FROM inventory_transfers
       WHERE from_store_id = $1::uuid OR to_store_id = $1::uuid`,
      sid,
    )
    await prisma.$executeRawUnsafe(
      `DELETE FROM audit_logs WHERE username LIKE 'TEST_%'`,
    )
    await prisma.$executeRawUnsafe(
      `DELETE FROM sessions
       WHERE user_id IN (SELECT id FROM users WHERE username LIKE 'TEST_%')`,
    )
    await prisma.$executeRawUnsafe(`DELETE FROM users WHERE username LIKE 'TEST_%'`)
    await prisma.$executeRawUnsafe(`DELETE FROM stores WHERE id = $1::uuid`, sid)

    // 3) 恢复触发器（提交后也会自动恢复，显式写出便于审阅）
    await prisma.$executeRawUnsafe(
      `ALTER TABLE finance_transactions ENABLE TRIGGER finance_transactions_immutable`,
    )
    await prisma.$executeRawUnsafe(
      `ALTER TABLE inventory_transactions ENABLE TRIGGER inventory_transactions_immutable`,
    )
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_immutable`,
    )
    await prisma.$executeRawUnsafe(`COMMIT`)
    console.log(`\n✅ 已清除 ${total} 条测试数据及测试门店，不可变触发器已恢复。`)
  } catch (err) {
    await prisma.$executeRawUnsafe(`ROLLBACK`).catch(() => {})
    throw err
  }
}

main()
  .catch((e) => {
    console.error('\n清理失败：', e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
