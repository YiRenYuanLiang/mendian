import { createElement, type ComponentProps } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Boxes,
  Briefcase,
  Calculator,
  CircleUser,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FileClock,
  HandCoins,
  History,
  IdCard,
  Landmark,
  LayoutDashboard,
  LineChart,
  ListOrdered,
  NotebookPen,
  Package,
  PackageSearch,
  Percent,
  PieChart,
  ReceiptText,
  Scale,
  ScanLine,
  ShieldCheck,
  Signal,
  Smartphone,
  Store,
  Tags,
  TrendingUp,
  Truck,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react'

import { cn } from '@/lib/utils'

type LucideProps = ComponentProps<LucideIcon>

/**
 * 给图标统一套上页面主色（--primary，#3b9eff）。
 *
 * 根因：之前图标颜色靠父级文字色继承，未选中项落在 text-foreground/70、
 * text-muted-foreground 这些灰上，和蓝色主视觉不是一套语言。
 * 这里集中染一次，45 个导航图标在图标轨、手机底栏、完整菜单、标签落地页
 * 四处同时生效；调用方仍可用 className 覆盖（twMerge 后写的颜色类胜出），
 * 放在实心蓝底上的图标显式传 text-primary-foreground 反白即可。
 */
function withPrimary(Icon: LucideIcon): LucideIcon {
  const Wrapped = ({ className, ...rest }: LucideProps) =>
    createElement(Icon, { ...rest, className: cn('text-primary', className) })
  Wrapped.displayName = `PrimaryIcon(${Icon.displayName ?? 'Icon'})`
  return Wrapped as unknown as LucideIcon
}

/**
 * 图标以字符串传递：服务端组件不能把函数（组件）传给客户端组件。
 * 桌面侧边栏、手机标签页、标签页落地页共用这一份映射。
 */
const BASE_ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  business: Briefcase,
  me: CircleUser,
  product: Package,
  serial: Smartphone,
  supplier: Truck,
  purchase: ClipboardList,
  scan: ScanLine,
  inventory: Boxes,
  inventoryFlow: History,
  transfer: ArrowRightLeft,
  stocktaking: ClipboardCheck,
  cashier: Calculator,
  salesOrder: ReceiptText,
  customer: Users,
  salesStats: TrendingUp,
  commission: Coins,
  commissionRule: Percent,
  finance: Wallet,
  account: Landmark,
  manual: HandCoins,
  financeFlow: ListOrdered,
  receivable: ArrowDownLeft,
  payable: ArrowUpRight,
  reconciliation: Scale,
  expenseCategory: Tags,
  board: BarChart3,
  salesReport: LineChart,
  profit: PieChart,
  inventoryReport: PackageSearch,
  employeePerf: UserCheck,
  storeCompare: Store,
  opsStats: Activity,
  worklog: NotebookPen,
  problem: AlertCircle,
  knowledge: BookOpen,
  user: UserCog,
  employee: IdCard,
  role: ShieldCheck,
  store: Store,
  audit: FileClock,
  carrier: Signal,
  rebate: HandCoins,
  plan: Tags,
  repair: Wrench,
}

/** 全部套主色后导出，键集合与 BASE_ICONS 完全一致。 */
export const ICONS: Record<string, LucideIcon> = Object.fromEntries(
  Object.entries(BASE_ICONS).map(([key, Icon]) => [key, withPrimary(Icon)]),
)
