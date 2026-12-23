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

/**
 * Changed lines of the smallest part of a split, counted like the PR size; a file listed under
 * several parts counts fully in each. Undefined when there are fewer than two parts or a part names
 * no file of the pull request, because such a split cannot be measured.
 */
export function smallestPartLines(split: { files: string[] }[], files: PrFile[], exclude: string[]): number | undefined {
  if (split.length < 2) return undefined
  const isExcluded = sizeExcluder(exclude)
  let smallest: number | undefined
  for (const part of split) {
    const own = files.filter((f) => part.files.includes(f.path) || (f.previousPath !== undefined && part.files.includes(f.previousPath)))
    if (own.length === 0) return undefined
    const lines = own.reduce((n, f) => (isExcluded(f) ? n : n + f.additions + f.deletions), 0)
    if (smallest === undefined || lines < smallest) smallest = lines
  }
  return smallest
}

/** Changed lines counted like the PR size, without the test data the agent named: file paths, or folders ending in "/". */
export function linesWithoutTestData(testData: string[], files: PrFile[], exclude: string[]): number {
  const entries = testData.map((e) => e.trim().replace(/^\.\//, '').replace(/\/\*\*$/, '/'))
  // An entry matches only what it names, so a wrong one leaves its files counted.
  const isTestData = (path: string): boolean =>
    entries.some((e) => path === e || (e.length > 1 && e.endsWith('/') && path.startsWith(e)))
  return countSize(files.filter((f) => !isTestData(f.path)), exclude).lines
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
