import {createRoot} from 'react-dom/client'
import {Canvas} from '../../../../src/features/widgets/Canvas'
import {moneyView} from '../../../../src/data/widgets/money'
import type {MoneyReading} from '../../../../src/data/money/measures/project'

const root=createRoot(document.getElementById('host')!)
export function render(reading: MoneyReading) {
  const {text,data}=moneyView(reading)
  root.render(<section aria-label={text}>{data ?
    <Canvas data={data} layout={{version:1,root:{kind:'plot',field:'cash'}}}/> :
    <p role="status">{text}</p>}</section>)
}
