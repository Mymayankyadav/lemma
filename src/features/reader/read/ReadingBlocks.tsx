import {Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Link} from 'react-router';
import DOMPurify from 'dompurify';
import katex from 'katex';
import type {ReaderAsset, ReaderBlock, ReaderInline} from '../../../reader/doc';
import {safeLink} from '../../../reader/doc/paths';
import type {ReaderFigure} from '../../../data/reader';
import {useMathOverflow} from '../../../ui/useMathOverflow';
import {
  equationRowAnchor, locationTarget, resolveTarget, type ReadingBlocksContent, type ReadingReferences,
} from '../shared/readingContent';
import {safeBookSvg} from '../shared/readingAssets';
import {sectionPath, type ReadingLayer} from '../shared/readingModel';
import {ReaderFigure as InteractiveFigure} from '../../../reader/figures';
import ReaderReferenceLink from '../tools/ReaderReferenceLink';
import type {OpenReaderPeek} from '../tools/ReaderReferencePeek';
import {isFlagOn} from '../../../flags';
import {canObserveBrowserPeekState} from '../../../platform/browser';
import {useStudyLookupAvailable} from '../../mini/studyLookup';
import {doiLinks, doiUrl} from './doi';
import '../../../ui/math.css';
import 'katex/dist/katex.min.css';

type DoiMode = 'off' | 'placeholder' | 'linked';

function useDoiMode(): DoiMode {
  if (useStudyLookupAvailable()) return 'linked';
  // The placeholder's text node stays selected when the host enables its href.
  return isFlagOn('miniBrowser') && canObserveBrowserPeekState() ? 'placeholder' : 'off';
}

type Context = {
  book: string;
  content: ReadingBlocksContent;
  references: ReadingReferences;
  primary: boolean;
  showFigures: boolean;
  layer: ReadingLayer;
  onReference?: OpenReaderPeek;
  doiMode: DoiMode;
};

function MathText({tex, display, macros}: {
  tex: string; display?: boolean; macros: ReadingBlocksContent['macros'];
}) {
  const root = useRef<HTMLSpanElement>(null);
  const html = useMemo(() => katex.renderToString(tex, {
    displayMode: display, output: 'htmlAndMathml', throwOnError: false,
    strict: 'ignore', trust: false, macros: {...macros}, maxExpand: 1200, maxSize: 40,
  }), [tex, display, macros]);
  useMathOverflow(root, html);
  return <span ref={root} className={display ? 'lemma-math' : 'lemma-math lemma-tex-inline reader-inline-math'}
    dangerouslySetInnerHTML={{__html: html}}/>;
}

function MathML({source, display}: {source: string; display?: boolean}) {
  const html = useMemo(() => DOMPurify.sanitize(source, {
    USE_PROFILES: {mathMl: true}, FORBID_TAGS: ['annotation-xml'], FORBID_ATTR: ['href', 'id', 'style'],
  }), [source]);
  return <span className="reader-mathml" data-display-math={display || undefined} tabIndex={display ? 0 : undefined}
    data-math-scroll={display ? '' : undefined} dangerouslySetInnerHTML={{__html: html}}/>;
}

function externalReadingLink(href: string | undefined, text: ReactNode) {
  return <a href={href} target={href ? '_blank' : undefined} rel={href ? 'noopener noreferrer' : undefined}>{text}</a>;
}

function withDoiLinks(text: string, mode: DoiMode) {
  if (mode === 'off') return text;
  const links = doiLinks(text);
  if (!links.length) return text;
  let last = 0;
  return <>{links.map(({index, label, url}) => {
    const before = text.slice(last, index);
    last = index + label.length;
    return <Fragment key={index}>{before}{externalReadingLink(mode === 'linked' ? url : undefined, label)}</Fragment>;
  })}{text.slice(last)}</>;
}

