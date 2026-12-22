import { createRequire } from 'module';
import { loadDocument } from './parser.js';
import { findDanglingRefs } from './refs.js';

const require = createRequire(import.meta.url);

interface JsonSchema {
  [key: string]: JsonSchema;
}

interface AjvLike {
  validate(schema: unknown, data: unknown): boolean;
  errors?: Array<{ instancePath?: string; message?: string }> | null;
}

export async function validateOpenAPI(
  content: string,
  format: 'json' | 'yaml'
): Promise<void> {
  try {
    const spec = loadDocument(content, format);
    if (typeof spec !== 'object' || spec === null || !('openapi' in spec)) {
      throw new Error('Invalid OpenAPI specification: missing "openapi" field');
    }

    const version = (spec as { openapi: unknown }).openapi;
    if (typeof version !== 'string' || !version.startsWith('3.')) {
      throw new Error(
        `Unsupported OpenAPI version: ${version}. Only OpenAPI v3.x is supported.`
      );
    }

    validateAgainstSchema(spec, version);

    // Only references inside the document are checked. External files and
    // URLs are deliberately never opened: the specification is untrusted
    // input and must not decide what gets read from disk or the network.
    const dangling = findDanglingRefs(spec);
    if (dangling.length > 0) {
      const shown = dangling.slice(0, 5).join(', ');
      const more =
        dangling.length > 5 ? `, and ${dangling.length - 5} more` : '';
      throw new Error(`Unresolved $ref: ${shown}${more}`);
    }
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`OpenAPI validation failed: ${error.message}`, {
        cause: error,
      });
    }
    throw new Error('OpenAPI validation failed: Unknown error', {
      cause: error,
    });
  }
}

/** Validates the document, with its $refs left in place, against the official OpenAPI JSON Schema. */
function validateAgainstSchema(spec: unknown, version: string): void {
  const { openapi } = require('@apidevtools/openapi-schemas');
  const ajvOptions = {
    allErrors: false,
    strict: false,
    validateFormats: false,
  };

  let ajv: AjvLike;
  let schema: JsonSchema;

  if (version.startsWith('3.0')) {
    const AjvDraft4 = require('ajv-draft-04');
    ajv = new AjvDraft4(ajvOptions);
    schema = openapi.v3;
  } else {
    const Ajv2020 = require('ajv/dist/2020');
    ajv = new Ajv2020(ajvOptions);
    schema = structuredClone(openapi.v31) as JsonSchema;

    // Ajv cannot follow the $dynamicRef used by the 3.1 schema, so the schema
    // definition is wired in directly (same workaround swagger-parser uses).
    // https://github.com/ajv-validator/ajv/issues/1573
    const schemaDefinition = schema.$defs.schema;
    delete schemaDefinition.$dynamicAnchor;
    schema.$defs.components.properties.schemas.additionalProperties =
      schemaDefinition;
    schema.$defs.header.dependentSchemas.schema.properties.schema =
      schemaDefinition;
    schema.$defs['media-type'].properties.schema = schemaDefinition;
    schema.$defs.parameter.properties.schema = schemaDefinition;
  }

  if (!ajv.validate(schema, spec)) {
    const details = (ajv.errors ?? [])
      .slice(0, 5)
      .map(
        (error) =>
          `${error.instancePath || '#'} ${error.message ?? 'is invalid'}`
      )
      .join('; ');
    throw new Error(`Schema validation failed: ${details}`);
  }
}
