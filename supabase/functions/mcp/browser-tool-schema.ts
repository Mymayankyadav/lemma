import type {InputSchema} from './life-schema.ts';

/** Discovery is JSON Schema 2020-12. Call admission uses InputSchema separately. */
export interface ToolInputSchema extends InputSchema {
  properties?: Readonly<Record<string, ToolInputSchema>>;
  patternProperties?: Readonly<Record<string, ToolInputSchema>>;
  items?: ToolInputSchema;
  oneOf?: readonly ToolInputSchema[];
  not?: ToolInputSchema;
  $defs?: Readonly<Record<string, ToolInputSchema>>;
  unevaluatedProperties?: false;
}

/** Move object type, closure and shared requirements to an enclosing schema. */
export function openObjectArm(schema: InputSchema, inherited: readonly string[]): ToolInputSchema {
  const {type: _type,additionalProperties: _closed,required,...rest} = schema;
  const local = required?.filter(name => !inherited.includes(name));
  return {...rest,...(local?.length && {required:local})};
}

function factorObjectClosure(schema: ToolInputSchema): ToolInputSchema {
  const arms = schema.oneOf;
  if (schema.type !== 'object' || !arms?.length || Object.keys(schema).length !== 2 || !arms.every(arm =>
    arm.type === 'object' && arm.additionalProperties === false && arm.properties &&
    Object.keys(arm).every(key => ['type','additionalProperties','properties','required'].includes(key)),
  )) return schema;

  const values = (field: InputSchema) => {
    const tags = Object.hasOwn(field,'const') ? [field.const] : field.enum;
    return tags?.every(tag => typeof tag === 'string') ? tags : undefined;
  };
  // Each pair needs a required tag with disjoint values. The old clauses then
  // stay disjoint after opening their property sets for the enclosing check.
  if (!arms.every((arm,index) => arms.slice(index+1).every(other => arm.required?.some(field => {
    if (!other.required?.includes(field) || !arm.properties?.[field] || !other.properties?.[field]) return false;
    const left = values(arm.properties[field]);
    const right = values(other.properties[field]);
    return left && right && left.every(value => !right.includes(value));
  })))) return schema;

  const required = arms[0].required?.filter(field => arms.every(arm => arm.required?.includes(field))) ?? [];
  return {type:'object',...(required.length && {required}),oneOf:arms.map(arm => openObjectArm(arm,required)),
    unevaluatedProperties:false};
}

const uuidPattern = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const siteOriginPattern = '^https://(?=[a-z0-9.-]{1,253}(?::|(?![\\s\\S])))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?(?![\\s\\S])';

function compactBounds(schema: ToolInputSchema): ToolInputSchema {
  if (schema.type === 'string' && schema.pattern === uuidPattern && schema.minLength === 36 && schema.maxLength === 36) {
    const {minLength: _min,maxLength: _max,...rest} = schema;
    return {...rest,pattern:'^[a-f\\d]{8}(?:-[a-f\\d]{4}){3}-[a-f\\d]{12}(?![\\s\\S])'};
  }
  if (schema.type === 'string' && schema.pattern === siteOriginPattern && schema.minLength === 1 && schema.maxLength === 267 &&
      schema.not?.pattern === ':443$' && Object.keys(schema.not).length === 1) {
    const {minLength: _min,maxLength: _max,not: _defaultPort,...rest} = schema;
    // The same DNS label lengths and port range 1 through 65535 imply the length bound.
    return {...rest,pattern:'^https://(?=[a-z0-9.-]{1,253}(?::|$))(?:(?!-)[a-z0-9-]{1,63}(?<!-)\\.)+[a-z][a-z0-9-]{0,62}(?<!-)(?::(?!443$)(?:[1-9]\\d{0,3}|[1-5]\\d{4}|6(?:[0-4]\\d{3}|5(?:[0-4]\\d{2}|5(?:[0-2]\\d|3[0-5])))))?(?![\\s\\S])'};
  }
  if (schema.type === 'string' && schema.enum?.length && schema.enum.every(value => typeof value === 'string')) {
    const {type: _type,...rest} = schema;
    return rest;
  }
  if (schema.required?.length === 0) {
    const {required: _required,...rest} = schema;
    return rest;
  }
  if (schema.type === 'object' && schema.additionalProperties === false && schema.properties && !schema.patternProperties &&
      schema.minProperties === undefined && schema.required?.length === Object.keys(schema.properties).length &&
      schema.required.every(name => Object.hasOwn(schema.properties!,name))) {
    const {required,...rest} = schema;
    const compact = {...rest,minProperties:required.length};
    if (JSON.stringify(compact).length < JSON.stringify(schema).length) return compact;
  }
  return schema;
}

/** Share repeated schemas without changing the accepted inputs or their bounds. */
export function compactToolSchema(input: ToolInputSchema): ToolInputSchema {
  const visit = (schema: ToolInputSchema, replace: (schema: ToolInputSchema) => ToolInputSchema): ToolInputSchema => ({...schema,
    ...(schema.properties && {properties:Object.fromEntries(Object.entries(schema.properties).map(([key,value]) => [key,replace(value)]))}),
    ...(schema.patternProperties && {patternProperties:Object.fromEntries(Object.entries(schema.patternProperties).map(([key,value]) => [key,replace(value)]))}),
    ...(schema.items && {items:replace(schema.items)}),
    ...(schema.oneOf && {oneOf:schema.oneOf.map(replace)}),
    ...(schema.not && {not:replace(schema.not)}),
  });
  const trim = (schema: ToolInputSchema): ToolInputSchema => {
    const plain = Object.fromEntries(Object.entries(schema).filter(([key]) => !['description','title','$schema','$id'].includes(key)));
    return compactBounds(factorObjectClosure(visit(plain,trim)));
  };
  const schema = trim(input);
  if (schema.$defs) return schema;
  const counts = new Map<string,{schema:ToolInputSchema;count:number}>();
  const count = (item: ToolInputSchema): ToolInputSchema => {
    const key = JSON.stringify(item);
    const entry = counts.get(key);
    counts.set(key,{schema:item,count:(entry?.count ?? 0) + 1});
    visit(item,count);
    return item;
  };
  count(schema);
  const repeated = [...counts.entries()].filter(([key,entry]) => entry.count > 1 &&
    (key.length - 22) * (entry.count - 1) > 28).sort(([a],[b]) => a.localeCompare(b));
  const names = new Map(repeated.map(([key],index) => [key,index.toString(36)]));
  const replace = (item: ToolInputSchema): ToolInputSchema => {
    const name = names.get(JSON.stringify(item));
    return name === undefined ? visit(item,replace) : {$ref:`#/$defs/${name}`};
  };
  const compact = {...visit(schema,replace),...(!repeated.length ? {} : {$defs:Object.fromEntries(
    repeated.map(([key,entry]) => [names.get(key)!,visit(entry.schema,replace)]),
  )})};
  return JSON.stringify(compact).length < JSON.stringify(schema).length ? compact : schema;
}
