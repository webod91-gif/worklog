// Experimental only: no production import, no real credentials.
// store.read()/cas(revision, state) must be atomic, scoped by account+generation.
// remote: assertGeneration, allocateId, createImmutable, read, listPage.
import {makeBatch,replayJournal} from "./journal-merge.mjs";
const copy=x=>JSON.parse(JSON.stringify(x));
const same=(a,b)=>{const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;return JSON.stringify(sort(a))===JSON.stringify(sort(b));};
function need(ok,msg){if(!ok)throw Error(msg);}
export class JournalTransport {
  constructor({store,remote,account,generation,base}){Object.assign(this,{store,remote,account,generation,base:copy(base)});}
  scope(s){need(s.account===this.account&&s.generation===this.generation,"scope changed");return s;}
  async state(){return this.scope(await this.store.read());}
  async edit({id,after,at,expectedRevision}){
    const s=await this.state();need(s.revision===expectedRevision,"stale edit; reopen current view");
    const all=[...s.known,...s.pending.map(x=>x.batch)];
    const before=replayJournal({generation:this.generation,base:this.base,batches:all}).data;
    const batch=makeBatch({generation:this.generation,id,known:all,before,after,at});
    if(!batch.ops.length)return s;
    const next={...s,pending:[...s.pending,{batch,fileId:null}]};
    need(await this.store.cas(s.revision,next),"local revision changed; retry edit");
    return this.state();
  }
  async view(){const s=await this.state();return {...replayJournal({generation:this.generation,base:this.base,batches:[...s.known,...s.pending.map(x=>x.batch)]}),revision:s.revision,pending:s.pending.length};}
  async update(fn){for(let i=0;i<12;i++){const s=await this.state();const next=fn(s);if(await this.store.cas(s.revision,next))return;}throw Error("local contention");}
  async assertGeneration(){await this.remote.assertGeneration(this.account,this.generation);}
  async upload(){
    await this.assertGeneration();
    while(true){
      let s=await this.state();let p=s.pending[0];if(!p)return;
      if(!p.fileId){
        const fileId=await this.remote.allocateId(this.account,this.generation);
        await this.update(s=>({...s,pending:s.pending.map(x=>x.batch.id===p.batch.id&&!x.fileId?{...x,fileId}:x)}));
        continue;
      }
      await this.assertGeneration();
      try{await this.remote.createImmutable(this.account,this.generation,p.fileId,copy(p.batch));}
      catch(e){if(e.status!==409)throw e;}
      // A successful upload or duplicate-ID retry is not acknowledged until exact contents are read.
      const actual=await this.remote.read(this.account,this.generation,p.fileId);
      need(same(actual,p.batch),"remote content mismatch");
      await this.assertGeneration();
      await this.update(s=>{
        const current=s.pending.find(x=>x.batch.id===p.batch.id);
        if(!current)return s;
        need(current.fileId===p.fileId&&same(current.batch,p.batch),"pending changed");
        const known=s.known.find(x=>x.id===p.batch.id);
        need(!known||same(known,p.batch),"known ID mismatch");
        return {...s,known:known?s.known:[...s.known,p.batch],pending:s.pending.filter(x=>x.batch.id!==p.batch.id)};
      });
    }
  }
  async pull(){
    await this.assertGeneration();
    const all=[],tokens=new Set();let token=null;
    do{
      need(!tokens.has(token),"repeated page token");tokens.add(token);
      const page=await this.remote.listPage(this.account,this.generation,token);
      need(page.incomplete!==true&&Array.isArray(page.items),"incomplete remote listing");
      for(const batch of page.items)all.push(batch);
      token=page.next||null;
    }while(token);
    await this.assertGeneration();
    await this.update(s=>{
      const remoteIds=new Set(all.map(x=>x.id));
      // A missing previously acknowledged item could indicate deletion or incomplete listing.
      need(s.known.every(x=>remoteIds.has(x.id)),"acknowledged batch missing");
      const byId=new Map();
      for(const b of [...s.known,...all,...s.pending.map(x=>x.batch)]){
        need(!byId.has(b.id)||same(byId.get(b.id),b),"batch ID collision");byId.set(b.id,b);
      }
      replayJournal({generation:this.generation,base:this.base,batches:[...byId.values()]});
      // pending stays pending until exact file ID and body are verified by upload.
      const known=new Map();for(const b of [...s.known,...all])known.set(b.id,b);
      return {...s,known:[...known.values()]};
    });
    return this.view();
  }
}
