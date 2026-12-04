import {Link} from 'react-router';
import {GitFork,Milestone,Network} from 'lucide-react';
import {Chip,Segmented,Sheet,Switch} from '../../../ui/v7/components';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {moveRovingFocus} from '../../../ui/v7/RadioGroup';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {ProficiencyValue} from '../../../ui/v7/AtlasValues';
import {KINDS} from '../../../../supabase/functions/_shared/adaptive/kc';
import type {AtlasReadModel} from '../../../../supabase/functions/_shared/adaptive/atlas';
import type {AtlasFilter} from '../../atlas/v7/filters';
import {useRef,type ReactNode} from 'react';
import {TYPED_LINK_KINDS,TYPED_LINK_STYLE,typedLinkCounts,type TypedEdge} from '../../atlas/v7/typedLinks';

export type AtlasLayer = 'map' | 'themes' | 'bridges';
const showOptions=['All','Uncertain','Gaps','Certified'];
const commonKinds=[['any','Any'],['definition','Definition'],['result','Theorem'],['technique','Technique'],['example','Example']] as const;
const labelOf=(value:string)=>value[0].toUpperCase()+value.slice(1);

function LayerPreview({layer}:{layer:AtlasLayer}){
  return <svg className="v7-atlas-layer-preview" viewBox="0 0 90 52" fill="none" aria-hidden="true">
    {layer==='map'&&<>
      <path d="M22 22 40 12 47 34" className="v7-atlas-preview-line"/>
      <circle cx="22" cy="22" r="3" className="v7-atlas-preview-analysis"/><circle cx="40" cy="12" r="3" className="v7-atlas-preview-analysis"/>
      <circle cx="47" cy="34" r="3.5" className="v7-atlas-preview-analysis"/><circle cx="62" cy="46" r="2.5" className="v7-atlas-preview-topology"/>
      <circle cx="70" cy="38" r="2.5" className="v7-atlas-preview-topology"/>
    </>}
    {layer==='themes'&&<g opacity=".25">
      <ellipse cx="32" cy="23" rx="22" ry="17" className="v7-atlas-preview-analysis"/>
      <ellipse cx="59" cy="32" rx="21" ry="15" className="v7-atlas-preview-topology"/>
    </g>}
    {layer==='bridges'&&<>
      <circle cx="20" cy="26" r="10" opacity=".3" className="v7-atlas-preview-analysis"/>
      <path d="M30 26c15-22 18 21 33 0" className="v7-atlas-preview-bridge"/>
      <circle cx="73" cy="26" r="10" opacity=".3" className="v7-atlas-preview-algebra"/>
    </>}
  </svg>;
}

export function usedBridges(model?: Pick<AtlasReadModel,'links'|'bridges'>) {
  if (!model) return [];
  const pairs = new Set(model.links.filter(link => link.status === 'approved' &&
    (link.kind === 'analogous' || link.kind === 'instance_of')).map(link => link.from_id + '/' + link.to_id));
  return model.bridges.filter(bridge => bridge.strength.u>0 && pairs.delete(bridge.from + '/' + bridge.to));
}

