export const detailText=value=>typeof value==='string'?value:typeof value?.text==='string'?value.text:'';
export function toText(data) {
  return (data.title||'Итоги встречи')+'\n\nРезюме встречи\n' + data.summary + '\n\nСписок задач\n' + (data.tasks.length
    ? data.tasks.map((task, i) => (i+1) + '. ' + task.task + ('\n   Ответственный: '+(task.owner||'не определён')) + ('\n   Срок: '+(task.deadline||'не определён')) + [['action','Что сделать'],['goal','Зачем / причина'],['context','Контекст и условия']].filter(([key])=>detailText(task.details?.[key])).map(([key,label])=>'\n   '+label+': '+detailText(task.details[key])).join('')).join('\n')
    : 'На встрече задачи не обсуждались.');
}
