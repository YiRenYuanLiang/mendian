/**
 * 本地时区的日期字符串工具。
 *
 * 注意：不要用 new Date().toISOString().slice(0, 10) 取「今天」——toISOString()
 * 转成 UTC，在 GMT+8 凌晨 0:00-08:00 会得到前一天。本模块统一用本地年月日。
 *
 * 仅用于「取当前/相对今天」的场景；格式化数据库里已存储的日期请沿用原逻辑。
 */

/** 本地时区的 YYYY-MM-DD。 */
export function localDateStr(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 相对今天偏移 days 天的本地日期（如 -29 表示 30 天区间的起点）。 */
export function localDateOffset(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return localDateStr(d)
}

/** 本月第一天的本地日期。 */
export function localFirstDayOfMonth(offset = 0): string {
  const d = new Date()
  d.setMonth(d.getMonth() + offset, 1)
  return localDateStr(d)
}

/** 上月最后一天的本地日期。 */
export function localLastDayOfPrevMonth(): string {
  const d = new Date()
  d.setDate(0)
  return localDateStr(d)
}
