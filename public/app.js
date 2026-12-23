import { toText, detailText } from './meeting-export.js';
import { EXAMPLE } from './example.js';
import { requestMeeting } from './summary-client.js';
import { fitsPaste } from './paste-limit.js';
import { createEvidenceHighlight, getEvidenceExcerpt } from './evidence-highlight.js';
import { setupAccount } from './account-ui.js';
import { filterTasks, getOwners, ownerPalette, isUrgentDeadline, matchOwnOwner, isOwn } from './task-filters.js';
// Одна подсказка для всех кнопок, включая создаваемые после анализа.
function setupTooltips(){
  const tip=document.createElement('div');tip.className='app-tooltip';tip.setAttribute('aria-hidden','true');tip.hidden=true;
  const topLayer=typeof tip.showPopover==='function';
  if(topLayer)tip.setAttribute('popover','manual');
  document.body.append(tip);
  let timer,active=null;
  const generatedLabels=new WeakSet();
  function convert(button){
    if(!button.hasAttribute('title'))return;
    const label=button.getAttribute('title').trim();button.removeAttribute('title');
    if(button.matches('#save-meeting-top,#history-button,#theme-switch')){
      delete button.dataset.tooltip;
      if(label&&!button.hasAttribute('aria-label'))button.setAttribute('aria-label',label);
      return;
    }
    if(label){
      button.dataset.tooltip=label;
      if(!button.hasAttribute('aria-label')&&(!button.textContent.trim()||button.matches('.header-save,.header-history'))||generatedLabels.has(button)){
        button.setAttribute('aria-label',label);generatedLabels.add(button);
      }
    }else{
      delete button.dataset.tooltip;
      if(generatedLabels.has(button)){button.removeAttribute('aria-label');generatedLabels.delete(button);}
    }
  }
  function scan(root){
    if(root.nodeType!==1)return;
    if(root.matches('button[title]'))convert(root);
    root.querySelectorAll('button[title]').forEach(convert);
  }
  scan(document.body);
  new MutationObserver(records=>{
    for(const record of records){
      if(record.type==='attributes'&&record.target.matches('button'))convert(record.target);
      else for(const node of record.addedNodes)scan(node);
    }
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['title']});
  function hide(){
    clearTimeout(timer);active=null;
    if(topLayer&&tip.matches(':popover-open'))tip.hidePopover();
    tip.hidden=true;
  }
  function queue(button){
    hide();
    if(!button?.dataset.tooltip||button.disabled||button.hidden)return;
    active=button;
    timer=setTimeout(()=>{
      if(active!==button||!button.isConnected)return;
      tip.textContent=button.dataset.tooltip;
      (button.closest('dialog[open]')||document.body).append(tip);
      tip.hidden=false;
      if(topLayer){try{tip.showPopover();}catch{tip.hidden=true;return;}}
      const rect=button.getBoundingClientRect(),box=tip.getBoundingClientRect();
      const x=Math.max(8,Math.min(innerWidth-box.width-8,rect.left+(rect.width-box.width)/2));
      const above=rect.top-box.height-8;
      const y=above>=8?above:Math.min(innerHeight-box.height-8,rect.bottom+8);
      tip.style.left=x+'px';tip.style.top=Math.max(8,y)+'px';
    },130);
  }
  document.addEventListener('pointerover',event=>{
    if(event.pointerType!=='mouse')return;
    const button=event.target.closest?.('button[data-tooltip]');if(button&&!button.contains(event.relatedTarget))queue(button);
  });
  document.addEventListener('pointerout',event=>{
    if(active?.contains(event.target)&&!active.contains(event.relatedTarget))hide();
  });
  document.addEventListener('focusin',event=>{const button=event.target.closest?.('button[data-tooltip]');if(button?.matches(':focus-visible'))queue(button);});
  document.addEventListener('focusout',event=>{if(active?.contains(event.target))hide();});
  document.addEventListener('pointerdown',hide,true);
  document.addEventListener('scroll',hide,{passive:true,capture:true});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
  window.addEventListener('resize',hide);
}
setupTooltips();
const $ = id => document.getElementById(id);
const source = $('source'), form = $('brief-form'), result = $('result');
const run = $('run'), runLabel = $('run-label'), error = $('error');
const counter = $('counter'), badge = $('result-badge'), actions = $('result-actions');
const example = $('example'), paste=$('paste'), clear = $('clear'), status = $('action-status');
const saveTop=$('save-meeting-top');
const evidenceHighlight=createEvidenceHighlight(source,$('source-highlight'));
let current = null;
let busy = false;
let accountUI;
let profileName=null,refreshTaskPresentation=null;
const initialMarkup = result.innerHTML;
const workspace = form.closest('.workspace');
const resultPanel = result.closest('.panel');
const stickyStack=$('result-sticky-stack');
let summaryState=null;
const desktop = matchMedia('(min-width: 761px) and (min-height: 640px)');
const brand=document.querySelector('.brand');
brand.addEventListener('click',event=>{
  event.preventDefault();
  window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
});
let workspaceBoundary=0;
// Заголовок плавно исчезает при прокрутке, не меняя высоту страницы.
const scrollHero=document.querySelector('.intro');
let heroScrollRange=Math.max(1,scrollHero.offsetHeight*.92),lastHeroProgress=-1;
function paintHeroScroll(){
  const linear=Math.max(0,Math.min(1,scrollY/heroScrollRange));
  const progress=Math.round(linear*1000)/1000;
  if(progress!==lastHeroProgress){
    lastHeroProgress=progress;
    scrollHero.style.setProperty('--hero-scroll-progress',String(progress));
  }
}
new ResizeObserver(()=>{
  heroScrollRange=Math.max(1,scrollHero.offsetHeight*.92);
  paintHeroScroll();
}).observe(scrollHero);
let layoutFrame=0;
let pinFrame=0;
let leftStartHeight=0,leftCapacity=0,leftMode='initial',lastLeftScroll=0;
function updateLeftHeight(){
  if(!desktop.matches||!leftStartHeight)return;
  const position=scrollY;
  const movingDown=position>lastLeftScroll+0.5;
  const longEnough=!!summaryState&&resultPanel.offsetHeight>leftStartHeight+3;
  if(!longEnough)leftMode='initial';
  else if(position>=workspaceBoundary-0.5)leftMode='expanded';
  else if(leftMode==='expanded'&&position<workspaceBoundary-3)leftMode='returning';
  else if(leftMode==='returning'&&movingDown)leftMode='initial';
  if(position<=0.5)leftMode='initial';
  lastLeftScroll=position;
  const expandedHeight=Math.max(leftStartHeight,Math.min(leftCapacity,resultPanel.offsetHeight));
  let target=leftStartHeight;
  if(leftMode==='expanded')target=expandedHeight;
  else if(leftMode==='returning'){
    // Moving back toward the hero: reduce height by exactly the top's
    // movement, while converging to the original size at the very top.
    const travel=Math.max(0,workspaceBoundary-position);
    const fixedBottom=Math.max(leftStartHeight,expandedHeight-travel);
    const convergent=leftStartHeight+(expandedHeight-leftStartHeight)*Math.max(0,Math.min(1,position/Math.max(1,workspaceBoundary)));
    target=Math.min(fixedBottom,convergent);
  }
  workspace.classList.toggle('left-returning',leftMode==='returning');
  setPx(workspace,'--input-height',target);
  const visibleCap=Math.max(leftStartHeight,leftCapacity-Math.max(0,workspaceBoundary-position));
  setPx(workspace,'--left-visible-cap',visibleCap);
}
function syncDocumentPin(){
  if(pinFrame)return;
  pinFrame=requestAnimationFrame(()=>{
    pinFrame=0;
    paintHeroScroll();
    const navBottom=document.querySelector('.header').getBoundingClientRect().bottom;
    const stickyTop=parseFloat(getComputedStyle(stickyStack).top)||navBottom+16;
    const pinned=desktop.matches&&!!summaryState&&stickyStack.getBoundingClientRect().top<=stickyTop+1&&resultPanel.getBoundingClientRect().top<navBottom+15;
    stickyStack.classList.toggle('is-document-pinned',pinned);
    const toolbar=result.querySelector('.task-toolbar');
    if(toolbar){
      const toolbarTop=parseFloat(getComputedStyle(toolbar).top)||0;
      toolbar.classList.toggle('is-task-pinned',pinned&&toolbar.getBoundingClientRect().top<=toolbarTop+1);
    }
    updateLeftHeight();
  });
}
window.addEventListener('scroll',syncDocumentPin,{passive:true});
window.addEventListener('resize',syncDocumentPin,{passive:true});

