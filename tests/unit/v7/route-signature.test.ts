import {expect,test} from 'vitest';
import {signatureForRoutes} from '../../../src/app/v7/signatureTransition';

test('signature transitions match only their intended pair and Path identity',()=>{
 expect(signatureForRoutes('/projects','/p/complex%20analysis')).toEqual({kind:'path',slug:'complex analysis'});
 expect(signatureForRoutes('/p/real-analysis','/projects')).toEqual({kind:'path',slug:'real-analysis'});
 expect(signatureForRoutes('/','/focus')).toEqual({kind:'focus'});
 expect(signatureForRoutes('/review/run','/cards/16')).toEqual({kind:'review'});
 expect(signatureForRoutes('/p/real-analysis/cp/CP4','/projects')).toBeUndefined();
 expect(signatureForRoutes('/p/%','/projects')).toBeUndefined();
 expect(signatureForRoutes('/review','/review/run')).toBeUndefined();
 expect(signatureForRoutes('/cards','/review/run')).toBeUndefined();
});