function Inline({values, context}: {values: ReaderInline[]; context: Context}) {
  return values.map((value, index) => {
    let node: ReactNode;
    switch (value.type) {
      case 'text': node = withDoiLinks(value.text, context.doiMode); break;
      case 'code': node = <code>{value.text}</code>; break;
      case 'math': node = <MathText tex={value.tex} macros={context.content.macros} display={value.display}/>; break;
      case 'mathml': node = <MathML source={value.mathml} display={value.display}/>; break;
      case 'emphasis': node = <em><Inline values={value.content} context={context}/></em>; break;
      case 'strong': node = <strong><Inline values={value.content} context={context}/></strong>; break;
      case 'link': {
        const text = <Inline values={value.content} context={{...context, doiMode: 'off'}}/>;
        const external = /^(?:https?:|mailto:)/i.test(value.href);
        const doi = !external && context.doiMode !== 'off' && doiUrl(value.href);
        const local = context.content.localReferences && resolveTarget(context.content.localReferences.names, value.href);
        const reference = local ?? resolveTarget(context.references.names, value.href);
        node = reference ? <ReaderReferenceLink book={context.book} target={reference} layer={local ? context.layer : 'original'}
          onReference={context.onReference}>{text}</ReaderReferenceLink> :
          external ? externalReadingLink(value.href, text) :
          doi ? externalReadingLink(context.doiMode === 'linked' ? doi : undefined, text) : <Inline values={value.content} context={context}/>;
        break;
      }
      case 'reference': {
        const localRefs = context.content.localReferences;
        const local = localRefs && ((value.target && locationTarget(localRefs.sections, value.target)) ??
          resolveTarget(localRefs.names, value.key));
        const target = local ?? (!localRefs && value.target ? locationTarget(context.references.sections, value.target) : undefined) ??
          resolveTarget(context.references.names, value.key);
        const label = value.style === 'footnote' ? 'Footnote ' + value.text : undefined;
        const external = !target && context.doiMode !== 'off' && doiUrl(value.key);
        const body = value.content ? <Inline values={value.content} context={target || external ? {...context, doiMode: 'off'} : context}/> :
          !target && !external ? withDoiLinks(value.text, context.doiMode) : value.text;
        const text = target ? value.style === 'footnote'
          ? <Link to={sectionPath(context.book, target, local ? context.layer : 'original')} aria-label={label}>{body}</Link>
          : <ReaderReferenceLink book={context.book} target={target} layer={local ? context.layer : 'original'}
            onReference={context.onReference}>{body}</ReaderReferenceLink> : external ? externalReadingLink(context.doiMode === 'linked' ? external : undefined, body) : body;
        node = value.style === 'footnote' ? <sup>{text}</sup> : text;
        break;
      }
    }
    return <Fragment key={index}>{node}</Fragment>;
  });
}

function Figure({entry}: {entry: ReaderFigure}) {
  return <div className="reader-interactive">
    <InteractiveFigure spec={entry.spec}/>
    {entry.caption && <p className="reader-caption">{entry.caption}</p>}
  </div>;
}

const imageTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml',
};

const PdfFigure = lazy(() => import('./PdfOriginal'));

function ArchivePdf({asset, alt}: {asset: ReaderAsset; alt: string}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([Uint8Array.from(asset.bytes)], {type: 'application/pdf'}));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset]);
  const loadUrl = useCallback(async () => url, [url]);
  return url ? <Suspense fallback={<p className="reader-support" role="status">Opening PDF figure…</p>}>
    <PdfFigure loadUrl={loadUrl} page={1} label={alt || 'Embedded PDF figure'}/>
  </Suspense> : null;
}

function ArchiveImage({asset, path, alt}: {asset: ReaderAsset; path: string; alt: string}) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const type = asset.mediaType?.toLowerCase() || imageTypes[path.split('.').at(-1)?.toLowerCase() ?? ''];
    if (!Object.values(imageTypes).includes(type)) return;
    const contents = type === 'image/svg+xml' ? safeBookSvg(asset.bytes) : Uint8Array.from(asset.bytes);
    if (!contents) return;
    const url = URL.createObjectURL(new Blob([contents], {type}));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [asset, path]);
  return src ? <img src={src} alt={alt} loading="lazy"/> : null;
}

function Equation({block, context}: {block: Extract<ReaderBlock, {type: 'equation'}>; context: Context}) {
  const {macros} = context.content;
  const number = (value: string) => value.startsWith('(') ? value : '(' + value + ')';
  return <div className="reader-equation">
    <div className="reader-equation-formula">
      {block.tex ? <MathText tex={block.tex} macros={macros} display/> :
        block.mathml ? <MathML source={block.mathml}/> : block.text}
    </div>
    {block.rows?.some(row => row.number || row.label) ? <div className="reader-equation-numbers">
      {block.rows.map((row, i) => <span key={i} className="reader-equation-number"
        tabIndex={context.primary ? -1 : undefined} data-reader-anchor={context.primary ? equationRowAnchor(block.id, i) : undefined}>
        {row.number ? number(row.number) : null}
      </span>)}
    </div> : block.number ? <span className="reader-equation-number">{number(block.number)}</span> : null}
  </div>;
}

