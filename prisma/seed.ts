import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../src/generated/prisma/client'

import { hashPassword } from '../src/lib/password'

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  }),
})

/** 权限点清单：M1 用到的 + 后续里程碑预留。 */
const PERMISSIONS = [
  // 系统
  { code: 'dashboard.view', name: '查看驾驶舱', module: '系统' },
  { code: 'user.read', name: '查看用户', module: '权限' },
  { code: 'user.write', name: '管理用户', module: '权限' },
  { code: 'role.read', name: '查看角色', module: '权限' },
  { code: 'role.write', name: '管理角色', module: '权限' },
  { code: 'store.read', name: '查看门店', module: '权限' },
  { code: 'store.write', name: '管理门店', module: '权限' },
  { code: 'audit.read', name: '查看操作日志', module: '权限' },
  // 基础业务（后续里程碑）
  { code: 'employee.read', name: '查看员工', module: '员工' },
  { code: 'employee.write', name: '管理员工', module: '员工' },
  { code: 'product.read', name: '查看商品', module: '商品' },
  { code: 'product.write', name: '管理商品', module: '商品' },
  { code: 'purchase.read', name: '查看采购', module: '采购' },
  { code: 'purchase.write', name: '管理采购', module: '采购' },
  { code: 'sale.read', name: '查看销售', module: '销售' },
  { code: 'sale.write', name: '管理销售', module: '销售' },
  { code: 'commission.read', name: '查看提成', module: '销售' },
  { code: 'commission.write', name: '管理提成规则', module: '销售' },
  { code: 'inventory.read', name: '查看库存', module: '库存' },
  { code: 'inventory.write', name: '管理库存', module: '库存' },
  { code: 'finance.read', name: '查看财务', module: '财务' },
  { code: 'finance.write', name: '管理财务', module: '财务' },
  { code: 'worklog.read', name: '查看工作日志', module: '工作日志' },
  { code: 'worklog.write', name: '提交工作日志', module: '工作日志' },
  { code: 'worklog.review', name: '点评工作日志', module: '工作日志' },
  { code: 'problem.read', name: '查看问题', module: '问题' },
  { code: 'problem.write', name: '提交与处理问题', module: '问题' },
  { code: 'problem.manage', name: '指派与审核问题', module: '问题' },
  { code: 'knowledge.read', name: '查看知识库', module: '知识库' },
  { code: 'knowledge.write', name: '编写知识文章', module: '知识库' },
  { code: 'knowledge.review', name: '审核知识文章', module: '知识库' },
  { code: 'approval.read', name: '查看审批', module: '审批' },
  { code: 'approval.write', name: '处理审批', module: '审批' },
  { code: 'report.view', name: '查看报表', module: '报表' },
  // 运营商业务
  { code: 'carrier.read', name: '查看运营商业务', module: '运营商' },
  { code: 'carrier.write', name: '登记运营商业务', module: '运营商' },
  { code: 'carrier.rebate', name: '核销运营商返利', module: '运营商' },
]

