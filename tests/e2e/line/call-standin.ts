import type {Call,Calls,OwnerRequest} from '../../../src/data/line/calls';

export type StandIn={
  requests:OwnerRequest[];fires:number;setups:number;outcome?:'uncertain'|'replace'|'often';
  answer:(status:'joined'|'taken'|'nobody'|'left'|'busy'|'often')=>void;
};
export function standIn(configured:boolean):Calls {
  let state:Call={status:'none',configured,listeners:configured?[{id:'one',assistant:'chatgpt'}]:[]};
  const phone:StandIn={requests:[],fires:0,setups:0,answer:status=>{
    if (status==='taken' && state.line) state={...state,line:{...state.line,taken:true}};
    else if (status==='busy') state={...state,busy:true};
    else if (status==='often') state={...state,retry_at:new Date(Date.now()+60000).toISOString()};
    else if (status!=='taken') state={...state,status,assistant:status==='joined'?'chatgpt':undefined};
    window.dispatchEvent(new Event('focus'));
  }};
  Object.assign(window,{phone});
  return {
    async owner(request) {
      if (request.p_op!=='status') phone.requests.push(request);
      if (request.p_op==='use'||request.p_op==='cloud'||request.p_op==='send') {
        const words=request.p_words;
        state={...state,id:'chosen',status:request.p_op==='send'?'joined':'waiting',
          line:words?{id:String(phone.requests.length),place:request.p_place,words,taken:false}:undefined};
      }
      if (request.p_op==='cancel') state={...state,status:'cancelled',assistant:undefined};
      if (request.p_op==='remove') state={status:'removed',configured:false};
      return state;
    },
    async wake(command) {
      if (command.op==='fire') {
        phone.fires++;
        if (!phone.outcome) return {status:'waiting'};
        state={...state,id:undefined,status:'none',limited:phone.outcome==='often'};
        return {status:phone.outcome};
      }
      phone.setups++;
      state={status:'none',configured:true};
      return {status:'configured'};
    },
  };
}
