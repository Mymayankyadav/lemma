import {afterEach,expect,it} from 'vitest';
import {initializeBetaPreference} from '../../e2e/helpers/beta';
import {resolveFlags} from '../../../src/flags';

afterEach(()=>{localStorage.clear();history.replaceState(null,'','/');});

it('preserves the established v7 capture baseline when Beta enables the new v8 default',()=>{
 history.replaceState({kept:true},'','/money?demo=1&flags=money,v7Paper,-v8Look#spend');
 const address=location.href;
 initializeBetaPreference(true);
 expect(localStorage.getItem('lemma.v7.beta-testing')).toBe('1');
 expect(resolveFlags({allowOverrides:true,betaTesting:true,search:location.search})).toMatchObject({v8Look:false,money:true,v7Paper:true});
 expect(location.href).toBe(address);
 expect(new URL(location.href).searchParams.get('demo')).toBe('1');
 expect(location.hash).toBe('#spend');
 expect(history.state).toEqual({kept:true});
});

it.each([['v8Look',true],['-v8Look',false]] as const)('keeps an explicit %s capture choice', (flag,expected)=>{
 history.replaceState(null,'',`/kit?flags=v7Shell,${flag}`);
 initializeBetaPreference(true);
 expect(resolveFlags({allowOverrides:true,betaTesting:true,search:location.search}).v8Look).toBe(expected);
 expect(new URL(location.href).searchParams.get('flags')).toBe(`v7Shell,${flag}`);
});

it('leaves an unrelated flag query and the v8 Beta default alone',()=>{
 history.replaceState({kept:true},'','/?demo=1&flags=v7Shell,life#/life');
 const address=location.href;
 initializeBetaPreference(true);
 expect(location.href).toBe(address);
 expect(history.state).toEqual({kept:true});
 expect(resolveFlags({allowOverrides:true,betaTesting:true,search:location.search})).toMatchObject({v8Look:true,v7Shell:true,life:true});
});

it('does not rewrite an ordinary no-flags navigation such as Use the example',()=>{
 history.replaceState({kept:true},'','/?demo=1#/');
 const address=location.href;
 initializeBetaPreference(true);
 expect(location.href).toBe(address);
 expect(location.search).toBe('?demo=1');
 expect(history.state).toEqual({kept:true});
 expect(localStorage.getItem('lemma.v7.beta-testing')).toBe('1');
});
