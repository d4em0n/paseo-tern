// Visible Tern jobs, not a replacement for the agent's ordinary shell tool.
// The daemon keeps the pane alive long enough to capture results. Only a
// tagged, confirmed-exited, successful job can be closed automatically.
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {mkdir,readdir,readFile,writeFile,rename,rm} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";

const jobIdOk=id=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const idOk=id=>Number.isSafeInteger(id)&&id>=0;
const digest=s=>createHash("sha256").update(s).digest("hex");
const marker=id=>"# paseo-tern-job:"+id+"\n";
const archiveMs=7*24*60*60*1000;
const maxJobs=256;
const maxChars=24000;
const maxLines=200;
const activePhases=new Set(["launching","running","collecting"]);
const statusOf=j=>({jobId:j.id,pane:j.pane??null,window:j.window,status:j.phase,exitCode:j.exitCode??null,
  keepOpen:!!j.keepOpen,placement:j.placement,...(j.placementNote?{placementNote:j.placementNote}:{}),...(j.output!==undefined?{output:j.output,truncated:!!j.truncated}:{}),
  ...(j.note?{note:j.note}:{})});
// A project attachment is shared between workspaces but never across
// different daemons, sockets, projects, or checkout directories.
function key(b) {
 return JSON.stringify([b.version,b.version===2?b.serverId:b.workspaceId,b.root,b.projectId??null,b.tern,b.socket??null]);
}
function minimalBinding(b) {
 return {version:b.version,workspaceId:b.launchWorkspaceId??b.workspaceId,serverId:b.serverId,projectId:b.projectId,
   root:b.root,tern:b.tern,socket:b.socket,window:b.window,mode:b.mode};
}
function bounded(raw,lines=maxLines) {
 const rows=raw.split("\n");
 const text=rows.slice(-lines).join("\n");
 return {output:text.slice(-maxChars),truncated:rows.length>lines||text.length>maxChars};
}
export function createJobManager({stateDir,inventory,tern,canonical,inside,kind,readProjectBinding,readBinding}) {
 const dir=()=>path.join(stateDir(),"jobs");
 const file=id=>path.join(dir(),id+".json");
 const locks=new Map();
 let sweeping=false,pendingIds=null,pendingLoad=null,lastPrune=0;
 async function save(j) {
   await mkdir(dir(),{recursive:true,mode:0o700});
   const tmp=path.join(dir(),".job-"+randomUUID());
   try{await writeFile(tmp,JSON.stringify(j)+"\n",{flag:"wx",mode:0o600});await rename(tmp,file(j.id));}
   finally{await rm(tmp,{force:true}).catch(()=>{});}
   if(pendingIds){
     if(activePhases.has(j.phase))pendingIds.add(j.id);else pendingIds.delete(j.id);
   }
 }
 function valid(j,id) {
   const b=j?.binding;
   return j?.version===1&&j.id===id&&jobIdOk(id)&&b&&[1,2].includes(b.version)&&path.isAbsolute(b.root||"")&&
    path.isAbsolute(b.tern||"")&&path.isAbsolute(j.cwd||"")&&inside(b.root,j.cwd)&&
    typeof b.window==="string"&&typeof b.workspaceId==="string"&&(b.version===1||typeof b.serverId==="string")&&
    (!b.socket||path.isAbsolute(b.socket))&&typeof j.commandHash==="string"&&/^[a-f0-9]{64}$/.test(j.commandHash)&&
    (j.pane===null||idOk(j.pane))&&Number.isSafeInteger(j.createdAt)&&typeof j.phase==="string";
 }
 async function load(id) {
   if(!jobIdOk(id))throw Error("Invalid Tern job ID");
   let j;try{j=JSON.parse(await readFile(file(id),"utf8"));}catch(e){if(e.code==="ENOENT")return null;throw e;}
   if(!valid(j,id))throw Error("Invalid Tern job record");
   return j;
 }
 async function all() {
   let names;
   try{names=await readdir(dir());}catch(e){if(e.code==="ENOENT")return [];throw e;}
   const ids=names.filter(n=>n.endsWith(".json")&&jobIdOk(n.slice(0,-5))).map(n=>n.slice(0,-5));
   return (await Promise.all(ids.map(id=>load(id).catch(()=>null)))).filter(Boolean);
 }
 async function initializePending() {
   if(!pendingIds){
     pendingLoad??=all().then(records=>{pendingIds=new Set(records.filter(j=>activePhases.has(j.phase)).map(j=>j.id));});
     try{await pendingLoad;}catch(e){pendingLoad=null;throw e;}
   }
 }
 async function prune() {
   // Bound stored output; this deletes only private bridge metadata, never
   // a terminal pane. Active or still-unconfirmed jobs are excluded.
   for(const j of await all())if(!activePhases.has(j.phase)&&Date.now()-(j.finishedAt??j.createdAt)>archiveMs)
     await rm(file(j.id),{force:true});
   lastPrune=Date.now();
 }
 async function get(b,id) {
   const j=await load(id);
   if(!j||key(j.binding)!==key(b))throw Error("Job is not part of this bound Tern project");
   return j;
 }
 async function ownedEntry(j,inv,b) {
   // A pane id alone is insufficient after daemon restart, pane reuse or
   // manual attachment changes. Verify the exact unique launch argument,
   // its hash, terminal kind and canonical cwd before reading or closing.
   const candidates=inv.entries.filter(e=>(j.pane===null||e.block.id===j.pane)&&kind(e.block)==="terminal"&&
      e.block.id!==b.anchorPane&&e.block.id!==b.surfacePane&&
      Array.isArray(e.block.args)&&e.block.args.some(a=>typeof a==="string"&&a.startsWith(marker(j.id))&&digest(a)===j.commandHash));
   if(candidates.length!==1)return null;
   const e=candidates[0];
   return await canonical(e.block.cwd)===j.cwd?e:null;
 }
 async function locked(id,fn) {
   const previous=locks.get(id)||Promise.resolve();
   const promise=previous.catch(()=>{}).then(fn);
   locks.set(id,promise);
   try{return await promise;}finally{if(locks.get(id)===promise)locks.delete(id);}
 }
 async function reconcile(b,id,provided) {
   // A snapshot taken before a queued launch/cleanup can be stale.
   if(locks.has(id))provided=undefined;
   return locked(id,async()=>{
     const j=await get(b,id);
     if(!activePhases.has(j.phase))return j;
     // Read-only inventory is sufficient for running jobs. Never interpret
     // a failed or partial inventory as proof an unrelated pane is safe.
     let inv=provided||await inventory(b);
     let e=await ownedEntry(j,inv,b);
     if(!e&&provided){inv=await inventory(b);e=await ownedEntry(j,inv,b);}
     if(!e){
       if(inv.unavailable.length===0&&j.pane!==null&&(Date.now()-j.createdAt>5000||inv.entries.some(x=>x.block.id===j.pane))){
         j.phase=j.output!==undefined?"closed":"gone";
         j.note=j.output!==undefined?"Pane closed; captured output retained.":"Pane disappeared or no longer matches this job. No pane was closed.";
         j.finishedAt??=Date.now();await save(j);
       }else if(inv.unavailable.length===0&&j.pane===null&&Date.now()-j.createdAt>60000){
         j.phase="unknown";j.note="Uncertain launch: no matching pane was found. Do not retry blindly.";j.finishedAt=Date.now();await save(j);
       }
       return j;
     }
     if(j.pane!==e.block.id||j.window!==e.window||j.phase==="launching"){
       j.pane=e.block.id;j.window=e.window;j.phase="running";await save(j);
     }
     if(e.block.live!==false||e.block.hibernated||!Number.isInteger(e.block.exited)){
       if(e.block.live===true&&j.output!==undefined){j.phase="kept";j.note="Pane restarted after the original result; no close attempted.";await save(j);}
       return j;
     }
     j.exitCode=e.block.exited;
     j.finishedAt??=Date.now();
     // Failures are deliberately retained for debugging. A user who asks
     // keepOpen also gets a retained successful pane.
     const retain=j.exitCode!==0||j.keepOpen;
     // Archive before closing; if capture fails (including huge output),
     // leave the pane open and try again on a later inspection.
     if(j.output===undefined){
       j.phase="collecting";await save(j);
       try{
         const raw=await tern(b,["capture",String(e.block.id),"--scrollback"],{window:e.window,timeout:10000,maxBuffer:4*1024*1024});
         Object.assign(j,bounded(raw));delete j.nextTryAt;delete j.note;await save(j);
       }catch(err){
         j.note="Output capture failed; pane retained: "+String(err.message).slice(0,200);
         if(retain)j.phase=j.exitCode===0?"kept":"failed";
         else j.nextTryAt=Date.now()+30000;
         await save(j);return j;
       }
     }
     if(retain){j.phase=j.exitCode===0?"kept":"failed";await save(j);return j;}
     // Reinspect after archive, so a pane changed by the user cannot be
     // closed on the basis of an earlier snapshot.
     const check=await inventory(b);
     const again=await ownedEntry(j,check,b);
     if(!again){
       if(check.unavailable.length===0){j.phase="closed";j.note="Output archived; pane is no longer owned.";await save(j);}
       return j;
     }
     if(again.block.live!==false||again.block.hibernated||again.block.exited!==0){
       j.phase="kept";j.note="Pane changed before cleanup; no close was attempted.";await save(j);return j;
     }
     try{
       await tern(b,["close",String(again.block.id)],{window:again.window,timeout:10000});
       // A successful CLI response is not proof that the pane disappeared.
       const after=await inventory(b);
       if(after.unavailable.length===0&&!after.entries.some(x=>x.block.id===j.pane)){
         j.phase="closed";delete j.note;await save(j);
       }else{
         j.note="Output archived; close not yet confirmed.";j.nextTryAt=Date.now()+5000;await save(j);
       }
     }catch(err){j.note="Output archived; close not confirmed: "+String(err.message).slice(0,200);j.nextTryAt=Date.now()+5000;await save(j);}
     return j;
   });
 }
 async function wait(b,id,seconds=30,signal) {
   if(!Number.isFinite(seconds)||seconds<0||seconds>120)throw Error("Wait must be between 0 and 120 seconds");
   await get(b,id);
   const deadline=Date.now()+seconds*1000;
   let j;
   do {
     signal?.throwIfAborted();
     try{j=await reconcile(b,id);}catch(err){
       j=await get(b,id);
       j.note="Inspection unavailable; job left alone: "+String(err.message).slice(0,200);
     }
     if(!activePhases.has(j.phase))return statusOf(j);
     const ms=Math.min(1000,deadline-Date.now());if(ms<=0)break;
     await delay(ms,undefined,{signal});
   }while(Date.now()<deadline);
   return {...statusOf(j),timedOut:true};
 }
 async function start(b,anchor,cwd,input,signal) {
   await initializePending();
   if(Date.now()-lastPrune>3600000)await prune();
   const retained=await all();
   if(retained.length>=maxJobs)throw Error("Tern job archive full; retain at most 256 recorded jobs or clear old archived results");
   const id=randomUUID(),tagged=marker(id)+input.command;
   const j={version:1,id,binding:minimalBinding(b),cwd,commandHash:digest(tagged),createdAt:Date.now(),pane:null,window:anchor.window,
      keepOpen:input.keepOpen===true,phase:"launching",placement:input.placement==="park"?"tab":"split"};
   const result=await locked(id,async()=>{
     await save(j);
     try{
       const launch=input.placement==="park"?["new","tab",String(anchor.session)]:["split",String(anchor.block.id),input.direction==="right"?"right":"down"];
       const created=await tern(b,[...launch,"--cwd",cwd,"--keep-open","--json","--","/bin/sh","-lc",tagged],{window:anchor.window,json:true,timeout:30000,signal});
       if(!idOk(created.block))throw Error("Tern returned no valid block ID");
       j.pane=created.block;j.phase="running";await save(j);
       // Only rearrange a newly created, verified job; never toggle a
       // PiP twice or retry a viewer operation with uncertain outcome.
       if(input.placement!=="split"){
         try{
           const entry=await ownedEntry(j,await inventory(b,signal),b);
           if(!entry)throw Error("New pane identity could not be verified");
           if(entry.block.live===true||entry.block.exited!==0||j.keepOpen){
             if(input.placement==="park"){
               if(!entry.parked)await tern(b,["park",String(j.pane)],{window:entry.window,signal,timeout:5000});
               const parked=await ownedEntry(j,await inventory(b,signal),b);
               if(!parked?.parked)throw Error("Parking was not confirmed by inspection");
               j.placement="park";
             }else{
               await tern(b,["pip",String(j.pane),"--over",String(anchor.block.id),"--corner","br"],{window:entry.window,signal,timeout:5000});
               j.placement="pip";
             }
           }
         }catch(err){
           j.placementNote="Viewer placement unavailable or unconfirmed; job retained in its original "+j.placement+": "+String(err.message).slice(0,180);
         }
         await save(j);
       }
       return {created};
     }catch(err){
       // A later inventory may recover a pane created despite an
       // interrupted or uncertain launch response. Never retry it blindly.
       return {error:String(err.message).slice(0,200)};
     }
   });
   if(!result.created)return {...statusOf(j),status:"unknown",note:"Launch unconfirmed; inspect job status before retrying: "+result.error};
   const {timedOut:_briefWait,...status}=await wait(b,id,Math.min(2,input.waitSeconds??2),signal);
   return {...status,created:result.created,window:status.window??anchor.window};
 }
 async function read(b,id,lines=80,signal) {
   const j=await get(b,id);
   if(j.output!==undefined)return {...statusOf(j),...bounded(j.output,lines),archived:true,truncated:!!j.truncated||bounded(j.output,lines).truncated};
   const inv=await inventory(b,signal);
   const e=await ownedEntry(j,inv,b);
   if(!e)return {...statusOf(j),output:"",note:"No matching live or retained pane and no captured result."};
   try{
     const raw=await tern(b,["capture",String(e.block.id),"--scrollback"],{window:e.window,signal,maxBuffer:4*1024*1024});
     return {...statusOf(j),...bounded(raw,lines)};
   }catch(err){
     // Cleanup can win a race with a read; the archive was committed first.
     const latest=await get(b,id);
     if(latest.output!==undefined)return {...statusOf(latest),...bounded(latest.output,lines),archived:true,truncated:!!latest.truncated||bounded(latest.output,lines).truncated};
     throw err;
   }
 }
 async function list(b) {
   return (await all()).filter(j=>key(j.binding)===key(b)).sort((a,c)=>c.createdAt-a.createdAt).slice(0,30).map(j=>{
     const {output,...status}=statusOf(j);
     return {...status,hasArchive:typeof output==="string"};
   });
 }
 async function sweep() {
   if(sweeping)return;sweeping=true;
   try{
     await initializePending();
     if(Date.now()-lastPrune>3600000)await prune();
     // Do not reread all archived output every four seconds. Only active
     // job metadata is polled after recovering pending jobs once on startup.
     const pending=[];
     for(const id of pendingIds){
       const j=await load(id).catch(()=>null);
       if(!j||!activePhases.has(j.phase)){pendingIds.delete(id);continue;}
       if(!j.nextTryAt||j.nextTryAt<=Date.now())pending.push(j);
     }
     const groups=new Map();
     for(const j of pending){
       const k=key(j.binding);if(!groups.has(k))groups.set(k,[]);
       groups.get(k).push(j);
     }
     for(const records of groups.values()){
       const old=records[0].binding;
       try{
         const b=old.version===2?await readProjectBinding(old.serverId,old.root,old.mode==="tui"):await readBinding(old.workspaceId);
         if(!b||key(b)!==key(old))continue;
         const inv=await inventory(b);
         for(const j of records)await reconcile(b,j.id,inv).catch(()=>{});
       }catch{} // Fail closed on unavailable or mismatched daemon.
     }
   }finally{sweeping=false;}
 }
 return {start,wait,read,list,sweep};
}
