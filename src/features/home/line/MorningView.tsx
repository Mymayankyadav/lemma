import {LinePage} from '../../../app/line/Page';
import {Icon,IconButton,Switch} from '../../../ui/line';
import type {Morning,MorningPref} from './morningLines';
import './morning.css';

export type MorningActions={
  go:(to:string)=>void;close:()=>void;read?:()=>void;reading?:boolean;
  adjust:()=>void;switchOn:(on:boolean)=>void;
};

export function MorningView({brief,pref,actions}:{brief:Morning;pref:MorningPref;actions:MorningActions}){
  const at=pref.at.replace(/^00:/,'12:').replace(/^0/,'');
  const label='Comes at '+at;
  return <LinePage className="ln-morning" label="Good morning" placeholder="“Shorter tomorrow”">
    <header className="ln-field" data-colour="lotus">
      <div><span>{brief.date}</span>
        {actions.read&&<IconButton label={actions.reading?'Stop reading':'Read it to me'} icon="ear" size={24} onClick={actions.read}/>}
        <IconButton label="Close" size={24} icon="close" onClick={actions.close}/>
      </div>
      <h1>{brief.title}</h1>
    </header>
    {brief.lines.map(line=>
      <button type="button" key={line.tone} className="ln-field ln-morning-line" data-colour={line.tone}
        onClick={()=>actions.go(line.href)}>
        <Icon name={line.icon} size={28}/>
        <span><strong>{line.title}</strong>{line.note&&<span>{line.note}</span>}</span>
      </button>)}
    <div className="ln-morning-time">
      <button type="button" onClick={actions.adjust}><span><Icon name="clock" size={23}/></span>{label}</button>
      <Switch label="Show the morning" checked={pref.on} onChange={actions.switchOn}/>
    </div>
  </LinePage>;
}
