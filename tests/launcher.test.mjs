import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { mkdtemp,mkdir,writeFile,rm,readFile } from "node:fs/promises";
import { execFile,spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { localPaseoUrl,pickWorkspace,configuredPaseoBases,defaultWorkspace,compactWrapperHtml,compactKeepaliveEligible,compactOriginRule,registerCompactOrigin } from "../plugin/server/launcher.mjs";

const root=await mkdtemp("/tmp/paseo-launcher-test-"), cwd=path.join(root,"project"), state=path.join(root,"state");
await mkdir(cwd);
const rows=[
 {workspaceId:"wks_original",name:"Original",status:"idle",realCwd:cwd,cwd},
 {workspaceId:"wks_second",name:"Second",status:"running",realCwd:cwd,cwd},
 {workspaceId:"wks_hidden",name:"Hidden",background:true,realCwd:cwd,cwd},
 {workspaceId:"wks_parent",name:"Parent",realCwd:root,cwd:root},
];
const home=path.join(root,"home"), serverId="srv_demo";
await mkdir(home);
await writeFile(path.join(home,"server-id"),serverId+"\n");
await writeFile(path.join(home,"config.json"),JSON.stringify({daemon:{listen:"127.0.0.1:6767,100.64.0.123:9876"}}));
process.env.PASEO_TERN_STATE_DIR=state;
const interfaces={tailscale0:[{address:"100.64.0.123"},{address:"fd7a:115c:a1e0:abcd:0:0:0:1"}]};
test("local Tailscale literals and loopback accepted with custom ports",()=>{
 for(const [url,host] of [
  ["http://127.0.0.1:6767","127.0.0.1:6767"],
  ["http://localhost:8000","localhost:8000"],
  ["http://100.64.0.123:9000","100.64.0.123:9000"],
  ["http://[fd7a:115c:a1e0:abcd::1]:6767","[fd7a:115c:a1e0:abcd::1]:6767"],
 ])assert.equal(localPaseoUrl(url,{baseOnly:true,interfaces}).host,host);
 assert.equal(localPaseoUrl("http://100.64.0.123:6767/h/srv_demo/workspace/wks_second",{interfaces}).pathname,"/h/srv_demo/workspace/wks_second");
});
test("origin selector is scoped to verified Tailscale authority, not all browsers or loopback",()=>{
 const rule=compactOriginRule("http://100.64.0.123:9876",{interfaces});
 assert.ok(rule.includes(':where(.tn-pane.web:has(.tn-cwd[title="100.64.0.123:9876"])) .kit-web > .kit-web-bar { display:none !important; }'));
 assert.ok(rule.includes(':where(.tn-pane.web:has(.tn-cwd[title="100.64.0.123:9876"]):not(.headed)) > .tn-head { display:flex !important; height:24px !important;'));
 assert.equal(compactOriginRule("http://127.0.0.1:6767",{interfaces}),null);
 assert.throws(()=>compactOriginRule("http://100.64.0.124:9876",{interfaces}),/Use a localhost/);
});
const installedTernPlugins=path.join(root,"tern-plugins");
const installedStyle=path.join(installedTernPlugins,"paseo-tern-compact");
await mkdir(installedStyle,{recursive:true});
await writeFile(path.join(installedStyle,"plugin.toml"),'id = "paseo-tern-compact"\nstyles = ["compact.css", "origins.css"]\n');
await writeFile(path.join(installedStyle,"origins.css"),"/* generated */\n");
test("origin stylesheet registration is idempotent and preserves prior rules",async()=>{
 const base="http://100.64.0.123:9876";
 assert.equal(await registerCompactOrigin(base,installedTernPlugins,{interfaces}),true);
 assert.equal(await registerCompactOrigin(base,installedTernPlugins,{interfaces}),false);
 const prior=await readFile(path.join(installedStyle,"origins.css"),"utf8");
 assert.equal(await registerCompactOrigin("http://100.64.0.123:9877",installedTernPlugins,{interfaces}),true);
 const next=await readFile(path.join(installedStyle,"origins.css"),"utf8");
 assert.ok(next.startsWith(prior));
 assert.equal(next.split(compactOriginRule(base,{interfaces})).length,2);
});
test("compact wrapper has a stable outer document and restricted iframe origin",()=>{
 const url="http://100.64.0.123:9876/h/srv_demo/workspace/wks_original";
 const html=compactWrapperHtml(url,{interfaces});
 assert.ok(html.includes('src="'+url+'"'));
 assert.ok(html.includes("frame-src http://100.64.0.123:9876"));
 assert.ok(html.includes("sandbox="));
 assert.ok(!html.includes("allow-top-navigation"));
 assert.ok(!html.includes("<script"));
 for(const u of ["http://example.com","http://100.64.0.124:9876","http://foo:bar@127.0.0.1","http://127.0.0.1/?token=secret"])
   assert.throws(()=>compactWrapperHtml(u,{interfaces}),/Use a localhost/);
});
test("compact keepalive uses verified local viewer or local Tailscale, never remote loopback",async()=>{
 const loop="http://127.0.0.1:6767/h/srv_demo/workspace/wks_original";
 const tail="http://100.64.0.123:9876/h/srv_demo/workspace/wks_original";
 assert.equal(await compactKeepaliveEligible(loop,{interfaces}),false);
 assert.equal(await compactKeepaliveEligible(loop,{interfaces,localViewer:async()=>true}),true);
 assert.equal(await compactKeepaliveEligible(loop,{interfaces,localViewer:async()=>{throw Error("no window")}}),false);
 assert.equal(await compactKeepaliveEligible(tail,{interfaces}),true);
 assert.equal(await compactKeepaliveEligible(tail,{interfaces,direct:true}),false);
});
test("auto-detect the configured local Tailscale listener ahead of loopback",()=>{
 assert.deepEqual(configuredPaseoBases("127.0.0.1:6767,100.64.0.123:9876",{interfaces}),["http://100.64.0.123:9876","http://127.0.0.1:6767"]);
 assert.deepEqual(configuredPaseoBases("100.64.0.123:9876,127.0.0.1:6767",{interfaces:{}}),["http://127.0.0.1:6767"]);
 assert.deepEqual(configuredPaseoBases("0.0.0.0:9000",{interfaces}),["http://127.0.0.1:9000"]);
 assert.deepEqual(configuredPaseoBases(undefined,{interfaces}),["http://127.0.0.1:6767"]);
 assert.throws(()=>configuredPaseoBases("100.64.0.124:6767",{interfaces}),/No locally reachable/);
});
test("refuse external, unassigned tailnet IP, credentials, query, and base paths",()=>{
 for(const url of ["http://100.64.0.124:6767","http://192.168.1.1","http://example.com","http://0.0.0.0:6767","http://a:b@100.64.0.123:6767","https://127.0.0.1:6767","http://127.0.0.1:6767/?secret=x","http://127.0.0.1:6767/a"])
   assert.throws(()=>localPaseoUrl(url,{baseOnly:true,interfaces}),/locally assigned/);
});
async function answer(text) {
 const input=new PassThrough(), output=new PassThrough();let menu="";
 output.on("data",x=>menu+=x.toString());
 const pending=pickWorkspace(rows,cwd,undefined,{home,serverId,input,output,interactive:true});
 // Allow asynchronous preference load before delivering the lines.
 setTimeout(()=>input.end(text),30);
 const selected=await pending;
 return {selected,menu};
}
test("picker shows named active workspaces only and chooses by number",async()=>{
 const {selected,menu}=await answer("9\n2\n");
 assert.equal(selected.workspaceId,"wks_second");
 assert.match(menu,/Original \[idle\]/);assert.match(menu,/Second \[running\]/);assert.doesNotMatch(menu,/Hidden|Parent/);
 assert.match(menu,/Invalid selection/);
});
test("last saved choice is the Enter default, not a silent selection",async()=>{
 const key=createHash("sha256").update(JSON.stringify([home,serverId,cwd])).digest("hex");
 await mkdir(path.join(state,"selections"),{recursive:true});
 await writeFile(path.join(state,"selections",key+".json"),JSON.stringify({workspaceId:"wks_second"}));
 const {selected,menu}=await answer("\n");
 assert.equal(selected.workspaceId,"wks_second");
 assert.match(menu,/last used/);assert.match(menu,/Enter=2/);
});
test("explicit ID, cancellation, non-interactive ambiguity and deepest matching directory",async()=>{
 assert.equal((await pickWorkspace(rows,cwd,"wks_original",{})).workspaceId,"wks_original");
 await assert.rejects(()=>answer("q\n"),/cancelled/);
 await assert.rejects(()=>pickWorkspace(rows,cwd,undefined,{interactive:false}),/Multiple workspaces/);
 assert.equal((await pickWorkspace([rows[0],rows[2],rows[3]],cwd,undefined,{interactive:false})).workspaceId,"wks_original");
});
const launcher=fileURLToPath(new URL("../plugin/server/launcher.mjs",import.meta.url));
const fakeTern=fileURLToPath(new URL("./fake-tern.mjs",import.meta.url));
const fakePaseo=path.join(root,"paseo"),paseoCalls=path.join(root,"paseo-calls.jsonl");
const projectRows=[{projectId:"prj_demo",name:"Project",path:cwd,kind:"directory"}];
await writeFile(paseoCalls,"");
await writeFile(fakePaseo,`#!/usr/bin/env node
import fs from "node:fs";
const args=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(paseoCalls)},JSON.stringify(args)+"\\n");
if(args.includes("project")&&args.includes("ls"))console.log(${JSON.stringify(JSON.stringify(projectRows))});
else if(args.includes("create"))console.log(${JSON.stringify(JSON.stringify({workspaceId:"wks_new",name:"New",cwd}))});
else console.log(${JSON.stringify(JSON.stringify(rows))});
`,{mode:0o755});
const preload=path.join(root,"mock-local.mjs");
await writeFile(preload,`import os from "node:os";
import {syncBuiltinESMExports} from "node:module";
os.networkInterfaces=()=>({tailscale0:[{address:"100.64.0.123"}]});
syncBuiltinESMExports();
globalThis.fetch=async (url)=>{
 const u=new URL(url);
 if(process.env.TEST_TAIL_FAIL==="1"&&u.origin==="http://100.64.0.123:9876") throw new Error("simulated unreachable Tailscale");
 if(u.origin!=="http://100.64.0.123:9876"&&!(process.env.TEST_TAIL_FAIL==="1"&&u.origin==="http://127.0.0.1:6767")) throw new Error("wrong origin: "+url);
 if(u.pathname==="/api/health") return Response.json({status:"ok"});
 if(u.pathname==="/api/status") return Response.json({serverId:"srv_demo"});
 return new Response("<html></html>",{headers:{"content-type":"text/html"}});
};`);
const fixture=path.join(root,"tern.json"), calls=path.join(root,"calls.jsonl");
await writeFile(fixture,JSON.stringify({"":{sessions:[{id:1,tabs:[{id:10,blocks:[{id:1,cwd,live:true}]}]}],clients:[{window:"",controls:true}]}}));
await writeFile(calls,"");
const env={...process.env,PASEO_HOME:home,PASEO_EXE:fakePaseo,TERN_EXE:fakeTern,
 TERM_PROGRAM:"tern",TERN_PANE:"1",TERN_WINDOW_KEY:"",TEST_TERN_FIXTURE:fixture,TEST_TERN_CALLS:calls,TEST_TERN_PLUGIN_DIR:installedTernPlugins,
 PASEO_TERN_BASE:"http://100.64.0.123:9876"};
const run=(...args)=>promisify(execFile)(process.execPath,["--import",preload,launcher,...args],{cwd,env,timeout:5000});
test("entry point print-url with Tailscale environment origin, no pane changes",async()=>{
 const {stdout}=await run("--print-url","--workspace","wks_second");
 assert.equal(stdout.trim(),"http://100.64.0.123:9876/h/srv_demo/workspace/wks_second");
 assert.equal(await readFile(calls,"utf8"),"");
});
test("entry point automatically reads Paseo config when no base is supplied",async()=>{
 const {stdout}=await promisify(execFile)(process.execPath,["--import",preload,launcher,"--print-url","--workspace","wks_original"],{cwd,env:{...env,PASEO_TERN_BASE:""},timeout:5000});
 assert.equal(stdout.trim(),"http://100.64.0.123:9876/h/srv_demo/workspace/wks_original");
});
test("entry point falls back to configured loopback when Tailscale is unreachable",async()=>{
 const {stdout}=await promisify(execFile)(process.execPath,["--import",preload,launcher,"--print-url","--workspace","wks_original"],{cwd,env:{...env,PASEO_TERN_BASE:"",TEST_TAIL_FAIL:"1"},timeout:5000});
 assert.equal(stdout.trim(),"http://127.0.0.1:6767/h/srv_demo/workspace/wks_original");
});
test("entry point opens compact and browser panes using the selected address",async()=>{
 const compact=await run("--compact","--base",env.PASEO_TERN_BASE,"--workspace","wks_original");
 assert.match(compact.stdout,/Attached project .*compact.*wks_original/);
 await writeFile(path.join(installedStyle,"origins.css"),"/* generated */\n");
 const browser=await run("--browser","--workspace","wks_second");
 assert.match(browser.stdout,/Attached project .*browser.*wks_second/);
 assert.ok((await readFile(path.join(installedStyle,"origins.css"),"utf8")).includes(compactOriginRule(env.PASEO_TERN_BASE,{interfaces})));
 const all=(await readFile(calls,"utf8")).trim().split("\n").map(JSON.parse);
 assert.equal(all.find(x=>x[0]==="split").at(-1),env.PASEO_TERN_BASE+"/h/srv_demo/workspace/wks_original");
 assert.ok(all.find(x=>x[0]==="split").includes("--keepalive"));
 assert.equal(JSON.parse(all.find(x=>x[0]==="browser")[1]).url,env.PASEO_TERN_BASE+"/h/srv_demo/workspace/wks_second");
 const key=createHash("sha256").update(JSON.stringify([home,serverId,cwd])).digest("hex");
 assert.equal(JSON.parse(await readFile(path.join(state,"selections",key+".json"),"utf8")).workspaceId,"wks_second");
});
test("real pseudo-terminal launch shows a numbered menu and accepts a choice",async()=>{
 const command=[process.execPath,"--import",preload,launcher,"--compact","--choose"].map(x=>"'"+x.replaceAll("'","'\\''")+"'").join(" ");
 const result=await new Promise((resolve,reject)=>{
   const proc=spawn("script",["-qec",command,"/dev/null"],{cwd,env:{...env,PASEO_TERN_BASE:""},stdio:["pipe","pipe","pipe"]});
   let out="",sent=false;
   const timer=setTimeout(()=>{proc.kill();reject(Error("TTY picker timed out: "+out));},10000);
   proc.stdout.on("data",data=>{
     out+=data.toString();
     if(!sent&&out.includes("Select workspace (")) {sent=true;proc.stdin.write("1\n");}
   });
   proc.stderr.on("data",data=>out+=data.toString());
   proc.on("error",err=>{clearTimeout(timer);reject(err);});
   proc.on("close",code=>{clearTimeout(timer);resolve({code,out});});
 });
 assert.equal(result.code,0,result.out);
 assert.match(result.out,/Original \[idle\]/);
 assert.match(result.out,/Second \[running\]/);
 assert.match(result.out,/Enter=2/);
 assert.match(result.out,/Attached project .*compact.*wks_original/);
});
test("default uses remembered workspace, creates if no remembered among duplicates",async()=>{
 const key=createHash("sha256").update(JSON.stringify([home,serverId,cwd])).digest("hex");
 const file=path.join(state,"selections",key+".json");
 await writeFile(file,JSON.stringify({workspaceId:"wks_second"}));
 assert.equal((await defaultWorkspace(rows,cwd,{home,serverId})).workspaceId,"wks_second");
 await rm(file);
 assert.equal(await defaultWorkspace(rows,cwd,{home,serverId}),null);
 assert.equal((await defaultWorkspace([rows[0],rows[2]],cwd,{home,serverId})).workspaceId,"wks_original");
});
test("default focuses existing project pane even after another workspace opens",async()=>{
 // Simulate a still-running compact pane, initially opened for workspace A.
 const data=JSON.parse(await readFile(fixture,"utf8"));
 data[""].sessions[0].tabs[0].blocks.push({id:77,cwd,live:true,command:process.execPath,args:[launcher,"--surface-child",env.PASEO_TERN_BASE+"/h/srv_demo/workspace/wks_original"]});
 await writeFile(fixture,JSON.stringify(data));
 const before=(await readFile(calls,"utf8")).split("\n").filter(x=>x.startsWith('["split"')).length;
 const {stdout}=await run("--compact");
 assert.match(stdout,/Focused existing Paseo project pane/);
 const after=(await readFile(calls,"utf8")).split("\n").filter(x=>x.startsWith('["split"')).length;
 assert.equal(before,after);
});
test("explicit --new creates a fresh workspace in the actual project",async()=>{
 const {stdout}=await run("--new");
 assert.match(stdout,/opened wks_new/);
 const all=(await readFile(paseoCalls,"utf8")).trim().split("\n").map(JSON.parse);
 const create=all.findLast(x=>x.includes("create"));
 assert.ok(create.includes("prj_demo"));
 assert.ok(create.includes(cwd));
 assert.ok(create.includes("local"));
});
test("default creates one new workspace when duplicates exist and no last selection/pane",async()=>{
 const key=createHash("sha256").update(JSON.stringify([home,serverId,cwd])).digest("hex");
 await rm(path.join(state,"selections",key+".json"),{force:true});
 const data=JSON.parse(await readFile(fixture,"utf8"));
 data[""].sessions[0].tabs[0].blocks=data[""].sessions[0].tabs[0].blocks.filter(p=>p.id===1);
 await writeFile(fixture,JSON.stringify(data));
 const {stdout}=await run("--compact");
 assert.match(stdout,/opened wks_new/);
});
test("browser mode launches a persistent compact browser with the reserved profile",async()=>{
 const {stdout}=await run("--browser","--workspace","wks_original");
 assert.match(stdout,/Attached project .*browser.*wks_original/);
 const all=(await readFile(calls,"utf8")).trim().split("\n").map(JSON.parse);
 const op=JSON.parse(all.findLast(x=>x[0]==="browser")[1]);
 assert.equal(op.op,"open");
 assert.equal(op.profile,"paseo-tern-compact");
 assert.equal(op.how,"beside");
 assert.equal(op.url,env.PASEO_TERN_BASE+"/h/srv_demo/workspace/wks_original");
 const alias=await run("--persistent","--workspace","wks_original");
 assert.match(alias.stdout,/Attached project .*browser.*wks_original/);
 const latest=(await readFile(calls,"utf8")).trim().split("\n").map(JSON.parse).findLast(x=>x[0]==="browser");
 assert.equal(JSON.parse(latest[1]).profile,"paseo-tern-compact");
});
test("browser mode migrates and focuses the old persistent pane without another split",async()=>{
 const {saveProjectBinding,readProjectBinding}=await import("../plugin/server/bridge.mjs");
 const url=env.PASEO_TERN_BASE+"/h/srv_demo/workspace/wks_original";
 await saveProjectBinding({version:2,root:cwd,serverId,projectId:"prj_demo",workspaceId:"wks_original",url,launcherPath:launcher,anchorPane:1,surfacePane:88,window:"",tern:fakeTern,mode:"persistent"});
 const data=JSON.parse(await readFile(fixture,"utf8"));
 data[""].sessions[0].tabs[0].blocks.push({id:88,cwd:"",browser:url,live:false});
 await writeFile(fixture,JSON.stringify(data));
 const {stdout}=await run("--browser");
 assert.match(stdout,/Focused existing Paseo project pane/);
 const updated=await readProjectBinding(serverId,cwd);
 assert.equal(updated.mode,"browser");
 assert.equal(updated.browserProfile,"paseo-tern-compact");
 assert.equal(updated.surfacePane,88);
});
test.after(()=>rm(root,{recursive:true,force:true}));
