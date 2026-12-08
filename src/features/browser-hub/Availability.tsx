import {Link, Navigate, useParams} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import NotFoundV7 from '../../app/v7/NotFoundV7';
import {isFlagOn} from '../../flags';
import {AppBar} from '../../ui/v8';

const destinations = {
  money: {label: 'Money', to: '/money'},
  reader: {label: 'Reader', to: '/read'},
} as const;

/** A dock destination remains understandable while its independently tested feature is off. */
export default function Availability() {
  useSurfaceBeta();
  const {feature} = useParams();
  if (feature !== 'money' && feature !== 'reader') return <NotFoundV7/>;
  const {label, to} = destinations[feature];
  if (isFlagOn(feature)) return <Navigate to={to} replace/>;
  return <main id="main-content" className="v7-page">
    <AppBar title={label}/>
    <p>{label} is turned off on this device.</p>
    <p>Enable it in Beta settings when you want to use it.</p>
    <p><Link className="v8-control v8-action-button" to="/settings?section=beta">Open Beta settings</Link></p>
    <p><Link className="v8-control v8-action-button" to="/more">Back to More</Link></p>
  </main>;
}
