import { expect, test } from 'vitest'
import { DEFAULT_SIZE_EXCLUDE } from '../src/config.js'
import { countSize } from '../src/size.js'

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
