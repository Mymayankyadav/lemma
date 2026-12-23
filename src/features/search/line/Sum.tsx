import {Chips} from './Panel';
import type {SearchAnswer} from '../answers';

export function copyNumber(answer:SearchAnswer) {
  return answer.title.match(/^[+−-]?[\d,.]+(?:E[+−-]?\d+)?/)?.[0] ?? answer.title;
}
export function Sum({query,answer,write}:{query:string;answer:SearchAnswer;write:(value:string) => void}) {
  const expression = query.replace(/\b\d{4,}\b/g,digits => Number(digits).toLocaleString('en'));
  return <div className="ln-write-scroll ln-write-sum">
    <div><output>{answer.title}</output><span>{expression}</span></div>
    <h2>It also knows</h2>
    <Chips values={['5 km in miles','days until 12 jan','15 * 24']} write={write}/>
  </div>;
}
