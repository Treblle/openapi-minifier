import { describe, expect, it } from 'vitest';
import {
  filterSpec,
  formatIndex,
  listOperations,
  searchOperations,
} from '../src/operations.js';
import type { OpenAPISpec } from '../src/types.js';
import { baseSpec, operation } from './helpers.js';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({
  content: { 'application/json': { schema } },
});

function petStore(): OpenAPISpec {
  return baseSpec({
    info: { title: 'Pet Store', version: '2.0' },
    tags: [
      { name: 'pets', description: 'Pets' },
      { name: 'orders', description: 'Orders' },
    ],
    security: [{ oauth: ['read'] }],
    paths: {
      '/pets': {
        get: operation({
          operationId: 'listPets',
          summary: 'List pets',
          tags: ['pets'],
          responses: { '200': { description: 'OK', ...json(ref('Pet')) } },
        }),
        post: operation({
          operationId: 'createPet',
          description: 'Creates a **pet**. It is then listed.',
          tags: ['pets'],
          security: [{ oauth: ['write'] }],
          requestBody: json(ref('Pet')),
        }),
      },
      '/pets/{id}/photos': {
        get: operation({ tags: ['pets'], deprecated: true }),
      },
      '/orders/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true }],
        get: operation({
          operationId: 'getOrder',
          summary: 'Get an order',
          tags: ['orders'],
          responses: { '200': { description: 'OK', ...json(ref('Order')) } },
        }),
      },
    },
    webhooks: { paid: { post: operation() } },
    components: {
      schemas: {
        Pet: { type: 'object', properties: { owner: ref('Owner') } },
        Owner: { type: 'object' },
        Order: { type: 'object' },
        Unused: { type: 'object' },
      },
      securitySchemes: {
        oauth: {
          type: 'oauth2',
          flows: {
            implicit: {
              authorizationUrl: 'https://example.com/auth',
              scopes: { read: 'Read', write: 'Write', admin: 'Admin' },
            },
          },
        },
        apiKey: { type: 'apiKey', in: 'header', name: 'X-Key' },
      },
    },
  }) as OpenAPISpec;
}

describe('listOperations', () => {
  it('lists every operation in document order', () => {
    expect(
      listOperations(petStore()).map((op) => `${op.method} ${op.path}`)
    ).toEqual([
      'get /pets',
      'post /pets',
      'get /pets/{id}/photos',
      'get /orders/{id}',
    ]);
  });

  it('follows a path item reference into components', () => {
    const spec = baseSpec({
      openapi: '3.1.0',
      paths: { '/a': { $ref: '#/components/pathItems/A' } },
      components: {
        pathItems: { A: { get: operation({ operationId: 'getA' }) } },
      },
    }) as OpenAPISpec;
    expect(listOperations(spec)[0]).toMatchObject({
      path: '/a',
      operationId: 'getA',
    });
    expect(
      Object.keys(filterSpec(spec, { operations: ['getA'] }).spec.paths)
    ).toEqual(['/a']);
  });
});

