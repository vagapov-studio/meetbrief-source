// Netlify проверяет сессию и управляет защищёнными cookies. Пароли не хранятся в Blobs.
export function createIdentityAdapter(sdk, {siteUrl, fetcher=fetch}={}) {
  function failure(status,message){return Object.assign(new Error(message),{status});}
  function account(user){
    if(!user?.confirmedAt||typeof user.id!=='string'||! /^[a-zA-Z0-9-]{1,128}$/.test(user.id)||typeof user.email!=='string')return null;
    const name=typeof user.userMetadata?.full_name==='string'?user.userMetadata.full_name.trim().slice(0,60):'';
    return {id:'identity-'+user.id,email:user.email,name:name||'Пользователь'};
  }
  function verified(user){const result=account(user);if(!result)throw failure(401,'Сначала подтвердите почту по ссылке в письме.');return result;}
  return {
    async signup(email,password,name){
      try{await sdk.signup(email,password,{full_name:name});}
      catch{throw failure(400,'Не удалось зарегистрироваться. Проверьте данные или попробуйте войти.');}
    },
    async login(email,password){
      let user;
      try{user=await sdk.login(email,password);}
      catch{throw failure(401,'Не удалось войти. Проверьте почту, пароль и подтверждение адреса.');}
      return verified(user);
    },
    async confirm(token,cookies){
      // Одноразовый токен обменивается на сессию только у Identity.
      // В /user проверяем подтверждённый аккаунт до записи cookies текущего запроса.
      if(!cookies||typeof cookies.set!=='function')throw failure(503,'Сессия сейчас недоступна. Попробуйте позже.');
      try{
        const url=new URL('/.netlify/identity/verify',siteUrl);
        if(url.protocol!=='https:')throw new Error('HTTPS required');
        const response=await fetcher(url,{method:'POST',redirect:'error',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({type:'signup',token}),signal:AbortSignal.timeout(8000)});
        if(!response.ok)throw new Error('Confirmation rejected');
        const session=await response.json();
        if(typeof session.access_token!=='string'||!session.access_token||typeof session.refresh_token!=='string'||!session.refresh_token)throw new Error('Invalid session');
        const profile=await fetcher(new URL('/.netlify/identity/user',siteUrl),{redirect:'error',
          headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(8000)});
        if(!profile.ok)throw new Error('Invalid identity');
        const record=await profile.json();
        const user=verified({id:record.id,email:record.email,confirmedAt:record.confirmed_at,userMetadata:record.user_metadata});
        // Используем имена cookies Identity, но не открываем токены JavaScript.
        for(const [name,value] of [['nf_jwt',session.access_token],['nf_refresh',session.refresh_token]])
          cookies.set({name,value,path:'/',secure:true,httpOnly:true,sameSite:'Lax'});
        return user;
      }catch{throw failure(400,'Ссылка недействительна или уже использована. Попробуйте войти.');}
    },
    async current(){return account(await sdk.getUser());},
    async logout(){await sdk.logout();}
  };
}
