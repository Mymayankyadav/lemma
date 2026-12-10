const originalFetch=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??String(input));
 if(url.hostname==='raw.githubusercontent.com'&&url.pathname.endsWith('/board/tasks.json'))return new Response(JSON.stringify({tasks:{}}),{status:200,headers:{'content-type':'application/json'}});
 if(url.hostname!=='127.0.0.1'&&url.hostname!=='localhost')throw Error('External transport forbidden in local bug-hunt fixture: '+url.origin);
 return originalFetch(input,init);
};
