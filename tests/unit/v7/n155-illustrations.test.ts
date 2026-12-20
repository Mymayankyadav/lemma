import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';

// N155 · v7 UX audit r3, P2 and P3 (Owner decision E19): Round complete's own ∎ still and ending (IL6), and the rules for
// the set: live area (IL3, checked in the browser by tests/e2e/v7-n155-illustrations.spec.ts), accents (IL4), first
// viewport (IL5, also in the browser) and two sizes (IL7).
const source = readFileSync('src/ui/v7/Illustration.tsx', 'utf8');
const art = Object.fromEntries([...source.matchAll(/^ {2}(\w+): `([\s\S]*?)`,$/gm)].map(match => [match[1], match[2]]));
const css = readFileSync('src/ui/v7/illustration.css', 'utf8');
function files(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, found);
    else if (path.endsWith('.tsx')) found.push(path);
  }
  return found;
}

describe('IL6 · ✓ means nothing is waiting, ∎ means you finished something', () => {
  it('Round complete has its own still: Review\'s cards with a ∎ badge instead of a tick', () => {
    expect(art.round).toBeDefined();
    expect(art.round).toContain('<rect class="w" x="151" y="111" width="6" height="6" rx="1"/>');
    expect(art.round).not.toContain('l4 4 8-8');
    expect(art.round.replace(/<rect class="w"[^>]*>/, '')).toBe(art.review.replace(/<path class="w"[^>]*>/, ''));
    expect(css).toContain('.v7-il rect.w {fill:var(--v7-role-surface-page);}');
  });
  it('Review results use the 64 px kit mark', () => {
    expect(readFileSync('src/features/review-done/v7/RoundCompleteV7.tsx', 'utf8')).toContain('run?.progress.done?<ProofEnd large/>');
    expect(readFileSync('src/features/review/v7/review-hub.css', 'utf8')).toContain('.v7-rc .v7-proof-end-large {width:64px;height:64px;');
  });
});

describe('IL4 · accents', () => {
  it('a badge is always the brand accent; the subject colour stays on the object', () => {
    for (const name of ['calendar', 'review', 'inbox', 'tasks', 'round']) {
      expect(art[name].match(/<circle class="f" data-badge="" [^>]*r="13"/g), name).toHaveLength(1);
      expect(art[name], name).not.toMatch(/<circle class="f" cx/);
    }
    expect(css).toContain('.v7-il [data-badge] {fill:var(--v7-role-selection-fg);}');
  });
  it('all supplied subject strokes clear 3 : 1 on the disc without darkening individual hues', () => {
    expect(css).toContain('--v7-il-accent:var(--v7-subject,var(--v7-role-selection-fg));');
    expect(css).not.toContain('--v7-il-accent:color-mix');
    const tokens=JSON.parse(readFileSync('src/ui/v7/design-tokens.json','utf8'));
    const luminance=(hex:string)=>{
      const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      return .2126*r+.7152*g+.0722*b;
    };
    for(const mode of ['day','night'])for(const name of Object.keys(tokens.subjectPalette.familyAssignments)){
      const a=luminance(tokens.raw[mode]['subject.'+name].$value),b=luminance(tokens.raw[mode]['surface.muted'].$value);
      expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05),mode+' '+name).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('IL7 · two sizes', () => {
  it('every drawing is 160 px (a page\'s only empty state) or 120 px (inline); the defaults are 160', () => {
    const widths: string[] = [];
    for (const path of files('src/features')) {
      const text = readFileSync(path, 'utf8');
      for (const match of text.matchAll(/<(?:Illustration|LottieMoment)\b[^>]*?\bwidth=\{(\d+)\}/g)) widths.push(path + ' ' + match[1]);
      for (const match of text.matchAll(/<EmptyMoment\b[^>]*?\bart="[a-z]+"/g)) widths.push(path + ' 160');
    }
    expect(widths.length).toBeGreaterThan(3);
    for (const entry of widths) expect(['120', '160'], entry).toContain(entry.split(' ').at(-1));
    expect(source).toContain('export function Illustration({name, width = 160, className}');

    expect(readFileSync('src/ui/v7/EmptyMoment.tsx', 'utf8')).toMatch(/<Illustration name=\{art\} className="v7-empty-art"\/>/);
  });
});

describe('IL5 · empty states in the first viewport', () => {
  it('Progress shows one empty state in place of the hero, the chart and the stats when nothing was studied', () => {
    const progress = readFileSync('src/features/insights/v7/ProgressV7.tsx', 'utf8');
    expect(progress).toContain("tab==='overview'&&total<=0&&nothing");
    expect(progress).toContain("tab==='overview'&&total>0&&<>");
    expect(progress).toContain('<EmptyMoment art="progress" title="No study time yet"');
    expect(progress).toContain('summary.exactParts.length>0&&<HorizontalBars');
  });
  it('Calendar Day keeps its hour grid clear of the empty artwork', () => {
    expect(readFileSync('src/features/calendar/v7/V7CalendarDay.tsx', 'utf8')).toContain('<div className="v7-cal-day-stack"');
    const css=readFileSync('src/features/calendar/v7/calendar.css', 'utf8');
    expect(css).toContain('--v7-z-calendar-drag:4;');
    expect(css).not.toContain('.v7-cal-day-stack > .v7-cal-empty-state');
    expect(css).toContain('.v7-cal-slots > .v7-cal-empty-state {position:absolute;');
    expect(readFileSync('src/features/calendar/v7/DayGrid.tsx', 'utf8')).toContain('Tap a free time to add a block · or use Plan my day');
  });
});
