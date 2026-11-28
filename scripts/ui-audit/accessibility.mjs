import {readFileSync} from 'node:fs';
import axe from 'axe-core';

const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice'];

export const semanticRules=[
  'aria-required-children','aria-required-parent','list','listitem','aria-prohibited-attr',
  'scrollable-region-focusable','page-has-heading-one','heading-order','region','landmark-one-main','aria-allowed-role',
];

export async function scanAccessibility(page,rules){
  const source=process.env.AXE_PATH?readFileSync(process.env.AXE_PATH,'utf8'):axe.source;
  await page.addScriptTag({content:source});
  return page.evaluate(async runOnly=>{
    const result=await window.axe.run(document,{
      runOnly,
      resultTypes:['violations'],
    });
    return result.violations.map(({id,impact,help,nodes})=>({
      id,impact,help,n:nodes.length,
      nodes:nodes.map(node=>({target:node.target,summary:node.failureSummary})),
    }));
  },rules?{type:'rule',values:rules}:{type:'tag',values:tags});
}
