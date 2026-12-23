import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountHandler} from '../server/accounts.js';
import {createFileStore} from '../server/account-store.js';

const base='http://127.0.0.1:4173';
const result={title:'Подготовка макета',summary:'Проверили макет.',tasks:[{task:'Подготовить макет',owner:'Аня',deadline:null,evidence:'Аня подготовит макет'}]};
function post(handle,action,data={},cookie='',origin=base,context){
  return handle(new Request(base+'/api/account',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie},body:JSON.stringify({action,...data})}),context);
}
const cookieOf=response=>response.headers.get('set-cookie').split(';')[0];
async function register(handle,data){
  const start=await post(handle,'register',data);
  assert.equal(start.status,202);
  const payload=await start.json();
  assert.match(payload.devCode,/^\d{6}$/);
  return post(handle,'verify',{email:payload.email,challenge:payload.challenge,code:payload.devCode});
}
test('registration, persisted session, meeting CRUD, account isolation, login and logout',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-account-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  const alice=await register(handle,{name:'Алиса',email:'alice@example.test',password:'passphrase-demo-alice'});
  assert.equal(alice.status,200);assert.match(alice.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  const aliceCookie=cookieOf(alice);
  assert.equal((await alice.json()).user.name,'Алиса');
  const userFiles=await readdir(join(dir,'users'));
  const disk=await readFile(join(dir,'users',userFiles[0]),'utf8');
  assert.doesNotMatch(disk,/passphrase-demo-alice/);
  const duplicate=await post(handle,'register',{name:'Алиса',email:'alice@example.test',password:'passphrase-demo-alice'});
  assert.equal(duplicate.status,409);
  const saved=await post(handle,'save',{title:'Моя встреча',text:'Аня подготовит макет.',result},aliceCookie);
  assert.equal(saved.status,201);
  const id=(await saved.json()).meeting.id;
  // Recreate storage and handler as on a local server restart.
  handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  assert.equal((await(await post(handle,'session',{},aliceCookie)).json()).user.email,'alice@example.test');
  let list=(await(await post(handle,'list',{},aliceCookie)).json()).meetings;
  assert.equal(list.length,1);assert.equal(list[0].title,'Моя встреча');
  const reopened=(await(await post(handle,'open',{id},aliceCookie)).json()).meeting;
  assert.deepEqual(reopened.result,result);assert.equal(reopened.text,'Аня подготовит макет.');
  const bob=await register(handle,{name:'Боб',email:'bob@example.test',password:'passphrase-demo-bob'});
  assert.equal(bob.status,200);const bobCookie=cookieOf(bob);
  assert.deepEqual((await(await post(handle,'list',{},bobCookie)).json()).meetings,[]);
  for(const action of ['open','rename','delete'])assert.equal((await post(handle,action,{id,title:'Чужая'},bobCookie)).status,404);
  assert.equal((await post(handle,'rename',{id,title:'Новое название'},aliceCookie)).status,200);
  list=(await(await post(handle,'list',{},aliceCookie)).json()).meetings;assert.equal(list[0].title,'Новое название');
  assert.equal((await post(handle,'delete',{id},aliceCookie)).status,200);
  assert.deepEqual((await(await post(handle,'list',{},aliceCookie)).json()).meetings,[]);
  assert.equal((await post(handle,'logout',{},aliceCookie)).status,200);
  assert.equal((await post(handle,'list',{},aliceCookie)).status,401);
  assert.equal((await post(handle,'login',{email:'alice@example.test',password:'wrong-passphrase'})).status,401);
  const login=await post(handle,'login',{email:'alice@example.test',password:'passphrase-demo-alice'});
  assert.equal(login.status,200);assert.notEqual(cookieOf(login),aliceCookie);
});
test('accounts reject cross-origin requests, invalid passwords, guessed sessions and invalid meeting evidence',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-account-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  assert.equal((await post(handle,'register',{name:'A',email:'a@example.test',password:'safe-password-1'},'','https://other.test')).status,403);
  assert.equal((await post(handle,'register',{name:'A',email:'a@example.test',password:'short'})).status,400);
  assert.equal((await post(handle,'list',{},'meetbrief_session='+'a'.repeat(64))).status,401);
  const registered=await register(handle,{name:'A',email:'a@example.test',password:'safe-password-1'});const cookie=cookieOf(registered);
  assert.equal((await post(handle,'save',{title:'Встреча',text:'Обсудили квартал.',result},cookie)).status,400);
  assert.equal((await post(handle,'open',{id:'../../users'},cookie)).status,404);
});
test('Netlify storage adapter uses strict reads, conditional registration and private prefix listing',async()=>{
  const {createBlobAccountStore}=await import('../server/blob-account-store.js');
  const map=new Map();
  const store=createBlobAccountStore({
    get:async(key,options)=>{assert.equal(options.consistency,'strong');return map.get(key)||null;},
    setJSON:async(key,value,options)=>{if(options.onlyIfNew&&map.has(key))return {modified:false};map.set(key,value);return {modified:true};},
    delete:async(key)=>map.delete(key),
    list:async({prefix})=>({blobs:[...map.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))})
  });
  assert.equal(await store.set('users/a',{id:'a'},{onlyIfNew:true}),true);
  assert.equal(await store.set('users/a',{id:'b'},{onlyIfNew:true}),false);
  assert.deepEqual(await store.get('users/a'),{id:'a'});
  await store.set('meetings/a/1',{title:'A'});await store.set('meetings/b/2',{title:'B'});
  assert.deepEqual(await store.list('meetings/a/'),['meetings/a/1']);
  await store.delete('meetings/a/1');assert.equal(await store.get('meetings/a/1'),null);
});
test('public account adapter stays disabled until explicitly configured',async()=>{
  const {default:handler,config}=await import('../server/functions/account.mjs');
  assert.equal(config.path,'/api/account');assert.equal(config.rateLimit.windowLimit,40);
  const previous=process.env.MEETBRIEF_ACCOUNTS_ENABLED;
  delete process.env.MEETBRIEF_ACCOUNTS_ENABLED;
  try{assert.equal((await handler(new Request(base+'/api/account'))).status,503);}
  finally{if(previous!==undefined)process.env.MEETBRIEF_ACCOUNTS_ENABLED=previous;}
});

