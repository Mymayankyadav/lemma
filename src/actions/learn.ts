import {checkPath} from './open';
import {parsedAction, type PathValue} from './types';
import {matchNames} from './words';

type Learn = {path: PathValue | null; count?: number};
function learn(kind: 'quiz'|'teach'|'review', cue:RegExp, name:string, route:string) {
  return parsedAction<Learn>({
    name,area:'study',says:[name],class:'runs',undo:'none',leaves:'nothing',
    offline:kind === 'review' ? 'works' : 'needs',
    parse(text,c) {
      const m = cue.exec(text);
      if (!m) return null;
      const query = text.slice(m[0].length).trim().replace(/\s+(?:karo|sikhao)$/i,'');
      const count = kind === 'review' && /^\d{1,4}$/.test(query) ? Number(query) : null;
      if (count != null) return count > 0 ? {values:{count,path:null},marks:[{field:'count',start:text.indexOf(query),end:text.length}]} : null;
      if (!query && kind === 'review') return {values:{path:null}};
      const paths = matchNames(query,'path',c);
      if (!paths.length) return null;
      return {values:{path:paths[0].value as PathValue},choices:paths.length > 1 ? paths : [],
        marks:[{field:'path',start:text.indexOf(query),end:text.length}]};
    },
    button:() => kind === 'review' ? 'Start' : 'Open',tells:v => v.path?.title ?? name,touches:() => null,
    async check(v,c) {
      if (!v.path && kind !== 'review') return {ok:false,why:'missing',says:'Which subject?'};
      return c.online === false ? {ok:true} : await checkPath(v.path) ?? {ok:true};
    },
    async run(v,c) {
      const params = new URLSearchParams();
      if (v.path) params.set('path',v.path.slug);
      if (v.count) params.set('count',String(v.count));
      const to = route + (params.size ? '?'+params : '');
      const old = c.getLocation();
      c.navigate(to);
      return {message:name,undo:async () => {if (c.getLocation() === to) c.navigate(old,{replace:true});}};
    },
  });
}
export const quiz = learn('quiz',/^quiz(?: me)?(?: on)?\b\s*/i,'Practice','/practice');
export const teach = learn('teach',/^teach(?: me)?\b\s*/i,'Tutor','/study');
export const review = learn('review',/^\/?review\b\s*/i,'Review','/review');
export const quietMinute = parsedAction<Record<string,never>>({
  name:'A quiet minute',area:'lemma',says:['a quiet minute'],class:'runs',undo:'none',leaves:'nothing',offline:'works',
  parse:line => /^(?:start |show me |open |take |please )?(?:a |one |ek )?quiet minute$/i.test(line) ? {values:{}} : null,
  button:() => 'Open',tells:() => 'A quiet minute',touches:() => null,async check() {return {ok:true};},
  async run(_,c) {
    const old = c.getLocation();
    c.navigate('/mindful');
    return {message:'A quiet minute',undo:async () => {if (c.getLocation() === '/mindful') c.navigate(old,{replace:true});}};
  },
});
