export interface Item {
  price: number
  quantity: number
}

export function total(items: Item[]): number {
  return items.reduce((sum, i) => sum + i.price * i.quantity, 0)
}
