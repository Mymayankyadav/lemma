import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {HubHeader} from '../../../app/v7/PageHeaders';
import NotFoundV7 from '../../../app/v7/NotFoundV7';
import {isFlagOn} from '../../../flags';
import {BriefView} from './View';

export default function WeeklyLifeReview() {
  useSurfaceBeta();
  if (!isFlagOn('lifeBriefing')) return <NotFoundV7/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Weekly review"/>
    <BriefView period="weekly"/>
  </main>;
}
