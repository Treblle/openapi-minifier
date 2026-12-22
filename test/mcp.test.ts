import { PassThrough } from 'stream';
import { describe, expect, it } from 'vitest';
import { createMcpHandler, serveMcp } from '../src/mcp.js';
import { resolveOptions } from '../src/presets.js';
import type { OpenAPISpec } from '../src/types.js';
import { baseSpec, operation } from './helpers.js';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const filler = 'x'.repeat(300);

function spec(): OpenAPISpec {
  return baseSpec({
    paths: {
      '/pets': {
        get: operation({
          operationId: 'listPets',
          summary: 'List pets',
          tags: ['pets'],
          responses: {
            '200': {
              description: 'OK',
              content: { 'application/json': { schema: ref('Pet') } },
            },
          },
        }),
        delete: operation({ operationId: 'purgePets', deprecated: true }),
      },
      '/orders': {
        post: operation({ summary: 'Create an order', tags: ['orders'] }),
      },
    },
    components: {
      schemas: {
        Pet: { type: 'object', properties: { owner: ref('Owner') } },
        Owner: {
          type: 'object',
          properties: { home: ref('Address'), note: { enum: [filler] } },
        },
        Address: { type: 'object', properties: { zip: { enum: [filler] } } },
      },
    },
  }) as OpenAPISpec;
}

function server(maxChars?: number) {
  const handle = createMcpHandler({
    spec: spec(),
    options: resolveOptions('balanced'),
    format: 'json',
    version: '9.9.9',
    maxChars,
  });
  const call = (name: string, args: object = {}): any =>
    (
      handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }) as any
    ).result;
  return { handle, call };
}

describe('mcp server', () => {
  it('negotiates the protocol version and lists its tools', () => {
    const { handle } = server();
    const init = (version: string): any =>
      handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: version },
      });
    expect(init('2024-11-05').result).toMatchObject({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'openapi-minifier', version: '9.9.9' },
    });
    expect(init('1999-01-01').result.protocolVersion).toBe('2025-11-25');

    const tools: any = handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect(tools.result.tools.map((tool: any) => tool.name)).toEqual([
      'list_operations',
      'search_operations',
      'get_operation',
      'get_schema',
    ]);
  });

  it('answers requests, ignores notifications and rejects unknown methods', () => {
    const { handle } = server();
    expect(handle({ jsonrpc: '2.0', id: 'a', method: 'ping' })).toEqual({
      jsonrpc: '2.0',
      id: 'a',
      result: {},
    });
    expect(
      handle({ jsonrpc: '2.0', method: 'notifications/initialized' })
    ).toBeUndefined();
    expect(handle({ jsonrpc: '2.0', id: 3, method: 'nope' })).toMatchObject({
      id: 3,
      error: { code: -32601 },
    });
    expect(
      handle({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'nope' },
      })
    ).toMatchObject({ error: { code: -32602 } });
  });

  it('lists and searches operations, leaving out deprecated ones', () => {
    const { call } = server();
    const index = call('list_operations').content[0].text;
    expect(index).toContain('GET /pets\tlistPets\tList pets');
    expect(index).toContain('POST /orders\t\tCreate an order');
    expect(index).not.toContain('purgePets');

    expect(call('list_operations', { tag: 'Orders' }).content[0].text).toBe(
      'POST /orders\t\tCreate an order'
    );
    expect(call('list_operations', { tag: 'cats' })).toMatchObject({
      isError: true,
    });
    expect(call('search_operations', { query: 'order' }).content[0].text).toBe(
      'POST /orders\t\tCreate an order'
    );
    expect(call('search_operations', {})).toMatchObject({ isError: true });
  });

  it('returns a minified, self-contained operation', () => {
    const { call } = server();
    const result = call('get_operation', { operations: ['listPets'] });
    expect(result.content).toHaveLength(1);
    const slice = JSON.parse(result.content[0].text);
    expect(Object.keys(slice.paths)).toEqual(['/pets']);
    expect(slice.paths['/pets'].get.summary).toBeUndefined();
    expect(Object.keys(slice.components.schemas)).toEqual([
      'Pet',
      'Owner',
      'Address',
    ]);

    const byPath = call('get_operation', { operations: ['POST /orders'] });
    expect(JSON.parse(byPath.content[0].text).components).toBeUndefined();
  });

  it('suggests operations when the name is unknown', () => {
    const { call } = server();
    const result = call('get_operation', { operations: ['listPet'] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown operation "listPet"');
    expect(result.content[0].text).toContain('GET /pets\tlistPets');
    // Deprecated operations are not served under this preset.
    expect(call('get_operation', { operations: ['purgePets'] }).isError).toBe(
      true
    );
  });

  it('leaves distant schemas out of a large reply and serves them on request', () => {
    const { call } = server(500);
    const result = call('get_operation', { operations: ['listPets'] });
    const slice = JSON.parse(result.content[0].text);
    // What the operation refers to directly is always there.
    expect(Object.keys(slice.components.schemas)).toEqual(['Pet']);
    expect(result.content[1].text).toContain('not included: Owner.');

    const owner = call('get_schema', {
      names: ['#/components/schemas/Owner'],
    });
    expect(
      Object.keys(JSON.parse(owner.content[0].text).components.schemas)
    ).toEqual(['Owner']);
    expect(owner.content[1].text).toContain('not included: Address.');
    expect(call('get_schema', { names: ['Nope'] }).isError).toBe(true);
  });

  it('speaks line-delimited JSON-RPC over the given streams', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let written = '';
    output.on('data', (chunk) => (written += chunk));

    const done = serveMcp(server().handle, input, output);
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('not json\n\n');
    input.end('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
    await done;

    const replies = written
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(replies.map((reply) => reply.id)).toEqual([1, null, 2]);
    expect(replies[1].error.code).toBe(-32700);
  });
});
