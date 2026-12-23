export interface Line {
  price: number
  quantity: number
}

export function checkout(lines: Line[]): number {
  return lines.reduce((sum, l) => sum + l.price * l.quantity, 0)
}
