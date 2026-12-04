# analyze.py: cross-device, cross-theme summary of capture.mjs measurements (UI audit tooling)
# usage: python3 analyze.py <out-dir>...   (e.g. out-night out-day) -> prints tables, writes summary.json next to each
import collections
import json
import os
from pathlib import Path
import statistics as st
import sys
def med(xs):
    xs = [x for x in xs if x is not None]
    return round(st.median(xs), 2) if xs else None
ORDER = ['phone-xs','phone-s','phone-p','phone-xl','phone-l','phone-xl-l','tablet-s-p','tablet-s-l','ipad-mini-p','ipad-mini-l','ipad-p','ipad-l','ipad-pro-p','ipad-pro-l','desktop']
def summarize(D):
    S = {k: v for k, v in D.items() if v.get('metrics')}
    m = lambda k: [v['metrics'][k] for v in S.values()]
    heading_ring = [k for k, v in S.items() if (v['metrics'].get('focus') or {}).get('focusVisible') and (v['metrics']['focus'].get('outline') or v['metrics']['focus'].get('boxShadow')) and v['metrics']['focus']['el'].split('.')[0].split('#')[0] in ('h1', 'h2', 'main')]
    ctl_ring_on_open = [k for k, v in S.items() if (v['metrics'].get('focus') or {}).get('focusVisible') and v['metrics']['focus']['el'].split('.')[0].split('#')[0] in ('button', 'input', 'textarea', 'a')]
    tx = [v['metrics']['text'] for v in S.values()]
    lay = [v['metrics']['layers'] for v in S.values()]
    tg = [v['metrics']['targets'] for v in S.values()]
    worst = collections.Counter()
    for v in S.values():
        for w in v['metrics']['text']['worst']: worst[(w['fg'], w['bg'], w['ratio'])] += 1
    small = collections.Counter()
    for v in S.values():
        for s in v['metrics']['targets']['samples']: small[f"{s['sel']} {s['w']}x{s['h']}"] += 1
    endc = [(k, v['endClear']['clearance']) for k, v in S.items() if v.get('endClear') and v['endClear'].get('clearance') is not None and v['endClear']['clearance'] < 8]
    r = dict(
        scenes=len(D), measured=len(S),
        errors=[k for k, v in D.items() if v.get('error')],
        stepsFailed={k: v['stepsFailed'] for k, v in D.items() if v.get('stepsFailed')},
        consoleErrors={k: v['consoleErrors'] for k, v in D.items() if v.get('consoleErrors')},
        headingRing=len(heading_ring), headingRingPct=round(100 * len(heading_ring) / max(1, len(S))), headingRingScenes=heading_ring,
        controlRingOnOpen=ctl_ring_on_open,
        pinkScenes=sum(1 for v in S.values() if v['metrics']['pinkEdgeCount'] > 0),
        overflowX=[(k, v['metrics'].get('overflowOffenders', [])[:2]) for k, v in S.items() if v['metrics']['overflowX']],
        targetsScenes=sum(1 for t in tg if t['under44']), targetsUnder44=sum(t['under44'] for t in tg), targetsUnder32=sum(t['under32'] for t in tg),
        smallTop=small.most_common(10),
        textCount=sum(t['count'] for t in tx), textFail=sum(t['fail'] for t in tx), textFailScenes=sum(1 for t in tx if t['fail']),
        textMedian=med([t['median'] for t in tx]), textTiny=sum(t['tiny'] for t in tx),
        worstCombos=[[a, b, c, n] for (a, b, c), n in worst.most_common(10)],
        surfaceMedian=med([l['medianSurface'] for l in lay]), borderMedian=med([l['medianBorder'] for l in lay]), weakLayers=sum(l['weakSeparation'] for l in lay),
        pageBg=collections.Counter(v['metrics']['pageBg'] for v in S.values()).most_common(3),
        endClearFails=endc,
        nearMissScenes=sum(1 for v in S.values() if v['metrics']['alignment']['nearMisses']),
        clippedScenes=[(k, v['metrics']['clipped'][:2]) for k, v in S.items() if v['metrics']['clipped']],
        typeSizesMedian=med([len(t['sizes']) for t in tx]), typeSizesMax=max([len(t['sizes']) for t in tx] or [0]),
        radiiMedian=med([len(v['metrics']['radii']) for v in S.values()]), shadowsMedian=med(m('shadowCount')),
        fonts=collections.Counter(f for v in S.values() for f in v['metrics']['fonts']).most_common(8),
    )
    return r

def analyze(out):
    reports = sorted((out / 'audit').glob('*.json'),
                     key=lambda f: ORDER.index(f.stem) if f.stem in ORDER else len(ORDER))
    if not reports:
        raise ValueError(f'No capture reports in {out}/audit')
    result = {report.stem: summarize(json.loads(report.read_text())) for report in reports}
    (out / 'summary.json').write_text(json.dumps(result, indent=2))
    return result

def label(out):
    if out.parent.name == 'profiles':
        return out.parent.parent.name + '/' + out.name
    return out.name

def main(argv):
    if not argv:
        raise SystemExit('Usage: python3 analyze.py <audit-output-directory>...')
    allres = {label(out): analyze(out) for out in map(Path, argv)}
    if 'AUDIT_OUT' in os.environ:
        (Path(os.environ['AUDIT_OUT']) / 'summary.json').write_text(json.dumps(allres, indent=2))
    cols = ['measured','headingRingPct','pinkScenes','targetsScenes','targetsUnder44','targetsUnder32','textFail','textCount','textMedian','textTiny','surfaceMedian','borderMedian','nearMissScenes','typeSizesMedian','typeSizesMax']
    for theme, res in allres.items():
        print('\n##', theme)
        print('dev'.ljust(12), ' '.join(c[:10].rjust(10) for c in cols))
        for dev, r in res.items():
            print(dev.ljust(12), ' '.join(str(r[c]).rjust(10) for c in cols))
        for dev, r in res.items():
            extra = []
            if r['errors']: extra.append('errors ' + str(r['errors'][:5]))
            if r['stepsFailed']: extra.append('stepsFailed ' + str(list(r['stepsFailed'].items())[:4]))
            if r['overflowX']: extra.append('overflowX ' + str(r['overflowX'][:3]))
            if r['endClearFails']: extra.append('endClear<8 ' + str(r['endClearFails'][:6]))
            if extra: print(' ', dev, ' | '.join(extra))

if __name__ == '__main__':
    main(sys.argv[1:])
