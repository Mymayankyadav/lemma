import common from '../../../contracts/v1/common.schema.json' with {type:'json'};
import type {InputSchema} from './life-schema.ts';

type Contract = InputSchema & {$id: string};

export function browserContractSchemas(schemas: readonly {$id: string}[]) {
  const documents = new Map<string, Contract>([common,...schemas].map(doc => [doc.$id,doc as Contract]));

  return function inline(schema: InputSchema & {$id?: string; $schema?: string; title?: string}, uri: string): InputSchema {
    if (schema.$ref) {
      const link = new URL(schema.$ref,uri);
      const pointer = link.hash.replace('#/$defs/','');
      link.hash = '';
      const document = documents.get(link.href);
      const target = pointer ? document?.$defs?.[pointer] : document;
      if (!target) throw new Error('Unknown Life wire schema');
      return inline(target,link.href);
    }
    // The tool list needs the inlined schema without standalone document metadata.
    const {properties,items,oneOf,not,$defs: _defs,$id: _id,$schema: _schema,title: _title,...rest} = schema;
    return {...rest,
      ...(properties && {properties:Object.fromEntries(Object.entries(properties).map(([key,value]) => [key,inline(value,uri)]))}),
      ...(items && {items:inline(items,uri)}), ...(oneOf && {oneOf:oneOf.map(item => inline(item,uri))}),
      ...(not && {not:inline(not,uri)}),
    };
  };
}
