import type {LayoutResult} from './layout';
import type {FocusedAtlas} from './focusedLayout';
import {TYPED_LINK_STYLE,type TypedEdge} from './typedLinks';
import type {AtlasModel,StarState} from './model';
import {roomLabelSpot,type LabelBox} from './roomLabels';

/**
 * Canvas renderer for the v7 Atlas sky (PLAN §6.12). It draws only what is in view,
 * reuses one pre-rendered sprite per star look (glows are drawn once), and keeps all
 * colours in a palette read from the role tokens, so Day and Night differ in values only.
 */
export interface Camera{x:number; y:number; k:number}
export interface Insets{top:number; right:number; bottom:number; left:number}
export interface ScenePalette{
 night:boolean; sky:string; grid:string; dust:string; text:string; textSecondary:string; mark:string;
 texture?:boolean;
 link:string; selection:string; focus:string; warning:string; subjects:string[]; sans:string;
 /** N227: each Atlas V3 typed-link kind's colour. */
 kinds?:Partial<Record<TypedEdge['kind'],string>>;
}
export const MIN_ZOOM=.2,MAX_ZOOM=4;
/** Below this only constellation names and the largest stars are labelled. */
export const FAR_ZOOM=.7;
/** N220: at most this many names around a focused constellation take a leader line; the others wait for the zoom. */
export const MAX_PACKED_LABELS=6;
/** At and above this the selected star shows its checkpoints and cards as satellites. */
export const NEAR_ZOOM=1.6;
const GRID=24,DUST=120,HIT_SLOP=22;

type Ctx=CanvasRenderingContext2D&{letterSpacing?:string};
interface Sprite{canvas:HTMLCanvasElement; half:number}
interface ScreenLabel {text:string;box:LabelBox;size:number;weight:number;opacity:number;kind:'concept'|'subject'|'checkpoint'|'selected'|'support'}

