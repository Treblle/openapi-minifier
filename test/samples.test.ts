import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { minifyOpenAPI } from '../src/minifier.js';
import { parseOpenAPI } from '../src/parser.js';
import { PRESET_NAMES, resolveOptions } from '../src/presets.js';
import { findDanglingRefs } from '../src/refs.js';
import { validateOpenAPI } from '../src/validator.js';

type Json = Record<string, any>;

const samples = [
  'jira.json',
  'stripe.json',
  'openapi.yml',
  'tarnholt-claims.json',
];
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Lists "<location>: <property names>" for every properties map inside a schema. */
function propertyMaps(
  schema: unknown,
  location: string,
  out: string[] = []
): string[] {
  if (Array.isArray(schema)) {
    schema.forEach((item, i) => propertyMaps(item, `${location}/${i}`, out));
  } else if (isObject(schema)) {
    for (const [key, value] of Object.entries(schema)) {
      if (
        ['example', 'examples', 'default', 'enum', 'const'].includes(key) ||
        key.startsWith('x-')
      )
        continue;
      if (key === 'properties' && isObject(value)) {
        out.push(`${location}: ${Object.keys(value).join(',')}`);
        for (const [name, property] of Object.entries(value))
          propertyMaps(property, `${location}/${name}`, out);
      } else {
        propertyMaps(value, `${location}/${key}`, out);
      }
    }
  }
  return out;
}

describe.each(samples)('sample %s', (file) => {
  const format = file.endsWith('.json') ? 'json' : 'yaml';
  const content = readFileSync(
    fileURLToPath(new URL(`../samples/${file}`, import.meta.url)),
    'utf-8'
  );
  const input = parseOpenAPI(content, format) as Json;

  it.each(PRESET_NAMES)(
    '%s output is a valid, faithful spec',
    async (preset) => {
      const { minifiedContent, stats } = await minifyOpenAPI(
        content,
        format,
        resolveOptions(preset),
        'json'
      );
      const output = JSON.parse(minifiedContent) as Json;

      expect(findDanglingRefs(output)).toEqual([]);
      await expect(
        validateOpenAPI(minifiedContent, 'json')
      ).resolves.toBeUndefined();

      // Every surviving component schema still declares exactly the same properties.
      for (const [name, schema] of Object.entries(
        output.components?.schemas ?? {}
      )) {
        if (!(name in input.components.schemas)) continue;
        expect(propertyMaps(schema, name)).toEqual(
          propertyMaps(input.components.schemas[name], name)
        );
      }

      if (preset === 'min') {
        expect(output).toEqual(input);
      } else {
        expect(stats.reductionPercentage).toBeGreaterThan(60);
      }
    },
    60_000
  );
});
