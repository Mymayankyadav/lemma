import {vi} from 'vitest';

export type GradeRow = {
 id: number; user_id: string; rating: number; duration_ms: number; reviewed_at: string; undone_at: string | null;
};
export const ownerId='local-test-owner';
export const day=new Date().toISOString();
export const grade=(id:number,rating:number,duration_ms:number,extra:Partial<GradeRow>={}):GradeRow=>({
 id,user_id:ownerId,rating,duration_ms,reviewed_at:day,undone_at:null,...extra,
});

/** Minimal read-only PostgREST fixture. Every filter, projection, order and range is applied. */
export function gradeDatabase(rows: GradeRow[]) {
 const traces:{columns:string;head:boolean;range:number[];ids:number[];owner?:string}[]=[];
 return {traces,auth:{getUser:async()=>({data:{user:{id:ownerId}},error:null})},rpc:vi.fn(),
  from(table:string){
   if(table!=='reviews')throw Error('Unexpected table '+table);
   return {select(columns:string,options:{count?:string;head?:boolean}={}){
    const trace={columns,head:!!options.head,range:[] as number[],ids:[] as number[],owner:undefined as string|undefined};
    traces.push(trace);
    let subset=[...rows];const ordering:(keyof GradeRow)[]=[];
    const query={
     eq(key:keyof GradeRow,value:string){if(key==='user_id')trace.owner=value;subset=subset.filter(row=>row[key]===value);return query;},
     is(key:keyof GradeRow,value:null){subset=subset.filter(row=>row[key]===value);return query;},
     in(key:'id',ids:number[]){trace.ids=[...ids];subset=subset.filter(row=>ids.includes(row[key]));return query;},
     gt(key:'duration_ms',value:number){subset=subset.filter(row=>row[key]>value);return query;},
     gte(key:'reviewed_at',value:string){subset=subset.filter(row=>row[key]>=value);return query;},
     lte(key:'reviewed_at'|'duration_ms',value:string|number){subset=subset.filter(row=>row[key]<=value);return query;},
     order(key:keyof GradeRow){ordering.push(key);return query;},
     range(first:number,last:number){trace.range=[first,last];return query;},
     then(resolve:(response:object)=>void){
      const ordered=subset.sort((a,b)=>{
       for(const key of ordering){const x=a[key]!,y=b[key]!;if(x!==y)return x<y?-1:1;}return 0;
      });
      const visible=trace.range.length?ordered.slice(trace.range[0],trace.range[1]+1):ordered;
      const project=(row:GradeRow)=>Object.fromEntries(columns.split(',').map(key=>[key,row[key as keyof GradeRow]]));
      resolve({data:trace.head?null:visible.map(project),count:subset.length,error:null});
     },
    };
    return query;
   }};
  },
 };
}
