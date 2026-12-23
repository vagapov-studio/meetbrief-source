// Find a genuine source excerpt without fabricating any text. Prefer exact
// matching; allow only case/whitespace differences (as the server validator does).
export function findEvidenceRange(source,evidence){
  if(typeof source!=='string'||typeof evidence!=='string'||!evidence.trim())return null;
  const exact=source.indexOf(evidence);
  if(exact>=0)return {start:exact,end:exact+evidence.length};
  const escaped=evidence.trim().split(/\s+/u).map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
  const match=new RegExp(escaped,'iu').exec(source);
  return match?{start:match.index,end:match.index+match[0].length}:null;
}

// Timestamp/speaker metadata comes only from the actual matching source line.
// Ambiguous repeated evidence has no metadata rather than guessing a speaker.
export function getEvidenceExcerpt(source,evidence){
  const range=findEvidenceRange(source,evidence);
  if(!range)return {quote:evidence,timestamp:null,speaker:null};
  const quote=source.slice(range.start,range.end);
  const fallback={quote,timestamp:null,speaker:null};
  if(quote.includes('\n')||findEvidenceRange(source.slice(range.end),evidence))return fallback;
  const lineStart=source.lastIndexOf('\n',Math.max(0,range.start-1))+1;
  const lineEnd=source.indexOf('\n',range.end);
  const line=source.slice(lineStart,lineEnd<0?source.length:lineEnd);
  const prefix=line.match(/^\s*(?:\[([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)\]|([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?))\s*(?:[—–-]\s*)?([^:\n]{1,64}):\s*/u);
  if(!prefix){
    const timestampOnly=line.match(/^\s*(?:\[([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)\]|([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)\s*[—–-])\s*/u);
    return timestampOnly?{quote,timestamp:timestampOnly[1]||timestampOnly[2],speaker:null}:fallback;
  }
  return {quote,timestamp:prefix[1]||prefix[2],speaker:prefix[3].trim()};
}

export function createEvidenceHighlight(source,overlay){
  const mirror=document.createElement('div');
  overlay.append(mirror);
  let active=null,mark=null;
  function clear(){
    active=null;mark=null;overlay.hidden=true;mirror.replaceChildren();
  }
  function sync(){
    if(!active)return;
    const style=getComputedStyle(source);
    for(const property of ['fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','wordSpacing','padding','whiteSpace','wordBreak','overflowWrap','tabSize','textIndent','textAlign','direction'])mirror.style[property]=style[property];
    // Match native textarea content width independent of classic scrollbar size.
    overlay.style.left=source.offsetLeft+parseFloat(style.borderLeftWidth)+'px';
    overlay.style.top=source.offsetTop+parseFloat(style.borderTopWidth)+'px';
    overlay.style.width=source.clientWidth+'px';
    overlay.style.height=source.clientHeight+'px';
    mirror.style.width=source.clientWidth+'px';
    mirror.style.transform='translate('+(-source.scrollLeft)+'px,'+(-source.scrollTop)+'px)';
  }
  function show(evidence){
    const range=findEvidenceRange(source.value,evidence);
    if(!range){clear();return false;}
    active=evidence;
    mark=document.createElement('mark');
    mark.textContent=source.value.slice(range.start,range.end);
    mirror.replaceChildren(document.createTextNode(source.value.slice(0,range.start)),mark,document.createTextNode(source.value.slice(range.end)+'\u200b'));
    overlay.hidden=false;
    sync();
    const area=overlay.getBoundingClientRect(),rect=mark.getBoundingClientRect();
    if(rect.top<area.top+8||rect.bottom>area.bottom-8){
      const target=Math.max(0,source.scrollTop+rect.top-area.top-Math.max(14,(area.height-Math.min(rect.height,area.height))/2));
      source.scrollTo({top:target,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }
    return true;
  }
  source.addEventListener('scroll',sync,{passive:true});
  source.addEventListener('input',clear);
  new ResizeObserver(sync).observe(source);
  return {show,clear,close(evidence){if(active===evidence)clear();}};
}