describe('filterSpec', () => {
  it('keeps the operations of a tag and only the components they need', () => {
    const { spec, total, kept } = filterSpec(petStore(), { tags: ['Orders'] });
    expect([total, kept]).toEqual([4, 1]);
    expect(Object.keys(spec.paths)).toEqual(['/orders/{id}']);
    expect(Object.keys(spec.components!.schemas!)).toEqual(['Order']);
    expect(spec.tags).toEqual([{ name: 'orders', description: 'Orders' }]);
    expect(spec.webhooks).toBeUndefined();
    // Path-level fields stay with the operations that are kept.
    expect((spec.paths['/orders/{id}'] as any).parameters).toHaveLength(1);
  });

  it('selects by operation id and by method and path', () => {
    const { spec } = filterSpec(petStore(), {
      operations: ['getOrder', 'post /pets'],
    });
    expect(spec.paths).toMatchObject({
      '/pets': { post: {} },
      '/orders/{id}': { get: {} },
    });
    expect((spec.paths['/pets'] as any).get).toBeUndefined();
    // Referenced schemas are followed transitively.
    expect(Object.keys(spec.components!.schemas!).sort()).toEqual([
      'Order',
      'Owner',
      'Pet',
    ]);
  });

  it('matches paths with * inside a segment and ** across segments', () => {
    const paths = (pattern: string) =>
      Object.keys(filterSpec(petStore(), { paths: [pattern] }).spec.paths);
    expect(paths('/pets')).toEqual(['/pets']);
    expect(paths('/*/{id}')).toEqual(['/orders/{id}']);
    expect(paths('/pets/**')).toEqual(['/pets/{id}/photos']);
    expect(paths('/pets**')).toEqual(['/pets', '/pets/{id}/photos']);
  });

  it('requires every kind of filter to match', () => {
    const { spec, kept } = filterSpec(petStore(), {
      tags: ['pets'],
      paths: ['/pets'],
      operations: ['listPets', 'getOrder'],
    });
    expect(kept).toBe(1);
    expect(spec.paths).toEqual({ '/pets': { get: expect.anything() } });
  });

  it('rejects a value that matches nothing', () => {
    expect(() => filterSpec(petStore(), { tags: ['pets', 'cats'] })).toThrow(
      'No operation matches the tag "cats"'
    );
    expect(() => filterSpec(petStore(), { operations: ['nope'] })).toThrow(
      'No operation matches the operation "nope"'
    );
    expect(() =>
      filterSpec(petStore(), { tags: ['orders'], paths: ['/pets'] })
    ).toThrow('No operations match the given filters');
  });

  it('keeps only the security schemes and scopes the selection uses', () => {
    const schemes = (operations: string[]) =>
      filterSpec(petStore(), { operations }).spec.components!
        .securitySchemes as any;
    expect(schemes(['createPet'])).toEqual({
      oauth: {
        type: 'oauth2',
        flows: {
          implicit: {
            authorizationUrl: 'https://example.com/auth',
            // "read" comes from the document-level requirement.
            scopes: { read: 'Read', write: 'Write' },
          },
        },
      },
    });
  });

  it('keeps every security scheme when no requirement names one', () => {
    const input = petStore();
    delete input.security;
    delete (input.paths['/pets'] as any).post.security;
    const { spec } = filterSpec(input, { operations: ['listPets'] });
    expect(Object.keys(spec.components!.securitySchemes as object)).toEqual([
      'oauth',
      'apiKey',
    ]);
  });

  it('does not change the input', () => {
    const input = petStore();
    const before = structuredClone(input);
    filterSpec(input, { operations: ['createPet'] });
    expect(input).toEqual(before);
  });
});

describe('formatIndex', () => {
  it('prints one line per operation, grouped by tag', () => {
    const spec = petStore();
    expect(formatIndex(spec, listOperations(spec))).toBe(
      [
        '# Pet Store 2.0: 4 operations',
        '# METHOD path<TAB>operationId<TAB>summary',
        '',
        '## pets',
        'GET /pets\tlistPets\tList pets',
        // No summary: the first sentence of the description, without markup.
        'POST /pets\tcreatePet\tCreates a pet.',
        'GET /pets/{id}/photos\t\t[deprecated]',
        '',
        '## orders',
        'GET /orders/{id}\tgetOrder\tGet an order',
        '',
      ].join('\n')
    );
  });

  it('leaves out headings when nothing is tagged', () => {
    const spec = baseSpec({
      paths: { '/a': { get: operation() } },
    }) as OpenAPISpec;
    expect(formatIndex(spec, listOperations(spec))).toBe(
      '# Test 1.0.0: 1 operation\n# METHOD path<TAB>operationId<TAB>summary\nGET /a\n'
    );
  });
});

describe('searchOperations', () => {
  const ids = (query: string, limit?: number) =>
    searchOperations(listOperations(petStore()), query, limit).map(
      (op) => op.operationId
    );

  it('ranks matches in ids and summaries first', () => {
    expect(ids('get the orders')[0]).toBe('getOrder');
    expect(ids('createPet')[0]).toBe('createPet');
  });

  it('honours the limit and returns nothing for no match', () => {
    expect(ids('pets', 1)).toHaveLength(1);
    expect(ids('invoice')).toEqual([]);
    expect(ids('to the')).toEqual([]);
  });
});
