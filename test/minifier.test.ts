import { describe, expect, it } from 'vitest';
import { minifyOpenAPI } from '../src/minifier.js';
import { resolveOptions } from '../src/presets.js';
import { findDanglingRefs } from '../src/refs.js';
import { baseSpec, minify, operation } from './helpers.js';

const jsonResponse = (schema: unknown, description = 'OK') => ({
  description,
  content: { 'application/json': { schema } },
});

describe('schema handling', () => {
  const spec = baseSpec({
    paths: {
      '/issues': {
        get: operation({
          responses: {
            '200': jsonResponse({ $ref: '#/components/schemas/Issue' }),
          },
        }),
      },
    },
    components: {
      schemas: {
        Issue: {
          type: 'object',
          title: 'An issue',
          required: ['title', 'summary'],
          properties: {
            title: { type: 'string', format: 'byte' },
            summary: { type: 'string', description: 'Short **summary**' },
            description: { type: 'string' },
            format: { type: 'string' },
            default: { type: 'boolean' },
            pattern: { type: 'string' },
            examples: { type: 'array', items: { type: 'string' } },
            example: { type: 'string' },
            deprecated: { type: 'boolean' },
            minimum: { type: 'integer', minimum: 0 },
            responses: {
              type: 'object',
              properties: { count: { type: 'integer' } },
            },
            parameters: { type: 'array', items: { type: 'string' } },
            tags: { type: 'array', items: { type: 'string' } },
            'x-internal': { type: 'string' },
            id: { type: 'integer', nullable: true },
            meta: {
              type: 'object',
              additionalProperties: { $ref: '#/components/schemas/Meta' },
            },
            strict: { type: 'object', additionalProperties: false },
          },
        },
        Meta: { type: 'object', properties: { value: { type: 'string' } } },
      },
    },
  });

  it.each(['max', 'balanced', 'min'] as const)(
    'keeps properties named like keywords (%s)',
    (preset) => {
      const issue = minify(spec, preset).components.schemas.Issue;
      expect(Object.keys(issue.properties)).toEqual(
        Object.keys(spec.components.schemas.Issue.properties)
      );
      expect(issue.properties.responses).toEqual({
        type: 'object',
        properties: { count: { type: 'integer' } },
      });
    }
  );

  it('removes keywords, not properties', () => {
    const issue = minify(spec, 'max').components.schemas.Issue;
    expect(issue.title).toBeUndefined();
    // `format` is part of the data shape, so it stays.
    expect(issue.properties.title).toEqual({ type: 'string', format: 'byte' });
    expect(issue.properties.minimum).toEqual({ type: 'integer' });
  });

  it('keeps nullable and schema-valued additionalProperties', () => {
    for (const preset of ['max', 'balanced'] as const) {
      const out = minify(spec, preset);
      const issue = out.components.schemas.Issue;
      expect(issue.properties.id.nullable).toBe(true);
      expect(issue.properties.meta.additionalProperties).toEqual({
        $ref: '#/components/schemas/Meta',
      });
      expect(out.components.schemas.Meta).toBeDefined();
    }
  });

  it('drops boolean additionalProperties only in max', () => {
    expect(
      minify(spec, 'max').components.schemas.Issue.properties.strict
    ).toEqual({ type: 'object' });
    expect(
      minify(spec, 'balanced').components.schemas.Issue.properties.strict
        .additionalProperties
    ).toBe(false);
  });

  it('keeps and compacts schema descriptions unless told to remove them', () => {
    for (const preset of ['max', 'balanced'] as const) {
      expect(
        minify(spec, preset).components.schemas.Issue.properties.summary
          .description
      ).toBe('Short summary');
    }
    expect(
      minify(spec, 'balanced', { keepDescriptions: 'schema-only' }).components
        .schemas.Issue.properties.summary.description
    ).toBe('Short summary');
    expect(
      minify(spec, 'max', { keepDescriptions: 'none' }).components.schemas.Issue
        .properties.summary.description
    ).toBeUndefined();
    expect(
      minify(spec, 'min').components.schemas.Issue.properties.summary
        .description
    ).toBe('Short **summary**');
  });

  it('does not touch data inside enum, default or const', () => {
    const data = {
      description: 'keep',
      summary: 'keep',
      title: 'keep',
      'x-a': 1,
    };
    const out = minify(
      baseSpec({
        paths: {
          '/a': {
            get: operation({
              responses: {
                '200': jsonResponse({ $ref: '#/components/schemas/A' }),
              },
            }),
          },
        },
        components: { schemas: { A: { enum: [data], const: data } } },
      }),
      'max'
    );
    expect(out.components.schemas.A).toEqual({ enum: [data], const: data });
  });
});

