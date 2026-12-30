import { createJobManager } from "./jobs.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, mkdir, rename, realpath, stat, access } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
const exec = promisify(execFile);
const idOk = (id) => Number.isSafeInteger(id) && id >= 0;
const widOk = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(s);
const stateDir = () => process.env.PASEO_TERN_STATE_DIR || path.join(homedir(), ".local", "share", "paseo-tern", "bindings");
const errorText = e => String(e?.stderr || e?.message || e).slice(-1500);
export async function command(exe, args, opts = {}) {
  try { return (await exec(exe,args,{timeout:20000,maxBuffer:1024*1024,encoding:"utf8",...opts})).stdout.trim(); }
  catch (e) { throw Error(`${path.basename(exe)} ${args[0]}: ${errorText(e)}`); }
}
export async function parseCommand(exe,args,opts={}) {
  const raw = await command(exe,args,opts);
  let val; try { val=JSON.parse(raw); } catch { throw Error(`${args[0]} returned invalid JSON`); }
  if (val?.error) throw Error(JSON.stringify(val.error));
  return val;
}
export async function canonical(p) {
  if (typeof p !== "string" || !path.isAbsolute(p)) return null;
  try { return await realpath(p); } catch { return null; }
}
export function inside(root,p) {
  if (!root || !p) return false;
  const rel = path.relative(root,p);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}
