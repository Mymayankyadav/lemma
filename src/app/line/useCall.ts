import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {readDeviceSession,subscribeDeviceSession} from '../../data/deviceSession';
import {callsEnabled,ownerCalls,setupPaste,type Assistant,type Call,type Calls,type Listener,type OwnerRequest,type Place} from '../../data/line/calls';

export const CallPort=createContext<Calls|undefined>(undefined);
export function useConnection() {
  const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
  const session=useSyncExternalStore(subscribeDeviceSession,()=>readDeviceSession()?.sessionId,()=>undefined);
  const supplied=useContext(CallPort);
  return {port:useMemo(()=>supplied ?? (callsEnabled()?ownerCalls():undefined),[generation,session,supplied]),key:generation+'/'+session};
}

type Choice='who'|'setup'|'nobody'|'busy'|'uncertain'|undefined;
type Pending={id:string;text:string};
const none:Call={status:'none'};
const offline=()=>!navigator.onLine;
const active=(call:Call)=>call.status==='waiting'||call.status==='joined';
export function useCall(port:Calls|undefined,place:Place) {
  const [call,setCall]=useState<Call>(none),[sheet,show]=useState<Choice>();
  const [text,setText]=useState(''), [notice,say]=useState(''), [disconnected,setOffline]=useState(offline);
  const [changing,setChanging]=useState(false),[refresh,again]=useState(0);
  const [expected,expect]=useState<Assistant>('claude');
  const generation=useRef(0),pending=useRef<Pending|undefined>(undefined),working=useRef(false);
  const role=useRef<Place>(place);
  const setup=useMemo(()=>port?setupPaste(port):undefined,[port]);
  const [needed,need]=useState<'URL'|'token'|'URL and token'>('URL and token');
  const [replace,mustReplace]=useState(false);
  useEffect(()=>{
    if (sheet!=='setup') return;
    need('URL and token');
    return ()=>setup?.clear();
  },[sheet,setup]);
  const joined=call.status==='joined'?call.assistant:undefined,waiting=call.status==='waiting';
  const hold=useCallback(()=>{say('');show('who');again(value=>value+1);},[]);
  const close=()=>{show(undefined);say('');};
  useEffect(()=>{
    if (!notice.endsWith(' is here') && !notice.endsWith(' has left')) return;
    const timer=window.setTimeout(()=>say(''),2800);
    return ()=>window.clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    function network(){setOffline(offline());}
    window.addEventListener('online',network);
    window.addEventListener('offline',network);
    return ()=>{
      window.removeEventListener('online',network);
      window.removeEventListener('offline',network);
      generation.current++;
    };
  },[]);
  // A listener may take only the line it was sent. Keep later edits intact.
  useEffect(()=>{
    const line=call.line;
    if (!line || line.place!==place) return;
    if (!line.taken && !pending.current) {
      pending.current={id:line.id,text:line.words};
      setText(value=>value || line.words);
    }
    if (line.taken && pending.current?.id===line.id) {
      const submitted=pending.current.text;
      setText(value=>value===submitted?'':value);
      pending.current=undefined;
    }
  },[call.line,place]);
  // Only the Owner's Use and Wake controls below can initiate a call.
  // Reading state (including after a reload) never sends a line or fires a task.
  useEffect(()=>{
    if (!port || disconnected) return;
    let done=false,timer=0,reading=false;
    async function read() {
      if (!port || done || reading) return;
      window.clearTimeout(timer);
      const token=generation.current;
      if (!working.current && document.visibilityState!=='hidden') {
        reading=true;
        const result=await port.owner({p_op:'status',p_call:active(call)?call.id:undefined});
        reading=false;
        if (done) return;
        if (generation.current===token && !working.current) {
          if (result.status==='nobody' && call.status!=='nobody') show('nobody');
          if (result.status==='left' && joined) say((joined==='claude'?'Claude Code':joined==='chatgpt'?'ChatGPT':'Your assistant')+' has left');
          if (result.status==='joined' && joined===undefined && waiting) {
            say((result.assistant==='claude'?'Claude Code':result.assistant==='chatgpt'?'ChatGPT':'Your assistant')+' is here');
          }
          if (result.status==='joined' && sheet==='uncertain') show(undefined);
          if (result.status!=='none'||call.status!=='nobody') setCall(result);
        }
      }
      timer=window.setTimeout(read,active(call)?1600:sheet?5000:30000);
    }
    void read();
    document.addEventListener('visibilitychange',read);
    window.addEventListener('focus',read);
    return ()=>{done=true;window.clearTimeout(timer);document.removeEventListener('visibilitychange',read);window.removeEventListener('focus',read);};
  },[port,disconnected,call.id,call.status,sheet,joined,refresh,waiting]);

  useEffect(()=>{
    if (!port || !joined || !call.id || role.current===place || changing || disconnected) return;
    const token=++generation.current;
    role.current=place;
    void port.owner({p_op:'place',p_place:place,p_call:call.id}).then(result=>{
      if (token===generation.current) setCall(result);
    });
  },[port,place,call.id,joined,changing,disconnected]);

  async function change(request:OwnerRequest|'paste') {
    if (!port || working.current || !setup) return;
    if (offline()) { say("It didn't start. No connection.");return; }
    working.current=true;
    setChanging(true);
    say('');
    const token=++generation.current;
    const saved=text;
    const result=request==='paste'?await setup.paste(()=>navigator.clipboard.readText()):await port.owner(request);
    if (generation.current!==token) return;
    working.current=false;
    setChanging(false);
    if (result.status==='need-url'||result.status==='need-token') {
      need(result.status==='need-url'?'URL':'token');return;
    }
    if (result.status==='unavailable') {say(offline()?"It didn't start. No connection.":"It didn't start.");return;}
    if (result.status==='busy') {show('busy');again(value=>value+1);return;}
    if (result.status==='setup') {show('setup');return;}
    if (result.status==='configured'||result.status==='removed') {
      mustReplace(false);
      if (result.status==='removed') say('Removed');
      setCall({...none,configured:result.status==='configured'});show('who');again(value=>value+1);return;
    }
    if (result.status==='often') {setCall({...call,...result});show('who');return;}
    if (result.line && request!=='paste' && 'p_words' in request && request.p_words)
      pending.current={id:result.line.id,text:saved};
    setCall(result);
    show(result.status==='left'?'who':result.busy?'busy':undefined);
    if (request!=='paste' && request.p_op==='cloud' && result.status==='waiting' && result.id) {
      // Claim once. On an unknown outcome keep the draft and require another
      // explicit Owner choice. A Cancel may race the response and wins.
      const fired=await port.wake({op:'fire',call_id:result.id});
      if (generation.current!==token || fired.status==='waiting') return;
      if (fired.status==='replace') {
        mustReplace(true);
        say("It didn't start. The token doesn't work any more. Put in a new one.");
      }
      if (fired.status==='unavailable') say(offline()?"It didn't start. No connection.":"It didn't start.");
      setCall(fired);
      show(fired.status==='uncertain'?'uncertain':'who');
      again(value=>value+1);
    }
  }
  return {call,expected,needed,replace,sheet,show,hold,close,joined,waiting,changing,text,setText,notice,say,disconnected,
    cancel:()=>call.id && change({p_op:'cancel',p_call:call.id}),
    remove:()=>change({p_op:'remove'}),paste:()=>change('paste'),
    choose:(words:string,listener?:Listener)=>{
      expect(listener?.assistant??'claude');
      role.current=place;
      return change({p_place:place,p_words:words||undefined,...(listener?{p_op:'use',p_listener:listener.id}:{p_op:'cloud'})});
    },
    send:(words:string)=>{
      if (!joined || !call.id || disconnected) {hold();return;}
      role.current=place;
      return change({p_op:'send',p_call:call.id,p_place:place,p_words:words});
    },
  };
}
export type Connection=ReturnType<typeof useCall>;
