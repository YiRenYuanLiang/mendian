import Decimal from 'decimal.js'

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP })

export type Amount = Decimal.Instance

export function dec(value: Decimal.Value): Amount {
  return new Decimal(value)
}

export function sum(values: Decimal.Value[]): Amount {
  return values.reduce<Amount>((acc, value) => acc.plus(value), new Decimal(0))
}

export function multiply(a: Decimal.Value, b: Decimal.Value): Amount {
  return new Decimal(a).times(b)
}

/** 写库前统一转为两位小数的字符串，禁止浮点参与金额运算 */
export function toDbAmount(value: Decimal.Value): string {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
}

/** 展示用：千分位 + 两位小数 */
export function formatAmount(value: Decimal.Value): string {
  return new Decimal(value).toDecimalPlaces(2).toNumber().toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