describe('descriptions, summaries and examples', () => {
  const spec = baseSpec({
    info: {
      title: 'T',
      version: '1',
      description: 'About',
      'x-logo': { url: 'u' },
    },
    servers: [{ url: 'https://api.test', description: 'Production' }],
    tags: [{ name: 'pets', description: 'Pet operations' }],
    paths: {
      '/pets': {
        get: operation({
          summary: 'List pets',
          description: 'Lists **all** pets',
          tags: ['pets'],
          'x-codegen': true,
          parameters: [
            {
              name: 'limit',
              in: 'query',
              required: false,
              style: 'form',
              explode: true,
              description: 'Max items',
              example: 5,
              schema: { type: 'integer', example: 5, description: 'A limit' },
            },
          ],
          responses: {
            '200': {
              description: 'A **list** of pets',
              content: {
                'application/json': {
                  example: [],
                  schema: { type: 'array', items: { type: 'string' } },
                },
              },
            },
            '404': { description: 'Nothing here' },
          },
        }),
      },
    },
  });

  it.each(['max', 'balanced'] as const)(
    '%s keeps every description and only strips its markup',
    (preset) => {
      const out = minify(spec, preset);
      const get = out.paths['/pets'].get;
      expect(out.info.description).toBe('About');
      expect(out.servers[0].description).toBe('Production');
      expect(get.description).toBe('Lists all pets');
      expect(get.parameters[0].description).toBe('Max items');
      expect(get.parameters[0].schema.description).toBe('A limit');
      expect(get.responses['200'].description).toBe('A list of pets');
      expect(get.responses['404'].description).toBe('Nothing here');
      expect(get.summary).toBeUndefined();
    }
  );

  it('removes all documentation when descriptions are turned off', () => {
    const out = minify(spec, 'max', { keepDescriptions: 'none' });
    const get = out.paths['/pets'].get;
    expect(out.info).toEqual({ title: 'T', version: '1' });
    expect(out.servers).toEqual([{ url: 'https://api.test' }]);
    expect(out.tags).toEqual([{ name: 'pets' }]);
    expect(get.summary).toBeUndefined();
    expect(get.description).toBeUndefined();
    expect(get['x-codegen']).toBeUndefined();
    expect(get.tags).toEqual(['pets']);
    expect(get.parameters).toEqual([
      { name: 'limit', in: 'query', schema: { type: 'integer' } },
    ]);
    expect(get.responses['200'].description).toBe('Success');
    expect(
      get.responses['200'].content['application/json'].example
    ).toBeUndefined();
    expect(get.responses['404']).toEqual({ description: 'Not Found' });
  });

  it('schema-only removes parameter descriptions but keeps schema ones', () => {
    const get = minify(spec, 'balanced', { keepDescriptions: 'schema-only' })
      .paths['/pets'].get;
    expect(get.parameters[0].description).toBeUndefined();
    expect(get.parameters[0].schema.description).toBe('A limit');
    expect(get.responses['200'].description).toBe('A list of pets');
  });

  it('min leaves the document as it was', () => {
    expect(minify(spec, 'min')).toEqual(spec);
  });

  it('adds a description to responses that lack one', () => {
    const out = minify(
      baseSpec({ paths: { '/a': { get: { responses: { '204': {} } } } } }),
      'balanced'
    );
    expect(out.paths['/a'].get.responses['204']).toEqual({
      description: 'No Content',
    });
  });

  it('never adds siblings to a response $ref', () => {
    const out = minify(
      baseSpec({
        paths: {
          '/a': {
            get: {
              responses: { '404': { $ref: '#/components/responses/Missing' } },
            },
          },
        },
        components: { responses: { Missing: { description: 'Missing' } } },
      }),
      'max'
    );
    expect(out.paths['/a'].get.responses['404']).toEqual({
      $ref: '#/components/responses/Missing',
    });
  });
});