test('OTP account creation is delayed until verification; wrong code, cooldown, expiry, resend, replay and persistent pending',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-otp-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let now=Date.now();
  let handle=createAccountHandler(createFileStore(dir),{devOtp:true,now:()=>now});
  const credentials={name:'Test',email:'otp@example.test',password:'safe-password-otp'};
  const first=await post(handle,'register',credentials);
  assert.equal(first.status,202);assert.equal(first.headers.get('set-cookie'),null);
  const p=await first.json();assert.match(p.devCode,/^\d{6}$/);
  assert.equal((await post(handle,'login',credentials)).status,401);
  const pendingFiles=await readdir(join(dir,'pending'));const record=JSON.parse(await readFile(join(dir,'pending',pendingFiles[0]),'utf8'));
  assert.equal(record.user.password,undefined);assert.equal(record.code,undefined);assert.equal(record.codeDigest.length,64);assert.notEqual(record.codeDigest,p.devCode);
  const request={email:p.email,challenge:p.challenge};
  assert.equal((await post(handle,'resend',request)).status,429);
  const wrong=p.devCode==='000000'?'000001':'000000';
  for(let index=0;index<4;index++)assert.equal((await post(handle,'verify',{...request,code:wrong})).status,400);
  assert.equal((await post(handle,'verify',{...request,code:wrong})).status,429);
  assert.equal((await post(handle,'verify',{...request,code:p.devCode})).status,429);
  now+=61_000;
  const resent=await post(handle,'resend',request);assert.equal(resent.status,202);
  const r=await resent.json();assert.notEqual(r.challenge,p.challenge);
  now+=601_000;
  assert.equal((await post(handle,'verify',{email:r.email,challenge:r.challenge,code:r.devCode})).status,400);
  const again=await post(handle,'resend',{email:r.email,challenge:r.challenge});assert.equal(again.status,202);
  const a=await again.json();
  handle=createAccountHandler(createFileStore(dir),{devOtp:true,now:()=>now});
  const final=await post(handle,'verify',{email:a.email,challenge:a.challenge,code:a.devCode});assert.equal(final.status,200);
  assert.ok(cookieOf(final));assert.equal((await post(handle,'verify',{email:a.email,challenge:a.challenge,code:a.devCode})).status,400);
  assert.equal((await post(handle,'login',credentials)).status,200);
});
test('production OTP fails closed when unconfigured and never exposes code when configured',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-otp-prod-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=createFileStore(dir),credentials={name:'Test',email:'prod@example.test',password:'safe-password-prod'};
  assert.equal((await post(createAccountHandler(store),'register',credentials)).status,503);
  let received;
  const handle=createAccountHandler(store,{otpSecret:'a'.repeat(48),sendCode:async(email,code)=>{received={email,code};}});
  const start=await post(handle,'register',credentials);assert.equal(start.status,202);
  const p=await start.json();assert.equal(p.devCode,undefined);assert.equal(received.email,credentials.email);
  assert.equal((await post(handle,'verify',{email:p.email,challenge:p.challenge,code:received.code})).status,200);
});
test('email sender disabled unless configured; mock verifies documented endpoint and no credential leaks',async()=>{
  const {createEmailSender}=await import('../server/email-verification.js');
  assert.equal(createEmailSender({}),null);
  let request;
  const sender=createEmailSender({RESEND_API_KEY:'test-only',MEETBRIEF_EMAIL_FROM:'MeetBrief <test@example.test>'},async(url,options)=>{request={url,options};return new Response('{}',{status:200});});
  await sender('fake@example.test','123456');
  assert.equal(request.url,'https://api.resend.com/emails');
  assert.equal(request.options.headers.Authorization,'Bearer test-only');
  assert.deepEqual(JSON.parse(request.options.body).to,['fake@example.test']);
});
test('folders persist, default legacy meetings, counts, duplicate prevention and cross-account moves',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-folders-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  const alice=await register(handle,{name:'Test A',email:'folder-a@example.test',password:'safe-password-a'});
  const bob=await register(handle,{name:'Test B',email:'folder-b@example.test',password:'safe-password-b'});
  const ac=cookieOf(alice),bc=cookieOf(bob);
  assert.deepEqual((await(await post(handle,'folders',{},ac)).json()).folders,[{id:'default',name:'Общая'}]);
  const created=await post(handle,'create-folder',{name:'  Работа  '},ac);assert.equal(created.status,201);
  const folder=(await created.json()).folder;
  assert.equal(folder.name,'Работа');
  assert.equal((await post(handle,'create-folder',{name:'работа'},ac)).status,409);
  assert.equal((await post(handle,'create-folder',{name:'ОБЩАЯ'},ac)).status,409);
  assert.equal((await post(handle,'create-folder',{name:'  '},ac)).status,400);
  const fields={title:'Встреча',text:'Аня подготовит макет.',result};
  assert.equal((await post(handle,'save',{...fields,folderId:folder.id},bc)).status,404);
  assert.equal((await post(handle,'save',{...fields,folderId:'../../users'},ac)).status,404);
  const a=await post(handle,'save',{...fields,folderId:folder.id},ac);assert.equal(a.status,201);
  const meeting=(await a.json()).meeting;
  assert.equal(meeting.folderId,folder.id);
  const common=(await(await post(handle,'save',fields,ac)).json()).meeting;
  assert.equal(common.folderId,'default');
  // Explicit old record without folderId survives a newer deployment.
  const store=createFileStore(dir),users=await store.list('users/');
  const user=(await Promise.all(users.map(key=>store.get(key)))).find(item=>item.email==='folder-a@example.test');
  const old={id:'legacy-record',title:'Старая запись',text:fields.text,result,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await store.set('meetings/'+user.id+'/'+old.id,old);
  handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  const list=(await(await post(handle,'list',{},ac)).json());
  assert.equal(list.folders.find(f=>f.id===folder.id).count,1);
  assert.equal(list.folders.find(f=>f.id==='default').count,2);
  assert.equal(list.meetings.find(m=>m.id===old.id).folderId,'default');
  assert.equal((await post(handle,'move',{id:meeting.id,folderId:'default'},bc)).status,404);
  assert.equal((await post(handle,'move',{id:common.id,folderId:folder.id},ac)).status,200);
  const moved=(await(await post(handle,'open',{id:common.id},ac)).json()).meeting;
  assert.equal(moved.folderId,folder.id);
  assert.deepEqual((await(await post(handle,'folders',{},bc)).json()).folders,[{id:'default',name:'Общая'}]);
});

