const prefix='lemma.v6.overdue-hidden.';

export function isOverdueHidden(day:string):boolean{
 try{return localStorage.getItem(prefix+day)==='1';}catch{return false;}
}

export function hideOverdue(day:string):void{
 try{localStorage.setItem(prefix+day,'1');}catch{/* The open Calendar keeps its own dismissal. */}
}