/** 角色定义及其权限。BOSS/SYS_ADMIN 为超级管理员，权限由代码绕过，这里仍列全量便于展示。 */
const ROLES = [
  {
    code: 'BOSS',
    name: '老板',
    description: '企业最高权限，全门店全功能',
    isSystem: true,
    sortOrder: 1,
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: 'SYS_ADMIN',
    name: '系统管理员',
    description: '系统配置与账号管理，全门店',
    isSystem: true,
    sortOrder: 2,
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: 'STORE_MANAGER',
    name: '店长',
    description: '门店日常管理与审批（黎城店）',
    isSystem: true,
    sortOrder: 3,
    permissions: [
      'dashboard.view',
      'store.read',
      'employee.read',
      'product.read',
      'product.write',
      'purchase.read',
      'purchase.write',
      'sale.read',
      'sale.write',
      'commission.read',
      'inventory.read',
      'inventory.write',
      'finance.read',
      'worklog.read',
      'worklog.write',
      'worklog.review',
      'problem.read',
      'problem.write',
      'problem.manage',
      'knowledge.read',
      'knowledge.write',
      'knowledge.review',
      'approval.read',
      'approval.write',
      'report.view',
      'carrier.read',
      'carrier.write',
      'carrier.rebate',
    ],
  },
  {
    code: 'SALES',
    name: '销售员工',
    description: '销售开单与商品查询',
    isSystem: true,
    sortOrder: 4,
    permissions: [
      'product.read',
      'sale.read',
      'sale.write',
      'commission.read',
      'inventory.read',
      'worklog.write',
      'problem.read',
      'problem.write',
      'knowledge.read',
      'knowledge.write',
      'carrier.read',
      'carrier.write',
    ],
  },
  {
    code: 'RECYCLING',
    name: '回收员工',
    description: '手机回收与验机',
    isSystem: true,
    sortOrder: 5,
    permissions: [
      'product.read',
      'inventory.read',
      'worklog.write',
      'problem.read',
      'problem.write',
      'knowledge.read',
      'knowledge.write',
    ],
  },
  {
    code: 'REPAIR',
    name: '维修员工',
    description: '维修工单处理',
    isSystem: true,
    sortOrder: 6,
    permissions: [
      'product.read',
      'inventory.read',
      'worklog.write',
      'problem.read',
      'problem.write',
      'knowledge.read',
      'knowledge.write',
    ],
  },
  {
    code: 'FINANCE',
    name: '财务人员',
    description: '财务收支与报表',
    isSystem: true,
    sortOrder: 7,
    permissions: [
      'dashboard.view',
      'finance.read',
      'finance.write',
      'commission.read',
      'commission.write',
      'report.view',
      'worklog.write',
      'problem.read',
      'problem.write',
      'knowledge.read',
      'knowledge.write',
    ],
  },
  {
    code: 'STAFF',
    name: '普通员工',
    description: '基础岗位，仅提交日志与问题',
    isSystem: true,
    sortOrder: 8,
    permissions: [
      'worklog.write',
      'problem.read',
      'problem.write',
      'knowledge.read',
      'knowledge.write',
    ],
  },
]

