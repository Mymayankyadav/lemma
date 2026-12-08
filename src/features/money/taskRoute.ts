import { isFlagOn } from '../../flags';

/** Money forms own their back action and need the viewport for input and the keyboard. */
export function isMoneyTaskRoute(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  if (path === '/money/log' && isFlagOn('v8Look')) return false;
  return /^\/money\/(?:ask|log|receipt|share|accounts\/new|supplies\/add|invest\/(?:add|import|kite|plans\/new)|imports?(?:\/[^/]+)?|spend\/e\/[^/]+\/replace|d\/[^/]+\/pay|invest\/plans\/[^/]+\/basket)$/.test(path);
}
