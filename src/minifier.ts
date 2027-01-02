import {
  compactDescription,
  minimalResponseDescription,
} from './description.js';
import { extractCommonComponents } from './extract.js';
import {
  filterSpec,
  isFilterActive,
  type OperationFilter,
} from './operations.js';
import { parseOpenAPI, serializeOpenAPI } from './parser.js';
import { removeUnusedComponents } from './refs.js';
import type {
  MinificationOptions,
  MinificationResult,
  OpenAPISpec,
  RemovedElements,
} from './types.js';
import { isObject } from './utils.js';
import {
  HTTP_METHODS,
  traverse,
  type NodeKind,
  type Obj,
  type VisitContext,
} from './walker.js';

export interface MinifyResult {
  minifiedContent: string;
  stats: MinificationResult;
}

export async function minifyOpenAPI(
  content: string,
  inputFormat: 'json' | 'yaml',
  options: MinificationOptions,
  outputFormat?: 'json' | 'yaml',
  filter?: OperationFilter
): Promise<MinifyResult> {
  let spec = parseOpenAPI(content, inputFormat);
  let operations: MinificationResult['operations'];
  if (filter !== undefined && isFilterActive(filter)) {
    const filtered = filterSpec(spec, filter);
    spec = filtered.spec;
    operations = { total: filtered.total, kept: filtered.kept };
  }
  const removedElements = minifySpec(spec, options);
  const minifiedContent = serializeOpenAPI(spec, outputFormat || inputFormat);

  const originalSize = Buffer.byteLength(content, 'utf-8');
  const minifiedSize = Buffer.byteLength(minifiedContent, 'utf-8');
  const reductionPercentage =
    originalSize === 0
      ? 0
      : ((originalSize - minifiedSize) / originalSize) * 100;

  return {
    minifiedContent,
    stats: {
      originalSize,
      minifiedSize,
      reductionPercentage,
      removedElements,
      ...(operations ? { operations } : {}),
    },
  };
}

/**
 * Minifies a parsed OpenAPI document in place and reports what was removed.
 */
export function minifySpec(
  spec: OpenAPISpec,
  options: MinificationOptions
): RemovedElements {
  const removed: RemovedElements = {
    examples: 0,
    descriptions: 0,
    summaries: 0,
    tags: 0,
    extensions: 0,
    deprecatedPaths: 0,
    deprecatedOperations: 0,
    extractedResponses: 0,
    extractedSchemas: 0,
    extractedParameters: 0,
    unusedComponents: 0,
  };

  // `min` (and no preset) only applies what the options ask for explicitly.
  const cleanup = options.preset === 'max' || options.preset === 'balanced';

  if (options.removeDeprecated) {
    removeDeprecated(spec, removed);
  }

  const minifier = new Minifier(options, removed, cleanup);
  minifier.minifyRoot(spec);
  traverse(spec, minifier.visit);

  // Extraction runs on the minified document so that objects which differed
  // only in removed fields are merged.
  const extracted = extractCommonComponents(spec, {
    schemas: options.extractCommonSchemas,
    parameters: options.extractCommonParameters === true,
    responses: options.extractCommonResponses,
  });
  removed.extractedSchemas = extracted.schemas;
  removed.extractedParameters = extracted.parameters;
  removed.extractedResponses = extracted.responses;

  if (
    cleanup ||
    removed.deprecatedPaths > 0 ||
    removed.deprecatedOperations > 0
  ) {
    removed.unusedComponents = removeUnusedComponents(spec);
  }

  return removed;
}

function removeDeprecated(spec: Obj, removed: RemovedElements): void {
  const paths = spec.paths;
  if (!isObject(paths)) return;

  for (const pathName of Object.keys(paths)) {
    const pathItem = paths[pathName];
    if (!isObject(pathItem)) continue;

    if (pathItem.deprecated === true) {
      delete paths[pathName];
      removed.deprecatedPaths++;
      continue;
    }

    let remaining = 0;
    let deleted = 0;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (operation === undefined) continue;
      if (isObject(operation) && operation.deprecated === true) {
        delete pathItem[method];
        deleted++;
      } else {
        remaining++;
      }
    }

    removed.deprecatedOperations += deleted;
    if (deleted > 0 && remaining === 0) {
      delete paths[pathName];
      removed.deprecatedPaths++;
    }
  }
}

