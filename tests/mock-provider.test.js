import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../server/summary.js';
import { createMockProvider } from '../server/mock-provider.mjs';

const env = {OPENAI_API_KEY:'mock-fixture-only'};
const full = 'Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму. Мария отправит клиенту письмо до четверга.';

test('full mock fixture is anchored to transcript evidence, with only assigned deadline', async () => {
  const result = await summarize(full,{env,fetcher:createMockProvider({delayMs:0})});
  assert.equal(result.tasks.length,3);
  assert.deepEqual(result.tasks.map(task=>task.deadline),[null,null,'до четверга']);
  assert.match(result.summary,/в пятницу/);
});

test('partial mock fixture with deliberate error retries successfully without adding invented tasks', async () => {
  const fetcher = createMockProvider({delayMs:0});
  const transcript = '[проверка ошибки] Аня подготовит макет.';
  await assert.rejects(summarize(transcript,{env,fetcher}), error => error.status === 502);
  const result = await summarize(transcript,{env,fetcher});
  assert.deepEqual(result.tasks,[{task:'Подготовить макет',owner:'Аня',deadline:null,evidence:'Аня подготовит макет',details:null}]);
  assert.doesNotMatch(result.summary,/пятницу|Борис|Мария/);
});

test('unrecognized mock transcript is explicitly not analyzed; no-task fixture returns no tasks', async () => {
  const fetcher=createMockProvider({delayMs:0});
  const unknown=await summarize('Передали проект новому сотруднику.',{env,fetcher});
  assert.match(unknown.summary,/не анализируется/);
  assert.deepEqual(unknown.tasks,[]);
  const empty=await summarize('Обсудили результаты квартала. Продажи выросли. Новых поручений не было.',{env,fetcher});
  assert.match(empty.summary,/новых поручений нет/);
  assert.deepEqual(empty.tasks,[]);
});

test('short five-person meeting returns eleven grounded tasks with 10 assigned and one unassigned',async () => {
  const {EXAMPLE}=await import('../public/example.js');
  assert.ok(EXAMPLE.length>=1500 && EXAMPLE.length<=2000);
  const result=await summarize(EXAMPLE,{env,fetcher:createMockProvider({delayMs:0})});
  assert.equal(result.tasks.length,11);
  assert.equal(result.title,'Запуск сервиса записи');
  assert.deepEqual(result.tasks.slice(0,3).map(item=>item.deadline),[null,null,'до четверга']);
  assert.ok(result.tasks.some(item=>item.owner===null && item.deadline===null));
  const owners=Object.fromEntries([...new Set(result.tasks.map(item=>item.owner).filter(Boolean))].map(owner=>[owner,result.tasks.filter(item=>item.owner===owner).length]));
  assert.deepEqual(owners,{'Аня':2,'Борис':2,'Мария':2,'Кирилл':3,'Елена':1});
  assert.ok(result.tasks.every(item=>EXAMPLE.includes(item.evidence)));
  assert.ok(result.tasks.filter(item=>item.details).length>=8);
  assert.ok(result.tasks.filter(item=>item.details).every(item=>Object.values(item.details).filter(Boolean).every(detail=>EXAMPLE.includes(detail.evidence)&&typeof detail.text==='string')));
  assert.match(result.summary,/\n\n/);
});
