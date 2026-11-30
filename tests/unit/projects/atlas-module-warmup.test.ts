import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

const paths=readFileSync('src/features/projects/Page.tsx','utf8');
const routes=readFileSync('src/app/routes.tsx','utf8');

describe('FIX #632: Atlas C2 stays below the 4x CPU first-attempt budget',()=>{
 it('warms the Atlas route and its 2,500-idea query on intent instead of Paths mount',()=>{
  expect(routes).toContain("lazyRoute('/atlas',v7?v7Modules.atlas:createLazyModule(()=>import('../features/atlas/Page')))");
  expect(paths).toContain("void import('../atlas/Page')");
  expect(paths).toContain("prefetchAtlasForPaths(queryClient,getMode(),()=>getApi().getAtlas())");
  for(const handler of ['onPointerEnter','onPointerDown','onFocus'])
   expect(paths).toContain(handler+'={warmAtlas}');
  const mount=paths.slice(paths.indexOf('export default function Page(){'));
  const effect=mount.slice(0,mount.indexOf('const warmAtlas=useCallback'));
  expect(effect).not.toContain("import('../atlas/Page')");
  expect(effect).not.toContain('prefetchAtlasForPaths(');
  expect(effect).not.toContain('getApi().getAtlas()');
 });
});
