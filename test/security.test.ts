import { describe, expect, it } from 'vitest';
import { compactDescription } from '../src/description.js';
import { minifyOpenAPI } from '../src/minifier.js';
import { parseOpenAPI } from '../src/parser.js';
import { resolveOptions } from '../src/presets.js';
import type { Preset } from '../src/types.js';
import { validateOpenAPI } from '../src/validator.js';

const HEADER = 'openapi: 3.0.3\ninfo: {title: T, version: "1"}\npaths: {}\n';

describe('untrusted input', () => {
  it('rejects YAML whose aliases expand exponentially', () => {
    let yaml = `${HEADER}x-a0: &a0 [x,x,x,x,x,x,x,x,x,x]\n`;
    for (let i = 1; i <= 9; i++) {
      yaml += `x-a${i}: &a${i} [${Array(10)
        .fill(`*a${i - 1}`)
        .join(',')}]\n`;
    }
    expect(() => parseOpenAPI(yaml, 'yaml')).toThrow(/unreasonably large/);
  });

  it('still gives every YAML alias its own copy', () => {
    const spec = parseOpenAPI(
      `${HEADER}x-a: &shared {k: 1}\nx-b: *shared\n`,
      'yaml'
    );
    expect(spec['x-b']).toEqual({ k: 1 });
    expect(spec['x-b']).not.toBe(spec['x-a']);
  });

  it('keeps a "__proto__" key in YAML as plain data', () => {
    const spec = parseOpenAPI(
      `${HEADER}x-a:\n  __proto__:\n    description: injected\n`,
      'yaml'
    );
    const node = spec['x-a'] as Record<string, unknown>;
    expect(Object.keys(node)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(node)).toBe(Object.prototype);
    expect(node.description).toBeUndefined();
  });

  it('compacts hostile descriptions in linear time', () => {
    const started = performance.now();
    compactDescription('['.repeat(300_000));
    compactDescription('[a](x'.repeat(60_000));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('names extracted parameters in linear time', async () => {
    const parameter = {
      name: `${'_'.repeat(200_000)}a${'_'.repeat(200_000)}a`,
      in: 'query',
      schema: { type: 'string' },
    };
    const operation = {
      parameters: [parameter],
      responses: { '200': { description: 'OK' } },
    };
    const spec = {
      openapi: '3.0.3',
      info: { title: 'T', version: '1' },
      paths: { '/a': { get: operation }, '/b': { get: operation } },
    };
    const started = performance.now();
    await minifyOpenAPI(JSON.stringify(spec), 'json', resolveOptions('max'));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('rejects preset names that are not presets', () => {
    expect(() => resolveOptions('constructor' as Preset)).toThrow(
      /Unknown preset/
    );
  });
});

describe('validateOpenAPI', () => {
  const spec = (schema: unknown): string =>
    JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'T', version: '1' },
      paths: {
        '/a': {
          get: {
            responses: {
              '200': {
                description: 'OK',
                content: { 'application/json': { schema } },
              },
            },
          },
        },
      },
    });

  it('reports references that point at nothing', async () => {
    await expect(
      validateOpenAPI(spec({ $ref: '#/components/schemas/Missing' }), 'json')
    ).rejects.toThrow('Unresolved $ref: #/components/schemas/Missing');
  });

  it('reports documents that break the OpenAPI schema', async () => {
    await expect(
      validateOpenAPI(
        JSON.stringify({ openapi: '3.0.3', info: {}, paths: {} }),
        'json'
      )
    ).rejects.toThrow(/Schema validation failed/);
  });

  it('never opens files or URLs named by the specification', async () => {
    for (const ref of [
      '/nonexistent/secret.json#/x',
      'http://127.0.0.1:9/schema.json',
    ]) {
      await expect(
        validateOpenAPI(spec({ $ref: ref }), 'json')
      ).resolves.toBeUndefined();
    }
  });
});
