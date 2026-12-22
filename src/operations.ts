import { compactDescription } from './description.js';
import { decodeSegment, removeUnusedComponents } from './refs.js';
import type { OpenAPISpec } from './types.js';
import { isObject } from './utils.js';
import { HTTP_METHODS, type Obj } from './walker.js';

export interface OperationInfo {
  /** Lower-case HTTP method. */
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  deprecated: boolean;
}

/**
 * Selects operations. Values of one kind are alternatives; the kinds combine,
 * so an operation must satisfy every kind that is given.
 */
export interface OperationFilter {
  /** Tag names, compared without regard to case. */
  tags?: string[];
  /** Paths. `*` matches within one segment, `**` across segments. */
  paths?: string[];
  /** Operation ids, or `METHOD /path`. */
  operations?: string[];
}

export interface FilterResult {
  spec: OpenAPISpec;
  /** Operations in the document before filtering. */
  total: number;
  /** Operations the filter selected. */
  kept: number;
}

const PATH_ITEMS_PREFIX = '#/components/pathItems/';
const MAX_SUMMARY_LENGTH = 160;
const STOP_WORDS = new Set(
  'a an and by for from in of on or the to with'.split(' ')
);

export function isFilterActive(filter: OperationFilter | undefined): boolean {
  return (
    filter !== undefined &&
    [filter.tags, filter.paths, filter.operations].some(
      (values) => values !== undefined && values.length > 0
    )
  );
}

/** Follows a path item that is a reference into `components/pathItems`. */
function resolvePathItem(spec: Obj, item: unknown): unknown {
  if (!isObject(item) || typeof item.$ref !== 'string') return item;
  if (!item.$ref.startsWith(PATH_ITEMS_PREFIX)) return undefined;
  const name = decodeSegment(item.$ref.slice(PATH_ITEMS_PREFIX.length));
  const components = spec.components;
  const pathItems = isObject(components) ? components.pathItems : undefined;
  return isObject(pathItems) &&
    Object.prototype.hasOwnProperty.call(pathItems, name)
    ? pathItems[name]
    : undefined;
}

function describe(method: string, path: string, operation: Obj): OperationInfo {
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value : undefined;
  return {
    method,
    path,
    operationId: text(operation.operationId),
    summary: text(operation.summary),
    description: text(operation.description),
    tags: Array.isArray(operation.tags)
      ? operation.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    deprecated: operation.deprecated === true,
  };
}

/** Lists every operation under `paths`, in document order. */
export function listOperations(spec: OpenAPISpec): OperationInfo[] {
  const operations: OperationInfo[] = [];
  if (!isObject(spec.paths)) return operations;
  for (const [path, raw] of Object.entries(spec.paths)) {
    const item = resolvePathItem(spec, raw);
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (isObject(operation))
        operations.push(describe(method, path, operation));
    }
  }
  return operations;
}

function pathMatcher(pattern: string): (path: string) => boolean {
  const source = pattern
    .split(/(\*\*|\*)/)
    .map((part) =>
      part === '**'
        ? '.*'
        : part === '*'
          ? '[^/]*'
          : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    )
    .join('');
  const regex = new RegExp(`^${source}$`);
  return (path) => regex.test(path);
}

/** Whether `reference` (an operation id, or `METHOD /path`) names the operation. */
export function matchesOperationRef(
  operation: OperationInfo,
  reference: string
): boolean {
  const trimmed = reference.trim();
  if (operation.operationId === trimmed) return true;
  const methodAndPath = /^([A-Za-z]+)\s+(\/.*)$/.exec(trimmed);
  return (
    methodAndPath !== null &&
    methodAndPath[1].toLowerCase() === operation.method &&
    methodAndPath[2] === operation.path
  );
}

type Test = (operation: OperationInfo) => boolean;

/**
 * Builds one test per kind of filter value. A value that selects nothing on
 * its own is almost always a typo, so it is an error rather than an empty
 * result.
 */
