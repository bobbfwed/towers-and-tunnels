// The simulation must give the same result in every browser. Some Math functions (sines,
// powers, roots, logarithms...) may round differently between browsers, Math.random and the
// clock differ by nature, and the DOM does not belong in the rules. This test reads every file
// in src/sim/ and fails if any of them appears in the code (comments are ignored).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../src/sim/', import.meta.url));
const FORBIDDEN = [
  /\bMath\s*\.\s*(random|sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|pow|exp|expm1|log|log2|log10|log1p|sqrt|cbrt|hypot|fround)\b/,
  /\*\*/,                                   // the power operator
  /\bDate\b/, /\bperformance\b/, /\bdocument\b/, /\bwindow\b/, /\bsetTimeout\b/, /\bsetInterval\b/,
  /\brequestAnimationFrame\b/, /\bcrypto\b/, /\bfetch\b/,
];

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

test('src/sim uses no browser-dependent maths, randomness, clock or DOM', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 5);
  for (const file of files) {
    const code = withoutComments(readFileSync(join(dir, file), 'utf8'));
    for (const pattern of FORBIDDEN) {
      const hit = code.match(pattern);
      assert.equal(hit, null, `${file} uses ${hit && hit[0]}`);
    }
  }
});
