import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {saveBinding,readBinding,perform,inside,scope,ternArgs,saveProjectBinding,resolveAgentBinding,sweepJobs} from "../plugin/server/bridge.mjs";
import {chooseWorkspace} from "../plugin/server/launcher.mjs";
import contribute from "../plugin/index.server.ts";
const fake=fileURLToPath(new URL("./fake-tern.mjs",import.meta.url));
const dir=await mkdtemp(path.join("/tmp","paseo-tern-test-"));
const root=path.join(dir,"project"), child=path.join(root,"backend"), unrelated=path.join(dir,"private"), similar=path.join(dir,"project-old");
for(const p of [root,child,unrelated,similar])await mkdir(p,{recursive:true});
process.env.PASEO_TERN_STATE_DIR=path.join(dir,"bindings");
process.env.TEST_TERN_FIXTURE=path.join(dir,"fixture.json");
process.env.TEST_TERN_CALLS=path.join(dir,"calls.jsonl");
await writeFile(process.env.TEST_TERN_CALLS,"");
const p=(id,cwd,extra={})=>({id,cwd,program:"/bin/zsh",title:"demo",live:true,exited:null,...extra});
const tab=(id,blocks)=>({id,name:"demo",blocks});
const tree=tabs=>({sessions:[{id:1,name:"Default",tabs,parked:[]}],clients:[{window:"",controls:true},{window:"2",controls:true}],panes:[],detached:[]});
const fixture={
 "":tree([tab(10,[p(1,root),p(2,child),p(3,unrelated),p(4,"",{browser:"http://127.0.0.1:3000/path?token=secret#x",live:false})]),tab(11,[p(5,similar)])]),
 "2":tree([tab(20,[p(6,child),p(7,unrelated)])])
};
await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
const b={version:1,workspaceId:"wks_demo",root,anchorPane:1,window:"",tern:fake,mode:"bind-only"};
await saveBinding(b);
test("scope includes same-tab neighbors and same-project panes in other windows",async()=>{
 const s=await perform(b.workspaceId,root,"context");
 assert.deepEqual(s.neighbors.map(x=>x.pane),[1,2,3,4]);
 assert.deepEqual(s.related.map(x=>x.pane),[6]);
 assert.equal(s.neighbors.find(x=>x.pane===3).related,false);
 assert.equal(s.neighbors.find(x=>x.pane===3).cwd,undefined);
 assert.equal(s.neighbors.find(x=>x.pane===4).browser,"http://127.0.0.1:3000/path");
 assert.equal(s.anchor.pane,1);
});
test("same prefix directory is not part of workspace",()=>assert.equal(inside(root,similar),false));
test("cannot read unrelated same-tab terminal, other window unrelated or similar prefix",async()=>{
 for(const pane of [3,5,7])await assert.rejects(()=>perform(b.workspaceId,root,"read",{pane}),/not part/);
});
test("read related terminal in correct window, bounded lines",async()=>{
 const r=await perform(b.workspaceId,root,"read",{pane:6,window:"2",lines:1});
 assert.equal(r.output,"pytest passed");
 assert.ok((await readFile(process.env.TEST_TERN_CALLS,"utf8")).includes('["capture","6","--window","2"]'));
});
test("new process goes to bound anchor, does not send keys to arbitrary terminal",async()=>{
 const small=structuredClone(fixture);small[""].sessions[0].tabs[0].blocks.pop();
 await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(small));
 const r=await perform(b.workspaceId,root,"run",{command:"echo test",cwd:"backend",waitSeconds:0,placement:"split"});
 assert.equal(r.created.block,77);
 const calls=(await readFile(process.env.TEST_TERN_CALLS,"utf8")).trim().split("\n").map(JSON.parse);
 const split=calls.findLast(x=>x[0]==="split");
 assert.deepEqual(split.slice(0,-1),["split","1","down","--cwd",child,"--keep-open","--json","--window","","--","/bin/sh","-lc"]);
 assert.equal(split.at(-1),"# paseo-tern-job:"+r.jobId+"\necho test");
 assert.equal(r.status,"running");
 await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
 await assert.rejects(()=>perform(b.workspaceId,root,"run",{command:"pwd",cwd:"../private"}),/outside/);
});
async function jobFixture(fn){
 const original=await readFile(process.env.TEST_TERN_FIXTURE,"utf8");
 try{await fn();}finally{
   for(const key of ["TEST_TERN_JOB_EXIT","TEST_TERN_CAPTURE_FAIL","TEST_TERN_CLOSE_NOOP","TEST_TERN_UNCERTAIN","TEST_TERN_PARK_FAIL","TEST_TERN_PIP_FAIL"])delete process.env[key];
   await writeFile(process.env.TEST_TERN_FIXTURE,original);
 }
}
async function editJobPane(pane,edit){
 const x=JSON.parse(await readFile(process.env.TEST_TERN_FIXTURE,"utf8"));
 for(const w of Object.values(x))for(const s of w.sessions)for(const p of [...s.tabs.flatMap(t=>t.blocks),...s.parked])if(p.id===pane)edit(p);
 await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(x));
}
async function loggedCloses(){
 return (await readFile(process.env.TEST_TERN_CALLS,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse).filter(a=>a[0]==="close");
}
test("successful visible job archives output before closing only its own exited pane",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="0";
 const job=await perform(b.workspaceId,root,"run",{command:"echo done",waitSeconds:0});
 assert.equal(job.status,"closed");assert.equal(job.exitCode,0);
 assert.match(job.output,/pytest passed/);
 assert.equal((await loggedCloses()).at(-1)[1],String(job.pane));
 const read=await perform(b.workspaceId,root,"read",{jobId:job.jobId,lines:1});
 assert.equal(read.output,"pytest passed");assert.equal(read.archived,true);
 const t=await perform(b.workspaceId,root,"context");
 assert.ok(t.neighbors.some(n=>n.pane===1));assert.ok(!t.neighbors.some(n=>n.pane===job.pane));
 assert.ok(t.jobs.some(j=>j.jobId===job.jobId&&j.hasArchive));
}));
test("running job survives a wait timeout and is reclaimed later by the sweeper",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="live";
 const job=await perform(b.workspaceId,root,"run",{command:"sleep 300",waitSeconds:0});
 const before=(await loggedCloses()).length;
 const wait=await perform(b.workspaceId,root,"wait",{jobId:job.jobId,timeoutSeconds:0});
 assert.equal(wait.status,"running");assert.equal(wait.timedOut,true);
 await sweepJobs();
 assert.equal((await loggedCloses()).length,before);
 await editJobPane(job.pane,p=>{p.live=false;p.exited=0});
 await sweepJobs();
 const done=await perform(b.workspaceId,root,"wait",{jobId:job.jobId,timeoutSeconds:0});
 assert.equal(done.status,"closed");assert.equal(done.exitCode,0);
 assert.equal((await loggedCloses()).at(-1)[1],String(job.pane));
}));
test("failures and explicitly kept successful jobs retain their panes",()=>jobFixture(async()=>{
 const before=(await loggedCloses()).length;
 process.env.TEST_TERN_JOB_EXIT="7";
 const failed=await perform(b.workspaceId,root,"run",{command:"exit 7",waitSeconds:0});
 assert.equal(failed.status,"failed");assert.equal(failed.exitCode,7);
 process.env.TEST_TERN_JOB_EXIT="0";
 const kept=await perform(b.workspaceId,root,"run",{command:"echo saved",waitSeconds:0,keepOpen:true});
 assert.equal(kept.status,"kept");
 await sweepJobs();
 assert.equal((await loggedCloses()).length,before);
 const context=await perform(b.workspaceId,root,"context");
 assert.ok(context.related.some(n=>n.pane===failed.pane&&n.parked));
 assert.ok(context.related.some(n=>n.pane===kept.pane&&n.parked));
}));
test("reused pane identity or hibernated/live state cannot be closed",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="live";
 const j=await perform(b.workspaceId,root,"run",{command:"sleep 4",waitSeconds:0});
 const before=(await loggedCloses()).length;
 await editJobPane(j.pane,p=>{p.live=false;p.exited=0;p.hibernated=true});
 await sweepJobs();assert.equal((await loggedCloses()).length,before);
 await editJobPane(j.pane,p=>{p.hibernated=false;p.args=["-lc","user program"]});
 await sweepJobs();assert.equal((await loggedCloses()).length,before);
 const gone=await perform(b.workspaceId,root,"wait",{jobId:j.jobId,timeoutSeconds:0});
 assert.equal(gone.status,"gone");
}));
test("capture failure retains successful pane until result can be saved",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="0";process.env.TEST_TERN_CAPTURE_FAIL="1";
 const before=(await loggedCloses()).length;
 const j=await perform(b.workspaceId,root,"run",{command:"echo done",waitSeconds:0});
 assert.equal(j.status,"collecting");assert.equal((await loggedCloses()).length,before);
 delete process.env.TEST_TERN_CAPTURE_FAIL;
 const done=await perform(b.workspaceId,root,"wait",{jobId:j.jobId,timeoutSeconds:0});
 assert.equal(done.status,"closed");assert.match(done.output,/pytest passed/);
}));
test("close acknowledgement without actual removal does not report a collected pane",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="0";process.env.TEST_TERN_CLOSE_NOOP="1";
 const j=await perform(b.workspaceId,root,"run",{command:"echo kept temporarily",waitSeconds:0});
 assert.equal(j.status,"collecting");assert.match(j.output,/pytest passed/);
 delete process.env.TEST_TERN_CLOSE_NOOP;
 const done=await perform(b.workspaceId,root,"wait",{jobId:j.jobId,timeoutSeconds:0});
 assert.equal(done.status,"closed");
}));
test("an unconfirmed launch is recovered by its exact marker, without spawning again",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="0";process.env.TEST_TERN_UNCERTAIN="1";
 const j=await perform(b.workspaceId,root,"run",{command:"echo done",waitSeconds:0});
 assert.equal(j.status,"unknown");
 delete process.env.TEST_TERN_UNCERTAIN;
 const done=await perform(b.workspaceId,root,"wait",{jobId:j.jobId,timeoutSeconds:0});
 assert.equal(done.status,"closed");assert.equal(done.exitCode,0);
}));
test("an archived job cannot be read from a different checkout binding",()=>jobFixture(async()=>{
 process.env.TEST_TERN_JOB_EXIT="0";
 const j=await perform(b.workspaceId,root,"run",{command:"echo done",waitSeconds:0});
 const alien={...b,workspaceId:"wks_alien",root:unrelated,anchorPane:3};
 await saveBinding(alien);
 await assert.rejects(()=>perform(alien.workspaceId,unrelated,"read",{jobId:j.jobId}),/not part/);
}));
test("full tab parks overflow in a separate tab without creating a fifth split",()=>jobFixture(async()=>{
 const j=await perform(b.workspaceId,root,"run",{command:"sleep 9",waitSeconds:0,placement:"split"});
 assert.equal(j.placement,"park");
 const t=await perform(b.workspaceId,root,"context");
 assert.equal(t.neighbors.length,4);
 assert.ok(t.related.some(n=>n.pane===j.pane&&n.parked));
 const calls=(await readFile(process.env.TEST_TERN_CALLS,"utf8")).trim().split("\n").map(JSON.parse);
 assert.deepEqual(calls.findLast(x=>x[0]==="new").slice(0,3),["new","tab","1"]);
 assert.equal(calls.findLast(x=>x[0]==="park")[1],String(j.pane));
 await editJobPane(j.pane,p=>{p.live=false;p.exited=0});
 assert.equal((await perform(b.workspaceId,root,"wait",{jobId:j.jobId,timeoutSeconds:0})).status,"closed");
}));
test("remote viewer parking failure keeps overflow in a separate tab",()=>jobFixture(async()=>{
 process.env.TEST_TERN_PARK_FAIL="1";
 const j=await perform(b.workspaceId,root,"run",{command:"sleep 9",waitSeconds:0});
 assert.equal(j.placement,"tab");assert.match(j.placementNote,/no local viewer/);
 assert.equal((await perform(b.workspaceId,root,"context")).neighbors.length,4);
}));
test("PiP is preferred below cap and simultaneous launches cannot exceed four",()=>jobFixture(async()=>{
 const small=structuredClone(fixture);small[""].sessions[0].tabs[0].blocks.pop();
 await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(small));
 const jobs=await Promise.all([1,2].map(n=>perform(b.workspaceId,root,"run",{command:"sleep "+n,waitSeconds:0})));
 assert.deepEqual(jobs.map(j=>j.placement).sort(),["park","pip"]);
 assert.equal((await perform(b.workspaceId,root,"context")).neighbors.length,4);
}));
test("browser opens PiP at cap instead of requesting a split",async()=>{
 const r=await perform(b.workspaceId,root,"browser_open",{url:"http://localhost:8123",placement:"split"});
 assert.equal(r.placement,"pip");
 const calls=(await readFile(process.env.TEST_TERN_CALLS,"utf8")).trim().split("\n").map(JSON.parse);
 assert.equal(JSON.parse(calls.findLast(x=>x[0]==="browser")[1]).how,undefined);
});
test("browser access only explicit scoped browser, no file URLs",async()=>{
 const r=await perform(b.workspaceId,root,"browser_snapshot",{pane:4});
 assert.equal(r.result.nodes[0].ref,"e1");
 await assert.rejects(()=>perform(b.workspaceId,root,"browser_snapshot",{pane:3}),/not part/);
 await assert.rejects(()=>perform(b.workspaceId,root,"browser_open",{url:"file:///tmp/foo"}),/Only HTTP/);
 assert.equal((await perform(b.workspaceId,root,"browser_open",{url:"http://localhost:8123"})).result.block,88);
});
test("Tern-native agent states exclude unrelated panes and transcript content",async()=>{
 const r=await perform(b.workspaceId,root,"agents");
 assert.deepEqual(r.agents.map(a=>a.pane),[2,6]);
 assert.equal(r.agents[1].state,"working");
 assert.equal(r.agents[1].last_message,undefined);
});
test("canonical path rejects a symlink leaving the project",async()=>{
 await symlink(unrelated,path.join(root,"escape"));
 await assert.rejects(()=>perform(b.workspaceId,root,"run",{command:"pwd",cwd:"escape"}),/outside/);
});
test("no binding, wrong cwd and invalid IDs fail closed",async()=>{
 await assert.rejects(()=>perform("missing",root,"context"),/no Tern binding/);
 await assert.rejects(()=>perform(b.workspaceId,unrelated,"context"),/no longer belongs/);
 assert.equal(await readBinding("../bad"),null);
});
test("origin moved to other window; anchor follows pane id rather than focus",async()=>{
 const prior=structuredClone(fixture);
 const moved=fixture[""].sessions[0].tabs[0].blocks.shift();
 fixture["2"].sessions[0].tabs[0].blocks.push(moved);
 await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
 try { const r=await scope(b,root);assert.equal(r.anchor.window,"2");assert.equal(r.anchor.block.id,1); }
 finally { await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(prior));Object.assign(fixture,prior); }
});
test("closing the view or Ctrl-C disconnects even when the binding survives",async()=>{
  const original=structuredClone(fixture);
  const url="http://127.0.0.1:6767/h/srv_demo/workspace/wks_live";
  const live={...b,workspaceId:"wks_live",mode:"compact",surfacePane:12,url,launcherPath:"/tmp/launcher.mjs"};
  await saveBinding(live);
  fixture[""].sessions[0].tabs[0].blocks.push(p(12,root,{args:["/tmp/launcher.mjs","--surface-child",url]}));
  try {
    await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
    assert.equal((await perform(live.workspaceId,root,"connection")).connected,true);
    const block=fixture[""].sessions[0].tabs[0].blocks.find(x=>x.id===12);
    block.exited=130;block.live=false;
    await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
    assert.equal((await perform(live.workspaceId,root,"connection")).connected,false);
    assert.equal((await perform(live.workspaceId,root,"context")).neighbors.length,0);
    await assert.rejects(()=>perform(live.workspaceId,root,"run",{command:"pwd"}),/not connected/);
    fixture[""].sessions[0].tabs[0].blocks.pop();
    await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
    assert.equal((await perform(live.workspaceId,root,"connection")).status,"disconnected");
    assert.ok(await readBinding(live.workspaceId));
    assert.equal((await perform("unbound",root,"connection")).status,"unbound");
  } finally {Object.assign(fixture,original);await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(original));}
});
test("browser connection distinguishes original workspace from different route and closed pane",async()=>{
 const original=structuredClone(fixture);
 const url="http://127.0.0.1:6767/h/srv_demo/workspace/wks_browser";
 const binding={...b,workspaceId:"wks_browser",mode:"browser",surfacePane:13,url};
 await saveBinding(binding);
 const block=p(13,"",{browser:url,live:false});
 fixture[""].sessions[0].tabs[0].blocks.push(block);
 try {
  await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
  assert.equal((await perform(binding.workspaceId,root,"connection")).connected,true);
  block.browser="http://127.0.0.1:6767/h/srv_demo/workspace/other";
  await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
  assert.equal((await perform(binding.workspaceId,root,"connection")).status,"disconnected");
  fixture[""].sessions[0].tabs[0].blocks.pop();
  await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
  assert.equal((await perform(binding.workspaceId,root,"connection")).status,"disconnected");
 } finally {Object.assign(fixture,original);await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(original));}
});
test("workspace selection deepest root, duplicate ambiguity, explicit binding",()=>{
 const rows=[{workspaceId:"root",realCwd:root},{workspaceId:"child",realCwd:child},{workspaceId:"other",realCwd:similar}];
 assert.equal(chooseWorkspace(rows,child).workspaceId,"child");
 assert.throws(()=>chooseWorkspace([...rows,{workspaceId:"dup",realCwd:child}],child),/Multiple workspaces/);
 assert.equal(chooseWorkspace(rows,child,"root").workspaceId,"root");
});
test("actual Paseo plugin SDK hook attaches tools only for bound workspace",async()=>{
 let hook;contribute({addHook(name,handler){assert.equal(name,"agent.open.before");hook=handler;}});
 const req={workspaceId:b.workspaceId,cwd:root,purpose:"interactive",background:false,tools:[],capabilities:{tools:true,disabledTools:[],appendSystemPrompt:true,mcpServers:true}};
 const out=await hook({request:req});
 assert.equal(out.tools.length,9); assert.ok(out.appendSystemPrompt.length);
 const ctx={agent:{workspaceId:b.workspaceId,cwd:root},signal:new AbortController().signal};
 const result=await out.tools.find(x=>x.name==="tern_context").execute({},ctx);
 assert.equal(result.structuredContent.anchor.pane,1);
 assert.equal((await hook({request:{...req,workspaceId:"not-bound"}})).tools.length,1);
 assert.equal((await hook({request:{...req,cwd:unrelated}})).tools.length,1);
 assert.equal(await hook({request:{...req,background:true}}),undefined);
});
// The trusted SDK supplies workspace membership and daemon identity. All agents
// with the same checkout share the attachment, not merely matching names.
function sdkFor(workspaceId,folder=root,projectId="prj_demo",serverId="srv_demo") {
 return {workspaces:{ref:id=>({refresh:async()=>({id,workspaceDirectory:folder,projectId,projectRootPath:folder,background:false})})},
   hosts:{list:async()=>({self:{serverId}})}};
}
test("new workspaces in the same project folder inherit the project tools",async()=>{
 const projectBinding={...b,version:2,serverId:"srv_demo",projectId:"prj_demo",workspaceId:"wks_first"};
 await saveProjectBinding(projectBinding);
 const ctx=await resolveAgentBinding("wks_new_chat",root,sdkFor("wks_new_chat"));
 assert.equal(ctx.workspaceId,"wks_new_chat");assert.equal(ctx.launchWorkspaceId,"wks_first");
 assert.equal((await perform("wks_new_chat",root,"context",{},undefined,ctx)).anchor.pane,1);
 let hook;contribute({addHook(name,handler){hook=handler;}});
 const req={workspaceId:"wks_new_chat",cwd:root,purpose:"interactive",background:false,tools:[],capabilities:{tools:true,disabledTools:[],appendSystemPrompt:true,mcpServers:true}};
 const paseo=sdkFor("wks_new_chat");
 const out=await hook({request:req},{paseo});
 assert.equal(out.tools.length,9);
 const actual=await out.tools.find(x=>x.name==="tern_context").execute({},{agent:{workspaceId:"wks_new_chat",cwd:root},paseo,signal:new AbortController().signal});
 assert.equal(actual.structuredContent.workspaceId,"wks_new_chat");
 assert.equal(actual.structuredContent.connection.attachment,"project");
});
test("no inheritance to sibling or nested projects, wrong daemon, or mismatched project ID",async()=>{
 assert.equal(await resolveAgentBinding("wks_other",similar,sdkFor("wks_other",similar)),null);
 assert.equal(await resolveAgentBinding("wks_other",child,sdkFor("wks_other",child)),null);
 assert.equal(await resolveAgentBinding("wks_other",root,sdkFor("wks_other",root,"other_project")),null);
 assert.equal(await resolveAgentBinding("wks_other",root,sdkFor("wks_other",root,"prj_demo","other_daemon")),null);
 assert.equal(await resolveAgentBinding("wks_other",unrelated,sdkFor("wks_other")),null);
});
test("project compact attachment disconnects for every workspace when its pane closes",async()=>{
 const original=structuredClone(fixture);
 const url="http://127.0.0.1:6767/h/srv_demo/workspace/wks_first";
 const live={...b,version:2,serverId:"srv_demo",projectId:"prj_demo",workspaceId:"wks_first",mode:"compact",surfacePane:16,url,launcherPath:"/tmp/project-launcher.mjs"};
 await saveProjectBinding(live);
 const block=p(16,root,{args:["/tmp/project-launcher.mjs","--surface-child",url]});
 fixture[""].sessions[0].tabs[0].blocks.push(block);
 try {
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   for(const id of ["wks_first","wks_second","wks_new"]) {
     const binding=await resolveAgentBinding(id,root,sdkFor(id));
     assert.equal((await perform(id,root,"connection",{},undefined,binding)).connected,true);
   }
   block.exited=130;block.live=false;
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   for(const id of ["wks_first","wks_second"]) {
     const binding=await resolveAgentBinding(id,root,sdkFor(id));
     assert.equal((await perform(id,root,"connection",{},undefined,binding)).status,"disconnected");
     await assert.rejects(()=>perform(id,root,"run",{command:"pwd"},undefined,binding),/not connected/);
   }
 }finally{Object.assign(fixture,original);await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(original));}
});
test("persistent compact browser can change workspaces without disconnecting, but external navigation disconnects",async()=>{
 const original=structuredClone(fixture);
 const url="http://127.0.0.1:6767/h/srv_demo/workspace/wks_first";
 const live={...b,version:2,serverId:"srv_demo",projectId:"prj_demo",workspaceId:"wks_first",mode:"persistent",surfacePane:17,url};
 await saveProjectBinding(live);
 const block=p(17,"",{browser:url,live:false});
 fixture[""].sessions[0].tabs[0].blocks.push(block);
 try {
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   const binding=await resolveAgentBinding("wks_second",root,sdkFor("wks_second"));
   block.browser="http://127.0.0.1:6767/h/srv_demo/workspace/wks_second";
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   const context=await perform("wks_second",root,"context",{},undefined,binding);
   assert.equal(context.connection.connected,true);assert.equal(context.anchor.pane,17);
   block.browser="http://127.0.0.1:6767/h/other_daemon/workspace/wks_second";
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   assert.equal((await perform("wks_second",root,"connection",{},undefined,binding)).connected,false);
   block.browser="https://example.com/";
   await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixture));
   assert.equal((await perform("wks_second",root,"connection",{},undefined,binding)).connected,false);
 }finally{Object.assign(fixture,original);await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(original));}
});
test.after(async()=>{await rm(dir,{recursive:true,force:true});});