function buildTests(
  filter: OperationFilter,
  operations: OperationInfo[]
): Test[] {
  const tests: Test[] = [];
  const add = (
    values: string[] | undefined,
    label: string,
    test: (value: string) => Test
  ): void => {
    if (values === undefined || values.length === 0) return;
    const each = values.map(test);
    const unmatched = values.filter((_, i) => !operations.some(each[i]));
    if (unmatched.length > 0) {
      throw new Error(
        `No operation matches ${label} ${unmatched.map((value) => `"${value}"`).join(', ')}`
      );
    }
    tests.push((operation) => each.some((matches) => matches(operation)));
  };

  add(filter.tags, 'the tag', (tag) => {
    const wanted = tag.toLowerCase();
    return (operation): boolean =>
      operation.tags.some((name) => name.toLowerCase() === wanted);
  });
  add(filter.paths, 'the path', (pattern) => {
    const matches = pathMatcher(pattern);
    return (operation): boolean => matches(operation.path);
  });
  add(
    filter.operations,
    'the operation',
    (reference) =>
      (operation): boolean =>
        matchesOperationRef(operation, reference)
  );
  return tests;
}

/**
 * Returns a document holding only the selected operations and the components
 * they need. The input is not changed, but the result shares its nodes: copy
 * it before editing it in place when the input is still needed.
 */
export function filterSpec(
  spec: OpenAPISpec,
  filter: OperationFilter
): FilterResult {
  const operations = listOperations(spec);
  const tests = buildTests(filter, operations);
  const selected = operations.filter((operation) =>
    tests.every((test) => test(operation))
  );
  if (selected.length === 0) {
    throw new Error('No operations match the given filters');
  }

  const keep = new Set(selected.map(({ method, path }) => `${method} ${path}`));
  const paths = Object.entries(isObject(spec.paths) ? spec.paths : {}).flatMap(
    ([path, raw]): Array<[string, unknown]> => {
      const item = resolvePathItem(spec, raw);
      if (!isObject(item)) return [];
      const copy = { ...item };
      let kept = 0;
      for (const method of HTTP_METHODS) {
        if (!isObject(copy[method])) continue;
        if (keep.has(`${method} ${path}`)) kept++;
        else delete copy[method];
      }
      return kept > 0 ? [[path, copy]] : [];
    }
  );

  const result: OpenAPISpec = { ...spec, paths: Object.fromEntries(paths) };
  // Webhooks are calls the API makes, not operations a client can select.
  delete result.webhooks;

  if (Array.isArray(spec.tags)) {
    const used = new Set(selected.flatMap((operation) => operation.tags));
    result.tags = spec.tags.filter(
      (tag) => isObject(tag) && used.has(tag.name as string)
    );
  }

  if (isObject(spec.components)) {
    // Copied two levels deep, so pruning leaves the input's components alone.
    result.components = Object.fromEntries(
      Object.entries(spec.components).map(([section, entries]) => [
        section,
        isObject(entries) ? { ...entries } : entries,
      ])
    );
    pruneSecurity(result);
    removeUnusedComponents(result);
  }

  return { spec: result, total: operations.length, kept: selected.length };
}

/**
 * Drops the security schemes, and the OAuth scopes, that no remaining
 * operation asks for. A large API can declare hundreds of scopes, which would
 * otherwise outweigh a small selection of operations.
 *
 * It only acts on what the security requirements name: when they name no
 * scheme at all, or no scope of a scheme, there is nothing to go by and
 * everything is kept.
 */
function pruneSecurity(spec: OpenAPISpec): void {
  const schemes = spec.components?.securitySchemes;
  if (!isObject(schemes)) return;

  const used = new Map<string, Set<string>>();
  const collect = (requirements: unknown): void => {
    if (!Array.isArray(requirements)) return;
    for (const requirement of requirements) {
      if (!isObject(requirement)) continue;
      for (const [name, scopes] of Object.entries(requirement)) {
        const known = used.get(name) ?? new Set<string>();
        for (const scope of Array.isArray(scopes) ? scopes : []) {
          if (typeof scope === 'string') known.add(scope);
        }
        used.set(name, known);
      }
    }
  };
  collect(spec.security);
  for (const item of Object.values(spec.paths)) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (isObject(operation)) collect(operation.security);
    }
  }
  if (used.size === 0) return;

  const kept: Array<[string, unknown]> = [];
  for (const [name, scheme] of Object.entries(schemes)) {
    const scopes = used.get(name);
    if (scopes === undefined) continue;
    kept.push([
      name,
      scopes.size > 0 && isObject(scheme) && isObject(scheme.flows)
        ? {
            ...scheme,
            flows: Object.fromEntries(
              Object.entries(scheme.flows).map(([flow, value]) => [
                flow,
                isObject(value) && isObject(value.scopes)
                  ? {
                      ...value,
                      scopes: Object.fromEntries(
                        Object.entries(value.scopes).filter(([scope]) =>
                          scopes.has(scope)
                        )
                      ),
                    }
                  : value,
              ])
            ),
          }
        : scheme,
    ]);
  }
  (spec.components as Obj).securitySchemes = Object.fromEntries(kept);
}