function showBlock(block: ReaderBlock, context: Context): ReactNode {
  switch (block.type) {
    case 'heading':
      return <h2><Inline values={block.content} context={context}/></h2>;
    case 'paragraph':
      return <p className="reader-paragraph"><Inline values={block.content} context={context}/></p>;
    case 'theorem':
      return <div className="reader-theorem">
        <p className="reader-theorem-label">{[block.name ?? block.kind, block.number, block.title].filter(Boolean).join(' ')}</p>
        <BlockList blocks={block.blocks} context={context} nested/>
      </div>;
    case 'proof':
      return <details className="reader-proof">
        <summary>{block.title ? 'Proof · ' + block.title : 'Proof'}</summary>
        <BlockList blocks={block.blocks} context={context} nested/>
      </details>;
    case 'equation':
      return <Equation block={block} context={context}/>;
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return <Tag className="reader-list" start={block.ordered ? block.start : undefined}>
        {block.items.map((item, i) => <li key={i}><BlockList blocks={item} context={context} nested/></li>)}
      </Tag>;
    }
    case 'quote':
      return <blockquote className="reader-quote"><BlockList blocks={block.blocks} context={context} nested/></blockquote>;
    case 'code':
      return <pre className="reader-code" tabIndex={0}><code>{block.text}</code></pre>;
    case 'figure': {
      const images = block.images ?? (block.image ? [block.image] : []);
      return <figure className="reader-illustration">
        {images.map((path, index) => {
          const asset = context.content.assets[path];
          const alt = path === block.image ? block.alt ?? '' : '';
          if (asset) return asset.mediaType?.toLowerCase() === 'application/pdf' || (!asset.mediaType && /\.pdf$/i.test(path))
            ? <ArchivePdf key={index} asset={asset} alt={alt}/>
            : <ArchiveImage key={index} asset={asset} path={path} alt={alt}/>;
          const remote = safeLink(path);
          return remote && /^https?:\/\//i.test(remote)
            ? <img key={index} src={remote} alt={alt} loading="lazy" referrerPolicy="no-referrer"/> : null;
        })}
        {block.body && <p className="reader-paragraph"><Inline values={block.body} context={context}/></p>}
        {block.blocks && <BlockList blocks={block.blocks} context={context} nested/>}
        <figcaption>{block.number ? 'Figure ' + block.number + ' · ' : ''}<Inline values={block.caption} context={context}/></figcaption>
      </figure>;
    }
    case 'table': {
      const header = block.headerRows ?? 0;
      const renderRow = (row: ReaderInline[][], head: boolean, i: number) => {
        const Cell = head ? 'th' : 'td';
        return <tr key={i}>{row.map((cell, j) => <Cell key={j} scope={head ? 'col' : undefined}><Inline values={cell} context={context}/></Cell>)}</tr>;
      };
      return <div className="reader-table" tabIndex={0} role="region" aria-label="Table"><table>
        {!!block.caption?.length && <caption className="reader-caption"><Inline values={block.caption} context={context}/></caption>}
        {header > 0 && <thead>{block.rows.slice(0, header).map((row, i) => renderRow(row, true, i))}</thead>}
        <tbody>{block.rows.slice(header).map((row, i) => renderRow(row, false, i))}</tbody>
      </table></div>;
    }
    case 'footnote':
      return <div className="reader-footnote" role="note" aria-label={'Footnote ' + block.number}>
        <span>{block.number}.</span> <BlockList blocks={block.blocks} context={context} nested/>
      </div>;
  }
}

function BlockList({blocks, context, nested = false}: {blocks: readonly ReaderBlock[]; context: Context; nested?: boolean}) {
  return blocks.map(block => {
    const figures = context.showFigures ? context.content.figures.get(block.id) ?? [] : [];
    return <div key={block.id} className="reader-block"
      data-reader-mark-page={block.page}
      data-reader-block={context.primary && !nested ? block.id : undefined}
      data-reader-anchor={context.primary ? block.id : undefined}
      tabIndex={context.primary ? -1 : undefined}>
      {showBlock(block, context)}
      {figures.map(figure => <Figure key={figure.id} entry={figure}/>)}
    </div>;
  });
}

export function ReadingHeading({book, content, references, onReference}: {
  book: string; content: ReadingBlocksContent; references: ReadingReferences; onReference?: OpenReaderPeek;
}) {
  const first = content.blocks[0];
  const doiMode = useDoiMode();
  return first?.type === 'heading' ? <Inline values={first.content}
    context={{book, content, references, primary: true, showFigures: true, layer: 'original', onReference, doiMode}}/> : null;
}

export function ReadingBlocks({book, content, references, primary = true, showFigures = primary, omitHeading = false, layer = 'original', onReference}: {
  book: string; content: ReadingBlocksContent; references: ReadingReferences; primary?: boolean; showFigures?: boolean; omitHeading?: boolean; layer?: ReadingLayer; onReference?: OpenReaderPeek;
}) {
  const doiMode = useDoiMode();
  const heading = omitHeading && content.blocks[0]?.type === 'heading' ? content.blocks[0] : undefined;
  const blocks = heading ? content.blocks.slice(1) : content.blocks;
  return <>
    {showFigures && heading && content.figures.get(heading.id)?.map(figure =>
      <div key={figure.id} data-reader-block={primary ? figure.id : undefined}><Figure entry={figure}/></div>)}
    <BlockList blocks={blocks} context={{book, content, references, primary, showFigures, layer, onReference, doiMode}}/>
    {showFigures && content.unplacedFigures.map(figure => <div key={figure.id} data-reader-block={primary ? figure.id : undefined}
      data-reader-anchor={primary ? figure.id : undefined} tabIndex={primary ? -1 : undefined}>
      <Figure entry={figure}/>
    </div>)}
  </>;
}
