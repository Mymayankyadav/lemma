import type {ReactNode} from 'react';
import {Link} from 'react-router';
import {Emblem} from './Emblem';
import {Illustration,type IllustrationName} from './Illustration';
import {useStateGround} from './grounds';
import './empty-moment.css';
import {SCENE_FOR, V12Art} from '../v12/Artwork';
import {v12On} from '../v12/flag';

/**
 * Release plan R2 · F36 (simple version; illustrated states are A2): an empty state is a moment, not a sentence — a mark
 * (an emblem v2 glyph or a drawn mark), a serif one-liner, one sentence and at most one action that fits the context
 * (a filter-empty state offers "Clear filter", never a giant create button).
 */
export function EmptyMoment({art,mark,subject='Other',title,children,action,heading:Heading='p'}:{art?:IllustrationName;mark?:ReactNode;subject?:string;title:string;children?:ReactNode;
 heading?:'h1'|'p';
 action?:{label:string;onClick?:()=>void;to?:string}}){
 // Quiet grounds: a caught-up queue, an empty library and a search with no results each have their own background.
 useStateGround(art==='review'&&/nothing due/i.test(title)?'a-settled-roost':art==='cards'&&/match|result/i.test(title)?'tracing-the-contours':art==='cards'?'unfilled-folio-shelf':undefined);
 return <div className="v7-empty-moment" role="status">
  {/* A2: a moment with its own illustration (IL-01 … IL-08) shows it in place of the round mark. */}
  {/* V12: an empty state always shows its catalogue scene (empty 180); the drawn mark and emblem go. */}
  {art?<Illustration name={art} className="v7-empty-art"/>
   :v12On()?<V12Art scene={SCENE_FOR.empty} size="empty" className="v7-empty-art"/>
   :<span className="v7-empty-mark" aria-hidden="true">{mark??<Emblem subject={subject} seed={'empty-'+title} size={56} tier="tile" animate={false}/>}</span>}
  <Heading className="v7-empty-title">{title}</Heading>
  {children&&<p className="v7-empty-body">{children}</p>}
  {action&&(action.to?<Link className="v7-button v7-secondary v7-small" to={action.to}><span>{action.label}</span></Link>
   :<button type="button" className="v7-button v7-secondary v7-small" onClick={action.onClick}><span>{action.label}</span></button>)}
 </div>;
}
