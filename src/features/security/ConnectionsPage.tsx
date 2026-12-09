import {Navigate, useSearchParams} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {isFlagOn} from '../../flags';
import {securityView} from './routes';

export default function ConnectionsPage() {
  useSurfaceBeta();
  const [params] = useSearchParams();
  if (!isFlagOn('v8Look')) return isFlagOn('v7Shell') ? <NotFoundV7/> : <Navigate to="/" replace/>;
  const setting = params.get('setting');
  const destination = securityView('connections') + (setting ? `&setting=${encodeURIComponent(setting)}` : '');
  return <Navigate to={destination} replace/>;
}
