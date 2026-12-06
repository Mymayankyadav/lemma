export interface InputSchema {
  type?: 'object' | 'array' | 'string' | 'integer' | 'boolean';
  properties?: Readonly<Record<string, InputSchema>>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: InputSchema;
  oneOf?: readonly InputSchema[];
  enum?: readonly unknown[];
  const?: unknown;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  maxProperties?: number;
  minProperties?: number;
  minimum?: number;
  maximum?: number;
  uniqueItems?: boolean;
  pattern?: string;
  format?: 'date' | 'date-time' | 'uri' | 'uuid';
  $ref?: string;
  $defs?: Readonly<Record<string, InputSchema>>;
  not?: InputSchema;
}

export type JsonObject = Record<string, unknown>;
export const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const date = /^\d{4}-\d{2}-\d{2}$/;
// PostgreSQL stores microseconds and accepts numeric UTC offsets below 16 hours.
const dateTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6}0*)?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/i;
const maxDateTimeLength = 128;
function validDate(value: string) {
  if (!date.test(value) || value.startsWith('0000-')) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function hasFormat(value: string, format: InputSchema['format']) {
  switch (format) {
    case 'uuid': return uuid.test(value);
    case 'date': return validDate(value);
    case 'date-time': return value.length <= maxDateTimeLength && dateTime.test(value) &&
      validDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
    case 'uri': return URL.canParse(value);
    default: return true;
  }
}

const maxJsonDepth = 64;
// Count the outermost object or array as level 1. Bound the depth before RPC
// serialization and check all strings for PostgreSQL jsonb decoding.
function validJsonInput(value: unknown): boolean {
  const pending = [{item: value, depth: 1}];
  const seen = new Set<object>();
  const validString = (text: string) => !text.includes('\0') && text.isWellFormed();
  while (pending.length) {
    const {item, depth} = pending.pop()!;
    if (typeof item === 'string') {
      if (!validString(item)) return false;
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item)) return false;
    } else if (item !== null && typeof item === 'object') {
      if (depth > maxJsonDepth || seen.has(item)) return false;
      seen.add(item);
      const childDepth = depth + 1;
      if (Array.isArray(item)) {
        for (const child of item) pending.push({item: child, depth: childDepth});
      } else {
        for (const [key,child] of Object.entries(item)) {
          if (!validString(key)) return false;
          pending.push({item: child, depth: childDepth});
        }
      }
    } else if (item !== null && typeof item !== 'boolean') return false;
  }
  return true;
}

/** Evaluate the keywords used by the Life tool template. References stay in the advertised schema. */
export function matchesInput(schema: InputSchema, value: unknown, defs = schema.$defs): boolean {
  return validJsonInput(value) && matchesSchema(schema,value,defs);
}

function matchesSchema(schema: InputSchema, value: unknown, defs = schema.$defs): boolean {
  if (schema.$ref) {
    const target = defs?.[schema.$ref.replace(/^#\/\$defs\//, '')];
    return target !== undefined && matchesSchema(target, value, defs);
  }
  if (Object.hasOwn(schema, 'const') && !Object.is(schema.const, value)) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.not && matchesSchema(schema.not, value, defs)) return false;
  if (typeof value === 'string' && ((schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) ||
    !hasFormat(value, schema.format))) return false;
  if (schema.oneOf && schema.oneOf.filter(arm => matchesSchema(arm, value, defs)).length !== 1) return false;
  switch (schema.type) {
    case 'object': {
      if (!isObject(value)) return false;
      const properties = schema.properties ?? {};
      const keys = Object.keys(value);
      return keys.length >= (schema.minProperties ?? 0) && keys.length <= (schema.maxProperties ?? Infinity) &&
        (schema.required ?? []).every(key => Object.hasOwn(value, key)) &&
        keys.every(key => Object.hasOwn(properties, key) ? matchesSchema(properties[key], value[key], defs) :
          schema.additionalProperties !== false);
    }
    case 'array':
      return Array.isArray(value) && value.length >= (schema.minItems ?? 0) &&
        value.length <= (schema.maxItems ?? Infinity) &&
        (!schema.uniqueItems || new Set(value).size === value.length) &&
        value.every(item => !schema.items || matchesSchema(schema.items, item, defs));
    case 'string': {
      if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed()) return false;
      const length = Array.from(value).length;
      return length >= (schema.minLength ?? 0) && length <= (schema.maxLength ?? Infinity);
    }
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value) &&
        value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
    case 'boolean': return typeof value === 'boolean';
    default: return true;
  }
}
