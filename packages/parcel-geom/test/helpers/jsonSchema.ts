/**
 * A small JSON Schema 2020-12 checker for the subset the fixture and results
 * schemas use: type, const, enum, properties, required, additionalProperties,
 * items, prefixItems, minItems, maxItems, minLength, pattern, minimum, oneOf,
 * anyOf, allOf and local $ref (#/$defs/...). Unknown keywords are refused so a
 * schema cannot silently use something this checker ignores.
 */
type Schema = boolean | { readonly [k: string]: unknown };

const KNOWN = new Set([
  '$schema',
  '$id',
  '$ref',
  '$defs',
  'title',
  'description',
  'type',
  'const',
  'enum',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'minLength',
  'pattern',
  'minimum',
  'oneOf',
  'anyOf',
  'allOf',
]);

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  return actual === t || (t === 'number' && actual === 'integer');
}

export function validateJson(root: Schema, value: unknown): string[] {
  const errors: string[] = [];
  const resolve = (ref: string): Schema => {
    if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`);
    let node: unknown = root;
    for (const part of ref.slice(2).split('/')) node = (node as Record<string, unknown>)[part];
    if (node === undefined) throw new Error(`unresolved $ref ${ref}`);
    return node as Schema;
  };
  const check = (schema: Schema, v: unknown, path: string, out: string[]): void => {
    if (schema === true) return;
    if (schema === false) {
      out.push(`${path}: not allowed`);
      return;
    }
    for (const k of Object.keys(schema))
      if (!KNOWN.has(k)) throw new Error(`unsupported keyword ${k} at ${path}`);
    if (typeof schema['$ref'] === 'string') check(resolve(schema['$ref']), v, path, out);
    if (typeof schema['type'] === 'string' && !matchesType(v, schema['type'])) {
      out.push(`${path}: expected ${schema['type']}, got ${typeOf(v)}`);
      return;
    }
    if ('const' in schema && JSON.stringify(schema['const']) !== JSON.stringify(v))
      out.push(`${path}: expected const ${JSON.stringify(schema['const'])}`);
    if (
      Array.isArray(schema['enum']) &&
      !schema['enum'].some((e) => JSON.stringify(e) === JSON.stringify(v))
    ) {
      out.push(`${path}: ${JSON.stringify(v)} not in enum`);
    }
    if (typeof v === 'string') {
      if (typeof schema['pattern'] === 'string' && !new RegExp(schema['pattern'], 'u').test(v))
        out.push(`${path}: does not match ${schema['pattern']}`);
      if (typeof schema['minLength'] === 'number' && v.length < schema['minLength'])
        out.push(`${path}: too short`);
    }
    if (typeof v === 'number' && typeof schema['minimum'] === 'number' && v < schema['minimum'])
      out.push(`${path}: below minimum`);
    if (Array.isArray(v)) {
      if (typeof schema['minItems'] === 'number' && v.length < schema['minItems'])
        out.push(`${path}: fewer than ${schema['minItems']} items`);
      if (typeof schema['maxItems'] === 'number' && v.length > schema['maxItems'])
        out.push(`${path}: more than ${schema['maxItems']} items`);
      const prefix = Array.isArray(schema['prefixItems'])
        ? (schema['prefixItems'] as Schema[])
        : [];
      prefix.forEach((s, i) => {
        if (i < v.length) check(s, v[i], `${path}[${i}]`, out);
      });
      if ('items' in schema) {
        for (let i = prefix.length; i < v.length; i++)
          check(schema['items'] as Schema, v[i], `${path}[${i}]`, out);
      }
    }
    if (typeOf(v) === 'object') {
      const obj = v as Record<string, unknown>;
      const props = (schema['properties'] ?? {}) as Record<string, Schema>;
      if (Array.isArray(schema['required'])) {
        for (const r of schema['required'] as string[])
          if (!(r in obj)) out.push(`${path}: missing ${r}`);
      }
      for (const [k, val] of Object.entries(obj)) {
        if (k in props) check(props[k] as Schema, val, `${path}.${k}`, out);
        else if ('additionalProperties' in schema)
          check(schema['additionalProperties'] as Schema, val, `${path}.${k}`, out);
      }
    }
    if (Array.isArray(schema['allOf']))
      for (const s of schema['allOf'] as Schema[]) check(s, v, path, out);
    if (Array.isArray(schema['anyOf'])) {
      const ok = (schema['anyOf'] as Schema[]).some((s) => {
        const e: string[] = [];
        check(s, v, path, e);
        return e.length === 0;
      });
      if (!ok) out.push(`${path}: matches none of anyOf`);
    }
    if (Array.isArray(schema['oneOf'])) {
      const results = (schema['oneOf'] as Schema[]).map((s) => {
        const e: string[] = [];
        check(s, v, path, e);
        return e;
      });
      const passing = results.filter((e) => e.length === 0).length;
      if (passing !== 1) {
        out.push(
          `${path}: matches ${passing} of oneOf (${results.map((e) => e[0] ?? 'ok').join(' | ')})`,
        );
      }
    }
  };
  check(root, value, '$', errors);
  return errors;
}
