import { hasPermission, type AuthContext } from '@/lib/auth'
import type { NavItem } from '@/lib/nav-shared'

/**
 * 按当前用户权限生成菜单。桌面侧边栏与手机标签页共用这一份数据，
 * 只是呈现方式不同 —— 改菜单只需要改这里一处。
 *
 * 本文件仅供服务端组件引用（依赖 auth → prisma / next/headers）。
 * 客户端组件请从 nav-shared.ts 取类型与工具函数。
 */
export function buildNav(ctx: AuthContext): NavItem[] {
  const nav: NavItem[] = [
    { href: '/', label: '工作台', icon: 'dashboard', group: '工作台', tab: 'workbench' },
  ]

  // 商品与库存
  if (hasPermission(ctx, 'product.read')) {
    nav.push({ href: '/admin/products', label: '商品档案', icon: 'product', group: '商品与库存', tab: 'business' })
    nav.push({ href: '/admin/serial-numbers', label: '设备档案', icon: 'serial', group: '商品与库存', tab: 'business' })
  }
  if (hasPermission(ctx, 'purchase.read')) {
    nav.push({ href: '/admin/suppliers', label: '供应商', icon: 'supplier', group: '商品与库存', tab: 'business' })
    nav.push({ href: '/admin/purchase-orders', label: '采购订单', icon: 'purchase', group: '商品与库存', tab: 'business' })
  }
  if (hasPermission(ctx, 'inventory.write')) {
    nav.push({ href: '/admin/inventory/scan-in', label: '扫码入库', icon: 'scan', group: '商品与库存', tab: 'business', quick: true })
  }
  if (hasPermission(ctx, 'inventory.read')) {
    nav.push({ href: '/admin/inventory', label: '库存台账', icon: 'inventory', group: '商品与库存', tab: 'business' })
    nav.push({ href: '/admin/inventory-transactions', label: '库存流水', icon: 'inventoryFlow', group: '商品与库存', tab: 'business' })
    nav.push({ href: '/admin/transfers', label: '门店调拨', icon: 'transfer', group: '商品与库存', tab: 'business' })
    nav.push({ href: '/admin/stocktakings', label: '库存盘点', icon: 'stocktaking', group: '商品与库存', tab: 'business' })
  }

  // 销售
  if (hasPermission(ctx, 'sale.write')) {
    nav.push({ href: '/admin/sales-orders/new', label: '销售开单', icon: 'cashier', group: '销售', tab: 'business', quick: true })
  }
  if (hasPermission(ctx, 'sale.read')) {
    nav.push({ href: '/admin/sales-orders', label: '销售订单', icon: 'salesOrder', group: '销售', tab: 'business' })
    nav.push({ href: '/admin/customers', label: '客户档案', icon: 'customer', group: '销售', tab: 'business' })
    nav.push({ href: '/admin/sales-stats', label: '销售统计', icon: 'salesStats', group: '销售', tab: 'business' })
  }
  if (hasPermission(ctx, 'commission.read')) {
    nav.push({ href: '/admin/commission-records', label: '提成记录', icon: 'commission', group: '销售', tab: 'business' })
  }
  if (hasPermission(ctx, 'commission.write')) {
    nav.push({ href: '/admin/commission-rules', label: '提成规则', icon: 'commissionRule', group: '销售', tab: 'business' })
  }

  // 运营商
  if (hasPermission(ctx, 'carrier.read')) {
    nav.push({ href: '/admin/carrier', label: '业务登记', icon: 'carrier', group: '运营商', tab: 'business' })
    nav.push({ href: '/admin/carrier/rebates', label: '返利台账', icon: 'rebate', group: '运营商', tab: 'business' })
    nav.push({ href: '/admin/carrier/plans', label: '套餐字典', icon: 'plan', group: '运营商', tab: 'business' })
  }

  // 维修
  if (hasPermission(ctx, 'repair.read')) {
    nav.push({ href: '/admin/repair', label: '维修工单', icon: 'repair', group: '维修', tab: 'business' })
  }

  // 报表
  if (hasPermission(ctx, 'report.view')) {
    nav.push({ href: '/admin/reports', label: '经营看板', icon: 'board', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/sales', label: '销售报表', icon: 'salesReport', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/profit', label: '利润分析', icon: 'profit', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/inventory', label: '库存分析', icon: 'inventoryReport', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/employees', label: '员工业绩', icon: 'employeePerf', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/stores', label: '门店对比', icon: 'storeCompare', group: '报表', tab: 'reports' })
    nav.push({ href: '/admin/reports/operations', label: '日志与问题统计', icon: 'opsStats', group: '报表', tab: 'reports' })
  }

  // 财务
  if (hasPermission(ctx, 'finance.read')) {
    nav.push({ href: '/admin/finance-overview', label: '财务总览', icon: 'finance', group: '财务', tab: 'reports' })
    nav.push({ href: '/admin/finance-accounts', label: '资金账户', icon: 'account', group: '财务', tab: 'reports' })
  }
  if (hasPermission(ctx, 'finance.write')) {
    nav.push({ href: '/admin/finance-manual', label: '日常收支', icon: 'manual', group: '财务', tab: 'reports' })
  }
  if (hasPermission(ctx, 'finance.read')) {
    nav.push({ href: '/admin/finance-transactions', label: '收支流水', icon: 'financeFlow', group: '财务', tab: 'reports' })
    nav.push({ href: '/admin/receivables', label: '应收管理', icon: 'receivable', group: '财务', tab: 'reports' })
    nav.push({ href: '/admin/payables', label: '应付管理', icon: 'payable', group: '财务', tab: 'reports' })
    nav.push({ href: '/admin/reconciliations', label: '收银对账', icon: 'reconciliation', group: '财务', tab: 'reports' })
    nav.push({ href: '/admin/expense-categories', label: '费用分类', icon: 'expenseCategory', group: '财务', tab: 'reports' })
  }

  // 协同
  if (hasPermission(ctx, 'worklog.write') || hasPermission(ctx, 'worklog.read')) {
    nav.push({ href: '/admin/work-logs', label: '工作日志', icon: 'worklog', group: '协同', tab: 'me' })
  }
  if (hasPermission(ctx, 'problem.read')) {
    nav.push({ href: '/admin/problems', label: '问题处理', icon: 'problem', group: '协同', tab: 'me' })
  }
  if (hasPermission(ctx, 'knowledge.read')) {
    nav.push({ href: '/admin/knowledge', label: '知识库', icon: 'knowledge', group: '协同', tab: 'me' })
  }

  // 系统
  if (hasPermission(ctx, 'employee.read')) {
    nav.push({ href: '/admin/employees', label: '员工档案', icon: 'employee', group: '系统', tab: 'me' })
  }
  if (hasPermission(ctx, 'user.read')) {
    nav.push({ href: '/admin/users', label: '用户管理', icon: 'user', group: '系统', tab: 'me' })
  }
  if (hasPermission(ctx, 'role.read')) {
    nav.push({ href: '/admin/roles', label: '角色权限', icon: 'role', group: '系统', tab: 'me' })
  }
  if (hasPermission(ctx, 'store.read')) {
    nav.push({ href: '/admin/stores', label: '门店管理', icon: 'store', group: '系统', tab: 'me' })
  }
  if (hasPermission(ctx, 'audit.read')) {
    nav.push({ href: '/admin/audit-logs', label: '操作日志', icon: 'audit', group: '系统', tab: 'me' })
  }

  return nav
}
