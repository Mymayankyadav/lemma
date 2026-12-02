import type {CaptureKind} from './captureModel';

/** N302 (Owner): what the + menu offers. Study kinds open the capture drawer for that kind only; Money items go to Money.
 *  N303: Quick capture saves text, photos and files as they are for an agent to sort later. */
export type CaptureMenuChoice='quick'|CaptureKind|'spend'|'supply'|'money';
export type CaptureMenuItem={id:CaptureMenuChoice;label:string};

export const captureMenuTitle:Readonly<Record<CaptureKind,string>>={task:'New task',block:'New time block',card:'New card',thought:'Park a thought'};

/** Pure: the menu rows, top to bottom, for the flags in force. */
export function captureMenuItems(flags:{money:boolean;supplies:boolean;quick?:boolean}):CaptureMenuItem[]{
 const items:CaptureMenuItem[]=[
  ...(flags.quick?[{id:'quick',label:'Quick capture'} as const]:[]),
  {id:'task',label:'Task'},
  {id:'block',label:'Time block'},
  {id:'card',label:'Card'},
  {id:'thought',label:'Thought'},
 ];
 if(flags.money){
  items.push({id:'spend',label:'Spend'});
  if(flags.supplies)items.push({id:'supply',label:'Supply'});
  items.push({id:'money',label:'Open Money'});
 }
 return items;
}

/** Where a Money choice goes. */
export const captureMenuRoute:Readonly<Record<'spend'|'supply'|'money',string>>={spend:'/money/log',supply:'/money/supplies/add',money:'/money'};
