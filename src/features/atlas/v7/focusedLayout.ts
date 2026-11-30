import type {LayoutResult} from './layout';
import type {AtlasModel} from './model';

export interface FocusedAtlas {
 layout:LayoutResult;
 members:ReadonlySet<number>;
 supports:readonly number[];
 cluster:number;
 anchor:number;
}

/** Frame the selected concept's prerequisites above it and what it opens below.
 * The full constellation still uses the worker's positions and stored pins. */
export function focusAtlas(model:AtlasModel,layout:LayoutResult,selected:number):FocusedAtlas|null {
 const centre=model.stars[selected];
 if(!centre)return null;
 const ranks=new Map([[selected,0]]);
 for(const direction of [-1,1]){
  let row=[selected];
  for(let step=1;step<=2;step++){
   const candidates=new Set<number>();
   for(const link of model.edges){
    if(link.kind!=='prereq')continue;
    const [from,to]=direction===1?[link.from,link.to]:[link.to,link.from];
    if(row.includes(from)&&!ranks.has(to)&&model.stars[to].cluster===centre.cluster)candidates.add(to);
   }
   row=[...candidates].sort((a,b)=>model.stars[b].radius-model.stars[a].radius||a-b).slice(0,3);
   row.forEach(index=>ranks.set(index,direction*step));
  }
 }
 if(ranks.size<3)return null;
 const supports=model.stars.flatMap((star,index)=>star.parentId===centre.id&&!ranks.has(index)?[index]:[]).slice(0,2);
 supports.forEach(index=>ranks.set(index,0));
 const members=new Set(ranks.keys());
 if([...members].some(index=>model.stars[index].pin))return null;
 const x=[...layout.x],y=[...layout.y];
 const [cx,cy]=layout.centres[centre.cluster]??[x[selected],y[selected]];
 x[selected]=cx;y[selected]=cy;
 supports.forEach((index,column)=>{x[index]=cx+(column===0?118:-118);y[index]=cy-36;});
 for(const rank of [-2,-1,1,2]){
  const row=[...ranks.keys()].filter(index=>ranks.get(index)===rank).sort((a,b)=>layout.x[a]-layout.x[b]);
  row.forEach((index,column)=>{
   x[index]=cx+(column-(row.length-1)/2)*126;
   // Keep the context above the current concept compact and leave space for its next steps.
   y[index]=cy+rank*(rank<0?68:112)-(rank===-1&&column>0?16:0);
  });
 }
 const values=[...members];
 const bounds={minX:Math.min(...values.map(index=>x[index])),maxX:Math.max(...values.map(index=>x[index])),
  minY:Math.min(...values.map(index=>y[index])),maxY:Math.max(...values.map(index=>y[index]))};
 return {layout:{...layout,x,y,bounds},members,supports,cluster:centre.cluster,anchor:selected};
}
