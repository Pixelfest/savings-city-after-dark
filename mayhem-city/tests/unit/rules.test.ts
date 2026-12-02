import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The clock rule: game code gets time from the simulation clock and random numbers from the
 * seeded Rng, so slow motion, pausing and repeatable tests work for everything.
 */
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const FORBIDDEN = [/\bMath\.random\s*\(/, /\bDate\.now\s*\(/, /\bperformance\.now\s*\(/, /\bnew Date\s*\(/, /\bset(Timeout|Interval)\s*\(/];
/** The frame loop is the one place that reads real time. */
const ALLOWED = new Set(['game/loop.ts']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('the clock rule', () => {
  it('no real time or Math.random outside the frame loop', () => {
    const problems: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/');
      if (ALLOWED.has(rel)) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.trim().startsWith('*') || line.trim().startsWith('//')) return;
          for (const re of FORBIDDEN) if (re.test(line)) problems.push(`src/${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(problems).toEqual([]);
  });
});
