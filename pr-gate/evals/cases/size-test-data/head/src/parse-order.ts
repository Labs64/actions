export interface OrderLine {
  sku: string
  quantity: number
  price: number
}

export interface Order {
  number: string
  lines: OrderLine[]
}

/** Parses the text a partner shop sends: `ORDER <number>`, then `<sku>;<quantity>;<price>` per line. */
export function parseOrder(text: string): Order {
  const [head = '', ...rest] = text.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'))
  const number = /^ORDER (\S+)$/.exec(head)?.[1]
  if (number === undefined) throw new Error('Missing order number')
  const lines = rest.map((line) => {
    const [sku, quantity, price] = line.split(';')
    if (!sku || !(Number(quantity) > 0) || !(Number(price) >= 0)) throw new Error(`Invalid line: ${line}`)
    return { sku, quantity: Number(quantity), price: Number(price) }
  })
  return { number, lines }
}
