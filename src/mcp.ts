import { createInterface } from 'readline';
import type { Readable, Writable } from 'stream';
import { minifySpec } from './minifier.js';
import {
  filterSpec,
  formatIndex,
  indexLine,
  listOperations,
  matchesOperationRef,
  searchOperations,
  type OperationInfo,
} from './operations.js';
import { serializeOpenAPI } from './parser.js';
import { decodeSegment, encodeSegment, scanRefs } from './refs.js';
import type { MinificationOptions, OpenAPISpec } from './types.js';
import { deepClone, isObject } from './utils.js';
import type { Obj } from './walker.js';

// Newest first. The server answers with the client's version when it knows
// it, and with the newest one otherwise.
const PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const MAX_OPERATIONS_PER_CALL = 20;
const MAX_SCHEMAS_PER_CALL = 50;
// About 10,000 tokens. Clients cap the size of a tool result, and one
// operation of a heavily linked API can reach most of its schemas.
const DEFAULT_MAX_CHARS = 40_000;
const SCHEMAS_PREFIX = '#/components/schemas/';

export interface McpServerConfig {
  /** The document to serve. It is never changed. */
  spec: OpenAPISpec;
  /** How operation details are minified before they are returned. */
  options: MinificationOptions;
  format: 'json' | 'yaml';
  version: string;
  /**
   * Size a reply aims to stay under, in characters. Schemas further away from
   * what was asked for are left out to meet it. Defaults to 40,000.
   */
  maxChars?: number;
}

/** Takes one decoded JSON-RPC message and returns the reply, if it needs one. */
export type McpHandler = (message: unknown) => unknown;

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const TOOLS = [
  {
    name: 'list_operations',
    description:
      'List the operations of the API, one per line as "METHOD path<TAB>operationId<TAB>summary", grouped by tag. Pass a tag to list only that group. On a large API prefer search_operations.',
    inputSchema: {
      type: 'object',
      properties: {
        tag: {
          type: 'string',
          description: 'Only list operations that have this tag.',
        },
      },
    },
  },
  {
    name: 'search_operations',
    description:
      'Find operations by keyword. Matches operation ids, summaries, tags, paths and descriptions, and returns the best matches one per line as "METHOD path<TAB>operationId<TAB>summary".',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keywords, for example "create issue comment".',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_SEARCH_LIMIT,
          description: `Maximum number of results. Defaults to ${DEFAULT_SEARCH_LIMIT}.`,
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_operation',
    description:
      'Get everything needed to call one or more operations: parameters, request body, responses, the schemas they refer to, servers and security. Returns a minified OpenAPI document. Name each operation by its operationId or as "METHOD /path", exactly as listed by list_operations or search_operations. When the schemas are too large to return at once, the most distant ones are left out and named in a note; read those with get_schema.',
    inputSchema: {
      type: 'object',
      properties: {
        operations: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: MAX_OPERATIONS_PER_CALL,
          description:
            'Operation ids or "METHOD /path" values. Ask for related operations together: shared schemas are then returned once.',
        },
      },
      required: ['operations'],
    },
  },
  {
    name: 'get_schema',
    description:
      'Get schemas from components/schemas by name, with the schemas they refer to. Use it for a "$ref" that get_operation left out.',
    inputSchema: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: MAX_SCHEMAS_PER_CALL,
          description:
            'Schema names, for example "Customer". A full "#/components/schemas/Customer" reference also works.',
        },
      },
      required: ['names'],
    },
  },
];

const text = (value: string): ToolResult => ({
  content: [{ type: 'text', text: value }],
});
const failure = (value: string): ToolResult => ({
  ...text(value),
  isError: true,
});

