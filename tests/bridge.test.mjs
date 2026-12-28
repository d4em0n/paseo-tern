import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {saveBinding,readBinding,perform,inside,scope,ternArgs,saveProjectBinding,resolveAgentBinding} from "../plugin/server/bridge.mjs";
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
 const r=await perform(b.workspaceId,root,"run",{command:"echo test",cwd:"backend"});
 assert.equal(r.created.block,77);
 const calls=(await readFile(process.env.TEST_TERN_CALLS,"utf8")).trim().split("\n").map(JSON.parse);
 const split=calls.findLast(x=>x[0]==="split");
 assert.deepEqual(split,["split","1","down","--cwd",child,"--keep-open","--json","--window","","--","/bin/sh","-lc","echo test"]);
 await assert.rejects(()=>perform(b.workspaceId,root,"run",{command:"pwd",cwd:"../private"}),/outside/);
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
 assert.equal(out.tools.length,8); assert.ok(out.appendSystemPrompt.length);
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
 assert.equal(out.tools.length,8);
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
