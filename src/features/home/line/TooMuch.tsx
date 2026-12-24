import {Button} from '../../../ui/line';
import type {TodayProps} from './Today';
import {ThingRow} from './DayList';
import type {DayThings} from './dayThings';
import {threeThatMatter} from './threeThatMatter';

export function TooMuch({facts,actions,projection}:TodayProps & {projection:DayThings}) {
  const {keep,move}=threeThatMatter(facts,projection);
  return <section className="ln-day-crowded" aria-label="Things that matter">
    {keep.map(item=><ThingRow key={item.key} facts={facts} actions={actions} item={item}/>)}
    <div>{move.length>0 && <Button grow onClick={()=>actions.move?.(move)}>Move the other {move.length}</Button>}
      <Button kind="outline" grow to="/?view=list">Show me all {projection.total}</Button></div>
  </section>;
}
