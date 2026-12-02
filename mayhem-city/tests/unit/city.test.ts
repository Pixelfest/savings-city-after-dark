import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCity, validateCity } from '../../src/core/city';
import { SCENARIOS } from '../../src/scenarios';

const citiesDir = fileURLToPath(new URL('../../public/cities/', import.meta.url));
const cityFiles = readdirSync(citiesDir).filter((f) => f.endsWith('.json'));

describe('city files', () => {
  it.each(cityFiles)('%s is valid', (file) => {
    const data = JSON.parse(readFileSync(citiesDir + file, 'utf8'));
    expect(validateCity(data)).toEqual([]);
  });

  it('every scenario points at an existing city file', () => {
    for (const s of SCENARIOS) expect(cityFiles).toContain(`${s.city}.json`);
  });

  it('lists every problem in a bad file', () => {
    const errors = validateCity({
      format: 'other',
      version: 1,
      name: 'x',
      seed: 'a',
      ground: { size: 1 },
      player: { x: 0, z: 0 },
      people: [{ id: 'a', x: 0, z: 0, facing: 0 }, { id: 'a', x: 1, z: 0, facing: 0 }],
    });
    expect(errors).toEqual([
      'format: expected "mayhem-city"',
      'seed: expected a number',
      'ground.size: expected a number from 10 to 5000',
      'player.facing: expected a number',
      'people[1].id: duplicate "a"',
    ]);
    expect(() => parseCity({})).toThrow(/Invalid city file/);
  });
});