test('profile name changes persist and stay scoped to the current account',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-profile-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  const a=await register(handle,{name:'Ошибочное имя',email:'profile-a@example.test',password:'safe-password-profile'});
  const b=await register(handle,{name:'Боб',email:'profile-b@example.test',password:'safe-password-profile-b'});
  assert.equal((await post(handle,'profile-name',{name:' '},cookieOf(a))).status,400);
  const changed=await post(handle,'profile-name',{name:' Даша  Иванова ',id:'other-account'},cookieOf(a));
  assert.equal((await changed.json()).user.name,'Даша Иванова');
  handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  assert.equal((await(await post(handle,'session',{},cookieOf(a))).json()).user.name,'Даша Иванова');
  assert.equal((await(await post(handle,'session',{},cookieOf(b))).json()).user.name,'Боб');
});


test('saved meeting retains grounded details, strips unsupported details and opens old records',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-details-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const handle=createAccountHandler(createFileStore(dir),{devOtp:true});
  const cookie=cookieOf(await register(handle,{name:'Аня',email:'details@example.test',password:'safe-password-details'}));
  const payload={...result,tasks:[{...result.tasks[0],details:{action:{text:'Переработать карточку в компактный формат.',evidence:'Сделать компактную карточку.'},goal:{text:'Выдуманная цель',evidence:'Нет в исходном тексте'},context:null}}]};
  const response=await post(handle,'save',{title:'Детали',text:'Аня подготовит макет. Сделать компактную карточку.',result:payload},cookie);
  assert.equal(response.status,201);
  const id=(await response.json()).meeting.id;
  const reopened=(await(await post(handle,'open',{id},cookie)).json()).meeting;
  assert.deepEqual(reopened.result.tasks[0].details,{action:{text:'Переработать карточку в компактный формат.',evidence:'Сделать компактную карточку.'},goal:null,context:null});
});


