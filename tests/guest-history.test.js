import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGuestHistory,GUEST_HISTORY_KEY,isGuestHistoryAction} from '../public/guest-history.js';

function browserStorage(){
  const map=new Map();let blocked=false;
  return {getItem:key=>map.get(key)??null,setItem:(key,value)=>{if(blocked)throw new Error('quota');map.set(key,value);},map,block(){blocked=true;}};
}
const result={title:'Планирование',summary:'Согласовали макет.',tasks:[{task:'Подготовить макет',owner:'Аня',deadline:null,evidence:'Аня подготовит макет'}]};
test('guest history survives recreation, folders and full meeting CRUD, isolated by browser storage',async()=>{
  const storage=browserStorage();let sequence=0;
  const options={storage,uuid:()=>String(++sequence),now:()=>new Date('2026-12-22T12:00:00Z')};
  let history=createGuestHistory(options);
  assert.deepEqual(await history('list'),{meetings:[],folders:[{id:'default',name:'Общая',count:0}]});
  assert.equal(storage.map.size,0);
  const a=(await history('create-folder',{name:'Работа'})).folder;
  const b=(await history('create-folder',{name:'Личное'})).folder;
  await assert.rejects(history('create-folder',{name:'рАбОта'}),error=>error.status===409);
  const record=(await history('save',{title:'Планирование',text:'Аня подготовит макет.',result,folderId:a.id})).meeting;
  // Recreate module instance: only browser storage survives.
  history=createGuestHistory(options);
  assert.deepEqual((await history('open',{id:record.id})).meeting.result,result);
  assert.equal((await history('open',{id:record.id})).meeting.text,'Аня подготовит макет.');
  await history('rename',{id:record.id,title:'Новое название'});
  await history('move',{id:record.id,folderId:b.id});
  assert.equal((await history('list')).meetings[0].title,'Новое название');
  assert.equal((await history('list')).folders.find(f=>f.id===b.id).count,1);
  const another=createGuestHistory({...options,storage:browserStorage()});
  assert.deepEqual((await another('list')).meetings,[]);
  await assert.rejects(another('open',{id:record.id}),error=>error.status===404);
  await history('delete',{id:record.id});
  assert.deepEqual((await history('list')).meetings,[]);
  assert.ok(storage.map.has(GUEST_HISTORY_KEY));
  assert.equal(isGuestHistoryAction('login'),false);assert.equal(isGuestHistoryAction('session'),false);assert.equal(isGuestHistoryAction('save'),true);
});

test('guest quota and invalid folder failures preserve the existing local history',async()=>{
  const storage=browserStorage();let sequence=0;const history=createGuestHistory({storage,uuid:()=>String(++sequence)});
  const data={title:'Планирование',text:'Аня подготовит макет.',result};
  const saved=(await history('save',data)).meeting;
  await assert.rejects(history('save',{...data,folderId:'unknown'}),error=>error.status===404);
  storage.block();
  await assert.rejects(history('rename',{id:saved.id,title:'Нельзя сохранить'}),error=>error.status===507);
  assert.equal((await history('open',{id:saved.id})).meeting.title,'Планирование');
  await assert.rejects(history('delete',{id:saved.id}),error=>error.status===507);
  assert.equal((await history('list')).meetings.length,1);
});

test('guest unavailable or corrupt storage fails safely instead of replacing data',async()=>{
  const storage=browserStorage();storage.setItem(GUEST_HISTORY_KEY,'invalid');
  const history=createGuestHistory({storage});
  await assert.rejects(history('list'),error=>error.status===503);
  assert.equal(storage.getItem(GUEST_HISTORY_KEY),'invalid');
});
