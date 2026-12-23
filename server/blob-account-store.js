// Устойчивое облачное хранилище вместо временного диска функции.
export function createBlobAccountStore(store) {
  return {
    async get(key){return await store.get(key,{type:'json',consistency:'strong'});},
    async set(key,value,{onlyIfNew=false}={}){
      const response=await store.setJSON(key,value,onlyIfNew?{onlyIfNew:true}:{});
      return response.modified;
    },
    async delete(key){await store.delete(key);},
    async list(prefix){const response=await store.list({prefix});return response.blobs.map(blob=>blob.key);}
  };
}
