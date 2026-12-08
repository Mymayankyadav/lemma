import {Navigate, useSearchParams} from 'react-router';
import {securityView} from './routes';

export default function ConnectionsPage() {
  const [params] = useSearchParams();
  const setting = params.get('setting');
  const destination = securityView('connections') + (setting ? `&setting=${encodeURIComponent(setting)}` : '');
  return <Navigate to={destination} replace/>;
}
