export function pageCount(items: number, perPage: number): number {
  return Math.floor(items / perPage)
}
