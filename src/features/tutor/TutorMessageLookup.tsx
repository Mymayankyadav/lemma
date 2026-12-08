import {useRef, useState} from 'react';
import {Search} from 'lucide-react';
import {Button, Field, Sheet} from '../../ui/v7/components';
import {STUDY_LOOKUP_LIMIT, useStudyLookupAvailable, studyLookupQuery, studyLookupUrl} from '../mini/studyLookup';
import './tutor-browser.css';

export function TutorMessageLookup({text}: {text: string}) {
  const [query, setQuery] = useState<string | null>(null);
  const search = useRef<HTMLAnchorElement>(null);
  if (!useStudyLookupAvailable() || !text.trim()) return null;

  return <>
    <Button variant="ghost" small data-tutor-message-lookup="" aria-haspopup="dialog"
      onMouseDown={event => event.preventDefault()} onClick={event => {
        const message = event.currentTarget.closest('[data-tutor-lookup-source]');
        const selection = message?.ownerDocument.getSelection();
        const inMessage = selection?.rangeCount && message?.contains(selection.getRangeAt(0).commonAncestorContainer);
        setQuery(studyLookupQuery((inMessage && selection.toString().trim()) || text));
      }}><Search aria-hidden="true"/>Look it up</Button>
    {query !== null && <Sheet open title="Look it up" onClose={() => setQuery(null)}>
      <form className="tutor-browser-lookup" onSubmit={event => {event.preventDefault(); search.current?.click();}}>
        <Field label="Search terms" value={query} maxLength={STUDY_LOOKUP_LIMIT} autoFocus
          onChange={event => setQuery(event.currentTarget.value)}/>
        <a ref={search} className="v7-button v7-primary" data-v7-state="button" aria-disabled={!query.trim() || undefined}
          href={query.trim() ? studyLookupUrl(query) : undefined} target="_blank" rel="noopener noreferrer"
          onClick={event => {
            if (!query.trim()) event.preventDefault();
            else if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) setQuery(null);
          }}>Search web</a>
      </form>
    </Sheet>}
  </>;
}