function setPx(element,name,value){
  const next=Math.round(value)+'px';
  if(element.style.getPropertyValue(name)!==next)element.style.setProperty(name,next);
}
// Измеряем высоту текста в отдельном поле, не трогая курсор пользователя.
const tape = document.createElement('textarea');
tape.tabIndex = -1;
tape.setAttribute('aria-hidden','true');
Object.assign(tape.style,{position:'fixed',left:'-10000px',top:'0',height:'0px',minHeight:'0px',maxHeight:'0px',resize:'none',pointerEvents:'none',visibility:'hidden',overflow:'hidden',flex:'none'});
document.body.append(tape);
let measuredText=null,measuredWidth=0,measuredTextHeight=0;
new ResizeObserver(()=>{
  setPx(resultPanel,'--meeting-header-height',stickyStack.offsetHeight);
}).observe(stickyStack);
function scheduleLayout() {
  if(layoutFrame)return;
  layoutFrame=requestAnimationFrame(()=>{
    layoutFrame=0;
    syncDocumentPin();
    if(!desktop.matches)return;
    const footer=document.querySelector('.footer');
    const navHeight=document.querySelector('.header').getBoundingClientRect().height;
    const heroHeight=document.querySelector('.intro').offsetHeight;
    workspaceBoundary=Math.max(0,heroHeight-16);
    const footerHeight=footer.getBoundingClientRect().height;
    const available=Math.max(180,Math.floor(innerHeight-navHeight-heroHeight-footerHeight-2));
    const cap=Math.max(180,Math.floor(innerHeight-navHeight-16-footerHeight-2));
    const base=Math.min(480,available);
    setPx(workspace,'--panel-base',base);
    setPx(workspace,'--sticky-panel-top',navHeight+16);
    setPx(workspace,'--sticky-panel-cap',cap);
    const sourceRect=source.getBoundingClientRect();
    if(measuredText!==source.value||Math.abs(measuredWidth-sourceRect.width)>.25){
      const style=getComputedStyle(source);
      for(const property of ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','padding','border','boxSizing','whiteSpace','wordBreak','overflowWrap'])tape.style[property]=style[property];
      tape.style.width=sourceRect.width+'px';
      tape.value=source.value;
      measuredText=source.value;measuredWidth=sourceRect.width;
      measuredTextHeight=tape.scrollHeight+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth);
    }
    const inputChrome=form.getBoundingClientRect().height-sourceRect.height;
    leftStartHeight=Math.min(available,Math.max(base,Math.ceil(measuredTextHeight+inputChrome+2)));
    leftCapacity=cap;
    updateLeftHeight();
    setPx(resultPanel,'--meeting-header-height',stickyStack.offsetHeight);
  });
}
window.addEventListener('resize',()=>{measuredWidth=0;scheduleLayout();});
desktop.addEventListener('change',scheduleLayout);
function clearSummary(){
  if(summaryState){summaryState.section.remove();summaryState.heading?.remove();summaryState.toolbar?.remove();}
  summaryState=null;leftMode='initial';workspace.classList.remove('left-returning');stickyStack.classList.remove('has-summary','is-document-pinned');
  result.removeAttribute('tabindex');result.removeAttribute('aria-label');
}
// Прокрутка остаётся нативной, без перехвата колеса и трекпада.




