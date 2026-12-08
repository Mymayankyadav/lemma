import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {HubHeader} from '../../../app/v7/PageHeaders';
import NotFoundV7 from '../../../app/v7/NotFoundV7';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {AppBar, SnackbarProvider} from '../../../ui/v8';
import {useLifeSnoozeWake} from '../LifeQueries';
import {BriefView, WeeklyBriefV8} from './View';
import '../life-v8.css';

function WeeklyLifeReviewV8() {
  useLifeSnoozeWake(getMode() === 'demo');
  return <SnackbarProvider><main id="main-content" className="v7-page life-v8-page">
    <AppBar className="life-v8-bar" title="Weekly review"/>
    <WeeklyBriefV8/>
  </main></SnackbarProvider>;
}

export default function WeeklyLifeReview() {
  useSurfaceBeta();
  if (!isFlagOn('lifeBriefing')) return <NotFoundV7/>;
  if (isFlagOn('v8Look')) return <WeeklyLifeReviewV8/>;
  return <main id="main-content" className="v7-page">
    <HubHeader title="Weekly review"/>
    <BriefView period="weekly"/>
  </main>;
}
