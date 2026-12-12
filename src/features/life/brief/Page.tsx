import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {HubHeader} from '../../../app/v7/PageHeaders';
import NotFoundV7 from '../../../app/v7/NotFoundV7';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {AppBar, SnackbarProvider} from '../../../ui/v8';
import {useLifeSnoozeWake} from '../LifeQueries';
import {BriefView, WeeklyBriefV8} from './View';
import '../life-v8.css';
import {v12On} from '../../../ui/v12/flag';
import {useDetailBack} from '../../../app/v7/useDetailBack';

function WeeklyLifeReviewV8() {
  useLifeSnoozeWake(getMode() === 'demo');
  const v12 = v12On(), goBack = useDetailBack('/life');
  return <SnackbarProvider><main id="main-content" className="v7-page life-v8-page">
    {/* V12 (frame life-weekly): a detail screen under Life. */}
    <AppBar className="life-v8-bar" title="Weekly review" eyebrow={v12 ? 'Life' : undefined} onBack={v12 ? goBack : undefined}/>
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