describe('options', () => {
  const spec = baseSpec({
    paths: {
      '/a': {
        get: operation({
          summary: 'Keep me',
          'x-keep': 1,
          requestBody: {
            content: {
              'application/x-www-form-urlencoded': {
                schema: { type: 'object' },
                encoding: { a: { explode: true } },
              },
            },
          },
          responses: {
            '200': { description: 'OK' },
            '400': { description: 'Bad' },
            '500': { description: 'Oops' },
            default: { description: 'Other' },
          },
        }),
        post: operation({ deprecated: true }),
      },
      '/old': { get: operation({ deprecated: true }) },
    },
  });

  it('lets explicit options override the preset', () => {
    const out = minify(spec, 'max', {
      keepSummaries: true,
      removeDeprecated: false,
      removeExtensions: false,
    });
    expect(out.paths['/a'].get.summary).toBe('Keep me');
    expect(out.paths['/a'].get['x-keep']).toBe(1);
    expect(out.paths['/old']).toBeDefined();
  });

  it('ignores undefined overrides and rejects unknown presets', () => {
    expect(
      resolveOptions('max', { keepExamples: undefined }).keepExamples
    ).toBe(false);
    expect(() => resolveOptions('bogus' as never)).toThrow(/Unknown preset/);
  });

  it('removes deprecated operations and paths', () => {
    const out = minify(spec, 'balanced');
    expect(Object.keys(out.paths)).toEqual(['/a']);
    expect(Object.keys(out.paths['/a'])).toEqual(['get']);
  });

  it('removes error responses and encoding only when asked', () => {
    const kept = minify(spec, 'max').paths['/a'].get;
    expect(Object.keys(kept.responses)).toEqual([
      '200',
      '400',
      '500',
      'default',
    ]);
    expect(
      kept.requestBody.content['application/x-www-form-urlencoded'].encoding
    ).toBeDefined();

    const out = minify(spec, 'max', {
      removeErrorResponses: true,
      removeEncoding: true,
    }).paths['/a'].get;
    expect(Object.keys(out.responses)).toEqual(['200', 'default']);
    expect(
      out.requestBody.content['application/x-www-form-urlencoded'].encoding
    ).toBeUndefined();
  });

  it('keeps error responses when there is no success response', () => {
    const out = minify(
      baseSpec({
        paths: {
          '/a': { get: { responses: { '400': { description: 'Bad' } } } },
        },
      }),
      'max',
      {
        removeErrorResponses: true,
      }
    );
    expect(Object.keys(out.paths['/a'].get.responses)).toEqual(['400']);
  });
});

describe('unused components', () => {
  it('keeps everything reachable, including through other component types', () => {
    const out = minify(
      baseSpec({
        paths: {
          '/a': {
            get: {
              parameters: [{ $ref: '#/components/parameters/Page' }],
              responses: { '200': { $ref: '#/components/responses/Ok' } },
            },
          },
        },
        components: {
          parameters: {
            Page: {
              name: 'page',
              in: 'query',
              schema: { $ref: '#/components/schemas/PageNumber' },
            },
            Unused: { name: 'u', in: 'query' },
          },
          responses: {
            Ok: {
              description: 'OK',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Pet' },
                },
              },
            },
          },
          schemas: {
            PageNumber: { type: 'integer' },
            Pet: {
              oneOf: [{ $ref: '#/components/schemas/Cat' }],
              discriminator: {
                propertyName: 'kind',
                mapping: { dog: 'Dog', bird: '#/components/schemas/Bird' },
              },
            },
            Cat: {
              type: 'object',
              properties: { owner: { $ref: '#/components/schemas/Owner' } },
            },
            Dog: { type: 'object' },
            Bird: { type: 'object' },
            Owner: {
              type: 'object',
              properties: {
                pets: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Pet' },
                },
              },
            },
            Orphan: {
              type: 'object',
              properties: { other: { $ref: '#/components/schemas/Orphan2' } },
            },
            Orphan2: { type: 'object' },
          },
          securitySchemes: { key: { type: 'apiKey', name: 'k', in: 'header' } },
        },
      }),
      'balanced'
    );
    expect(Object.keys(out.components.schemas).sort()).toEqual([
      'Bird',
      'Cat',
      'Dog',
      'Owner',
      'PageNumber',
      'Pet',
    ]);
    expect(Object.keys(out.components.parameters)).toEqual(['Page']);
    expect(out.components.securitySchemes).toBeDefined();
    expect(findDanglingRefs(out)).toEqual([]);
  });
});

