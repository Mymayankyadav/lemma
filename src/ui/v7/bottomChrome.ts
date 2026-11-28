const bars=new Set<HTMLElement>();
let frame=0;
let resize:ResizeObserver|undefined;

function bottomBarBox(bar:HTMLElement){
 const style=getComputedStyle(bar);
 if(style.position!=='fixed'||style.visibility==='hidden')return;
 if(bar.hasAttribute('data-v7-navigation')&&matchMedia('(min-width: 700px)').matches)return;
 const box=bar.getBoundingClientRect();
 if(box.width&&box.height&&box.top<window.innerHeight&&box.bottom>0)return box;
}

function measure(){
 let clearance=0;
 for(const bar of bars){
  const box=bottomBarBox(bar);
  if(box)clearance=Math.max(clearance,window.innerHeight-box.top);
 }
 const root=document.documentElement;
 const value=Math.ceil(clearance)+'px';
 if(root.style.getPropertyValue('--v7-bottom-chrome')!==value)root.style.setProperty('--v7-bottom-chrome',value);
}

function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;measure();});}

function clearFocusedControl(event:FocusEvent){
 const control=event.target;
 if(!(control instanceof HTMLElement)||!control.matches(':focus-visible')||!control.closest('main')||control.closest('dialog,.v7-pinned-dock'))return;
 requestAnimationFrame(()=>{
  if(document.activeElement!==control)return;
  const box=control.getBoundingClientRect();
  let advance=0;
  for(const bar of bars){
   const edge=bottomBarBox(bar);
   if(edge&&box.left<edge.right&&box.right>edge.left&&box.bottom>edge.top)advance=Math.max(advance,box.bottom-edge.top+16);
  }
  // Scroll an inner panel first, limited by its available scroll range and visible top.
  let top=box.top;
  for(let panel=control.parentElement;advance>0&&panel&&panel!==document.body;panel=panel.parentElement){
   if(!['auto','scroll'].includes(getComputedStyle(panel).overflowY))continue;
   const range=panel.scrollHeight-panel.clientHeight-panel.scrollTop;
   const room=top-panel.getBoundingClientRect().top;
   const step=Math.min(advance,range,room);
   if(step<=0)continue;
   panel.scrollBy({top:step,behavior:'instant'});
   advance-=step;top-=step;
  }
  if(advance)window.scrollBy({top:advance,behavior:'instant'});
 });
}

/** Publish the topmost fixed bottom bar's clearance for document and nested scrollers. */
export function observeBottomBar(bar:HTMLElement){
 if(!bars.size){
  if(typeof ResizeObserver!=='undefined')resize=new ResizeObserver(schedule);
  window.addEventListener('resize',schedule);
  window.visualViewport?.addEventListener('resize',schedule);
  document.addEventListener('focusin',clearFocusedControl);
 }
 bars.add(bar);
 resize?.observe(bar);
 measure();
 return()=>{
  bars.delete(bar);
  resize?.unobserve(bar);
  if(bars.size){schedule();return;}
  cancelAnimationFrame(frame);frame=0;
  resize?.disconnect();resize=undefined;
  window.removeEventListener('resize',schedule);
  window.visualViewport?.removeEventListener('resize',schedule);
  document.removeEventListener('focusin',clearFocusedControl);
  document.documentElement.style.removeProperty('--v7-bottom-chrome');
 };
}