// Тема и гостевая история хранятся в браузере. Облачная история хранится отдельно.
const themeSwitch = $('theme-switch');
let theme = 'light';
let switching = false;
try { theme = localStorage.getItem('meetbrief-theme') === 'dark' ? 'dark' : 'light'; } catch {}
function applyTheme(next) {
  theme = next;
  document.documentElement.dataset.theme = next;
  themeSwitch.setAttribute('aria-pressed', String(next === 'dark'));
  themeSwitch.setAttribute('aria-label', next === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему');
  document.querySelector('meta[name="theme-color"]').setAttribute('content',next === 'dark' ? '#101214' : '#f2f2f7');
  try { localStorage.setItem('meetbrief-theme',next); } catch {}
}
applyTheme(theme);
themeSwitch.addEventListener('click',async () => {
  if (switching) return;
  const next = theme === 'dark' ? 'light' : 'dark';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {applyTheme(next);return;}
  const rect=themeSwitch.getBoundingClientRect();
  const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
  const radius=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y));
  switching=true;
  const ease='cubic-bezier(.4,0,.2,1)';
  try {
    if (typeof document.startViewTransition === 'function') {
      const transition=document.startViewTransition(()=>applyTheme(next));
      await transition.ready;
      document.documentElement.animate({clipPath:['circle(0px at '+x+'px '+y+'px)','circle('+radius+'px at '+x+'px '+y+'px)']},{duration:560,easing:ease,pseudoElement:'::view-transition-new(root)'});
      await transition.finished;
    } else {
      // Fallback reveals the new palette through a circular hole in the old background.
      const oldBackground=getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
      const overlay=make('div','','theme-reveal-fallback'); overlay.setAttribute('aria-hidden','true');
      overlay.style.background=oldBackground;
      document.body.append(overlay);
      applyTheme(next);
      await new Promise(resolve=>{
        let start;
        function draw(at){
          start ??= at;
          const progress=Math.min(1,(at-start)/560);
          const size=radius*(1-Math.pow(1-progress,3));
          overlay.style.maskImage='radial-gradient(circle at '+x+'px '+y+'px, transparent '+size+'px, black '+(size+1)+'px)';
          if(progress<1) requestAnimationFrame(draw); else {overlay.remove();resolve();}
        }
        requestAnimationFrame(draw);
      });
    }
  } catch { applyTheme(next); }
  finally {switching=false;}
});

