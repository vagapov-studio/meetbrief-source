import { EXAMPLE } from '../public/example.js';
// Только локальная проверка интерфейса: результат известного примера, а не настоящая модель.
const detail=(text,evidence)=>({text,evidence});
const task=(task,owner,deadline,evidence,details={})=>({task,owner,deadline,evidence,ownerEvidence:owner?evidence:null,deadlineEvidence:deadline?evidence:null,details});
const FIXTURES=[
  task('Подготовить макет','Аня',null,'Аня подготовит макет',{action:detail('Переработать мобильный макет с компактной карточкой свободных интервалов.','Предлагаю компактную карточку со свободными интервалами.')}),
  task('Проверить форму','Борис',null,'Борис проверит форму',{context:detail('При смене филиала иногда сохраняется ранее выбранное время.','Если поменять филиал, старое время иногда остаётся выбранным.')}),
  task('Отправить клиенту письмо','Мария','до четверга','Мария отправит клиенту письмо до четверга',{goal:detail('Заранее сообщить клиенту доступные функции, чтобы менеджеры корректно информировали посетителей.','Клиенту нужно заранее знать список доступных функций, чтобы менеджеры не обещали лишнего.')}),
  task('Обновить логику доступных интервалов','Кирилл','к среде','Кирилл обновит логику доступных интервалов к среде',{action:detail('Сбрасывать ранее выбранное время при смене филиала.','При смене филиала старый интервал должен сбрасываться.')}),
  task('Проверить повторную отправку уведомлений','Борис','к четвергу','Борис проверит повторную отправку уведомлений к четвергу',{goal:detail('Исключить дублирование уведомлений при повторном запросе.','Есть риск, что повторный запрос отправит уведомление дважды.')}),
  task('Проверить контраст кнопок','Аня','до среды','Аня проверит контраст кнопок до среды',{context:detail('На старом телефоне некоторые подсказки не читаются.','На старом телефоне подсказки не читаются.')}),
  task('Подготовить памятку для поддержки','Мария','к четвергу','Мария подготовит памятку для поддержки к четвергу',{action:detail('Описать, как исправить ошибочный выбор филиала.','Поддержке нужна короткая инструкция, как исправить ошибочный выбор филиала.')}),
  task('Добавить журнал событий оплаты','Кирилл','до четверга','Кирилл добавит журнал событий оплаты до четверга',{goal:detail('Журнал нужен для разбора случаев, когда оплата прошла, но подтверждение не отображается.','Оплата иногда проходит, но подтверждение не видно клиенту.')}),
  task('Проверить экспорт записей в таблицу','Кирилл','до пятницы','Кирилл проверит экспорт записей в таблицу до пятницы',{goal:detail('Убедиться, что администратор видит все записи.','Нужно убедиться, что администратор видит все записи.')}),
  task('Согласовать финальный список функций','Елена','до среды','Елена согласует финальный список функций до среды'),
  task('Добавить сообщение об отсутствии свободных интервалов',null,null,'Добавим сообщение об отсутствии свободных интервалов')
];
const NO_TASKS_FIXTURE='Обсудили результаты квартала. Продажи выросли. Новых поручений не было.';
const RELEASE_FIXTURE='Договорились выпустить первую версию в пятницу';
export function createMockProvider({delayMs=650}={}){
  const attempts=new Set();
  return async function mockProvider(_url,options){
    if(delayMs)await new Promise(resolve=>setTimeout(resolve,delayMs));
    const transcript=JSON.parse(options.body).messages[1].content;
    if(transcript.includes('[проверка ошибки]')&&!attempts.has(transcript)){
      if(attempts.size>=100)attempts.clear();
      attempts.add(transcript);throw new Error('Local mock network error');
    }
    const tasks=FIXTURES.filter(item=>transcript.includes(item.evidence)).map(item=>({...item,
      details:Object.fromEntries(['action','goal','context'].map(key=>[key,item.details[key]&&transcript.includes(item.details[key].evidence)?item.details[key]:null]))}));
    const sentences=[];
    if(transcript.includes(RELEASE_FIXTURE))sentences.push('Команда согласовала выпуск первой версии в пятницу.');
    if(tasks.length)sentences.push('Согласованы поручения: '+tasks.map(item=>item.task.toLocaleLowerCase('ru')).join(', ')+'.');
    else if(transcript.includes(NO_TASKS_FIXTURE))sentences.push('Команда обсудила итоги квартала. Продажи выросли, новых поручений нет.');
    if(!sentences.length)sentences.push('Локальная проверка: произвольный текст не анализируется в mock-режиме.');
    const summary=transcript.includes(EXAMPLE)
      ?'Команда согласовала выпуск первой версии сервиса записи в пятницу; это общий ориентир, не срок каждого поручения. Программа лояльности не войдёт в релиз.\n\nСогласованы изменения интерфейса и свободных интервалов, проверки формы, уведомлений и экспорта, журнал оплаты, памятка поддержки и список функций.'
      :sentences.join(' ');
    const title=transcript.includes(EXAMPLE)?'Запуск сервиса записи':transcript.includes(RELEASE_FIXTURE)?'Подготовка к релизу':transcript.includes(NO_TASKS_FIXTURE)?'Итоги квартала':'Итоги встречи';
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title,summary,tasks})}}]});
  };
}
