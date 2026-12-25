import {GroupEditor} from './GroupStep'
import type {PlanNode, PlanRevision, PlanWait} from '../../contracts'
import {Bindings, Count, Port, Ports, Predicate, reference, Select, Source} from './Fields'
import {choices, condition, rows} from './outline'

const policies = ['pause', 'fail'] as const
const ways = ['continue', 'pause', 'fail'] as const
type Props = {plan: PlanRevision; node: PlanNode; set: (value: PlanNode) => void}

export function StepEditor({plan, node, set}: Props) {
  const available = choices(plan, node)
  const agents = plan.resources.filter(r => r.kind === 'agent').map(r => r.alias)
  const files = plan.resources.filter(r => ['file', 'workspace'].includes(r.kind)).map(r => r.alias)
  const refs = (kind: PlanNode['kind']) => rows(plan.root).filter(n => n.kind === kind).map(n => n.node_id)
  const timeout = 'timeout_ms' in node && <>
    <Count label="Timeout (ms)" value={node.timeout_ms} set={timeout_ms => set({...node, timeout_ms})}/>
    <Select label="On timeout" value={node.on_timeout} options={node.kind === 'wait' ? ways : policies}
      set={on_timeout => {
        if (node.kind === 'wait') set({...node, on_timeout})
        else if (on_timeout !== 'continue') set({...node, on_timeout})
      }}/>
  </>
  switch (node.kind) {
    case 'group': return <GroupEditor node={node} set={set}/>
    case 'start': return <p>Edit the start policy under Trigger.</p>
    case 'branch': return <Predicate choices={available} value={node.predicate} set={predicate => set({...node, predicate})}/>
    case 'repeat': {
      const rule = node.rule
      const seed = rule.kind === 'while' && available.find(c => reference(c.source) === reference(rule.predicate.left))
      const feedback = node.body.nodes.flatMap(child => {
        if (child.kind === 'parallel') return child.assignments.map(a => ({id: a.assignment_id, port: a.output}))
        const ports = child.kind === 'group' ? [{name:'pages',value_type:'table',unit:'none'} as const] :
          child.kind === 'transform' ? [child.output] :
          child.kind === 'observe' || child.kind === 'consult' ? child.outputs : []
        return ports.map(port => ({id: child.node_id, port}))
      }).filter(item => seed && item.port.unit === seed.unit && item.port.value_type === seed.value_type)
      return <>
        <Select label="Repeat mode" value={rule.kind} options={['fixed', 'while'] as const}
          set={kind => set({...node, rule: kind === 'fixed' ? {kind, count: 1} : {kind, predicate: condition(available)}})}/>
        {rule.kind === 'fixed' ?
          <Count label="Passes" value={rule.count} set={count => set({...node, rule: {...rule, count}})}/> :
          <>
            <Predicate choices={available} value={rule.predicate}
              set={predicate => set({...node, rule: {kind: 'while', predicate}})}/>
            <label>Next pass value
              <select value={rule.next_left ? reference(rule.next_left) : ''} onChange={e => {
                const item = feedback[Number(e.target.selectedIndex) - 1]
                set({...node, rule: {kind: 'while', predicate: rule.predicate, ...(item &&
                  {next_left: {kind: 'output' as const, node_id: item.id, port: item.port.name}})}})
              }}>
                <option value="">Reuse starting value</option>
                {feedback.map(({id, port}) => <option key={id + ':' + port.name}>{id + ' · ' + port.name}</option>)}
              </select>
            </label>
          </>}
        <Count label="Maximum passes" value={node.max_passes} set={max_passes => set({...node, max_passes})}/>
        <Count label="Loop deadline (ms)" value={node.deadline_ms} set={deadline_ms => set({...node, deadline_ms})}/>
        <Count label="Interval (ms)" value={node.interval_ms} set={interval_ms => set({...node, interval_ms})}/>
        <Select label="On limit" options={ways} value={node.on_limit} set={on_limit => set({...node, on_limit})}/>
      </>
    }
    case 'wait': {
      const target = !['time', 'owner'].includes(node.signal)
      const options = plan.resources.filter(r => r.kind !== 'tab_group').filter(r => node.signal === 'agent' ? r.kind === 'agent' :
        node.signal === 'page_ready' ? r.kind === 'tab' : r.kind !== 'agent')
      return <>
        <Select label="Wait for" value={node.signal} options={['time','value_change','page_ready','resource','owner','agent'] as const}
          set={(signal: PlanWait['signal']) => {
            const {alias, ...rest} = node
            set({...rest, signal, ...(!['time', 'owner'].includes(signal) && {alias: alias ?? 'missing'})})
          }}/>
        {target && <Select label="Wait target" value={node.alias ?? ''} options={options.map(r => r.alias)}
          set={alias => set({...node, alias})}/>}
        {timeout}
      </>
    }
    case 'observe': return <>
      <Select label="Operation" value={node.effect} options={['read', 'capture'] as const}
        set={effect => set({...node, effect, retries: 0})}/>
      <Select label="Resource" value={node.alias} options={plan.resources.filter(r => r.kind !== 'agent' && r.kind !== 'tab_group').map(r => r.alias)}
        set={alias => {
          const target = plan.resources.find(r => r.alias === alias)
          set({...node, alias, outputs: target?.ports.length ? target.ports : node.outputs})
        }}/>
      <Ports label="Output" value={node.outputs} set={outputs => set({...node, outputs})}/>
      {node.effect === 'read' &&
        <Count label="Read retries" value={node.retries} set={retries => set({...node, retries})}/>}
    </>
    case 'transform': return <>
      <Select label="Transform" value={node.operation} options={['map_fields','combine','filter','format_document'] as const}
        set={operation => set({...node, operation, output: {...node.output, unit: 'none', value_type:
          operation === 'map_fields' ? 'record' : operation === 'filter' ? 'table' : operation === 'combine' ? 'text' : 'document'}})}/>
      <Bindings value={node.inputs} choices={available} set={inputs => set({...node, inputs})}/>
      <Port label="Output" value={node.output} set={output => set({...node, output})}/>
    </>
    case 'consult': return <>
      <Select label="Agent" value={node.alias} options={agents} set={alias => set({...node, alias})}/>
      <Bindings value={node.inputs} choices={available} set={inputs => set({...node, inputs})}/>
      <Ports label="Output" value={node.outputs} set={outputs => set({...node, outputs})}/>
      {timeout}
    </>
    case 'parallel': return <>
      {node.assignments.map((a, i) => {
        const patch = (next: typeof a) => set({...node, assignments: node.assignments.map((old, j) => i === j ? next : old)})
        return <fieldset key={a.assignment_id}><legend>Read only · {a.assignment_id}</legend>
          <Select label="Agent" value={a.alias} options={agents} set={alias => patch({...a, alias})}/>
          <Bindings value={a.inputs} choices={available} set={inputs => patch({...a, inputs})}/>
          <Port label="Output" value={a.output} set={output => patch({...a, output})}/>
          <Count label="Assignment timeout (ms)" value={a.timeout_ms} set={timeout_ms => patch({...a, timeout_ms})}/>
        </fieldset>
      })}
      {timeout}
    </>
    case 'stage':
    case 'write': return <>
      <Select label="Destination" value={node.alias} options={files} set={alias => set({...node, alias})}/>
      <Count label="Expected version" value={node.expected_version}
        set={expected_version => set({...node, expected_version})}/>
      {node.kind === 'stage' ?
        <Source label="Document" value={node.document} choices={available.filter(v => v.value_type === 'document')}
          set={v => set({...node, document: v.source})}/> : <>
          <Select label="Staged by" value={node.staged_by} options={refs('stage')}
            set={staged_by => set({...node, staged_by})}/>
          <Select label="Approved by" value={node.approved_by} options={refs('request_approval')}
            set={approved_by => set({...node, approved_by})}/>
        </>}
    </>
    case 'request_approval': return <>
      <Select label="Staged by" value={node.staged_by} options={refs('stage')} set={staged_by => set({...node, staged_by})}/>
      <Select label="On denial" value={node.on_denied} options={policies} set={on_denied => set({...node, on_denied})}/>
      {timeout}
    </>
    case 'notify': return <Source label="Message" value={node.message} choices={available.filter(v => v.value_type === 'text')}
      set={v => set({...node, message: v.source})}/>
    case 'end': return <Bindings choices={available} value={node.outputs} set={outputs => set({...node, outputs})}/>
  }
}
