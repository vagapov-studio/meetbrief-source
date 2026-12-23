import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterTasks,getOwners,ownerPalette,isUrgentDeadline,matchOwnOwner,isOwn} from '../public/task-filters.js';
const tasks=[
  {task:'Первый',owner:'Борис',deadline:null},
  {task:'Второй',owner:null,deadline:'до пятницы'},
  {task:'Третий',owner:'Аня',deadline:'к среде'},
  {task:'Четвёртый',owner:'Аня',deadline:null}
];
test('filters owners, absent owners and presence of deadlines without mutating original',()=>{
  assert.deepEqual(getOwners(tasks),['Аня','Борис']);
  assert.deepEqual(filterTasks(tasks,{owner:'owner:Аня',deadline:'with'}).map(x=>x.index),[2]);
  assert.deepEqual(filterTasks(tasks,{owner:'unassigned'}).map(x=>x.index),[1]);
  assert.deepEqual(filterTasks(tasks,{deadline:'without'}).map(x=>x.index),[0,3]);
  assert.deepEqual(filterTasks(tasks,{owner:'unassigned',deadline:'without'}),[]);
  assert.deepEqual(filterTasks(tasks).map(x=>x.index),[0,1,2,3]);
});
test('sorts stably by owner or deadline presence, not natural-language deadline chronology',()=>{
  assert.deepEqual(filterTasks(tasks,{sort:'owner'}).map(x=>x.index),[2,3,0,1]);
  assert.deepEqual(filterTasks(tasks,{sort:'deadline'}).map(x=>x.index),[1,2,0,3]);
  assert.deepEqual(tasks.map(x=>x.task),['Первый','Второй','Третий','Четвёртый']);
});

test('owner colors are deterministic, unique for sixteen distinct names and stable across reordered tasks',()=>{
  const names=Array.from({length:16},(_,i)=>'Участник '+i);
  const tasks=names.map(owner=>({owner}));
  const first=ownerPalette(tasks),second=ownerPalette([...tasks].reverse());
  assert.equal(new Set(names.map(first)).size,16);
  assert.deepEqual(names.map(first),names.map(second));
  assert.equal(first(names[0].toUpperCase()),first(names[0]));
  assert.equal(first(null),undefined);
});
test('urgency is only explicit and never inferred from ordinary deadlines or absence',()=>{
  for(const deadline of ['срочно','как можно скорее','до конца сегодня','немедленно'])assert.equal(isUrgentDeadline(deadline),true);
  for(const deadline of [null,'до пятницы','к 15:00','в ближайшие дни','не срочно','сегодня или завтра'])assert.equal(isUrgentDeadline(deadline),false);
});

test('owner sort prioritizes only conservative profile matches and title sort is alphabetical',()=>{
  const tasks=[{task:'Задача Б',owner:'Аня'},{task:'А задача',owner:'Радмир'},{task:'В задача',owner:null}];
  assert.equal(matchOwnOwner('Радмир Вагапов',tasks),'Радмир');
  assert.equal(matchOwnOwner('Радмир Вагапов',[...tasks,{task:'X',owner:'Радмир Иванов'}]),null);
  assert.equal(matchOwnOwner('Пётр', [{owner:'Петр'}]),'Петр');
  assert.equal(matchOwnOwner('Радмир Иванов',[{owner:'Радмир Петров'}]),null);
  assert.equal(matchOwnOwner(null,tasks),null);
  assert.equal(isOwn('Радмир','Радмир'),1);
  assert.deepEqual(filterTasks(tasks,{sort:'owner',myOwner:'Радмир'}).map(item=>item.index),[1,0,2]);
  assert.deepEqual(filterTasks(tasks,{sort:'alphabetical'}).map(item=>item.index),[1,2,0]);
});

test('Dasha exact match or a uniquely shortened first name; no match on conflicting names',()=>{
  assert.equal(matchOwnOwner('Даша Иванова',[{owner:'Даша'},{owner:'Мария'}]),'Даша');
  assert.equal(matchOwnOwner('Даша Иванова',[{owner:'Даша'},{owner:'Даша Смирнова'}]),null);
  assert.equal(matchOwnOwner('Даша Иванова',[{owner:'Даша Иванова'},{owner:'Даша Смирнова'}]),'Даша Иванова');
  const tasks=[{task:'А',owner:'Мария'},{task:'Я',owner:'Даша'},{task:'Б',owner:'Даша'}];
  const alphabetical=filterTasks(tasks,{sort:'alphabetical'});
  assert.deepEqual(alphabetical.filter(({task})=>isOwn(task.owner,'Даша')).map(({task})=>task.task),['Б','Я']);
});
