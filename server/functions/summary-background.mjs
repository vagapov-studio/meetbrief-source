import { getStore } from '@netlify/blobs';
import { createBlobAccountStore } from '../blob-account-store.js';
import { createSummaryJobs } from '../summary-jobs.js';
import { summarize } from '../summary.js';
import { netlifyModelEnvironment } from './summary.mjs';

// Долгий запрос не блокирует обычную HTTP-функцию.
export default async request=>{
  try{
    const store=createBlobAccountStore(getStore('meetbrief-summary-jobs',{consistency:'strong'}));
    await createSummaryJobs({store,runModel:transcript=>summarize(transcript,{env:netlifyModelEnvironment(process.env),timeoutMs:110_000})}).run(request);
  }catch{console.warn('MeetBrief: background job failed');}
  return new Response(null,{status:200});
};
export const config={path:'/api/summary-background',background:true,rateLimit:{windowLimit:5,windowSize:60,aggregateBy:['ip','domain']}};
