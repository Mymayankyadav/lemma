import {useSurfaceBeta} from '../surfaceBeta';
import {useContext} from 'react';
import {UNSAFE_ViewTransitionContext,useLocation} from 'react-router';
import {useMotionReduced} from '../../ui/v7/effects';

type SignatureKind='path'|'focus'|'review';
type Signature={kind:'path';slug:string}|{kind:'focus'|'review'};

/** Match only the three intended route pairs, in either direction. */
export function signatureForRoutes(from:string,to:string):Signature|undefined{
 const [source,destination]=[from,to].sort();
 if(source==='/'&&destination==='/focus')return {kind:'focus'};
 if(source.startsWith('/cards/')&&/^\/cards\/[^/]+$/.test(source)&&destination==='/review/run')return {kind:'review'};
 const path=/^\/p\/([^/]+)$/.exec(source);
 if(!path||destination!=='/projects')return;
 try{return {kind:'path',slug:decodeURIComponent(path[1])};}catch{return;}
}

export function useSignatureNavigation():boolean{
 const uiBeta=useSurfaceBeta();
 const reduced=useMotionReduced();
 return uiBeta&&!reduced&&typeof document!=='undefined'&&typeof document.startViewTransition==='function';
}

export function useActiveRouteSignature(){
 const uiBeta=useSurfaceBeta();
 const transition=useContext(UNSAFE_ViewTransitionContext);
 if(!uiBeta||!transition?.isTransitioning)return;
 return signatureForRoutes(transition.currentLocation.pathname,transition.nextLocation.pathname);
}

/** Mark exactly one element on each side, including when a split list stays mounted. */
export function useSignatureElement(kind:'path',slug:string,side:'list'|'detail'):SignatureKind|undefined;
export function useSignatureElement(kind:'focus'|'review'):SignatureKind|undefined;
export function useSignatureElement(kind:SignatureKind,slug?:string,side?:'list'|'detail'){
 const active=useActiveRouteSignature(),{pathname}=useLocation();
 if(active?.kind!==kind)return;
 if(active.kind==='path'&&(active.slug!==slug||(side==='list')!==(pathname==='/projects')))return;
 return kind;
}
