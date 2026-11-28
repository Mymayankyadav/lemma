import axe from 'axe-core';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import type {Proposal} from '../../../src/data/types';
import {ProposalQueueButton} from '../../../src/features/proposals/v7/InboxV7';

it('gives a rendered proposal button one speakable name for both formulas',()=>{
 const proposal:Proposal={
  id:'test-card',kind:'card',projectSlug:'topology',projectGlyph:'∑',sessionNumber:7,
  origin:'chatgpt',reason:null,createdAt:'2026-11-09T08:00:00Z',
  card:{front:'Why must $U_y$ and $V_y$ be disjoint?',back:'They separate two points.',type:'basic',kind:'proof'},
  cardEdit:null,plan:null,planChange:null,
 };
 const host=document.body.appendChild(document.createElement('div'));
 host.innerHTML=renderToStaticMarkup(<ProposalQueueButton proposal={proposal} title="Topology" current onClick={()=>{}}/>);
 const button=host.querySelector('button')!;
 try{
  axe.setup(host);
  expect(button.querySelectorAll('math')).toHaveLength(2);
  expect(button.querySelectorAll('.katex-html[aria-hidden="true"]')).toHaveLength(2);
  expect(button.querySelectorAll('annotation[aria-hidden="true"]')).toHaveLength(2);
  expect(axe.commons.text.accessibleText(button)).toBe('Why must U subscript y and V subscript y be disjoint? · Topology · Session 7');
 }finally{
  axe.teardown();
  host.remove();
 }
});