function strings(value: unknown): string[] {
  const list = typeof value === 'string' ? [value] : value;
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * Builds a Model Context Protocol server over one specification. An agent
 * reads the short index first and then asks only for the operations it is
 * going to call, instead of loading the whole document into its context.
 */
export function createMcpHandler(config: McpServerConfig): McpHandler {
  const { spec, options, format } = config;
  // Deprecated operations are not offered when the preset would remove them.
  const operations = listOperations(spec).filter(
    (operation) => !(options.removeDeprecated && operation.deprecated)
  );
  // Minified once, up front: every reply is then cut from this copy, and the
  // document that was passed in is left alone.
  const minified = deepClone(spec);
  minifySpec(minified, options);
  const maxChars = config.maxChars ?? DEFAULT_MAX_CHARS;
  const lines = (found: OperationInfo[]): string =>
    found.map(indexLine).join('\n');

  const listTool = (args: Record<string, unknown>): ToolResult => {
    if (typeof args.tag !== 'string' || args.tag.trim() === '') {
      return text(formatIndex(spec, operations));
    }
    const wanted = args.tag.trim().toLowerCase();
    const found = operations.filter((operation) =>
      operation.tags.some((tag) => tag.toLowerCase() === wanted)
    );
    if (found.length > 0) return text(lines(found));
    const tags = [
      ...new Set(operations.flatMap((operation) => operation.tags)),
    ];
    return failure(
      `No operation has the tag "${args.tag}". Tags: ${tags.join(', ') || 'none'}`
    );
  };

  const searchTool = (args: Record<string, unknown>): ToolResult => {
    if (typeof args.query !== 'string' || args.query.trim() === '') {
      return failure('"query" must be a non-empty string');
    }
    const limit =
      typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(args.limit)))
        : DEFAULT_SEARCH_LIMIT;
    const found = searchOperations(operations, args.query, limit);
    return text(
      found.length > 0
        ? lines(found)
        : 'No operations match. Try fewer or different keywords, or list_operations.'
    );
  };

  /**
   * Serializes a document built around `schemas`, the schemas reachable from
   * `roots`. Everything is included when it fits the size budget. Otherwise
   * schemas are added one reference step at a time while they fit, and the
   * first ones left out are named so the caller can ask for them.
   */
  const render = (
    roots: unknown,
    schemas: Obj,
    build: (included: Obj) => unknown
  ): ToolResult => {
    const depths = new Map<string, number>();
    let frontier: unknown[] = [roots];
    for (let depth = 1; frontier.length > 0; depth++) {
      const next: unknown[] = [];
      for (const value of frontier) {
        scanRefs(value, (section, name) => {
          if (
            section !== 'schemas' ||
            depths.has(name) ||
            !Object.prototype.hasOwnProperty.call(schemas, name)
          ) {
            return;
          }
          depths.set(name, depth);
          next.push(schemas[name]);
        });
      }
      frontier = next;
    }

    const deepest = Math.max(0, ...depths.values());
    const upTo = (limit: number): string =>
      serializeOpenAPI(
        build(
          Object.fromEntries(
            [...depths]
              .filter(([, depth]) => depth <= limit)
              .map(([name]) => [name, schemas[name]])
          )
        ) as OpenAPISpec,
        format
      );

    let output = upTo(deepest);
    let included = deepest;
    if (output.length > maxChars) {
      // What was asked for refers to the first step directly: always kept.
      included = Math.min(1, deepest);
      output = upTo(included);
      for (let depth = 2; depth < deepest; depth++) {
        const candidate = upTo(depth);
        if (candidate.length > maxChars) break;
        output = candidate;
        included = depth;
      }
    }

    const result = text(output);
    const kept = [...depths.values()].filter(
      (depth) => depth <= included
    ).length;
    const omitted = [...depths]
      .filter(([, depth]) => depth === included + 1)
      .map(([name]) => name);
    if (omitted.length > 0) {
      result.content.push({
        type: 'text',
        text: `Left out to keep this short: ${depths.size - kept} schemas. Referenced above but not included: ${omitted.join(', ')}. Call get_schema with the names you need.`,
      });
    }
    return result;
  };

  const getTool = (args: Record<string, unknown>): ToolResult => {
    const wanted = strings(args.operations ?? args.operation);
    if (wanted.length === 0) {
      return failure('"operations" must list at least one operation');
    }
    if (wanted.length > MAX_OPERATIONS_PER_CALL) {
      return failure(
        `Ask for at most ${MAX_OPERATIONS_PER_CALL} operations per call`
      );
    }
    const unknown = wanted.filter(
      (reference) =>
        !operations.some((operation) =>
          matchesOperationRef(operation, reference)
        )
    );
    if (unknown.length > 0) {
      return failure(
        unknown
          .map((reference) => {
            const close = searchOperations(operations, reference, 5);
            return `Unknown operation "${reference}".${close.length > 0 ? ` Closest matches:\n${lines(close)}` : ''}`;
          })
          .join('\n\n')
      );
    }

    const slice = filterSpec(minified, { operations: wanted }).spec;
    const { schemas, ...others } = slice.components ?? {};
    const withComponents = (components: Obj): unknown => {
      const rest: Obj = { ...slice };
      delete rest.components;
      return Object.keys(components).length > 0
        ? { ...rest, components }
        : rest;
    };
    if (!isObject(schemas)) return render(undefined, {}, () => slice);
    return render(withComponents(others), schemas, (included) =>
      withComponents(
        Object.keys(included).length > 0
          ? { ...others, schemas: included }
          : others
      )
    );
  };

  const schemaTool = (args: Record<string, unknown>): ToolResult => {
    const names = strings(args.names ?? args.name).map((name) =>
      name.startsWith(SCHEMAS_PREFIX)
        ? decodeSegment(name.slice(SCHEMAS_PREFIX.length))
        : name
    );
    if (names.length === 0) {
      return failure('"names" must list at least one schema');
    }
    if (names.length > MAX_SCHEMAS_PER_CALL) {
      return failure(
        `Ask for at most ${MAX_SCHEMAS_PER_CALL} schemas per call`
      );
    }
    const all = minified.components?.schemas;
    const schemas = isObject(all) ? all : {};
    const unknown = names.filter(
      (name) => !Object.prototype.hasOwnProperty.call(schemas, name)
    );
    if (unknown.length > 0) {
      return failure(
        `Unknown schema ${unknown.map((name) => `"${name}"`).join(', ')}. Use the name from a "$ref", the part after "${SCHEMAS_PREFIX}".`
      );
    }
    return render(
      names.map((name) => ({ $ref: SCHEMAS_PREFIX + encodeSegment(name) })),
      schemas,
      (included) => ({ components: { schemas: included } })
    );
  };

  const callTool = (
    params: Record<string, unknown>
  ): ToolResult | undefined => {
    const args = isObject(params.arguments) ? params.arguments : {};
    switch (params.name) {
      case 'list_operations':
        return listTool(args);
      case 'search_operations':
        return searchTool(args);
      case 'get_operation':
        return getTool(args);
      case 'get_schema':
        return schemaTool(args);
      default:
        return undefined;
    }
  };

  const handleOne = (message: unknown): unknown => {
    if (!isObject(message) || typeof message.method !== 'string') {
      // A reply to something the server never asked is dropped.
      if (isObject(message) && ('result' in message || 'error' in message)) {
        return undefined;
      }
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: INVALID_REQUEST, message: 'Invalid request' },
      };
    }
    const { id, method } = message;
    // Notifications carry no id and get no reply.
    if (id === undefined || id === null) return undefined;

    const params = isObject(message.params) ? message.params : {};
    const result = (value: unknown): unknown => ({
      jsonrpc: '2.0',
      id,
      result: value,
    });
    const error = (code: number, text: string): unknown => ({
      jsonrpc: '2.0',
      id,
      error: { code, message: text },
    });

    switch (method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        return result({
          protocolVersion:
            typeof requested === 'string' &&
            PROTOCOL_VERSIONS.includes(requested)
              ? requested
              : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'openapi-minifier', version: config.version },
          instructions:
            'Serves one OpenAPI specification in small pieces. Find the operation with search_operations or list_operations, then call get_operation for its parameters, request body, responses and security before making the API call.',
        });
      }
      case 'ping':
        return result({});
      case 'tools/list':
        return result({ tools: TOOLS });
      case 'tools/call': {
        let outcome: ToolResult | undefined;
        try {
          outcome = callTool(params);
        } catch (thrown) {
          outcome = failure(
            thrown instanceof Error ? thrown.message : String(thrown)
          );
        }
        return outcome === undefined
          ? error(INVALID_PARAMS, `Unknown tool: ${String(params.name)}`)
          : result(outcome);
      }
      default:
        return error(METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  };

  return (message) => {
    if (!Array.isArray(message)) return handleOne(message);
    // Batches exist in protocol version 2025-03-26 only; they cost nothing to accept.
    const replies = message
      .map(handleOne)
      .filter((reply) => reply !== undefined);
    return replies.length > 0 ? replies : undefined;
  };
}

/**
 * Serves the handler over the stdio transport: one JSON-RPC message per
 * line. Resolves when the input closes.
 */
export async function serveMcp(
  handler: McpHandler,
  input: Readable,
  output: Writable
): Promise<void> {
  const reader = createInterface({ input, crlfDelay: Infinity });
  for await (const line of reader) {
    if (line.trim() === '') continue;
    let message: unknown;
    let reply: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      reply = {
        jsonrpc: '2.0',
        id: null,
        error: { code: PARSE_ERROR, message: 'Parse error' },
      };
    }
    if (reply === undefined) reply = handler(message);
    if (reply !== undefined) output.write(`${JSON.stringify(reply)}\n`);
  }
}
