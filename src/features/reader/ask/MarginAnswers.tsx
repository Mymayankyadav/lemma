import {useLayoutEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {MessageSquareText, Pin} from 'lucide-react';
import {Sheet} from '../../../ui/v8';
import type {ReadingLayer, ReadingSection} from '../shared/readingModel';
import {findMarkQuote} from '../tools/markAnchors';
import {indexMarkSurface, surfacePageBounds, surfaceQuoteRange} from '../tools/markSurfaces';
import {passageSelector, quotedRange} from './anchors';
import {PassageAnswer, useAnswerPageTargets, type PassageAnswerContext} from './AskPanel';
import {normaliseQuote, passageKey, type Passage, type PassageTurn} from './model';
import type {PassageAsk} from './usePassageAsk';
import './v8Ask.css';

type Thread = {key: string; passage: Passage; turns: PassageTurn[]};
type LocatedThread = Thread & {top: number};
type Props = PassageAnswerContext & {
  ask: PassageAsk;
  layer?: ReadingLayer;
  activePassage?: Passage | null;
  answerRequest?: {passage: Passage; id: number} | null;
  onFollowUp: (passage: Passage) => void;
};

const activeHighlightName = 'reader-v8-active-passage';
const answerHighlightName = 'reader-v8-answer-passage';
const marginGap = 12;
const markerHeight = 48;

export function MarginAnswers({ask, layer, activePassage, answerRequest, onFollowUp, ...context}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLElement>(null);
  const marker = useRef<HTMLButtonElement>(null);
  const handledRequest = useRef<number | undefined>(undefined);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const threads = useMemo(() => Array.from(ask.threads, ([key, {passage, turns}]) => ({
    key, passage, turns: turns.filter(turn => turn.state !== 'cancelled'),
  })).filter(thread => thread.turns.length && (!layer || thread.passage.layer === layer)), [ask.threads, layer]);
  const locations = usePassageLocations(root, threads, activePassage, context.section, layer);
  const located = useMemo(() => threads.flatMap(thread => {
    const top = locations.get(thread.key);
    return top === undefined ? [] : [{...thread, top}];
  }).sort((left, right) => left.top - right.top), [threads, locations]);
  const turns = located.flatMap(thread => thread.turns);
  const {pages} = useAnswerPageTargets(context, turns);
  const opened = located.find(thread => thread.key === openKey);
  const close = () => setOpenKey(null);
  const edit = (change: Parameters<PassageAnswerContext['edit']>[0]) => {close(); context.edit(change);};
  const followUp = (passage: Passage) => {close(); onFollowUp(passage);};

  useLayoutEffect(() => {
    if (!answerRequest || handledRequest.current === answerRequest.id) return;
    const key = passageKey(answerRequest.passage);
    if (!located.some(thread => thread.key === key)) return;
    handledRequest.current = answerRequest.id;
    const control = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button[data-answer-key]') ?? [])
      .find(element => element.dataset.answerKey === key);
    if (control && !window.matchMedia('(min-width: 900px)').matches) {
      marker.current = control;
      control.scrollIntoView?.({block: 'center', inline: 'nearest'});
      setOpenKey(key);
    } else {
      Array.from(column.current?.querySelectorAll<HTMLElement>('[data-answer-key]') ?? [])
        .find(element => element.dataset.answerKey === key)?.scrollIntoView?.({block: 'center'});
    }
  }, [answerRequest, located]);

  useLayoutEffect(() => {
    const aside = column.current;
    if (!aside || !located.length) return;
    const cards = Array.from(aside.children) as HTMLElement[];
    function position() {
      let nextTop = 0;
      for (const [index, card] of cards.entries()) {
        const top = Math.max(nextTop, located[index].top);
        card.style.marginBlockStart = `${top - nextTop}px`;
        nextTop = top + card.offsetHeight + marginGap;
      }
    }
    position();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    cards.forEach(card => resize?.observe(card));
    return () => resize?.disconnect();
  }, [located]);

  function answers(thread: Thread, inSheet = false) {
    return <>
      <div className="reader-v8-quote">
        <p><Pin size={14} aria-hidden="true"/> {anchorLabel(context.section, thread.passage)}</p>
        <blockquote>{thread.passage.anchor.exact}</blockquote>
      </div>
      {thread.turns.map(turn => <PassageAnswer key={turn.id} {...context} turn={turn} passage={thread.passage}
        pageTargets={pages.data} onFollowUp={followUp} edit={edit} onCitation={inSheet ? close : undefined}/>)}
    </>;
  }

  return <div className="reader-v8-margin" ref={root} data-reader-mark-ignore="" data-reader-passage-ignore="">
    <div className="reader-v8-margin-markers">
      {markerPositions(located).map(({thread, top}) => {
        const count = thread.turns.filter(turn => turn.answer !== null).length;
        const description = count === 0 ? 'Pending question' : `${count} passage ${count === 1 ? 'answer' : 'answers'}`;
        return <button key={thread.key} type="button" className="v8-control reader-v8-answer-marker"
          data-answer-key={thread.key}
          style={{top}} aria-label={`${description}: ${thread.passage.anchor.exact}`} aria-haspopup="dialog"
          onClick={event => {
            marker.current = event.currentTarget;
            setOpenKey(thread.key);
          }}>
          <span aria-hidden="true"><MessageSquareText size={15}/>{count > 0 && count}</span>
        </button>;
      })}
    </div>
    <aside className="reader-v8-margin-column" ref={column} aria-label="Margin answers" hidden={!located.length}>
      {located.map(thread => <section key={thread.key} className="reader-v8-margin-note" data-answer-key={thread.key}>
        {answers(thread)}
      </section>)}
    </aside>
    <div className="reader-v8-answer-sheet">
      <Sheet open={!!opened} title="Passage answer" initialDetent="half" onClose={close} cancelLabel="Back to reading"
        returnTarget={() => marker.current}>
        {opened && <div className="reader-v8-margin-note">{answers(opened, true)}</div>}
      </Sheet>
    </div>
  </div>;
}

function anchorLabel(section: ReadingSection, passage: Passage) {
  const label = section.label && (section.label.startsWith('§') || !/^\d/.test(section.label) ? section.label : '§' + section.label);
  return [label ?? section.title, passage.anchor.page ? `p. ${passage.anchor.page}` : null].filter(Boolean).join(' · ');
}

function markerPositions(threads: LocatedThread[]) {
  let nextTop = 0;
  return threads.map(thread => {
    const top = Math.max(nextTop, thread.top - markerHeight / 4);
    nextTop = top + markerHeight;
    return {thread, top};
  });
}

function usePassageLocations(
  root: RefObject<HTMLDivElement | null>, threads: Thread[], active: Passage | null | undefined,
  section: ReadingSection, layer: ReadingLayer | undefined,
) {
  const [locations, setLocations] = useState(() => new Map<string, number>());
  const title = section.title;
  useLayoutEffect(() => {
    const margin = root.current;
    const layout = margin?.parentElement;
    const win = layout?.ownerDocument.defaultView;
    if (!margin || !layout || !win) return;
    const content = Array.from(layout.children).filter(child => child !== margin && !child.matches('dialog'));
    const registry = globalThis.CSS?.highlights;
    const highlightNames = [activeHighlightName, answerHighlightName];
    const highlight = typeof Highlight === 'function' ? highlightNames.map(() => new Highlight()) : [];
    let renderedRanges: Range[][] = [];
    let frame = 0;
    let mounted = true;

    function paint(ranges: Range[][]) {
      highlightNames.forEach((name, index) => {
        const previous = renderedRanges[index] ?? [];
        const incoming = ranges[index] ?? [];
        if (!registry || !highlight[index] || (!previous.length && !incoming.length)) return;
        const collection = registry.get(name) ?? highlight[index];
        previous.forEach(range => collection.delete(range));
        incoming.forEach(range => collection.add(range));
        if (collection.size) registry.set(name, collection);
        else registry.delete(name);
      });
      renderedRanges = ranges;
    }

    function measure() {
      frame = 0;
      if (!mounted) return;
      const panes = Array.from(layout!.querySelectorAll<HTMLElement>(passageSelector))
        .filter(pane => !margin!.contains(pane));
      const heading = layout!.querySelector<HTMLElement>('.reader-section-heading h1');
      const layoutTop = layout!.getBoundingClientRect().top;
      const next = new Map<string, number>();
      const answeredRanges: Range[] = [];
      for (const thread of threads) {
        const range = visiblePassageRange(panes, thread.passage, layer, title, heading);
        if (!range) continue;
        const top = firstLine(range)?.top;
        if (top === undefined) continue;
        next.set(thread.key, Math.max(0, Math.round(top - layoutTop)));
        if (thread.turns.some(turn => turn.answer !== null)) answeredRanges.push(range);
      }
      const activeRange = active && visiblePassageRange(panes, active, layer, title, heading);
      paint([activeRange ? [activeRange] : [], answeredRanges]);
      setLocations(previous => previous.size === next.size &&
        Array.from(next).every(([key, top]) => previous.get(key) === top) ? previous : next);
    }
    function schedule() {
      if (!frame) frame = win!.requestAnimationFrame(measure);
    }

    measure();
    if (!threads.length && !active) return;
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(layout);
    content.forEach(element => resize?.observe(element));
    const changes = new MutationObserver(schedule);
    changes.observe(layout, {childList: true});
    for (const element of content) changes.observe(element, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['open', 'hidden', 'class', 'style', 'data-reader-page', 'data-reader-passage'],
    });
    win.addEventListener('resize', schedule);
    const fonts = layout.ownerDocument.fonts;
    void fonts?.ready.then(() => {if (mounted) schedule();}).catch(() => undefined);
    fonts?.addEventListener?.('loadingdone', schedule);
    return () => {
      mounted = false;
      win.cancelAnimationFrame(frame);
      resize?.disconnect();
      changes.disconnect();
      win.removeEventListener('resize', schedule);
      fonts?.removeEventListener?.('loadingdone', schedule);
      paint([]);
    };
  }, [root, threads, active, title, layer]);
  return locations;
}

