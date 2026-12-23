export interface Item {
  price: number
  quantity: number
}

export interface Voucher {
  kind: 'percent' | 'amount'
  value: number
}

function discount(sum: number, voucher: Voucher): number {
  const off = voucher.kind === 'percent' ? (sum * voucher.value) / 100 : voucher.value
  return Math.min(sum, off)
}

export function total(items: Item[], voucher?: Voucher): number {
  const sum = items.reduce((acc, i) => acc + i.price * i.quantity, 0)
  return voucher === undefined ? sum : sum - discount(sum, voucher)
}
