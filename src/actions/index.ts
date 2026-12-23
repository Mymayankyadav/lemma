import {owes,balance} from './accounts';
import {undoLast} from './undoLast';
import {textSize,dayNight} from './deviceLook';
import {taskEvery} from './taskEvery';
import {tasksLate} from './tasksLate';
import {studyTime,freeTime,spent} from './questions';
import {spend, income, billPaid, buy} from './money';
import {morningLength,todayAim} from './morning';
import {todayLimit,takeTodayOff} from './today';
import {quietUntil} from './app';
import {quietMinute, quiz, teach, review} from './learn';
import {timerStart, timerPause, timerResume, timerStop, timeStudied} from './focus';
import {open, openAddress} from './open';
import {searchLemma, searchWeb, sum} from './search';
import {note, thought} from './notes';
import {taskAdd, taskDone, taskMove, taskRemove} from './tasks';
import {blockAdd, blockMove, blockRemove, deadlineAdd} from './calendar';
import type {ActionSpec, Choice, Mark, LineSource} from './types';

/** A parser match must name an entry here. Nothing in the typed words supplies an executable callback. */
export const actions = Object.freeze({
  open, openAddress, searchLemma, searchWeb, sum, studyTime, freeTime, spent, note, thought,
  taskEvery, tasksLate, taskAdd, taskDone, taskMove, taskRemove, blockAdd, blockMove, blockRemove, deadlineAdd,
  owes, balance, spend, income, billPaid, buy, timerStart, timerPause, timerResume, timerStop, timeStudied,
  textSize, dayNight, undoLast, quietUntil, quietMinute, quiz, teach, review, todayLimit, takeTodayOff, morningLength, todayAim,
});
export type Action = keyof typeof actions;
export type Values<K extends Action> = (typeof actions)[K] extends ActionSpec<infer V> ? V : never;
export type Part<K extends Action = Action> = {
  [Id in K]: {
    action: Id;
    values: Partial<Values<Id>>;
    marks: Mark[];
    sure: number;
    asks: string[];
    choices: Choice[];
    assumed: string[];
    start: number;
    end: number;
  }
}[K];
export interface Reading {
  kind: 'steps' | 'answer' | 'find' | 'address' | 'unread';
  source: LineSource;
  line: string;
  parts: Part[];
  offers: Part[];
  rest: string;
  answer?: import('../features/search/answers').SearchAnswer;
}