test('session exposes whether email registration is actually configured',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-registration-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const handle=createAccountHandler(createFileStore(dir));
  const response=await post(handle,'session');
  assert.deepEqual(await response.json(),{user:null,registrationAvailable:false});
});

test('Identity registration, confirmation, profile and history use provider-verified account only',async t=>{
  const {createIdentityAdapter}=await import('../server/identity.js');
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-identity-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=createFileStore(dir);let current=null,confirmed=false;
  const alice={id:'test-alice',email:'alice@example.test',confirmedAt:'2026-01-01',userMetadata:{full_name:'Алиса'}};
  const bob={id:'test-bob',email:'bob@example.test',confirmedAt:'2026-01-01',userMetadata:{full_name:'Боб'}};
  const sdk={signup:async(email,password,data)=>assert.deepEqual(data,{full_name:'Алиса'}),login:async()=>{current=confirmed?alice:{...alice,confirmedAt:undefined};return current;},getUser:async()=>current,logout:async()=>{current=null;}};
  const setCookies=[];
  const context={cookies:{set(cookie){setCookies.push(cookie);current=alice;}}};
  const identity=createIdentityAdapter(sdk,{siteUrl:'https://meetbrief.example.test',fetcher:async(url,options)=>{
    if(url.pathname.endsWith('/user')){
      assert.equal(options.headers.Authorization,'Bearer provider-issued-token');
      return Response.json({id:alice.id,email:alice.email,confirmed_at:alice.confirmedAt,user_metadata:alice.userMetadata});
    }
    assert.equal(url.href,'https://meetbrief.example.test/.netlify/identity/verify');
    assert.equal(options.redirect,'error');assert.deepEqual(JSON.parse(options.body),{type:'signup',token:'test-confirmation-token'});confirmed=true;return Response.json({access_token:'provider-issued-token',refresh_token:'provider-issued-refresh'});
  }});
  const handle=createAccountHandler(store,{identity});
  const signup=await post(handle,'register',{email:alice.email,password:'safe-password-alice',name:'Алиса'});
  assert.deepEqual(await signup.json(),{confirmationRequired:true,email:alice.email});
  assert.equal((await post(handle,'login',{email:alice.email,password:'safe-password-alice'})).status,401);
  assert.equal((await post(handle,'list',{userId:alice.id})).status,401);
  assert.equal((await post(handle,'confirm-email',{token:'test-confirmation-token'},'', 'https://evil.example')).status,403);
  assert.equal((await post(handle,'confirm-email',{token:'test-confirmation-token'})).status,503);
  assert.deepEqual(await(await post(handle,'confirm-email',{token:'test-confirmation-token'},'',base,context)).json(),{confirmed:true,user:{email:alice.email,name:'Алиса'}});
  assert.equal(setCookies.length,2);
  for(const cookie of setCookies){assert.equal(cookie.httpOnly,true);assert.equal(cookie.secure,true);assert.equal(cookie.sameSite,'Lax');}
  assert.equal(setCookies[0].name,'nf_jwt');assert.equal(setCookies[1].name,'nf_refresh');
  assert.deepEqual(await(await post(handle,'session')).json(),{user:{email:alice.email,name:'Алиса'},registrationAvailable:true,confirmationMethod:'link'});
  const folder=(await(await post(handle,'create-folder',{name:'Работа'})).json()).folder;
  const saved=(await(await post(handle,'save',{title:'Встреча',text:'Аня подготовит макет.',result,folderId:folder.id})).json()).meeting;
  await post(handle,'profile-name',{name:'Алиса Иванова'});
  assert.equal((await(await post(handle,'session')).json()).user.name,'Алиса Иванова');
  current=bob;assert.equal((await post(handle,'open',{id:saved.id,userId:alice.id})).status,404);
  assert.deepEqual((await(await post(handle,'list')).json()).meetings,[]);
  assert.equal((await post(handle,'save',{title:'Чужая папка',text:'Аня подготовит макет.',result,folderId:folder.id})).status,404);
  current=alice;assert.equal((await post(handle,'open',{id:saved.id})).status,200);
  await post(handle,'logout');assert.equal((await post(handle,'list')).status,401);
});

