import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {useLocation, useNavigate, useSearchParams} from 'react-router';
import {cardCaptureDraft} from '../capture/webDraft';

export function useNewCardEditor() {
  const {pathname, key} = useLocation();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [manual, setManual] = useState(false);
  const draft = useMemo(() => pathname === '/cards' ? cardCaptureDraft(params) : undefined, [pathname, params]);
  const activeVisit = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeVisit.current = key;
    return () => {activeVisit.current = null;};
  }, [key]);
  const open = useCallback(() => setManual(true), []);
  const close = useCallback(() => {
    setManual(false);
    if (!draft) return;
    const next = new URLSearchParams(params);
    for (const field of ['new', 'front', 'back', 'source', 'title']) next.delete(field);
    setParams(next, {replace: true});
  }, [draft, params, setParams]);
  function showCreated(noteNo: number) {
    if (activeVisit.current !== key) return;
    setManual(false);
    void navigate('/cards/' + noteNo, {replace: !!draft});
  }
  return {visible: manual || !!draft, draft, key: draft ? key : 'manual', open, close, showCreated};
}
