import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarize} from '../server/summary.js';

test('fast GPT can return structured JSON incrementally across UTF-8 chunks',async()=>{
 const wanted={title:'Тест',summary:'Встреча, поручений нет.',tasks:[]};
 const content=JSON.stringify(wanted);
 const events=[{choices:[{delta:{content:content.slice(0,23)},finish_reason:null}]},{choices:[{delta:{content:content.slice(23)},finish_reason:null}]},{choices:[{delta:{},finish_reason:'stop'}]}];
 const raw=events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n';
 const bytes=new TextEncoder().encode(raw);
 const response=new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close();}}),{headers:{'Content-Type':'text/event-stream'}});
 const result=await summarize('Встреча, поручений нет.',{env:{OPENAI_API_KEY:'local-fixture'},fetcher:async(_url,opts)=>{
  const body=JSON.parse(opts.body);assert.equal(body.model,'gpt-6-luna');assert.equal(body.stream,true);assert.equal(body.reasoning_effort,'none');
  return response;
 }});
 assert.deepEqual(result,wanted);
});
