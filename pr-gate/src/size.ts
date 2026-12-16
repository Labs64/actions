import picomatch from 'picomatch'

export interface PrFile {
  path: string
  additions: number
  deletions: number
  patch?: string
  previousPath?: string
}

export function countSize(
  files: PrFile[],
  exclude: string[],
): { lines: number; files: number; excludedFiles: number } {
  const isExcluded = exclude.length > 0 ? picomatch(exclude, { dot: true }) : () => false
  let lines = 0
  let counted = 0
  let excludedFiles = 0
  for (const file of files) {
    if (isExcluded(file.path) || (file.previousPath !== undefined && isExcluded(file.previousPath))) {
      excludedFiles++
      continue
    }
    counted++
    lines += file.additions + file.deletions
  }
  return { lines, files: counted, excludedFiles }
}
