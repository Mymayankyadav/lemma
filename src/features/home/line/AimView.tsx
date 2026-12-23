import {LinePage} from '../../../app/line/Page';
import {Button,KolamLine} from '../../../ui/line';
import {initial,number} from '../../../ui/line/words';
import './morning.css';

export function AimView({total,ideas,save,skip,waiting}:{total:number;ideas:string[];
  save:(text:string)=>void;skip:(stop:boolean)=>void;waiting?:boolean}){
  const count=Math.max(1,Math.min(60,total));
  return <LinePage className="ln-day-aim" label="What is today for?" placeholder="Or in your own words">
    <KolamLine width={260} height={236} unit={count<=13?46:undefined} dot={5} total={count} done={0} now={false}
      label={initial(number(count,{in:'sentence',through:20}))+(count===1?' dot':' dots')+', nothing done yet'}/>
    <h1>What is today for?</h1>
    <section className="ln-aim-ideas">{ideas.map((idea,i)=>
      <Button grow kind={i?'outline':'primary'} key={idea} disabled={waiting} onClick={()=>save(idea)}>{idea}</Button>)}</section>
    <div className="ln-aim-skip">
      <button type="button" disabled={waiting} onClick={()=>skip(false)}>Not today</button>
      <button type="button" disabled={waiting} onClick={()=>skip(true)}>Stop asking</button>
    </div>
  </LinePage>;
}
