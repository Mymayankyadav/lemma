/**
 * Subject artwork (Lemma artwork, subject addenda): text-free plates for eight subjects. Every checkpoint gets one.
 * A checkpoint whose topic clearly matches a plate shows that plate; any other checkpoint gets a plate from its subject's
 * set, chosen pseudo-randomly but stably (the path's own shuffle, indexed by the checkpoint number), so a path's
 * checkpoints show different plates and a checkpoint always shows the same one.
 */
const SUBJECTS: [RegExp, string][] = [
  [/analysis|calculus|measure/i, 'real-analysis'], [/number|prime|integer/i, 'number-theory'], [/topolog|manifold|knot/i, 'topology'],
  [/geometr|euclid/i, 'geometry'], [/logic|boolean/i, 'logic'], [/probab|statistic/i, 'probability'],
  [/combinatori|counting|graph theory/i, 'combinatorics'], [/algebra|linear|matri|group|ring/i, 'linear-algebra'],
];
const POOLS: Record<string, string[]> = {
  'combinatorics': ["combinatorics-01-pascals-seed-press", "combinatorics-02-the-five-tides", "combinatorics-03-the-koi-tessellation", "combinatorics-04-the-inversion-loom", "combinatorics-05-the-jewellers-peacock", "combinatorics-06-the-seventh-scarab"],
  'geometry': ["geometry-01-echo-table", "geometry-02-pappus-lyre", "geometry-03-nacre-inverter", "geometry-04-navigators-octant", "geometry-05-nearest-light", "geometry-06-hinged-proof"],
  'linear-algebra': ["01-two-step-pegboard", "02-shear-press", "03-still-bearings", "04-projection-sail", "05-kernel-register", "06-volume-lantern", "07-turning-orbit", "08-shared-seam", "09-swallow-seals", "10-mirror-moth"],
  'logic': ["logic-01-witness-conservatory", "logic-02-complement-atlas", "logic-03-parity-carillon", "logic-04-syllogists-geode", "logic-05-exception-at-reedwater", "logic-06-eightfold-mobile"],
  'number-theory': ["number-theory-dyadic-orchard", "number-theory-euclidean-marquetry", "number-theory-prime-assayer", "number-theory-seven-ways-to-hang-five", "number-theory-sidereal-register", "number-theory-window-of-sixty-five"],
  'probability': ["probability-01-conditional-wing", "probability-02-paired-silk-sampler", "probability-03-tide-lattice", "probability-04-pomegranate-balance", "probability-05-windfall-rosette", "probability-06-law-of-long-runs"],
  'real-analysis': ["01-settling-chimes", "02-full-width-ribbon", "03-continuity-gate", "04-covered-causeway", "05-nested-plumb-line", "06-three-distance-tile", "07-darboux-quarry", "08-middle-third-coral", "09-shore-in-the-lens", "10-overlap-press"],
  'topology': ["01-two-ways-around", "02-unbroken-hem", "03-three-crossings", "04-three-pages", "05-between-two-pins", "06-gathered-at-the-pole", "07-every-turn", "08-three-point-lantern", "09-joined-handles", "10-the-limit-shore"],
};
const TOPICS: Record<string, [RegExp, string][]> = {
  'real-analysis': [
    [/subcover|compact|heine|borel/i, '04-covered-causeway'], [/uniform/i, '02-full-width-ribbon'],
    [/continu/i, '03-continuity-gate'], [/sequence|converg|cauchy/i, '01-settling-chimes'],
    [/nested|bisection|completeness/i, '05-nested-plumb-line'], [/metric|ball|distance|norm/i, '06-three-distance-tile'],
    [/darboux|riemann|integra/i, '07-darboux-quarry'], [/cantor|measure zero/i, '08-middle-third-coral'],
    [/open|closed|boundary|interior|closure/i, '09-shore-in-the-lens'], [/convolution|mollif/i, '10-overlap-press'],
  ],
  'linear-algebra': [
    [/basis|coordinat|span|vector space/i, '01-two-step-pegboard'], [/shear|linear map|transformation|matrix of/i, '02-shear-press'],
    [/eigen/i, '03-still-bearings'], [/project|inner product|orthogonal complement/i, '04-projection-sail'],
    [/kernel|null ?space|rank|fib/i, '05-kernel-register'], [/determinant|volume/i, '06-volume-lantern'],
    [/power|diagonali|rotation/i, '07-turning-orbit'], [/system|affine|intersection|solution set/i, '08-shared-seam'],
    [/singular value|svd/i, '09-swallow-seals'], [/reflect|orthogonal (map|matri|transform)|isometr/i, '10-mirror-moth'],
  ],
  topology: [
    // Open covers and compactness are the finite-subcover picture, which lives with Real Analysis.
    [/open cover|compact/i, 'real-analysis/04-covered-causeway'],
    [/torus|identification/i, '01-two-ways-around'], [/m[öo]bius/i, '02-unbroken-hem'], [/knot|trefoil/i, '03-three-crossings'],
    [/product/i, '04-three-pages'], [/homotop/i, '05-between-two-pins'], [/quotient|sphere/i, '06-gathered-at-the-pole'],
    [/covering space|universal cover|fundamental group|lifting/i, '07-every-turn'], [/suspension|cone/i, '08-three-point-lantern'],
    [/connected sum|genus|surface/i, '09-joined-handles'], [/path.?connected|connected/i, '10-the-limit-shore'],
  ],
  'number-theory': [
    [/euclid|gcd|greatest common|divisib/i, 'number-theory-euclidean-marquetry'], [/chinese remainder|congruen|modular/i, 'number-theory-sidereal-register'],
    [/prime|sieve/i, 'number-theory-prime-assayer'], [/partition/i, 'number-theory-seven-ways-to-hang-five'],
    [/gaussian|sum of two squares/i, 'number-theory-window-of-sixty-five'], [/adic|residue/i, 'number-theory-dyadic-orchard'],
  ],
  geometry: [
    [/ellipse|conic|focal/i, 'geometry-01-echo-table'], [/pappus|projective/i, 'geometry-02-pappus-lyre'], [/inversion/i, 'geometry-03-nacre-inverter'],
    [/spherical|sphere/i, 'geometry-04-navigators-octant'], [/voronoi|delaunay/i, 'geometry-05-nearest-light'], [/pythag/i, 'geometry-06-hinged-proof'],
  ],
  logic: [
    [/quantif|witness/i, 'logic-01-witness-conservatory'], [/de morgan|complement/i, 'logic-02-complement-atlas'], [/xor|exclusive/i, 'logic-03-parity-carillon'],
    [/syllogism|transitiv|inclusion/i, 'logic-04-syllogists-geode'], [/counterexample/i, 'logic-05-exception-at-reedwater'], [/truth (table|assignment)|boolean/i, 'logic-06-eightfold-mobile'],
  ],
  probability: [
    [/conditional|bayes/i, 'probability-01-conditional-wing'], [/independen/i, 'probability-02-paired-silk-sampler'], [/random walk/i, 'probability-03-tide-lattice'],
    [/expect/i, 'probability-04-pomegranate-balance'], [/varian|dispersion/i, 'probability-05-windfall-rosette'], [/large numbers|long run/i, 'probability-06-law-of-long-runs'],
  ],
  combinatorics: [
    [/binomial|pascal/i, 'combinatorics-01-pascals-seed-press'], [/catalan|dyck/i, 'combinatorics-02-the-five-tides'], [/tiling|matching|domino/i, 'combinatorics-03-the-koi-tessellation'],
    [/permutation|inversion/i, 'combinatorics-04-the-inversion-loom'], [/necklace|burnside|symmetr/i, 'combinatorics-05-the-jewellers-peacock'], [/pigeonhole/i, 'combinatorics-06-the-seventh-scarab'],
  ],
};
const hash = (text: string) => {let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0;};
/** A stable shuffle of `items` for `seed` (Fisher–Yates driven by a seeded LCG). */
function shuffled<T>(items: readonly T[], seed: string): T[] {
  const out = [...items]; let state = hash(seed) || 1;
  for (let i = out.length - 1; i > 0; i--) {state = (Math.imul(state, 1664525) + 1013904223) >>> 0; const j = state % (i + 1); [out[i], out[j]] = [out[j], out[i]];}
  return out;
}
const url = (dir: string, file: string) => import.meta.env.BASE_URL + 'art/subjects/' + (file.includes('/') ? file : dir + '/' + file) + '.svg';
/**
 * Plates for a whole path, so its checkpoints show different art: checkpoints whose topic matches a plate take it (the
 * earliest wins a shared topic); the rest take unused plates from the path's stable shuffle of the subject's set
 * (cycling only when a path has more checkpoints than plates).
 */
