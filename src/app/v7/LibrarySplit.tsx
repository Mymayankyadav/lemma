import {useState,type ReactNode} from 'react';
import {useLocation} from 'react-router';
import {useProjects} from '../../data/hooks';
import {PathScreen as Path,PathsScreen as Paths,CardsScreen as Cards,CardScreen as Card} from './routeScreens';
import {useMinWidth} from './useMinWidth';
import './library-split.css';
import {v12On} from '../../ui/v12/flag';

export function libraryKind(path:string):'paths'|'cards'|null{
 if(/^\/projects(?:\/new)?$/.test(path)||/^\/p\/[^/]+$/.test(path))return 'paths';
 return /^\/cards(?:\/\d+)?$/.test(path)?'cards':null;
}
/** One router, one detail main. The list keeps its filters and scroll when a sibling detail opens. */
export default function LibrarySplit({children}:{children:ReactNode}){
 const {pathname}=useLocation(),wide=useMinWidth(600),kind=libraryKind(pathname);
 const projects=useProjects(),[firstCard,setFirstCard]=useState<number|null>(null);
 if(v12On()||!wide||!kind)return children;
 const pathMatch=pathname.match(/^\/p\/([^/]+)$/),cardMatch=pathname.match(/^\/cards\/(\d+)$/);
 const slug=pathMatch?decodeURIComponent(pathMatch[1]):projects.data?.find(item=>!item.system&&item.status==='active')?.slug??projects.data?.find(item=>!item.system)?.slug;
 const noteNo=cardMatch?Number(cardMatch[1]):firstCard;
 const selected=kind==='paths'?slug:noteNo;
 return <div className="v7-library-split" data-library={kind}>
  <aside className="v7-library-list" aria-label={kind==='paths'?'Path library':'Card library'}>
   {kind==='paths'?<Paths embedded selected={slug}/>:<Cards embedded selected={noteNo??undefined} onFirst={setFirstCard}/>}
  </aside>
  <div className="v7-library-detail" key={kind+':'+selected}>
   {kind==='paths'&&slug?<Path selectedSlug={slug}/>:kind==='cards'&&noteNo!==null?<Card selectedNo={noteNo}/>:<main id="main-content" className="v7-page"><p>Select {kind==='paths'?'a path':'a card'} to read it here.</p></main>}
  </div>
 </div>;
}
