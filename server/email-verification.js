// Отправляем письмо только при настроенном провайдере и запросе кода. Сам код не пишем в журнал.
export function createEmailSender(env=process.env,fetcher=fetch){
  if(!env.RESEND_API_KEY||!env.MEETBRIEF_EMAIL_FROM)return null;
  return async(email,code)=>{
    const result=await fetcher('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(10_000),
      body:JSON.stringify({from:env.MEETBRIEF_EMAIL_FROM,to:[email],subject:'MeetBrief: код подтверждения',text:'Код подтверждения MeetBrief: '+code+'. Он действует 10 минут. Если вы не регистрировались, проигнорируйте письмо.'})
    });
    if(!result.ok)throw new Error('Email delivery failed');
  };
}
