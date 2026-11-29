/**
 * Subject artwork (Lemma artwork, subject addendum): ten text-free plates each for Real Analysis, Linear Algebra and
 * Topology, matched to a checkpoint by its topic. A plate is shown only when the topic clearly matches, never a
 * neighbouring topic's picture, so a checkpoint without a match simply has no plate.
 */
const SUBJECTS: [RegExp, string][] = [[/analysis/i, 'real-analysis'], [/algebra/i, 'linear-algebra'], [/topolog/i, 'topology']];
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
};
/** The plate URL for a checkpoint of `subject` titled `title`, or undefined when no plate matches its topic. */
export function topicPlate(subject: string, title: string): string | undefined {
  const dir = SUBJECTS.find(([pattern]) => pattern.test(subject))?.[1];
  const file = dir && TOPICS[dir].find(([pattern]) => pattern.test(title))?.[1];
  return file ? import.meta.env.BASE_URL + 'art/subjects/' + (file.includes('/') ? file : dir + '/' + file) + '.svg' : undefined;
}
