export type Preset = 'max' | 'balanced' | 'min';
/**
 * - `all`: every description, unchanged
 * - `compact`: every description, without Markdown, HTML and extra whitespace
 * - `schema-only`: schema and response descriptions only, compacted
 * - `none`: no descriptions
 */
export type DescriptionMode = 'all' | 'compact' | 'schema-only' | 'none';

export interface MinificationOptions {
  keepExamples: boolean;
  keepDescriptions: DescriptionMode;
  keepSummaries: boolean;
  keepTags: boolean;
  removeDeprecated: boolean;
  extractCommonResponses: boolean;
  extractCommonSchemas: boolean;
  /** Move parameters that repeat across operations into components/parameters. */
  extractCommonParameters?: boolean;
  /** Remove `x-*` specification extensions. */
  removeExtensions?: boolean;
  /** Remove `encoding` blocks from media types. */
  removeEncoding?: boolean;
  /** Remove 4xx/5xx responses from operations that also define a success response. */
  removeErrorResponses?: boolean;
  validate: boolean;
  /**
   * Controls schema cleanup and lossless cleanups (spec defaults, empty
   * containers, unused components). `min` and undefined leave them alone.
   */
  preset?: Preset;
}

export interface MinificationResult {
  originalSize: number;
  minifiedSize: number;
  reductionPercentage: number;
  removedElements: RemovedElements;
  /** Present when operations were filtered: how many there were and how many were selected. */
  operations?: { total: number; kept: number };
}

export interface RemovedElements {
  examples: number;
  descriptions: number;
  summaries: number;
  tags: number;
  extensions: number;
  deprecatedPaths: number;
  deprecatedOperations: number;
  extractedResponses: number;
  extractedSchemas: number;
  extractedParameters: number;
  unusedComponents: number;
}

export interface OpenAPISpec {
  openapi: string;
  info: Record<string, unknown>;
  servers?: Array<Record<string, unknown>>;
  paths: Record<string, unknown>;
  components?: {
    schemas?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