async function main() {
  // 1. 系统配置（M0）
  await prisma.systemSetting.upsert({
    where: { key: 'app.version' },
    update: { valueJson: { value: '0.8.0' }, description: '应用版本（M7 工作日志/问题/知识库）' },
    create: {
      key: 'app.version',
      valueJson: { value: '0.8.0' },
      description: '应用版本（M7 工作日志/问题/知识库）',
    },
  })

  // 2. 权限点
  for (const [i, p] of PERMISSIONS.entries()) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { name: p.name, module: p.module, sortOrder: i },
      create: { ...p, sortOrder: i },
    })
  }

  // 3. 角色 + 角色权限
  for (const role of ROLES) {
    const r = await prisma.role.upsert({
      where: { code: role.code },
      update: {
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
        sortOrder: role.sortOrder,
      },
      create: {
        code: role.code,
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
        sortOrder: role.sortOrder,
      },
    })

    // 重建角色权限关联（先删后建，保证幂等）
    await prisma.rolePermission.deleteMany({ where: { roleId: r.id } })
    const permRecords = await prisma.permission.findMany({
      where: { code: { in: role.permissions } },
      select: { id: true },
    })
    await prisma.rolePermission.createMany({
      data: permRecords.map((p) => ({ roleId: r.id, permissionId: p.id })),
      skipDuplicates: true,
    })
  }

  // 4. 门店档案（真实业务实体，非模拟数据）
  const carriers = [
    { code: 'CMCC', name: '中国移动', sortOrder: 1 },
    { code: 'CUCC', name: '中国联通', sortOrder: 2 },
    { code: 'CTCC', name: '中国电信', sortOrder: 3 },
    { code: 'CBN', name: '中国广电', sortOrder: 4 },
  ]
  for (const c of carriers) {
    await prisma.carrier.upsert({
      where: { code: c.code },
      update: { name: c.name, sortOrder: c.sortOrder },
      create: c,
    })
  }

  const stores = [
    { code: 'CZ', name: '长子店', shortName: '总店', type: 'HEADQUARTERS', sortOrder: 1 },
    { code: 'LC', name: '黎城店', shortName: '分店', type: 'BRANCH', sortOrder: 2 },
  ]
  for (const s of stores) {
    await prisma.store.upsert({
      where: { code: s.code },
      update: { name: s.name, shortName: s.shortName, type: s.type, sortOrder: s.sortOrder },
      create: s,
    })
  }

  // 5. 商品分类字典（系统级基础数据，非模拟经营数据）
  const categories = [
    { code: 'NEW_PHONE', name: '新手机', sortOrder: 1 },
    { code: 'USED_PHONE', name: '二手机', sortOrder: 2 },
    { code: 'ACCESSORY', name: '配件', sortOrder: 3 },
    // 「维修配件」已按业务要求移除，不再初始化。
    // 「其他商品」固定排在最后，sortOrder 取大值，避免自建品类插到它后面。
    { code: 'OTHER', name: '其他商品', sortOrder: 999 },
  ]
  for (const c of categories) {
    await prisma.productCategory.upsert({
      where: { code: c.code },
      update: { name: c.name, sortOrder: c.sortOrder },
      create: c,
    })
  }

  // 6. 资金账户（每门店预置收款账户，属系统基础配置，初始余额为 0）
  const accountTypes = [
    { type: 'CASH', name: '现金' },
    { type: 'WECHAT', name: '微信收款' },
    { type: 'ALIPAY', name: '支付宝收款' },
    { type: 'BANK', name: '银行卡' },
  ]
  const allStores = await prisma.store.findMany({ select: { id: true } })
  for (const st of allStores) {
    for (const a of accountTypes) {
      const exists = await prisma.financeAccount.findFirst({
        where: { storeId: st.id, type: a.type },
      })
      if (!exists) {
        await prisma.financeAccount.create({
          data: { storeId: st.id, name: a.name, type: a.type, balance: '0.00' },
        })
      }
    }
  }

  // 7. 费用/收入分类字典（M5，系统级基础数据，两店共用）
  const expenseCategories = [
    { code: 'RENT', name: '房租', direction: 'OUT', sortOrder: 1 },
    { code: 'UTILITIES', name: '水电物业', direction: 'OUT', sortOrder: 2 },
    { code: 'SALARY', name: '工资', direction: 'OUT', sortOrder: 3 },
    { code: 'COMMISSION', name: '提成发放', direction: 'OUT', sortOrder: 4 },
    { code: 'OFFICE', name: '办公用品', direction: 'OUT', sortOrder: 5 },
    { code: 'LOGISTICS', name: '快递物流', direction: 'OUT', sortOrder: 6 },
    { code: 'MARKETING', name: '营销推广', direction: 'OUT', sortOrder: 7 },
    { code: 'REPAIR_COST', name: '维修耗材', direction: 'OUT', sortOrder: 8 },
    { code: 'TAX', name: '税费', direction: 'OUT', sortOrder: 9 },
    { code: 'TRAVEL', name: '差旅交通', direction: 'OUT', sortOrder: 10 },
    { code: 'OTHER_EXPENSE', name: '其他支出', direction: 'OUT', sortOrder: 99 },
    { code: 'OTHER_INCOME', name: '其他收入', direction: 'IN', sortOrder: 1 },
    { code: 'DEPOSIT_REFUND', name: '押金退回', direction: 'IN', sortOrder: 2 },
    { code: 'SCRAP_SALE', name: '废品回收', direction: 'IN', sortOrder: 3 },
  ]
  for (const c of expenseCategories) {
    await prisma.expenseCategory.upsert({
      where: { code: c.code },
      update: { name: c.name, direction: c.direction, sortOrder: c.sortOrder, isSystem: true },
      create: { ...c, isSystem: true, isActive: true },
    })
  }

  // 8. 初始老板账号（密码来自环境变量 BOSS_PASSWORD，不写入代码/仓库）
  const bossPassword = process.env.BOSS_PASSWORD
  if (bossPassword) {
    const existing = await prisma.user.findUnique({ where: { username: 'boss' } })
    if (!existing) {
      const boss = await prisma.user.create({
        data: {
          username: 'boss',
          passwordHash: await hashPassword(bossPassword),
          displayName: '老板',
          mustChangePassword: true,
          passwordChangedAt: new Date(),
        },
      })
      const bossRole = await prisma.role.findUniqueOrThrow({ where: { code: 'BOSS' } })
      await prisma.userRole.create({ data: { userId: boss.id, roleId: bossRole.id } })
      console.log('已创建初始老板账号 boss（首次登录需修改密码）')
    } else {
      console.log('老板账号 boss 已存在，跳过创建')
    }
  } else {
    console.log('提示：未设置 BOSS_PASSWORD 环境变量，跳过初始老板账号创建。')
    console.log('      创建命令示例：$env:BOSS_PASSWORD="您的密码"; npm run db:seed')
  }

  console.log('基础数据初始化完成：权限点、角色、门店、商品分类字典已就绪（未写入任何业务经营数据）')
}

main()
  .catch((error) => {
    console.error('初始化失败：', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