export function AtlasLayers({open,onClose,view,onView,filter,onFilter,kind,onKind,stale,onStale,model,legend,subset,onSubset,subjects,onSubject,
  typedLinks=[],typedOn=false,onTyped,navigation}: {
  subset:'All'|'Tonight'|'Shaky'|'Demonstrated';onSubset:(subset:'All'|'Tonight'|'Shaky'|'Demonstrated')=>void;
  subjects:{id:number;name:string}[];onSubject:(id:number)=>void;
  open:boolean;onClose:()=>void;view:AtlasLayer;onView:(view:AtlasLayer)=>void;
  filter:AtlasFilter;onFilter:(filter:AtlasFilter)=>void;kind:string;onKind:(kind:string)=>void;
  stale:boolean;onStale:(stale:boolean)=>void;model?:AtlasReadModel;legend:ReactNode;
  navigation?:ReactNode;
  /** N227: Atlas V3's typed links on the map (an optional view) and their colour key. */
  typedLinks?:readonly TypedEdge[];typedOn?:boolean;onTyped?:(on:boolean)=>void;
}) {
  const beta=useSurfaceBeta(),tileButtons=useRef<(HTMLButtonElement|null)[]>([]);
  const counts = typedLinkCounts(typedLinks);
  const layers = [
    {value:'map',label:'Constellations',icon:Network,enabled:true},
    {value:'themes',label:'Themes',icon:Milestone,enabled:!!model?.themes.length},
    {value:'bridges',label:'Bridges',icon:GitFork,enabled:usedBridges(model).length>0},
  ] as const;
  const studyState=<div className="v7-atlas-row" role="group" aria-label="Concept subsets">{(['All','Tonight','Shaky','Demonstrated'] as const).map(value=>
    <Chip key={value} selected={subset===value} onClick={()=>onSubset(value)}>{value==='All'?'All concepts':value}</Chip>)}</div>;
  const jump=subjects.length>0&&<Disclosure label="Jump to subject"><div className="v7-atlas-row">{subjects.map(subject=>
    <Chip key={subject.id} onClick={()=>onSubject(subject.id)}>{subject.name}</Chip>)}</div></Disclosure>;
  const key=<section className="v7-atlas-layer-key" aria-label="Key"><h3 className="v7-eyebrow">Key</h3>{legend}</section>;
  const typed=onTyped&&<>
    <Switch label={'Typed links'+(typedLinks.length?' · '+typedLinks.length:'')} checked={typedOn&&typedLinks.length>0}
      disabled={!typedLinks.length} onChange={onTyped}/>
    {!typedLinks.length&&<p className="v7-meta">No typed links between these concepts yet.</p>}
    {typedOn&&typedLinks.length>0&&<ul className="v7-atlas-key v7-atlas-typed-key" aria-label="Typed links">
      {TYPED_LINK_KINDS.filter(kind=>counts.get(kind)).map(kind=><li key={kind}>
        <svg viewBox="0 0 28 12" className="v7-atlas-typed-mark" aria-hidden="true"><path d="M2 6h24" style={{stroke:'var('+TYPED_LINK_STYLE[kind].token+')',
          strokeDasharray:TYPED_LINK_STYLE[kind].dash.join(' ')||undefined}}/></svg>
        {TYPED_LINK_STYLE[kind].label}<small>{counts.get(kind)}</small></li>)}
      {typedLinks.some(link=>link.proposed)&&<li className="v7-atlas-typed-proposed">Fainter lines are proposed, not yet approved.</li>}
    </ul>}
  </>;
  return <Sheet open={open} onClose={onClose} title="Layers" containFocus className={beta?'v7-atlas-layer-sheet':undefined}>
    {beta?<div className="v7-atlas-layer-options">
      <section>
        <h3 className="v7-eyebrow">Map type</h3>
        <div className="v7-atlas-layer-tiles" role="radiogroup" aria-label="Map type">{layers.map(({value,label},index)=>
          <button key={value} type="button" ref={node=>{tileButtons.current[index]=node;}} role="radio" data-v7-state="row"
            aria-checked={view===value} tabIndex={view===value?0:-1} onClick={()=>{onView(value);onClose();}}
            onKeyDown={event=>{const next=moveRovingFocus(event,tileButtons.current);if(next!==null)onView(layers[next].value);}}>
            <span><LayerPreview layer={value}/></span>{label}
          </button>)}</div>
      </section>
      <section><h3 className="v7-eyebrow">Show</h3>
        <Segmented label="Show concepts" options={showOptions} value={showOptions.find(value=>value.toLowerCase()===filter)??'All'}
          onChange={value=>onFilter(value.toLowerCase() as AtlasFilter)}/>
      </section>
      <section><h3 className="v7-eyebrow">Kind</h3>
        <div className="v7-atlas-row" role="group" aria-label="Concept kind">{commonKinds.map(([value,label])=>
          <Chip key={value} selected={kind===value} onClick={()=>onKind(value)}>{label}</Chip>)}</div>
      </section>
      <div className="v7-atlas-stale"><Switch label="Only stale concepts" checked={stale} onChange={onStale}/>
        <p className="v7-meta">Not revisited for 30 days</p>
      </div>
      {key}
      <Disclosure label="More map options">
        <div className="v7-atlas-layer-options">
          {navigation}{jump}
          <section><h3 className="v7-eyebrow">Study state</h3>{studyState}</section>
          <section><h3 className="v7-eyebrow">Other concept kinds</h3>
            <div className="v7-atlas-row">{KINDS.filter(value=>!commonKinds.some(([common])=>common===value)).map(value=>
              <Chip key={value} selected={kind===value} onClick={()=>onKind(value)}>{labelOf(value)}</Chip>)}</div>
          </section>
          {typed}
        </div>
      </Disclosure>
    </div>:
    <div className="v7-atlas-layer-options">
      <p className="v7-eyebrow">Map type</p>
      <div className="v7-atlas-layer-tiles">{layers.filter(layer=>layer.enabled).map(({value,label,icon:Icon})=>
        <button key={value} type="button" aria-pressed={view===value} onClick={()=>{onView(value);onClose();}}><Icon aria-hidden="true"/>{label}</button>)}</div>
      {navigation}
      <p className="v7-eyebrow">Study state</p>
      {studyState}{jump}
      <p className="v7-eyebrow">Show</p>
      <div className="v7-atlas-row">{(['all','uncertain','gaps','certified'] as const).map(value=>
        <Chip key={value} selected={filter===value} onClick={()=>onFilter(value)}>{value[0].toUpperCase()+value.slice(1)}</Chip>)}</div>
      <p className="v7-eyebrow">Kind</p>
      <div className="v7-atlas-row">{['any',...KINDS].map(value=>
        <Chip key={value} selected={kind===value} onClick={()=>onKind(value)}>{value[0].toUpperCase()+value.slice(1)}</Chip>)}</div>
      <Switch label="Only stale concepts" checked={stale} onChange={onStale}/>
      {typed}{key}
    </div>}
  </Sheet>;
}

