/**
 * 销售开单模块验收测试。
 *
 * 覆盖需求第十二章 15 项。用真实 HTTP 请求打生产服务。
 * 使用独立的「验收测试专用门店」+ 独立资金账户，不碰真实门店账户。
 * 库存流水 / 审计日志有数据库级不可变触发器（禁止 DELETE），数据留在测试门店下；
 * 财务流水仅放行测试门店 TEST_ 费用流水删除，每轮开跑前清理上轮残留。
 *
 * 用法：npx tsx scripts/verify-sales.mjs
 */
import { PrismaPg } from '@prisma/adapter-pg'
import { loadEnvConfig } from '@next/env'
import { PrismaClient } from '../src/generated/prisma/client.ts'
import { randomBytes, scrypt as scryptCb } from 'node:crypto'
import { promisify } from 'node:util'

loadEnvConfig(process.cwd())

const scrypt = promisify(scryptCb)
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  }),
})
const BASE = 'http://localhost:3000'

async function hashPassword(password) {
  const salt = randomBytes(16)
  const derived = await scrypt(password, salt, 64)
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

const results = []
function record(no, name, pass, detail) {
  results.push({ no, name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${no}. ${name}${detail ? ' | ' + detail : ''}`)
}

let cookie = ''
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const setCookie = res.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text.slice(0, 300) }
  }
  return { status: res.status, json }
}

async function main() {
  const tag = `TEST_${Date.now()}`
  console.log(`\n=== 准备测试数据（标记 ${tag}）===\n`)

  // 独立测试门店：绝不往真实门店的资金账户里写测试流水（流水表不可删）
  const storeCode = 'VERIFY_SALES_ONLY'
  let store = await prisma.store.findUnique({ where: { code: storeCode } })
  if (!store) {
    store = await prisma.store.create({
      data: { code: storeCode, name: '销售验收测试专用门店', type: 'BRANCH', status: 'ACTIVE' },
    })
  }

  // 独立资金账户，每次跑测试把余额归零（账户本身因流水外键不能删，复用即可）
  const accountDefs = [
    ['验收现金账户', 'CASH'],
    ['验收微信账户', 'WECHAT'],
    ['验收支付宝账户', 'ALIPAY'],
    ['验收银行卡账户', 'BANK'],
  ]
  const accounts = []
  for (const [name, type] of accountDefs) {
    let acc = await prisma.financeAccount.findFirst({ where: { storeId: store.id, type } })
    if (!acc) {
      acc = await prisma.financeAccount.create({
        data: { storeId: store.id, name, type, status: 'ACTIVE', balance: '0.00' },
      })
    } else {
      acc = await prisma.financeAccount.update({
        where: { id: acc.id },
        data: { balance: '0.00', status: 'ACTIVE' },
      })
    }
    accounts.push(acc)
  }
  // 测试门店费用流水已可删（专用 guard 触发器放行）：每轮开跑前清掉上轮残留，
  // 让费用断言从固定 8500 开始，异常中断后下一轮也能自愈。
  const staleExpenses = await prisma.financeTransaction.deleteMany({
    where: { storeId: store.id, category: 'EXPENSE', notes: { startsWith: 'TEST_' } },
  })
  if (staleExpenses.count) console.log(`  清理上轮残留费用流水 ${staleExpenses.count} 条`)
  // 开单时禁用真实门店的账户匹配（测试门店独立，本来就只查本店账户）

  // 分类：补一个 NEW_PHONE（现有只有二手机/配件等）
  let newPhoneCat = await prisma.productCategory.findFirst({ where: { code: 'NEW_PHONE' } })
  if (!newPhoneCat) {
    newPhoneCat = await prisma.productCategory.create({
      data: { code: 'NEW_PHONE', name: '新机', sortOrder: 1 },
    })
  }
  const usedCat = await prisma.productCategory.findFirst({ where: { code: 'USED_PHONE' } })
  const accCat = await prisma.productCategory.findFirst({ where: { code: 'ACCESSORY' } })

  // 费用分类（房租/工资/水电），用于验证经营利润口径按真实门店归集费用
  const expenseCats = {}
  for (const code of ['RENT', 'SALARY', 'UTILITIES']) {
    let cat = await prisma.expenseCategory.findFirst({ where: { code } })
    if (!cat) {
      cat = await prisma.expenseCategory.create({
        data: { code, name: { RENT: '房租', SALARY: '工资', UTILITIES: '水电物业' }[code], direction: 'OUT' },
      })
    }
    expenseCats[code] = cat
  }

  // 登录账号：超管（BOSS 角色）+ 普通员工（测折扣权限）
  const bossRole = await prisma.role.findFirst({ where: { code: 'BOSS' } })
  if (!bossRole) throw new Error('缺少 BOSS 角色')

  const adminUser = await prisma.user.create({
    data: {
      username: `${tag}_admin`,
      passwordHash: await hashPassword('Test1234abc'),
      displayName: '测试管理员',
      status: 'ACTIVE',
    },
  })
  const staffUser = await prisma.user.create({
    data: {
      username: `${tag}_staff`,
      passwordHash: await hashPassword('Test1234abc'),
      displayName: '测试员工',
      status: 'ACTIVE',
    },
  })
  // 授权：超管给 BOSS，普通员工给门店访问（无角色 = 最低折扣权限 9 折）
  await prisma.userRole.create({ data: { userId: adminUser.id, roleId: bossRole.id } })

  // 普通员工必须有 sale.read / sale.write 权限，否则接口直接 403。
  // 系统角色里可能没有合适的，建一个临时角色专门授权。
  let staffRole = await prisma.role.findFirst({ where: { code: `${tag}_STAFF` } })
  if (!staffRole) {
    staffRole = await prisma.role.create({
      data: { code: `${tag}_STAFF`, name: '测试店员', isSystem: false },
    })
    const perms = await prisma.permission.findMany({
      where: { code: { in: ['sale.read', 'sale.write'] } },
    })
    for (const p of perms) {
      await prisma.rolePermission.create({ data: { roleId: staffRole.id, permissionId: p.id } })
    }
  }
  await prisma.userRole.create({ data: { userId: staffUser.id, roleId: staffRole.id } })
  await prisma.userStoreAccess.createMany({
    data: [
      { userId: adminUser.id, storeId: store.id },
      { userId: staffUser.id, storeId: store.id },
    ],
  })

  // 员工档案
  const empMain = await prisma.employee.create({
    data: { name: `${tag}_主销售`, storeId: store.id, userId: adminUser.id, status: 'ACTIVE' },
  })
  const empAssist = await prisma.employee.create({
    data: { name: `${tag}_协助`, storeId: store.id, status: 'ACTIVE' },
  })
  const empStaff = await prisma.employee.create({
    data: { name: `${tag}_普通员工`, storeId: store.id, userId: staffUser.id, status: 'ACTIVE' },
  })

  // 商品：新机、二手机、配件
  const pNew = await prisma.product.create({
    data: {
      sku: `${tag}-NEW`,
      categoryId: newPhoneCat.id,
      storeId: store.id,
      name: `${tag}_新机`,
      brand: '测试品牌',
      model: 'X1',
      color: '黑色',
      capacity: '256G',
      salePrice: '5000.00',
      purchaseCost: '4000.00',
      status: 'ACTIVE',
    },
  })
  const pUsed = await prisma.product.create({
    data: {
      sku: `${tag}-USED`,
      categoryId: usedCat.id,
      storeId: store.id,
      name: `${tag}_二手机`,
      brand: '测试品牌',
      model: 'Y2',
      salePrice: '3000.00',
      purchaseCost: '2000.00',
      status: 'ACTIVE',
    },
  })
  const pAcc = await prisma.product.create({
    data: {
      sku: `${tag}-ACC`,
      categoryId: accCat.id,
      storeId: store.id,
      name: `${tag}_配件`,
      salePrice: '100.00',
      purchaseCost: '50.00',
      status: 'ACTIVE',
    },
  })

  // 库存
  for (const [p, qty] of [
    [pNew, 10],
    [pUsed, 5],
    [pAcc, 20],
  ]) {
    await prisma.inventory.create({
      data: { storeId: store.id, productId: p.id, quantity: qty, avgCost: p.purchaseCost },
    })
  }

  // 二手机设备档案（IMEI 唯一）
  const serial1 = await prisma.productSerialNumber.create({
    data: {
      imei: `${tag.slice(-8)}0000001`,
      productId: pUsed.id,
      storeId: store.id,
      status: 'IN_STOCK',
      purchaseCost: '2000.00',
    },
  })
  const serial2 = await prisma.productSerialNumber.create({
    data: {
      imei: `${tag.slice(-8)}0000002`,
      productId: pUsed.id,
      storeId: store.id,
      status: 'IN_STOCK',
      purchaseCost: '2000.00',
    },
  })

  // 提成规则：新机按销售额 3%，二手机按利润 10%，配件固定 5 元
  const ruleIds = []
  for (const [businessType, method, value] of [
    ['NEW_PHONE', 'RATE_SALES', '0.0300'],
    ['USED_PHONE', 'RATE_PROFIT', '0.1000'],
    ['ACCESSORY', 'FIXED', '5.0000'],
  ]) {
    const rule = await prisma.commissionRule.create({
      data: {
        businessType,
        method,
        value,
        effectiveFrom: new Date('2020-01-01'),
        isActive: true,
      },
    })
    ruleIds.push(rule.id)
  }

  const todayDate = new Date()
  const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`
  const cleanupIds = { orders: [], returns: [], receivables: [], approvals: [] }

  console.log('=== 开始验收 ===\n')

  // 登录超管
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUser.username, password: 'Test1234abc' },
  })
  if (login.status !== 200) {
    throw new Error(`登录失败: ${login.status} ${JSON.stringify(login.json)}`)
  }
  console.log('（已登录超管）\n')

  // ---------- 1. 新机正常销售 ----------
  let r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户1`,
      customerPhone: '13800000001',
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      payments: [{ method: 'CASH', amount: '5000.00' }],
    },
  })
  const order1 = r.json?.id
  if (order1) cleanupIds.orders.push(order1)
  record(1, '新机正常销售', r.status === 201 && !!order1, r.status !== 201 ? JSON.stringify(r.json) : `单号 ${r.json.orderNo}`)

  // ---------- 3. 配件销售（合并到 4 一起验） ----------
  // ---------- 4. 一单多商品 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户2`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [
        { productId: pNew.id, quantity: 1, unitPrice: '5000.00' },
        { productId: pAcc.id, quantity: 2, unitPrice: '100.00' },
      ],
      payments: [{ method: 'WECHAT', amount: '5200.00' }],
    },
  })
  const order2 = r.json?.id
  if (order2) cleanupIds.orders.push(order2)
  record(4, '一单多商品销售', r.status === 201, r.status !== 201 ? JSON.stringify(r.json) : '新机+配件同单')
  record(3, '配件销售', r.status === 201, '配件随单销售成功')
  // 提成冲销的基准快照：配件 FIXED 5 元/件 × 2 件 = 10，新机 5000×3% = 150
  const comm2Before = order2
    ? await prisma.commissionRecord.findMany({ where: { orderId: order2 } })
    : []

  // ---------- 2. 二手机按 IMEI 销售 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户3`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pUsed.id, serialNumberId: serial1.id, quantity: 1, unitPrice: '3000.00' }],
      payments: [{ method: 'CASH', amount: '3000.00' }],
    },
  })
  const order3 = r.json?.id
  if (order3) cleanupIds.orders.push(order3)
  const s1 = await prisma.productSerialNumber.findUnique({ where: { id: serial1.id } })
  record(
    2,
    '二手机按 IMEI 销售',
    r.status === 201 && s1?.status === 'SOLD',
    r.status !== 201 ? JSON.stringify(r.json) : `设备状态 ${s1?.status}`,
  )

  // ---------- 13. 并发防重卖 ----------
  const [c1, c2] = await Promise.all([
    api('/api/admin/sales-orders', {
      method: 'POST',
      body: {
        storeId: store.id,
        customerName: `${tag}_并发A`,
        salespersonId: empMain.id,
        orderDate: today,
        items: [{ productId: pUsed.id, serialNumberId: serial2.id, quantity: 1, unitPrice: '3000.00' }],
        payments: [{ method: 'CASH', amount: '3000.00' }],
      },
    }),
    api('/api/admin/sales-orders', {
      method: 'POST',
      body: {
        storeId: store.id,
        customerName: `${tag}_并发B`,
        salespersonId: empMain.id,
        orderDate: today,
        items: [{ productId: pUsed.id, serialNumberId: serial2.id, quantity: 1, unitPrice: '3000.00' }],
        payments: [{ method: 'CASH', amount: '3000.00' }],
      },
    }),
  ])
  for (const c of [c1, c2]) if (c.json?.id) cleanupIds.orders.push(c.json.id)
  const okCount = [c1, c2].filter((c) => c.status === 201).length
  record(
    13,
    '并发防重卖（同一台二手机）',
    okCount === 1,
    `成功 ${okCount} 单，另一单被拒（${[c1, c2].find((c) => c.status !== 201)?.status}）`,
  )

  // ---------- 5. 一单多种支付方式 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户5`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      payments: [
        { method: 'CASH', amount: '2000.00' },
        { method: 'WECHAT', amount: '2000.00' },
        { method: 'ALIPAY', amount: '1000.00' },
      ],
    },
  })
  const order5 = r.json?.id
  if (order5) cleanupIds.orders.push(order5)
  const pay5 = order5
    ? await prisma.salesPayment.count({ where: { orderId: order5, type: 'PAYMENT' } })
    : 0
  record(5, '一单多种支付方式', r.status === 201 && pay5 === 3, r.status !== 201 ? JSON.stringify(r.json) : `收款 ${pay5} 笔`)

  // ---------- 6. 定金和尾款 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户6`,
      customerPhone: '13800000006',
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      payments: [{ method: 'CASH', amount: '1000.00', stage: 'DEPOSIT' }],
    },
  })
  const order6 = r.json?.id
  if (order6) cleanupIds.orders.push(order6)
  const o6 = order6 ? await prisma.salesOrder.findUnique({ where: { id: order6 } }) : null
  const recv6 = order6 ? await prisma.receivable.findFirst({ where: { sourceId: order6 } }) : null
  record(
    6,
    '定金和尾款',
    r.status === 201 && o6?.status === 'PARTIAL_PAID' && !!recv6,
    r.status !== 201
      ? JSON.stringify(r.json)
      : `状态 ${o6?.status}，应收单 ${recv6?.receivableNo} 金额 ${recv6?.amount}`,
  )

  // ---------- 7. 以旧换新 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户7`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      tradeIn: {
        brand: '旧品牌',
        model: '旧型号',
        imei: `${tag.slice(-8)}9999999`,
        grade: 'GRADE_B',
        inspectionNotes: '屏幕有划痕',
        recyclePrice: '1200.00',
        deductAmount: '1000.00',
      },
      payments: [{ method: 'CASH', amount: '4000.00' }],
    },
  })
  const order7 = r.json?.id
  if (order7) cleanupIds.orders.push(order7)
  const o7 = order7 ? await prisma.salesOrder.findUnique({ where: { id: order7 } }) : null
  const ti7 = order7 ? await prisma.tradeIn.findFirst({ where: { orderId: order7 } }) : null
  record(
    7,
    '以旧换新',
    r.status === 201 &&
      o7?.orderType === 'TRADE_IN' &&
      o7?.tradeInAmount.toString() === '1000' &&
      o7?.discountAmount.toString() === '0' &&
      !!ti7,
    r.status !== 201
      ? JSON.stringify(r.json)
      : `抵扣 ${o7?.tradeInAmount}，折扣 ${o7?.discountAmount}（应为0），回收单 ${ti7?.tradeInNo}`,
  )

  // ---------- 8. 多员工销售分配 ----------
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户8`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      participants: [
        { employeeId: empMain.id, role: 'ROLE_MAIN', shareRatio: 0.6 },
        { employeeId: empAssist.id, role: 'ROLE_ASSIST', shareRatio: 0.4 },
      ],
      payments: [{ method: 'CASH', amount: '5000.00' }],
    },
  })
  const order8 = r.json?.id
  if (order8) cleanupIds.orders.push(order8)
  const parts8 = order8 ? await prisma.salesParticipant.findMany({ where: { orderId: order8 } }) : []
  const comm8 = order8 ? await prisma.commissionRecord.findMany({ where: { orderId: order8 } }) : []
  record(
    8,
    '多员工销售分配',
    r.status === 201 && parts8.length === 2 && comm8.length === 2,
    r.status !== 201
      ? JSON.stringify(r.json)
      : `参与 ${parts8.length} 人，提成 ${comm8.length} 条：` +
          comm8.map((c) => `${c.employeeId.slice(0, 6)}=${c.commissionAmount}`).join(' '),
  )

  // 比例合计不为 100% 应被拒
  const badRatio = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_比例错误`,
      salespersonId: empMain.id,
      orderDate: today,
      items: [{ productId: pAcc.id, quantity: 1, unitPrice: '100.00' }],
      participants: [
        { employeeId: empMain.id, role: 'ROLE_MAIN', shareRatio: 0.6 },
        { employeeId: empAssist.id, role: 'ROLE_ASSIST', shareRatio: 0.5 },
      ],
      payments: [{ method: 'CASH', amount: '100.00' }],
    },
  })
  record(8.5, '比例合计非100%被拒绝', badRatio.status === 400, badRatio.json?.error)

  // ---------- 9. 超权限折扣审批 ----------
  // 换普通员工登录
  cookie = ''
  const loginStaff = await api('/api/auth/login', {
    method: 'POST',
    body: { username: staffUser.username, password: 'Test1234abc' },
  })
  if (loginStaff.status !== 200) {
    // 普通员工可能没有门店授权，补一个
    await prisma.userStoreAccess.create({
      data: { userId: staffUser.id, storeId: store.id },
    })
    cookie = ''
    await api('/api/auth/login', {
      method: 'POST',
      body: { username: staffUser.username, password: 'Test1234abc' },
    })
  }

  // 员工打 7 折（低于 9 折权限），不带审批单 → 必须拒绝
  const noApproval = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户9`,
      salespersonId: empStaff.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      orderDiscountAmount: '1500.00',
      payments: [{ method: 'CASH', amount: '3500.00' }],
    },
  })
  const blocked = noApproval.status === 403
  record(9.1, '超权限折扣无审批被拒绝', blocked, noApproval.json?.error)

  // 建审批单（员工）
  const appr = await api('/api/admin/discount-approvals', {
    method: 'POST',
    body: {
      storeId: store.id,
      subtotalAmount: '5000.00',
      totalAmount: '3500.00',
      reason: `${tag} 测试大额优惠`,
    },
  })
  const approvalId = appr.json?.id
  if (approvalId) cleanupIds.approvals.push(approvalId)
  record(9.2, '员工提交折扣审批单', appr.status === 201 && !!approvalId, appr.json?.approvalNo)

  // 切回超管审批
  cookie = ''
  await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUser.username, password: 'Test1234abc' },
  })
  const decide = await api(`/api/admin/discount-approvals?id=${approvalId}`, {
    method: 'PATCH',
    body: { decision: 'APPROVE' },
  })
  record(9.3, '超管批准审批单', decide.status === 200 && decide.json?.status === 'APPROVED', JSON.stringify(decide.json))

  // 切回员工，带审批单开单
  cookie = ''
  await api('/api/auth/login', {
    method: 'POST',
    body: { username: staffUser.username, password: 'Test1234abc' },
  })
  r = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_客户9`,
      salespersonId: empStaff.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      orderDiscountAmount: '1500.00',
      discountReason: `${tag} 测试大额优惠`,
      approvalId,
      payments: [{ method: 'CASH', amount: '3500.00' }],
    },
  })
  const order9 = r.json?.id
  if (order9) cleanupIds.orders.push(order9)
  record(9.4, '超权限折扣带审批开单', r.status === 201, r.status !== 201 ? JSON.stringify(r.json) : `单号 ${r.json.orderNo}`)

  // 审批单不能复用
  const reuse = await api('/api/admin/sales-orders', {
    method: 'POST',
    body: {
      storeId: store.id,
      customerName: `${tag}_复用`,
      salespersonId: empStaff.id,
      orderDate: today,
      items: [{ productId: pNew.id, quantity: 1, unitPrice: '5000.00' }],
      orderDiscountAmount: '1500.00',
      discountReason: '复用测试',
      approvalId,
      payments: [{ method: 'CASH', amount: '3500.00' }],
    },
  })
  record(9.5, '审批单不可复用', reuse.status >= 400, reuse.json?.error)

  // 切回超管
  cookie = ''
  await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUser.username, password: 'Test1234abc' },
  })

  // ---------- 12. 防重复提交 ----------
  const idemKey = `${tag}_idem_${Date.now()}`
  const payload = {
    storeId: store.id,
    customerName: `${tag}_幂等`,
    salespersonId: empMain.id,
    orderDate: today,
    items: [{ productId: pAcc.id, quantity: 1, unitPrice: '100.00' }],
    payments: [{ method: 'CASH', amount: '100.00' }],
    idempotencyKey: idemKey,
  }
  const first = await api('/api/admin/sales-orders', { method: 'POST', body: payload })
  const second = await api('/api/admin/sales-orders', { method: 'POST', body: payload })
  if (first.json?.id) cleanupIds.orders.push(first.json.id)
  const sameOrder = first.json?.id === second.json?.id
  const dupCount = await prisma.salesOrder.count({ where: { idempotencyKey: idemKey } })
  record(
    12,
    '防重复提交（幂等键）',
    sameOrder && dupCount === 1,
    `首次 ${first.status}，重复提交 ${second.status}，实际落库 ${dupCount} 单`,
  )

  // ---------- 11. 库存自动扣减 ----------
  const invNew = await prisma.inventory.findFirst({ where: { productId: pNew.id, storeId: store.id } })
  const txCount = await prisma.inventoryTransaction.count({
    where: { documentType: 'SALES_ORDER', productId: pNew.id, type: 'SALE_OUT' },
  })
  record(
    11,
    '库存自动扣减',
    txCount > 0,
    `新机库存剩 ${invNew?.quantity}，出库流水 ${txCount} 条`,
  )

  // ---------- 10. 销售退款和退货 ----------
  // 10a. 配件退货（验收通过）
  r = await api('/api/admin/sales-orders/return', {
    method: 'POST',
    body: {
      orderId: order2,
      returnDate: today,
      items: [{ orderItemId: (await prisma.salesItem.findFirst({ where: { orderId: order2, productId: pAcc.id } })).id, quantity: 1 }],
      refundPayments: [{ method: 'WECHAT', amount: '100.00' }],
      reason: `${tag} 测试退货`,
    },
  })
  record(10.1, '配件退货退款', r.status === 200 || r.status === 201, r.json?.error ?? `退货单 ${r.json?.returnNo}`)

  // 10b. 二手机退货不填验机结果 → 必须拒绝
  const usedItem = await prisma.salesItem.findFirst({ where: { orderId: order3 } })
  const noInspect = await api('/api/admin/sales-orders/return', {
    method: 'POST',
    body: {
      orderId: order3,
      returnDate: today,
      items: [{ orderItemId: usedItem.id, quantity: 1 }],
      refundPayments: [{ method: 'CASH', amount: '3000.00' }],
      reason: `${tag} 二手机无验机`,
    },
  })
  record(10.2, '二手机退货无验机被拒绝', noInspect.status === 400, noInspect.json?.error)

  // 10c. 二手机退货验收不通过 → 退款但不入库，设备报废
  const failInspect = await api('/api/admin/sales-orders/return', {
    method: 'POST',
    body: {
      orderId: order3,
      returnDate: today,
      items: [
        {
          orderItemId: usedItem.id,
          quantity: 1,
          inspectionResult: 'FAIL',
          restoredStatus: 'DISABLED',
          notes: '主板更换过',
        },
      ],
      refundPayments: [{ method: 'CASH', amount: '3000.00' }],
      reason: `${tag} 二手机验收不通过`,
    },
  })
  const s1After = await prisma.productSerialNumber.findUnique({ where: { id: serial1.id } })
  record(
    10.3,
    '二手机验收不通过：退款但不入库',
    (failInspect.status === 200 || failInspect.status === 201) && s1After?.status === 'DISABLED',
    `退货 ${failInspect.status}，设备状态 ${s1After?.status}`,
  )

  // 10d. 有欠款的单退款不能超过已收
  const item6 = await prisma.salesItem.findFirst({ where: { orderId: order6 } })
  const overRefund = await api('/api/admin/sales-orders/return', {
    method: 'POST',
    body: {
      orderId: order6,
      returnDate: today,
      items: [{ orderItemId: item6.id, quantity: 1 }],
      refundPayments: [{ method: 'CASH', amount: '5000.00' }],
      reason: `${tag} 超额退款`,
    },
  })
  record(10.4, '欠款单超额退款被拒绝', overRefund.status === 400, overRefund.json?.error)

  // ---------- 14. 财务流水与销售单金额一致 ----------
  const o5 = await prisma.salesOrder.findUnique({ where: { id: order5 } })
  const fin5 = await prisma.financeTransaction.findMany({
    where: { documentId: order5, documentType: 'SALES_ORDER' },
  })
  const finSum = fin5.reduce((a, f) => a + Number(f.amount), 0)
  record(
    14,
    '财务流水与销售单金额一致',
    Math.abs(finSum - Number(o5.paidAmount)) < 0.01,
    `销售单实收 ${o5.paidAmount}，财务流水合计 ${finSum.toFixed(2)}（${fin5.length} 笔）`,
  )

  // ---------- 15. 提成与退款调整 ----------
  const commAfter = await prisma.commissionRecord.findMany({ where: { orderId: order2 } })
  const beforeSum = comm2Before.reduce((a, c) => a + Number(c.commissionAmount), 0)
  const afterSum = commAfter.reduce((a, c) => a + Number(c.commissionAmount), 0)
  const noDelete = commAfter.length === comm2Before.length
  // 新机 5000×3% = 150 不变；配件 FIXED 5 元/件 × 2 件 = 10，退 1 件冲减 5
  const reduced = Math.abs(beforeSum - afterSum - 5) < 0.01
  const newPhoneKept = commAfter.some((c) => Math.abs(Number(c.commissionAmount) - 150) < 0.01)
  record(
    15,
    '提成按规则生成并随退款调整',
    comm2Before.length === 2 && noDelete && reduced && newPhoneKept,
    `退货前 ${beforeSum.toFixed(2)}（${comm2Before.length} 条）→ 退货后 ${afterSum.toFixed(2)}` +
      `（${commAfter.length} 条）：配件冲减 5，新机 150 不变，记录保留不删除`,
  )

  // ---------- 16-18. 费用流水按真实门店归集，验证经营利润口径 ----------
  // 测试账户余额已归零，先给现金账户充一笔 OPENING（测试门店独立），
  // 再走 finance-manual API 登记房租/工资/水电三笔费用，让费用分类有真实数据。
  const cashAccount = accounts.find((a) => a.type === 'CASH')
  const openingAmount = 20000
  const openingDocId = `${tag}_opening`
  await prisma.$transaction(async (tx) => {
    await tx.financeTransaction.create({
      data: {
        storeId: store.id,
        accountId: cashAccount.id,
        direction: 'IN',
        category: 'OPENING',
        amount: openingAmount.toFixed(2),
        balanceAfter: openingAmount.toFixed(2),
        documentType: 'MANUAL',
        documentId: openingDocId,
        documentNo: openingDocId,
        operator: adminUser.username,
        operatorId: adminUser.id,
        transactionDate: new Date(`${today}T00:00:00Z`),
        notes: `${tag} 验收账户期初充值`,
      },
    })
    await tx.financeAccount.update({
      where: { id: cashAccount.id },
      data: { balance: openingAmount.toFixed(2) },
    })
  })

  const feeDefs = [
    [expenseCats.RENT.id, '3000.00', '房租'],
    [expenseCats.SALARY.id, '5000.00', '工资'],
    [expenseCats.UTILITIES.id, '500.00', '水电物业'],
  ]
  // 准备阶段已清理上轮费用流水，本轮固定 8500
  const expectedExpense = 8500
  let feesRegistered = 0
  for (const [catId, amount, label] of feeDefs) {
    const fee = await api('/api/admin/finance-manual', {
      method: 'POST',
      body: {
        storeId: store.id,
        type: 'EXPENSE',
        accountId: cashAccount.id,
        amount,
        expenseCategoryId: catId,
        transactionDate: today,
        notes: `${tag} ${label}费用`,
      },
    })
    if (fee.status === 201) feesRegistered += 1
    else console.log(`  ⚠ 费用登记失败 ${label}: ${fee.status} ${JSON.stringify(fee.json)}`)
  }
  // 读本店当日 EXPENSE 实际合计，校验恰好等于固定值（清理不彻底会暴露）
  const expenseRows = await prisma.financeTransaction.findMany({
    where: {
      storeId: store.id,
      category: 'EXPENSE',
      transactionDate: new Date(`${today}T00:00:00Z`),
    },
    select: { amount: true },
  })
  const actualExpense = expenseRows.reduce((a, e) => a + Number(e.amount), 0)
  record(
    16,
    '真实费用流水登记（房租/工资/水电）',
    feesRegistered === 3 && Math.abs(actualExpense - expectedExpense) < 0.01,
    `${feesRegistered}/3 笔成功，本店当日费用合计 ${actualExpense.toFixed(2)}（期望 ${expectedExpense.toFixed(2)}）`,
  )

  const salesReport = await api(`/api/admin/reports/sales?storeId=${store.id}&from=${today}&to=${today}`)
  const sr = salesReport.json?.total
  const srExpense = Number(sr?.expenseAmount)
  const srOk =
    salesReport.status === 200 &&
    sr &&
    sr.expenseAmount !== undefined &&
    Math.abs(srExpense - expectedExpense) < 0.01 &&
    Math.abs(
      Number(sr.operatingProfit) - (Number(sr.grossProfit) - srExpense),
    ) < 0.01
  record(
    17,
    '经营利润 = 毛利 − 真实费用（口径统一）',
    !!srOk,
    salesReport.status !== 200
      ? JSON.stringify(salesReport.json)
      : `毛利 ${sr.grossProfit} − 费用 ${sr.expenseAmount} = 经营利润 ${sr.operatingProfit}`,
  )

  // 18. 费用构成三类齐全、占比合计 100%；按门店归属经营利润
  const expenseList = salesReport.json?.byExpenseCategory
  const names = (expenseList ?? []).map((e) => e.name)
  const hasAll = ['房租', '工资', '水电物业'].every((n) => names.includes(n))
  const shareSum = (expenseList ?? []).reduce((a, e) => a + Number(e.share), 0)
  const storeRow = (salesReport.json?.byStore ?? []).find((s) => s.storeId === store.id)
  const storeOk =
    storeRow &&
    Math.abs(Number(storeRow.expenseAmount) - expectedExpense) < 0.01 &&
    Math.abs(
      Number(storeRow.operatingProfit) - (Number(storeRow.grossProfit) - expectedExpense),
    ) < 0.01
  record(
    18,
    '费用分类齐全+占比100%+按门店核算经营利润',
    // 单个占比保留两位小数，三类四舍五入求和可能差 0.01~0.02%，放宽到 0.05%
    !!hasAll && Math.abs(shareSum - 100) < 0.05 && !!storeOk,
    `分类 [${names.join('/')}]，占比合计 ${shareSum.toFixed(2)}%，` +
      (storeRow
        ? `本店费用 ${storeRow.expenseAmount}、经营利润 ${storeRow.operatingProfit}`
        : '缺少本店分门店数据'),
  )

  // ---------- 汇总 ----------
  console.log('\n=== 验收汇总 ===\n')
  const passed = results.filter((r) => r.pass).length
  console.log(`通过 ${passed} / ${results.length}`)
  for (const r of results.filter((r) => !r.pass)) {
    console.log(`  未通过：${r.no}. ${r.name} — ${r.detail ?? ''}`)
  }

  // ---------- 清理 ----------
  console.log('\n=== 清理测试数据 ===\n')
  // 注意：inventory_transactions / audit_logs 有数据库级不可变触发器，禁止 DELETE；
  // finance_transactions 仅放行测试门店 TEST_ 费用流水（已在准备阶段清理）。
  // 其余流水保留在测试门店下，商品/设备/用户改为停用归档。
  for (const id of cleanupIds.orders) {
    await prisma.salesReturn.deleteMany({ where: { orderId: id } })
    await prisma.receivable.deleteMany({ where: { sourceId: id } })
    await prisma.salesOrder.delete({ where: { id } }).catch(() => {})
  }
  for (const id of cleanupIds.approvals) {
    await prisma.discountApproval.delete({ where: { id } }).catch(() => {})
  }
  await prisma.productSerialNumber.updateMany({
    where: { id: { in: [serial1.id, serial2.id] } },
    data: { status: 'DISABLED' },
  })
  await prisma.product.updateMany({
    where: { id: { in: [pNew.id, pUsed.id, pAcc.id] } },
    data: { status: 'INACTIVE' },
  })
  await prisma.commissionRule.deleteMany({ where: { id: { in: ruleIds } } })
  await prisma.employee.deleteMany({ where: { id: { in: [empMain.id, empAssist.id, empStaff.id] } } })
  await prisma.customer.deleteMany({ where: { name: { contains: tag } } })
  await prisma.userRole.deleteMany({ where: { userId: { in: [adminUser.id, staffUser.id] } } })
  await prisma.userStoreAccess.deleteMany({ where: { userId: { in: [adminUser.id, staffUser.id] } } })
  if (staffRole) {
    await prisma.rolePermission.deleteMany({ where: { roleId: staffRole.id } })
    await prisma.role.delete({ where: { id: staffRole.id } }).catch(() => {})
  }
  await prisma.user.updateMany({
    where: { id: { in: [adminUser.id, staffUser.id] } },
    data: { status: 'INACTIVE' },
  })
  console.log('清理完成（费用流水已清理、其余流水保留在测试门店，商品/账号已停用归档）')

  await prisma.$disconnect()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch(async (e) => {
  console.error('\n测试脚本异常：', e)
  await prisma.$disconnect()
  process.exit(2)
})
