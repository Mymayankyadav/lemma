## OS-L31 Interactive figure kit

The [v1 figure contract](../../contracts/v2/reader-figure.schema.json) is in the v2 contracts manifest and generates `ReaderFigureSpecV1` in `src/contracts/index.ts`. The [fixtures](../../contracts/v2/reader-figure.fixtures.json) include the reference limaçon, examples covering all shapes and drag modes, structural refusals, and semantic refusals with field paths.

Use `<ReaderFigure spec={data} />` from `src/reader/figures`. `prepareReaderFigure(data)` supplies the same field-specific checks without mounting React. The wire format uses strings for continuous maths values, including constants such as `"0.05"` and `"2*pi"`. The contract generator retains those strings and Lemma parses them. Use explicit multiplication, such as `2*i`. Curves bind `t` over their own domains. `winding(curve_id, point_id, upto)` in a readout accumulates signed turns over the sampled curve up to its domain value `upto`. A gap or a path through the observation point gives an undefined readout.

The renderer uses an SVG with the spec's title and description. Coordinates increase upward, and optional axes and grid use the same coordinate system as the curves, fixed and movable points, lines, vectors, circles, polygons, filled regions, and plain or KaTeX labels. Native sliders and separately focusable point handles work with arrows. Free points can snap, points on a segment or curve stay on it, and region points stay inside or on the boundary. Chips set named parameters. Play follows one parameter and stops when reduced motion is active. The Reader integration in OS-L33 uses the shared default-off `reader` flag from OS-L29.

Sliders and snapped free points calculate integer tick indices in decimal units and convert the chosen tick to a number. This keeps steps reachable on dense grids. A value computed by an expression counts as the same tick when the difference is only floating-point roundoff. Distinct representable values with up to six decimal places keep separate positions across wide ranges, including a shorter final slider step. Free-point snapping uses the same zero-based grid for pointer and keyboard movement.

### Verification

- `npm run contracts:gen` generated the TypeScript. `tests/unit/contracts/osl1-contracts.test.ts` validates the manifest and schema fixtures and checks repeatable generation.
- `tests/unit/reader/figures/figure.test.tsx` renders every valid fixture and checks the failing field of every refusal. It covers the SVG shapes and descriptions, trusted-markup restrictions in labels, 50-element, 2,000-sample and 64 KB bounds, drag constraints including decimal snap points at the view box edges, signed partial turns, and the reference's final 0, 1 and 2 turns.
- `tests/unit/reader/figures/expression.test.ts` covers precedence, real and complex maths, winding calls, domain errors, size limits, and refusal of prototype and global access.
- `tests/e2e/reader-figure.spec.ts` verifies the light and dark reference captures, keyboard and pointer controls, uninterrupted Play through a parent refresh, and reduced motion in Chromium. A seeded set of decimal ranges checks that ArrowRight advances one tick and ArrowLeft returns to the same tick. The 2,000-sample case measures a production renderer mount through layout and SVG geometry against a 16 ms budget.

Nothing left.
