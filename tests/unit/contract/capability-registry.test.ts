import {describe,expect,it} from 'vitest';
import {readFileSync,readdirSync} from 'node:fs';
import {readerCapabilities} from '../../fixtures/reader/capability-registry';
import {lifeCapabilities,lifeCapabilityExtensions} from '../../fixtures/life/capability-registry';
import {goalCapabilities} from '../habits/capability-registry';
import {widgetCapabilities} from '../widgets/capability-registry';
import {tutorCapabilities} from '../tutor/capability-registry';
import {lineCapabilities} from '../line/capability-registry';

type Classification='owner-editable'|'command-managed'|'derived'|'credential';
type ColumnRecord={
  classification:Classification;
  appPath:string;
  mcpPath:string;
  exportPolicy:string;
  deletionPolicy:string;
};
type Inventory={table:string;version:number;columns:Record<string,ColumnRecord>};
const classifications=new Set<Classification>([
  'owner-editable','command-managed','derived','credential'
]);

// Only executable DDL counts: a quoted function body can describe another
// CREATE TABLE without actually creating it. SQL comments are not schema.
function executableSql(sql:string):string{
  return sql.replace(/\$([a-zA-Z_][a-zA-Z_0-9]*)?\$[\s\S]*?\$\1\$/g,"''")
    .replace(/\/\*[\s\S]*?\*\//g,' ').replace(/--[^\n]*/g,' ');
}
function topLevelFields(body:string):string[]{
  const fields:string[]=[];
  let start=0,depth=0,quote='';
  for(let i=0;i<body.length;i++){
    const c=body[i],next=body[i+1];
    if(quote){
      if(c===quote&&next===quote){i++;continue;}
      if(c===quote)quote='';
      continue;
    }
    if(c==="'"||c==='"'){quote=c;continue;}
    if(c==='('){depth++;continue;}
    if(c===')'){depth--;continue;}
    if(c===','&&depth===0){fields.push(body.slice(start,i));start=i+1;}
  }
  fields.push(body.slice(start));
  return fields;
}
function tableBody(statement:string,open:number):string{
  let depth=0,quote='';
  for(let i=open;i<statement.length;i++){
    const c=statement[i],next=statement[i+1];
    if(quote){
      if(c===quote&&next===quote){i++;continue;}
      if(c===quote)quote='';
      continue;
    }
    if(c==="'"||c==='"'){quote=c;continue;}
    if(c==='(')depth++;
    if(c===')'&&--depth===0)return statement.slice(open+1,i);
    if(c!==')'&&c==='(')continue;
    if(c!==')'&&c!== '('){/* no parenthesis transition */}
  }
  throw new Error('Unclosed CREATE TABLE definition');
}
/** A DO block can execute deterministic ALTER TABLE statements over a literal
 * table-name list. They are real schema mutations despite the dollar quote.
 * Only accept a constant FOREACH list and an identifier-quoted format %I;
 * do not mistake arbitrary dynamic SQL inside stored functions for DDL. */
function collectConstantLoopAdds(source:string,schema:Map<string,Set<string>>):void{
  for(const block of source.matchAll(/\bdo\s+\$([a-z_][a-z0-9_]*)?\$([\s\S]*?)\$\1\$\s*;/gi)){
    for(const loop of block[2].matchAll(
      /\bforeach\s+([a-z_][a-z0-9_]*)\s+in\s+array\s+array\s*\[([^\]]+)\]\s+loop([\s\S]*?)\bend\s+loop\s*;/gi)){
      const variable=loop[1].toLowerCase();
      const names=[...loop[2].matchAll(/'([a-z_][a-z0-9_]*)'/gi)]
        .map(m=>m[1].toLowerCase());
      if(!names.length||loop[2].replace(/'([a-z_][a-z0-9_]*)'|[\s,]/gi,''))
        continue; // Non-constant loop targets require separate review.
      for(const executed of loop[3].matchAll(
        /\bexecute\s+(?:pg_catalog\.)?format\s*\(\s*'((?:''|[^'])*)'\s*,\s*([a-z_][a-z0-9_]*)\s*\)/gi)){
        if(executed[2].toLowerCase()!==variable)continue;
        const template=executed[1];
        if(!/^\s*alter\s+table\s+public\.%I\s+add\s+column\b/i.test(template))continue;
        const additions=[...template.matchAll(
          /\badd\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\b/gi)]
          .map(m=>m[1].toLowerCase());
        for(const table of names){
          const columns=schema.get(table);
          if(!columns)continue;
          additions.forEach(column=>columns.add(column));
        }
      }
    }
  }
}

