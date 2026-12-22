import { statusText } from './description.js';
import { encodeSegment } from './refs.js';
import { isObject } from './utils.js';
import { traverse, type Obj } from './walker.js';

type Section = 'schemas' | 'parameters' | 'responses';

interface Site {
  parent: Obj | unknown[];
  key: string | number;
  node: Obj;
}

export interface ExtractionOptions {
  schemas: boolean;
  parameters: boolean;
  responses: boolean;
}

export interface ExtractionCounts {
  schemas: number;
  parameters: number;
  responses: number;
}

/**
 * Replaces repeated inline schemas, parameters and responses with a $ref to
 * a single component, but only where doing so makes the document smaller.
 *
 * Run this after minification: objects that differed only in removed fields
 * are identical by then. Schemas go first so that the parameters and
 * responses containing them become identical too.
 */
export function extractCommonComponents(
  spec: Obj,
  options: ExtractionOptions
): ExtractionCounts {
  const counts: ExtractionCounts = { schemas: 0, parameters: 0, responses: 0 };

  if (options.schemas) {
    const sites: Site[] = [];
    traverse(spec, (kind, node) => {
      if (kind !== 'parameter' && kind !== 'header' && kind !== 'mediaType')
        return;
      const schema = node.schema;
      if (isObject(schema) && typeof schema.$ref !== 'string') {
        sites.push({ parent: node, key: 'schema', node: schema });
      }
    });
    counts.schemas = extractSection(spec, 'schemas', sites, schemaName);
  }

  if (options.parameters) {
    const sites: Site[] = [];
    traverse(spec, (kind, node, ctx) => {
      if (kind === 'parameter' && ctx.parentKind !== 'components') {
        sites.push({ parent: ctx.parent, key: ctx.key, node });
      }
    });
    counts.parameters = extractSection(
      spec,
      'parameters',
      sites,
      parameterName
    );
  }

  if (options.responses) {
    const sites: Site[] = [];
    traverse(spec, (kind, node, ctx) => {
      if (kind === 'response' && ctx.parentKind === 'operation') {
        sites.push({ parent: ctx.parent, key: ctx.key, node });
      }
    });
    counts.responses = extractSection(spec, 'responses', sites, responseName);
  }

  return counts;
}

function extractSection(
  spec: Obj,
  section: Section,
  sites: Site[],
  suggestName: (sites: Site[]) => string
): number {
  if (sites.length === 0) return 0;

  const existing =
    isObject(spec.components) && isObject(spec.components[section])
      ? spec.components[section]
      : {};
  const takenNames = new Set(Object.keys(existing));

  // Components already in the document can absorb identical inline copies.
  const existingByContent = new Map<string, string>();
  for (const [name, component] of Object.entries(existing)) {
    if (isObject(component) && typeof component.$ref !== 'string') {
      const content = canonicalJson(component);
      if (!existingByContent.has(content)) existingByContent.set(content, name);
    }
  }

  const groups = new Map<string, Site[]>();
  for (const site of sites) {
    const content = canonicalJson(site.node);
    const group = groups.get(content);
    if (group) group.push(site);
    else groups.set(content, [site]);
  }

  const refFor = (name: string): string =>
    `#/components/${section}/${encodeSegment(name)}`;
  // Serialized size of {"$ref":"..."}
  const refSize = (name: string): number => refFor(name).length + 11;

  let extracted = 0;
  for (const [content, group] of groups) {
    const size = content.length;
    let name = existingByContent.get(content);

    if (name !== undefined) {
      if (size <= refSize(name)) continue;
    } else {
      if (group.length < 2) continue;
      name = uniqueName(suggestName(group), takenNames);
      // Cost of the new component entry: "name":<content>,
      const cost = group.length * refSize(name) + size + name.length + 4;
      if (group.length * size <= cost) continue;

      takenNames.add(name);
      const components = (
        isObject(spec.components) ? spec.components : (spec.components = {})
      ) as Obj;
      const target = (
        isObject(components[section])
          ? components[section]
          : (components[section] = {})
      ) as Obj;
      target[name] = group[0].node;
    }

    const ref = refFor(name);
    for (const site of group) {
      (site.parent as Record<string | number, unknown>)[site.key] = {
        $ref: ref,
      };
    }
    extracted += group.length;
  }

  return extracted;
}

/** JSON with object keys sorted, so equal content gives an equal string. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    if (record[key] !== undefined) {
      parts.push(`${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    }
  }
  return `{${parts.join(',')}}`;
}

function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}${suffix}`)) suffix++;
  return `${base}${suffix}`;
}

/** Component names must match ^[a-zA-Z0-9._-]+$ */
function sanitizeName(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9._-]+/g, '_');
  // Trimmed by hand: /_+$/ is quadratic on long runs of underscores.
  let start = 0;
  let end = clean.length;
  while (start < end && clean[start] === '_') start++;
  while (end > start && clean[end - 1] === '_') end--;
  return clean.slice(start, end);
}

function pascalCase(text: string): string {
  return text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
}

function refTargetName(schema: unknown): string | undefined {
  if (!isObject(schema) || typeof schema.$ref !== 'string') return undefined;
  const name = sanitizeName(
    schema.$ref.slice(schema.$ref.lastIndexOf('/') + 1)
  );
  return name || undefined;
}

function schemaName(sites: Site[]): string {
  const schema = sites[0].node;
  if (schema.type === 'array' || schema.items !== undefined) {
    const itemName = refTargetName(schema.items);
    return itemName ? `${itemName}List` : 'CommonArray';
  }
  if (Array.isArray(schema.enum)) return 'CommonEnum';
  if (schema.type === 'object' || schema.properties !== undefined)
    return 'CommonObject';
  return 'CommonSchema';
}

function parameterName(sites: Site[]): string {
  const name =
    typeof sites[0].node.name === 'string'
      ? sanitizeName(sites[0].node.name)
      : '';
  return name || 'CommonParameter';
}

function responseName(sites: Site[]): string {
  const code = String(sites[0].key);
  if (sites.every((site) => String(site.key) === code)) {
    const text = statusText(code);
    if (text) return pascalCase(text);
  }
  const description = sites[0].node.description;
  if (
    typeof description === 'string' &&
    /^[A-Za-z][A-Za-z0-9 ]{0,30}$/.test(description)
  ) {
    return pascalCase(description);
  }
  return 'CommonResponse';
}