// Validation constraints and annotations that say little about how to call
// the API. `format`, `nullable` and schema-valued `additionalProperties` are
// part of the data shape and are never removed: without `format`, a reader
// cannot tell a date from a date and time.
const BALANCED_SCHEMA_KEYWORDS = [
  'pattern',
  'title',
  'default',
  'readOnly',
  'writeOnly',
  'deprecated',
];
const MAX_SCHEMA_KEYWORDS = [
  ...BALANCED_SCHEMA_KEYWORDS,
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'multipleOf',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
];

// Schema keywords that mean the same absent as when set to false.
const SCHEMA_FALSE_DEFAULTS = [
  'deprecated',
  'readOnly',
  'writeOnly',
  'nullable',
  'uniqueItems',
];

class Minifier {
  private readonly schemaKeywords: readonly string[];

  constructor(
    private readonly options: MinificationOptions,
    private readonly removed: RemovedElements,
    /** Apply lossless cleanups: spec defaults and empty containers. */
    private readonly cleanup: boolean
  ) {
    this.schemaKeywords =
      options.preset === 'max'
        ? MAX_SCHEMA_KEYWORDS
        : options.preset === 'balanced'
          ? BALANCED_SCHEMA_KEYWORDS
          : [];
  }

  /** Handles the parts of the document root that the traversal does not visit. */
  minifyRoot(spec: Obj): void {
    this.stripExtensions(spec);

    if (isObject(spec.info)) {
      const info = spec.info;
      this.minifyDescription(info);
      this.dropSummary(info);
      this.stripExtensions(info);
      if (isObject(info.contact)) this.stripExtensions(info.contact);
      if (isObject(info.license)) this.stripExtensions(info.license);
    }

    if (Array.isArray(spec.tags)) {
      spec.tags = spec.tags.map((tag) => this.minifyTag(tag));
      if (this.cleanup && (spec.tags as unknown[]).length === 0)
        delete spec.tags;
    }

    this.minifyExternalDocs(spec);
    if (
      this.cleanup &&
      Array.isArray(spec.servers) &&
      spec.servers.length === 0
    )
      delete spec.servers;

    for (const key of ['paths', 'webhooks', 'components']) {
      if (isObject(spec[key])) this.stripExtensions(spec[key] as Obj);
    }

    const components = spec.components;
    if (
      isObject(components) &&
      !this.options.keepExamples &&
      'examples' in components
    ) {
      delete components.examples;
      this.removed.examples++;
    }
  }

  readonly visit = (kind: NodeKind, node: Obj, ctx: VisitContext): void => {
    switch (kind) {
      case 'reference':
        // Reference Objects may only carry summary/description overrides.
        this.minifyDescription(node);
        this.dropSummary(node);
        return;

      case 'schema':
        this.minifySchema(node);
        break;

      case 'parameter':
      case 'header':
        this.minifyDescription(node);
        this.dropExamples(node);
        if (this.cleanup) this.dropParameterDefaults(node, kind);
        break;

      case 'operation':
        this.minifyOperation(node);
        break;

      case 'response': {
        const statusCode =
          ctx.parentKind === 'operation' ? String(ctx.key) : undefined;
        this.minifyResponseDescription(node, statusCode);
        break;
      }

      case 'mediaType':
        this.dropExamples(node);
        if (this.options.removeEncoding) delete node.encoding;
        break;

      case 'requestBody':
        this.minifyDescription(node);
        if (this.cleanup && node.required === false) delete node.required;
        break;

      case 'pathItem':
        this.minifyDescription(node);
        this.dropSummary(node);
        if (this.cleanup) this.dropEmptyArrays(node, ['parameters', 'servers']);
        break;

      case 'server':
        this.minifyDescription(node);
        if (isObject(node.variables)) {
          for (const variable of Object.values(node.variables)) {
            if (isObject(variable)) {
              this.minifyDescription(variable);
              this.stripExtensions(variable);
            }
          }
        }
        break;

      case 'link':
      case 'securityScheme':
        this.minifyDescription(node);
        break;

      case 'callback':
      case 'encoding':
        break;
    }

    this.stripExtensions(node);
  };

  private minifyOperation(operation: Obj): void {
    this.minifyDescription(operation);
    this.dropSummary(operation);
    this.minifyExternalDocs(operation);

    if (isObject(operation.responses)) {
      this.stripExtensions(operation.responses);
      if (this.options.removeErrorResponses)
        dropErrorResponses(operation.responses);
    }

    if (this.cleanup) {
      if (operation.deprecated === false) delete operation.deprecated;
      this.dropEmptyArrays(operation, ['parameters', 'tags', 'servers']);
    }
  }

