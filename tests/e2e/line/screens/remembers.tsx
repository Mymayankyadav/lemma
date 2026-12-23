import {Remembers,type MemoryItem} from '../../../../src/features/search/line/Remembers'
const noop=()=>{}
const pins:MemoryItem[]=[
  {id:'answer',title:'Free until Sunday',detail:'Answer'},
  {id:'page',title:'Lifting properties',detail:'Page'},
]
const recent:MemoryItem[]=[
  {id:'find',title:'arjun’s number',detail:'Found nothing'},
  {id:'web',title:'kettle under 1500',detail:'Searched the web'},
  {id:'note',title:'comb space',detail:'A note'},
]
function Memory(){
  return <Remembers pins={pins} recent={recent} suggest change={noop} open={noop} back={noop} forget={noop} clear={noop}/>
}
export const screens={'35':{view:Memory,path:'/settings?section=privacy'}}
