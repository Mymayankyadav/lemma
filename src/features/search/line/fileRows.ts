import {byteLimit,image,propose,unknownType,type Destination,type Item} from '../../../data/attachments/intake';
import {isPdfFile} from '../../../pdf/validate';
import type {LineIconName} from '../../../ui/line/Icon';

export type FileUse=Destination|'library'|'tutor'|'camera'|'more';
export type FileChoice={id:FileUse;icon:LineIconName;title:string;detail?:string};
export type FileItem=Item&{detail?:string};
export type FileAccess={money:boolean;investment:boolean;reader:boolean;workflows:boolean;camera:boolean;tutor:boolean};
export const statement=(row:Item)=>/\b(?:bank|statement|savings)\b/i.test(row.displayName.replaceAll('_',' '))||
  /\.(csv|tsv|xls|xlsx)$/i.test(row.displayName);
export const pdf=(row:Item)=>isPdfFile({name:row.displayName,type:row.declaredType});
export const measure=(bytes:number)=>bytes>=1024*1024?Math.ceil(bytes/1024/1024)+' MB':Math.ceil(bytes/1024)+' KB';
export const kind=(item:Item)=>pdf(item)?'PDF':image(item)?'Photo':item.displayName.split('.').at(-1)?.slice(0,4).toUpperCase()||'File';
export function targetFor(id:FileUse) {
  if (id==='library') return 'newPath';
  if (id==='tutor') return 'receipt';
  return id!=='more' && id!=='camera'?id:undefined;
}
export function fileChoices(items:readonly Item[],options:FileAccess,more=false) {
  const list:FileChoice[]=[];
  const offer=(id:FileUse,icon:LineIconName,title:string)=>{
    const target=targetFor(id);
    if (!target || propose(items,target).acceptedRefs.length) list.push({id,icon,title});
  };
  offer('newPath','spark','A new subject from the lecture');
  if (options.money) offer('bankImport','table','Bank statement');
  if (options.reader) offer('library','book','Put them in the library');
  if (options.workflows) offer('workflowInput','play','Run a routine with one');
  if (options.tutor) offer('tutor','chat','Show it to the tutor');
  if (options.camera) offer('camera','scan','Point the camera at something');
  if (!more) offer('more','more','Investments, a widget, a note…');
  else {
    if (options.money) {
      if (options.investment) offer('investmentImport','table','Investment statement');
      offer('receipt','scan','Review a receipt');
      offer('payment','table','Review a payment');
      offer('balance','table','Check a balance');
    }
    offer('capture','pencil','Keep it as a note');
  }
  return list;
}
export function intendedUse(line:string,rows:readonly FileChoice[]) {
  const choice=line.trim().toLocaleLowerCase();
  const phrases:Partial<Record<FileUse,RegExp>>={
    newPath:/^(?:a )?new (?:subject|path)$/,library:/^(?:put (?:this|it|them) in (?:the )?)?library$/,
    workflowInput:/^(?:run )?(?:a )?(?:routine|workflow)$/,bankImport:/^(?:bank )?statement$/,
    tutor:/^(?:show (?:it|this) to (?:the )?)?tutor$/,camera:/^camera$/,investmentImport:/^investments?$/,
  };
  return rows.find(row=>row.title.toLocaleLowerCase()===choice||phrases[row.id]?.test(choice))?.id??'capture';
}

export type ProblemKind='pages'|'stopped'|'expired'|'picture'|'unknown'|'sixth';
export type FileProblem={ref:string;name:string;detail:string;kind:ProblemKind;nextPage?:number};
export const remedies:Record<ProblemKind,readonly [string,string]>={
  pages:['Over 50 MB, the most Lemma takes','Pick pages'],
  stopped:['The connection went. What was read is kept.','Go on'],
  expired:['The phone let go of it while you were away','Pick again'],
  picture:['A picture can’t start a subject, but the tutor can look at it','Show it'],
  unknown:['Lemma can’t open this kind','Keep it as a note'],
  sixth:['That is the sixth file. The bar holds five.','Wait for its turn'],
};
export type FileNext={kept:number;count:number;resume:(from:number)=>void};
export function problems(items:readonly Item[],notice:string,forSubject=false,stopped?:ReadonlyMap<string,FileNext>) {
  const rows:FileProblem[]=[];
  for (const item of items) {
    const {ref,displayName:name}=item;
    const progress=stopped?.get(ref);
    if (item.size>byteLimit && pdf(item))
      rows.push({ref,name,kind:'pages',detail:measure(item.size)});
    else if (item.reason)
      rows.push({ref,name,kind:'expired',detail:item.source==='share'?'From another app':item.reason});
    else if (progress && progress.kept>=0 && progress.kept<progress.count)
      rows.push({ref,name,kind:'stopped',detail:'Stopped at '+progress.kept+' of '+progress.count+' pages',nextPage:progress.kept+1});
    else if (forSubject && image(item)) rows.push({ref,name,kind:'picture',detail:'A photo'});
    else if (unknownType(item)) rows.push({ref,name,kind:'unknown',detail:measure(item.size)});
  }
  if (notice==='Only the first five files were kept.') rows.push({kind:'sixth',ref:'extra',name:'One more file',detail:''});
  return rows;
}
