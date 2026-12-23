import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ApiError, MAX_BODY_BYTES, validateTranscript } from './summary.js';

const TTL = 10 * 60_000;
const NO_STORE = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:NO_STORE});

// Случайный ключ остаётся у клиента; в хранилище только его хеш и шифрованный итог.
function jobIdentity(token,now){
  const match=/^(\d{13})-([a-f0-9]{64})$/.exec(token||'');
  if(!match)throw new ApiError(400,'Некорректный идентификатор анализа.');
  const time=Number(match[1]);
  if(time<now-TTL || time>now+60_000)throw new ApiError(410,'Время ожидания истекло. Повторите анализ.');
  const secret=Buffer.from(match[2],'hex');
  return {key:'jobs/'+time+'-'+createHash('sha256').update(token).digest('hex'),secret,expires:time+TTL};
}
function encrypt(value,secret){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',secret,iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return {iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
}
function decrypt(value,secret){
  const decipher=createDecipheriv('aes-256-gcm',secret,Buffer.from(value.iv,'base64'));
  decipher.setAuthTag(Buffer.from(value.tag,'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data,'base64')),decipher.final()]).toString('utf8'));
}
async function parse(request){
  if(request.method!=='POST')throw new ApiError(405,'Метод не поддерживается.');
  const origin=request.headers.get('origin');
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==new URL(request.url).origin))throw new ApiError(403,'Запрос с другого сайта отклонён.');
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))throw new ApiError(415,'Ожидается JSON.');
  if(Number(request.headers.get('content-length'))>MAX_BODY_BYTES)throw new ApiError(413,'Слишком большой запрос.');
  const body=await request.text();
  if(Buffer.byteLength(body,'utf8')>MAX_BODY_BYTES)throw new ApiError(413,'Слишком большой запрос.');
  try{return JSON.parse(body);}catch{throw new ApiError(400,'Некорректный запрос.');}
}
const safeError=error=>error instanceof ApiError?{status:error.status,error:error.message}:{status:502,error:'AI-сервис временно недоступен. Попробуйте ещё раз.'};

export function createSummaryJobs({store,runModel,now=Date.now}){
  async function clean(){
    // Чистим только истёкшие временные задания, никогда не историю аккаунта.
    const keys=await store.list('jobs/');
    const expired=keys.filter(key=>Number(key.slice(5,18))+TTL<now()).slice(0,30);
    await Promise.all(expired.map(key=>store.delete(key)));
  }
  async function run(request){
    let job,body;
    try{
      body=await parse(request);
      job=jobIdentity(body?.token,now());
      if(!await store.set(job.key,{state:'pending'},{onlyIfNew:true}))return json({accepted:true},202);
    }catch(error){const e=safeError(error);return json({error:e.error},e.status);}
    try{await clean();}catch{/* Очистка не блокирует сам анализ. */}
    let value;
    try{
      const transcript=validateTranscript(body?.text);
      value={status:200,result:await runModel(transcript)};
    }catch(error){value=safeError(error);}
    try{
      await store.set(job.key,{state:'ready',payload:encrypt(value,job.secret)});
    }catch{console.warn('MeetBrief: could not save temporary result');}
    return json({accepted:true},202);
  }
  async function status(request){
    try{
      const body=await parse(request);
      const job=jobIdentity(body?.token,now());
      const record=await store.get(job.key);
      if(!record||record.state==='pending') return json({pending:true},202);
      if(record.state==='consumed') return json({error:'Итог уже получен. Повторите анализ при необходимости.'},410);
      const result=decrypt(record.payload,job.secret);
      // Заменяем результат пустой отметкой, чтобы повторно не вызвать модель.
      await store.set(job.key,{state:'consumed'});
      return json(result.result||{error:result.error},result.status);
    }catch(error){const e=safeError(error);return json({error:e.error},e.status);}
  }
  return {run,status};
}

export function createMemoryJobStore(){
  const data=new Map();
  return {
    async get(key){return data.get(key)||null;},
    async set(key,value,{onlyIfNew=false}={}){if(onlyIfNew&&data.has(key))return false;data.set(key,value);return true;},
    async delete(key){data.delete(key);},
    async list(prefix){return [...data.keys()].filter(key=>key.startsWith(prefix));}
  };
}
