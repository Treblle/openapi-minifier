import { minifySpec } from '../src/minifier.js';
import { resolveOptions } from '../src/presets.js';
import type { MinificationOptions, OpenAPISpec, Preset } from '../src/types.js';

type Json = Record<string, any>;

/** Minifies a copy of `spec` and returns the result. */
export function minify(
  spec: Json,
  preset: Preset = 'balanced',
  overrides: Partial<MinificationOptions> = {}
): Json {
  const copy = structuredClone(spec) as OpenAPISpec;
  minifySpec(copy, resolveOptions(preset, overrides));
  return copy;
}

export function baseSpec(extra: Json = {}): Json {
  return {
    openapi: '3.0.3',
    info: { title: 'Test', version: '1.0.0' },
    paths: {},
    ...extra,
  };
}

export function operation(extra: Json = {}): Json {
  return { responses: { '200': { description: 'OK' } }, ...extra };
}
