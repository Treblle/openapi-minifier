import { isObject } from './utils.js';
import type { Obj } from './walker.js';

// Component sections whose entries only matter when something references
// them. Security schemes are referenced by name, not by $ref, and are kept.
const PRUNABLE_SECTIONS = [
  'schemas',
  'responses',
  'parameters',
  'examples',
  'requestBodies',
  'headers',
  'links',
  'callbacks',
  'pathItems',
];

const COMPONENTS_PREFIX = '#/components/';

export function decodeSegment(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Not percent-encoded; use as is.
  }
  return decoded.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Escapes a name for use as a JSON Pointer segment inside a $ref. */
export function encodeSegment(name: string): string {
  return name.replace(/~/g, '~0').replace(/\//g, '~1');
}

export type RefHandler = (section: string, name: string) => void;

function reportRef(ref: string, onRef: RefHandler): void {
  if (!ref.startsWith(COMPONENTS_PREFIX)) return;
  const rest = ref.slice(COMPONENTS_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return;
  const end = rest.indexOf('/', slash + 1);
  const name = end === -1 ? rest.slice(slash + 1) : rest.slice(slash + 1, end);
  onRef(rest.slice(0, slash), decodeSegment(name));
}

/**
 * Reports every component a value points to. This scans generically rather
 * than structurally, so a "$ref" inside example data also counts: keeping a
 * component that is not needed is harmless, dropping one that is needed is not.
 */
export function scanRefs(value: unknown, onRef: RefHandler): void {
  if (Array.isArray(value)) {
    for (const item of value) scanRefs(item, onRef);
    return;
  }
  if (!isObject(value)) return;

  for (const key of Object.keys(value)) {
    const child = value[key];
    if (key === '$ref' && typeof child === 'string') {
      reportRef(child, onRef);
    } else if (
      key === 'discriminator' &&
      isObject(child) &&
      isObject(child.mapping)
    ) {
      // Mapping values are either $ref-style pointers or bare schema names.
      for (const target of Object.values(child.mapping)) {
        if (typeof target !== 'string') continue;
        if (target.startsWith('#')) reportRef(target, onRef);
        else onRef('schemas', target);
      }
    } else {
      scanRefs(child, onRef);
    }
  }
}

/**
 * Removes components that nothing reachable from outside `components`
 * refers to, following references transitively. Returns how many were removed.
 */
export function removeUnusedComponents(spec: Obj): number {
  const components = spec.components;
  if (!isObject(components)) return 0;

  const used = new Set<string>();
  const pending: unknown[] = [];

  const mark: RefHandler = (section, name) => {
    const id = `${section}\n${name}`;
    if (used.has(id)) return;
    used.add(id);
    const entries = components[section];
    if (
      isObject(entries) &&
      Object.prototype.hasOwnProperty.call(entries, name)
    ) {
      pending.push(entries[name]);
    }
  };

  for (const key of Object.keys(spec)) {
    if (key !== 'components') scanRefs(spec[key], mark);
  }
  for (const section of Object.keys(components)) {
    if (!PRUNABLE_SECTIONS.includes(section))
      scanRefs(components[section], mark);
  }
  while (pending.length > 0) {
    scanRefs(pending.pop(), mark);
  }

  let removed = 0;
  for (const section of PRUNABLE_SECTIONS) {
    const entries = components[section];
    if (!isObject(entries)) continue;
    for (const name of Object.keys(entries)) {
      if (!used.has(`${section}\n${name}`)) {
        delete entries[name];
        removed++;
      }
    }
    if (Object.keys(entries).length === 0) delete components[section];
  }
  if (Object.keys(components).length === 0) delete spec.components;

  return removed;
}

/** Returns every local `$ref` in the document that points at nothing. */
export function findDanglingRefs(spec: unknown): string[] {
  const dangling = new Set<string>();

  const resolves = (ref: string): boolean => {
    let current: unknown = spec;
    for (const segment of ref.slice(2).split('/')) {
      if (current === null || typeof current !== 'object') return false;
      const key = decodeSegment(segment);
      if (!Object.prototype.hasOwnProperty.call(current, key)) return false;
      current = (current as Record<string, unknown>)[key];
    }
    return true;
  };

  const scan = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) scan(item);
    } else if (isObject(value)) {
      for (const key of Object.keys(value)) {
        const child = value[key];
        if (key === '$ref' && typeof child === 'string') {
          if (child.startsWith('#/') && !resolves(child)) dangling.add(child);
        } else {
          scan(child);
        }
      }
    }
  };

  scan(spec);
  return [...dangling];
}