function make(tag, text = '', className = '') {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function updateCounter() {
  counter.textContent = source.value.length.toLocaleString('ru-RU') + ' / 24 000';
  counter.classList.toggle('near-limit', source.value.length > 22_000);
  clear.disabled = busy || !source.value;
  scheduleLayout();
}
function hideError() {
  error.hidden = true;
  source.removeAttribute('aria-invalid');
  scheduleLayout();
}
function showError(message, invalid = false) {
  error.textContent = message;
  error.hidden = false;
  if (invalid) source.setAttribute('aria-invalid','true');
  scheduleLayout();
}
function setBadge(text, style = '') {
  badge.textContent = text;
  badge.className = 'result-badge' + (style ? ' is-' + style : '');
  badge.hidden=style==='ready';
}
const settlingAnalysis=[];
function setAnalysisMotion(isBusy){
  for(const motion of settlingAnalysis.splice(0))motion.cancel();
  const root=document.documentElement;
  const nodes=[...document.querySelectorAll('.illustration-note,.illustration-result')];
  const settle=!isBusy&&root.classList.contains('analysis-busy')&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before=settle?nodes.map(node=>getComputedStyle(node).transform):[];
  root.classList.toggle('analysis-busy',isBusy);
  if(settle){
    nodes.forEach((node,index)=>{
      const after=getComputedStyle(node).transform;
      if(before[index]!==after&&typeof node.animate==='function'){
        const motion=node.animate([{transform:before[index]},{transform:after}],{duration:760,easing:'cubic-bezier(.2,.75,.25,1)'});
        settlingAnalysis.push(motion);
      }
    });
  }
}
let runState='idle';
function setRunState(state){
  const changed=runState!==state;
  runState=state;
  run.classList.toggle('is-analyzing',state==='loading');
  run.classList.toggle('is-complete',state==='success');
  runLabel.textContent=state==='loading'?'Анализируем встречу…':state==='success'?'Итог сформирован':state==='rerun'?'Повторить анализ':'Сформировать итог';
  run.title=state==='success'?'Итог уже готов. Нажмите, чтобы выбрать повторный анализ.':'';
  if(changed&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof runLabel.animate==='function'){runLabel.getAnimations().forEach(animation=>animation.cancel());runLabel.animate([{opacity:.55,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:230,easing:'ease-out'});}
}
function updateBusy(isBusy) {
  busy = isBusy;
  setAnalysisMotion(isBusy);
  run.disabled = isBusy;
  source.readOnly = isBusy;
  example.disabled = isBusy;
  paste.disabled = isBusy;
  clear.disabled = isBusy || !source.value;
  setRunState(isBusy?'loading':current?'success':'idle');
  result.setAttribute('aria-busy', String(isBusy));
}
const resultHeading=$('result-heading'),resultSubtitle=$('result-subtitle'),titleEdit=$('edit-meeting-title');
const resultTitleRow=resultHeading.closest('.result-title-row');
const titleBlock=resultTitleRow.parentElement;
new ResizeObserver(scheduleLayout).observe(resultHeading.closest('.panel-header'));
let titleEditor=null;
const titleMotion=new Map();
function reorderTitle(generated){
  const wasGenerated=titleBlock.classList.contains('has-result-title');
  if(wasGenerated===generated)return;
  const elements=[resultTitleRow,resultSubtitle];
  const before=elements.map(element=>element.getBoundingClientRect().top);
  elements.forEach(element=>titleMotion.get(element)?.cancel());
  titleBlock.classList.toggle('has-result-title',generated);
  resultTitleRow.classList.toggle('has-meeting-title',generated);
  if(generated)titleBlock.insertBefore(resultSubtitle,resultTitleRow);
  else titleBlock.insertBefore(resultTitleRow,resultSubtitle);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  elements.forEach((element,index)=>{
    const delta=before[index]-element.getBoundingClientRect().top;
    if(Math.abs(delta)<1)return;
    const motion=element.animate([
      {transform:'translateY('+delta+'px)',opacity:.65},
      {transform:'translateY('+delta*.42+'px)',opacity:.48,offset:.46},
      {transform:'translateY(0)',opacity:1}
    ],{duration:300,easing:'cubic-bezier(.4,0,.2,1)'});
    titleMotion.set(element,motion);
  });
}
function resetTitle(){
  clearSummary();
  evidenceHighlight.clear();saveTop.hidden=true;
  titleEditor?.remove();titleEditor=null;resultHeading.hidden=false;
  reorderTitle(false);
  resultHeading.textContent='Итоги встречи';resultSubtitle.textContent='Решения и поручения';titleEdit.hidden=true;
}
function setMeetingTitle(title){
  const value=String(title||'').trim().replace(/[\r\n]+/g,' ').slice(0,100)||'Итоги встречи';
  if(current)current.title=value;
  resultHeading.textContent=value;resultHeading.hidden=false;
  reorderTitle(true);
  resultSubtitle.textContent='Итоги встречи · Решения и поручения';
  titleEdit.hidden=false;scheduleLayout();
}
titleEdit.addEventListener('click',()=>{
  if(!current||titleEditor)return;
  const editor=make('input','','meeting-title-input');titleEditor=editor;editor.type='text';editor.maxLength=100;
  editor.value=current.title||'Итоги встречи';editor.setAttribute('aria-label','Название встречи');
  resultHeading.hidden=true;titleEdit.before(editor);titleEdit.hidden=true;
  let done=false;
  function finish(save){
    if(done)return;done=true;
    const edited=editor.value.trim();
    editor.remove();titleEditor=null;
    if(current)setMeetingTitle(save&&edited?edited:current.title);
    else resetTitle();
  }
  editor.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();finish(true);titleEdit.focus();}else if(e.key==='Escape'){e.preventDefault();finish(false);titleEdit.focus();}});
  editor.addEventListener('blur',()=>finish(true));
  editor.focus();editor.select();
});
function clearResults() {
  setRunState('idle');
  refreshTaskPresentation=null;
  resetTitle();
  accountUI?.draftChanged();
  status.textContent = '';
  current = null;
  result.innerHTML = initialMarkup;
  setBadge('Ожидает текста');
  actions.hidden = true;
  scheduleLayout();
}
function loadingState() {
  refreshTaskPresentation=null;
  resetTitle();
  accountUI?.draftChanged();
  status.textContent = 'Выполняется анализ встречи.';
  setBadge('Обработка', 'loading');
  actions.hidden = true;
  result.replaceChildren();
  const content = make('div','','empty-state');
  const orb = make('div','','loading-orb');
  orb.setAttribute('aria-hidden','true');
  orb.append(make('div','','spinner'));
  content.append(orb, make('h3','Анализируем встречу…'), make('p','Выделяем решения и явно согласованные задачи. Это может занять несколько секунд.'));
  const lines = make('div','','loading-lines'); lines.setAttribute('aria-hidden','true');
  lines.append(make('span'),make('span')); content.append(lines);
  result.append(content);
  scheduleLayout();
}
function errorState(message) {
  status.textContent = 'Не удалось обработать встречу. Исходный текст сохранён; запрос можно повторить.';
  setBadge('Ошибка','error');
  const content = make('div','','empty-state');
  const icon = make('div','!','failure-icon'); icon.setAttribute('aria-hidden','true');
  const retry = make('button','Повторить запрос','secondary retry');
  retry.type = 'button'; retry.id = 'retry'; retry.addEventListener('click', () => form.requestSubmit());
  content.append(icon,make('h3','Не удалось обработать'),make('p',message + ' Исходный текст сохранён.'),retry);
  result.replaceChildren(content);
  scheduleLayout();
}
// Карточка задачи: срок, ответственный, подробности и ссылка на её источник.
function renderTask(task, index, palette) {
  const li = make('li','','task-card');
  const body = make('div','','task-body');
  const taskHead=make('div','','task-card-heading');
  taskHead.append(make('p',task.task,'task-text'));
  const detailButton=make('button','Подробнее о задаче','task-details-toggle');detailButton.type='button';
  detailButton.setAttribute('aria-expanded','false');detailButton.setAttribute('aria-controls','detail-'+index);
  const detailCaret=make('span','','evidence-caret');detailCaret.setAttribute('aria-hidden','true');detailCaret.innerHTML='<svg viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  detailButton.append(detailCaret);taskHead.append(detailButton);body.append(taskHead);
  const detail=make('div','','task-details');detail.id='detail-'+index;detail.setAttribute('aria-hidden','true');detail.inert=true;
  const detailInner=make('div','','task-details-inner');
  const detailsList=make('dl','','task-details-list');
  for(const [key,label] of [['action','Что сделать'],['goal','Зачем / причина'],['context','Контекст и условия']]){
    const value=detailText(task.details?.[key]);if(value.trim()){
      const row=make('div','','task-detail-row');row.append(make('dt',label),make('dd',value));detailsList.append(row);
    }
  }
  if(detailsList.childElementCount)detailInner.append(detailsList);else detailInner.append(make('p','Дополнительные подробности в результате не указаны. Проверьте фрагмент расшифровки ниже.','task-detail-empty'));
  if(task.evidence){
    const excerpt=getEvidenceExcerpt(source.value,task.evidence);
    const quote=make('div','','task-source-quote');
    quote.setAttribute('role','button');quote.tabIndex=0;
    quote.setAttribute('aria-label','Показать этот фрагмент в расшифровке');
    const showSource=event=>{
      event.stopPropagation();
      if(event.type==='keydown'){
        if(event.key!=='Enter'&&event.key!==' ')return;
        event.preventDefault();
      }else{
        const selection=window.getSelection();
        if(selection&&!selection.isCollapsed&&selection.toString().trim()&&quote.contains(selection.anchorNode))return;
      }
      if(evidenceHighlight.show(task.evidence))status.textContent='Фрагмент подсвечен в расшифровке.';
    };
    quote.addEventListener('click',showSource);
    quote.addEventListener('keydown',showSource);

    const quoteHeading=make('div','','task-source-heading');
    quoteHeading.append(make('span','Фрагмент расшифровки','task-source-label'));
    const attribution=[excerpt.timestamp,excerpt.speaker].filter(Boolean).join(' · ');
    if(attribution)quoteHeading.append(make('span',attribution,'task-source-attribution'));
    quote.append(quoteHeading,make('blockquote',excerpt.quote,'task-source-text'));
    detailInner.append(quote);
  }
  detail.append(detailInner);
  detailButton.addEventListener('click',()=>{
    const open=detailButton.getAttribute('aria-expanded')!=='true';
    detailButton.setAttribute('aria-expanded',String(open));
    detail.setAttribute('aria-hidden',String(!open));detail.inert=!open;
    detail.classList.toggle('is-open',open);
    if(task.evidence){if(open)evidenceHighlight.show(task.evidence);else evidenceHighlight.close(task.evidence);}
    scheduleLayout();
  });
  li.classList.add('has-evidence');
  li.addEventListener('click',event=>{
    if(event.target.closest('button, a, input, .task-details'))return;
    const selection=window.getSelection();
    if(selection&&!selection.isCollapsed&&selection.toString().trim())return;
    detailButton.click();
  });
  const meta = make('div','','task-meta');
  const fields=make('div','','task-fields');
  const ownerField=make('div','','task-field owner-field');
  const ownerChip=make('span',task.owner||'не определён','task-chip '+(task.owner?'owner-chip':'unknown-chip'));
  if(task.owner)ownerChip.dataset.ownerColor=String(palette(task.owner));
  ownerField.append(make('span','Ответственный:','task-label'),ownerChip);
  const deadlineField=make('div','','task-field deadline-field');
  const deadlineChip=make('span',task.deadline||'не определён','task-chip '+(!task.deadline?'unknown-chip':isUrgentDeadline(task.deadline)?'urgent-chip':'deadline-chip'));
  deadlineField.append(make('span','Срок:','task-label'),deadlineChip);
  fields.append(ownerField,deadlineField);meta.append(fields);
  body.append(meta,detail);
  li.append(body);
  return li;
}

