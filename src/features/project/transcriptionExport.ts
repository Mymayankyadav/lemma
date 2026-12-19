import type {TranscribedSourcePage} from '../../data/types';

const ordered=(pages:readonly TranscribedSourcePage[])=>[...pages].sort((a,b)=>a.page-b.page);
/** Keep the tutor's literal Markdown and LaTeX; no synthetic content. */
export function sourceMarkdown(title:string,pages:readonly TranscribedSourcePage[]):string{
 return '# '+title+'\n\n'+ordered(pages).map(p=>'% page '+p.page+'\n\n'+p.body).join('\n\n')+'\n';
}

function texEscape(text:string):string{
 return text.replace(/([\\{}%#$&_~^])/g,ch=>({
  '\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','#':'\\#',
  '$':'\\$','&':'\\&','_':'\\_','~':'\\textasciitilde{}','^':'\\textasciicircum{}',
 } as Record<string,string>)[ch]);
}
function texProse(text:string):string{
 // Only a dollar with an unpaired preceding backslash is escaped in Markdown.
 return texEscape(text.replace(/\\[\\$]/g,pair=>pair==='\\$'?'$':pair));
}
function texPlain(text:string):string{
 return text.split(/\r?\n/).map(line=>{
  const heading=/^(#{1,3})\s+(.+)$/.exec(line);
  if(heading)return '\\'+(['section','subsection','subsubsection'][heading[1].length-1])+'*{'+texProse(heading[2])+'}';
  const bullet=/^\s*[-*]\s+(.+)$/.exec(line);
  if(bullet)return '\\par\\textbullet\\ '+texProse(bullet[1]);
  return line.trim()?texProse(line):'\\par';
 }).join('\n');
}
/** Convert Markdown prose to LaTeX while preserving all supported math delimiters. */
export function sourceTex(title:string,pages:readonly TranscribedSourcePage[]):string{
 const chunks=ordered(pages).map(p=>{
  // Consume prose escape pairs before looking for math. Inside dollar math,
  // a backslash and the following character belong to the formula together.
  const tokens=/\\[\\$]|(\$\$(?:\\[\s\S]|(?!\$\$)[^\\])*\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$(?:\\[^\n]|[^\\$\n])+\$)/g;
  const blocks:string[]=[];
  let from=0;
  for(const match of p.body.matchAll(tokens)){
   if(!match[1])continue;
   blocks.push(texPlain(p.body.slice(from,match.index)),match[1]);
   from=match.index+match[1].length;
  }
  blocks.push(texPlain(p.body.slice(from)));
  return '% page '+p.page+'\n'+blocks.join('')+'\n';
 });
 return '\\documentclass{article}\n\\usepackage{amsmath,amssymb}\n'+
  '\\title{'+texEscape(title)+'}\n\\begin{document}\n\\maketitle\n'+
  chunks.join('\n')+'\\end{document}\n';
}
