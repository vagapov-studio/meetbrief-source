import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, validateTranscript, normalizeResult, summarize, completionURL, MAX_CHARS, RESULT_SCHEMA, normalizeTaskDetails } from '../server/summary.js';
import { createHandler } from '../server/http.js';
import netlifyHandler, { config,netlifyModelEnvironment } from '../server/functions/summary.mjs';

const sample = 'Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму. Мария отправит клиенту письмо до четверга.';
const task = {
  task:'Подготовить макет',
  owner:'Аня',
  deadline:null,
  evidence:'Аня подготовит макет',
  ownerEvidence:'Аня подготовит макет',
  deadlineEvidence:null
};
const data = {title:'Итоги встречи',summary:'Релиз в пятницу.',tasks:[task]};
const env = {OPENAI_API_KEY:'fixture-test-key',OPENAI_BASE_URL:'https://example.test',OPENAI_MODEL:'gpt-6.1-sol'};
const provider = (value, finish_reason = 'stop') => new Response(JSON.stringify({choices:[{finish_reason,message:{content:JSON.stringify(value)}}]}));
const request = (body, init = {}) => new Request('https://meetbrief.test/api/summary',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),...init});
const noLimit = options => createHandler({useLocalLimit:false,...options});

test('empty, whitespace, wrong type, oversized input is rejected', () => {
  for (const value of ['', '   \n', null, 12, 'x'.repeat(MAX_CHARS + 1)]) assert.throws(()=>validateTranscript(value),e=>e.status===400);
  assert.equal(validateTranscript('  Встреча.  '),'Встреча.');
});
test('task evidence retained; missing owner/deadline remain null', () => {
  assert.deepEqual(normalizeResult(data,sample).tasks[0],{task:task.task,owner:'Аня',deadline:null,evidence:task.evidence,details:null});
  assert.deepEqual(normalizeResult({title:'Итоги встречи',summary:'Решили продолжать.',tasks:[{...task,owner:null,ownerEvidence:null}]},sample).tasks[0].owner,null);
});
test('global release date is not accepted as task deadline', () => {
  const result = normalizeResult({title:'Итоги встречи',summary:'Релиз в пятницу.',tasks:[{...task,deadline:'в пятницу',deadlineEvidence:'Договорились выпустить первую версию в пятницу'}]},sample);
  assert.equal(result.tasks[0].deadline,null);
});
test('deadline actually assigned is retained', () => {
  const item = {task:'Отправить клиенту письмо',owner:'Мария',deadline:'до четверга',evidence:'Мария отправит клиенту письмо до четверга',ownerEvidence:'Мария отправит клиенту письмо',deadlineEvidence:'Мария отправит клиенту письмо до четверга'};
  assert.equal(normalizeResult({title:'Итоги встречи',summary:'Поручения согласованы.',tasks:[item]},sample).tasks[0].deadline,'до четверга');
});
test('invented name is not displayed', () => {
  assert.equal(normalizeResult({title:'Итоги встречи',summary:'Итоги.',tasks:[{...task,owner:'Вася',ownerEvidence:'Вася подготовит макет'}]},sample).tasks[0].owner,null);
});
test('unsupported task excerpt rejected and invalid result rejected', () => {
  assert.throws(()=>normalizeResult({title:'Итоги встречи',summary:'Итоги.',tasks:[{...task,evidence:'Фальшивая цитата'}]},sample));
  assert.throws(()=>normalizeResult({title:'Итоги встречи',summary:' ',tasks:[]},sample));
  assert.throws(()=>normalizeResult({title:'Итоги встречи',summary:'Итоги.',tasks:null},sample));
});
test('empty tasks returned unchanged', () => {
  assert.deepEqual(normalizeResult({title:'Итоги встречи',summary:'Подвели итоги.',tasks:[]},'Подвели итоги.'),{title:'Итоги встречи',summary:'Подвели итоги.',tasks:[]});
});
test('server uses strict JSON schema, bounded output and server-side key', async () => {
  let captured;
  const result = await summarize(sample,{env,fetcher:async (url,options)=>{captured={url,options,body:JSON.parse(options.body)};return provider(data);}});
  assert.equal(result.tasks[0].owner,'Аня');
  assert.equal(captured.url,'https://example.test/v1/chat/completions');
  assert.equal(captured.options.headers.Authorization,'Bearer fixture-test-key');
  assert.equal(captured.body.model,'gpt-6.1-sol');
  assert.equal(captured.body.response_format.json_schema.strict,true);
  assert.equal(captured.body.messages[1].content,sample);
  assert.equal(captured.body.max_completion_tokens,3500);
  assert.ok(captured.options.signal);
  assert.match(captured.body.messages[0].content,/Срок релиза/);
  assert.equal(completionURL('https://example.test/v1/'),'https://example.test/v1/chat/completions');
});
test('missing key, malformed output, provider limits and timeout handled safely', async () => {
  const noFetch = async()=>{assert.fail('provider must not be called');};
  await assert.rejects(summarize(sample,{env:{},fetcher:noFetch}),e=>e.status===503);
  await assert.rejects(summarize(sample,{env,fetcher:async()=>provider(data,'length')}),e=>e.status===502);
  await assert.rejects(summarize(sample,{env,fetcher:async()=>new Response('malformed')}),e=>e.status===502);
  await assert.rejects(summarize(sample,{env,fetcher:async()=>new Response('provider private error',{status:429})}),e=>e.status===429 && !e.message.includes('private'));
  await assert.rejects(summarize(sample,{env,fetcher:async()=>{throw new DOMException('TIMEOUT','TimeoutError');}}),e=>e.status===504);
});
test('HTTP: malformed or blank input never reaches model', async () => {
  const handle = noLimit({runModel:async()=>assert.fail('not called')});
  for (const value of ['  ', '', null]) assert.equal((await handle(request({text:value}))).status,400);
  assert.equal((await handle(request({}, {body:'{bad'}))).status,400);
  assert.equal((await handle(request({text:sample},{headers:{'content-type':'text/plain'}}))).status,415);
  assert.equal((await handle(new Request('https://meetbrief.test/api/summary'))).status,405);
  assert.equal((await handle(request({text:sample},{headers:{'content-type':'application/json',origin:'https://third-party.test'}}))).status,403);
});
test('HTTP: response no-cache, successful normalized data, safe retry failure', async () => {
  let times = 0;
  const handle = noLimit({runModel:async()=>{if (++times===1) throw new ApiError(502,'Повторите запрос.');return {title:'Итоги встречи',summary:'Итоги.',tasks:[]};}});
  const first = await handle(request({text:sample}));
  assert.equal(first.status,502);
  assert.equal((await first.json()).error,'Повторите запрос.');
  const second = await handle(request({text:sample}));
  assert.equal(second.status,200);
  assert.equal(second.headers.get('cache-control'),'no-store');
  assert.deepEqual(await second.json(),{title:'Итоги встречи',summary:'Итоги.',tasks:[]});
});
test('Netlify adapter routes and enforces request limit declaration; invalid input handled', async () => {
  assert.deepEqual(config,{path:'/api/summary',rateLimit:{windowLimit:5,windowSize:60,aggregateBy:['ip','domain']}});
  assert.equal((await netlifyHandler(request({text:'  '}))).status,400);
});