const runningMenus=new WeakMap();
function slideMenu(element,open,vertical=false){
  runningMenus.get(element)?.cancel();runningMenus.delete(element);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches||typeof element.animate!=='function'){
    element.hidden=!open;element.inert=!open;return;
  }
  if(!open && element.hidden)return;
  element.hidden=false;element.inert=!open;
  const expandedHeight=element.getBoundingClientRect().height;
  const expandedPadding=getComputedStyle(element).paddingTop;
  const expandedPaddingBottom=getComputedStyle(element).paddingBottom;
  const full=vertical?{opacity:1,height:expandedHeight+'px',paddingTop:expandedPadding,paddingBottom:expandedPaddingBottom}:{opacity:1,transform:'translateY(0) scaleY(1)'};
  const collapsed=vertical?{opacity:0,height:'0px',paddingTop:'0px',paddingBottom:'0px'}:{opacity:0,transform:'translateY(-5px) scaleY(.98)'};
  const animation=element.animate(open?[collapsed,full]:[full,collapsed],{duration:vertical?220:180,easing:'cubic-bezier(.4,0,.2,1)',fill:'both'});
  runningMenus.set(element,animation);
  animation.finished.then(()=>{
    if(runningMenus.get(element)!==animation)return;
    runningMenus.delete(element);element.hidden=!open;animation.cancel();
  }).catch(()=>{});
}
function createFilter(tasks, heading, list, count) {
  const palette=ownerPalette(tasks);
  let selectedSort='owner';
  const controls = make('div','','task-controls');
  const toggle = make('button','','filter-trigger');
  toggle.type='button'; toggle.setAttribute('aria-label','Фильтры задач');
  toggle.setAttribute('aria-expanded','false'); toggle.setAttribute('aria-controls','task-filters');
  toggle.title='Фильтры задач';
  toggle.innerHTML='<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M7 12h10m-7 5h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="7" r="2" fill="var(--card)" stroke="currentColor" stroke-width="1.5"/><circle cx="15" cy="12" r="2" fill="var(--card)" stroke="currentColor" stroke-width="1.5"/></svg>';
  const pop=make('div','','filter-popover');
  pop.id='task-filters'; pop.hidden=true;
  pop.setAttribute('role','group'); pop.setAttribute('aria-label','Фильтрация и сортировка задач');
  const header=make('div','','filter-header');
  header.append(make('strong','Фильтры задач'));
  const reset=make('button','Сбросить','text-button'); reset.type='button'; header.append(reset);
  pop.append(header);
  const choices=[];
  function field(title,options) {
    const field=make('div','','filter-field');
    const label=make('span',title,'filter-field-label');
    const id='filter-choice-'+choices.length;
    label.id=id+'-label';
    const trigger=make('button','','choice-trigger');
    trigger.type='button'; trigger.setAttribute('aria-haspopup','listbox'); trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-controls',id); trigger.setAttribute('aria-labelledby',label.id+' '+id+'-value');
    const valueText=make('span',options[0][1]);valueText.id=id+'-value';
    const chev=make('span','','choice-chevron');chev.setAttribute('aria-hidden','true');
    trigger.append(valueText,chev);
    const listbox=make('div','','choice-list');listbox.id=id;listbox.hidden=true;
    listbox.setAttribute('role','listbox');listbox.setAttribute('aria-labelledby',label.id);
    const choice={value:options[0][0],trigger,close,select};
    choices.push(choice);
    const buttons=options.map(([value,text],i)=>{
      const option=make('button','','choice-option');option.type='button';option.tabIndex=-1;
      option.setAttribute('role','option');option.setAttribute('aria-selected',String(i===0));
      const mark=make('span','✓','choice-check');mark.setAttribute('aria-hidden','true');
      option.append(make('span',text),mark);
      option.addEventListener('click',()=>{select(value);close(true);apply();});
      option.addEventListener('keydown',e=>{
        if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
          e.preventDefault();
          const target=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
          buttons[target].focus();
        }
      });
      listbox.append(option);
      return option;
    });
    function select(value) {
      choice.value=value;
      const idx=options.findIndex(item=>item[0]===value);
      valueText.textContent=options[idx][1];
      buttons.forEach((button,i)=>button.setAttribute('aria-selected',String(i===idx)));
    }
    function close(focus=false) {
      slideMenu(listbox,false,true);trigger.setAttribute('aria-expanded','false');
      if(focus) trigger.focus({preventScroll:true});
    }
    function open() {
      choices.forEach(other=>{if(other!==choice)other.close();});
      slideMenu(listbox,true,true);trigger.setAttribute('aria-expanded','true');
      buttons[options.findIndex(item=>item[0]===choice.value)].focus({preventScroll:true});
    }
    trigger.addEventListener('click',()=>{if(trigger.getAttribute('aria-expanded')!=='true')open();else close();});
    trigger.addEventListener('keydown',e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open();}
    });
    field.append(label,trigger,listbox);pop.append(field);
    return choice;
  }
  const owners=field('Ответственный',[['all','Все'],...getOwners(tasks).map(owner=>['owner:'+owner,owner]),['unassigned','Не назначен']]);
  const deadlines=field('Срок',[['all','Все задачи'],['with','Со сроком'],['without','Без срока']]);
  pop.append(make('p','Копирование и скачивание включают все задачи.','filter-note'));
  function close(focus=false) {
    slideMenu(pop,false);
    choices.forEach(choice=>choice.close());
    toggle.setAttribute('aria-expanded','false');
    if(focus) toggle.focus();
  }
  toggle.addEventListener('click',()=>{
    if(toggle.getAttribute('aria-expanded')==='true') {close();return;}
    closeSort();slideMenu(pop,true);
    toggle.setAttribute('aria-expanded','true');
    owners.trigger.focus({preventScroll:true});
  });
  const sortControl=make('div','','sort-control');
  const sortTrigger=make('button','','choice-trigger sort-trigger');sortTrigger.type='button';
  sortTrigger.setAttribute('aria-label','Сортировка задач: по ответственному');
  sortTrigger.setAttribute('aria-haspopup','listbox');sortTrigger.setAttribute('aria-expanded','false');
  sortTrigger.setAttribute('aria-controls','task-sort-options');
  const sortValue=make('span','По ответственному'),sortChevron=make('span','','choice-chevron');sortChevron.setAttribute('aria-hidden','true');
  sortTrigger.append(sortValue,sortChevron);
  const sortList=make('div','','choice-list sort-options');sortList.id='task-sort-options';sortList.hidden=true;sortList.setAttribute('role','listbox');sortList.setAttribute('aria-label','Сортировка задач');
  function closeSort(focus=false){slideMenu(sortList,false);sortTrigger.setAttribute('aria-expanded','false');if(focus)sortTrigger.focus({preventScroll:true});}
  const sortOptions=[['owner','По ответственному'],['alphabetical','По алфавиту'],['original','В порядке встречи'],['deadline','Сначала со сроком']];
  const sortButtons=sortOptions.map(([value,label],i)=>{
    const option=make('button','','choice-option');option.type='button';option.setAttribute('role','option');option.setAttribute('aria-selected',String(value===selectedSort));
    option.append(make('span',label),make('span','✓','choice-check'));
    option.addEventListener('click',()=>{selectedSort=value;sortValue.textContent=label;sortTrigger.setAttribute('aria-label','Сортировка задач: '+label);sortButtons.forEach((item,j)=>item.setAttribute('aria-selected',String(i===j)));closeSort(true);apply();});
    option.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();sortButtons[(i+(e.key==='ArrowDown'?1:-1)+sortButtons.length)%sortButtons.length].focus();}});
    sortList.append(option);return option;
  });
  function openSort(){close();slideMenu(sortList,true);sortTrigger.setAttribute('aria-expanded','true');sortButtons[sortOptions.findIndex(option=>option[0]===selectedSort)].focus({preventScroll:true});}
  sortTrigger.addEventListener('click',()=>{if(sortTrigger.getAttribute('aria-expanded')==='true')closeSort();else openSort();});
  sortTrigger.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();openSort();}});
  sortControl.addEventListener('keydown',e=>{if(e.key==='Escape'&&sortTrigger.getAttribute('aria-expanded')==='true'){e.preventDefault();e.stopPropagation();closeSort(true);}});
  sortControl.append(sortTrigger,sortList);
  controls.append(sortControl,toggle,pop); heading.append(controls);
  controls.addEventListener('close-sort',()=>closeSort());
  controls.addEventListener('close-filter',()=>close());
  function apply() {
    const myOwner=matchOwnOwner(profileName,tasks);
    const selected=filterTasks(tasks,{owner:owners.value,deadline:deadlines.value,sort:selectedSort,myOwner});
    const filtered=owners.value!=='all'||deadlines.value!=='all';
    count.textContent=filtered ? selected.length+' / '+tasks.length : String(tasks.length);
    toggle.classList.toggle('is-active',filtered);
    evidenceHighlight.clear();
    const elements=[];
    if(profileName&&selected.length){
      const own=selected.filter(({task})=>isOwn(task.owner,myOwner));
      const others=selected.filter(({task})=>!isOwn(task.owner,myOwner));
      if(!myOwner&&!filtered){
        const group=make('li','Мои задачи — 0','task-group-label');group.setAttribute('role','presentation');
        elements.push(group,make('li','В расшифровке не найдено поручений на ваше имя.','own-empty'));
      }
      for(const [label,items] of [['Мои задачи',own],['Задачи коллег',others]])if(items.length){
        const group=make('li',label,'task-group-label');group.setAttribute('role','presentation');elements.push(group);
        elements.push(...items.map(({task,index})=>renderTask(task,index,palette)));
      }
    }else elements.push(...selected.map(({task,index})=>renderTask(task,index,palette)));
    list.replaceChildren(...elements);
    if(!selected.length) list.append(make('li','Нет задач по выбранным фильтрам.','no-tasks'));
    scheduleLayout();
  }
  reset.addEventListener('click',()=>{owners.select('all');deadlines.select('all');choices.forEach(choice=>choice.close());apply();});
  controls.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&toggle.getAttribute('aria-expanded')==='true'){
      e.preventDefault();e.stopPropagation();
      const expanded=choices.find(choice=>choice.trigger.getAttribute('aria-expanded')==='true');
      if(expanded)expanded.close(true);else close(true);
    }
  });
  refreshTaskPresentation=apply;apply();
}
document.addEventListener('click',e=>{
  const controls=result.querySelector('.task-controls');
  if(!controls || controls.contains(e.target)) return;
  const toggle=controls.querySelector('.filter-trigger');
  if(toggle.getAttribute('aria-expanded')==='true')controls.dispatchEvent(new Event('close-filter'));
  controls.dispatchEvent(new Event('close-sort'));
});
// Строим результат из проверенного JSON, без вставки HTML от модели.
function render(data) {
  clearSummary();
  refreshTaskPresentation=null;
  evidenceHighlight.clear();
  const content = make('div','','result-content');
  const summarySection=make('section','','summary-section');
  const summaryHeading=make('div','','section-title summary-heading');
  const summaryTitle=make('div','','summary-title-group');
  summaryTitle.append(make('h3','Краткое резюме','task-heading'));
  summaryHeading.append(summaryTitle);
  const copySummary=make('button','','summary-copy');copySummary.type='button';
  copySummary.setAttribute('aria-label','Копировать краткое резюме');copySummary.title='Копировать краткое резюме';
  const icon='<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="7.5" y="6.5" width="8" height="10" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M12.5 6.5V5A1.5 1.5 0 0 0 11 3.5H5.5A1.5 1.5 0 0 0 4 5v8a1.5 1.5 0 0 0 1.5 1.5H7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  copySummary.innerHTML=icon;
  const copyNotice=make('span','','summary-copy-notice'); copyNotice.setAttribute('aria-hidden','true');
  const copyControls=make('div','','summary-copy-controls');
  copyControls.append(copyNotice,copySummary);
  summaryHeading.append(copyControls);
  let copyTimer;
  copySummary.addEventListener('click',async()=>{
    try{
      await navigator.clipboard.writeText(data.summary);
      copyNotice.textContent='Скопировано';status.textContent='Краткое резюме скопировано';
      copySummary.classList.add('is-copied');
    }catch{
      copyNotice.textContent='Не удалось скопировать';status.textContent='Копирование резюме недоступно';
    }
    clearTimeout(copyTimer);copyTimer=setTimeout(()=>{copyNotice.textContent='';copySummary.classList.remove('is-copied');},2000);
  });
  const summaryBody=make('div','','summary-body');summaryBody.id='summary-body';
  const summaryInner=make('div','','summary-inner');summaryInner.append(make('p',data.summary,'summary-box'));summaryBody.append(summaryInner);
  summarySection.append(summaryBody);
  content.append(summaryHeading,summarySection);stickyStack.classList.add('has-summary');
  summaryState={section:summarySection,heading:summaryHeading};
  const heading = make('div','','section-title task-toolbar');
  const titleGroup=make('div','','task-title-group');
  const count=make('span',String(data.tasks.length),'task-count');
  titleGroup.append(make('h3','Список задач','task-heading'),count);heading.append(titleGroup);
  content.append(heading);summaryState.toolbar=heading;
  if (data.tasks.length===0) {
    content.append(make('div','На встрече задачи не обсуждались.','no-tasks'));
  } else {
    const list=make('ol','','task-list');
    createFilter(data.tasks,heading,list,count);
    content.append(list);
  }
  result.replaceChildren(content);
  result.setAttribute('aria-label','Краткое резюме и список задач');
  current = data;
  setMeetingTitle(data.title);
  setBadge('Готово','ready');
  setRunState('success');
  actions.hidden = false;saveTop.hidden=false;
  status.textContent = 'Найдено задач: ' + data.tasks.length;
  scheduleLayout();
}


