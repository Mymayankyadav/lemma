import {useId, useLayoutEffect, useRef, type ReactNode} from 'react';
import {X} from 'lucide-react';

export default function ReaderDialog({title, onClose, children}: {title: string; onClose: () => void; children: ReactNode}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll: true});
    };
  }, []);
  return <dialog ref={ref} className="reader-dialog" data-reader-scroll aria-labelledby={id}
    onCancel={event => {event.preventDefault(); onClose();}}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header data-reader-scroll-heading><h2 id={id}>{title}</h2><button type="button" className="reader-icon" onClick={onClose} aria-label={'Close ' + title.toLowerCase()}>
      <X size={19} aria-hidden="true"/>
    </button></header>
    <div className="reader-dialog-body">{children}</div>
  </dialog>;
}
