import {useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode} from 'react';
import {useSettings} from '../../../data/hooks';
import {applyAppearance} from '../../../styles/appearance';
import {loadShellFonts} from '../../../app/shellFonts';
import {isFlagOn} from '../../../flags';
import {Banner, SnackbarProvider} from '../../../ui/v8';
import {useOnline} from '../../../ui/v7/savedCopy';
import {readerLayout, READER_WIDE_WIDTH} from '../shared/readingModel';
import '../../../ui/v7/tokens.css';
import './reader.css';

const media = () => window.matchMedia('(min-width: ' + READER_WIDE_WIDTH + 'px)');
function listenWidth(notify: () => void) {
  const query = media();
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}
export function useReaderLayout() {
  return useSyncExternalStore(listenWidth, () => readerLayout(media().matches ? READER_WIDE_WIDTH : 0), () => 'phone' as const);
}

function readAppearanceKey() {
  const root = document.documentElement;
  return [root.dataset.theme, root.dataset.colourTheme, root.dataset.contrast, root.hasAttribute('data-v7-beta')].join('|');
}
function watchTheme(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-colour-theme', 'data-contrast', 'data-v7-beta'],
  });
  return () => observer.disconnect();
}

export default function ReaderFrame({children}: {children: ReactNode}) {
  const v8 = isFlagOn('v8Look');
  const offline = !useOnline();
  const [theme, family, contrast, beta] = useSyncExternalStore(watchTheme, readAppearanceKey, () => 'graph|||').split('|');
  const settings = useSettings();
  const mode = settings.data?.ui?.mode, familyPreference = settings.data?.ui?.family;
  useEffect(() => {
    if (mode) applyAppearance({mode, family: familyPreference ?? 'warm'});
  }, [mode, familyPreference]);
  useLayoutEffect(() => { loadShellFonts(true); }, []);
  return <div className="reader-frame" data-v7="" data-theme={theme || 'graph'} data-colour-theme={family || undefined}
    data-contrast={contrast || undefined} data-v7-beta={beta === 'true' ? '' : undefined} data-reader-offline={v8 && offline || undefined}>
    {v8 ? <SnackbarProvider>
      {offline && <Banner kind="offline" title="You’re offline" detail="Saved reading is available. Sync and Claude need a connection."/>}
      {children}
    </SnackbarProvider> : children}
  </div>;
}
