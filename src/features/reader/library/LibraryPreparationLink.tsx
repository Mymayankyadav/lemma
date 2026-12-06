import { useContext } from 'react';
import { Link, matchRoutes, UNSAFE_DataRouterContext } from 'react-router';

export default function LibraryPreparationLink({ book }: { book: string }) {
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  if (!router || !matchRoutes(router.routes, '/read')?.some(({ route }) => route.path === '/read')) return null;
  const url = { pathname: '/read', search: new URLSearchParams({ book }).toString() };
  return <Link className="reader-text-button" to={url}>View Library progress</Link>;
}