export async function readBinding(workspaceId) {
  if (!widOk(workspaceId)) return null;
  let b; try { b=JSON.parse(await readFile(path.join(stateDir(),workspaceId+".json"),"utf8")); } catch(e) { if(e.code==="ENOENT") return null; throw e; }
  if (b.version!==1 || b.workspaceId!==workspaceId || !path.isAbsolute(b.root||"") ||
      !idOk(b.anchorPane) || typeof b.window!=="string" || !path.isAbsolute(b.tern||"") ||
      (b.surfacePane!==undefined&&!idOk(b.surfacePane)) ||
      (b.socket!==undefined&&!path.isAbsolute(b.socket))) throw Error("Invalid workspace binding; rebind in Tern");
  return b;
}
export async function saveBinding(b) {
  if (!widOk(b.workspaceId)) throw Error("Invalid workspace ID");
  await mkdir(stateDir(),{recursive:true,mode:0o700});
  const tmp=path.join(stateDir(),".binding-"+randomUUID());
  await writeFile(tmp,JSON.stringify(b,null,2)+"\n",{mode:0o600,flag:"wx"});
  await rename(tmp,path.join(stateDir(),b.workspaceId+".json"));
}
// Project attachment is keyed by the daemon and exact canonical checkout folder,
// not a mutable display name or a particular conversation's workspace ID.
function projectBindingFile(serverId,root,automatic=false) {
 const key=createHash("sha256").update(JSON.stringify([serverId,root])).digest("hex");
 return path.join(stateDir(),automatic?"tui-projects":"projects",key+".json");
}
export async function readProjectBinding(serverId,root,automatic=false) {
 if(!widOk(serverId)||!path.isAbsolute(root||""))return null;
 let b;
 try{b=JSON.parse(await readFile(projectBindingFile(serverId,root,automatic),"utf8"));}
 catch(e){if(e.code==="ENOENT")return null;throw e;}
 if(b.version!==2||b.serverId!==serverId||b.root!==root||!widOk(b.workspaceId)||
   !idOk(b.anchorPane)||typeof b.window!=="string"||!path.isAbsolute(b.tern||"")||
   (b.surfacePane!==undefined&&!idOk(b.surfacePane))||(b.socket!==undefined&&!path.isAbsolute(b.socket))||
   (b.projectId!=null&&!widOk(b.projectId))||(automatic&&(b.mode!=="tui"||!idOk(b.surfacePane)||!Number.isSafeInteger(b.tuiPid)||b.tuiPid<=0||b.surfacePane!==b.anchorPane)))throw Error("Invalid project attachment; rebind in Tern");
 return b;
}
export async function saveProjectBinding(b) {
 if(b.version!==2||!widOk(b.serverId)||!widOk(b.workspaceId)||!path.isAbsolute(b.root||""))throw Error("Invalid project attachment");
 const file=projectBindingFile(b.serverId,b.root,b.mode==="tui");
 await mkdir(path.dirname(file),{recursive:true,mode:0o700});
 const tmp=file+"."+randomUUID()+".tmp";
 await writeFile(tmp,JSON.stringify(b,null,2)+"\n",{mode:0o600,flag:"wx"});
 await rename(tmp,file);
}
// Fetch membership from Paseo's trusted SDK, not model-supplied paths or IDs.
// Existing v1 workspace bindings still work until the project is attached.
export async function resolveAgentBinding(workspaceId,agentCwd,paseo) {
 if(!widOk(workspaceId))return null;
 const cwd=await canonical(agentCwd);
 if(!cwd)return null;
 let serverId;
 if(paseo) {
   const workspace=await paseo.workspaces.ref(workspaceId).refresh();
   if(!workspace||workspace.id!==workspaceId||workspace.background||workspace.untrusted)return null;
   const root=await canonical(workspace.workspaceDirectory);
   if(!root||!inside(root,cwd))return null;
   // Exact workspace directory match prevents nested or separate worktrees
   // from inheriting the attachment or access to a different checkout.
   const {self}=await paseo.hosts.list();
   serverId=self.serverId;
   const b=await readProjectBinding(serverId,root);
   if(b&&b.projectId!=null&&b.projectId!==workspace.projectId)return null;
   const auto=process.env.PASEO_TERN_AUTO_TUI==="0"?null:await readProjectBinding(serverId,root,true);
   if(auto&&auto.projectId!==workspace.projectId)return null;
   // Prefer a verified terminal view; keep explicit WebUI attachments intact.
   const detected=await discoverTui({serverId,root,projectId:workspace.projectId,workspaceId},auto,b);
   if(detected)return {...detected,launchWorkspaceId:detected.workspaceId,workspaceId};
   if(b)return {...b,launchWorkspaceId:b.workspaceId,workspaceId};
   // Retain the last identity only for disconnected status and archived jobs.
   if(auto)return {...auto,launchWorkspaceId:auto.workspaceId,workspaceId};
 }
 const b=await readBinding(workspaceId);
 return b&&(!serverId||!b.serverId||b.serverId===serverId)&&inside(await canonical(b.root),cwd)?b:null;
}
export function ternEnv(b) {
  const env={...process.env};
  delete env.TERN_PANE; delete env.TERN_PANE_SOCKET; delete env.TERN_WINDOW_KEY;
  if(b.socket) env.TERN_DAEMON_SOCKET=b.socket;
  return env;
}
export function ternArgs(b,args,window=b.window) {
  const arr=[...args];
  const sep=arr.indexOf("--");
  arr.splice(sep<0?arr.length:sep,0,"--window",window);
  return arr;
}
export async function tern(b,args,{window=b.window,json=false,timeout=20000,signal,maxBuffer}={}) {
  const opts={env:ternEnv(b),timeout,signal,...(maxBuffer===undefined?{}:{maxBuffer})};
  const argv=ternArgs(b,args,window);
  return json ? parseCommand(b.tern,argv,opts) : command(b.tern,argv,opts);
}
export async function inventory(b, signal) {
  const call=(w)=>tern(b,["inspect","--json"],{window:w,json:true,timeout:5000,signal});
  // Try the original window first; if it disappeared, use the default only to discover windows.
  let initial, first=b.window;
  try { initial=await call(first); } catch(e) {
    if(first==="") throw e;
    first=""; initial=await call(first);
  }
  const keys=[first];
  for (const client of initial.clients||[]) {
    if (typeof client.window==="string" && !keys.includes(client.window) && keys.length<16)
      keys.push(client.window);
  }
  const snapshots=[{window:first,data:initial}];
  const unavailable=[];
  const extra=await Promise.allSettled(keys.slice(1).map(async w=>({window:w,data:await call(w)})));
  extra.forEach((r,i)=>{if(r.status==="fulfilled")snapshots.push(r.value);else unavailable.push(keys[i+1]);});
  const blocks=[];
  for(const {window,data} of snapshots) {
    if(!Array.isArray(data.sessions)) throw Error("Unexpected Tern inspect schema");
    for(const s of data.sessions) {
      for(const tab of s.tabs||[]) {
        // Count every listed block conservatively, including floating ones.
        for(const block of tab.blocks||[]) {
          if(!idOk(block.id)) continue;
          blocks.push({window,session:s.id,tab:tab.id,tabName:tab.name,block});
        }
      }
      for(const block of s.parked||[]) {
        if(idOk(block.id))blocks.push({window,session:s.id,tab:null,parked:true,block});
      }
    }
    for(const block of data.detached||[]) {
      if(idOk(block.id))blocks.push({window,session:null,tab:null,parked:true,block});
    }
  }
  // A session may be replicated in several windows. Prefer the originating window.
  const unique=new Map();
  for(const entry of blocks) {
    const k=String(entry.block.id);
    if (!unique.has(k)||entry.window===b.window) unique.set(k,entry);
  }
  return {entries:[...unique.values()],unavailable};
}
// `inspect.program` is commonly the login shell, not its active job.
// The authoritative process API returns the actual PTY foreground process.
// Never infer attachment from title, history, or a substring in a command.
async function tuiForeground(b,entry,signal) {
 const p=entry.block;
 if(kind(p)!=="terminal"||p.live!==true||p.exited!=null||p.hibernated||entry.tab==null||await canonical(p.cwd)!==b.root)return null;
 const info=await tern(b,["process",String(p.id),"--json"],{window:entry.window,json:true,timeout:2000,signal});
 const front=info?.foreground;
 if(info?.pane!==p.id||!front||!Number.isSafeInteger(front.pid)||front.pid<=0||
    !Array.isArray(front.argv)||path.basename(front.argv[0]||"")!=="paseo-tui"||
    front.name!=="paseo-tui")return null;
 // Only the default local Paseo instance is supported. Do not attach a TUI
 // explicitly targeting a different daemon/home or a replacement bridge.
 if(front.argv.slice(1).some(a=>typeof a!=="string"||/^-{1,2}(?:host|home|bridge)(?:=|$)/.test(a)))return null;
 const cwd=await canonical(front.cwd);
 if(cwd!==b.root||!await sameLocalDaemon(b,front.pid))return null;
 return front.pid;
}
// A TUI can target another daemon through environment variables even with
// no arguments. On Linux verify the actual process's instance, without
// retaining/returning its arguments, environment or endpoint credentials.
// Unsupported OSes fail closed rather than guessing remote identity.
async function sameLocalDaemon(b,pid) {
 if(process.platform!=="linux")return false;
 try{
   const proc=`/proc/${pid}`;
   const exe=await realpath(proc+"/exe");
   if(path.basename(exe)!=="paseo-tui"||await canonical(proc+"/cwd")!==b.root)return false;
   const env=await readFile(proc+"/environ","utf8");
   const get=name=>env.split("\0").find(v=>v.startsWith(name+"="))?.slice(name.length+1);
   if(get("PASEO_HOST"))return false;
   const userHome=get("HOME")||homedir();
   const configured=get("PASEO_HOME")||path.join(userHome,".paseo");
   const home=path.resolve(b.root,configured.replace(/^~(?=\/|$)/,userHome));
   // Same persisted identity used by the official local Paseo CLI.
   const id=(await readFile(path.join(home,"server-id"),"utf8")).trim();
   return id===b.serverId&&await realpath(proc+"/exe")===exe&&await canonical(proc+"/cwd")===b.root;
 }catch{return false;}
}
async function autoTernExecutable(previous,manual) {
 if(process.env.PASEO_TERN_AUTO_TUI==="0"||process.platform!=="linux")return null;
 const override=process.env.PASEO_TERN_EXECUTABLE;
 const candidates=override?(path.isAbsolute(override)?[override]:[]):[previous?.tern,manual?.tern,...(process.env.PATH||"").split(path.delimiter)
    .filter(dir=>path.isAbsolute(dir)).map(dir=>path.join(dir,"tern")),path.join(homedir(),".local/bin/tern"),"/usr/local/bin/tern"].filter(value=>typeof value==="string"&&path.isAbsolute(value));
 for(const candidate of candidates){try{if((await stat(candidate)).isFile()){await access(candidate,1);return candidate;}}catch{}}
 return null;
}
// Lazy inspection on agent open and every tool invocation, no background
// capture, injected commands, process manipulation, or TUI modifications.
async function discoverTui(identity,previous,manual) {
 if(!widOk(identity.serverId)||!widOk(identity.projectId)||!widOk(identity.workspaceId))return null;
 const exe=await autoTernExecutable(previous,manual);if(!exe)return null;
 const socket=process.env.TERN_DAEMON_SOCKET||previous?.socket||manual?.socket;
 const base={version:2,...identity,tern:exe,window:"",mode:"tui",...(socket&&path.isAbsolute(socket)?{socket}:{})};
 try{
   const signal=AbortSignal.timeout(7000);
   const inv=await inventory(base,signal);
   const rows=[];
   for(const e of inv.entries){
     if(kind(e.block)==="terminal"&&e.block.live===true&&e.block.exited==null&&!e.block.hibernated&&e.tab!=null&&
        await canonical(e.block.cwd)===identity.root)rows.push(e);
   }
   // Stable existing attachment first, then pane ID. Do not jump between
   // multiple TUI views when focus changes or create additional panes.
   rows.sort((a,c)=>Number(c.block.id===previous?.surfacePane)-Number(a.block.id===previous?.surfacePane)||a.block.id-c.block.id);
   for(const e of rows.slice(0,24)){
     signal.throwIfAborted();
     let pid;try{pid=await tuiForeground(base,e,signal);}catch{continue;}
     if(!pid)continue;
     const b={...base,workspaceId:previous?.workspaceId??identity.workspaceId,window:e.window,anchorPane:e.block.id,surfacePane:e.block.id,tuiPid:pid};
     if(!previous||previous.surfacePane!==b.surfacePane||previous.tuiPid!==pid||previous.window!==b.window||previous.tern!==b.tern||previous.socket!==b.socket)
       await saveProjectBinding(b);
     return b;
   }
 }catch{} // No reachable daemon/inspection means no new connection.
 return null;
}
async function connectionForInventory(b,inv,signal) {
 if(b.mode!=="tui")return connectionFromInventory(b,inv);
 if(process.env.PASEO_TERN_AUTO_TUI==="0")return {workspaceId:b.workspaceId,mode:b.mode,connected:false,status:"disconnected",reason:"Automatic TUI discovery is disabled"};
 const base={workspaceId:b.workspaceId,mode:b.mode,attachment:"project",projectFolder:b.root,pane:b.surfacePane};
 const e=inv.entries.find(row=>row.block.id===b.surfacePane);
 if(!e)return {...base,connected:false,status:inv.unavailable.length?"unknown":"disconnected",reason:"Paseo TUI pane is no longer visible"};
 try{
   const pid=await tuiForeground(b,e,signal);
   if(pid&&pid===b.tuiPid)return {...base,window:e.window,connected:true,status:"connected",reason:"Paseo TUI is the live foreground program in this project",transport:"unverified"};
   return {...base,connected:false,status:"disconnected",reason:"Paseo TUI stopped, changed directory, or the pane was reused"};
 }catch{return {...base,connected:false,status:"unknown",reason:"Unable to verify TUI foreground process"};}
}
export function kind(block) {
  for (const k of ["browser","file","git","sqlite","notebook","board","canvas","screen","profile","procs","carly","workplane"]) {
    if(block[k]!==undefined && block[k]!==false && block[k]!==null) return k;
  }
  return "terminal";
}
function safeUrl(value) {
  try { const u = new URL(value); u.username="";u.password=""; u.search="";u.hash=""; return u.toString().slice(0,500); } catch { return undefined; }
}
function brief(e, root) {
  const p=e.block, k=kind(p);
  return {pane:p.id,window:e.window,session:e.session,tab:e.tab,tabName:e.tabName||undefined,
    kind:k,parked:!!e.parked,title:String(p.title||"").slice(0,160),cwd:e.related?p.cwd:undefined,related:e.related,
    browser:k==="browser"?safeUrl(p.browser):undefined,
    file:k==="file"&&e.related?p.file:undefined,live:!!p.live,exited:p.exited??undefined,
    hibernated:!!p.hibernated,program:k==="terminal"?path.basename(p.program||""):undefined,
    ownedByBridge:p.id===root.surfacePane};
}
export function connectionFromInventory(b, inv) {
  const base={workspaceId:b.workspaceId,mode:b.mode,...(b.version===2?{attachment:"project",projectFolder:b.root}: {})};
  if(b.mode==="tui") return {...base,connected:false,status:"unknown",reason:"TUI foreground process needs verification"};
  if(b.mode==="bind-only") return {...base,connected:false,status:"bound-only",reason:"Explicitly bound without a Paseo UI pane; Tern tools remain enabled by that choice."};
  if(!idOk(b.surfacePane)) return {...base,connected:false,status:"disconnected",reason:"No Paseo view pane was recorded"};
  const entry=inv.entries.find(e=>e.block.id===b.surfacePane);
  if(!entry) return {...base,connected:false,status:inv.unavailable.length?"unknown":"disconnected",reason:inv.unavailable.length?"Some windows could not be inspected":"Paseo view pane was closed",pane:b.surfacePane};
  const p=entry.block;
  const details={...base,pane:p.id,window:entry.window};
  if(b.mode==="compact"){
    const launch=[p.command,...(p.args||[])].join(" ");
    const owns=typeof b.url==="string"&&launch.includes("--surface-child")&&launch.includes(b.url)&&(!b.launcherPath||launch.includes(b.launcherPath));
    if(p.live!==true||p.exited!=null||p.hibernated||!owns)
      return {...details,connected:false,status:"disconnected",reason:"Paseo TSP program stopped, hibernated, or pane was reused"};
    return {...details,connected:true,status:"connected",webviewLive:"unknown",reason:"Paseo TSP process is present; its WebView may suspend when unfocused"};
  }
  if(b.mode==="browser"||b.mode==="persistent"){
    try {
      const expected=new URL(b.url), current=new URL(p.browser);
      const match=current.pathname.match(/\/workspace\/([^/]+)/);
      const hostRoute=current.pathname.match(/^\/h\/([^/]+)/);
      const sameHost=current.origin===expected.origin&&(!hostRoute||decodeURIComponent(hostRoute[1])===(b.serverId||decodeURIComponent(expected.pathname.match(/^\/h\/([^/]+)/)?.[1]||"")));
      const wrongWorkspace=b.version!==2&&match&&decodeURIComponent(match[1])!==b.workspaceId;
      if(!sameHost||wrongWorkspace)
        return {...details,connected:false,status:"disconnected",reason:"Browser navigated away from this Paseo attachment"};
      return {...details,connected:true,status:"connected",webviewLive:"unknown",reason:"Paseo browser block is present"};
    } catch {return {...details,connected:false,status:"disconnected",reason:"Paseo browser block no longer exists"};}
  }
  return {...details,connected:false,status:"unknown",reason:"Unsupported binding mode"};
}
export async function connectionStatus(workspaceId,agentCwd,signal,binding) {
  const b=binding===undefined?await readBinding(workspaceId):binding;
  if(!b)return {workspaceId,connected:false,status:"unbound",reason:"Run paseo-tui in a Tern pane in this project folder, or attach the WebUI with paseo-tern"};
  if(!inside(await canonical(b.root),await canonical(agentCwd)))return {workspaceId,connected:false,status:"disconnected",reason:"Agent directory no longer matches the bound workspace"};
  try{return await connectionForInventory(b,await inventory(b,signal),signal);}
  catch(e){return {workspaceId,mode:b.mode,connected:false,status:"unknown",reason:"Tern daemon not reachable or inspection failed: "+String(e.message).slice(0,300)};}
}
export async function scope(b,agentCwd,signal) {
  const root=await canonical(b.root), cwd=await canonical(agentCwd);
  if(!root||!inside(root,cwd)) throw Error("Agent directory no longer belongs to the bound workspace; rebind in Tern");
  const inv=await inventory(b,signal);
  const {entries,unavailable}=inv;
  const connection=await connectionForInventory(b,inv,signal);
  for(const e of entries) e.related=inside(root,await canonical(e.block.cwd));
  const anchor=[b.surfacePane,b.anchorPane].filter(idOk).map(id=>entries.find(e=>e.block.id===id&&(e.related||(id===b.surfacePane&&(b.mode==="browser"||b.mode==="persistent")&&connection.connected)))).find(Boolean)||null;
  const neighbors=anchor&&anchor.tab!=null?entries.filter(e=>e.tab===anchor.tab&&e.session===anchor.session&&e.window===anchor.window):[];
  // Same-tab context can include non-project panes; metadata is visible, but unrelated
  // terminals/files cannot be read or controlled. Browser blocks in that tab are user-visible.
  const related=entries.filter(e=>e.related && !neighbors.includes(e));
  const allowed=entries.filter(e=>e.related || (neighbors.includes(e)&&kind(e.block)==="browser"));
  return {anchor,neighbors,related,allowed,unavailable,root,connection};
}
export function select(s,pane,window) {
  if(!idOk(pane)) throw Error("Invalid pane ID");
  const row=s.allowed.find(e=>e.block.id===pane&&(window===undefined||e.window===window));
  if(!row) throw Error("Pane is not part of this bound Tern workspace");
  return row;
}
function needAnchor(s) {
  if(!s.anchor) throw Error("Original Tern pane is closed or no longer in this workspace; run paseo-tui or paseo-tern again to bind");
  return s.anchor;
}
const jobs=createJobManager({stateDir,inventory,tern,canonical,inside,kind,readProjectBinding,readBinding});
export const sweepJobs=()=>jobs.sweep();
// Serialize layout-changing requests even when different agents share a tab.
// Inspect again after taking the lock so simultaneous launches cannot each
// reserve the same fourth slot. Manual changes outside the bridge are not locked.
const layoutLocks=new Map();
async function withLayout(b,agentCwd,signal,fn) {
  const key=JSON.stringify([b.tern,b.socket??null]);
  const last=layoutLocks.get(key)||Promise.resolve();
  const next=last.catch(()=>{}).then(async()=>{
    signal?.throwIfAborted();
    const fresh=await scope(b,agentCwd,signal);
    if(!fresh.connection.connected&&fresh.connection.status!=="bound-only")throw Error("Tern view disconnected");
    return fn(fresh,needAnchor(fresh));
  });
  layoutLocks.set(key,next);
  try{return await next;}finally{if(layoutLocks.get(key)===next)layoutLocks.delete(key);}
}
export async function perform(workspaceId,agentCwd,op,input={},signal,binding) {
  if(op==="connection")return connectionStatus(workspaceId,agentCwd,signal,binding);
  const b=binding===undefined?await readBinding(workspaceId):binding;
  if(!b) throw Error("Workspace has no Tern binding. Run paseo-tui inside Tern in the project folder first.");
  // Archived results remain readable even after the UI pane disconnects.
  // Still require the trusted workspace binding and its exact canonical root.
  if(op==="wait"||(op==="read"&&input.jobId!==undefined)){
    const root=await canonical(b.root),cwd=await canonical(agentCwd);
    if(!root||!inside(root,cwd))throw Error("Agent directory no longer belongs to the bound workspace");
    if(op==="wait")return jobs.wait(b,input.jobId,input.timeoutSeconds??30,signal);
    return jobs.read(b,input.jobId,Math.min(200,Math.max(1,input.lines??80)),signal);
  }
  const s=await scope(b,agentCwd,signal);
  if(!s.connection.connected&&s.connection.status!=="bound-only"){
    if(op==="context")return {workspaceId,connection:s.connection,neighbors:[],related:[],jobs:await jobs.list(b)};
    throw Error("Paseo is not connected to the Tern view: "+s.connection.reason+". Run paseo-tui or paseo-tern in this project again to reconnect.");
  }
  if(op==="context") return {
    workspaceId,root:s.root,mode:b.mode,connection:s.connection,anchor:s.anchor?brief(s.anchor,b):null,
    neighbors:s.neighbors.slice(0,50).map(e=>brief(e,b)),
    related:s.related.slice(0,50).map(e=>brief(e,b)),
    omitted:Math.max(0,s.neighbors.length-50)+Math.max(0,s.related.length-50),
    unavailableWindows:s.unavailable, jobs:await jobs.list(b)
  };
  if(op==="agents") {
    const windows=[...new Set(s.allowed.filter(e=>e.related).map(e=>e.window))].slice(0,16);
    const results=await Promise.allSettled(windows.map(async window=>{
      const rows=await tern(b,["agents","--json"],{window,json:true,timeout:12000,signal});
      if(!Array.isArray(rows))throw Error("Unexpected Tern agent listing");
      return rows.filter(r=>s.allowed.some(e=>e.related&&e.window===window&&e.block.id===r.pane))
        .map(r=>({pane:r.pane,window,state:r.state,model:typeof r.model==="string"?r.model.slice(0,120):null}));
    }));
    return {agents:results.flatMap(r=>r.status==="fulfilled"?r.value:[]),
      unavailableWindows:windows.filter((_,i)=>results[i].status==="rejected")};
  }
  if(op==="read") {
    const e=select(s,input.pane,input.window);
    if(kind(e.block)!=="terminal" || !e.related) throw Error("Only workspace terminal panes may be captured");
    const lines=Math.min(200,Math.max(1,input.lines??80));
    const raw=await tern(b,["capture",String(e.block.id),...(input.scrollback?["--scrollback"]:[])],{window:e.window,signal});
    return {pane:e.block.id,output:raw.split("\n").slice(-lines).join("\n").slice(-24000)};
  }
  if(op==="run") {
    if(typeof input.command!=="string"||!input.command.trim()||input.command.length>16000) throw Error("Invalid command");
    const cwd=await canonical(path.resolve(s.root,input.cwd||"."));
    if(!inside(s.root,cwd)||(await stat(cwd)).isDirectory()===false) throw Error("Execution directory outside workspace");
    // A visible pane belongs to one tracked job. The built-in harness shell
    // remains the right tool for routine commands.
    return withLayout(b,agentCwd,signal,(fresh,a)=>{
      if(a.session==null)throw Error("Project anchor is detached; reattach it before launching a job");
      const placement=a.tab==null||fresh.neighbors.length>=4||fresh.unavailable.length||input.placement==="park"
        ?"park":input.placement==="split"?"split":"pip";
      return jobs.start(b,a,cwd,{...input,placement},signal);
    });
  }
  if(op==="browser_open") {
    const url=new URL(input.url);
    if(!["http:","https:"].includes(url.protocol)||url.username||url.password) throw Error("Only HTTP(S) URLs without credentials");
    return withLayout(b,agentCwd,signal,async(fresh,a)=>{
      if(a.tab==null)throw Error("Project anchor is parked; restore it before opening a browser");
      // Native browser open defaults to PiP. Explicit splits are optional
      // and are never requested if the tab is already full.
      const split=input.placement==="split"&&fresh.neighbors.length<4&&!fresh.unavailable.length;
      const res=await tern(b,["browser",JSON.stringify({op:"open",owner:a.block.id,url:url.href,
        ...(split?{how:input.direction==="down"?"below":"beside"}:{}),profile:"paseo-agent"})],{window:a.window,json:true,timeout:45000,signal});
      return {window:a.window,placement:split?"split":"pip",result:res.ok??res};
    });
  }
  if(op==="browser_snapshot"||op==="browser_act") {
    const e=select(s,input.pane,input.window);
    if(kind(e.block)!=="browser") throw Error("Not a Tern browser block");
    const request=op==="browser_snapshot"?{op:"snapshot",block:e.block.id,nodes:150,depth:8,mode:"outline"}:
      {op:"act",block:e.block.id,action:input.action,ref:input.ref,...(input.text!==undefined?{text:input.text}:{}),...(input.keys!==undefined?{keys:input.keys}:{}),...(input.dy!==undefined?{dy:input.dy}:{})};
    if(op==="browser_act"&&!["click","fill","press","select","check","uncheck","hover","scroll"].includes(request.action)) throw Error("Unsupported action");
    const res=await tern(b,["browser",JSON.stringify(request)],{window:e.window,json:true,timeout:45000,signal});
    return {pane:e.block.id,window:e.window,result:res.ok??res};
  }
  throw Error("Unknown Tern tool operation");
}
