import {isObject, matchesInput, type InputSchema, type JsonObject} from './life-schema.ts';

const operations = ['start','plan','status','add_source','note','report','finish','stop'] as const;
export type ResearchOperation = typeof operations[number];
export const isResearchOperation = (op: unknown): op is ResearchOperation =>
  operations.some(operation => operation === op);

const id: InputSchema = {type:'string',format:'uuid'};
const string = (maxLength: number): InputSchema => ({type:'string',minLength:1,maxLength,pattern:'\\S'});
const array = (items: InputSchema, maxItems: number, minItems = 0): InputSchema =>
  ({type:'array',items,maxItems,minItems});
const object = (properties: Record<string,InputSchema>, required = Object.keys(properties)): InputSchema =>
  ({type:'object',properties,required,additionalProperties:false});
const originList = array(string(267),20);
const citation = object({source_id:id,quote:string(500)});
const statement = object({text:string(1800),citations:array(citation,8,1)});

const dataSchemas: Record<ResearchOperation,InputSchema> = {
  start: object({question:string(1000),depth:{enum:['quick','standard','deep']},prefer:originList,avoid:originList,
    visible:{type:'boolean'}},['question','depth']),
  plan: object({sub_questions:array(string(300),6)}),
  status: object({}),
  add_source: object({url:string(2048),used_for:string(120),finding:object({
    line:{...string(120),pattern:'^[^\\p{Cc}]+$'},
    confidence:{enum:['agree','own_page','differs','did_not_open']},
  })},['url']),
  note: object({text:string(1000),source_id:id,used_for:string(120)},['text']),
  report: object({summary:string(2400),findings:array(statement,24),disagreements:array(statement,16),
    unverified:array(string(1000),16)}),
  finish: object({}),
  stop: object({}),
};

export const researchInstructions =
    'When Research is available, send run_id after start. Data fields by op. ' +
    'start(question,depth,prefer?,avoid?,visible?). plan(sub_questions). add_source(url,used_for?). ' +
    'note(text,source_id?,used_for?). report(summary,findings,disagreements,unverified). Findings and disagreements use ' +
    '{text,citations:[{source_id,quote}]}. Unverified is a text list. Choose quick, standard or deep. Status, finish and stop take no data.';

export const researchTool = {
  description: 'Read-only ai:public pages on approved sites. Lookup access. Propose for reports. Never identify people by face or compile personal details about a private person. Quote sources only. ' +
    'Data fields by op. See instructions.',
  inputSchema: object({op:{enum:operations},run_id:id,data:{type:'object'}},['op']),
  annotations: {destructiveHint:false,openWorldHint:true},
};

export function validResearchInput(args: JsonObject): boolean {
  if (!matchesInput(researchTool.inputSchema,args) || !isResearchOperation(args.op)) return false;
  if (args.op === 'start' ? args.run_id !== undefined : args.run_id === undefined) return false;
  const data = args.data ?? {};
  return isObject(data) && matchesInput(dataSchemas[args.op],data) &&
    (args.op !== 'add_source' || data.finding === undefined ||
      isObject(data.finding) && typeof data.finding.line === 'string' && !!data.finding.line.trim()) &&
    (args.op !== 'note' || data.used_for === undefined || data.source_id !== undefined);
}
