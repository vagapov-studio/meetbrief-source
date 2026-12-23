// Pure presentation-only filtering. Original task order and all output stay intact.
export function getOwners(tasks) {
  return [...new Set(tasks.map(task=>task.owner).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
}
export function filterTasks(tasks,{owner='all',deadline='all',sort='original',myOwner=null} = {}) {
  const indexed = tasks.map((task,index)=>({task,index})).filter(({task}) =>
    (owner === 'all' || (owner==='unassigned' ? !task.owner : task.owner===owner.slice(6))) &&
    (deadline === 'all' || (deadline === 'with' ? Boolean(task.deadline) : !task.deadline))
  );
  if (sort==='owner') indexed.sort((a,b)=>(isOwn(b.task.owner,myOwner)-isOwn(a.task.owner,myOwner)) || (!a.task.owner)-(!b.task.owner) || (a.task.owner||'').localeCompare(b.task.owner||'','ru') || a.index-b.index);
  if (sort==='alphabetical') indexed.sort((a,b)=>a.task.task.localeCompare(b.task.task,'ru')||a.index-b.index);
  if (sort==='deadline') indexed.sort((a,b)=>Boolean(b.task.deadline)-Boolean(a.task.deadline)||a.index-b.index);
  return indexed;
}

const ownerKey=name=>name.trim().normalize('NFC').toLocaleLowerCase('ru');
export function ownerPalette(tasks){
  const keys=[...new Set(tasks.map(task=>task.owner).filter(Boolean).map(ownerKey))].sort((a,b)=>a.localeCompare(b,'ru'));
  const used=new Set(),colors=new Map();
  for(const key of keys){
    let hash=2166136261;
    for(const char of key){hash^=char.codePointAt(0);hash=Math.imul(hash,16777619);}
    const initial=(hash>>>0)%16;
    let slot=initial;
    for(let attempt=0;attempt<16&&used.has(slot);attempt++)slot=(slot+1)%16;
    if(used.size>=16)slot=initial;
    used.add(slot);colors.set(key,slot);
  }
  return owner=>owner?colors.get(ownerKey(owner)):undefined;
}
export function isUrgentDeadline(deadline){
  if(typeof deadline!=='string')return false;
  const value=deadline.toLocaleLowerCase('ru').trim();
  if(/(?:^|[^\p{L}])не\s+(?:срочно|немедленно|сегодня)(?=$|[^\p{L}])/u.test(value)||/(?:^|[^\p{L}])или(?=$|[^\p{L}])/u.test(value))return false;
  return /(?:^|[^\p{L}])(?:срочно|немедленно|сегодня|как\s+можно\s+скорее)(?=$|[^\p{L}])/u.test(value);
}

const identityKey=name=>String(name||'').normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim().replace(/\s+/gu,' ');
export function isOwn(owner,myOwner){return Number(Boolean(myOwner)&&identityKey(owner)===identityKey(myOwner));}
export function matchOwnOwner(profileName,tasks){
  const name=identityKey(profileName);
  if(!name)return null;
  const owners=getOwners(tasks);
  const exact=owners.filter(owner=>identityKey(owner)===name);
  if(exact.length===1)return exact[0];
  if(exact.length>1)return null;
  const terms=name.split(' ');
  // A short first name is accepted only when the signed-in full name includes
  // that first name and there are no other participants sharing it.
  if(terms.length<2)return null;
  const first=terms[0];
  const sameFirst=owners.filter(owner=>identityKey(owner).split(' ')[0]===first);
  return sameFirst.length===1&&identityKey(sameFirst[0])===first?sameFirst[0]:null;
}
