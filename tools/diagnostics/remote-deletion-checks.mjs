// Run: node tools/diagnostics/remote-deletion-checks.mjs
import * as auth from "../../js/storage/auth.js?v=36";
import { DriveAdapter } from "../../js/storage/gdrive.js";
import { SyncEngine } from "../../js/storage/sync.js";
import { emptyData } from "../../js/core/schema.js";

async function runDeletionChecks({auth,DriveAdapter,SyncEngine,emptyData},env) {
  const out=[];const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
  async function check(name,fn){try{await fn();out.push({name,pass:true});}catch(e){out.push({name,pass:false,error:String(e)});}}
  const clone=x=>x==null?x:JSON.parse(JSON.stringify(x));
  function fakeCache(){const s={data:null,meta:{}};return {s,loadData:async()=>clone(s.data),saveData:async d=>{s.data=clone(d);},loadMeta:async()=>clone(s.meta),saveMeta:async m=>{s.meta=clone(m);}};}
  let config, idCounter=0, writes=[], items=new Map(), failDelete=null, beforePatch=null, beforeBackupList=null, afterList=null, paginate=false, beforeCreate=null;
  const email="delete-test@example.invalid";
  env.window={google:{accounts:{oauth2:{initTokenClient(c){config=c;return {requestAccessToken(){}};},hasGrantedAllScopes(){return true;}}}}};
  // auth module may already have a client in the same runtime; this suite uses a fresh module in Node.
  const res=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>clone(data),text:async()=>JSON.stringify(data)});
  env.fetch=async(url,opts={})=>{
    if(url.includes("/userinfo")) return res({email,email_verified:true});
    const method=opts.method||"GET",path=url.split("?")[0],params=Object.fromEntries((url.split("?")[1]||"").split("&").filter(Boolean).map(p=>{const [k,...v]=p.split("=");return [k,decodeURIComponent(v.join("="))];}));
    if(method==="POST"){
      if(beforeCreate)await beforeCreate();
      const name=opts.body.match(/"name":"([^"]+)"/)?.[1];
      const jsons=opts.body.split("\r\n\r\n");const raw=jsons[2].split("\r\n--")[0];
      const id="id-"+(++idCounter);items.set(id,{id,name,version:"1",data:JSON.parse(raw)});writes.push({method,id,name});return res({id,version:"1"});
    }
    if(path.endsWith("/files")){
      let list=[...items.values()];const q=params.q||"";
      if(q.includes("name='worklog.json'"))list=list.filter(f=>f.name==="worklog.json");
      if(q.includes("name contains")){if(beforeBackupList)await beforeBackupList();list=list.filter(f=>f.name.startsWith("backup-"));}
      const filtered=list.map(({data,...f})=>f);let page=filtered,nextPageToken;
      if(paginate&&filtered.length>1){const offset=Number(params.pageToken||0);page=filtered.slice(offset,offset+1);if(offset+1<filtered.length)nextPageToken=String(offset+1);}
      if(afterList)await afterList();
      return res({files:page,nextPageToken});
    }
    const id=path.split("/").pop();
    if(method==="PATCH"&&beforePatch)await beforePatch(id);
    const f=items.get(id);if(!f)return res({},404);
    if(method==="PATCH"){f.data=JSON.parse(opts.body);f.version=String(Number(f.version)+1);writes.push({method,id});return res({id,version:f.version});}
    if(method==="DELETE"){if(failDelete===id)return res({},403);items.delete(id);writes.push({method,id});return res(null,204);}
    if(params.alt==="media")return res(f.data);
    return res({id,version:f.version,trashed:false});
  };
  const p=auth.requestToken();config.callback({access_token:"synthetic-delete",expires_in:3600});await p;await auth.fetchEmail();
  function reset(){items.clear();writes=[];failDelete=null;beforePatch=null;beforeBackupList=null;afterList=null;paginate=false;beforeCreate=null;}
  function put(name="worklog.json"){const id="id-"+(++idCounter);items.set(id,{id,name,version:"1",data:emptyData()});return id;}
  async function engine(adapter,cache=fakeCache()){const e=new SyncEngine({cache,adapter});e.data=emptyData();return e;}
  async function rejected(fn){try{await fn();return false;}catch(e){return e.code==="remote-missing";}}
  await check("D01 explicit first connection can create; background reconnect cannot",async()=>{
    reset();const silent=new DriveAdapter(email);assert(await rejected(()=>silent.save(emptyData())),"silent creation allowed");
    const first=new DriveAdapter(email,{allowCreate:true});await first.save(emptyData());assert(writes.length===1&&writes[0].method==="POST","explicit first connection failed");
    await first.save(emptyData());assert(writes.filter(w=>w.method==="POST").length===1,"created duplicate");
  });
  await check("D02 deleted known remote is blocked and local data retained across restart",async()=>{
    reset();const id=put(),cache=fakeCache(),e=await engine(new DriveAdapter(email),cache);
    e.data.tasks.push({id:"local-task"});await e.commit();await e.syncNow();
    assert(e.meta.remoteFileId===id,"file identity not persisted");items.delete(id);const count=writes.length;
    assert(await e.syncNow()==="remote-missing","deletion not detected");assert(cache.s.meta.remoteMissing&&cache.s.data.tasks.length===1,"local record or hold lost");e.stop();
    const restarted=new SyncEngine({cache,adapter:new DriveAdapter(email)});await restarted.init();
    assert(await restarted.syncNow()==="skip"&&writes.length===count,"restart recreated records");restarted.stop();
  });
  await check("D03 replacement file with same name is not adopted by previously bound device",async()=>{
    reset();const old=put();const a=new DriveAdapter(email);a.bindFileId(old);items.delete(old);const fresh=put();
    assert(await rejected(()=>a.getRemoteVersion()),"replacement adopted");assert(await rejected(()=>a.save(emptyData())),"old record uploaded");assert(a.fileId===old&&items.has(fresh)&&writes.length===0,"replacement altered");
  });
  await check("D04 file deleted between version check and PATCH never causes POST",async()=>{
    reset();const id=put();const a=new DriveAdapter(email);a.bindFileId(id);await a.getRemoteVersion();
    beforePatch=async()=>items.delete(id);assert(await rejected(()=>a.save(emptyData())),"PATCH failure not blocked");assert(writes.length===0&&items.size===0,"file recreated");
  });
  await check("D05 automatic backup stopped if data file disappears while listing backups",async()=>{
    reset();const id=put();const a=new DriveAdapter(email);a.bindFileId(id);
    beforeBackupList=async()=>items.delete(id);assert(await rejected(()=>a.saveBackup("2026-01-05",emptyData())),"backup recreation permitted");assert(writes.length===0,"backup created after deletion");
  });
  await check("D06 delete handles all pages, deletes primary first, and blocks later writes",async()=>{
    reset();const b=put("backup-2026-01-05.json"),id=put(),c=put("backup-2026-01-12.json");paginate=true;
    const a=new DriveAdapter(email);a.bindFileId(id);await a.deleteAll();assert(items.size===0,"partial delete");assert(writes[0].id===id&&writes.length===3,"wrong delete order");
    assert(await rejected(()=>a.save(emptyData()))&&await rejected(()=>a.saveBackup("2026-01-19",emptyData())),"writes permitted after delete");
  });
  await check("D07 partial failure preserves hold and retry can complete",async()=>{
    reset();const id=put(),b=put("backup-2026-01-05.json");const e=await engine(new DriveAdapter(email));e.adapter.bindFileId(id);
    await e.commit();await e.holdRemote();failDelete=b;let failed=false;try{await e.adapter.deleteAll();}catch{failed=true;}
    assert(failed&&!items.has(id)&&items.has(b),"partial failure not observable");assert(e.meta.remoteMissing&&await e.syncNow()==="skip","automatic sync resumed");
    failDelete=null;await e.adapter.deleteAll();assert(items.size===0,"retry did not complete");e.stop();
  });
  await check("D08 same-device pending backup finishes before delete removes files",async()=>{
    reset();const id=put();const a=new DriveAdapter(email);a.bindFileId(id);let enter,release;
    const started=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
    beforeCreate=async()=>{enter();await gate;};
    const pending=a.saveBackup("2026-01-05",emptyData()).catch(()=>{});await started;
    const deleting=a.deleteAll();release();await Promise.all([pending,deleting]);
    assert(items.size===0,"pending backup survived");assert(await rejected(()=>a.saveBackup("2026-01-12",emptyData())),"new backup permitted");
  });
  await check("D09 old client metadata with a prior version and no file blocks recreation",async()=>{
    reset();const cache=fakeCache();cache.s.data=emptyData();cache.s.meta={lastVersion:"5",dirty:true};
    const e=new SyncEngine({cache,adapter:new DriveAdapter(email)});await e.init();
    assert(await e.syncNow()==="remote-missing"&&writes.length===0,"legacy data reuploaded");e.stop();
  });
  auth.clearToken();
  return out;
}

const originalFetch=globalThis.fetch,originalWindow=globalThis.window;
try {
 const results=await runDeletionChecks({auth,DriveAdapter,SyncEngine,emptyData},globalThis);
 for(const result of results) console.log(JSON.stringify(result));
 if(results.some(r=>!r.pass)) process.exitCode=1;
} finally {globalThis.fetch=originalFetch;if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;}