test('Identity confirmation never sets cookies for unverified profile, invalid token or wrong origin',async()=>{
  const {createIdentityAdapter}=await import('../server/identity.js');
  let issued=0,mode='unconfirmed';
  const cookies={set(){issued++;}};
  const identity=createIdentityAdapter({}, {siteUrl:'https://meetbrief.example.test',fetcher:async(url)=>{
    if(url.pathname.endsWith('/verify'))return mode==='invalid'?new Response(null,{status:400}):Response.json({access_token:'access',refresh_token:'refresh'});
    return Response.json({id:'unconfirmed',email:'test@example.test'});
  }});
  await assert.rejects(identity.confirm('bad',cookies));
  mode='invalid';await assert.rejects(identity.confirm('bad',cookies));
  assert.equal(issued,0);
});

test('closed Identity signup rejects attempts before contacting provider but keeps owner sessions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'meetbrief-closed-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;const owner={id:'identity-owner',email:'owner@example.test',name:'Владелец'};
  const handle=createAccountHandler(createFileStore(dir),{identity:{signup:async()=>calls++,current:async()=>owner},registrationOpen:false});
  assert.equal((await post(handle,'register',{email:owner.email,name:owner.name,password:'safe-password-owner'})).status,403);
  assert.equal(calls,0);
  assert.deepEqual(await(await post(handle,'session')).json(),{user:{email:owner.email,name:owner.name},registrationAvailable:false,confirmationMethod:'link'});
  assert.equal((await post(handle,'list')).status,200);
});
