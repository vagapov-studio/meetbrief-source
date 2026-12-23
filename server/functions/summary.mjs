import { createHandler } from '../http.js';
import { summarize } from '../summary.js';

// По умолчанию расходуем только кредиты Netlify, не используем сторонний платный ключ.
export function netlifyModelEnvironment(env){
  if(env.MEETBRIEF_GATEWAY_ONLY==='false')return env;
  return {...env,OPENAI_API_KEY:env.NETLIFY_AI_GATEWAY_URL?env.NETLIFY_AI_GATEWAY_KEY||'':'',OPENAI_BASE_URL:env.NETLIFY_AI_GATEWAY_URL||''};
}
const handle=createHandler({
  runModel: transcript=>summarize(transcript,{env:netlifyModelEnvironment(process.env),timeoutMs:52_000})
});
export default async request=>{
  const started=Date.now();
  const response=await handle(request);
  // В журнале только статус и длительность, без текста встречи и ключей.
  if(response.status>=500) console.warn('MeetBrief summary:',response.status,Date.now()-started,'ms');
  return response;
};
export const config={
  path:'/api/summary',
  rateLimit:{windowLimit:5,windowSize:60,aggregateBy:['ip','domain']}
};
