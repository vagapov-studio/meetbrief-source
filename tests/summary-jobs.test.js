import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSummaryJobs,createMemoryJobStore} from '../server/summary-jobs.js';
import {requestMeeting} from '../public/summary-client.js';

const now=1797975000000;
const good=now+'-'+'a'.repeat(64);
const other=now+'-'+'b'.repeat(64);
const result={title:'Тестовая встреча',summary:'Уникальный итог.',tasks:[]};
const req=(body)=>new Request('https://meetbrief.test/api/summary-background',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('duplicate job is charged once and encrypted result is available to its requester only',async()=>{
  const store=createMemoryJobStore();let calls=0;
  const jobs=createSummaryJobs({store,now:()=>now,runModel:async()=>{calls++;return result;}});
  await Promise.all([jobs.run(req({token:good,text:'Вымышленный текст'})),jobs.run(req({token:good,text:'Вымышленный текст'}))]);
  assert.equal(calls,1);
  const keys=await store.list('jobs/');assert.equal(keys.length,1);
  const saved=JSON.stringify(await store.get(keys[0]));
  assert.ok(!saved.includes(result.summary)&&!saved.includes(good)&&!saved.includes('Вымышленный текст'));
  assert.equal((await jobs.status(req({token:other}))).status,202);
  const response=await jobs.status(req({token:good}));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),result);
  assert.deepEqual(await store.get(keys[0]),{state:'consumed'});
  assert.equal((await jobs.status(req({token:good}))).status,410);
});
test('invalid text and expired tokens do not reach the model',async()=>{
  const store=createMemoryJobStore();
  const jobs=createSummaryJobs({store,now:()=>now,runModel:async()=>assert.fail('Model must not be called')});
  await jobs.run(req({token:good,text:'  '}));
  const invalid=await jobs.status(req({token:good}));assert.equal(invalid.status,400);
  assert.equal((await jobs.status(req({token:(now-601000)+'-'+'c'.repeat(64)}))).status,410);
});
test('client starts one job and polls until ready even if evaluation takes longer than 30 seconds',async()=>{
  let t=now, starts=0,polls=0;
  const output=await requestMeeting('Вымышленный текст',{now:()=>t,sleep:async ms=>{t+=ms;},fetcher:async(path)=>{
    if(path==='/api/summary-background'){starts++;return new Response(null,{status:202});}
    polls++;return polls<8?new Response(null,{status:202}):Response.json(result);
  }});
  assert.equal(starts,1);assert.equal(polls,8);assert.ok(t-now>30_000);assert.deepEqual(output,result);
});
