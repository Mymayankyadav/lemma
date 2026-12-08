import type {InputSchema} from './life-schema.ts';

/** Share repeated schemas without changing the accepted inputs or their bounds. */
export function compactToolSchema(input: InputSchema): InputSchema {
  const visit = (schema: InputSchema, replace: (schema: InputSchema) => InputSchema): InputSchema => ({...schema,
    ...(schema.properties && {properties:Object.fromEntries(Object.entries(schema.properties).map(([key,value]) => [key,replace(value)]))}),
    ...(schema.items && {items:replace(schema.items)}),
    ...(schema.oneOf && {oneOf:schema.oneOf.map(replace)}),
    ...(schema.not && {not:replace(schema.not)}),
  });
  const trim = (schema: InputSchema): InputSchema => {
    const plain = Object.fromEntries(Object.entries(schema).filter(([key]) => !['description','title','$schema','$id'].includes(key)));
    return visit(plain,trim);
  };
  const schema = trim(input);
  if (schema.$defs) return schema;
  const counts = new Map<string,{schema:InputSchema;count:number}>();
  const count = (item: InputSchema): InputSchema => {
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
  const replace = (item: InputSchema): InputSchema => {
    const name = names.get(JSON.stringify(item));
    return name === undefined ? visit(item,replace) : {$ref:`#/$defs/${name}`};
  };
  const compact = {...visit(schema,replace),...(!repeated.length ? {} : {$defs:Object.fromEntries(
    repeated.map(([key,entry]) => [names.get(key)!,visit(entry.schema,replace)]),
  )})};
  return JSON.stringify(compact).length < JSON.stringify(schema).length ? compact : schema;
}
