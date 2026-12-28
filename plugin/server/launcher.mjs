#!/usr/bin/env node
import path from "node:path";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { isIP } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { realpath, readFile, access, stat, mkdir, writeFile, rename, rm, mkdtemp, lstat, appendFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { command, parseCommand, canonical, inside, readBinding, readProjectBinding, saveProjectBinding, connectionFromInventory, tern, inventory } from "./bridge.mjs";

const self=fileURLToPath(import.meta.url);
const browserProfile="paseo-tern-compact";
function usage() {
 console.log(`Usage: paseo-tern [--browser|--compact|--bind-only] [--workspace ID|--new|--choose] [--home PATH] [--base URL] [--print-url]
--compact (default): native address-free TSP surface with route-safe keepalive.
--browser: persistent Tern browser block with Paseo-only compact styling.
--bind-only: bind the originating Tern pane without opening a view.
--workspace ID: open an explicit workspace.
--new: create a fresh workspace in the current project folder.
--choose: display the numbered workspace picker.
--base URL: local Paseo HTTP origin (loopback or this machine’s Tailscale IP).
            Overrides PASEO_TERN_BASE or the selected Paseo home’s daemon.listen.
--print-url: resolve the workspace link without changing Tern layout.
Default: focus the existing project pane, otherwise reuse the last selected workspace or create one.`);
}
async function executable(name) {
 if(path.isAbsolute(name)) { await access(name); return name; }
 for(const dir of (process.env.PATH||"").split(path.delimiter)) {
   if(!dir) continue; const p=path.resolve(dir,name);
   try { if((await stat(p)).isFile()) {await access(p,1);return p;} } catch {}
 }
 throw Error(`${name} is not installed or not on PATH`);
}
// Only a local daemon may own this bridge's workspace and Tern bindings.
function isTailscaleAddress(host) {
 const ip=host.replace(/^\[|\]$/g,"");
 if(isIP(ip)===4) {
   const [a,b]=ip.split(".").map(Number);
   return a===100&&b>=64&&b<=127;
 }
 return isIP(ip)===6&&ip.toLowerCase().startsWith("fd7a:115c:a1e0:");
}
function normalizeAddress(address) {
 try {return new URL("http://"+(isIP(address)===6?"["+address+"]":address)).hostname;}
 catch {return null;}
}
function localInterfaces() {
 try{return networkInterfaces();}catch{return {};}
}
export function localPaseoUrl(value,{baseOnly=false,interfaces}={}) {
 const u=new URL(value);
 const localTail=isTailscaleAddress(u.hostname)&&Object.values(interfaces??localInterfaces()).flat()
   .some(entry=>entry&&normalizeAddress(entry.address)===u.hostname);
 if(u.protocol!=="http:"||(!["localhost","127.0.0.1","[::1]"].includes(u.hostname)&&!localTail)||
    u.username||u.password||u.search||u.hash||(baseOnly&&u.pathname!=="/"))
   throw Error("Use a localhost or locally assigned Tailscale HTTP "+(baseOnly?"base URL":"URL"));
 return u;
}
// Prefer a configured, locally assigned Tailscale listener, then loopback.
export function configuredPaseoBases(listen,{interfaces}={}) {
 if(listen===undefined||listen===null) return ["http://127.0.0.1:6767"];
 if(typeof listen!=="string") throw Error("Invalid daemon.listen in Paseo config");
 const candidates=[];
 for(const endpoint of listen.split(",")) {
   const match=endpoint.trim().match(/^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+):(\d{1,5})$/);
   if(!match||Number(match[2])<1||Number(match[2])>65535) continue;
   const host=match[1]==="0.0.0.0"?"127.0.0.1":match[1]==="[::]"?"[::1]":match[1];
   try {
     const url=localPaseoUrl(`http://${host}:${match[2]}`,{baseOnly:true,interfaces});
     candidates.push(url.origin);
   } catch {}
 }
 const unique=[...new Set(candidates)].sort((a,b)=>Number(isTailscaleAddress(new URL(b).hostname))-Number(isTailscaleAddress(new URL(a).hostname)));
 if(unique.length===0) throw Error("No locally reachable HTTP address in daemon.listen; specify --base URL");
 return unique;
}
// Windows does not render a profile chip. Tern's native pane header
// still carries the actual browser authority in .tn-cwd[title] even when
// headers are hidden. Scope the fallback to a verified Tailscale origin
// (loopback authorities can belong to different remote hosts).
export function compactOriginRule(value,{interfaces}={}) {
 const u=localPaseoUrl(value,{baseOnly:true,interfaces});
 if(!isTailscaleAddress(u.hostname))return null;
 if(!/^[0-9a-fA-F:.\[\]]+$/.test(u.host))throw Error("Invalid compact browser authority");
 const scope=`.tn-pane.web:has(.tn-cwd[title="${u.host}"])`;
 return `:where(${scope}) .kit-web > .kit-web-bar { display:none !important; } :where(${scope}:not(.headed)) > .tn-head { display:flex !important; height:24px !important; min-height:24px !important; padding:0 4px !important; }`;
}
export async function registerCompactOrigin(base,pluginDirectory,{interfaces}={}) {
 const rule=compactOriginRule(base,{interfaces});
 if(!rule)return false;
 if(!path.isAbsolute(pluginDirectory))throw Error("Invalid Tern plugins directory");
 const dir=path.join(pluginDirectory,"paseo-tern-compact");
 const file=path.join(dir,"origins.css");
 // Only append to the generated file supplied by our installed plugin.
 const info=await lstat(dir);
 if(!info.isDirectory()||info.isSymbolicLink())throw Error("Compact style plugin is not an installed directory");
 const manifest=await readFile(path.join(dir,"plugin.toml"),"utf8");
 if(!/^id\s*=\s*"paseo-tern-compact"\s*$/m.test(manifest)||!/^styles\s*=.*"origins.css"/m.test(manifest))throw Error("Upgrade the Tern compact style plugin first");
 const st=await lstat(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>64*1024)throw Error("Invalid generated compact stylesheet");
 const current=await readFile(file,"utf8");
 if(current.split(/\r?\n/).includes(rule))return false;
 // Append one complete rule. Concurrent openings can only add harmless
 // duplicates, never truncate the entries for other Paseo origins.
 await appendFile(file,"\n"+rule+"\n",{encoding:"utf8",flag:"a"});
 return true;
}
async function ensureCompactOrigin(b,base) {
 try{
   if(!compactOriginRule(base))return;
   const {dir}=await tern(b,["plugin","dir","--json"],{json:true,timeout:5000});
   if(await registerCompactOrigin(base,dir)){
     // Remote Ready plugin manifest CSS is propagated to attached viewers.
     await tern(b,["plugin","reload","paseo-tern-compact"],{timeout:10000});
   }
 }catch(e){
   console.error("paseo-tern: could not register Paseo origin for compact browser styling:",e.message,"(the browser will still open)");
 }
}
async function readDaemonListen(home) {
 try {return JSON.parse(await readFile(path.join(home,"config.json"),"utf8")).daemon?.listen;}
 catch(e) {if(e.code==="ENOENT")return undefined;throw Error("Unable to read Paseo config.json: "+e.message);}
}
async function checkPaseoBase(base,serverId) {
 const request=(route)=>fetch(base+route,{signal:AbortSignal.timeout(5000),redirect:"error"});
 const health=await request("/api/health");
 if(!health.ok||(await health.json()).status!=="ok") throw Error("Paseo daemon is not ready");
 const html=await request("/");
 if(!html.ok||!html.headers.get("content-type")?.includes("text/html")) throw Error("Enable Paseo's self-hosted web UI and restart its daemon when idle");
 const status=await request("/api/status");
 if(status.ok&&(await status.json()).serverId!==serverId) throw Error("Web UI and selected Paseo home refer to different daemons");
 if(!status.ok&&![401,403].includes(status.status)) throw Error("Unable to verify local Paseo endpoint");
 return {base,requiresAuth:!status.ok};
}
function deepestWorkspaces(rows,current) {
 const candidates=rows.filter(r=>!r.background&&r.realCwd&&inside(r.realCwd,current))
   .sort((a,b)=>b.realCwd.length-a.realCwd.length);
 return candidates.length?candidates.filter(r=>r.realCwd===candidates[0].realCwd):[];
}
export function chooseWorkspace(rows,current,explicit) {
 if(explicit) {
   const row=rows.find(x=>x.workspaceId===explicit&&!x.background);
   if(!row) throw Error("No active visible workspace with that ID");
   if(!inside(row.realCwd,current)) throw Error("Selected workspace does not contain current directory");
   return row;
 }
 const candidates=deepestWorkspaces(rows,current);
 if(candidates.length>1)
   throw Error("Multiple workspaces use this directory. Choose one with --workspace ID: "+candidates.map(x=>x.workspaceId).join(", "));
 return candidates[0]||null;
}
function selectionFile(home,serverId,root) {
 const key=createHash("sha256").update(JSON.stringify([home,serverId,root])).digest("hex");
 const dir=path.join(process.env.PASEO_TERN_STATE_DIR||path.join(homedir(),".local","share","paseo-tern","bindings"),"selections");
 return path.join(dir,key+".json");
}
async function lastSelection(home,serverId,root) {
 try {return JSON.parse(await readFile(selectionFile(home,serverId,root),"utf8")).workspaceId;}
 catch {return null;}
}
async function rememberSelection(home,serverId,workspace) {
 const file=selectionFile(home,serverId,workspace.realCwd);
 const tmp=file+"."+randomUUID()+".tmp";
 try {
   await mkdir(path.dirname(file),{recursive:true,mode:0o700});
   await writeFile(tmp,JSON.stringify({workspaceId:workspace.workspaceId})+"\n",{mode:0o600,flag:"wx"});
   await rename(tmp,file);
 } catch(e) {console.error("paseo-tern: unable to remember workspace selection:",e.message);}
 finally {await rm(tmp,{force:true}).catch(()=>{});}
}
function display(value,fallback="") {
 return (typeof value==="string"?value.replace(/[\p{C}]/gu,"").trim().slice(0,100):"")||fallback;
}
export async function pickWorkspace(rows,current,explicit,{home,serverId,input=process.stdin,output=process.stderr,interactive=input.isTTY&&output.isTTY}={}) {
 if(explicit) return chooseWorkspace(rows,current,explicit);
 const candidates=deepestWorkspaces(rows,current);
 if(candidates.length<=1) return candidates[0]||null;
 if(!interactive) return chooseWorkspace(rows,current);
 const last=await lastSelection(home,serverId,candidates[0].realCwd);
 const defaultIndex=candidates.findIndex(r=>r.workspaceId===last);
 output.write("\nPaseo workspaces for "+display(candidates[0].realCwd)+":\n");
 candidates.forEach((row,i)=>output.write(
   `  ${i+1}. ${display(row.name,display(row.workspaceId))} [${display(row.status,"unknown")}] — ${display(row.workspaceId)}${i===defaultIndex?" (last used)":""}\n`));
 const rl=createInterface({input,output,terminal:!!input.isTTY&&!!output.isTTY});
 rl.on("SIGINT",()=>rl.close());
 try {
   output.write(`Select workspace (1-${candidates.length}${defaultIndex>=0?`, Enter=${defaultIndex+1}`:""}, q=cancel): `);
   for await(const raw of rl) {
     const answer=raw.trim();
     if(answer==="q"||answer==="quit") break;
     if(!answer&&defaultIndex>=0) return candidates[defaultIndex];
     if(/^[1-9]\d*$/.test(answer)&&Number(answer)<=candidates.length) return candidates[Number(answer)-1];
     output.write("Invalid selection. Enter a listed number (or q): ");
   }
   throw Error("Workspace selection cancelled");
 } finally {rl.close();}
}
export async function defaultWorkspace(rows,current,{home,serverId}={}) {
 const candidates=deepestWorkspaces(rows,current);
 if(!candidates.length)return null;
 const last=await lastSelection(home,serverId,candidates[0].realCwd);
 return candidates.find(row=>row.workspaceId===last)||(candidates.length===1?candidates[0]:null);
}
function deepestProject(projects,cwd) {
 return projects.filter(p=>p.realPath&&inside(p.realPath,cwd))
   .sort((a,b)=>b.realPath.length-a.realPath.length)[0]||null;
}
const compactPulseMs=15000;
function escapeHtml(value) {
 return value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
// A wrapper gives the TSP node a stable document address while the real Paseo
// app navigates inside its iframe. Pulse only the outer URL; never reset the
// app's pathname, query, fragment, or loaded document.
export function compactWrapperHtml(value, {interfaces}={}) {
 const url=localPaseoUrl(value,{interfaces});
 const origin=escapeHtml(url.origin);
 return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${origin}; base-uri 'none'; form-action 'none'">
<title>Paseo</title><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden}</style>
</head><body><iframe title="Paseo" src="${escapeHtml(url.href)}" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals"></iframe></body></html>`;
}
export async function compactKeepaliveEligible(url,{direct=false,localViewer=async()=>false,interfaces}={}) {
 const u=localPaseoUrl(url,{interfaces});
 // An iframe's absolute loopback URL reaches the viewer, not necessarily the
 // remote daemon. Only wrap it if a same-machine GUI can be confirmed.
 if(direct)return false;
 if(isTailscaleAddress(u.hostname))return true;
 try{return await localViewer()===true;}catch{return false;}
}
async function surface(url,keepalive=false) {
 if(process.env.TERM_PROGRAM!=="tern"||!process.stdout.isTTY) throw Error("TSP must run inside a Tern pane");
 localPaseoUrl(url);
 const sid="paseo";
 const send=(verb,body)=>process.stdout.write("\x1b_tsp;"+verb+";"+JSON.stringify(body)+"\x1b\\");
 let dir, viewUrl=url, timer, stopped=false;
 const clean=()=>{if(dir){try{rmSync(dir,{recursive:true,force:true});}catch{}dir=undefined;}};
 const stop=()=>{if(stopped)return;stopped=true;clearInterval(timer);send("x",{id:sid,keep:false});clean();process.exitCode=0;};
 process.once("exit",clean);
 process.on("SIGINT",stop);process.on("SIGTERM",stop);process.on("SIGHUP",stop);
 if(keepalive){
   try {
     dir=await mkdtemp(path.join(tmpdir(),"paseo-tern-"));
     if(stopped){clean();return;}
     const file=path.join(dir,"index.html");
     await writeFile(file,compactWrapperHtml(url),{mode:0o600,flag:"wx"});
     if(stopped){clean();return;}
     viewUrl=pathToFileURL(file).href;
   } catch(e) {
     clean();
     if(stopped)return;
     console.error("paseo-tern: compact keepalive unavailable; using direct TSP view:",e.message);
     keepalive=false;
   }
 }
 send("o",{id:sid,mode:"screen",title:"Paseo",font:"sans",role:"paseo.web",closable:true,listen:false});
 send("s",{sf:sid,name:"chrome",css:".sf-web-cap { display:none !important; } .sf-web-box { border-radius:0px !important; }"});
 let seq=1,pulse=0;
 send("f",{sf:sid,s:seq,ops:[["add","main",sid,null,{id:"main",k:"col",c:[{id:"paseo-web",k:"web",p:{url:viewUrl,title:"Paseo",w:"100%",h:"88vh"}}]}]]});
 process.stdout.write("\x1b]2;Paseo\x07");
 timer=setInterval(()=>{
   if(keepalive)send("f",{sf:sid,s:++seq,ops:[["set","paseo-web",{url:viewUrl+"#pulse-"+(++pulse%2)}]]});
 },keepalive?compactPulseMs:3600000);
}
async function main(argv) {
 if(argv[0]==="--surface-child") {
   if(argv.length===3&&argv[1]==="--keepalive")await surface(argv[2],true);
   else if(argv.length===2)await surface(argv[1]);
   else throw Error("Invalid surface child arguments");
   return;
 }
 let mode="compact",explicit,home=process.env.PASEO_HOME||path.join(homedir(),".paseo"),base=process.env.PASEO_TERN_BASE,print=false,createNew=false,choose=false;
 for(let i=0;i<argv.length;i++){
   const opt=argv[i];
   if(["-h","--help"].includes(opt)){usage();return;}
   if(opt==="--browser"||opt==="--persistent"||opt==="--persistent-compact") mode="browser";
   else if(opt==="--compact")mode="compact";
   else if(opt==="--bind-only")mode="bind-only";
   else if(opt==="--print-url")print=true;
   else if(opt==="--new")createNew=true;
   else if(opt==="--choose")choose=true;
   else if(opt==="--workspace"&&argv[i+1])explicit=argv[++i];
   else if(opt==="--home"&&argv[i+1])home=argv[++i];
   else if(opt==="--base"&&argv[i+1])base=argv[++i].replace(/\/$/,"");
   else throw Error("Unknown/incomplete argument "+opt);
 }
 if(Number(!!explicit)+Number(createNew)+Number(choose)>1)throw Error("Use only one of --workspace, --new, or --choose");
 home=path.resolve(home.replace(/^~(?=\/|$)/,homedir()));
 const cwd=await realpath(process.cwd());
 const paseo=await executable(process.env.PASEO_EXE||"paseo");
 const serverId=(await readFile(path.join(home,"server-id"),"utf8")).trim();
 const candidates=base?[localPaseoUrl(base,{baseOnly:true}).origin]:configuredPaseoBases(await readDaemonListen(home));
 let endpoint;
 const errors=[];
 for(const candidate of candidates) {
   try {endpoint=await checkPaseoBase(candidate,serverId);break;}
   catch(e) {errors.push(candidate+": "+e.message);}
 }
 if(!endpoint)throw Error("Cannot connect to Paseo: "+errors.join("; "));
 base=endpoint.base;
 if(!print)console.error("Paseo endpoint: "+base);
 if(endpoint.requiresAuth&&!print) console.error("Paseo requires authentication: use your existing credentials in the WebView if prompted.");
 const run=(args)=>parseCommand(paseo,["--home",home,...args]);
 const rows=await run(["workspace","ls","--json"]);
 if(!Array.isArray(rows))throw Error("Unexpected workspace listing");
 for(const row of rows) row.realCwd=await canonical(row.cwd);
 const projects=await run(["project","ls","--json"]);
 if(!Array.isArray(projects))throw Error("Unexpected project listing");
 for(const project of projects)project.realPath=await canonical(project.path);
 const existing=deepestWorkspaces(rows,cwd);
 const project=deepestProject(projects,cwd);
 let root=existing[0]?.realCwd||project?.realPath||cwd;
 let workspace=explicit?chooseWorkspace(rows,cwd,explicit):
   createNew?null:choose?await pickWorkspace(rows,cwd,undefined,{home,serverId}):
   await defaultWorkspace(rows,cwd,{home,serverId});
 if(workspace)root=workspace.realCwd;
 // A separate checkout is a different folder, even if its display name matches.
 const exactProject=projects.find(p=>p.realPath===root);
 const projectId=exactProject?.projectId??null;
 let b,inv,old;
 if(!print){
   const origin=Number(process.env.TERN_PANE);
   if(process.env.TERM_PROGRAM!=="tern"||!process.env.TERN_PANE||!Number.isSafeInteger(origin)||origin<0)throw Error("Run paseo-tern directly in a Tern shell pane");
   const binary=await executable(process.env.TERN_EXE||"tern");
   const socket=process.env.TERN_PANE_SOCKET||process.env.TERN_DAEMON_SOCKET;
   b={version:2,root,serverId,projectId,launcherPath:self,anchorPane:origin,window:process.env.TERN_WINDOW_KEY||"",tern:binary,mode,...(mode==="browser"?{browserProfile}:{}),...(socket&&path.isAbsolute(socket)?{socket}:{})};
   inv=await inventory(b);
   const originEntry=inv.entries.find(e=>e.block.id===origin&&e.window===b.window);
   if(!originEntry)throw Error("Origin pane not found in Tern inspection");
   if(mode==="browser")await ensureCompactOrigin(b,base);
   old=await readProjectBinding(serverId,root);
   // Migrate a verified old launcher pane without opening a duplicate.
   if(!old&&workspace)old=await readBinding(workspace.workspaceId);
   // Migrate the previous --persistent alias without reopening its WebView.
   // A pre-v0.1.3 shared-profile browser is not reused as a compact browser.
   const sameMode=old?.mode===mode||(mode==="browser"&&old?.mode==="persistent");
   const sameProfile=mode!=="browser"||old?.browserProfile===browserProfile||old?.mode==="persistent";
   const sameBinding=old?.root===root&&sameMode&&sameProfile&&old?.serverId===serverId&&old?.tern===binary&&old?.socket===b.socket&&
     old?.surfacePane!==undefined&&(!old.projectId||old.projectId===projectId)&&old?.url&&new URL(old.url).origin===base;
   const defaultFocus=!explicit&&!choose&&!createNew;
   const desiredUrl=workspace?base+"/h/"+encodeURIComponent(serverId)+"/workspace/"+encodeURIComponent(workspace.workspaceId):null;
   if(mode!=="bind-only"&&sameBinding&&(defaultFocus||(!createNew&&old.url===desiredUrl))){
     const connection=connectionFromInventory(old,inv);
     if(connection.connected){
       const upgraded={...old,version:2,root,serverId,projectId:projectId??old.projectId??null,window:connection.window,launcherPath:self,mode,...(mode==="browser"?{browserProfile}:{})};
       await tern(upgraded,["focus",String(old.surfacePane)],{window:connection.window});
       await saveProjectBinding(upgraded);
       console.log("Focused existing Paseo project pane.");
       return;
     }
   }
 }
 if(!workspace){
   workspace=await run(["workspace","create","--path",root,"--isolation","local",...(projectId?["--project",projectId]:[]),"--json"]);
   workspace.realCwd=await canonical(workspace.cwd);
   // The daemon must return the same checkout so binding never widens scope.
   if(workspace.realCwd!==root)throw Error("Created workspace directory differs from requested project folder");
 }
 if(!root||!inside(root,cwd)||!workspace.workspaceId)throw Error("Invalid workspace result");
 const url=base+"/h/"+encodeURIComponent(serverId)+"/workspace/"+encodeURIComponent(workspace.workspaceId);
 if(print){console.log(url);return;}
 b={...b,workspaceId:workspace.workspaceId,url};
 if(mode==="bind-only"){
   await saveProjectBinding(b);
   await rememberSelection(home,serverId,workspace);
   console.log("Attached project "+root+" to pane "+b.anchorPane);return;
 }
 if(mode==="compact"){
   const keepalive=await compactKeepaliveEligible(url,{
     direct:process.env.PASEO_TERN_COMPACT_DIRECT==="1",
     localViewer:async()=> (await parseCommand(b.tern,["ctl","state"],{timeout:2500})).ok===true
   });
   if(!keepalive&&process.env.PASEO_TERN_COMPACT_DIRECT!=="1")
     console.error("Paseo compact: viewer-local loopback not confirmed; using direct preview. Use a reachable configured Tailscale address or --browser for persistence.");
   const result=await tern(b,["split",String(b.anchorPane),"right","--cwd",root,"--json","--",process.execPath,self,"--surface-child",...(keepalive?["--keepalive"]:[]),url],{json:true,timeout:30000});
   if(Number.isSafeInteger(result.block))b.surfacePane=result.block;
   else throw Error("Tern returned no block ID; check the new pane before retrying");
 }else{
   const result=await tern(b,["browser",JSON.stringify({op:"open",owner:b.anchorPane,url,how:"beside",profile:browserProfile})],{json:true,timeout:45000});
   const id=result.ok?.block??result.block;
   if(Number.isSafeInteger(id)) b.surfacePane=id;
   else throw Error("Tern returned no browser block ID; check the new pane before retrying");
 }
 await saveProjectBinding(b);
 await rememberSelection(home,serverId,workspace);
 console.log(`Attached project ${root} to Tern pane ${b.surfacePane} (${mode}); opened ${workspace.workspaceId}.`);
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(self))main(process.argv.slice(2)).catch(e=>{console.error("paseo-tern:",e.message);process.exitCode=1;});
