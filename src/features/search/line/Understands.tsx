import {useMemo,useState} from 'react';
import {useNavigate} from 'react-router';
import {LinePage} from '../../../app/line/Page';
import {openBar} from '../../../app/line/barText';
import {IconButton} from '../../../ui/line';
import {supportedExamples,type ExampleGroup} from '../../../actions/examples';
import {ownerZone} from '../../../lib/format';
import {useHome} from '../../../data/hooks';
import {useMoneySnapshot} from '../../../data/money/queries';
import {useMoneyLocked} from '../../money/appLock';
import {isFlagOn} from '../../../flags';
import './pages.css';

type Props={groups:readonly ExampleGroup[];close:()=>void;write:(line:string)=>void};
export function ExamplesPage({groups,close,write}:Props){
  const [expanded,expand]=useState('');
  return <LinePage className="ln-examples" label="What you can say" placeholder="Try one here">
    <header className="ln-page-head" data-lead="">
      <IconButton icon="close" size={26} label="Close" onClick={close}/>
      <div className="ln-page-head-words"><h1 className="ln-title" data-reading-anchor="" tabIndex={-1}>What you can say</h1></div>
    </header>
    <div className="ln-example-list">
      {groups.map(({title,lines})=>{
        const open=expanded===title;
        const preview=lines.join('. ')+(title==='Several at once'?'':'.');
        return <section key={title}>
          <button type="button" className="ln-example-group" aria-label={open?title:title+' '+preview} aria-expanded={open}
            onClick={()=>expand(open?'':title)}>
            <strong>{title}</strong>
            {!open&&<span>{preview}</span>}
          </button>
          {open&&lines.map(line=><button type="button" className="ln-example-one" key={line}
            onClick={()=>write(line)}>{line}</button>)}
        </section>;
      })}
      <p>If it isn’t sure, it asks. If it’s wrong, press Undo. Short words like “/timer 25” work too.</p>
    </div>
  </LinePage>;
}

export default function Understands(){
  const go=useNavigate();
  const enabled=isFlagOn('money'),locked=useMoneyLocked();
  const snapshot=useMoneySnapshot(enabled&&!locked).data;
  const home=useHome().data;
  const groups=useMemo(()=>supportedExamples({source:'shared',clock:Date.now(),zone:ownerZone(),page:'/?view=understands',
    known:{money:{enabled,locked},accounts:enabled&&!locked?snapshot?.accounts.filter(row=>!row.archived):[],
      paths:home?.projects.filter(p=>!p.system&&!p.deletion&&p.status!=='archived').map(p=>({
        id:p.id,title:p.title,slug:p.slug,subject:p.subject.name,subjectId:p.subject.id,
        steps:p.current?[{code:p.current.code,title:p.current.title,now:true}]:[],
      }))}}),[home,snapshot,enabled,locked]);
  return <ExamplesPage groups={groups} close={()=>void go(-1)} write={text=>openBar(text)}/>;
}
