import {motionReduced} from './effects';
import {durations,easings} from './motion';

const stepMotion = new WeakMap<HTMLDialogElement, () => void>();

function clearCopyIdentity(copy: HTMLElement) {
  copy.querySelectorAll('dialog, [data-surface-role="S4"], [data-layer-exit], [data-v7-step-exit]').forEach(el => el.remove());
  for (const element of [copy,...copy.querySelectorAll('[id], [autofocus], [name]')]) {
    element.removeAttribute('id'); element.removeAttribute('autofocus'); element.removeAttribute('name');
  }
}

function activeBody(dialog: HTMLDialogElement) {
  return dialog.querySelector<HTMLElement>(':scope > [data-current-step] > .v7-sheet-body, :scope:not([data-choice-step]) > .v7-sheet-body');
}

/** Capture the leaving pixels before React replaces a step. Measure the destination after its header and footer commit. */
export function prepareSheetStep(dialog: HTMLDialogElement, direction: 1 | -1) {
  if (!dialog.hasAttribute('data-sheet-motion') || typeof dialog.animate !== 'function') return;
  const leaving = activeBody(dialog);
  if (!leaving) return;
  const height = dialog.offsetHeight;
  const {offsetTop,offsetHeight,scrollTop} = leaving;
  const copy = leaving.cloneNode(true) as HTMLElement;
  clearCopyIdentity(copy);
  copy.inert = true;
  copy.setAttribute('aria-hidden','true');
  copy.dataset.v7StepExit = '';
  Object.assign(copy.style,{top:offsetTop+'px',height:offsetHeight+'px'});
  return () => {
    stepMotion.get(dialog)?.();
    const frames: Animation[] = [];
    const frame = requestAnimationFrame(() => {
      if (!dialog.open || !dialog.isConnected) return finish();
      const entering = activeBody(dialog);
      if (!entering) return finish();
      const next = dialog.offsetHeight;
      const reduced = motionReduced();
      const easing = 'cubic-bezier('+easings.standard.join(',')+')';
      if (!reduced && height !== next) frames.push(dialog.animate([
        {height:height+'px',maxHeight:height+'px'},{height:next+'px',maxHeight:next+'px'},
      ],{duration:durations.base*1000,easing}));
      const duration = (reduced?durations.reduced:durations.quick)*1000;
      const incoming = reduced?{opacity:0}:{opacity:0,translate:direction*8+'px 0'};
      const outgoing = reduced?{opacity:0}:{opacity:0,translate:-direction*8+'px 0'};
      const resting = reduced?{opacity:1}:{opacity:1,translate:'0 0'};
      dialog.append(copy);copy.scrollTop = scrollTop;
      frames.push(entering.animate([incoming,resting],{duration,easing}));
      frames.push(copy.animate([resting,outgoing],{duration,easing,fill:'forwards'}));
      void Promise.allSettled(frames.map(animation=>animation.finished)).then(finish);
    });
    function finish() {
      cancelAnimationFrame(frame);
      copy.remove();
      frames.forEach(animation=>animation.cancel());
      if (stepMotion.get(dialog)===finish) stepMotion.delete(dialog);
    }
    stepMotion.set(dialog,finish);
  };
}

const exiting = new WeakMap<Document, () => void>();
export function finishSheetExit(doc: Document): boolean {
  const finish = exiting.get(doc);
  finish?.();
  return !!finish;
}

/** React may remove the editor immediately. Retain only its inert, inaccessible pixels for the exit. */
export function retainSheetExit(dialog: HTMLDialogElement) {
  const doc = dialog.ownerDocument;
  finishSheetExit(doc);
  finishChoiceExit(doc);
  const reduced = motionReduced();
  if ((reduced && !doc.documentElement.hasAttribute('data-ui-foundations')) || !dialog.open || !dialog.isConnected) return;
  const box = dialog.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const timeoutMs=(reduced?durations.reduced:durations.dismissMax)*1000;
  const curtain = doc.createElement('div');
  curtain.className = 'v7-layer-exit';
  curtain.setAttribute('data-layer-exit', '');
  curtain.setAttribute('aria-hidden', 'true');
  curtain.addEventListener('pointerdown', event => event.preventDefault());
  curtain.addEventListener('click', event => {event.stopPropagation(); event.preventDefault();});
  // A manual popover can cover the remaining parent dialog but never takes modal focus.
  const native = dialog.hasAttribute('data-v7-lifted') && typeof curtain.showPopover === 'function';
  if (native) curtain.popover = 'manual';
  const panel = doc.createElement('div');
  panel.className = dialog.className + ' v7-exiting-panel';
  panel.inert = true;
  const copy = dialog.cloneNode(true) as HTMLDialogElement;
  clearCopyIdentity(copy);
  panel.append(...Array.from(copy.childNodes));
  Object.assign(panel.style, {left: box.left+'px', top: box.top+'px', width: box.width+'px', height: box.height+'px'});
  if (dialog.hasAttribute('data-v7-lifted')) {
    panel.setAttribute('data-v7-lifted','');
    curtain.dataset.child = '';
  }
  panel.toggleAttribute('data-choice-step',dialog.hasAttribute('data-choice-step'));
  const distance = dialog.style.getPropertyValue('--v7-release-distance');
  if (distance) {
    curtain.dataset.release = '';
    curtain.style.setProperty('--v7-release-distance',distance);
    curtain.style.setProperty('--v7-release-duration',dialog.style.getPropertyValue('--v7-release-duration'));
    curtain.style.setProperty('--v7-pull-scrim',dialog.style.getPropertyValue('--v7-pull-scrim'));
  }
  curtain.append(panel);
  doc.body.append(curtain);
  if (native) curtain.showPopover();
  const fade = reduced && typeof curtain.animate === 'function'
    ? curtain.animate([{opacity:1},{opacity:0}],{duration:timeoutMs,fill:'forwards'}) : undefined;
  const timer = window.setTimeout(finish, timeoutMs);
  function finish() {
    window.clearTimeout(timer);
    curtain.remove();
    fade?.cancel();
    exiting.delete(doc);
  }
  exiting.set(doc, finish);
  panel.addEventListener('animationend', event => { if (event.target === panel) finish(); });
}

const fadingChoices = new WeakMap<Document, () => void>();
export function finishChoiceExit(doc: Document) { fadingChoices.get(doc)?.(); }
export function retainChoiceExit(panel: HTMLElement) {
  const doc = panel.ownerDocument;
  if (motionReduced() || !panel.isConnected) return;
  const box = panel.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const timeoutMs=durations.dismissMax*1000;
  const copy = panel.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-surface-role'); copy.removeAttribute('data-layer-active'); copy.removeAttribute('role');
  copy.removeAttribute('id'); copy.removeAttribute('tabindex');
  copy.querySelectorAll('[id],[autofocus],[name]').forEach(el => {el.removeAttribute('id');el.removeAttribute('autofocus');el.removeAttribute('name');});
  copy.setAttribute('aria-hidden','true');
  copy.inert = true;
  copy.dataset.choiceExit = '';
  Object.assign(copy.style, {left:box.left+'px',top:box.top+'px',bottom:'auto',width:box.width+'px',height:box.height+'px'});
  const native = typeof copy.showPopover === 'function';
  if (native) copy.popover='manual';
  doc.body.append(copy);
  if (native) copy.showPopover();
  const timeout = setTimeout(finish,timeoutMs);
  function finish() {
    clearTimeout(timeout); copy.remove(); fadingChoices.delete(doc);
  }
  fadingChoices.set(doc,finish);
  copy.addEventListener('animationend', event=>{if(event.target===copy)finish();});
}
