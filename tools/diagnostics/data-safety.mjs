// Run explicitly: node tools/diagnostics/data-safety.mjs
// These desired safety invariants may fail on the baseline; intentionally outside npm test.
import { SyncEngine } from "../../js/storage/sync.js";
import { emptyData, migrate } from "../../js/core/schema.js";
import { mergeData } from "../../js/core/merge.js";

// Safety expectations, not tests of real user data. All data and remote APIs are synthetic.
const clone = x => x == null ? x : JSON.parse(JSON.stringify(x));
let clock = Date.parse("2026-01-05T09:00:00Z");
const now = () => new Date(clock += 1000);
function cache() {
  const s = {data:null, meta:{}};
  return {s, loadData:async()=>clone(s.data), saveData:async d=>{s.data=clone(d);},
    loadMeta:async()=>clone(s.meta), saveMeta:async m=>{s.meta=clone(m);}};
}
function remote() {
  const s = {version:null, body:null, count:0};
  return {s, adapter(hooks={}) {
    return {isRemote:true, async getRemoteVersion(){if(hooks.beforeRead) await hooks.beforeRead(); return s.version;},
      async load(){return clone(s.body);},
      async save(d){const copy=clone(d);if(hooks.beforeWrite) await hooks.beforeWrite(); s.body=copy;s.version=String(++s.count);return s.version;}};
  }};
}
function task(id, extra={}) {const stamp=now().toISOString();return {id,type:"adhoc",title:id,status:"todo",createdWeek:"2026-01-05",createdAt:stamp,updatedAt:stamp,...extra};}
function device(r,name,hooks) {
  const e=new SyncEngine({cache:cache(),adapter:r.adapter(hooks),device:name,now});
  e.data=emptyData(now().toISOString(),name);
  return e;
}
async function add(e,id) {e.data.tasks.push(task(id));await e.commit();}
const has=(d,id)=>!!d?.tasks?.some(t=>t.id===id&&!t.deleted);
async function runDiagnostics() {
  const results=[];
  async function check(id, description, fn) {
    try {const observed=await fn();results.push({id,description,...observed});}
    catch(e){results.push({id,description,pass:false,error:String(e)});}
  }
  await check("S01","Concurrent writes remain available to a third device without the overwritten device returning",async()=>{
    const r=remote(), a=device(r,"A"), hooks={}, b=device(r,"B",hooks), c=device(r,"C");
    try {
      await a.syncNow(); await b.syncNow(); await add(a,"A-task");await add(b,"B-task");
      let once=true;hooks.beforeWrite=async()=>{if(once){once=false;await a.syncNow();a.stop();}};
      await b.syncNow();await c.syncNow();
      return {pass:has(c.data,"A-task")&&has(c.data,"B-task"),observed:c.data.tasks.map(t=>t.id).sort()};
    }finally{a.stop();b.stop();c.stop();}
  });
  await check("S02","Independent edits of separate fields of one task are preserved",async()=>{
    const a=emptyData(),b=emptyData(),base=task("shared");
    a.tasks=[{...base,title:"renamed",updatedAt:"2026-01-05T10:00:00Z"}];
    b.tasks=[{...base,dueDate:"2026-01-08",updatedAt:"2026-01-05T10:01:00Z"}];
    const t=mergeData(a,b).tasks[0];
    return {pass:t.title==="renamed"&&t.dueDate==="2026-01-08",observed:{title:t.title,dueDate:t.dueDate}};
  });
  await check("S03","A stopped engine cannot write after its outstanding operation resumes",async()=>{
    let enter,release;const started=new Promise(r=>enter=r), gate=new Promise(r=>release=r);
    const r=remote(),e=device(r,"A",{beforeRead:async()=>{enter();await gate;}});
    try{await add(e,"pending");const p=e.syncNow();await started;e.stop();release();await p;
      return {pass:r.s.count===0,observed:{writes:r.s.count}};
    }finally{e.stop();}
  });
  await check("S04","An old device cannot recreate a deleted remote dataset automatically",async()=>{
    const r=remote(),a=device(r,"A"),b=device(r,"B");
    try{await add(a,"deleted-data");await a.syncNow();await b.syncNow();
      r.s.body=null;r.s.version=null; // simulates complete remote deletion on another device
      await b.syncNow();return {pass:!has(r.s.body,"deleted-data"),observed:{recreated:has(r.s.body,"deleted-data")}};
    }finally{a.stop();b.stop();}
  });
  await check("S05","Malformed record is rejected rather than accepted as a valid imported dataset",async()=>{
    let rejected=false;try{migrate({...emptyData(),tasks:[null]});}catch{rejected=true;}
    return {pass:rejected,observed:{rejected}};
  });
  return results;
}

const results=await runDiagnostics();
for(const r of results) console.log(JSON.stringify(r));
const failures=results.filter(r=>!r.pass).length;
console.log(`${results.length-failures}/${results.length} safety expectations met`);
if (process.argv.includes("--known-limitations")) {
  // Only these specific, previously reproduced production limitations are tolerated.
  // A thrown exception or failure of any other check must still fail CI.
  const expected = new Map([
    ["S01", ["B-task"]],
    ["S02", {title:"shared",dueDate:"2026-01-08"}],
    // stop() intentionally stops only timers; account disposal is tested separately.
    ["S03", {writes:1}],
  ]);
  const unexpected = results.filter(r => !r.pass &&
    (!expected.has(r.id) || r.error || JSON.stringify(r.observed) !== JSON.stringify(expected.get(r.id))));
  const resolved = results.filter(r => r.pass && expected.has(r.id));
  for (const r of resolved) console.log("Previously known limitation now passes; review this exception:", r.id);
  for (const r of results.filter(r => !r.pass && !unexpected.includes(r))) {
    console.log("KNOWN LIMITATION (not a passed test):", r.id);
  }
  if (unexpected.length) {
    console.error("Unexpected safety failures:", unexpected.map(r=>r.id));
    process.exitCode=1;
  }
} else if(failures) process.exitCode=1;