function seeded(seed:number):()=>number{let a=seed|0;return ()=>{a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}
function starPath(ctx:CanvasRenderingContext2D,cx:number,cy:number,outer:number,inner:number){
 ctx.beginPath();
 for(let i=0;i<10;i++){const r=i%2?inner:outer,a=-Math.PI/2+i*Math.PI/5;const x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}
 ctx.closePath();
}
/** One drawn mark per state, so state is readable without colour (shape before hue). */
export function drawStarMark(ctx:CanvasRenderingContext2D,state:StarState,cx:number,cy:number,r:number,colour:string,palette:ScenePalette){
 ctx.lineWidth=1.5;
 switch(state){
 case 'demonstrated':
  starPath(ctx,cx,cy,r*1.45,r*.62);ctx.fillStyle=colour;ctx.fill();break;
 case 'in_progress':
  ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.strokeStyle=colour;ctx.stroke();
  ctx.beginPath();ctx.arc(cx,cy,r-1.5,Math.PI/2,Math.PI*1.5);ctx.closePath();ctx.fillStyle=colour;ctx.fill();break;
 case 'up_next':
  starPath(ctx,cx,cy,r*1.35,r*.6);ctx.strokeStyle=palette.text;ctx.lineWidth=1.25;ctx.stroke();break;
 case 'revisit':
  {const radius=Math.max(3.5,r),start=-Math.PI*.35,end=start+Math.PI*1.65;
   ctx.beginPath();ctx.arc(cx,cy,radius,start,end);ctx.strokeStyle=palette.warning;ctx.lineWidth=1.75;ctx.lineCap='round';ctx.stroke();
   const hx=cx+Math.cos(end)*radius,hy=cy+Math.sin(end)*radius,tx=-Math.sin(end),ty=Math.cos(end),head=Math.max(2.5,radius*.55);
   ctx.beginPath();ctx.moveTo(hx+tx*head,hy+ty*head);ctx.lineTo(hx,hy);ctx.lineTo(hx+(Math.cos(end)*head),hy+(Math.sin(end)*head));ctx.stroke();ctx.lineCap='butt';}
  break;
 default:
  ctx.beginPath();ctx.arc(cx,cy,Math.max(3,r*.7),0,Math.PI*2);ctx.strokeStyle=palette.mark;ctx.lineWidth=1;ctx.stroke();
 }
}

export class AtlasScene{
 strongEdges=false;
 labelCluster:number|null=null;
 labelOpacity=1;
 highlighted:ReadonlySet<number>|null=null;
 camera:Camera={x:0,y:0,k:1};
 selected:number|null=null;
 /** N227: Atlas V3 typed links, drawn when the Layers sheet's Typed links is on. */
 typedLinks:readonly TypedEdge[]=[];
 private ctx:Ctx;
 private width=1; private height=1; private dpr=1;
 private insets:Insets={top:0,right:0,bottom:0,left:0};
 private sprites=new Map<string,Sprite>();
 private dust:[number,number,number,number][];
 private visible:number[]=[];
 private extent:number[];
 private topLabels:Set<number>;
 private neighbourSet=new Set<number>();
 private satellites:{text:string;x:number;y:number}[]=[];
 constructor(private canvas:HTMLCanvasElement,private model:AtlasModel,private layout:LayoutResult,private palette:ScenePalette,private labelLayer:SVGSVGElement|null=null,
  private focus:FocusedAtlas|null=null){
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Canvas 2D is unavailable');
  this.ctx=ctx as Ctx;
  const random=seeded(7);
  this.dust=Array.from({length:DUST},()=>[random(),random(),.4+random()*.35,.1+random()*.2]);
  // Each constellation's reach (for its tint) and its two or three largest stars (labelled when far).
  this.extent=layout.centres.map(()=>0);
  const byCluster=new Map<number,number[]>();
  model.stars.forEach((star,i)=>{
   if(focus&&!focus.members.has(i))return;
   const [cx,cy]=layout.centres[star.cluster]??[0,0];
   this.extent[star.cluster]=Math.max(this.extent[star.cluster]??0,Math.hypot(layout.x[i]-cx,layout.y[i]-cy));
   byCluster.set(star.cluster,[...(byCluster.get(star.cluster)??[]),i]);
  });
  this.topLabels=new Set([...byCluster.values()].flatMap(members=>members.sort((a,b)=>model.stars[b].radius-model.stars[a].radius||a-b).slice(0,members.length>12?3:2)));
 }
 setPalette(palette:ScenePalette){this.palette=palette;this.sprites.clear();}
 setInsets(insets:Insets){this.insets=insets;}
 /** N220: screen areas covered by floating controls (the option rail, Back, the concept peek). Labels stay out of them;
  *  unlike the insets, they never change the camera's framing. */
 labelMargin:Insets={top:0,right:0,bottom:0,left:0};
 labelObstacles:LabelBox[]=[];
 setSize(width:number,height:number,dpr:number){
  this.width=Math.max(1,width);this.height=Math.max(1,height);
  if(dpr!==this.dpr)this.sprites.clear();
  this.dpr=dpr;
  const pixelsWide=Math.round(this.width*dpr),pixelsHigh=Math.round(this.height*dpr);
  if(this.canvas.width!==pixelsWide)this.canvas.width=pixelsWide;
  if(this.canvas.height!==pixelsHigh)this.canvas.height=pixelsHigh;
 }
 select(index:number|null){this.selected=index;this.neighbourSet=new Set(index===null?[]:this.model.neighbours[index]);}
 /** The view centre, offset for the glass header and the sheet. */
 private centre():[number,number]{return [this.insets.left+(this.width-this.insets.left-this.insets.right)/2,this.insets.top+(this.height-this.insets.top-this.insets.bottom)/2];}
 toScreen(x:number,y:number):[number,number]{const [cx,cy]=this.centre();return [(x-this.camera.x)*this.camera.k+cx,(y-this.camera.y)*this.camera.k+cy];}
 toWorld(sx:number,sy:number):[number,number]{const [cx,cy]=this.centre();return [(sx-cx)/this.camera.k+this.camera.x,(sy-cy)/this.camera.k+this.camera.y];}
 /** Camera that frames every star. */
 fitCamera():Camera{
  // AT2: fit every star, its first-view label and every constellation name inside the viewport with 24 px of padding.
  // Labels are drawn in screen pixels, so the fit searches for the largest zoom whose screen extent fits.
  const pad=24,availW=Math.max(1,this.width-this.insets.left-this.insets.right-pad*2),availH=Math.max(1,this.height-this.insets.top-this.insets.bottom-pad*2);
  const {model,layout}=this;
  const extent=(k:number)=>{
   let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
   model.stars.forEach((star,i)=>{
    const x=layout.x[i]*k,y=layout.y[i]*k,r=star.radius*1.6+2,label=this.topLabels.has(i)?Math.min(32,star.label.length)*6.6+8:0;
    left=Math.min(left,x-r);right=Math.max(right,x+r+label);top=Math.min(top,y-r);bottom=Math.max(bottom,y+r);
   });
   layout.centres.forEach(([cx,cy],cluster)=>{
    const info=model.clusters.find(entry=>entry.index===cluster);if(!info)return;
    const w=info.name.length*9.6/2,x=cx*k,y=(cy-(this.extent[cluster]??0)-18)*k;
    left=Math.min(left,x-w);right=Math.max(right,x+w);top=Math.min(top,y-10);
   });
   if(!Number.isFinite(left)){left=right=top=bottom=0;}
   return {left,right,top,bottom};
  };
  let lo=MIN_ZOOM,hi=MAX_ZOOM;
  for(let n=0;n<24;n++){const k=(lo+hi)/2,e=extent(k);if(e.right-e.left<=availW&&e.bottom-e.top<=availH)lo=k;else hi=k;}
  const k=lo,e=extent(k);
  return {x:(e.left+e.right)/2/k,y:(e.top+e.bottom)/2/k,k};
 }
 /** Camera centred on one star, close enough to read its neighbourhood. */
 focusCamera(index:number,k=Math.max(this.camera.k,1.4)):Camera{return {x:this.layout.x[index],y:this.layout.y[index],k:Math.min(MAX_ZOOM,k)};}
 focusedCamera():Camera{
  const {minX,minY,maxX,maxY}=this.layout.bounds,margin=this.insets;
  const w=Math.max(1,this.width-margin.left-margin.right-100);
  const available=Math.max(1,this.height-margin.top-margin.bottom);
  const h=available-Math.min(136,available*.26);
  const k=Math.max(MIN_ZOOM,Math.min(1.65,w/Math.max(1,maxX-minX),h/Math.max(1,maxY-minY)));
  return {x:(minX+maxX)/2,y:(minY+maxY)/2,k};
 }
 /** Pan only far enough to keep the selected point clear of the inspector and controls. */
 revealCamera(index:number,sheet:Insets):Camera{
  const [x,y]=this.toScreen(this.layout.x[index],this.layout.y[index]);
  const margin=this.labelMargin,padding=32;
  const left=Math.min(this.width/2,margin.left+padding),right=Math.max(left,this.width-margin.right-padding);
  const top=Math.min(this.height/2,margin.top+padding),bottom=Math.max(top,this.height-padding);
  let keepX=Math.max(left,Math.min(right,x)),keepY=Math.max(top,Math.min(bottom,y));
  const edges={left:sheet.left-padding,right:sheet.right+padding,top:sheet.top-padding,bottom:sheet.bottom+padding};
  if(keepX>edges.left&&keepX<edges.right&&keepY>edges.top&&keepY<edges.bottom){
   const options=[
    {x:edges.left,y:keepY},{x:edges.right,y:keepY},{x:keepX,y:edges.top},{x:keepX,y:edges.bottom},
   ].filter(point=>point.x>=left&&point.x<=right&&point.y>=top&&point.y<=bottom)
    .sort((a,b)=>Math.hypot(x-a.x,y-a.y)-Math.hypot(x-b.x,y-b.y));
   if(options[0]){keepX=options[0].x;keepY=options[0].y;}
  }
  return {x:this.camera.x+(x-keepX)/this.camera.k,y:this.camera.y+(y-keepY)/this.camera.k,k:this.camera.k};
 }
 /** U3: frame one subject with room for every concept label, instead of fitting the whole sky on a phone. */
 clusterCamera(cluster:number):Camera{
  const members=this.model.stars.map((star,i)=>star.cluster===cluster?i:-1).filter(i=>i>=0);
  if(!members.length)return this.fitCamera();
  const left=Math.min(...members.map(i=>this.layout.x[i])),right=Math.max(...members.map(i=>this.layout.x[i]));
  const top=Math.min(...members.map(i=>this.layout.y[i])),bottom=Math.max(...members.map(i=>this.layout.y[i]));
  const label=Math.min(210,Math.max(...members.map(i=>this.model.stars[i].label.length))*7);
  const width=Math.max(40,this.width-this.insets.left-this.insets.right-label-48),height=Math.max(40,this.height-this.insets.top-this.insets.bottom-80);
  const k=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,width/Math.max(1,right-left+24),height/Math.max(1,bottom-top+24)));
  return {x:(left+right)/2+label/2/k,y:(top+bottom)/2,k};
 }
 drawnExtent() {
  const top=this.insets.top,bottom=this.height-this.insets.bottom;
  const ys=this.visible.map(index=>this.toScreen(this.layout.x[index],this.layout.y[index])[1]).filter(y=>y>=top&&y<=bottom);
  return ys.length>1?(Math.max(...ys)-Math.min(...ys))/Math.max(1,bottom-top):0;
 }
 /** Zoom around a screen point, keeping that point still. */
 zoomCamera(sx:number,sy:number,factor:number,from:Camera=this.camera):Camera{
  const k=Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,from.k*factor));
  const [cx,cy]=this.centre(),wx=(sx-cx)/from.k+from.x,wy=(sy-cy)/from.k+from.y;
  return {x:wx-(sx-cx)/k,y:wy-(sy-cy)/k,k};
 }
 hitTest(sx:number,sy:number):number|null{
  let best:number|null=null,bestDistance=Infinity;
  for(const i of this.visible){
   const [x,y]=this.toScreen(this.layout.x[i],this.layout.y[i]),d=Math.hypot(x-sx,y-sy);
   if(d<=Math.max(11,HIT_SLOP,this.model.stars[i].radius*this.camera.k+8)&&d<bestDistance){best=i;bestDistance=d;}
  }
  return best;
 }
 private colour(cluster:number){return this.palette.subjects[cluster]??this.palette.textSecondary;}
 private sprite(i:number):Sprite{
  const star=this.model.stars[i],colour=this.colour(star.cluster),r=Math.max(star.state==='not_started'?2:3.5,star.radius);
  const key=star.state+'|'+colour+'|'+r.toFixed(2)+'|'+(this.palette.night?1:0);
  let sprite=this.sprites.get(key);
  if(sprite)return sprite;
  const glow=this.palette.night&&star.state==='demonstrated'?6:0,half=Math.ceil(r*1.6+glow+3);
  const canvas=document.createElement('canvas');canvas.width=canvas.height=Math.ceil(half*2*this.dpr);
  const ctx=canvas.getContext('2d');
  if(ctx){
   ctx.scale(this.dpr,this.dpr);
   if(glow){ctx.save();ctx.shadowColor=colour;ctx.shadowBlur=glow;ctx.globalAlpha=.3;drawStarMark(ctx,star.state,half,half,r,colour,this.palette);ctx.restore();}
   drawStarMark(ctx,star.state,half,half,r,colour,this.palette);
  }
  sprite={canvas,half};this.sprites.set(key,sprite);
  return sprite;
 }
 draw(){
  const {ctx,model,layout,palette,camera}=this;
  const selected=this.selected,dimmed=selected!==null;
  ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
  ctx.globalAlpha=1;ctx.fillStyle=palette.sky;ctx.fillRect(0,0,this.width,this.height);
  this.drawSky();
  const [x0,y0]=this.toWorld(-40,-40),[x1,y1]=this.toWorld(this.width+40,this.height+40);
  // Constellation tints and names.
  layout.centres.forEach(([cx,cy],cluster)=>{
   if(this.focus&&cluster!==this.focus.cluster)return;
   const reach=(this.extent[cluster]??0)+48,[sx,sy]=this.toScreen(cx,cy),radius=reach*camera.k;
   if(sx+radius<0||sy+radius<0||sx-radius>this.width||sy-radius>this.height)return;
   const gradient=ctx.createRadialGradient(sx,sy,0,sx,sy,radius);
   gradient.addColorStop(0,this.colour(cluster));gradient.addColorStop(1,'transparent');
   ctx.globalAlpha=this.focus?(palette.night?.17:.1):palette.night?.1:.06;
   ctx.fillStyle=gradient;ctx.beginPath();ctx.arc(sx,sy,radius,0,Math.PI*2);ctx.fill();
  });
  ctx.globalAlpha=1;
  // Links: prerequisite = solid with an arrowhead at the dependent concept; related = dotted.
  for(const edge of model.edges){
   if(this.focus&&(!this.focus.members.has(edge.from)||!this.focus.members.has(edge.to)))continue;
   const ax=layout.x[edge.from],ay=layout.y[edge.from],bx=layout.x[edge.to],by=layout.y[edge.to];
   if(Math.max(ax,bx)<x0||Math.min(ax,bx)>x1||Math.max(ay,by)<y0||Math.min(ay,by)>y1)continue;
   const active=selected!==null&&(edge.from===selected||edge.to===selected);
   const [sx,sy]=this.toScreen(ax,ay),[ex,ey]=this.toScreen(bx,by),length=Math.hypot(ex-sx,ey-sy);
   if(length<1)continue;
   const ux=(ex-sx)/length,uy=(ey-sy)/length,startGap=model.stars[edge.from].radius*camera.k+3,endGap=model.stars[edge.to].radius*camera.k+4;
   if(length<=startGap+endGap)continue;
   ctx.globalAlpha=this.focus?(edge.kind==='related'?.35:.85):this.strongEdges?1:active?1:dimmed?.4*.6:.6;
   ctx.strokeStyle=this.focus?palette.link:active?palette.selection:this.strongEdges?palette.textSecondary:palette.link;
   ctx.lineWidth=this.focus?1.25:this.strongEdges?(active?2:1.5):(active?1.5:1);
   ctx.setLineDash(edge.kind==='related'?[2,3]:[]);
   const tx=ex-ux*endGap,ty=ey-uy*endGap;
   ctx.beginPath();ctx.moveTo(sx+ux*startGap,sy+uy*startGap);ctx.lineTo(tx,ty);ctx.stroke();
   if(edge.kind==='prereq'&&(this.focus||this.strongEdges||active||camera.k>=NEAR_ZOOM)){
    ctx.setLineDash([]);const head=active?6:5;
    ctx.beginPath();ctx.moveTo(tx,ty);ctx.lineTo(tx-ux*head-uy*head*.55,ty-uy*head+ux*head*.55);ctx.lineTo(tx-ux*head+uy*head*.55,ty-uy*head-ux*head*.55);ctx.closePath();
    ctx.fillStyle=ctx.strokeStyle;ctx.fill();
   }
  }
  // N227: typed links as gentle arcs in their kind's colour and dash, so they never sit on a prerequisite line; proposed
  // links are fainter than approved ones.
  for(const link of this.typedLinks){
   if(this.focus&&(!this.focus.members.has(link.from)||!this.focus.members.has(link.to)))continue;
   const ax=layout.x[link.from],ay=layout.y[link.from],bx=layout.x[link.to],by=layout.y[link.to];
   if(Math.max(ax,bx)<x0||Math.min(ax,bx)>x1||Math.max(ay,by)<y0||Math.min(ay,by)>y1)continue;
   const [sx,sy]=this.toScreen(ax,ay),[ex,ey]=this.toScreen(bx,by),length=Math.hypot(ex-sx,ey-sy);
   if(length<4)continue;
   const style=TYPED_LINK_STYLE[link.kind],active=selected!==null&&(link.from===selected||link.to===selected);
   const ux=(ex-sx)/length,uy=(ey-sy)/length,bend=Math.min(40,length*.18);
   ctx.globalAlpha=(link.proposed?.55:.95)*(dimmed&&!active?.5:1);
   ctx.strokeStyle=palette.kinds?.[link.kind]||palette.selection;
   ctx.lineWidth=(link.kind==='equivalent'?2.75:2.25)*(active?1.3:1);
   ctx.setLineDash(style.dash as number[]);
   ctx.beginPath();ctx.moveTo(sx,sy);ctx.quadraticCurveTo((sx+ex)/2-uy*bend,(sy+ey)/2+ux*bend,ex,ey);ctx.stroke();
  }
  ctx.globalAlpha=1;
  ctx.setLineDash([]);
  // Stars in view.
  const visible:number[]=[];
  for(let i=0;i<model.stars.length;i++){
   if(this.focus&&!this.focus.members.has(i))continue;
   const x=layout.x[i],y=layout.y[i];
   if(x<x0||x>x1||y<y0||y>y1)continue;
   visible.push(i);
  }
  this.visible=visible;
  const scale=Math.min(1.6,Math.max(.75,Math.sqrt(camera.k)));
  for(const i of visible){
   const node=this.model.stars[i];
   const [sx,sy]=this.toScreen(layout.x[i],layout.y[i]);
   ctx.globalAlpha=this.highlighted&&!this.highlighted.has(i)?.15:!this.focus&&dimmed&&i!==selected&&!this.neighbourSet.has(i)?.4:1;
   if(this.focus){
    if(this.focus.supports.includes(i)){
     const anchor=this.focus.anchor;
     if(visible.includes(anchor)){
      const [ax,ay]=this.toScreen(layout.x[anchor],layout.y[anchor]),angle=Math.atan2(ay-sy,ax-sx);
      ctx.strokeStyle=palette.selection;ctx.lineWidth=1.25;ctx.setLineDash([4,3]);
      ctx.beginPath();ctx.moveTo(ax+Math.cos(angle+Math.PI)*15,ay+Math.sin(angle+Math.PI)*15);
      ctx.lineTo(sx+Math.cos(angle)*10,sy+Math.sin(angle)*10);ctx.stroke();
     }
     ctx.strokeStyle=palette.selection;ctx.lineWidth=1.5;ctx.setLineDash([3,2]);
     ctx.beginPath();ctx.arc(sx,sy,7,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
    }else drawStarMark(ctx,node.state,sx,sy,i===selected?12:node.state==='not_started'?8:7,this.colour(node.cluster),palette);
    continue;
   }
   const sprite=this.sprite(i),half=sprite.half*scale;
   if(node.uncertainty!=null){ctx.save();ctx.globalAlpha*=Math.min(.22,node.uncertainty*.12);ctx.fillStyle=palette.mark;ctx.beginPath();ctx.arc(sx,sy,half*.65,0,Math.PI*2);ctx.fill();ctx.restore();}
   if((node.gap??0)>.2){ctx.save();ctx.setLineDash([3,3]);ctx.strokeStyle=palette.mark;ctx.lineWidth=1;ctx.beginPath();ctx.arc(sx,sy,8*scale,0,Math.PI*2);ctx.stroke();ctx.restore();}
   if(node.certified?.some(Boolean)){ctx.save();ctx.strokeStyle=palette.mark;ctx.lineWidth=1.75;node.certified.forEach((yes,j)=>{if(yes){ctx.beginPath();const n=node.certified!.length;ctx.arc(sx,sy,9*scale,j*2*Math.PI/n+.06,(j+1)*2*Math.PI/n-.06);ctx.stroke();}});ctx.restore();}
   ctx.drawImage(sprite.canvas,sx-half,sy-half,half*2,half*2);
  }
  ctx.globalAlpha=1;
  if(this.labelLayer)this.satellites.length=0;
  if(selected!==null&&visible.includes(selected))this.drawSelection(selected,scale);
  if(this.labelLayer)this.drawReadableLabels(this.labelLayer,visible,scale);
  else if(this.labelOpacity>0)this.drawLabels(visible,scale);
 }
 private drawSky(){
  const {ctx,palette,camera}=this;
  if(palette.texture===false)return;
  if(palette.night){
   ctx.fillStyle=palette.dust;
   for(const [u,v,r,a] of this.dust){ctx.globalAlpha=a;ctx.beginPath();ctx.arc(u*this.width,v*this.height,r,0,Math.PI*2);ctx.fill();}
   ctx.globalAlpha=1;return;
  }
  const step=GRID*camera.k;
  if(step<10)return;
  const [ox,oy]=this.toScreen(0,0);
  ctx.globalAlpha=.35;ctx.strokeStyle=palette.grid;ctx.lineWidth=1;ctx.beginPath();
  for(let x=((ox%step)+step)%step;x<this.width;x+=step){ctx.moveTo(Math.round(x)+.5,0);ctx.lineTo(Math.round(x)+.5,this.height);}
  for(let y=((oy%step)+step)%step;y<this.height;y+=step){ctx.moveTo(0,Math.round(y)+.5);ctx.lineTo(this.width,Math.round(y)+.5);}
  ctx.stroke();ctx.globalAlpha=1;
 }
 private drawSelection(i:number,scale:number){
  const {ctx,model,layout,palette,camera}=this,star=model.stars[i],[sx,sy]=this.toScreen(layout.x[i],layout.y[i]);
  ctx.strokeStyle=this.focus?palette.selection:palette.focus;ctx.lineWidth=2;ctx.beginPath();
  ctx.arc(sx,sy,this.focus?25:star.radius*1.6*scale+5,0,Math.PI*2);ctx.stroke();
  if(this.focus||camera.k<NEAR_ZOOM)return;
  // Closest zoom: checkpoints (squares) and due cards (dots) orbit the selected concept.
  const items=[...star.checkpoints.map(cp=>({kind:'checkpoint' as const,label:cp.code})),...Array.from({length:Math.min(star.due,12)},()=>({kind:'card' as const,label:''}))];
  const orbit=star.radius*1.6*scale+22,colour=this.colour(star.cluster);
  ctx.font='600 11px '+palette.sans;ctx.textAlign='center';ctx.textBaseline='middle';
  items.forEach((item,n)=>{
   const a=-Math.PI/2+n*2*Math.PI/Math.max(items.length,1),x=sx+Math.cos(a)*orbit,y=sy+Math.sin(a)*orbit;
   if(item.kind==='checkpoint'){
    ctx.fillStyle=colour;ctx.fillRect(x-4,y-4,8,8);
    const yLabel=y+(Math.sin(a)>=0?14:-14);
    if(this.labelLayer)this.satellites.push({text:item.label,x,y:yLabel});
    else{ctx.fillStyle=palette.textSecondary;ctx.fillText(item.label,x,yLabel);}
   }else{ctx.fillStyle=colour;ctx.beginPath();ctx.arc(x,y,2.5,0,Math.PI*2);ctx.fill();}
  });
 }
 private drawReadableLabels(layer:SVGSVGElement,visible:number[],scale:number){
  const {ctx,model,layout,palette,camera,labelMargin:margin}=this;
  const labels:ScreenLabel[]=[];
  const occupied=visible.map(i=>{
   const [x,y]=this.toScreen(layout.x[i],layout.y[i]),r=this.focus?(i===this.selected?27:12):model.stars[i].radius*1.6*scale+3;
   return {x:x-r,y:y-r,width:r*2,height:r*2};
  });
  occupied.push(...this.labelObstacles);
  const bounds={x:margin.left+6,y:margin.top+6,width:this.width-margin.right-margin.left-12,height:this.height-margin.bottom-margin.top-12};
  const right=bounds.x+bounds.width,bottom=bounds.y+bounds.height;
  const fits=(x:number,y:number,w:number,h:number)=>x>=bounds.x&&y>=bounds.y&&x+w<=right&&y+h<=bottom
   &&!occupied.some(box=>x<box.x+box.width&&x+w>box.x&&y<box.y+box.height&&y+h>box.y);
  const measure=(text:string,size:number,weight:number)=>{
   ctx.font=weight+' '+size+'px '+palette.sans;
   return Math.ceil(ctx.measureText(text).width)+6;
  };
  const place=(text:string,size:number,weight:number,width:number,kind:ScreenLabel['kind'],opacity:number,preferred:[number,number][],pack=false,anchor?:[number,number])=>{
   const height=size+8;
   const natural=preferred.find(([x,y])=>fits(x,y,width,height));
   const point=natural??(pack?roomLabelSpot(preferred,width,height,bounds,occupied):null);
   if(!point)return false;
   const [x,y]=point,box={x,y,width,height};
   occupied.push(box);
   labels.push({text,box,size,weight,opacity,kind});
   if(!natural&&anchor){
    ctx.globalAlpha=opacity*.35;ctx.strokeStyle=palette.textSecondary;ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(...anchor);ctx.lineTo(Math.max(x,Math.min(x+width,anchor[0])),y+height/2);ctx.stroke();ctx.globalAlpha=1;
   }
   return !natural;
  };
  const concept=(i:number,selected:boolean,pack:boolean)=>{
   const star=model.stars[i],[x,y]=this.toScreen(layout.x[i],layout.y[i]);
   if(x<0||x>this.width||y<0||y>this.height)return false;
   const text=star.label,size=selected?16:13,weight=selected?600:500,w=measure(text,size,weight),h=size+8;
   const gap=this.focus?(selected?30:15):star.radius*1.6*scale+7;
   const muted=!selected&&(this.highlighted&&!this.highlighted.has(i)||!this.focus&&this.selected!==null&&!this.neighbourSet.has(i));
   const kind=selected?'selected':this.focus?.supports.includes(i)?'support':'concept';
   return place(text,size,weight,w,kind,this.labelOpacity*(muted?.45:1),
    [[x+gap,y-h/2],[x-gap-w,y-h/2],[x-w/2,y-gap-h],[x-w/2,y+gap]],pack,[x,y]);
  };
  if(this.labelOpacity>0){
   if(this.selected!==null&&visible.includes(this.selected))concept(this.selected,true,true);
   for(const info of model.clusters){
    if(this.focus&&info.index!==this.focus.cluster)continue;
    const [cx,cy]=layout.centres[info.index]??[0,0],size=12,weight=650,w=measure(info.name.toUpperCase(),size,weight)+info.name.length*2;
    const [x,y]=this.focus?[this.width/2,Math.max(bounds.y+10,this.toScreen(cx,layout.bounds.minY)[1]-32)]:this.toScreen(cx,cy-(this.extent[info.index]??0)-18);
    const focused=info.index===this.labelCluster&&visible.some(i=>model.stars[i].cluster===info.index);
    if(!focused&&(x+w/2<0||x-w/2>this.width||y<0||y>this.height))continue;
    const left=Math.max(bounds.x,Math.min(right-w,x-w/2));
    const top=Math.max(bounds.y,Math.min(bottom-size-8,y-(size+8)/2));
    place(info.name,size,weight,w,'subject',this.labelOpacity,[[left,top]],true);
   }
   for(const {text,x,y} of this.satellites){
    const w=measure(text,12,600);
    place(text,12,600,w,'checkpoint',this.labelOpacity,[[x-w/2,y-10]]);
   }
   let packedLeft=camera.k>=FAR_ZOOM?MAX_PACKED_LABELS:0;
   const candidates=visible.filter(i=>i!==this.selected&&(this.focus|| (this.labelCluster!==null?model.stars[i].cluster===this.labelCluster:camera.k>=FAR_ZOOM||this.topLabels.has(i))))
    .sort((a,b)=>model.stars[b].radius-model.stars[a].radius||a-b).slice(0,220);
   for(const i of candidates)if(concept(i,false,this.labelCluster!==null&&packedLeft>0))packedLeft--;
  }
  while(layer.children.length>labels.length)layer.lastElementChild?.remove();
  labels.forEach(({text,box,size,weight,opacity,kind},i)=>{
   let node=layer.children[i];
   if(!node){node=document.createElementNS('http://www.w3.org/2000/svg','text');layer.append(node);}
   if(node.textContent!==text)node.textContent=text;
   node.setAttribute('x',String(box.x+3));node.setAttribute('y',String(box.y+box.height/2));
   node.setAttribute('font-size',String(size));node.setAttribute('font-weight',String(weight));
   node.setAttribute('data-kind',kind);node.setAttribute('opacity',String(opacity));
  });
 }
 private drawLabels(visible:number[],scale:number){
  const {ctx,model,layout,palette,camera}=this,placed:[number,number,number,number][]=[];
  const stars=visible.map(i=>{const [x,y]=this.toScreen(layout.x[i],layout.y[i]),r=model.stars[i].radius*1.6*scale+2;return [x-r,y-r,r*2,r*2] as [number,number,number,number];});
  const margin=this.labelMargin;
  const fits=(x:number,y:number,w:number,h:number)=>x>=margin.left+4&&x+w<=this.width-margin.right-4&&y>=margin.top&&y+h<=this.height-margin.bottom
   &&!placed.some(([px,py,pw,ph])=>x<px+pw&&x+w>px&&y<py+ph&&y+h>py)
   &&!stars.some(([px,py,pw,ph])=>x<px+pw&&x+w>px&&y<py+ph&&y+h>py);
  // N220 (Owner report): a far-out constellation no longer packs every concept name around itself with leader lines. A
  // few of the largest concepts may take a leader line once the map is close enough to read; the rest appear on zoom.
  let packedLeft=camera.k>=FAR_ZOOM?MAX_PACKED_LABELS:0;
  ctx.textBaseline='middle';ctx.textAlign='left';
  const label=(i:number,size:number,weight:number,colour:string,force=false)=>{
   const star=model.stars[i],[sx,sy]=this.toScreen(layout.x[i],layout.y[i]),text=star.label.length>32?star.label.slice(0,31)+'…':star.label;
   ctx.font=weight+' '+size+'px '+palette.sans;
   const w=ctx.measureText(text).width,gap=star.radius*1.6*scale+6;
   // Try right, left, above and below the star before giving up on a label.
   const spots:[number,number,CanvasTextAlign][]=[[sx+gap,sy,'left'],[sx-gap-w,sy,'left'],[sx-w/2,sy-gap-size/2,'left'],[sx-w/2,sy+gap+size/2,'left']];
   const room=force&&this.labelCluster!==null,left=Math.max(this.insets.left,margin.left)+8,top=Math.max(this.insets.top,margin.top)+12;
   const bounds={x:left,y:top,width:this.width-left-Math.max(this.insets.right,margin.right)-8,height:this.height-top-Math.max(this.insets.bottom,margin.bottom)-12};
   const natural=spots.find(([x,y])=>fits(x,y-size/2-1,w,size+2)&&(!room||(y-size/2>=bounds.y&&y+size/2<=bounds.y+bounds.height)));
   const selectedLabel=i===this.selected;
   const packed=!natural&&room&&(selectedLabel||packedLeft>0)?roomLabelSpot(spots.map(([x,y])=>[x,y-size/2-1]),w,size+2,bounds,[...placed,...stars].map(([x,y,width,height])=>({x,y,width,height}))):null;
   const spot=natural??(packed?[packed[0],packed[1]+size/2+1] as const:force&&!room?spots[0]:null);
   if(!spot)return;
   if(packed&&!selectedLabel)packedLeft--;
   const [x,y]=spot;
   if(packed){const alpha=ctx.globalAlpha;ctx.globalAlpha=alpha*.25;ctx.strokeStyle=colour;ctx.lineWidth=.6;ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(Math.max(x,Math.min(x+w,sx)),y);ctx.stroke();ctx.globalAlpha=alpha;}
   placed.push([x-2,y-size/2-2,w+4,size+4]);ctx.strokeStyle=palette.sky;ctx.lineWidth=4;ctx.lineJoin='round';ctx.strokeText(text,x,y);ctx.fillStyle=colour;ctx.fillText(text,x,y);
  };
  ctx.globalAlpha=this.labelOpacity;
  if(this.selected!==null&&visible.includes(this.selected))label(this.selected,16,600,palette.text,true);
  // Constellation names in wide capitals, above each cluster.
  ctx.font='600 12px '+palette.sans;
  if('letterSpacing' in ctx)ctx.letterSpacing='0.24em';
  layout.centres.forEach(([cx,cy],cluster)=>{
   const info=model.clusters.find(entry=>entry.index===cluster);if(!info)return;
   const [sx,sy]=this.toScreen(cx,cy-(this.extent[cluster]??0)-18),text=info.name.toUpperCase();
   ctx.font='600 12px '+palette.sans;const w=ctx.measureText(text).width;
   if(sx+w/2<0||sx-w/2>this.width||sy<0||sy>this.height)return;
   ctx.globalAlpha=this.labelOpacity;ctx.fillStyle=palette.textSecondary;ctx.textAlign='center';ctx.fillText(text,sx,sy);placed.push([sx-w/2,sy-8,w,16]);
  });
  if('letterSpacing' in ctx)ctx.letterSpacing='0px';
  ctx.textAlign='left';
  const dim=this.selected!==null;
  const candidates=(this.labelCluster!==null?visible.filter(i=>model.stars[i].cluster===this.labelCluster):camera.k<FAR_ZOOM?visible.filter(i=>this.topLabels.has(i)):visible)
   .filter(i=>i!==this.selected).sort((a,b)=>model.stars[b].radius-model.stars[a].radius||a-b).slice(0,220);
  for(const i of candidates){ctx.globalAlpha=this.labelOpacity*(this.highlighted&&!this.highlighted.has(i)?.2:dim&&!this.neighbourSet.has(i)?.4:1);label(i,13,500,palette.textSecondary,this.labelCluster!==null);}
  ctx.globalAlpha=1;
 }
}
