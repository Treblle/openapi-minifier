import { JSON_SCHEMA, dump, load } from 'js-yaml';
import type { OpenAPISpec } from './types.js';

type Format = 'json' | 'yaml';

// A document without aliases cannot hold more nodes than it has characters,
// so only alias expansion can exceed this budget.
const MIN_NODE_BUDGET = 1_000_000;

/**
 * Parses JSON or YAML into plain data. YAML aliases produce shared object
 * references; the minifier edits the document in place, so each alias becomes
 * its own copy. The copy is bounded, so a few nested aliases cannot expand
 * into gigabytes ("billion laughs").
 */
export function loadDocument(content: string, format: Format): unknown {
  if (format !== 'yaml') return JSON.parse(content);

  const budget = {
    left: Math.max(MIN_NODE_BUDGET, content.length * 2),
  };
  return expandAliases(load(content, { schema: JSON_SCHEMA }), budget);
}

function expandAliases(value: unknown, budget: { left: number }): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (--budget.left < 0) {
    throw new Error('YAML aliases expand to an unreasonably large document');
  }
  if (Array.isArray(value)) {
    return value.map((item) => expandAliases(item, budget));
  }
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const child = expandAliases(
      (value as Record<string, unknown>)[key],
      budget
    );
    // Plain assignment to "__proto__" would replace the prototype.
    if (key === '__proto__') {
      Object.defineProperty(copy, key, {
        value: child,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      copy[key] = child;
    }
  }
  return copy;
}

export function parseOpenAPI(content: string, format: Format): OpenAPISpec {
  try {
    const spec = loadDocument(content, format);

    if (!spec || typeof spec !== 'object') {
      throw new Error('Invalid OpenAPI specification: not an object');
    }

    const openApiSpec = spec as OpenAPISpec;

    // Basic structure validation
    if (!openApiSpec.openapi) {
      throw new Error('Missing "openapi" field');
    }

    if (!openApiSpec.info) {
      throw new Error('Missing "info" field');
    }

    if (!openApiSpec.paths) {
      throw new Error('Missing "paths" field');
    }

    return openApiSpec;
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(
        `Failed to parse OpenAPI specification: ${error.message}`,
        { cause: error }
      );
    }
    throw new Error('Failed to parse OpenAPI specification: Unknown error', {
      cause: error,
    });
  }
}

export function serializeOpenAPI(spec: OpenAPISpec, format: Format): string {
  try {
    if (format === 'yaml') {
      return dump(spec, {
        indent: 2,
        lineWidth: -1,
        noRefs: true,
        sortKeys: false,
      });
    } else {
      // Use compact JSON formatting (no whitespace) for maximum size reduction
      return JSON.stringify(spec);
    }
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(
        `Failed to serialize OpenAPI specification: ${error.message}`,
        { cause: error }
      );
    }
    throw new Error(
      'Failed to serialize OpenAPI specification: Unknown error',
      { cause: error }
    );
  }
}
