// Гостевая история — отдельное хранилище браузера. Ни один метод не использует сеть.
export const GUEST_HISTORY_KEY = 'meetbrief.guest-history.v1';
const DEFAULT_FOLDER = {id:'default',name:'Общая'};
const MAX_MEETINGS = 100, MAX_FOLDERS = 30;
const actions = new Set(['list','folders','open','save','rename','delete','move','create-folder']);
export const isGuestHistoryAction = action => actions.has(action);

export function createGuestHistory({storage,now=()=>new Date(),uuid=()=>crypto.randomUUID()}={}){
  function fail(message,status=400){throw Object.assign(new Error(message),{status});}
  function read(){
    try{
      const raw=storage.getItem(GUEST_HISTORY_KEY);
      if(!raw)return {meetings:[],folders:[]};
      const value=JSON.parse(raw);
      if(!Array.isArray(value.meetings)||!Array.isArray(value.folders))throw new Error('invalid storage');
      return value;
    }catch{fail('Не удалось прочитать локальную историю. Проверьте настройки хранилища браузера.',503);}
  }
  function write(value){
    try{storage.setItem(GUEST_HISTORY_KEY,JSON.stringify(value));}
    catch{fail('Не удалось сохранить изменения на устройстве. Возможно, место в браузере закончилось.',507);}
  }
  function string(value,max,label){
    if(typeof value!=='string'||!value.trim()||value.length>max)fail(label);
    return value.trim();
  }
  const item=record=>({id:record.id,title:record.title,folderId:record.folderId||'default',createdAt:record.createdAt,updatedAt:record.updatedAt,taskCount:record.result.tasks.length});
  function folderList(state){return [DEFAULT_FOLDER,...state.folders.slice().sort((a,b)=>a.name.localeCompare(b.name,'ru'))];}
  function folderId(state,id){
    if(id===undefined||id==='default')return 'default';
    if(!state.folders.some(folder=>folder.id===id))fail('Папка не найдена.',404);
    return id;
  }
  return async function guestHistory(action,data={}){
    const state=read();
    if(action==='folders')return {folders:folderList(state)};
    if(action==='list'){
      const meetings=state.meetings.map(item).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
      return {meetings,folders:folderList(state).map(folder=>({...folder,count:meetings.filter(meeting=>meeting.folderId===folder.id).length}))};
    }
    if(action==='create-folder'){
      const name=string(data.name,60,'Название папки: от 1 до 60 символов.').replace(/\s+/gu,' ');
      const fold=value=>value.normalize('NFC').toLocaleLowerCase('ru');
      if(folderList(state).some(folder=>fold(folder.name)===fold(name)))fail('Папка с таким названием уже существует.',409);
      if(state.folders.length>=MAX_FOLDERS)fail('Достигнут лимит 30 пользовательских папок.',409);
      const folder={id:uuid(),name};state.folders.push(folder);write(state);return {folder};
    }
    if(action==='save'){
      const title=string(data.title,100,'Название встречи: от 1 до 100 символов.');
      const text=string(data.text,24000,'Расшифровка: до 24 000 символов.');
      if(!data.result||typeof data.result.summary!=='string'||!data.result.summary.trim()||!Array.isArray(data.result.tasks)||data.result.tasks.length>35)fail('Некорректные итоги встречи.');
      if(state.meetings.length>=MAX_MEETINGS)fail('Достигнут лимит 100 встреч. Удалите ненужные записи.',409);
      const date=now().toISOString();
      const record={id:uuid(),title,text,result:data.result,folderId:folderId(state,data.folderId),createdAt:date,updatedAt:date};
      state.meetings.push(record);write(state);return {meeting:item(record)};
    }
    if(!['open','rename','delete','move'].includes(action))fail('Неизвестное действие.');
    const index=state.meetings.findIndex(record=>record.id===data.id);
    if(index===-1)fail('Встреча не найдена.',404);
    const record=state.meetings[index];
    if(action==='open')return {meeting:record};
    if(action==='delete'){state.meetings.splice(index,1);write(state);return {deleted:true};}
    if(action==='move')record.folderId=folderId(state,data.folderId);
    else record.title=string(data.title,100,'Название встречи: от 1 до 100 символов.');
    record.updatedAt=now().toISOString();write(state);return {meeting:item(record)};
  };
}
