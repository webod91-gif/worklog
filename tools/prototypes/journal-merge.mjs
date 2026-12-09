// EXPERIMENTAL: pure change journal prototype; not imported by production app.
// Each generation has a fixed base and immutable, uniquely identified batches.
// Persist each batch independently before claiming remote durability.
// All replicas replay the same complete set in deterministic causal order.
const clone = x => JSON.parse(JSON.stringify(x));
const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const safe = k => typeof k === "string" && k.length > 0 && !["__proto__","prototype","constructor"].includes(k);
const need = (ok,msg) => {if(!ok)throw Error(msg);};
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
function stable(x){
  if(Array.isArray(x))return x.map(stable);
  if(object(x)){const o=Object.create(null);for(const k of Object.keys(x).sort(cmp))o[k]=stable(x[k]);return o;}
  return x;
}
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const slots=(o,keys)=>Object.fromEntries(keys.filter(k=>own(o,k)).map(k=>[k,clone(o[k])]));
const COLLECTIONS=["tasks","entries","notes","weekLog"];
// Related fields must change atomically, not independently.
const GROUPS={
  tasks:[["status","doneWeek","doneDate","stoppedWeek","stoppedDate","waitingSince"],["dueDate","dueHistory"],["cycle","monthlyWeek","startDate"]],
  entries:[],notes:[["date","weekId"]],weekLog:[["at","deleted"]],settings:[]
};
function indexed(data,kind){
  if(kind==="tasks"){
    const m=new Map();for(const r of data.tasks||[]){need(object(r)&&safe(r.id)&&!m.has(r.id),"invalid task id");m.set(r.id,r);}return m;
  }
  const m=new Map();for(const [k,r] of Object.entries(data[kind]||{})){need(safe(k)&&object(r),"invalid record");m.set(k,r);}return m;
}
function partition(kind,a,b){
  const keys=new Set([...Object.keys(a),...Object.keys(b)]);
  // updatedAt is derived separately from the event timestamp; id is immutable.
  if(kind!=="weekLog"){keys.delete("updatedAt");keys.delete("id");}
  const groups=[];
  for(const g of GROUPS[kind]||[]){if(g.some(k=>keys.has(k))){groups.push(g);for(const k of g)keys.delete(k);}}
  for(const k of [...keys].sort(cmp)){need(safe(k),"invalid field");groups.push([k]);}
  return groups;
}
function diffRecord(kind,id,a,b,out){
  if(kind==="entries"&&b){
    // A weekly entry may be created independently on multiple devices using the same key.
    const seed={taskId:b.taskId,weekId:b.weekId};
    need(safe(seed.taskId)&&safe(seed.weekId)&&id===seed.taskId+"|"+seed.weekId,"entry identity mismatch");
    if(!a){out.push({kind,id,op:"ensure-entry",after:seed});a=seed;}
    need(a.taskId===b.taskId&&a.weekId===b.weekId,"entry identity changed");
    for(const day of ["mon","tue","wed","thu","fri"]){
      const before=a.checks?.[day]===true,after=b.checks?.[day]===true;
      if(before!==after)out.push({kind,id,op:"check",day,before,after});
    }
    a={...a};b={...b};delete a.checks;delete b.checks;
  }
  if(!a && b){out.push({kind,id,op:"create",before:null,after:clone(b)});return;}
  if(a && !b){
    // WorkLog uses tombstones; raw disappearance must not silently delete a record.
    throw Error("record removal must be explicit: "+kind+"/"+id);
  }
  if(!a||!b)return;
  for(const keys of partition(kind,a,b)){
    const before=slots(a,keys),after=slots(b,keys);
    if(!same(before,after))out.push({kind,id,op:"fields",keys,before,after});
  }
}
function sortedBatches(generation,batches){
  const byId=new Map();
  for(const b of batches){
    need(object(b)&&b.generation===generation&&safe(b.id)&&Number.isSafeInteger(b.clock)&&b.clock>0&&Array.isArray(b.parents)&&Array.isArray(b.ops),"invalid batch or generation");
    need(b.parents.every(safe)&&new Set(b.parents).size===b.parents.length&&!b.parents.includes(b.id),"invalid parents");
    if(byId.has(b.id))need(same(byId.get(b.id),b),"conflicting duplicate batch ID");
    else byId.set(b.id,b);
  }
  for(const b of byId.values())for(const p of b.parents){
    need(byId.has(p),"missing predecessor: "+p);
    need(byId.get(p).clock<b.clock,"invalid causal clock");
  }
  return [...byId.values()].sort((a,b)=>a.clock-b.clock||cmp(a.id,b.id));
}
/** Generate only changed fields relative to the exact view edited by this replica. */
export function makeBatch({generation,id,known=[],before,after,at}){
  need(safe(generation)&&safe(id)&&typeof at==="string"&&Number.isFinite(Date.parse(at)),"invalid batch identity");
  const sorted=sortedBatches(generation,known);
  need(!sorted.some(b=>b.id===id),"duplicate new batch id");
  const ops=[];
  for(const kind of COLLECTIONS){
    const a=indexed(before,kind),b=indexed(after,kind);
    for(const k of [...new Set([...a.keys(),...b.keys()])].sort(cmp))diffRecord(kind,k,a.get(k),b.get(k),ops);
  }
  diffRecord("settings","settings",before.settings||{},after.settings||{},ops);
  const a=new Set(before.weeks||[]),b=new Set(after.weeks||[]);
  for(const w of [...new Set([...a,...b])].sort(cmp)){
    need(safe(w),"invalid week");
    if(a.has(w)!==b.has(w))ops.push({kind:"weeks",id:w,op:"membership",before:a.has(w),after:b.has(w)});
  }
  return {generation,id,clock:1+Math.max(0,...sorted.map(b=>b.clock)),parents:sorted.map(b=>b.id),at,ops};
}
/** Materialize from the fixed base; never use a moving merged snapshot as replay base. */
export function replayJournal({generation,base,batches}){
  need(safe(generation)&&object(base),"invalid base");
  const data=clone(base), conflicts=[], sorted=sortedBatches(generation,batches);
  const collections=Object.fromEntries(COLLECTIONS.map(k=>[k,indexed(data,k)]));
  const weeks=new Set(data.weeks||[]);
  const settings=clone(data.settings||{});
  for(const b of sorted){
    need(typeof b.at==="string"&&Number.isFinite(Date.parse(b.at)),"invalid timestamp");
    for(const op of b.ops){
      need(object(op)&&safe(op.id),"invalid operation");
      const {kind,id}=op;
      if(kind==="weeks"){
        need(op.op==="membership"&&typeof op.before==="boolean"&&typeof op.after==="boolean","invalid membership");
        if(op.after)weeks.add(id);else weeks.delete(id);
        continue;
      }
      need(COLLECTIONS.includes(kind)||kind==="settings","unknown collection");
      const records=collections[kind];
      if(op.op==="ensure-entry"){
        need(kind==="entries"&&object(op.after)&&safe(op.after.taskId)&&safe(op.after.weekId)&&id===op.after.taskId+"|"+op.after.weekId,"invalid entry identity");
        if(!records.has(id))records.set(id,{...op.after,updatedAt:b.at});
        continue;
      }
      if(op.op==="check"){
        need(kind==="entries"&&["mon","tue","wed","thu","fri"].includes(op.day)&&typeof op.before==="boolean"&&typeof op.after==="boolean"&&records.has(id),"invalid daily check");
        const entry=records.get(id);entry.checks={...(entry.checks||{}),[op.day]:op.after};
        entry.updatedAt=[entry.updatedAt||"",b.at].sort(cmp).at(-1);
        continue;
      }
      if(op.op==="create"){
        need(kind!=="settings"&&object(op.after)&&op.before===null,"invalid create");
        need(!records.has(id),"duplicate record creation: "+id);
        if(kind==="tasks"||kind==="notes")need(op.after.id===id,"record identity mismatch");
        records.set(id,clone(op.after));continue;
      }
      need(op.op==="fields"&&Array.isArray(op.keys)&&op.keys.length>0&&op.keys.every(safe)&&new Set(op.keys).size===op.keys.length&&object(op.before)&&object(op.after),"invalid patch");
      need(op.keys.every(k=>k!=="id"&&k!=="updatedAt")&&Object.keys(op.before).every(k=>op.keys.includes(k))&&Object.keys(op.after).every(k=>op.keys.includes(k)),"invalid patch keys");
      const record=kind==="settings"?settings:records.get(id);
      need(object(record),"missing record: "+id);
      const actual=slots(record,op.keys);
      if(!same(actual,op.before)&&!same(actual,op.after)){
        conflicts.push({batchId:b.id,kind,id,keys:[...op.keys],previous:actual,incoming:clone(op.after)});
      }
      for(const k of op.keys){if(own(op.after,k))record[k]=clone(op.after[k]);else delete record[k];}
      if(kind!=="weekLog")record.updatedAt=[record.updatedAt||"",b.at].sort(cmp).at(-1);
    }
  }
  data.tasks=[...collections.tasks.values()].sort((a,b)=>cmp(a.id,b.id));
  for(const k of ["entries","notes","weekLog"])data[k]=Object.fromEntries([...collections[k]].sort(([a],[b])=>cmp(a,b)));
  data.settings=settings;
  // Keep weeks containing actual records, matching WorkLog's safety principle.
  for(const w of new Set([...Object.keys(data.weekLog),...data.tasks.flatMap(t=>[t.createdWeek,t.doneWeek,t.stoppedWeek]),...Object.values(data.entries).map(e=>e.weekId),...Object.values(data.notes).map(n=>n.weekId)])){
    if(!w)continue;
    const has=data.tasks.some(t=>!t.deleted&&[t.createdWeek,t.doneWeek,t.stoppedWeek].includes(w))||
      Object.values(data.entries).some(e=>!e.deleted&&e.weekId===w&&(["comment","progress","nextPlan","health","doneDay","endDate"].some(k=>e[k]!=null&&String(e[k]).trim()!=="")||Object.values(e.checks||{}).some(Boolean)))||
      Object.values(data.notes).some(n=>!n.deleted&&n.weekId===w);
    if(has)weeks.add(w);else if(data.weekLog[w]?.deleted)weeks.delete(w);
  }
  data.weeks=[...weeks].sort(cmp);
  if(sorted.length){data.meta={...(data.meta||{}),updatedAt:[data.meta?.updatedAt||"",...sorted.map(b=>b.at)].sort(cmp).at(-1)};}
  return {data,conflicts};
}
