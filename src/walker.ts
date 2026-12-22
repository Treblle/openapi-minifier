import { isObject } from './utils.js';

export type Obj = Record<string, unknown>;

export type NodeKind =
  | 'pathItem'
  | 'operation'
  | 'parameter'
  | 'header'
  | 'requestBody'
  | 'mediaType'
  | 'encoding'
  | 'response'
  | 'link'
  | 'callback'
  | 'schema'
  | 'securityScheme'
  | 'server'
  | 'reference';

export interface VisitContext {
  /** Container holding the node, so a visitor can replace it. */
  parent: Obj | unknown[];
  key: string | number;
  /** Kind of the object the node sits in. */
  parentKind: NodeKind | 'components' | 'document';
  /** For `reference` nodes: the kind of object the reference stands in for. */
  refKind?: NodeKind;
}

export type Visitor = (kind: NodeKind, node: Obj, ctx: VisitContext) => void;

export const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const;

const COMPONENT_KINDS: ReadonlyArray<[string, NodeKind]> = [
  ['schemas', 'schema'],
  ['responses', 'response'],
  ['parameters', 'parameter'],
  ['requestBodies', 'requestBody'],
  ['headers', 'header'],
  ['securitySchemes', 'securityScheme'],
  ['links', 'link'],
  ['callbacks', 'callback'],
  ['pathItems', 'pathItem'],
];

// Schema keywords whose value is a map of name -> schema. The names are
// user-defined, so they must never be treated as keywords.
const SCHEMA_MAPS = [
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
];
const SCHEMA_SINGLES = [
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'contentSchema',
];
const SCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];

/**
 * Walks an OpenAPI document following its structure and calls `visit` for
 * every OpenAPI object, parents before children. Because the walk knows what
 * kind of object it is in, visitors can act on keywords without touching
 * user-defined names (property names, component names, paths, media types)
 * or raw data (examples, defaults, enum values).
 *
 * Visitors may mutate the node in place. Children are read after the visit.
 */
export function traverse(spec: Obj, visit: Visitor): void {
  walkMap(spec.paths, 'pathItem', 'document', visit, true);
  walkMap(spec.webhooks, 'pathItem', 'document', visit, true);
  walkList(spec.servers, 'server', 'document', visit);

  const components = spec.components;
  if (isObject(components)) {
    for (const [section, kind] of COMPONENT_KINDS) {
      walkMap(components[section], kind, 'components', visit);
    }
  }
}

function walkMap(
  map: unknown,
  kind: NodeKind,
  parentKind: VisitContext['parentKind'],
  visit: Visitor,
  skipExtensions = false
): void {
  if (!isObject(map)) return;
  for (const key of Object.keys(map)) {
    if (skipExtensions && key.startsWith('x-')) continue;
    walkNode(kind, map, key, parentKind, visit);
  }
}

function walkList(
  list: unknown,
  kind: NodeKind,
  parentKind: VisitContext['parentKind'],
  visit: Visitor
): void {
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i++) {
    walkNode(kind, list, i, parentKind, visit);
  }
}

function walkNode(
  kind: NodeKind,
  parent: Obj | unknown[],
  key: string | number,
  parentKind: VisitContext['parentKind'],
  visit: Visitor
): void {
  const node = (parent as Record<string | number, unknown>)[key];
  if (!isObject(node)) return;

  // A schema or path item may carry keywords next to $ref; everything else
  // with a $ref is a plain Reference Object.
  if (
    kind !== 'schema' &&
    kind !== 'pathItem' &&
    typeof node.$ref === 'string'
  ) {
    visit('reference', node, { parent, key, parentKind, refKind: kind });
    return;
  }

  visit(kind, node, { parent, key, parentKind });

  switch (kind) {
    case 'pathItem':
      walkList(node.parameters, 'parameter', kind, visit);
      walkList(node.servers, 'server', kind, visit);
      for (const method of HTTP_METHODS) {
        walkNode('operation', node, method, kind, visit);
      }
      break;

    case 'operation':
      walkList(node.parameters, 'parameter', kind, visit);
      walkNode('requestBody', node, 'requestBody', kind, visit);
      walkMap(node.responses, 'response', kind, visit, true);
      walkMap(node.callbacks, 'callback', kind, visit, true);
      walkList(node.servers, 'server', kind, visit);
      break;

    case 'callback':
      walkMap(node, 'pathItem', kind, visit, true);
      break;

    case 'parameter':
    case 'header':
      walkNode('schema', node, 'schema', kind, visit);
      walkMap(node.content, 'mediaType', kind, visit);
      break;

    case 'requestBody':
      walkMap(node.content, 'mediaType', kind, visit);
      break;

    case 'mediaType':
      walkNode('schema', node, 'schema', kind, visit);
      walkMap(node.encoding, 'encoding', kind, visit);
      break;

    case 'encoding':
      walkMap(node.headers, 'header', kind, visit);
      break;

    case 'response':
      walkMap(node.headers, 'header', kind, visit);
      walkMap(node.content, 'mediaType', kind, visit);
      walkMap(node.links, 'link', kind, visit);
      break;

    case 'link':
      walkNode('server', node, 'server', kind, visit);
      break;

    case 'schema':
      for (const keyword of SCHEMA_MAPS) {
        walkMap(node[keyword], 'schema', kind, visit);
      }
      for (const keyword of SCHEMA_SINGLES) {
        walkNode('schema', node, keyword, kind, visit);
      }
      for (const keyword of SCHEMA_LISTS) {
        walkList(node[keyword], 'schema', kind, visit);
      }
      if (Array.isArray(node.items)) {
        walkList(node.items, 'schema', kind, visit);
      } else {
        walkNode('schema', node, 'items', kind, visit);
      }
      break;
  }
}
