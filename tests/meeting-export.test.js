import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toText} from '../public/meeting-export.js';
test('full export includes grounded additional details and handles older/no-task records',()=>{
  const result={title:'Встреча',summary:'Итоги',tasks:[{task:'Макет',owner:null,deadline:null,details:{action:{text:'Сделать компактную карточку.',evidence:'Фраза из источника'},goal:null,context:'Мобильный интерфейс'}},{task:'Проверка',owner:'Борис',deadline:null}]};
  const text=toText(result);
  assert.match(text,/Что сделать: Сделать компактную карточку/);
  assert.match(text,/Контекст и условия: Мобильный интерфейс/);
  assert.match(text,/Ответственный: не определён/);
  assert.match(text,/2\. Проверка/);
  assert.doesNotMatch(text,/Фраза из источника|Зачем \/ причина:|undefined/);
  assert.match(toText({...result,tasks:[]}),/На встрече задачи не обсуждались/);
});
