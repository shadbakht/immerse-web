import fs from 'fs';
import path from 'path';

// Both apps must time reading and word the range alike. Skipped where only this repo exists.
const mobile = path.resolve(__dirname, '../../../../Immerse/src');
const code = (file: string) => fs.readFileSync(file, 'utf-8').replace(/^\/\*\*[\s\S]*?\*\//, '').trim();

(fs.existsSync(mobile) ? test.each : test.skip.each)([
  ['reader/readingTrail.ts', 'readingTrail.ts'],
  ['utils/recapRange.ts', 'recapRange.ts'],
])('%s matches its web copy', (theirs, ours) => {
  expect(code(path.resolve(__dirname, '..', ours))).toBe(code(path.join(mobile, theirs)));
});