test('meeting title is required, concise and single-line',()=>{
  assert.equal(normalizeResult({title:'Подготовка к релизу',summary:'Договорились',tasks:[]},sample).title,'Подготовка к релизу');
  for(const title of [undefined,' ','a'.repeat(101),'Первая\nвторая'])assert.throws(()=>normalizeResult({title,summary:'Итоги.',tasks:[]},sample));
  assert.ok(RESULT_SCHEMA.required.includes('title'));
});


test('task details retain only grounded nearby extra excerpts, not duplicate or invented text',()=>{
  const transcript='На мобильном экране кнопка далеко. Аня подготовит макет. Сделать компактную карточку. '+('x '.repeat(900))+'Далёкая задача.';
  assert.deepEqual(normalizeTaskDetails({action:'Сделать компактную карточку.',goal:'Выдуманная причина.',context:'На мобильном экране кнопка далеко.'},transcript,task.evidence),{action:'Сделать компактную карточку.',goal:null,context:'На мобильном экране кнопка далеко.'});
  assert.equal(normalizeTaskDetails({action:'Аня подготовит макет',goal:'Далёкая задача.',context:'z'.repeat(321)},transcript,task.evidence),null);
  assert.equal(normalizeTaskDetails(undefined,transcript,task.evidence),null);
  assert.ok(RESULT_SCHEMA.properties.tasks.items.required.includes('details'));
});


