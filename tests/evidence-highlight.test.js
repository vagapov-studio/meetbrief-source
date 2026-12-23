import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findEvidenceRange,getEvidenceExcerpt} from '../public/evidence-highlight.js';
test('evidence highlight uses exact original source range and safe whitespace/case fallback',()=>{
  const text='Встреча. Аня подготовит макет.\nМария  отправит\nписьмо.';
  const exact=findEvidenceRange(text,'Аня подготовит макет');
  assert.equal(text.slice(exact.start,exact.end),'Аня подготовит макет');
  const fallback=findEvidenceRange(text,'мария отправит письмо');
  assert.equal(text.slice(fallback.start,fallback.end),'Мария  отправит\nписьмо');
  assert.equal(findEvidenceRange(text,'Мария согласует письмо'),null);
  assert.equal(findEvidenceRange(text,''),null);
});
test('quoted metacharacters are literal, not regular expressions',()=>{
  const source='Встреча: (a+b)? [да]';
  const range=findEvidenceRange(source,'(A+B)? [да]');
  assert.equal(source.slice(range.start,range.end),'(a+b)? [да]');
  assert.equal(findEvidenceRange(source,'.*'),null);
});


test('source quote attribution uses only real matching timestamp/speaker and omits ambiguity',()=>{
  const transcript='09:31 — Елена: Релиз в пятницу.\n09:33 — Елена: Аня подготовит макет.\n[09:34:12] Борис: Проверю форму.';
  assert.deepEqual(getEvidenceExcerpt(transcript,'Аня подготовит макет'),{quote:'Аня подготовит макет',timestamp:'09:33',speaker:'Елена'});
  assert.deepEqual(getEvidenceExcerpt(transcript,'Проверю форму'),{quote:'Проверю форму',timestamp:'09:34:12',speaker:'Борис'});
  assert.deepEqual(getEvidenceExcerpt('Аня подготовит макет.','Аня подготовит макет'),{quote:'Аня подготовит макет',timestamp:null,speaker:null});
  assert.equal(getEvidenceExcerpt(transcript+'\n09:55 — Олег: Аня подготовит макет.','Аня подготовит макет').timestamp,null);
});
