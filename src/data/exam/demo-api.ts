import {getDemoProfile,type DemoProfile} from '../mode';
import type {ExamApi} from './contract';
import {createDemoExamApi} from './demo';

const adapters:Partial<Record<DemoProfile,ExamApi>>={};

/** Home uses the demo store even when a standalone demo adapter is run outside demo mode. */
export function getDemoExamApi(profile:DemoProfile=getDemoProfile()){
 return adapters[profile]??=createDemoExamApi(Date.now(),profile);
}
