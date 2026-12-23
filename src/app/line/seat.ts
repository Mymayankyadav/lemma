import {useLayoutEffect, useState} from 'react';
import {isNative} from '../../platform/native';
import {moveBar} from '../../ui/line/motion';
import type {BarAside} from '../../ui/line/Bar';

export type Seat = {side:'left'|'right'; size:BarAside['size']; pages:number; putAway:boolean};
const names = ['today','tutor','life','web'] as const;
const rect = (element?: Element | null) => {
  const box = element?.getBoundingClientRect();
  if (!box || !box.width || !box.height) return null;
  return {x:box.left,y:box.top,w:box.width,h:box.height};
};
export function lineLayout(openPage:ReturnType<typeof rect> = null) {
  const bar = document.querySelector<HTMLElement>('.ln-frame [data-part="bar"]');
  const places = document.querySelectorAll('.ln-frame [data-part="place"]');
  const answer = document.querySelector('.lemma-tutor .composer, [data-part="answer-box"]');
  const viewport = window.visualViewport;
  const web = places[3]?.getAttribute('aria-current')==='page';
  return {
    web, openPage, webField:rect(document.querySelector('[data-part="web-field"]') ??
      (web ? bar?.querySelector('[data-part="bar-field"]') : null)),
    sheet: !!document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]'),
    tablet: innerWidth >= 900,
    hasBar:!!bar, open:!!bar?.dataset.open, bubble:!!bar?.dataset.bubble, bar:rect(bar),
    slot:rect(bar?.querySelector('[data-part="bar-slot"]')), answer:rect(answer),
    places:Object.fromEntries(names.map((name,index)=>[name,rect(places[index])])),
    keyboard:viewport ? Math.max(0,innerHeight-viewport.height-viewport.offsetTop) : 0,
  };
}

type Host = {
  lineFrame(layout:ReturnType<typeof lineLayout>): Promise<void>;
  addListener(event:'lineSeat', receive:(value: Seat)=>void): Promise<{remove:()=>Promise<void>}>;
};
export function seatSpace(seat?: Seat) {
  return !seat || seat.putAway || !seat.pages ? 0 : seat.size==='key' ? 118 : 68;
}

export function useLineSeat() {
  const [seat,setSeat] = useState<Seat>();
  const [tablet,setTablet] = useState(() => typeof innerWidth !== 'undefined' && innerWidth >= 900);
  useLayoutEffect(()=>{
    if (!isNative()) return;
    let gone = false, last = '', frame = 0, expires = 0;
    let origin: ReturnType<typeof rect> = null;
    let stop: (()=>Promise<void>)|undefined, host:Host|undefined;
    const observer = new ResizeObserver(schedule);
    function measure() {
      frame=0;
      if (gone || !host) return;
      const data=lineLayout(origin), key=JSON.stringify(data);
      setTablet(data.tablet);
      if (last===key) return;
      last=key;
      void host.lineFrame(data).catch(()=>{last='';});
    }
    function schedule() {
      if (!frame && !gone) frame=requestAnimationFrame(measure);
    }
    // Send only the touched rectangle, before a link hands off to the phone.
    function opening(event: Event) {
      if (!(event.target instanceof Element)) return;
      const source = event.target.closest('[data-part="open-page"],[data-part="place"][href="/browser"],a[href^="https://"],a[href^="http://"]');
      if (!source) return;
      origin=rect(source);
      clearTimeout(expires);
      expires=window.setTimeout(()=>{origin=null;schedule();},1000);
      cancelAnimationFrame(frame);
      measure();
    }
    function observe() {
      observer.disconnect();
      document.querySelectorAll('.ln-frame [data-part],.lemma-tutor .composer,[data-part="answer-box"]').forEach(node=>observer.observe(node));
      schedule();
    }
    const changes = new MutationObserver(observe);
    changes.observe(document.body,{subtree:true,childList:true,attributes:true,
      attributeFilter:['data-open','data-bubble','data-size','hidden','open','aria-current','aria-modal']});
    document.addEventListener('pointerdown',opening,true);
    document.addEventListener('click',opening,true);
    window.addEventListener('line:placed',schedule);
    window.addEventListener('resize',schedule);
    window.addEventListener('scroll',schedule,true);
    window.visualViewport?.addEventListener('resize',schedule);
    void import('../../platform/bridge').then(async ({lemmaNative})=>{
      const plugin=await lemmaNative() as unknown as Host;
      if (gone) return;
      host=plugin;
      observe();
      const handle = await plugin.addListener('lineSeat',value=>{
        if (gone || !value || !['left','right'].includes(value.side) || !['disc','count','key'].includes(value.size) ||
          !Number.isSafeInteger(value.pages) || value.pages<0 || typeof value.putAway!=='boolean') return;
        setSeat({side:value.side,size:value.size,pages:value.pages,putAway:value.putAway});
      });
      if (gone) await handle.remove();
      else stop=()=>handle.remove();
    }).catch(()=>undefined);
    return ()=>{
      gone=true;
      clearTimeout(expires);
      document.removeEventListener('pointerdown',opening,true);
      document.removeEventListener('click',opening,true);
      cancelAnimationFrame(frame);
      changes.disconnect();
      observer.disconnect();
      window.removeEventListener('line:placed',schedule);
      window.removeEventListener('resize',schedule);
      window.removeEventListener('scroll',schedule,true);
      window.visualViewport?.removeEventListener('resize',schedule);
      void stop?.().catch(()=>undefined);
    };
  },[]);
  return tablet ? undefined : seat;
}

export function useSeatWidth(seat: Seat|undefined, visible: boolean) {
  useLayoutEffect(()=>{
    const bar=document.querySelector<HTMLElement>('.ln-frame .ln-bar');
    if (bar && visible) moveBar(bar,seat?.side??'right',seatSpace(seat));
  },[seat,visible]);
}
