// Гостевая история работает на устройстве, облачная — только после входа.
import {createGuestHistory,isGuestHistoryAction} from './guest-history.js';
const $=id=>document.getElementById(id);
const node=(tag,text='',className='')=>{const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;return el;};
export function setupAccount({getDraft,loadDraft,resetDraft,isBusy,notify,setTitle,onProfileChange}){
  let user=null, records=[], pending=null, authMode='login', nameAction=null, confirmation=null, activeMeeting=null, activeFolder='default';
  const defaultFolder={id:'default',name:'Общая',count:0};
  let folders=[defaultFolder],currentFolder='all',selectedFolder='default';
  const auth=$('auth-dialog'),history=$('history-dialog'),name=$('name-dialog'),confirm=$('confirm-dialog');
  const authError=$('auth-error'),nameError=$('name-error'),historyStatus=$('history-status');
  let requestPending=false, challenge=null, resendUntil=0, otpTimer=null, demoConfirmation=null;
  let accountAvailable=true,registrationAvailable=false,confirmationMethod='code';
  const storage={getItem:key=>window.localStorage.getItem(key),setItem:(key,value)=>window.localStorage.setItem(key,value)};
  const guestHistory=createGuestHistory({storage});
  const CLOUD_MODE_KEY='meetbrief.cloud-mode';
  function cloudMode(value){try{if(value===undefined)return window.localStorage.getItem(CLOUD_MODE_KEY)==='1';if(value)window.localStorage.setItem(CLOUD_MODE_KEY,'1');else window.localStorage.removeItem(CLOUD_MODE_KEY);}catch{return false;}}
  async function api(action,data={}){
    if(!user&&isGuestHistoryAction(action))return guestHistory(action,data);
    const response=await fetch('/api/account',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(12_000)});
    const payload=await response.json().catch(()=>null);
    if(!response.ok)throw Object.assign(new Error(payload?.error||'История сейчас недоступна. Попробуйте позже.'),{status:response.status});
    return payload;
  }
  let historyAlertTimer;
  function message(element,text=''){
    if(element===historyStatus){
      let alert=historyStatus.querySelector('.history-status-alert');
      if(!text){alert?.remove();return;}
      if(!alert){alert=node('span','','history-status-alert');alert.setAttribute('role','alert');historyStatus.append(alert);}
      alert.textContent=text;clearTimeout(historyAlertTimer);
      historyAlertTimer=setTimeout(()=>alert.remove(),5000);
      return;
    }
    element.textContent=text;element.hidden=!text;
  }
  const dialogs=[auth,history,name,confirm],closing=new Map();
  function closeNow(dialog){
    const finish=closing.get(dialog);if(finish){finish();return;}
    if(dialog.open)dialog.close();
    dialog.classList.remove('is-closing');
  }
  function closeDialog(dialog){
    if(!dialog.open)return Promise.resolve();
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){closeNow(dialog);return Promise.resolve();}
    if(closing.has(dialog))return Promise.resolve();
    return new Promise(resolve=>{
      let timer;
      const finish=()=>{
        clearTimeout(timer);dialog.removeEventListener('animationend',onEnd);
        closing.delete(dialog);
        if(dialog.open)dialog.close();
        dialog.classList.remove('is-closing');resolve();
      };
      const onEnd=event=>{if(event.target===dialog&&event.animationName==='dialog-out')finish();};
      closing.set(dialog,finish);dialog.addEventListener('animationend',onEnd);
      dialog.classList.add('is-closing');timer=setTimeout(finish,260);
    });
  }
  // Верхний край фиксируется при открытии, меняется только высота нижней части.
  function anchorDialog(dialog,content){
    let positioned=false,frame=0;
    function sync(){
      if(!dialog.open||!positioned)return;
      const style=getComputedStyle(dialog);
      const chrome=['paddingTop','paddingBottom','borderTopWidth','borderBottomWidth'].reduce((sum,key)=>sum+parseFloat(style[key]),0);
      const top=parseFloat(dialog.style.getPropertyValue('--history-top'))||16;
      const max=Math.max(140,innerHeight-top-16);
      const height=Math.min(max,Math.ceil(content.getBoundingClientRect().height+chrome));
      dialog.style.setProperty('--history-height',height+'px');
    }
    function queue(){
      if(frame)return;
      frame=requestAnimationFrame(()=>{frame=0;sync();});
    }
    function lock(){
      if(!dialog.open||positioned)return;
      const top=Math.max(16,dialog.offsetTop),height=dialog.offsetHeight;
      dialog.style.setProperty('--history-top',top+'px');
      dialog.style.setProperty('--history-height',height+'px');
      dialog.classList.add('is-positioned');positioned=true;queue();
    }
    new ResizeObserver(queue).observe(content);
    dialog.addEventListener('close',()=>{
      positioned=false;dialog.classList.remove('is-positioned');
      dialog.style.removeProperty('--history-top');dialog.style.removeProperty('--history-height');
    });
    window.addEventListener('resize',()=>{
      if(!positioned||!dialog.open)return;
      const previous=parseFloat(dialog.style.getPropertyValue('--history-top'))||16;
      dialog.style.setProperty('--history-top',Math.min(previous,Math.max(16,innerHeight-240))+'px');queue();
    });
    return {lock,queue};
  }
  const historyAnchor=anchorDialog(history,$('history-content'));
  const nameAnchor=anchorDialog(name,$('name-content'));
  const lockHistory=historyAnchor.lock,queueHistoryHeight=historyAnchor.queue;
  function open(dialog){
    for(const other of dialogs)if(other!==dialog&&other.open)closeNow(other);
    if(closing.has(dialog))closeNow(dialog);
    if(!dialog.open)dialog.showModal();
  }
  document.querySelectorAll('dialog [data-close]').forEach(button=>button.addEventListener('click',()=>closeDialog(button.closest('dialog'))));
  for(const dialog of dialogs){
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog(dialog);});
    dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeDialog(dialog);}});
  }
  function updateUser(){
    onProfileChange?.(user?.name||null);
    const button=$('history-button');
    button.setAttribute('aria-label','Мои встречи');
    $('edit-profile-name').hidden=!user;$('logout').hidden=!user;$('cloud-login').hidden=Boolean(user);
    $('history-location').textContent=user?'Сохранено в аккаунте.':'Сохранено только в этом браузере, без синхронизации.';
  }
  const nameInput=$('auth-name'),emailInput=$('auth-email'),passwordInput=$('auth-password'),otpInput=$('auth-otp');
  const inputs=[nameInput,emailInput,passwordInput,otpInput,$('meeting-name'),$('history-folder-name'),$('save-folder-name')];
  function clearValidation(input){
    input.removeAttribute('aria-invalid');(input.closest('label')||input.parentElement)?.querySelector('.validation-tip')?.remove();
    const original=input.dataset.originalDescription;
    if(original)input.setAttribute('aria-describedby',original);else input.removeAttribute('aria-describedby');
  }
  for(const input of inputs){
    input.dataset.originalDescription=input.getAttribute('aria-describedby')||'';
    input.addEventListener('input',()=>{
      clearValidation(input);
      if(auth.contains(input))message(authError);
      else if(name.contains(input))message(nameError);
      else if(history.contains(input))message(historyStatus);
    });
  }
  function invalid(input,text){
    clearValidation(input);
    const tip=node('span',text,'validation-tip');tip.id=input.id+'-validation';tip.setAttribute('role','alert');
    (input.closest('label')||input.parentElement).append(tip);input.setAttribute('aria-invalid','true');
    input.setAttribute('aria-describedby',[input.dataset.originalDescription,tip.id].filter(Boolean).join(' '));
    input.focus({preventScroll:true});
    const dialog=input.closest('dialog');
    if(dialog){const bounds=dialog.getBoundingClientRect(),rect=tip.getBoundingClientRect();if(rect.bottom>bounds.bottom-8)tip.classList.add('is-above');}
    return false;
  }
  function clearAuthValidation(){[nameInput,emailInput,passwordInput,otpInput].forEach(clearValidation);}
  const eye=$('password-eye');
  function reveal(){passwordInput.type='text';eye.classList.add('is-revealed');}
  function hidePassword(){passwordInput.type='password';eye.classList.remove('is-revealed');}
  eye.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();eye.setPointerCapture(e.pointerId);reveal();});
  for(const event of ['pointerup','pointercancel','lostpointercapture','blur'])eye.addEventListener(event,hidePassword);
  eye.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();reveal();}});
  eye.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();hidePassword();}});
  eye.addEventListener('click',e=>e.preventDefault());
  window.addEventListener('blur',hidePassword);document.addEventListener('visibilitychange',()=>{if(document.hidden)hidePassword();});
  function refreshResend(){
    const seconds=Math.max(0,Math.ceil((resendUntil-Date.now())/1000));
    const resend=$('otp-resend');resend.disabled=seconds>0||requestPending;
    resend.textContent=seconds>0?'Новый код через '+seconds+' с':'Отправить код повторно';
  }
  function updateAuth(){
    const verify=authMode==='verify',register=authMode==='register',mail=authMode==='mail';
    $('auth-title').textContent=mail?'Проверьте почту':verify?'Подтвердите почту':register?'Создать аккаунт':'Вход в аккаунт';
    $('auth-name-field').hidden=!register;
    $('auth-email-field').hidden=verify||mail;$('auth-password-field').hidden=verify||mail;
    $('otp-field').hidden=!verify;
    nameInput.required=register;emailInput.required=!verify&&!mail;passwordInput.required=!verify&&!mail;otpInput.required=verify;
    $('auth-mail-screen').hidden=!mail;$('auth-subtitle').hidden=mail;$('auth-submit').hidden=mail;
    passwordInput.autocomplete=register?'new-password':'current-password';
    $('auth-submit').textContent=verify?'Подтвердить код':register?((confirmationMethod==='link'||$('demo-confirm-link'))?'Создать аккаунт':'Получить код'):'Войти';
    $('auth-switch').hidden=authMode==='login'&&!registrationAvailable;
    $('auth-registration-closed').hidden=!(authMode==='login'&&!registrationAvailable);
    $('auth-switch').textContent=mail?'Вернуться ко входу':verify?'Изменить почту / начать заново':register?'Уже есть аккаунт? Войти':'Нет аккаунта? Зарегистрироваться';
    message(authError);clearAuthValidation();hidePassword();
    if(!verify){clearInterval(otpTimer);otpTimer=null;}
  }
  function showMailScreen(response,localDemo=false){
    authMode='mail';passwordInput.value='';updateAuth();
    $('auth-mail-address').textContent=response.email;
    const demo=$('demo-confirm-link');
    if(demo)demo.hidden=!localDemo;
    if(localDemo){
      demoConfirmation={email:response.email,challenge:response.challenge,code:response.devCode};
      $('auth-mail-screen').classList.add('is-demo');
    }else{
      demoConfirmation=null;$('auth-mail-screen').classList.remove('is-demo');
    }
    $('auth-switch').focus();
  }
  function enterCloud(account){
    user=account;cloudMode(true);records=[];folders=[defaultFolder];currentFolder='all';activeMeeting=null;activeFolder='default';resetDraft();updateUser();
  }
  async function registrationSuccess(account){
    enterCloud(account);pending=null;demoConfirmation=null;closeNow(auth);
    $('registration-success').hidden=false;await showHistory();
  }
  $('registration-success-close').addEventListener('click',()=>{
    $('registration-success').hidden=true;queueHistoryHeight();
  });
  $('demo-confirm-link')?.addEventListener('click',async event=>{
    if(requestPending||!demoConfirmation)return;
    requestPending=true;event.currentTarget.disabled=true;
    try{const result=await api('verify',demoConfirmation);await registrationSuccess(result.user);}
    catch(error){message(authError,error.message);}
    finally{requestPending=false;event.target.disabled=false;}
  });
  function showVerification(response){
    challenge={email:response.email,challenge:response.challenge};authMode='verify';
    resendUntil=Date.now()+response.resendAfter*1000;
    $('otp-instructions').textContent='Код для '+response.email+' действует 10 минут.';
    // Тестовый код существует только в разметке локальной демонстрации.
    if($('otp-demo')){$('otp-demo').hidden=!response.devCode;$('otp-dev-code').textContent=response.devCode||'';}
    otpInput.value='';passwordInput.value='';updateAuth();refreshResend();
    clearInterval(otpTimer);otpTimer=setInterval(refreshResend,1000);
    otpInput.focus();
  }
  async function showAuth(next){
    if(!user)await session();
    if(user){enterCloud(user);return showHistory();}
    $('registration-success').hidden=true;
    if(!accountAvailable){notify('История и регистрация временно недоступны. Анализ работает без аккаунта.');return;}
    pending=next;challenge=null;authMode='login';updateAuth();open(auth);emailInput.focus();
  }
  $('auth-switch').addEventListener('click',()=>{
    if(authMode==='login'&&!registrationAvailable){message(authError,'Регистрация временно недоступна: подтверждение почты ещё не настроено.');return;}
    authMode=authMode==='verify'?'register':authMode==='login'?'register':'login';demoConfirmation=null;
    challenge=null;updateAuth();if(authMode==='register')nameInput.focus();else emailInput.focus();
  });
  auth.addEventListener('close',()=>{demoConfirmation=null;hidePassword();clearInterval(otpTimer);otpTimer=null;passwordInput.value='';otpInput.value='';if($('otp-dev-code'))$('otp-dev-code').textContent='';});
  function validateAuth(){
    clearAuthValidation();
    if(authMode==='mail')return false;
    if(authMode==='verify')return /^\d{6}$/.test(otpInput.value)||invalid(otpInput,'Введите шесть цифр кода.');
    if(authMode==='register'&&!nameInput.value.trim())return invalid(nameInput,'Введите ваше имя.');
    if(!emailInput.value.trim())return invalid(emailInput,'Введите электронную почту.');
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.value.trim()))return invalid(emailInput,'Введите корректный адрес, например name@example.com.');
    if(!passwordInput.value)return invalid(passwordInput,'Введите пароль.');
    if(passwordInput.value.length<10||passwordInput.value.length>128)return invalid(passwordInput,'Пароль должен содержать от 10 до 128 символов.');
    return true;
  }
  $('auth-form').addEventListener('submit',async e=>{
    e.preventDefault();if(requestPending||!validateAuth())return;
    requestPending=true;$('auth-submit').disabled=true;message(authError);hidePassword();
    try{
      const payload=authMode==='verify'?{...challenge,code:otpInput.value}:{email:emailInput.value,password:passwordInput.value,name:nameInput.value};
      const response=await api(authMode,payload);
      if(response.confirmationRequired){showMailScreen(response);return;}
      if(response.verificationRequired){
        if(response.devCode&&$('demo-confirm-link'))showMailScreen(response,true);
        else showVerification(response);
        return;
      }
      enterCloud(response.user);passwordInput.value='';closeNow(auth);
      const next=pending;pending=null;if(next==='save')showSave();else await showHistory();
    }catch(e){if(authMode==='verify'&&/код/i.test(e.message))invalid(otpInput,e.message);else message(authError,e.message);}
    finally{requestPending=false;$('auth-submit').disabled=false;if(authMode==='verify')refreshResend();}
  });
  $('otp-resend').addEventListener('click',async()=>{
    if(requestPending||!challenge||Date.now()<resendUntil)return;
    requestPending=true;refreshResend();message(authError);
    try{showVerification(await api('resend',challenge));}
    catch(e){message(authError,e.message);}
    finally{requestPending=false;refreshResend();}
  });
  async function session(){
    try{const session=await api('session');user=session.user;accountAvailable=true;registrationAvailable=session.registrationAvailable!==false;confirmationMethod=session.confirmationMethod||'code';if(auth.open&&authMode==='login')updateAuth();updateUser();}catch(error){if(error.status===503)accountAvailable=false;}
  }
  // Ссылка подтверждения содержит одноразовый токен во фрагменте URL, не в query.
  async function restoreSession(){
    const token=new URLSearchParams(location.hash.slice(1)).get('confirmation_token');
    if(token){
      window.history.replaceState(null,'',location.pathname+location.search);
      try{const result=await api('confirm-email',{token});await session();if(!user)throw new Error('Почта подтверждена. Войдите в аккаунт.');await registrationSuccess(user);return;}
      catch(error){notify(error.message);}
    }
    if(cloudMode()){await session();if(!user)cloudMode(false);}else updateUser();
  }
  const restoring=restoreSession();
  const dateFormatter=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'});
  function folderName(id){return folders.find(folder=>folder.id===id)?.name||'Общая';}
  function renderFolderTabs(){
    const tabs=$('history-folders');tabs.replaceChildren();
    const items=[{id:'all',name:'Все',count:records.length},...folders.map(folder=>({...folder,count:records.filter(record=>(record.folderId||'default')===folder.id).length}))];
    for(const folder of items){
      const button=node('button','','folder-tab');button.type='button';button.setAttribute('aria-pressed',String(currentFolder===folder.id));
      button.append(node('span',folder.name),node('span',String(folder.count),'folder-count'));
      button.addEventListener('click',()=>{currentFolder=folder.id;renderFolderTabs();historyItems();});
      tabs.append(button);
    }
  }
  function historyItems(){
    const query=$('history-search').value.trim().toLocaleLowerCase('ru');
    const visible=records.filter(record=>(currentFolder==='all'||(record.folderId||'default')===currentFolder)&&record.title.toLocaleLowerCase('ru').includes(query));
    const list=$('history-list');list.replaceChildren();
    historyStatus.textContent=visible.length+' показано · '+records.length+' из 100 встреч';
    if(!visible.length){const box=node('div','','history-empty');box.append(node('h3',query?'Ничего не найдено':'Пока нет встреч'),node('p',query?'Попробуйте другое название.':currentFolder==='all'?'Сформируйте итоги и сохраните первую встречу.':'В этой папке пока нет сохранённых встреч.'));list.append(box);return;}
    for(const record of visible){
      const row=node('article','','history-item'),details=node('button','','meeting-open');details.type='button';
      details.append(node('strong',record.title),node('span',dateFormatter.format(new Date(record.updatedAt))+' · Задач: '+record.taskCount+' · '+folderName(record.folderId||'default')));
      details.addEventListener('click',async()=>{
        if(isBusy())return message(historyStatus,'Дождитесь завершения анализа.');
        const run=async()=>{try{const item=(await api('open',{id:record.id})).meeting;activeMeeting=item.id;activeFolder=item.folderId||'default';loadDraft(item);closeDialog(history);notify('Встреча открыта.');}catch(e){message(historyStatus,e.message);}};
        if(getDraft()?.text&&!activeMeeting)askConfirm('Открыть другую встречу?','Текущая несохранённая расшифровка будет заменена.',run,'Открыть');else await run();
      });
      const controls=node('div','','meeting-controls');
      const rename=node('button','','meeting-icon');rename.type='button';rename.innerHTML='<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m12.9 4.3 2.8 2.8M4 16l.8-3.6 8-8a1.8 1.8 0 0 1 2.5 0l.3.3a1.8 1.8 0 0 1 0 2.5l-8 8L4 16Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';rename.title='Переименовать';rename.setAttribute('aria-label','Переименовать '+record.title);
      rename.addEventListener('click',()=>showName('rename',record));
      const remove=node('button','','meeting-icon delete-icon');remove.type='button';remove.title='Удалить встречу';remove.setAttribute('aria-label','Удалить '+record.title);
      remove.innerHTML='<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 5h14M7 5V3h6v2m-8 0 1 12h8l1-12M8 8v6m4-6v6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      remove.addEventListener('click',()=>askConfirm('Удалить встречу?',record.title+' будет удалена из истории. Это действие нельзя отменить.',async()=>{try{await api('delete',{id:record.id});if(activeMeeting===record.id)activeMeeting=null;await showHistory();}catch(e){await showHistory();message(historyStatus,e.message);}},'Удалить',true));
      const move=node('button','','meeting-icon');move.type='button';move.title='Переместить в папку';move.setAttribute('aria-label','Переместить '+record.title);
      move.innerHTML='<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 5h5l2 2h7v9H3V5Zm5 7h6m-2.5-2.5L14 12l-2.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      move.addEventListener('click',()=>showName('move',record));
      controls.append(rename,move,remove);row.append(details,controls);list.append(row);
    }
  }
  let historyRequest=0;
  async function showHistory(){
    const request=++historyRequest,account=user;
    $('history-user').textContent=user?user.name+' · '+user.email:'Локальная история · без регистрации';
    updateUser();
    try{
      const response=await api('list');
      if(request!==historyRequest||user!==account)return;
      records=response.meetings;folders=response.folders||[defaultFolder];
      if(currentFolder!=='all'&&!folders.some(folder=>folder.id===currentFolder))currentFolder='all';
      $('history-search').value='';$('history-folder-create').hidden=true;
      renderFolderTabs();historyItems();
    }catch(e){
      if(request!==historyRequest||user!==account)return;
      // Если хранилище недоступно, не оставляем записи предыдущего режима.
      records=[];folders=[defaultFolder];currentFolder='all';renderFolderTabs();historyItems();
      message(historyStatus,e.message);
    }
    open(history);lockHistory();queueHistoryHeight();
  }
  $('history-search').addEventListener('input',historyItems);
  $('new-folder').addEventListener('click',()=>{const form=$('history-folder-create');form.hidden=!form.hidden;if(!form.hidden){$('history-folder-name').value='';clearValidation($('history-folder-name'));$('history-folder-name').focus();}});
  $('history-folder-cancel').addEventListener('click',()=>{$('history-folder-create').hidden=true;});
  $('history-folder-create').addEventListener('submit',async e=>{
    e.preventDefault();if(requestPending)return;
    const input=$('history-folder-name');if(!input.value.trim()){invalid(input,'Введите название папки.');return;}
    requestPending=true;
    try{const response=await api('create-folder',{name:input.value.trim()});folders.push(response.folder);currentFolder=response.folder.id;$('history-folder-create').hidden=true;renderFolderTabs();historyItems();}
    catch(e){invalid(input,e.message);}
    finally{requestPending=false;}
  });
  $('history-button').addEventListener('click',async()=>{await restoring;await showHistory();});
  $('cloud-login').addEventListener('click',()=>{
    if(isBusy())return message(historyStatus,'Дождитесь завершения анализа.');
    const run=()=>showAuth('history');
    if(getDraft()?.text)askConfirm('Перейти в аккаунт?','Гостевая история останется в этом браузере. Текущий текст будет очищен после входа; сохраните его заранее, если нужно.',run,'Перейти');
    else run();
  });
  function askConfirm(title,text,action,label='Подтвердить',danger=false){
    confirmation=action;$('confirm-title').textContent=title;$('confirm-text').textContent=text;
    $('confirm-action').textContent=label;$('confirm-action').classList.toggle('danger',danger);open(confirm);
  }
  $('confirm-action').addEventListener('click',async()=>{
    const action=confirmation;confirmation=null;await closeDialog(confirm);if(action)await action();
  });
  $('new-meeting').addEventListener('click',()=>{
    if(isBusy())return message(historyStatus,'Дождитесь завершения анализа.');
    const run=()=>{activeMeeting=null;activeFolder='default';resetDraft();closeDialog(history);};
    if(getDraft()?.text&&!activeMeeting)askConfirm('Начать новую встречу?','Текущий несохранённый текст будет очищен.',run,'Начать');else run();
  });
  $('logout').addEventListener('click',async()=>{
    if(isBusy())return message(historyStatus,'Дождитесь завершения анализа.');
    try{await api('logout');$('registration-success').hidden=true;user=null;cloudMode(false);records=[];folders=[defaultFolder];currentFolder='all';activeMeeting=null;activeFolder='default';updateUser();resetDraft();closeDialog(history);notify('Вы вышли из аккаунта. Гостевая история доступна.');}
    catch(e){message(historyStatus,e.message);}
  });
  const folderTrigger=$('meeting-folder-choice'),folderOptions=$('meeting-folder-options');
  function closeFolderOptions(){folderOptions.hidden=true;folderTrigger.setAttribute('aria-expanded','false');}
  function renderFolderOptions(){
    $('meeting-folder-value').textContent=folderName(selectedFolder);
    folderOptions.replaceChildren();
    for(const folder of folders){
      const option=node('button','','choice-option');option.type='button';option.setAttribute('role','option');option.setAttribute('aria-selected',String(folder.id===selectedFolder));
      option.append(node('span',folder.name),node('span','✓','choice-check'));
      option.addEventListener('click',()=>{selectedFolder=folder.id;renderFolderOptions();closeFolderOptions();$('save-folder-create').hidden=true;folderTrigger.focus();});
      folderOptions.append(option);
    }
    const create=node('button','+ Создать новую папку','choice-option folder-new-choice');create.type='button';create.setAttribute('role','option');create.setAttribute('aria-selected','false');
    create.addEventListener('click',()=>{closeFolderOptions();$('save-folder-create').hidden=false;$('save-folder-name').value='';clearValidation($('save-folder-name'));$('save-folder-name').focus();});
    folderOptions.append(create);
  }
  folderTrigger.addEventListener('click',()=>{const open=folderOptions.hidden;folderOptions.hidden=!open;folderTrigger.setAttribute('aria-expanded',String(open));if(open)folderOptions.querySelector('[aria-selected=true]')?.focus();});
  folderOptions.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeFolderOptions();folderTrigger.focus();return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const items=[...folderOptions.querySelectorAll('button')],index=items.indexOf(document.activeElement);items[(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();}
  });
  name.addEventListener('click',e=>{if(!e.target.closest('#meeting-folder-field'))closeFolderOptions();});
  name.addEventListener('close',closeFolderOptions);
  $('save-folder-cancel').addEventListener('click',()=>{$('save-folder-create').hidden=true;folderTrigger.focus();});
  $('save-folder-name').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('save-folder-submit').click();}});
  $('save-folder-submit').addEventListener('click',async()=>{
    if(requestPending)return;const input=$('save-folder-name');if(!input.value.trim()){invalid(input,'Введите название папки.');return;}
    requestPending=true;$('save-folder-submit').disabled=true;
    try{const response=await api('create-folder',{name:input.value.trim()});folders.push(response.folder);selectedFolder=response.folder.id;renderFolderOptions();$('save-folder-create').hidden=true;folderTrigger.focus();}
    catch(e){invalid(input,e.message);}
    finally{requestPending=false;$('save-folder-submit').disabled=false;}
  });
  async function showName(action,record){
    nameAction={action,record};const token=nameAction;message(nameError);
    const moving=action==='move',renaming=action==='rename',profile=action==='profile';
    $('name-title').textContent=profile?'Изменить имя':moving?'Переместить встречу':renaming?'Переименовать встречу':'Сохранить встречу';
    $('name-subtitle').textContent=profile?'Укажите настоящее имя, чтобы MeetBrief мог выделить ваши поручения в расшифровках.':moving?record.title:renaming?'Обновите название в истории.':(user?'Расшифровка и итоги будут сохранены в аккаунте.':'Расшифровка и итоги останутся в этом браузере.');
    $('name-submit').textContent=moving?'Переместить':'Сохранить';
    $('meeting-name-field').hidden=moving;$('meeting-folder-field').hidden=renaming||profile;
    $('meeting-name-label').textContent=profile?'Имя':'Название встречи';$('meeting-name').maxLength=profile?60:100;$('meeting-name').placeholder=profile?'Ваше имя':'Например, планирование релиза';
    $('meeting-name').value=profile?user.name:record?.title||getDraft()?.result?.title||'Встреча '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'short'}).format(new Date());
    selectedFolder=record?.folderId||(activeMeeting?activeFolder:'default');closeFolderOptions();$('save-folder-create').hidden=true;renderFolderOptions();
    open(name);nameAnchor.lock();if(moving)folderTrigger.focus();else{$('meeting-name').focus();$('meeting-name').select();}
    if(!renaming&&!profile){
      try{const response=await api('folders');if(nameAction!==token)return;folders=response.folders;if(!folders.some(folder=>folder.id===selectedFolder))selectedFolder='default';renderFolderOptions();}
      catch(e){if(nameAction===token)message(nameError,e.message);}
    }
  }
  $('edit-profile-name').addEventListener('click',()=>{if(user)showName('profile');});
  function showSave(){
    if(!getDraft()?.result)return;
    showName('save');
  }
  const saveButtons=[$('save-meeting-top')];
  function setSaveLabel(value){saveButtons.forEach(button=>{button.querySelector('span').textContent=value;button.setAttribute('aria-label',value);});}
  saveButtons.forEach(button=>button.addEventListener('click',async()=>{await restoring;showSave();}));
  $('name-form').addEventListener('submit',async e=>{
    e.preventDefault();if(requestPending||!nameAction)return;
    requestPending=true;$('name-submit').disabled=true;saveButtons.forEach(button=>button.disabled=true);message(nameError);
    try{
      const title=$('meeting-name').value.trim();if(nameAction.action!=='move'&&!title){invalid($('meeting-name'),nameAction.action==='profile'?'Введите имя.':'Введите название встречи.');return;}
      if(nameAction.action==='profile'){const response=await api('profile-name',{name:title});user=response.user;updateUser();closeNow(name);await showHistory();}
      else if(nameAction.action==='move'){await api('move',{id:nameAction.record.id,folderId:selectedFolder});if(activeMeeting===nameAction.record.id)activeFolder=selectedFolder;currentFolder=selectedFolder;closeNow(name);await showHistory();}
      else if(nameAction.action==='rename'){await api('rename',{id:nameAction.record.id,title});closeNow(name);await showHistory();}
      else{const draft=getDraft();if(!draft?.result)throw new Error('Сначала сформируйте итоги.');const saved=await api('save',{title,text:draft.text,result:draft.result,folderId:selectedFolder});activeMeeting=saved.meeting.id;activeFolder=saved.meeting.folderId||'default';setTitle?.(title);closeDialog(name);notify('Встреча сохранена: '+title);setSaveLabel('Сохранено');}
    }catch(e){message(nameError,e.message);}
    finally{requestPending=false;$('name-submit').disabled=false;saveButtons.forEach(button=>button.disabled=false);}
  });
  return {draftChanged(){activeMeeting=null;activeFolder='default';setSaveLabel('Сохранить встречу');}};
}
