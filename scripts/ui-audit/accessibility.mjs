import {readFileSync} from 'node:fs';
import axe from 'axe-core';

const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice'];

export async function scanAccessibility(page){
  const source=process.env.AXE_PATH?readFileSync(process.env.AXE_PATH,'utf8'):axe.source;
  await page.addScriptTag({content:source});
  return page.evaluate(async runTags=>{
    const result=await window.axe.run(document,{
      runOnly:{type:'tag',values:runTags},
      resultTypes:['violations'],
    });
    return result.violations.map(({id,impact,help,nodes})=>({
      id,impact,help,n:nodes.length,
      nodes:nodes.map(node=>({target:node.target,summary:node.failureSummary})),
    }));
  },tags);
}
