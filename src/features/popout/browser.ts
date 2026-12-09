import {isFlagOn} from '../../flags';
import {authGeneration} from '../../data/authBoundary';
import {isIPadBrowser} from '../../platform/ipad';
import {isNative} from '../../platform/native';

type PictureInPicture = {requestWindow(options: {width: number; height: number}): Promise<Window>};
type WorkArea = Pick<Screen, 'availWidth' | 'availHeight'> & {availLeft: number; availTop: number};
type ScreenDetails = {currentScreen: WorkArea; screens: readonly WorkArea[]};
type BrowserWindow = Window & {
  documentPictureInPicture?: PictureInPicture;
  getScreenDetails?: () => Promise<ScreenDetails>;
};

export function popOutEnabled() {
  return typeof window !== 'undefined' && isFlagOn('popOut') && !isNative();
}

export function canOpenBeside(win: Window) {
  return typeof win.open === 'function' && !isIPadBrowser(win.navigator)
    && !/Android|iPhone|iPod|Mobile/i.test(win.navigator.userAgent);
}

export function canPopOut(win: BrowserWindow) {
  return typeof win.documentPictureInPicture?.requestWindow === 'function' || typeof win.open === 'function';
}

export async function openPopOut(win: BrowserWindow): Promise<Window | null> {
  const dimensions = {width: 480, height: 660};
  const pip = win.documentPictureInPicture;
  if (typeof pip?.requestWindow === 'function') {
    try {return await pip.requestWindow(dimensions);}
    catch {/* The browser can disallow PiP for this document. Try its popup. */}
  }
  return openBlank(win, 'popup,width=' + dimensions.width + ',height=' + dimensions.height);
}

function openBlank(win: Window, features: string) {
  if (typeof win.open !== 'function') return null;
  let child: Window | null = null;
  try {
    child = win.open('about:blank', '_blank', features);
    // Keep a handle for placement and the live view. No child needs access to its opener.
    if (child) child.opener = null;
    return child;
  } catch {
    child?.close();
    return null;
  }
}

export function externalLink(event: Pick<MouseEvent, 'target' | 'defaultPrevented' | 'button' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  origin: string, nestedOnly = false) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const node = event.target as Node | null;
  const element = node?.nodeType === 1 ? node as Element : node?.parentElement;
  const link = element?.closest('a[href]');
  if (!link || link.hasAttribute('download') || (nestedOnly && !link.parentElement?.closest('a[href]'))) return null;
  try {
    const url = new URL(link.getAttribute('href')!, link.baseURI);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== origin) return {link, url};
  } catch {/* Leave an invalid link to the browser. */}
  return null;
}

function placeBeside(win: Window, popup: Window, {currentScreen, screens}: ScreenDetails) {
  const rightOfScreen = currentScreen.availLeft + currentScreen.availWidth;
  const screen = screens.find(item => item !== currentScreen && item.availLeft >= rightOfScreen)
    ?? screens.find(item => item !== currentScreen) ?? currentScreen;
  const rightEdge = screen.availLeft + screen.availWidth;
  const right = win.screenX + win.outerWidth + 12;
  const leftSpace = win.screenX - screen.availLeft - 12;
  const rightSpace = rightEdge - right;
  const width = Math.min(screen.availWidth, 760, screen === currentScreen ? Math.max(480, leftSpace, rightSpace) : 760);
  const height = Math.min(screen.availHeight, 760);
  const nextTo = rightSpace >= width || rightSpace >= leftSpace ? right : win.screenX - width - 12;
  const x = Math.min(rightEdge - width, Math.max(screen.availLeft, screen === currentScreen ? nextTo : screen.availLeft));
  const y = Math.min(screen.availTop + screen.availHeight - height, Math.max(screen.availTop, win.screenY));
  popup.resizeTo(width, height);
  popup.moveTo(x, y);
}

/** Called by the activating click so the popup keeps the gesture across the screen-permission request. */
export function openBeside(win: BrowserWindow, url: URL, link?: Element, stillCurrent = () => true): boolean {
  const source: BrowserWindow = link?.ownerDocument.defaultView ?? win;
  if (!canOpenBeside(source) || url.origin === win.location.origin || !['https:', 'http:'].includes(url.protocol)) return false;
  // Opening the blank window consumes activation. Start the browser's permission
  // request first, then keep that same click available to create the popup.
  let screens: Promise<ScreenDetails | null> | undefined;
  if (typeof source.getScreenDetails === 'function') {
    try {screens = source.getScreenDetails().catch(() => null);}
    catch {/* Unsupported or disallowed in this context. */}
  }
  const popup = openBlank(source, 'popup');
  if (!popup) return false;
  const policy = link?.getAttribute('referrerpolicy');
  const relation = link?.getAttribute('rel');
  const navigate = () => {
    if (popup.closed) return;
    if (!stillCurrent()) {popup.close(); return;}
    try {
      // Use an anchor to retain the activated link's referrer policy.
      const destination = popup.document.createElement('a');
      destination.href = url.href;
      if (policy !== null && policy !== undefined) destination.setAttribute('referrerpolicy', policy);
      if (relation !== null && relation !== undefined) destination.rel = relation;
      popup.document.body.append(destination);
      destination.click();
    } catch {/* The user already navigated or closed the blank window. */}
  };
  if (!screens) navigate();
  else void screens.then(details => {
    try {
      if (details && !popup.closed && stillCurrent()) placeBeside(source, popup, details);
    } catch {/* Placement restrictions leave the ordinary window. */}
    navigate();
  });
  return true;
}

/** The Reader and floating documents can sit outside V7Shell's event tree. */
export function watchOpenBeside(doc: Document, workspace: Window) {
  const click = (event: MouseEvent) => {
    if (!popOutEnabled()) return;
    const target = externalLink(event, workspace.location.origin);
    if (!target) return;
    const generation = authGeneration();
    if (openBeside(workspace, target.url, target.link, () => generation === authGeneration())) event.preventDefault();
  };
  doc.addEventListener('click', click);
  return () => doc.removeEventListener('click', click);
}
