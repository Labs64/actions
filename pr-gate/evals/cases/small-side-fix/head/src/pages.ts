export function pageCount(items: number, perPage: number): number {
  return Math.ceil(items / perPage)
}
