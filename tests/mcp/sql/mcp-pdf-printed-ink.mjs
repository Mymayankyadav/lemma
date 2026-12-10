import {inflateSync} from 'node:zlib'
import assert from 'node:assert/strict'
import './fixtures/edge-imports.mjs'
const {readerPageImages}=await import('../../../supabase/functions/mcp/reader-pdf.ts')
// PyMuPDF-generated synthetic page. Blue rectangle, three visibility-controlled Ink strokes, plus Line, Square and Circle shapes.
const bytes=Buffer.from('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b2JqCgoxNCAwIG9iago8PC9UeXBlL0Fubm90L1N1YnR5cGUvU3F1YXJlL1JlY3RbNzkgNDMgMTE2IDczXS9SRFsxLjUgMS41IDEuNSAxLjVdL05NKGZpdHotQTQpL0NbMCAuNSAuNV0vUCA0IDAgUi9GIDQvQVA8PC9OIDE1IDAgUj4+L0JTPDwvVyAzL1MvUz4+Pj4KZW5kb2JqCgoxNSAwIG9iago8PC9UeXBlL1hPYmplY3QvU3VidHlwZS9Gb3JtL0JCb3hbNzkgNDMgMTE2IDczXS9NYXRyaXhbMSAwIDAgMSAwIDBdL0xlbmd0aCAzOC9GaWx0ZXIvRmxhdGVEZWNvZGU+PgpzdHJlYW0KeJwzVijnMlDQMwWhIHcuCwMgbWICJIxNFIzMFYpSuYK5AH45BvIKZW5kc3RyZWFtCmVuZG9iagoKMTYgMCBvYmoKPDwvVHlwZS9Bbm5vdC9TdWJ0eXBlL0NpcmNsZS9SZWN0WzEzNCA0MyAxNzEgNzNdL1JEWzEuNSAxLjUgMS41IDEuNV0vTk0oZml0ei1BNSkvQ1suNSAwIC41XS9QIDQgMCBSL0YgNC9BUDw8L04gMTcgMCBSPj4vQlM8PC9XIDMvUy9TPj4+PgplbmRvYmoKCjE3IDAgb2JqCjw8L1R5cGUvWE9iamVjdC9TdWJ0eXBlL0Zvcm0vQkJveFsxMzQgNDMgMTcxIDczXS9NYXRyaXhbMSAwIDAgMSAwIDBdL0xlbmd0aCAxMDYvRmlsdGVyL0ZsYXRlRGVjb2RlPj4Kc3RyZWFtCnicVU65EYAwDOs9RSbwRYmdZwJ6GIGamvUxecjR6GTZkhXdTazOO4N9I2gwkmFwERK4lKCpC0jVMCmL+jJHLe6kQT2rVLyb6RN5fS2zUTuVyECWISDqz9nHltno+vb5epfV86SDHqkPJZUKZW5kc3RyZWFtCmVuZG9iagoKeHJlZgowIDE4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNiAwMDAwMCBuIAowMDAwMDAwMDYyIDAwMDAwIG4gCjAwMDAwMDAxMTQgMDAwMDAgbiAKMDAwMDAwMDEzNSAwMDAwMCBuIAowMDAwMDAwMjkwIDAwMDAwIG4gCjAwMDAwMDA0MDIgMDAwMDAgbiAKMDAwMDAwMDU3NSAwMDAwMCBuIAowMDAwMDAwNzU5IDAwMDAwIG4gCjAwMDAwMDA5MzMgMDAwMDAgbiAKMDAwMDAwMTEyMCAwMDAwMCBuIAowMDAwMDAxMjk4IDAwMDAwIG4gCjAwMDAwMDE0ODggMDAwMDAgbiAKMDAwMDAwMTYzMiAwMDAwMCBuIAowMDAwMDAxODA1IDAwMDAwIG4gCjAwMDAwMDE5NTggMDAwMDAgbiAKMDAwMDAwMjEzMCAwMDAwMCBuIAowMDAwMDAyMjg0IDAwMDAwIG4gCgp0cmFpbGVyCjw8L1NpemUgMTgvUm9vdCAxIDAgUi9JRFs8NUZDMjk0MTg1MDVBN0VDMzhGQzNBNjVDNzdDMjg1NkI+PEQ1MzQzNkI0M0IyNUVGOTUzQzIxRjhFNEZDODU4MEE2Pl0+PgpzdGFydHhyZWYKMjUyNgolJUVPRgo=','base64')
const owner='11111111-1111-4111-8111-111111111111',book='22222222-2222-4222-8222-222222222222',project='33333333-3333-4333-8333-333333333333'
const db={from:table=>{
 const query={select:()=>query,order:()=>query,neq:()=>query,eq:()=>query,range:()=>({data:[{id:project,slug:'lessons',title:'Lessons',status:'active'}],error:null}),limit:()=>({data:[{id:book,short:'notes',title:'Worked proof',storage_path:owner+'/'+book+'.pdf',page_count:1}],error:null})};return query;
},storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:'http://localhost.local/document'},error:null})})}};
globalThis.fetch=async url=>{assert.equal(String(url),'http://localhost.local/document');return new Response(bytes,{headers:{'Content-Type':'application/pdf','Content-Length':String(bytes.length)}})};
const blocks=await readerPageImages({db,userId:owner},{project:'lessons',source:'notes',from:'1',pdf:true});
assert.equal(blocks[1].type,'image');
const png=Buffer.from(blocks[1].data,'base64'),width=png.readUInt32BE(16),height=png.readUInt32BE(20);
const payloads=[];for(let at=8;at<png.length;){const n=png.readUInt32BE(at);if(png.toString('ascii',at+4,at+8)==='IDAT')payloads.push(png.subarray(at+8,at+8+n));at+=12+n}
const pixels=inflateSync(Buffer.concat(payloads)),colors={red:0,blue:0,green:0,magenta:0,line:0,square:0,circle:0};
for(let y=0;y<height;y++){
 const offset=y*(1+4*width);assert.equal(pixels[offset],1,'pdfPng uses the four-channel PNG Sub filter');
 const row=pixels.subarray(offset+1,offset+1+4*width);
 for(let i=4;i<row.length;i++)row[i]=(row[i]+row[i-4])&255;
 for(let x=0;x<row.length;x+=4){const [r,g,b]=row.subarray(x,x+3);
  if(r>200&&g<35&&b<35)colors.red++;if(b>200&&r<35&&g<35)colors.blue++;
  if(r>220&&g>95&&g<160&&b<30)colors.line++;
  if(r<35&&g>95&&g<160&&b>95&&b<160)colors.square++;
  if(r>95&&r<160&&g<35&&b>95&&b<160)colors.circle++;
  if(g>200&&r<35&&b<35)colors.green++;if(r>200&&g<35&&b>200)colors.magenta++;
 }
}
console.log(JSON.stringify(colors));
assert(colors.blue>500,'the independent page content rendered');
assert(colors.red>300,'visible printable study ink is present in the MCP raster');
assert(colors.green>300,'visible nonprinting ink follows the Reader display intent');
for(const shape of ['line','square','circle'])assert(colors[shape]>200,shape+' visible static appearance is present');
assert.equal(colors.magenta,0,'hidden ink stays excluded');
console.log('PASS visible printable and nonprinting Ink preserved with hidden Ink absent');
