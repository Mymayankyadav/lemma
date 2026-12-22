import type {
  PlanBinding, PlanComparison, PlanPort, PlanPredicate, PlanSource, PlanType, PlanUnit,
} from '../../contracts'
import {Plus} from 'lucide-react'
import {Act} from './Look'
import {binding, port, title, type Choice} from './outline'

type Field<T> = {label: string; value: T; set: (value: T) => void}

export function Select<T extends string>({label, value, set, options, describe = title}:
  Field<T> & {options: readonly T[]; describe?: (item: T) => string}) {
  return <label>{label}<select value={value} onChange={event => set(event.target.value as T)}>
    {!options.includes(value) && <option value={value}>Choose {title(label).toLowerCase()}</option>}
    {options.map((item, i) => <option key={i} value={item}>{describe(item)}</option>)}
  </select></label>
}

export function Name({label, value, set, help, wrong}: Field<string> & {help?: string; wrong?: boolean}) {
  return <label>{label}<input type="text" maxLength={64} value={value} aria-describedby={help} aria-invalid={wrong || undefined}
    onChange={event => set(event.target.value.replaceAll(' ', '_'))}/></label>
}
export function Count({label, value, set}: Field<number>) {
  return <label>{label}<input type="number" min={0} step={1} value={value}
    onChange={event => set(Number(event.target.value))}/></label>
}

const types: PlanType[] = ['text', 'boolean', 'number', 'record', 'table', 'document', 'capture']
const units: PlanUnit[] = ['none', 'count', 'seconds', 'milliseconds', 'minutes', 'minor_inr', 'percent', 'meters', 'degrees']
export function Port({value, set, label}: Field<PlanPort>) {
  return <div className="workflow-fields">
    <Name label={label} value={value.name} set={name => set({...value, name})}/>
    <Select label="Type" value={value.value_type} options={types}
      set={value_type => set({...value, value_type, unit: 'none'})}/>
    {value.value_type === 'number' && <Select label="Unit" value={value.unit} options={units}
      set={unit => set({...value, unit})}/>}
  </div>
}

export function Ports({value, set, label}: Field<readonly PlanPort[]>) {
  return <>
    {value.map((p, i) => <div key={i} className="workflow-fields">
      <Port label={label + ' ' + (i + 1)} value={p} set={next => set(value.map((old, j) => j === i ? next : old))}/>
      <Act look="quiet" onClick={() => set(value.filter((_, j) => i !== j))}>Remove {label} {i + 1}</Act>
    </div>)}
    {value.length < 32 && <Act look="quiet" icon={Plus} onClick={() => set([...value, port('field' + (value.length + 1))])}>Add {label}</Act>}
  </>
}

export function reference(source: PlanSource) {
  if (source.kind === 'input') return 'Input · ' + source.port
  if (source.kind === 'iteration') return source.node_id + ' · pass index'
  return source.node_id + ' · ' + source.port
}

type SourceProps = {label: string; choices: Choice[]; value: PlanSource; set: (field: Choice) => void}
export function Source({label, choices, value, set}: SourceProps) {
  const current = choices.findIndex(c => reference(c.source) === reference(value))
  return <label>{label}<select value={current} onChange={event => {
    const option = choices[Number(event.target.value)]
    if (option) set(option)
  }}>
    {current === -1 && <option value={-1} disabled>Missing · {reference(value)}</option>}
    {choices.map((c, i) => <option key={i} value={i}>
      {reference(c.source)} ({c.value_type}{c.unit === 'none' ? '' : ' · ' + c.unit})
    </option>)}
  </select></label>
}

export function Bindings({value, set, choices}: Omit<Field<readonly PlanBinding[]>, 'label'> & {choices: Choice[]}) {
  return <>
    {value.map((field, i) => {
      const replace = (next: PlanBinding) => set(value.map((f, j) => i === j ? next : f))
      return <div key={i} className="workflow-fields">
        <Name label="Field" value={field.name} set={name => replace({...field, name})}/>
        <Source label="Source" choices={choices} value={field.source} set={next => replace(binding(next, field.name))}/>
        <Act look="quiet" onClick={() => set(value.filter((_, j) => j !== i))}>Remove field {i + 1}</Act>
      </div>
    })}
    {value.length < 32 && <Act look="quiet" icon={Plus} onClick={() =>
      set([...value, binding(choices[0], 'input' + (value.length + 1))])}>Add source field</Act>}
  </>
}

export function Predicate({value, set, choices}: Omit<Field<PlanPredicate>, 'label'> & {choices: Choice[]}) {
  const options = choices.filter(c => ['number', 'boolean', 'text'].includes(c.value_type))
  const left = options.find(c => reference(c.source) === reference(value.left))
  const right = options.filter(c => c.value_type === left?.value_type && c.unit === left?.unit)
  const labels: Record<PlanComparison, string> = {
    is_true: 'Is true', is_false: 'Is false', eq: 'Equals', ne: 'Does not equal',
    lt: 'Less than', le: 'At most', gt: 'Greater than', ge: 'At least',
  }
  const operations: PlanComparison[] = left?.value_type === 'number' ? ['lt', 'le', 'eq', 'ne', 'ge', 'gt'] :
    left?.value_type === 'boolean' ? ['is_true', 'is_false', 'eq', 'ne'] : ['eq', 'ne']
  function choose(compare: PlanComparison, first = value.left, second = value.right ?? right[0]?.source) {
    set({left: first, compare, on_unknown: value.on_unknown,
      ...(!['is_true', 'is_false'].includes(compare) && second && {right: second})})
  }
  return <fieldset><legend>Condition</legend>
    <Source label="Value" value={value.left} choices={options} set={c =>
      choose(c.value_type === 'boolean' ? 'is_true' : 'eq', c.source, c.source)}/>
    <Select label="Compare" value={value.compare} options={operations} describe={op => labels[op]} set={compare => choose(compare)}/>
    {!['is_true', 'is_false'].includes(value.compare) && <Source label="Against" choices={right}
      value={value.right ?? {kind: 'input', port: 'missing'}} set={c => set({...value, right: c.source})}/>}
    <Select label="If unknown" value={value.on_unknown} options={['pause', 'fail', 'otherwise'] as const}
      set={on_unknown => set({...value, on_unknown})}/>
  </fieldset>
}
