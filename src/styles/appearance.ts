import {useSyncExternalStore} from 'react';
import {themes,type ThemeId} from './themes';
import {syncThemeColour} from '../app/shellRoot';
import {motionReduced} from '../ui/v7/effects';
import {colourThemes,type ColourFamily,type ColourThemeId} from './colourThemes';
export type AppearanceMode='auto'|'day'|'night';
export interface Appearance {mode:AppearanceMode;family?:ColourFamily}
export const DEFAULT_APPEARANCE:Appearance={mode:'auto'};
const valid=(mode:unknown):mode is AppearanceMode=>mode==='auto'||mode==='day'||mode==='night';
const systemNight=()=>typeof window!=='undefined'&&window.matchMedia('(prefers-color-scheme: dark)').matches;
function subscribeSystemScheme(notify:()=>void){
 const media=window.matchMedia('(prefers-color-scheme: dark)');
 media.addEventListener('change',notify);
 return()=>media.removeEventListener('change',notify);
}
/** Settings must update its selected palette and Auto description with the page. */
export function useSystemNight(){
 return useSyncExternalStore(subscribeSystemScheme,systemNight,()=>false);
}
function normalize(value:unknown):Appearance {
 const old=value&&typeof value==='object'?value as Record<string,unknown>:{};
 const theme=colourThemes.find(theme=>theme.id===old.theme);
 const mode=valid(old.mode)?old.mode:theme?.mode??(old.theme==='graph'?'day':old.theme==='graph-night'?'night':'auto');
 const known=(value:unknown):value is ColourFamily=>colourThemes.some(item=>item.family===value);
 const family=known(old.family)&&old.family!=='warm'?old.family:theme&&theme.family!=='warm'?theme.family:undefined;
 return {mode,...(family?{family}:{})};
}
export function resolveTheme(mode:AppearanceMode):ThemeId {
 return mode==='auto'?(systemNight()?'graph-night':'graph'):mode==='day'?'graph':'graph-night';
}
export function readAppearance():Appearance {
 try{return normalize(JSON.parse(localStorage.getItem('lemma.ui')||'{}'))}catch{return DEFAULT_APPEARANCE}
}
export function resolveColourTheme(appearance:Appearance):ColourThemeId {
 const mode=resolveTheme(appearance.mode)==='graph-night'?'night':'day';
 const family=appearance.family??'warm';
 // OLED families only define a night palette; by day they use their base family's palette.
 return (colourThemes.find(theme=>theme.family===family&&theme.mode===mode)??colourThemes.find(theme=>theme.family===family.replace(/-oled$/,'')&&theme.mode===mode))!.id;
}
function updateTheme(appearance:Appearance){
 const {mode}=appearance,theme=resolveTheme(mode),root=document.documentElement;
 root.dataset.theme=theme;root.dataset.appearanceMode=mode;
 root.dataset.colourTheme=resolveColourTheme(appearance);
 root.dataset.density='compact';
 delete root.dataset.themePreference;
 const page=colourThemes.find(item=>item.id===root.dataset.colourTheme)?.preview.page??themes.find(t=>t.id===theme)?.t.bg??'#FAF9F5';
 root.style.setProperty('--lemma-paper',page);
 document.querySelectorAll('meta[name="theme-color"]').forEach(meta=>meta.setAttribute('content',page));
 if(root.hasAttribute('data-v7'))syncThemeColour(root);
}
export const THEME_TURN_ATTR='data-v7-theme-turn';
/**
 * N131 · L-16 the theme transition (v7 UX plan r3: "a cross-fade"): when the learner switches Day and Night in v7 and
 * motion is allowed, the two themes cross-fade (240 ms, a View Transition). Without View Transitions, under reduced
 * motion or Reduce effects, or when the theme does not actually change, it switches at once.
 */
export function turnTheme(update:()=>void):boolean{
 const root=document.documentElement,start=(document as Document&{startViewTransition?:(callback:()=>void)=>{finished:Promise<unknown>}}).startViewTransition;
 if(!root.hasAttribute('data-v7')||typeof start!=='function'||motionReduced()){update();return false;}
 root.setAttribute(THEME_TURN_ATTR,'');
 try{
  const transition=start.call(document,update);
  void transition.finished.catch(()=>undefined).finally(()=>root.removeAttribute(THEME_TURN_ATTR));
  return true;
 }catch{root.removeAttribute(THEME_TURN_ATTR);update();return false;}
}
export function applyAppearance(patch:Partial<Appearance>):Appearance {
 const next=normalize({...readAppearance(),...patch});
 if(resolveColourTheme(next)!==document.documentElement.dataset.colourTheme)turnTheme(()=>updateTheme(next));
 else updateTheme(next);
 try{localStorage.setItem('lemma.ui',JSON.stringify(next))}catch{/* optional */}
 window.dispatchEvent(new Event('lemma-ui-change'));
 return next;
}
if(typeof window!=='undefined'&&window.matchMedia){
 window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{
  const appearance=readAppearance();
  if(appearance.mode==='auto'){updateTheme(appearance);window.dispatchEvent(new Event('lemma-ui-change'))}
 });
}