/** A one-line label for an operation: its summary, or the start of its description. */
function shortSummary(operation: OperationInfo): string {
  if (operation.summary !== undefined) {
    return operation.summary.replace(/\s+/g, ' ').trim();
  }
  if (operation.description === undefined) return '';
  const text = compactDescription(operation.description)
    .replace(/\s+/g, ' ')
    .trim();
  const sentence = /^(.*?[.!?])(?:\s|$)/.exec(text)?.[1] ?? text;
  return sentence.length > MAX_SUMMARY_LENGTH
    ? `${sentence.slice(0, MAX_SUMMARY_LENGTH - 3).trimEnd()}...`
    : sentence;
}

/** `METHOD path<TAB>operationId<TAB>summary`, the row format of the index. */
export function indexLine(operation: OperationInfo): string {
  const summary = shortSummary(operation);
  return [
    `${operation.method.toUpperCase()} ${operation.path}`,
    operation.operationId ?? '',
    operation.deprecated ? `${summary} [deprecated]`.trim() : summary,
  ]
    .join('\t')
    .trimEnd();
}

/**
 * Renders a compact text index of operations, grouped by their first tag:
 * enough to choose an operation without reading the specification.
 */
export function formatIndex(
  spec: OpenAPISpec,
  operations: OperationInfo[]
): string {
  const info = isObject(spec.info) ? spec.info : {};
  const title = [info.title, info.version]
    .filter((part) => typeof part === 'string' && part !== '')
    .join(' ');
  const count = `${operations.length} operation${operations.length === 1 ? '' : 's'}`;

  const groups = new Map<string, OperationInfo[]>();
  for (const operation of operations) {
    const tag = operation.tags[0] ?? '';
    const group = groups.get(tag);
    if (group) group.push(operation);
    else groups.set(tag, [operation]);
  }

  const lines = [
    `# ${title ? `${title}: ` : ''}${count}`,
    '# METHOD path<TAB>operationId<TAB>summary',
  ];
  const tagged = groups.size > 1 || !groups.has('');
  for (const [tag, group] of groups) {
    if (tagged) lines.push('', `## ${tag || 'Untagged'}`);
    lines.push(...group.map(indexLine));
  }
  return `${lines.join('\n').replace(/[\r\v\f]/g, ' ')}\n`;
}

/**
 * Ranks operations against free-text keywords. Matches in the operation id,
 * summary, tags and path count for more than matches in the description.
 */
export function searchOperations(
  operations: OperationInfo[],
  query: string,
  limit = 20
): OperationInfo[] {
  const terms = query
    // "addComment" is searched as "add comment".
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 1 && !STOP_WORDS.has(term))
    // "issues" should also find "issue".
    .map((term) =>
      term.length > 3 && term.endsWith('s') ? term.slice(0, -1) : term
    );
  if (terms.length === 0) return [];

  const ranked = operations.flatMap((operation, position) => {
    const fields: Array<[text: string, weight: number]> = [
      [operation.operationId ?? '', 4],
      [operation.summary ?? '', 4],
      [operation.tags.join(' '), 3],
      [operation.path, 3],
      [operation.method, 2],
      [operation.description ?? '', 1],
    ];
    const haystacks = fields.map(
      ([text, weight]) => [text.toLowerCase(), weight] as const
    );
    let matched = 0;
    let score = 0;
    for (const term of terms) {
      const best = Math.max(
        0,
        ...haystacks.map(([text, weight]) => (text.includes(term) ? weight : 0))
      );
      if (best > 0) matched++;
      score += best;
    }
    return matched > 0 ? [{ operation, matched, score, position }] : [];
  });

  ranked.sort(
    (a, b) =>
      b.score - a.score || b.matched - a.matched || a.position - b.position
  );
  return ranked.slice(0, Math.max(1, limit)).map(({ operation }) => operation);
}
