// Анализ выполняется в фоне: получаем результат, не повторяя запрос к модели.
export async function requestMeeting(text,{fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now}={}){
  const token=now()+'-'+Array.from(crypto.getRandomValues(new Uint8Array(32)),value=>value.toString(16).padStart(2,'0')).join('');
  const post=(path,body)=>fetcher(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15_000)});
  const read=async response=>{
    const data=await response.json().catch(()=>null);
    if(!response.ok)throw new Error(data?.error||(response.status===429?'Слишком много запросов. Подождите минуту.':'Сервис временно недоступен. Попробуйте ещё раз.'));
    return data;
  };
  const start=await post('/api/summary-background',{token,text});
  if(start.status!==202){await read(start);throw new Error('Не удалось запустить анализ.');}
  const deadline=now()+155_000;
  while(now()<deadline){
    await sleep(6000);
    const response=await post('/api/summary-status',{token});
    if(response.status===202)continue;
    return await read(response);
  }
  throw new Error('Обработка заняла слишком много времени. Попробуйте повторить или сократить текст.');
}