function firstLine(range: Range) {
  return Array.from(range.getClientRects?.() ?? []).find(rect => rect.width > 0 && rect.height > 0);
}

function visiblePassageRange(
  panes: HTMLElement[], passage: Passage, layer: ReadingLayer | undefined, title: string, heading: HTMLElement | null,
) {
  if (layer && passage.layer !== layer) return null;
  for (const pane of panes) {
    if (pane.dataset.readerPassage !== passage.layer) continue;
    const range = quotedRange(pane, passage.anchor) ?? legacyAskRange(pane, passage);
    if (range && firstLine(range)) return range;
  }
  const {anchor} = passage;
  if (!heading || anchor.start !== undefined || anchor.end !== undefined || anchor.prefix || anchor.suffix ||
    anchor.exact !== normaliseQuote(title)) return null;
  const range = heading.ownerDocument.createRange();
  range.selectNodeContents(heading);
  return range;
}

/** Earlier Ask turns could use the matching Marks anchor and its text offsets. */
function legacyAskRange(pane: HTMLElement, {layer, anchor}: Passage) {
  const panePage = Number(pane.dataset.readerPage) || undefined;
  const surface = indexMarkSurface(pane, layer, pane.matches('.textLayer') ? panePage : undefined);
  const pageBounds = anchor.page ? surfacePageBounds(surface, anchor.page) : undefined;
  if (anchor.page && !pageBounds && panePage !== anchor.page) return null;
  const start = pageBounds?.from ?? 0;
  const match = findMarkQuote(surface.text.slice(start, pageBounds?.to), anchor);
  return match.status === 'found' ? surfaceQuoteRange(surface, start + match.from, start + match.to, pageBounds ? anchor.page : undefined) : null;
}
