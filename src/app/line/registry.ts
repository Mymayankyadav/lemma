import type {ComponentType} from 'react';

/** OS-L109 · how an area puts its new pages into the frame. The key is a route of src/app/routes.tsx, exactly as written
 *  there (`'/cards/:no'`), with `?name=value` when only one section of it is new (`'/life?section=workflows'`; the more
 *  names match, the earlier it is taken). The value loads the page (`() => import('./CardPage')`, default export). A route
 *  without a key keeps its old page, inside the frame and in the new colours. Docs: docs/current/OS-L109.md. */
export type LinePages = Record<string, () => Promise<{default: ComponentType}>>;
