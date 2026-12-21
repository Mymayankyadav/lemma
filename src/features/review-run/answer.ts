import type {Confidence,Rating,RecordReviewInput,ReviewItem,Settings} from '../../data/types';
import {preview,scheduleConfig} from '../../lib/fsrs';

/** Decide the schedule at the grade action, before version checks or confirmation retries. */
export function prepareAnswer(card:ReviewItem,settings:Settings,decision:{
 rating:Rating;confidence:Confidence;startTime:number;expectedVersion?:number;
}){
 const answeredAt=Date.now();
 const {rating,confidence,startTime,expectedVersion}=decision;
 const input:RecordReviewInput={
  cardId:card.cardId,expectedVersion,rating,confidence,
  durationMs:Math.min(600000,Math.max(0,answeredAt-startTime)),
  next:preview(card.state,answeredAt,scheduleConfig(settings))[rating].card,
 };
 return {answeredAt,input};
}
