// Run: node tools/diagnostics/concurrent-journal-checks.mjs
import {makeBatch,replayJournal} from "../prototypes/journal-merge.mjs";
function runChecks(){
 const results=[];const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
 const clone=x=>JSON.parse(JSON.stringify(x));const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const check=(name,fn)=>{try{fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:String(e)});}};
 const g="generation-one",at="2026-01-05T10:00:00Z";
 const task=(id)=>({id,type:"adhoc",title:id,status:"todo",createdWeek:"2026-01-05",updatedAt:at,dueDate:null,dueHistory:[]});
 const base={schemaVersion:3,meta:{updatedAt:at},settings:{departments:[]},weeks:["2026-01-05"],weekLog:{},tasks:[task("shared")],entries:{},notes:{}};
 const batch=(id,edit,known=[],before=base,time=at)=>{const after=clone(before);edit(after);return makeBatch({generation:g,id,known,before,after,at:time});};
 const replay=(...batches)=>replayJournal({generation:g,base,batches});
 const a=batch("A",d=>d.tasks.push(task("A-task"))),b=batch("B",d=>d.tasks.push(task("B-task")));
 check("J01 concurrent independent additions survive without either writer returning",()=>{const remote=[a,b];assert(replay(...remote).data.tasks.length===3,"lost task");});
 check("J02 arrival order does not change result",()=>assert(equal(replay(a,b),replay(b,a)),"nondeterministic"));
 check("J03 duplicate retry of same batch is idempotent",()=>assert(equal(replay(a,b),replay(a,b,a)),"duplicate changes"));
 const title=batch("T",d=>d.tasks[0].title="new title"),due=batch("D",d=>{d.tasks[0].dueDate="2026-01-09";d.tasks[0].dueHistory=[{from:null,to:"2026-01-09",changedAt:at}];});
 check("J04 independent fields of one record both preserved",()=>{const t=replay(title,due).data.tasks[0];assert(t.title==="new title"&&t.dueDate==="2026-01-09"&&t.dueHistory.length===1,"lost field");});
 check("J05 overlapping field uses deterministic winner and retains conflict values",()=>{const other=batch("Z",d=>d.tasks[0].title="other");const r=replay(title,other);assert(r.data.tasks[0].title==="other"&&r.conflicts.length===1&&r.conflicts[0].previous.title==="new title","conflict hidden");});
 check("J06 causal edit wins despite earlier device clock",()=>{const prior=replay(title).data;const next=batch("N",d=>d.tasks[0].title="causal",[title],prior,"2025-01-01T00:00:00Z");const r=replay(next,title);assert(r.data.tasks[0].title==="causal"&&!r.conflicts.length,"clock skew lost causal edit");});
 check("J07 missing predecessor fails closed rather than silently losing change",()=>{const next=batch("N",d=>d.tasks[0].title="next",[title],replay(title).data);let fail=false;try{replay(next);}catch{fail=true;}assert(fail,"incomplete journal accepted");});
 check("J08 different dataset generation cannot resurrect old records",()=>{let fail=false;try{replay({...a,generation:"old-generation"});}catch{fail=true;}assert(fail,"old batch accepted");});
 check("J09 conflicting batch identity is rejected",()=>{let fail=false;try{replay(a,{...a,ops:[]});}catch{fail=true;}assert(fail,"duplicate ID collision accepted");});
 check("J10 deletion remains visible as tombstone after concurrent title change",()=>{const del=batch("DEL",d=>d.tasks[0].deleted=true);const t=replay(del,title).data.tasks[0];assert(t.deleted===true&&t.title==="new title","deletion resurrected");});
 check("J11 explicit undo after observing deletion restores record",()=>{const del=batch("DEL",d=>d.tasks[0].deleted=true);const undo=batch("UNDO",d=>d.tasks[0].deleted=false,[del],replay(del).data);assert(replay(undo,del).data.tasks[0].deleted===false,"undo lost");});
 check("J12 atomic status group never mixes completed state and dates",()=>{const done=batch("A-done",d=>Object.assign(d.tasks[0],{status:"done",doneWeek:"2026-01-05",doneDate:"2026-01-05"}));const wait=batch("Z-wait",d=>Object.assign(d.tasks[0],{status:"waiting",waitingSince:"2026-01-06"}));const t=replay(done,wait).data.tasks[0];assert(t.status==="waiting"&&!t.doneDate&&t.waitingSince==="2026-01-06","mixed status");});
 check("J13 raw record removal is rejected; explicit tombstone required",()=>{let fail=false;try{batch("remove",d=>d.tasks=[]);}catch{fail=true;}assert(fail,"raw disappearance accepted");});
 check("J14 independent offline edits to entry and note both preserved",()=>{const e=batch("entry",d=>d.entries["shared|2026-01-05"]={taskId:"shared",weekId:"2026-01-05",comment:"entry",updatedAt:at});const n=batch("note",d=>d.notes.n={id:"n",weekId:"2026-01-05",date:"2026-01-06",kind:"meeting",title:"note",updatedAt:at});const r=replay(e,n).data;assert(r.entries["shared|2026-01-05"].comment==="entry"&&r.notes.n.title==="note","lost entry/note");});
 check("J15 base remains unchanged after replay",()=>assert(base.tasks.length===1&&base.tasks[0].title==="shared"&&!base.tasks[0].deleted,"mutated base"));
 check("J16 same weekly entry created concurrently on separate devices",()=>{const m=batch("MON",d=>d.entries["shared|2026-01-05"]={taskId:"shared",weekId:"2026-01-05",checks:{mon:true,tue:false},updatedAt:at});const t=batch("TUE",d=>d.entries["shared|2026-01-05"]={taskId:"shared",weekId:"2026-01-05",checks:{mon:false,tue:true},updatedAt:at});const checks=replay(m,t).data.entries["shared|2026-01-05"].checks;assert(checks.mon&&checks.tue,"independent checks lost");});
 check("J17 separate weekdays on an existing recurring record merge independently",()=>{const initial=batch("INIT",d=>d.entries["shared|2026-01-05"]={taskId:"shared",weekId:"2026-01-05",checks:{mon:true,tue:true},updatedAt:at});const before=replay(initial).data;const m=batch("M",d=>d.entries["shared|2026-01-05"].checks.mon=false,[initial],before);const t=batch("T",d=>d.entries["shared|2026-01-05"].checks.wed=true,[initial],before);const checks=replay(t,m,initial).data.entries["shared|2026-01-05"].checks;assert(checks.mon===false&&checks.tue===true&&checks.wed===true,"daily check lost");});
 return results;
}
const results=runChecks();
for(const r of results)console.log(JSON.stringify(r));
if(results.some(r=>!r.pass))process.exitCode=1;
