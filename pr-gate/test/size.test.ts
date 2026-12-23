import { describe, expect, it, test } from 'vitest'
import { DEFAULT_SIZE_EXCLUDE } from '../src/config.js'
import { countSize, linesWithoutTestData, smallestPartLines } from '../src/size.js'

test('counts additions+deletions minus excluded', () =>
  expect(
    countSize(
      [
        { path: 'a.ts', additions: 10, deletions: 5 },
        { path: 'x/package-lock.json', additions: 900, deletions: 0 },
      ],
      DEFAULT_SIZE_EXCLUDE,
    ),
  ).toEqual({ lines: 15, files: 1, excludedFiles: 1 }))

test('renamed file is excluded when its previous path matches', () =>
  expect(
    countSize([{ path: 'new.txt', previousPath: 'yarn.lock', additions: 4, deletions: 4 }], DEFAULT_SIZE_EXCLUDE),
  ).toEqual({ lines: 0, files: 0, excludedFiles: 1 }))

test('dotfiles match globs', () =>
  expect(countSize([{ path: '.github/a.yml', additions: 2, deletions: 1 }], ['.github/**'])).toEqual({
    lines: 0,
    files: 0,
    excludedFiles: 1,
  }))

describe('smallestPartLines', () => {
  const files = [
    { path: 'a.ts', additions: 40, deletions: 10 },
    { path: 'b.ts', additions: 5, deletions: 3 },
    { path: 'c.md', additions: 2, deletions: 0 },
    { path: 'yarn.lock', additions: 900, deletions: 0 },
    { path: 'new.ts', previousPath: 'old.ts', additions: 1, deletions: 1 },
  ]
  const lines = (split: { files: string[] }[]) => smallestPartLines(split, files, DEFAULT_SIZE_EXCLUDE)

  it('returns the changed lines of the smallest part', () =>
    expect(lines([{ files: ['a.ts'] }, { files: ['b.ts', 'c.md'] }])).toBe(10))
  it('counts a file listed under several parts in each', () =>
    expect(lines([{ files: ['a.ts'] }, { files: ['a.ts', 'b.ts'] }])).toBe(50))
  it('does not count size-excluded files', () => expect(lines([{ files: ['a.ts'] }, { files: ['yarn.lock'] }])).toBe(0))
  it('matches a renamed file by its previous path', () => expect(lines([{ files: ['a.ts'] }, { files: ['old.ts'] }])).toBe(2))
  it('cannot measure a split with fewer than two parts', () => expect(lines([{ files: ['a.ts'] }])).toBeUndefined())
  it('cannot measure a part that names no file of the pull request', () =>
    expect(lines([{ files: ['a.ts'] }, { files: ['missing.ts'] }])).toBeUndefined())
})

describe('linesWithoutTestData', () => {
  const files = [
    { path: 'src/a.ts', additions: 40, deletions: 10 },
    { path: 'test/data/x.json', additions: 300, deletions: 0 },
    { path: 'test/data/deep/y.json', additions: 200, deletions: 0 },
    { path: 'test/data.ts', additions: 7, deletions: 0 },
    { path: 'yarn.lock', additions: 900, deletions: 0 },
  ]
  const lines = (testData: string[]) => linesWithoutTestData(testData, files, DEFAULT_SIZE_EXCLUDE)

  it('leaves out named files and everything under named folders', () => {
    expect(lines(['test/data/x.json'])).toBe(257)
    expect(lines(['test/data/'])).toBe(57)
    expect(lines(['./test/data/**'])).toBe(57)
  })
  it('counts files that an entry does not name exactly', () =>
    expect(lines(['', '/', './', '**', 'test/data', 'missing.json'])).toBe(557))
})
