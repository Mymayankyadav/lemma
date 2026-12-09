import type {LifeScope} from './consent'

export const lifePermissions = {
  'life.browser': {label: 'Browser access', expires: '15 minutes'},
  'life.context.read': {label: 'Life context', expires: '24 hours'},
  'life.items.read': {label: 'Life activity items', expires: '24 hours'},
  'life.propose': {label: 'Inbox proposals', expires: '1 hour'},
  'life.watch': {label: 'Browser pages while you watch', expires: '15 minutes'},
  'life.lookup': {label: 'Read-only lookups within your site rules', expires: '15 minutes'},
} satisfies Record<LifeScope, {label: string; expires: string}>

export const lifeReadScopes: ReadonlySet<string> = new Set(['life.context.read', 'life.items.read', 'life.watch', 'life.lookup'])
export const lifeCannot = 'See passwords, codes, PINs or card details, pay or place an order for you, or change site rules.'
export const lifeBrowserReadDescription = 'Browser pages permitted by your site rules during an approved Drive session while you are present.'
export const lifeBrowserDescription = 'Browser access follows your site rules. Drive requires an approved session and your presence.'

export function lifePermission(scope: string) {
  return Object.hasOwn(lifePermissions, scope) ? lifePermissions[scope as LifeScope] : undefined
}
