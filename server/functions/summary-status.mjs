import { getStore } from '@netlify/blobs';
import { createBlobAccountStore } from '../blob-account-store.js';
import { createSummaryJobs } from '../summary-jobs.js';

export default async request=>{
  try{
    const store=createBlobAccountStore(getStore('meetbrief-summary-jobs',{consistency:'strong'}));
    return await createSummaryJobs({store}).status(request);
  }catch{
    return Response.json({error:'Сервис временно недоступен. Попробуйте ещё раз.'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
};
export const config={path:'/api/summary-status',rateLimit:{windowLimit:40,windowSize:60,aggregateBy:['ip','domain']}};