/** Include static public DDL immediately after a guarded extension install. */
function guardedExtensionDdl(source:string):string{
  const statements:string[]=[];
  for(const block of source.matchAll(/\bdo\s+\$([a-z_][a-z0-9_]*)?\$([\s\S]*?)\$\1\$\s*;/gi)){
    const guard=/^\s*begin\s+if\s+exists\s*\(select 1 from pg_catalog\.pg_available_extensions where name = '([a-z_][a-z0-9_]*)'\)\s+then\b/i.exec(block[2]);
    if(!guard)continue;
    const install=/^\s*create extension if not exists ([a-z_][a-z0-9_]*)\b[^;]*;/i.exec(block[2].slice(guard[0].length));
    if(install?.[1].toLowerCase()!==guard[1].toLowerCase())continue;
    const directAdds=/^(?:\s*alter\s+table\s+public\.[^;]+;)*/i.exec(block[2].slice(guard[0].length+install[0].length));
    if(directAdds?.[0])statements.push(directAdds[0]);
  }
  return statements.join('\n');
}

/** Recover public table/column names from additive SQL, not an informal schema list. */
export function columnsFromMigrations(sources:readonly string[]):Map<string,Set<string>>{
  const schema=new Map<string,Set<string>>();
  for(const source of sources){
    for(const statement of (executableSql(source)+'\n'+guardedExtensionDdl(source)).split(';')){
      const create=/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z_][a-z0-9_]*)\s*\(/i.exec(statement);
      if(create){
        const table=create[1];
        const open=statement.indexOf('(',create.index);
        const body=tableBody(statement,open);
        const columns=schema.get(table)??new Set<string>();
        for(const field of topLevelFields(body)){
          const match=/^\s*("?)([a-z_][a-z0-9_]*)\1\s+/i.exec(field);
          if(!match)continue;
          const column=match[2].toLowerCase();
          if(['constraint','foreign','primary','unique','check','exclude','like'].includes(column))continue;
          columns.add(column);
        }
        schema.set(table,columns);
      }
      const alter=/\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.([a-z_][a-z0-9_]*)\s+/i.exec(statement);
      if(alter){
        const table=alter[1];
        const columns=schema.get(table);
        if(!columns)continue; // The table can predate this migration set.
        const tail=statement.slice(alter.index+alter[0].length);
        for(const add of tail.matchAll(/\badd\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\b/gi))
          columns.add(add[1].toLowerCase());
        for(const drop of tail.matchAll(/\bdrop\s+column\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)\b/gi))
          columns.delete(drop[1].toLowerCase());
      }
    }
    collectConstantLoopAdds(source,schema);
  }
  return schema;
}
function enforceCoverage(schema:Map<string,Set<string>>,inventories:Map<string,Inventory>){
  for(const [table,columns] of schema){
    const inventory=inventories.get(table);
    if(!inventory)throw Error('Missing capability registry for table '+table);
    for(const column of columns){
      const entry=inventory.columns[column];
      if(!entry)throw Error('Unclassified column '+table+'.'+column);
      if(!classifications.has(entry.classification))throw Error('Invalid classification '+table+'.'+column);
      for(const key of ['appPath','mcpPath','exportPolicy','deletionPolicy'] as const)
        if(typeof entry[key]!=='string'||!entry[key].trim())
          throw Error('Missing '+key+' for '+table+'.'+column);
    }
    for(const column of Object.keys(inventory.columns))
      if(!columns.has(column))throw Error('Stale/nonexistent column '+table+'.'+column);
  }
}
const directory='supabase/migrations';
function migrationSources():string[]{
  return readdirSync(directory).filter(file=>file.endsWith('.sql'))
    .sort().map(file=>readFileSync(directory+'/'+file,'utf8'));
}
function inventoryDocs():Map<string,Inventory>{
  const root='docs/v6/capability-registry';
  const docs=new Map<string,Inventory>();
  for(const file of readdirSync(root).filter(x=>x.endsWith('.json'))){
    const parsed=JSON.parse(readFileSync(root+'/'+file,'utf8')) as Partial<Inventory>;
    if(!parsed.table)continue; // Other registries describe command/undo metadata.
    expect(file).toBe(parsed.table+'.json');
    // D8 registry tables publish a version-2 metadata contract. All ordinary
    // owner-table inventories remain pinned to v1; do not globally accept
    // arbitrary versions or silently skip the registry columns.
    const version=parsed.table==='lemma_undo_tables'||parsed.table==='lemma_command_resources'?2:1;
    expect(parsed.version).toBe(version);
    expect(typeof parsed.columns).toBe('object');
    docs.set(parsed.table,parsed as Inventory);
  }
  for(const inventory of [...readerCapabilities,...lifeCapabilities,...goalCapabilities,...widgetCapabilities,...tutorCapabilities,...lineCapabilities]){
    expect(docs.has(inventory.table)).toBe(false);
    expect(inventory.version).toBe(1);
    docs.set(inventory.table,inventory);
  }
  for(const [table,columns] of Object.entries(lifeCapabilityExtensions)){
    const inventory=docs.get(table);
    expect(inventory).toBeDefined();
    for(const [column,entry] of Object.entries(columns)){
      expect(inventory!.columns).not.toHaveProperty(column);
      inventory!.columns[column]=entry;
    }
  }
  return docs;
}
describe('N40 complete capability registry',()=>{
  it('documents every Life action field without weakening missing-column or stale-column checks',()=>{
    const schema=columnsFromMigrations(migrationSources());
    const inventories=inventoryDocs();
    const tables=[...lifeCapabilities.map(row=>row.table),...Object.keys(lifeCapabilityExtensions)];
    const actual=new Map(tables.map(table=>[table,schema.get(table)!]));
    const classified=new Map(tables.map(table=>[table,inventories.get(table)!]));
    expect(()=>enforceCoverage(actual,classified)).not.toThrow();
    expect(inventories.get('life_collections')?.columns.version.classification).toBe('derived');
    expect(inventories.get('life_saved_change_undo')?.columns.inverse.exportPolicy).toContain('excluded');
    const withoutAction=new Map(classified);
    const row=inventories.get('life_row_actions')!;
    withoutAction.set(row.table,{...row,columns:Object.fromEntries(Object.entries(row.columns).filter(([key])=>key!=='action'))});
    expect(()=>enforceCoverage(actual,withoutAction)).toThrow('Unclassified column life_row_actions.action');
    const extraColumn=new Map(classified);
    extraColumn.set(row.table,{...row,columns:{...row.columns,nonexistent:row.columns.action}});
    expect(()=>enforceCoverage(actual,extraColumn)).toThrow('Stale/nonexistent column life_row_actions.nonexistent');
  });
  it('keeps trusted receipt provenance in the v1 owner-table inventory',()=>{
    const receipt=JSON.parse(readFileSync(
      'docs/v6/capability-registry/command_receipts.json','utf8')) as Inventory;
    expect(receipt.table).toBe('command_receipts');
    // Adding a provenance column does not change the inventory file format.
    expect(receipt.version).toBe(1);
    expect(Object.keys(receipt.columns).sort()).toEqual([
      'created_at','operation_id','resource','result','trusted_writer_version','user_id'
    ]);
    expect(receipt.columns.trusted_writer_version.classification).toBe('derived');
    const columns=columnsFromMigrations(migrationSources()).get(receipt.table)!;
    expect(columns.has('trusted_writer_version')).toBe(true);
    expect(()=>enforceCoverage(
      new Map([[receipt.table,columns]]),new Map([[receipt.table,receipt]])
    )).not.toThrow();
  });
  it('classifies every existing public column from every CREATE TABLE/ADD COLUMN migration',()=>{
    const schema=columnsFromMigrations(migrationSources());
    const docs=inventoryDocs();
    expect(schema.size).toBeGreaterThan(25);
    expect(docs.size).toBe(schema.size);
    // Both version-2 metadata tables must still be fully covered by the same
    // per-column validator as every owner table (no silent exception).
    expect([...schema.get('lemma_undo_tables')!].sort()).toEqual(['table_name']);
    expect([...schema.get('lemma_command_resources')!].sort())
      .toEqual(['command_fn','mcp_ok','resource','schema']);
    expect(docs.get('lemma_undo_tables')?.version).toBe(2);
    expect(docs.get('lemma_command_resources')?.version).toBe(2);
    enforceCoverage(schema,docs);
  });
  it('fails with a precise column name when a future migration adds an unclassified field',()=>{
    const schema=columnsFromMigrations([...migrationSources(),
      'alter table public.settings add column capability_fixture_new_minutes int;']);
    expect(()=>enforceCoverage(schema,inventoryDocs()))
      .toThrow('Unclassified column settings.capability_fixture_new_minutes');
  });
  it('classifies columns added after an extension is installed conditionally',()=>{
    const schema=columnsFromMigrations([
      'create table public.extension_fixture(id uuid);',
      `do $fixture$
       begin
        if exists (select 1 from pg_catalog.pg_available_extensions where name = 'vector') then
         create extension if not exists vector with schema extensions;
         alter table public.extension_fixture add column embedding extensions.vector(384);
        end if;
       end $fixture$;`,
    ]);
    expect([...schema.get('extension_fixture')!]).toEqual(['id','embedding']);
  });
  it('handles a table created in a future migration, multiple adds and dropped columns',()=>{
    const schema=columnsFromMigrations([
      'create table public.coverage_fixture(id uuid, old text, constraint not_null check(id is not null));',
      'alter table public.coverage_fixture add column one text, add column two jsonb;',
      'alter table public.coverage_fixture drop column old;'
    ]);
    expect([...schema.get('coverage_fixture')!].sort()).toEqual(['id','one','two']);
    expect(()=>enforceCoverage(schema,new Map())).toThrow('Missing capability registry for table coverage_fixture');
  });
  it('detects bounded DO-block schema additions and rejects an unclassified field',()=>{
    const migration=[
      'do $literal_loop$ begin',
      "foreach tbl in array array['settings'] loop",
      "execute pg_catalog.format('alter table public.%I add column undocumented_loop_minutes int',tbl);",
      'end loop; end $literal_loop$;'
    ].join('\n');
    const schema=columnsFromMigrations([...migrationSources(),migration]);
    expect(schema.get('settings')?.has('undocumented_loop_minutes')).toBe(true);
    expect(()=>enforceCoverage(schema,inventoryDocs()))
      .toThrow('Unclassified column settings.undocumented_loop_minutes');
  });
  it('recognizes the restored record-version DO-block as real schema DDL',()=>{
    const schema=columnsFromMigrations(migrationSources());
    for(const table of ['settings','subjects','cards','proposals']){
      expect(schema.get(table)?.has('version')).toBe(true);
      expect(schema.get(table)?.has('updated_source')).toBe(true);
    }
    expect(schema.get('cards')?.has('updated_at')).toBe(true);
  });
  it('ignores commented SQL and dollar-quoted function bodies',()=>{
    const schema=columnsFromMigrations([
      "-- create table public.not_a_table (field text);\n"+
      "create function public.example() returns void language plpgsql as $$"+
      "begin execute 'create table public.dynamic_table(id int)'; end; $$;"+
      "create table public.real_table (id uuid primary key, label text);"
    ]);
    expect([...schema.keys()]).toEqual(['real_table']);
    expect([...schema.get('real_table')!]).toEqual(['id','label']);
  });
});