// Не даём браузеру молча обрезать вставку по maxlength.
function fitsSelection(text) {
  return fitsPaste(source.value,source.selectionStart,source.selectionEnd,text,source.maxLength);
}
function showPasteLimit() {
  showError('Не удалось вставить: максимум 24 000 символов. Текущий текст сохранён.');
  source.focus();
}
source.addEventListener('paste', event => {
  const text = event.clipboardData?.getData('text/plain');
  if (busy || !text || fitsSelection(text)) return;
  event.preventDefault();
  showPasteLimit();
});
source.addEventListener('input', () => {
  hideError(); updateCounter();
  if (current || badge.classList.contains('is-error')) clearResults();
});
example.addEventListener('click', () => {
  source.value = EXAMPLE;
  hideError(); updateCounter(); clearResults();
  source.focus();
});
paste.addEventListener('click',async()=>{
  if(busy)return;
  try{
    if(!navigator.clipboard?.readText)throw new Error('clipboard unavailable');
    const text=await navigator.clipboard.readText();
    if(busy)return;
    if(!text.trim()){showError('В буфере обмена нет текста.');source.focus();return;}
    const start=source.selectionStart,end=source.selectionEnd;
    if(!fitsSelection(text)){showPasteLimit();return;}
    source.setRangeText(text.replace(/\r\n?/g,'\n'),start,end,'end');
    source.dispatchEvent(new Event('input',{bubbles:true}));source.focus();
  }catch{
    showError('Браузер не разрешил чтение буфера. Вставьте текст сочетанием ⌘ / Ctrl + V.');source.focus();
  }
});
clear.addEventListener('click', () => {source.value='';hideError();updateCounter();clearResults();source.focus();});
source.addEventListener('keydown', e => {if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {e.preventDefault(); if(!busy) form.requestSubmit();}});
// Пустой текст не отправляется. При ошибке расшифровка остаётся в поле.
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  if(current&&runState==='success'){setRunState('rerun');status.textContent='Нажмите «Повторить анализ».';return;}
  hideError();
  if (!source.value.trim()) {showError('Введите текст встречи, чтобы сформировать итог.',true);source.focus();return;}
  if (source.value.length > 24_000) {showError('Максимум 24 000 символов.',true);source.focus();return;}
  updateBusy(true); current = null; loadingState();
  if (matchMedia('(max-width: 760px)').matches) {
    $('result-heading').scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  try {
    const data=await requestMeeting(source.value);
    if (typeof data?.summary !== 'string' || !Array.isArray(data.tasks)) throw new Error('Сервис вернул некорректный ответ.');
    render(data);
  } catch (e) {
    const message = e.name === 'TimeoutError' || e.name === 'AbortError'
      ? 'Обработка заняла слишком много времени.'
      : e instanceof TypeError ? 'Не удалось подключиться к серверу.' : e.message;
    errorState(message);
    showError(message);
  } finally { updateBusy(false); }
});
$('copy').addEventListener('click', async () => {
  if (!current) return;
  try {
    await navigator.clipboard.writeText(toText(current));
    $('copy').classList.add('is-copied');
    flash('Итоги скопированы');
    setTimeout(() => $('copy').classList.remove('is-copied'),1800);
  } catch {status.textContent='Копирование недоступно. Используйте «Скачать .txt».';showError('Не удалось скопировать итоги. Можно скачать их в TXT.');}
});
$('download').addEventListener('click', () => {
  if (!current) return;
  const url = URL.createObjectURL(new Blob([toText(current)],{type:'text/plain;charset=utf-8'}));
  const link = make('a'); link.href=url; link.download='meetbrief.txt'; link.click();setTimeout(()=>URL.revokeObjectURL(url),500);
  status.textContent='Файл с итогами скачан';
});
updateCounter();

let flashTimer;
function flash(text) {
  status.textContent=text;
  let toast=document.querySelector('.app-toast');
  if(!toast){toast=make('div','','app-toast');toast.setAttribute('aria-hidden','true');document.body.append(toast);}
  toast.textContent=text;toast.classList.add('is-visible');
  clearTimeout(flashTimer);flashTimer=setTimeout(()=>toast.classList.remove('is-visible'),2400);
}
accountUI=setupAccount({
  getDraft:()=>({text:source.value,result:current}),
  loadDraft:meeting=>{source.value=meeting.text;hideError();updateCounter();render({...meeting.result,title:meeting.title||meeting.result.title});saveTop.querySelector('span').textContent='Сохранить копию';saveTop.setAttribute('aria-label','Сохранить копию');window.scrollTo({top:0,behavior:'smooth'});},
  resetDraft:()=>{source.value='';hideError();updateCounter();clearResults();window.scrollTo({top:0,behavior:'smooth'});},
  isBusy:()=>busy,
  setTitle:setMeetingTitle,
  onProfileChange:name=>{profileName=name||null;refreshTaskPresentation?.();},
  notify:flash
});
