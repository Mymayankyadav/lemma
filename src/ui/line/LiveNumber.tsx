import {partMotion} from './motion';

export type LiveNumberProps = {
  text: string;
  spoken: string;
  tone: 'brick' | 'leaf';
  more?: 0 | 1 | 2 | 3;
  onOpen: () => void;
};

export function LiveNumber({text, spoken, tone, more = 0, onOpen}: LiveNumberProps) {
  return <button type="button" data-part="live-number" data-colour={tone} className="ln-live" aria-label={spoken} onClick={onOpen}>
    <span className="ln-live-dot" aria-hidden="true"/>
    <span key={text} aria-hidden="true" style={{animation: partMotion('sign.goes', 'ln-live-number')}}>{text}</span>
    {more > 0 && <span className="ln-live-more" aria-hidden="true">
      {Array.from({length: more}, (_, i) => <span key={i}/>)}
    </span>}
  </button>;
}