export function pathPlates(subject: string, path: string, checkpoints: readonly {code: string; title: string}[]): Map<string, string> {
  const dir = SUBJECTS.find(([pattern]) => pattern.test(subject))?.[1], plates = new Map<string, string>();
  if (!dir) return plates;
  const used = new Set<string>(), pool = shuffled(POOLS[dir], path || subject);
  const order = [...checkpoints].sort((a, b) => (Number(/\d+/.exec(a.code)?.[0]) || 0) - (Number(/\d+/.exec(b.code)?.[0]) || 0));
  // Topic matches first (the earliest checkpoint wins a shared topic), then stable picks for the rest.
  for (const checkpoint of order) {
    const topic = TOPICS[dir]?.find(([pattern]) => pattern.test(checkpoint.title))?.[1];
    if (topic && !used.has(topic)) {used.add(topic); plates.set(checkpoint.code, url(dir, topic));}
  }
  for (const checkpoint of order) {
    if (plates.has(checkpoint.code)) continue;
    const next = pool.find(file => !used.has(file)) ?? pool[used.size % pool.length];
    used.add(next); plates.set(checkpoint.code, url(dir, next));
  }
  return plates;
}

/** The plate for checkpoint `code` titled `title` in the path `path` of `subject`: its topic plate when one matches,
 *  else a stable pseudo-random plate from the subject's set. Undefined only for a subject without artwork. */
export function topicPlate(subject: string, title: string, code = '', path = ''): string | undefined {
  const dir = SUBJECTS.find(([pattern]) => pattern.test(subject))?.[1];
  if (!dir) return undefined;
  const topic = TOPICS[dir]?.find(([pattern]) => pattern.test(title))?.[1];
  if (topic) return url(dir, topic);
  const pool = shuffled(POOLS[dir], path || subject), number = Number(/\d+/.exec(code)?.[0]);
  return url(dir, pool[(Number.isFinite(number) && number > 0 ? number - 1 : hash(title)) % pool.length]);
}
