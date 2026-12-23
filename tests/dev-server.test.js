import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {readFile} from 'node:fs/promises';

test('local mock server serves all browser module imports and long fixture', { timeout: 10_000 }, async t => {
  const child = spawn(process.execPath, ['server/dev.mjs','--mock'], {
    env: {...process.env, PORT:'0'}, stdio:['ignore','pipe','pipe']
  });
  t.after(() => child.kill());
  const base = await new Promise((resolve,reject) => {
    let output='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.on('error',reject);
    child.on('exit',code => reject(new Error('dev server exited: '+code)));
  });
  const index=await fetch(base);
  assert.equal(index.status,200);
  const markup=await index.text();assert.match(markup, /id="mock-notice" title=/);assert.match(markup,/id="demo-confirm-link"/);
  for(const path of ['/app.js','/summary-client.js','/meeting-export.js','/example.js','/task-filters.js','/account-ui.js','/guest-history.js','/paste-limit.js','/evidence-highlight.js']) {
    const asset=await fetch(base+path);
    assert.equal(asset.status,200,path);
    assert.match(asset.headers.get('content-type'),/^application\/javascript/);
    assert.ok((await asset.text()).length > 100);
  }
  const {EXAMPLE}=await import('../public/example.js');
  const response=await fetch(base+'/api/summary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:EXAMPLE})});
  assert.equal(response.status,200);
  assert.equal((await response.json()).tasks.length,11);
  // Браузер получает подтверждение сразу, а результат — отдельным запросом.
  const token=Date.now()+'-'+'a'.repeat(64);
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const queued=await post('/api/summary-background',{token,text:EXAMPLE});
  assert.equal(queued.status,202);
  let result;
  for(let i=0;i<30;i++){
    const poll=await post('/api/summary-status',{token});
    assert.ok([200,202].includes(poll.status));
    if(poll.status===200){result=await poll.json();break;}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(result.tasks.length,11);
  assert.equal((await post('/api/summary-status',{token})).status,410);
  const session=await fetch(base+'/api/account',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({action:'session'})});
  assert.equal(session.status,200);assert.deepEqual(await session.json(),{user:null,registrationAvailable:true});
  for(const path of ['/rules.html','/privacy.html']){const response=await fetch(base+path);assert.equal(response.status,200);assert.match(await response.text(),/MeetBrief/);}
  const missing=await fetch(base+'/.env.local');
  assert.equal(missing.status,404);
});


test('production HTML contains no demo notice or mock OTP code; local mock is isolated',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="mock-notice"|id="otp-demo"|id="otp-dev-code"|id="demo-confirm-link"/);
  for(const path of ['../server/functions/summary.mjs','../server/functions/account.mjs']){
    const source=await readFile(new URL(path,import.meta.url),'utf8');
    assert.doesNotMatch(source,/mock-provider|devOtp|mode=mock/);
  }
});
