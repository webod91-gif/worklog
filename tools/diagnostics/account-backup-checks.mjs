// Synthetic verification. Run: node tools/diagnostics/account-backup-checks.mjs
import * as auth from "../../js/storage/auth.js?v=36";
import { DriveAdapter } from "../../js/storage/gdrive.js";
import { SyncEngine } from "../../js/storage/sync.js";
import { emptyData, migrate, validateBackup } from "../../js/core/schema.js";
import { SAMPLE_DATA } from "../../js/sample-data.js";

async function runChecks({ auth, DriveAdapter, SyncEngine, emptyData, migrate, validateBackup, SAMPLE_DATA }, env) {
  const out=[];
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  async function check(name,fn){try{await fn();out.push({name,pass:true});}catch(e){out.push({name,pass:false,error:String(e)});}}
  let config, userInfo, driveCalls=[];
  env.window={google:{accounts:{oauth2:{
    initTokenClient(c){config=c;return {requestAccessToken(){}};},
    hasGrantedAllScopes(){return true;}
  }}}};
  env.fetch=async (url,opts)=>{
    if(url.includes("/userinfo"))return userInfo(url,opts);
    driveCalls.push({url,authorization:opts.headers.Authorization});
    return {ok:true,status:200,json:async()=>({files:[],id:"fake",version:"1"})};
  };
  const response=email=>({ok:true,json:async()=>({email,email_verified:true})});
  async function login(token,email){userInfo=async()=>response(email);const p=auth.requestToken();config.callback({access_token:token,expires_in:3600});await p;return auth.fetchEmail();}
  await check("A: unverified token cannot authorize Drive",async()=>{
    const p=auth.requestToken();config.callback({access_token:"fake-A",expires_in:3600});await p;
    assert(auth.getTokenForAccount("a@example.invalid")===null,"unverified token exposed");
    let rejected=false;try{await new DriveAdapter("a@example.invalid").getRemoteVersion();}catch(e){rejected=e.code==="auth";}
    assert(rejected&&driveCalls.length===0,"Drive called before verification");
    userInfo=async()=>response("a@example.invalid");await auth.fetchEmail();
  });
  await check("B: different verified account cannot access old adapter",async()=>{
    const old=new DriveAdapter("a@example.invalid");
    await login("fake-B","b@example.invalid");
    const before=driveCalls.length;let rejected=false;
    try{await old.save(emptyData());}catch(e){rejected=e.code==="auth";}
    assert(rejected&&driveCalls.length===before,"old adapter used new token");
    await new DriveAdapter("b@example.invalid", {allowCreate:true}).save(emptyData());
    assert(driveCalls.slice(before).every(c=>c.authorization==="Bearer fake-B"),"wrong verified token");
  });
  await check("C: failed identity verification clears candidate",async()=>{
    const p=auth.requestToken();config.callback({access_token:"fake-C",expires_in:3600});await p;
    userInfo=async()=>({ok:true,json:async()=>({email:"c@example.invalid",email_verified:false})});
    let rejected=false;try{await auth.fetchEmail();}catch{rejected=true;}
    assert(rejected&&!auth.getToken()&&!auth.getTokenForAccount("c@example.invalid"),"unverified identity accepted");
  });
  await check("D: delayed old 401 cannot clear new verified token",async()=>{
    await login("fake-A2","a@example.invalid");
    auth.clearToken("fake-stale");
    assert(auth.getTokenForAccount("a@example.invalid")==="fake-A2","stale response cleared new token");
    auth.clearToken();
  });
  await check("E: dispose prevents a write after delayed version check",async()=>{
    let enter,release,writes=0;const started=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
    const cache={saveData:async()=>{},saveMeta:async()=>{}};
    const adapter={isRemote:true,async getRemoteVersion(){enter();await gate;return null;},async save(){writes++;return "1";}};
    const e=new SyncEngine({cache,adapter});e.data=emptyData();await e.commit();
    const running=e.syncNow();await started;const disposed=e.dispose();release();
    await Promise.all([running,disposed]);assert(writes===0,"disposed engine wrote remote");
    assert(await e.syncNow()==="skip","disposed engine started again");
  });
  await check("F: dispose drains pending local writes before cache replacement",async()=>{
    let release,finished=false;const gate=new Promise(r=>release=r);
    const e=new SyncEngine({cache:{saveData:async()=>{await gate;finished=true;},saveMeta:async()=>{}},adapter:{isRemote:false}});
    e.data=emptyData();const p=e.commit();const q=e.dispose();release();await q;await p;
    assert(finished&&e.localWrites.size===0,"local write not drained");
  });
  await check("G: reject unrelated, malformed and duplicate record backups",()=>{
    for(const raw of [{},[],{...emptyData(),tasks:[null]},{...emptyData(),entries:[]},{...emptyData(),schemaVersion:0},{...emptyData(),weeks:["2026-02-30"]},{...emptyData(),tasks:[SAMPLE_DATA.tasks[0],SAMPLE_DATA.tasks[0]]}]){
      let rejected=false;try{validateBackup(raw);}catch{rejected=true;}assert(rejected,"bad backup accepted");
    }
    let rejected=false;try{migrate({...emptyData(),tasks:[null]});}catch{rejected=true;}assert(rejected,"malformed migration accepted");
  });
  await check("H: valid sample, empty backup and older versions still work",()=>{
    const sample=validateBackup(JSON.parse(JSON.stringify(SAMPLE_DATA)));
    assert(sample.tasks.length===SAMPLE_DATA.tasks.length,"sample rejected");
    assert(validateBackup(emptyData()).tasks.length===0,"empty rejected");
    const old={...emptyData(),schemaVersion:2};delete old.weekLog;
    assert(validateBackup(old).schemaVersion===3,"old backup rejected");
    assert(migrate({schemaVersion:1,tasks:[{id:"a"}]}).tasks[0].id==="a","legacy migration changed");
  });
  return out;
}

const originalFetch=globalThis.fetch,originalWindow=globalThis.window;
try {
  const results=await runChecks({auth,DriveAdapter,SyncEngine,emptyData,migrate,validateBackup,SAMPLE_DATA},globalThis);
  for(const result of results) console.log(JSON.stringify(result));
  if(results.some(r=>!r.pass)) process.exitCode=1;
} finally {globalThis.fetch=originalFetch;if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;}