describe('extraction', () => {
  const errorSchema = {
    type: 'object',
    properties: {
      code: { type: 'integer' },
      message: { type: 'string' },
      details: { type: 'array', items: { type: 'string' } },
    },
  };
  const notFound = {
    description: 'Not Found',
    content: { 'application/json': { schema: errorSchema } },
  };

  it('does not overwrite an existing component with the same name', () => {
    const original = {
      description: 'ORIGINAL',
      content: { 'text/plain': { schema: { type: 'string' } } },
    };
    const spec = baseSpec({
      paths: {
        '/x': {
          get: {
            responses: { '404': { $ref: '#/components/responses/NotFound' } },
          },
        },
      },
      components: { responses: { NotFound: original } },
    });
    for (const p of ['/a', '/b', '/c'])
      spec.paths[p] = { get: { responses: { '404': notFound } } };

    const out = minify(spec, 'min', { extractCommonResponses: true });
    expect(out.components.responses.NotFound).toEqual(original);
    expect(out.components.responses.NotFound2).toEqual(notFound);
    expect(out.paths['/x'].get.responses['404']).toEqual({
      $ref: '#/components/responses/NotFound',
    });
    expect(out.paths['/a'].get.responses['404']).toEqual({
      $ref: '#/components/responses/NotFound2',
    });
  });

  it('reuses an existing identical component', () => {
    const spec = baseSpec({
      paths: { '/a': { get: { responses: { '404': notFound } } } },
      components: { responses: { Missing: structuredClone(notFound) } },
    });
    const out = minify(spec, 'min', { extractCommonResponses: true });
    expect(out.paths['/a'].get.responses['404']).toEqual({
      $ref: '#/components/responses/Missing',
    });
    expect(Object.keys(out.components.responses)).toEqual(['Missing']);
  });

  it('never makes the document bigger', () => {
    const spec = baseSpec();
    for (let i = 0; i < 50; i++) {
      spec.paths[`/p${i}`] = {
        get: {
          parameters: [{ name: 'q', in: 'query' }],
          responses: {
            '204': { description: 'No Content' },
            '200': jsonResponse({ type: 'string' }),
          },
        },
      };
    }
    const size = (overrides: object) =>
      JSON.stringify(minify(spec, 'max', overrides)).length;
    const without = size({
      extractCommonResponses: false,
      extractCommonSchemas: false,
      extractCommonParameters: false,
    });
    expect(size({})).toBeLessThanOrEqual(without);
    expect(minify(spec, 'max').paths['/p0'].get.responses['204']).toEqual({
      description: 'No Content',
    });
  });

  it('extracts repeated schemas, parameters and responses without wrapping $refs', () => {
    const spec = baseSpec({
      components: { responses: { Shared: { description: 'Shared' } } },
    });
    const param = {
      name: 'filter',
      in: 'query',
      schema: {
        type: 'array',
        items: { type: 'string', enum: ['open', 'closed', 'pending'] },
      },
    };
    for (const p of ['/a', '/b', '/c', '/d']) {
      spec.paths[p] = {
        get: {
          parameters: [structuredClone(param)],
          responses: {
            '200': jsonResponse(structuredClone(errorSchema)),
            '404': structuredClone(notFound),
            '500': { $ref: '#/components/responses/Shared' },
          },
        },
      };
    }
    const out = minify(spec, 'max');
    const get = out.paths['/a'].get;
    expect(get.parameters).toEqual([
      { $ref: '#/components/parameters/filter' },
    ]);
    expect(get.responses['404']).toEqual({
      $ref: '#/components/responses/NotFound',
    });
    expect(get.responses['500']).toEqual({
      $ref: '#/components/responses/Shared',
    });
    expect(
      out.components.responses.NotFound.content['application/json'].schema
    ).toEqual({
      $ref: '#/components/schemas/CommonObject',
    });
    expect(out.components.schemas.CommonObject).toEqual(errorSchema);
    expect(findDanglingRefs(out)).toEqual([]);
  });

  it('merges responses that differ only in removed fields', () => {
    const spec = baseSpec();
    ['first', 'second', 'third'].forEach((text, i) => {
      spec.paths[`/p${i}`] = {
        get: {
          responses: {
            '404': {
              ...structuredClone(notFound),
              description: `The ${text} thing was not found`,
            },
          },
        },
      };
    });
    const out = minify(spec, 'max', { keepDescriptions: 'none' });
    expect(Object.keys(out.components.responses)).toEqual(['NotFound']);
  });
});

describe('minifyOpenAPI', () => {
  const yamlSpec = `
openapi: 3.0.3
info: { title: T, version: '1' }
paths:
  /a:
    get:
      responses:
        '200': &ok
          description: Fine
        '201': *ok
`;

  it('converts between formats and reports sizes', async () => {
    const result = await minifyOpenAPI(
      yamlSpec,
      'yaml',
      resolveOptions('max'),
      'json'
    );
    const out = JSON.parse(result.minifiedContent);
    expect(out.paths['/a'].get.responses).toEqual({
      '200': { description: 'Fine' },
      '201': { description: 'Fine' },
    });
    expect(result.stats.minifiedSize).toBe(
      Buffer.byteLength(result.minifiedContent)
    );
    expect(result.stats.originalSize).toBe(Buffer.byteLength(yamlSpec));
  });

  it('counts what it removes', async () => {
    const spec = baseSpec({
      paths: {
        '/a': {
          get: operation({
            summary: 's',
            description: 'd',
            'x-a': 1,
            parameters: [
              { name: 'q', in: 'query', example: 1, description: 'd' },
            ],
          }),
        },
      },
    });
    const { stats } = await minifyOpenAPI(
      JSON.stringify(spec),
      'json',
      resolveOptions('max', { keepDescriptions: 'none' })
    );
    expect(stats.removedElements).toMatchObject({
      examples: 1,
      descriptions: 3,
      summaries: 1,
      extensions: 1,
    });
  });

  it('rejects documents that are not OpenAPI', async () => {
    await expect(
      minifyOpenAPI('{"swagger":"2.0"}', 'json', resolveOptions())
    ).rejects.toThrow(/Missing "openapi" field/);
  });
});