  private minifySchema(schema: Obj): void {
    const mode = this.options.keepDescriptions;
    if (mode === 'none') {
      this.minifyDescription(schema);
    } else if (
      (mode === 'schema-only' || mode === 'compact') &&
      typeof schema.description === 'string'
    ) {
      schema.description = compactDescription(schema.description);
    }
    if (this.cleanup && schema.description === '') delete schema.description;

    this.dropExamples(schema);
    this.minifyExternalDocs(schema);

    for (const keyword of this.schemaKeywords) {
      delete schema[keyword];
    }

    if (
      this.options.preset === 'max' &&
      typeof schema.additionalProperties === 'boolean'
    ) {
      delete schema.additionalProperties;
    }

    if (this.cleanup) {
      for (const keyword of SCHEMA_FALSE_DEFAULTS) {
        if (schema[keyword] === false) delete schema[keyword];
      }
      this.dropEmptyArrays(schema, ['required']);
    }
  }

  private minifyResponseDescription(
    response: Obj,
    statusCode: string | undefined
  ): void {
    const mode = this.options.keepDescriptions;
    const description = response.description;

    // The spec requires a description, so it is shortened rather than removed.
    if (typeof description !== 'string' || description === '') {
      response.description = minimalResponseDescription(statusCode);
    } else if (mode === 'none') {
      const minimal = minimalResponseDescription(statusCode);
      if (description !== minimal) {
        response.description = minimal;
        this.removed.descriptions++;
      }
    } else if (mode === 'schema-only' || mode === 'compact') {
      response.description =
        compactDescription(description) ||
        minimalResponseDescription(statusCode);
    }
  }

  private minifyTag(tag: unknown): unknown {
    if (!isObject(tag)) return tag;
    if (this.options.keepTags) {
      this.stripExtensions(tag);
      return tag;
    }
    if (!('name' in tag)) return tag;
    if (Object.keys(tag).length > 1) this.removed.tags++;
    return { name: tag.name };
  }

  private minifyExternalDocs(owner: Obj): void {
    if (isObject(owner.externalDocs)) {
      this.minifyDescription(owner.externalDocs);
      this.stripExtensions(owner.externalDocs);
    }
  }

  /**
   * Handles a description outside schemas and responses: removes it, or
   * compacts it when the mode is `compact`.
   */
  private minifyDescription(node: Obj): void {
    if (!('description' in node)) return;
    const mode = this.options.keepDescriptions;
    if (mode === 'compact' && typeof node.description === 'string') {
      node.description = compactDescription(node.description);
    }
    if (mode === 'schema-only' || mode === 'none') {
      delete node.description;
      this.removed.descriptions++;
    } else if (this.cleanup && node.description === '') {
      delete node.description;
    }
  }

  private dropSummary(node: Obj): void {
    if (!this.options.keepSummaries && 'summary' in node) {
      delete node.summary;
      this.removed.summaries++;
    }
  }

  private dropExamples(node: Obj): void {
    if (this.options.keepExamples) return;
    if ('example' in node) {
      delete node.example;
      this.removed.examples++;
    }
    if ('examples' in node) {
      delete node.examples;
      this.removed.examples++;
    }
  }

  private stripExtensions(node: Obj): void {
    if (!this.options.removeExtensions) return;
    for (const key of Object.keys(node)) {
      if (key.startsWith('x-')) {
        delete node[key];
        this.removed.extensions++;
      }
    }
  }

  private dropEmptyArrays(node: Obj, keys: string[]): void {
    for (const key of keys) {
      const value = node[key];
      if (Array.isArray(value) && value.length === 0) delete node[key];
    }
  }

  /** Removes parameter/header fields that are set to the value the spec already implies. */
  private dropParameterDefaults(node: Obj, kind: 'parameter' | 'header'): void {
    if (node.required === false) delete node.required;
    if (node.deprecated === false) delete node.deprecated;
    if (node.allowEmptyValue === false) delete node.allowEmptyValue;
    if (node.allowReserved === false) delete node.allowReserved;

    const location = kind === 'header' ? 'header' : node.in;
    const defaultStyle =
      location === 'query' || location === 'cookie'
        ? 'form'
        : location === 'path' || location === 'header'
          ? 'simple'
          : undefined;
    if (defaultStyle === undefined) return;

    const style = node.style ?? defaultStyle;
    if (node.explode === (style === 'form')) delete node.explode;
    if (node.style === defaultStyle) delete node.style;
  }
}

/** Drops 4xx/5xx responses, as long as a non-error response remains. */
function dropErrorResponses(responses: Obj): void {
  const codes = Object.keys(responses);
  if (!codes.some((code) => /^[123]/.test(code))) return;
  for (const code of codes) {
    if (/^[45]/.test(code)) delete responses[code];
  }
}
