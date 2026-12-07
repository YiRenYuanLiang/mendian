/**
 * 导航的纯数据与纯函数部分。
 *
 * 这个文件**不能** import 任何服务端模块（auth / prisma / next/headers）：
 * 客户端组件（底部标签栏、标签页落地页）要从这里取类型和工具函数，
 * 一旦混进服务端依赖，浏览器包会被连带拉进数据库连接，构建直接失败。
 *
 * 需要权限判断的 buildNav 放在 nav.ts（仅服务端组件引用）。
 */

export type NavTab = 'workbench' | 'business' | 'reports' | 'me'

export type NavItem = {
  href: string
  label: string
  /** nav-icons 里 ICONS 的键；缺失时按无图标渲染 */
  icon: string
  /** 桌面侧边栏的分组名，相同名会被聚合到一起 */
  group: string
  /** 手机端底部标签页归属 */
  tab: NavTab
  /** 手机端在标签页顶部置顶展示（高频入口） */
  quick?: boolean
}

export type TabDef = {
  key: NavTab
  label: string
  href: string
  icon: string
}

/**
 * 手机端底部四个标签。微信式布局的核心：功能按使用频率分成常驻标签，
 * 标签页内部用分组列表承载菜单，不再依赖汉堡菜单 + 侧滑抽屉。
 * 高频的放中间，低频的收进「我的」。
 */
export const TABS: TabDef[] = [
  { key: 'workbench', label: '工作台', href: '/', icon: 'dashboard' },
  { key: 'business', label: '业务', href: '/tabs/business', icon: 'business' },
  { key: 'reports', label: '报表', href: '/tabs/reports', icon: 'board' },
  { key: 'me', label: '我的', href: '/tabs/me', icon: 'me' },
]

export function tabHref(tab: NavTab): string {
  return TABS.find((t) => t.key === tab)?.href ?? '/'
}

/** 按 group 聚合，保持首次出现的顺序。 */
export function groupNav(items: NavItem[]): [string, NavItem[]][] {
  const map = new Map<string, NavItem[]>()
  for (const item of items) {
    const list = map.get(item.group) ?? []
    list.push(item)
    map.set(item.group, list)
  }
  return [...map.entries()]
}

/**
 * 当前路径命中哪个菜单项（返回 href，没命中返回空串）。
 *
 * 必须取**最长**匹配：/admin/sales-orders/new 既是「销售开单」自己，
 * 又落在「销售订单」的前缀里，不取最长会让两个菜单同时高亮。
 */
export function findActiveHref(items: NavItem[], pathname: string): string {
  let best = ''
  for (const item of items) {
    const hit =
      item.href === '/'
        ? pathname === '/'
        : pathname === item.href || pathname.startsWith(`${item.href}/`)
    if (hit && item.href.length > best.length) best = item.href
  }
  return best
}
