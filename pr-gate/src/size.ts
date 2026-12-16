import picomatch from 'picomatch'

export interface PrFile {
  path: string
  additions: number
  deletions: number
  patch?: string
  previousPath?: string
}

/** Whether a file matches `size-exclude`, by its path or, for a rename, its previous path. */
export function sizeExcluder(exclude: string[]): (file: PrFile) => boolean {
  if (exclude.length === 0) return () => false
  const matches = picomatch(exclude, { dot: true })
  return (file) => matches(file.path) || (file.previousPath !== undefined && matches(file.previousPath))
}

export function countSize(
  files: PrFile[],
  exclude: string[],
): { lines: number; files: number; excludedFiles: number } {
  const isExcluded = sizeExcluder(exclude)
  let lines = 0
  let counted = 0
  let excludedFiles = 0
  for (const file of files) {
    if (isExcluded(file)) {
      excludedFiles++
      continue
    }
    counted++
    lines += file.additions + file.deletions
  }
  return { lines, files: counted, excludedFiles }
}
