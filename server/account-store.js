import { mkdir, readFile, writeFile, rename, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Храним аккаунты, встречи и сессии отдельно. Запись файлов атомарна.
// Ключи создаёт сервер; произвольные пути запрещены.
export function createFileStore(directory) {
  const path = key => {
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(key)) throw new Error('Invalid storage key');
    return join(directory,...key.split('/'))+'.json';
  };
  async function ensure(key) {
    const parent=path(key).split('/').slice(0,-1).join('/');
    await mkdir(parent,{recursive:true,mode:0o700});
  }
  return {
    async get(key){try{return JSON.parse(await readFile(path(key),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}},
    async set(key,value,{onlyIfNew=false}={}){
      await ensure(key);
      const destination=path(key);
      if(onlyIfNew){
        try{await writeFile(destination,JSON.stringify(value),{mode:0o600,flag:'wx'});return true;}catch(e){if(e.code==='EEXIST')return false;throw e;}
      }
      const temp=destination+'.'+randomUUID()+'.tmp';
      await writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});
      try{await rename(temp,destination);}finally{await unlink(temp).catch(()=>{});}
      return true;
    },
    async delete(key){await unlink(path(key)).catch(e=>{if(e.code!=='ENOENT')throw e;});},
    async list(prefix){
      const folder=prefix.replace(/\/$/,'');
      if(!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(folder))throw new Error('Invalid storage prefix');
      try{return (await readdir(join(directory,...folder.split('/')))).filter(name=>/^[a-z0-9-]+\.json$/.test(name)).map(name=>folder+'/'+name.slice(0,-5));}
      catch(e){if(e.code==='ENOENT')return [];throw e;}
    }
  };
}
