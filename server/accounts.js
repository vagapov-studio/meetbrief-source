import { normalizeTaskDetails } from './summary.js';
import { createHash, createHmac, randomInt, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt=promisify(scryptCallback);
const COOKIE='meetbrief_session', SESSION_MS=7*24*60*60*1000;
const MAX_MEETINGS=100, MAX_BODY_BYTES=300_000;
const OTP_TTL=600_000, OTP_COOLDOWN=60_000, OTP_ATTEMPTS=5, OTP_WINDOW=3_600_000, OTP_MAX_SENDS=5;
const hash=value=>createHash('sha256').update(value).digest('hex');
const rand=()=>randomBytes(32).toString('hex');
const issue=(status,message)=>Object.assign(new Error(message),{status});
function requireString(value,min,max,label){
  if(typeof value!=='string'||value.trim().length<min||value.length>max)throw issue(400,label);
  return value.trim();
}
function validEmail(email){
  const value=requireString(email,5,160,'Укажите корректную почту.').toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw issue(400,'Укажите корректную почту.');
  return value;
}
function validPassword(password){
  if(typeof password!=='string'||password.length<10||password.length>128)throw issue(400,'Пароль должен содержать от 10 до 128 символов.');
  return password;
}
function publicUser(user){return {email:user.email,name:user.name};}
function meetingKey(user,id){if(typeof id!=='string'||!/^[a-z0-9-]+$/.test(id)||id.length>50)throw issue(404,'Встреча не найдена.');return 'meetings/'+user.id+'/'+id;}
const DEFAULT_FOLDER={id:'default',name:'Общая'};
function listItem(record){return {id:record.id,title:record.title,folderId:record.folderId||DEFAULT_FOLDER.id,createdAt:record.createdAt,updatedAt:record.updatedAt,taskCount:record.result.tasks.length};}
function cookieToken(request){const match=(request.headers.get('cookie')||'').match(/(?:^|;\s*)meetbrief_session=([a-f0-9]{64})(?:;|$)/);return match?.[1]||null;}
function cookie(value,request,maxAge){return COOKIE+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(new URL(request.url).protocol==='https:'?'; Secure':'');}
function normalizeSavedResult(value,text){
  const summary=requireString(value?.summary,1,3000,'Некорректное резюме.');
  if(!Array.isArray(value.tasks)||value.tasks.length>35)throw issue(400,'Некорректный список задач.');
  const fold=t=>t.normalize('NFC').replace(/\s+/g,' ').trim().toLocaleLowerCase('ru');
  const normalized=fold(text);
  const tasks=value.tasks.map(task=>{
    const evidence=requireString(task?.evidence,1,1000,'Некорректная цитата задачи.');
    if(!normalized.includes(fold(evidence)))throw issue(400,'Цитата не найдена в исходном тексте.');
    const field=val=>val===null?null:requireString(val,1,250,'Некорректное описание задачи.');
    const owner=field(task.owner),deadline=field(task.deadline);
    if((owner&&!fold(evidence).includes(fold(owner)))||(deadline&&!fold(evidence).includes(fold(deadline))))throw issue(400,'Данные задачи не подтверждены цитатой.');
    return {task:requireString(task.task,1,500,'Некорректная задача.'),owner,deadline,evidence,...(task.details!==undefined?{details:normalizeTaskDetails(task.details,text,evidence)}:{})};
  });
  const title=typeof value.title==='string'&&value.title.trim()?requireString(value.title,1,100,'Некорректное название встречи.'):null;
  return {...(title?{title}:{}),summary,tasks};
}
function respond(data,status=200,token=null){
  const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  if(token!==null)headers['Set-Cookie']=token;
  return new Response(JSON.stringify(data),{status,headers});
}
// Хранилище передаётся отдельно: локальные JSON-файлы или Netlify Blobs.
export function createAccountHandler(store,{now=()=>Date.now(),devOtp=false,otpSecret='',sendCode=null,identity=null,registrationOpen=true}={}){
  const otpEnabled=devOtp||(typeof sendCode==='function'&&otpSecret.length>=32);
  const locks=new Map();
  async function locked(key,fn){
    const previous=locks.get(key)||Promise.resolve();
    let release;const next=new Promise(resolve=>release=resolve);
    locks.set(key,next);await previous;
    try{return await fn();}finally{release();if(locks.get(key)===next)locks.delete(key);}
  }
  async function getOtpKey(){
    if(!devOtp)return otpSecret;
    const path='security/otp-key';
    const previous=await store.get(path);if(previous)return previous.secret;
    const secret=rand();await store.set(path,{secret},{onlyIfNew:true});
    return (await store.get(path)).secret;
  }
  async function digestCode(code,challenge,salt){
    return createHmac('sha256',await getOtpKey()).update(challenge+':'+salt+':'+code).digest('hex');
  }
  function otpResponse(record,code){
    return respond({verificationRequired:true,email:record.user.email,challenge:record.challenge,expiresIn:600,resendAfter:60,...(devOtp?{devCode:code}:{})},202);
  }
  async function issueCode(record,key){
    const time=now(),previous=record.sends || [];
    const sends=previous.filter(sent=>sent>time-OTP_WINDOW);
    if(sends.length>=OTP_MAX_SENDS)throw issue(429,'Слишком много кодов. Попробуйте позднее.');
    if(sends.length&&time-sends.at(-1)<OTP_COOLDOWN)throw issue(429,'Новый код можно получить через минуту.');
    const code=String(randomInt(0,1_000_000)).padStart(6,'0');
    record.challenge=rand();record.codeSalt=rand();record.codeDigest=await digestCode(code,record.challenge,record.codeSalt);
    record.expires=time+OTP_TTL;record.attempts=0;record.sends=[...sends,time];
    // Persist before delivery. A failure never creates an account.
    await store.set(key,record);
    if(!devOtp){try{await sendCode(record.user.email,code);}catch{throw issue(503,'Не удалось отправить письмо. Попробуйте позже.');}}
    return otpResponse(record,code);
  }
  function checkChallenge(record,challenge){
    if(!record||typeof challenge!=='string'||challenge!==record.challenge)throw issue(400,'Запрос подтверждения не найден. Начните регистрацию заново.');
  }

  const attempts=new Map();
  // Per-instance defensive bound. Host-level rate limits supplement this in production.
  function throttle(key){
    const time=now();
    if(attempts.size>2000)for(const [k,entry] of attempts)if(entry.until<time)attempts.delete(k);
    if(attempts.size>2000)throw issue(429,'Слишком много попыток. Попробуйте позже.');
    let entry=attempts.get(key);if(!entry||entry.until<time)entry={count:0,until:time+60_000};
    entry.count++;attempts.set(key,entry);
    if(entry.count>8)throw issue(429,'Слишком много попыток. Попробуйте позже.');
  }
  async function getUser(request){
    const token=cookieToken(request);
    if(!token)return null;
    const session=await store.get('sessions/'+hash(token));
    if(!session)return null;
    if(session.expires<=now()){await store.delete('sessions/'+hash(token));return null;}
    return await store.get('users/'+session.userId);
  }
  async function signIn(user,request){
    const oldToken=cookieToken(request);if(oldToken)await store.delete('sessions/'+hash(oldToken));
    const token=rand();
    await store.set('sessions/'+hash(token),{userId:user.id,expires:now()+SESSION_MS});
    return respond({user:publicUser(user)},200,cookie(token,request,SESSION_MS/1000));
  }
  return async (request,context)=>{
    try{
      if(request.method!=='POST')throw issue(405,'Метод не поддерживается.');
      if(request.headers.get('origin')!==new URL(request.url).origin)throw issue(403,'Запрос должен быть отправлен с этой страницы.');
      if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw issue(415,'Ожидается JSON.');
      const raw=await request.text();
      if(Buffer.byteLength(raw)>MAX_BODY_BYTES)throw issue(413,'Слишком большой запрос.');
      let data;try{data=JSON.parse(raw);}catch{throw issue(400,'Некорректный запрос.');}
      const action=data?.action;
      // В облаке личность проверяет Netlify Identity; локальная OTP-схема не используется.
      if(identity){
        if(action==='register'||action==='login'){
          const email=validEmail(data.email),password=validPassword(data.password);
          throttle('identity:'+hash(email));
          if(action==='register'){
            if(!registrationOpen)throw issue(403,'Открытая регистрация закрыта. Демонстрация доступна без аккаунта.');
            const name=requireString(data.name,1,60,'Введите имя.');
            await identity.signup(email,password,name);
            return respond({confirmationRequired:true,email},202);
          }
          const account=await identity.login(email,password);
          const profile=await store.get('profiles/'+account.id);
          return respond({user:publicUser({...account,...(profile?{name:profile.name}:{})})});
        }
        if(action==='confirm-email'){
          const token=requireString(data.token,1,2048,'Ссылка подтверждения некорректна.');
          const account=await identity.confirm(token,context?.cookies);
          return respond({confirmed:true,user:publicUser(account)});
        }
        if(action==='logout'){await identity.logout();return respond({user:null});}
        if(action==='verify'||action==='resend')throw issue(400,'Подтвердите почту по ссылке в письме.');
      }
      if(action==='register'||action==='login'){
        const email=validEmail(data.email),password=validPassword(data.password),userId=hash(email),key='users/'+userId;
        throttle('auth:'+userId);
        if(action==='register'){
          if(!otpEnabled)throw issue(503,'Регистрация временно недоступна: не настроена отправка кодов.');
          const name=requireString(data.name,1,60,'Введите имя.');
          return await locked(userId,async()=>{
            if(await store.get(key))throw issue(409,'Аккаунт уже зарегистрирован. Войдите.');
            const pendingKey='pending/'+userId,previous=await store.get(pendingKey);
            const recent=(previous?.sends||[]).filter(sent=>sent>now()-OTP_WINDOW);
            if(recent.length&&now()-recent.at(-1)<OTP_COOLDOWN)throw issue(429,'Новый код можно получить через минуту.');
            const salt=rand(),digest=(await scrypt(password,salt,64)).toString('hex');
            return issueCode({user:{id:userId,email,name,salt,digest},sends:recent},pendingKey);
          });
        }
        const existing=await store.get(key);
        // Always derive a key to reduce differences between missing/wrong users.
        const actual=await scrypt(password,existing?.salt||'meetbrief-dummy-salt-for-validation',64);
        const expected=Buffer.from(existing?.digest||'0'.repeat(128),'hex');
        if(!existing||expected.length!==actual.length||!timingSafeEqual(actual,expected))throw issue(401,'Неверная почта или пароль.');
        return signIn(existing,request);
      }
      if(action==='verify'||action==='resend'){
        if(!otpEnabled)throw issue(503,'Регистрация временно недоступна.');
        const email=validEmail(data.email),userId=hash(email),pendingKey='pending/'+userId,userKey='users/'+userId;
        throttle('otp:'+userId);
        return await locked(userId,async()=>{
          const record=await store.get(pendingKey);
          checkChallenge(record,data.challenge);
          if(await store.get(userKey))throw issue(409,'Аккаунт уже зарегистрирован. Войдите.');
          if(action==='resend')return issueCode(record,pendingKey);
          if(record.expires<=now())throw issue(400,'Код истёк. Запросите новый.');
          if(record.attempts>=OTP_ATTEMPTS)throw issue(429,'Код заблокирован. Запросите новый.');
          if(typeof data.code!=='string'||!/^\d{6}$/.test(data.code))throw issue(400,'Введите шесть цифр кода.');
          const actual=Buffer.from(await digestCode(data.code,record.challenge,record.codeSalt),'hex');
          const expected=Buffer.from(record.codeDigest,'hex');
          if(!timingSafeEqual(actual,expected)){
            record.attempts++;await store.set(pendingKey,record);
            throw issue(record.attempts>=OTP_ATTEMPTS?429:400,record.attempts>=OTP_ATTEMPTS?'Код заблокирован. Запросите новый.':'Неверный код. Осталось попыток: '+(OTP_ATTEMPTS-record.attempts)+'.');
          }
          // Atomic conditional user creation prevents replay from creating another account.
          if(!await store.set(userKey,{...record.user,verifiedAt:new Date(now()).toISOString()},{onlyIfNew:true}))throw issue(409,'Аккаунт уже зарегистрирован. Войдите.');
          await store.delete(pendingKey);
          return signIn(record.user,request);
        });
      }
      if(action==='logout'){
        const token=cookieToken(request);if(token)await store.delete('sessions/'+hash(token));
        return respond({user:null},200,cookie('',request,0));
      }
      const user=identity?await identity.current():await getUser(request);
      if(identity&&user){const profile=await store.get('profiles/'+user.id);if(profile)user.name=profile.name;}
      if(action==='session')return respond({user:user?publicUser(user):null,registrationAvailable:identity?registrationOpen:otpEnabled,...(identity?{confirmationMethod:'link'}:{})});
      if(!user)throw issue(401,'Войдите в аккаунт, чтобы продолжить.');
      if(action==='profile-name'){
        const name=requireString(data.name,1,60,'Имя: от 1 до 60 символов.').replace(/\s+/gu,' ');
        if(identity){await store.set('profiles/'+user.id,{name});user.name=name;return respond({user:publicUser(user)});}
        user.name=name;await store.set('users/'+user.id,user);
        return respond({user:publicUser(user)});
      }
      const prefix='meetings/'+user.id+'/';
      const folderPrefix='folders/'+user.id+'/';
      async function listFolders(){
        const keys=await store.list(folderPrefix);
        const custom=(await Promise.all(keys.map(key=>store.get(key)))).filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
        return [DEFAULT_FOLDER,...custom];
      }
      async function validateFolder(id){
        if(id===undefined||id===DEFAULT_FOLDER.id)return DEFAULT_FOLDER.id;
        if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||!await store.get(folderPrefix+id))throw issue(404,'Папка не найдена.');
        return id;
      }
      if(action==='create-folder'){
        const name=requireString(data.name,1,60,'Название папки: от 1 до 60 символов.').replace(/\s+/gu,' ');
        const normalized=name.normalize('NFC').toLocaleLowerCase('ru');
        if(normalized===DEFAULT_FOLDER.name.toLocaleLowerCase('ru'))throw issue(409,'Папка с таким названием уже существует.');
        const id=hash(normalized).slice(0,32);
        const folder={id,name};
        if((await store.list(folderPrefix)).length>=30)throw issue(409,'Достигнут лимит 30 пользовательских папок.');
        if(!await store.set(folderPrefix+id,folder,{onlyIfNew:true}))throw issue(409,'Папка с таким названием уже существует.');
        return respond({folder},201);
      }
      if(action==='folders')return respond({folders:await listFolders()});
      if(action==='list'){
        const keys=await store.list(prefix);
        const records=(await Promise.all(keys.map(key=>store.get(key)))).filter(Boolean);
        const meetings=records.map(listItem).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
        const folders=(await listFolders()).map(folder=>({...folder,count:meetings.filter(meeting=>meeting.folderId===folder.id).length}));
        return respond({meetings,folders});
      }
      if(action==='open'){
        const record=await store.get(meetingKey(user,data.id));
        if(!record)throw issue(404,'Встреча не найдена.');
        return respond({meeting:{...record,folderId:record.folderId||DEFAULT_FOLDER.id}});
      }
      // Историю сохраняем только по явной команде владельца аккаунта.
      if(action==='save'){
        const title=requireString(data.title,1,100,'Название встречи: от 1 до 100 символов.');
        const text=requireString(data.text,1,24_000,'Расшифровка: до 24 000 символов.');
        const result=normalizeSavedResult(data.result,text);
        const folderId=await validateFolder(data.folderId);
        if((await store.list(prefix)).length>=MAX_MEETINGS)throw issue(409,'Достигнут лимит 100 встреч. Удалите ненужные записи.');
        const id=randomUUID(),date=new Date(now()).toISOString(),record={id,title,folderId,text,result,createdAt:date,updatedAt:date};
        await store.set(meetingKey(user,id),record,{onlyIfNew:true});
        return respond({meeting:listItem(record)},201);
      }
      if(action==='rename'||action==='delete'||action==='move'){
        const key=meetingKey(user,data.id),record=await store.get(key);
        if(!record)throw issue(404,'Встреча не найдена.');
        if(action==='delete'){await store.delete(key);return respond({deleted:true});}
        if(action==='move')record.folderId=await validateFolder(data.folderId);
        else record.title=requireString(data.title,1,100,'Название встречи: от 1 до 100 символов.');
        record.updatedAt=new Date(now()).toISOString();await store.set(key,record);
        return respond({meeting:listItem(record)});
      }
      throw issue(400,'Неизвестное действие.');
    }catch(e){return respond({error:e.status?e.message:'Сервис истории временно недоступен.'},e.status||500);}
  };
}