test('neutral paraphrase retained only with exact nearby source evidence; legacy strings still work',()=>{
  const transcript='Аня подготовит макет. Кнопка далеко от меню. Сделать компактную карточку.';
  const details=normalizeTaskDetails({action:{text:'Переработать карточку в компактный формат.',evidence:'Сделать компактную карточку.'},goal:{text:'Вымышленная цель.',evidence:'Выдуманный источник.'},context:'Кнопка далеко от меню.'},transcript,task.evidence);
  assert.deepEqual(details,{action:{text:'Переработать карточку в компактный формат.',evidence:'Сделать компактную карточку.'},goal:null,context:'Кнопка далеко от меню.'});
  assert.equal(normalizeTaskDetails({action:{text:'Без источника',evidence:null}},transcript,task.evidence),null);
});


test('Netlify defaults to the injected Gateway and fails closed rather than using a direct key',()=>{
  const unconfigured=netlifyModelEnvironment({OPENAI_API_KEY:'direct-fixture',OPENAI_BASE_URL:'https://direct.example'});
  assert.equal(unconfigured.OPENAI_API_KEY,'');
  const configured=netlifyModelEnvironment({OPENAI_API_KEY:'direct-fixture',NETLIFY_AI_GATEWAY_KEY:'gateway-fixture',NETLIFY_AI_GATEWAY_URL:'https://gateway.example'});
  assert.equal(configured.OPENAI_API_KEY,'gateway-fixture');
  assert.equal(configured.OPENAI_BASE_URL,'https://gateway.example');
  const explicit=netlifyModelEnvironment({MEETBRIEF_GATEWAY_ONLY:'false',OPENAI_API_KEY:'direct-fixture'});
  assert.equal(explicit.OPENAI_API_KEY,'direct-fixture');
});


test('Netlify adapter preserves input error status and no-store JSON response headers',async()=>{
  const response=await netlifyHandler(request({text:'  '}));
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/Введите текст/);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match(response.headers.get('content-type'),/application\/json/);
});


test('provider HTML proxy failures are explicit, safe, and retryable without a fake result',async()=>{
  for(const [status,expected,pattern] of [[504,504,/слишком много времени/],[502,502,/временно недоступен/],[503,502,/временно недоступен/]]){
    await assert.rejects(summarize(sample,{env,fetcher:async()=>new Response('<html>secret-provider-error</html>',{status})}),error=>error.status===expected&&pattern.test(error.message)&&!error.message.includes('secret-provider-error'));
  }
});

test('prompt explicitly includes agreed assignments without owner/deadline and requires completeness check',async()=>{
  const text='Добавим подсказку, ответственного выберем позже. Игорь проверит форму до среды. Идею логотипа отклонили.';
  const model={title:'Задачи',summary:'Согласовали подсказку и проверку.',tasks:[
    {task:'Добавить подсказку',owner:null,deadline:null,evidence:'Добавим подсказку',ownerEvidence:null,deadlineEvidence:null,details:{action:null,goal:null,context:null}},
    {task:'Проверить форму',owner:'Игорь',deadline:'до среды',evidence:'Игорь проверит форму до среды',ownerEvidence:'Игорь',deadlineEvidence:'до среды',details:{action:null,goal:null,context:null}}
  ]};
  const output=await summarize(text,{env,fetcher:async(_url,options)=>{
    const prompt=JSON.parse(options.body).messages[0].content;
    assert.match(prompt,/согласованные действия даже без ответственного или срока/i);
    assert.match(prompt,/каждое согласованное поручение из резюме есть и в tasks/i);
    assert.match(prompt,/Отклонённые предложения/);
    return provider(model);
  }});
  assert.equal(output.tasks.length,2);
  assert.equal(output.tasks[0].owner,null);
  assert.equal(output.tasks[0].deadline,null);
  assert.equal(output.tasks[1].owner,'Игорь');
  assert.equal(output.tasks[1].deadline,'до среды');
});


test('slow model has sufficient time to complete a meeting analysis',async t=>{
  let requestedTimeout;
  t.mock.method(AbortSignal,'timeout',ms=>{requestedTimeout=ms;return new AbortController().signal;});
  const result=await summarize(sample,{env,timeoutMs:52_000,fetcher:async()=>provider(data)});
  assert.equal(result.tasks[0].owner,'Аня');
  assert.equal(requestedTimeout,52_000);
});