export function AtlasLayerContent({view,model}: {view:Exclude<AtlasLayer,'map'>;model?:AtlasReadModel}) {
  const label = (id: string) => model?.model.facts.concepts.find(concept=>concept.id===id)?.name ?? 'Concept';
  const bridges=view==='bridges'?usedBridges(model):[];
  return <section className="v7-atlas-list" aria-label={view==='themes'?'Themes':'Bridges'}>
    {view==='themes'&&!model?.themes.length&&<p className="v7-atlas-meta">No themes in your Atlas yet.</p>}
    {view==='bridges'&&!bridges.length&&<p className="v7-atlas-meta">No practiced bridges in your Atlas yet.</p>}
    {view==='themes'
      ? model?.themes.map(theme=><Disclosure key={theme.id} label={theme.name}>
          <ul>{theme.instances.map(id=><li key={id}><Link to={'/atlas?id='+encodeURIComponent(id)}>{label(id)}</Link>
            {model?.facets[id]?.[0]&&<ProficiencyValue value={model.facets[id][0]}/>}</li>)}</ul>
        </Disclosure>)
      : bridges.map(bridge=>
          <div key={bridge.from+'/'+bridge.to} className="v7-atlas-bridge" data-thick={bridge.strength.thick}>
            <Disclosure label={<>{label(bridge.from)} ↔ {label(bridge.to)} <small>{bridge.strength.u} uses · {bridge.strength.o} opportunities</small></>}>
              <p>{label(bridge.from)} was used successfully without a prompt in {bridge.strength.u} of {bridge.strength.o} opportunities.</p>
              <p>Estimated strength {bridge.strength.mean.toFixed(2)} · {bridge.strength.thick?'thick':'thin'} link</p>
            </Disclosure>
          </div>)}
  </section>;
}
