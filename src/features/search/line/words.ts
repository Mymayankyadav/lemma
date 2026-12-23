/** A local suggestion only: these words never create a task without its reading and confirmation. */
export function looksLikeTask(text:string):boolean{
  const words=text.trim();
  if(!words||/^(?:do\s+not|don['’]t|never|no\s+need\s+to)\b/i.test(words))return false;
  const action=/^(?:ask|book|bring|buy|call|check|collect|complete|do|email|finish|fix|give|look\s+(?:at|up)|make|pay|pick\s+up|post|practi[cs]e|prepare|read|remind|reply|return|review|send|study|take|write)\b/i;
  const day=/\b(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|this\s+evening)\b/i;
  const time=/\b(?:at\s+\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?|\d{1,2}:\d{2}|\d{1,2}\s*[ap]\.?m\.?)\b/i;
  return action.test(words)||day.test(words)||time.test(words);
}

export function suggestedNotes<T extends {id:string;text:string}>(notes:readonly T[],left:ReadonlySet<string>):T[]{
  return notes.filter(note=>!left.has(note.id)&&looksLikeTask(note.text));
}
