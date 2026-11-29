import {useSurfaceBeta} from '../../app/surfaceBeta';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Picker} from './Picker';
import {moveRovingFocus} from './RadioGroup';

/** V11 (v7 UX audit r3): whether every option's label fits its segment at the current width and text size. */
export function useSegmentsFit(ref: { current: HTMLElement | null }, key: string, measureUnwrapped = false): boolean {
  const [fit, setFit] = useState(true);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    // The label's own width (it may use the button's padding), against the button's: overlapping text is what matters.
    const range = typeof document.createRange === "function" ? document.createRange() : null;
    const probe = measureUnwrapped ? document.createElement("span") : null;
    if (probe) {
      probe.ariaHidden = "true";
      probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;white-space:pre;width:max-content";
    }
    const textWidth = (button: HTMLElement) => {
      // Measure the same single line in both layouts. A range over already-wrapped text
      // can report that it fits, unwrap the control and resize it again on the next frame.
      if (probe) {
        probe.textContent = button.textContent;
        button.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      }
      if (!range) return button.scrollWidth;
      range.selectNodeContents(button);
      return range.getBoundingClientRect?.().width ?? button.scrollWidth;
    };
    const check = () => {
      // Not laid out yet (a closed sheet): keep the last answer instead of reading zero widths.
      if (!box.isConnected || box.clientWidth === 0) return;
      setFit([...box.querySelectorAll<HTMLElement>("button")].every((button) => textWidth(button) <= button.clientWidth - 2));
    };
    check();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(box);
    void document.fonts?.ready.then(check).catch(() => undefined);
    return () => observer?.disconnect();
  }, [ref, key, measureUnwrapped]);
  return fit;
}
export function Segmented({
  label,
  options,
  value,
  onChange,
  tabs = false,
  disabled = false,
  panelId,
  measureUnwrapped = false,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  tabs?: boolean;
  disabled?: boolean;
  panelId?: string;
  measureUnwrapped?: boolean;
}) {
 const uiBeta=useSurfaceBeta();
  const tabSemantics=tabs&&!!panelId;
  const foundations = uiBeta;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const indicator = useRef<HTMLSpanElement>(null);
  // V11: labels never overlap. When they do not fit (large text, a narrow phone), a choice of more than three becomes
  // the kit's Picker menu and up to three wrap onto two lines. A hidden copy keeps measuring, so it switches back.
  const box = useRef<HTMLDivElement>(null), [mode, setMode] = useState("segments");
  // The measured element moves when the mode flips, so the key includes the mode and the observer follows it.
  const optionsKey = options.join("\u0000");
  const fit = useSegmentsFit(box, optionsKey + "|" + mode, measureUnwrapped), menu = !tabs && !fit && options.length > 3;
  const selectedIndex = options.indexOf(value);
  useEffect(() => setMode(menu ? "menu" : "segments"), [menu]);
  useLayoutEffect(() => {
    const track = box.current;
    const thumb = indicator.current;
    const selected = refs.current[selectedIndex];
    if (!track || !thumb || !selected) return;
    let frame = 0;
    function update() {
      if (!selected || !thumb || !selected.offsetWidth) return;
      const top = tabs ? selected.offsetTop + selected.offsetHeight - thumb.offsetHeight : selected.offsetTop;
      thumb.style.setProperty("--v7-indicator-left", `${selected.offsetLeft}px`);
      thumb.style.setProperty("--v7-indicator-top", `${top}px`);
      thumb.style.setProperty("--v7-indicator-width", `${selected.offsetWidth}px`);
      thumb.style.setProperty("--v7-indicator-height", `${selected.offsetHeight}px`);
      if (!thumb.hasAttribute("data-ready") && !frame) {
        frame = requestAnimationFrame(() => { thumb.setAttribute("data-ready", ""); });
      }
    }
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(track);
    refs.current.slice(0, options.length).forEach(option => { if (option) observer?.observe(option); });
    return () => {
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [foundations, menu, options.length, optionsKey, selectedIndex, tabs]);
  const control = (measure: boolean) => (
    <div
      ref={measure && (!tabs || foundations) ? box : undefined}
      className={(tabs ? "v7-tabs" : "v7-segmented") + (measure && menu ? " v7-segmented-measure" : "")}
      role={measure && menu ? undefined : tabSemantics ? "tablist" : "radiogroup"}
      aria-label={measure && menu ? undefined : label}
      aria-hidden={measure && menu ? true : undefined}
      inert={measure && menu ? true : undefined}
      data-wrap={!tabs && !fit && !menu ? "" : undefined}
    >
      {foundations && !menu && selectedIndex >= 0 && <span ref={indicator} className="v7-selection-indicator" aria-hidden="true" />}
      {options.map((option, index) => (
        <button
          type="button"
          key={option}
          ref={(el) => {
            refs.current[index] = el;
          }}
          disabled={disabled}
          data-v7-state="tab"
          role={tabSemantics ? "tab" : "radio"}
          id={tabSemantics ? `${panelId}-tab-${index}` : undefined}
          aria-controls={tabSemantics ? panelId : undefined}
          aria-selected={tabSemantics ? option === value : undefined}
          aria-checked={tabSemantics ? undefined : option === value}
          tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const next = moveRovingFocus(event, refs.current);
            if (next !== null && options[next] !== value) onChange(options[next]);
          }}
        >
          {option}
        </button>
      ))}
    </div>
  );
  if (!menu) return control(true);
  return <div className="v7-segmented-menu">{control(true)}<Picker label={label} value={value} options={options} onChange={onChange} disabled={disabled} /></div>;
}
