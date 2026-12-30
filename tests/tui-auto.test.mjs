import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,copyFile,chmod} from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import contribute from '../plugin/index.server.ts';
import {resolveAgentBinding,perform,saveProjectBinding,readProjectBinding,sweepJobs} from '../plugin/server/bridge.mjs';
if(process.platform!=='linux'){
 test('Linux TUI foreground discovery',{skip:true},()=>{});
}else{
const dir=await mkdtemp('/tmp/paseo-tui-auto-test-');
const root=path.join(dir,'project'),other=path.join(dir,'project-other'),nested=path.join(root,'nested');
for(const p of [root,other,nested])await mkdir(p,{recursive:true});
const fixtureHome=path.join(dir,'home'),instance=path.join(fixtureHome,'.paseo'),fixtureExe=path.join(dir,'paseo-tui');
await mkdir(instance,{recursive:true});await writeFile(path.join(instance,'server-id'),'srv_demo\n');
await copyFile('/bin/sleep',fixtureExe);await chmod(fixtureExe,0o755);
const children=new Map();
const fake=fileURLToPath(new URL('./fake-tern.mjs',import.meta.url));
Object.assign(process.env,{PASEO_TERN_STATE_DIR:path.join(dir,'bindings'),PASEO_TERN_EXECUTABLE:fake,TEST_TERN_FIXTURE:path.join(dir,'fixture.json'),TEST_TERN_CALLS:path.join(dir,'calls')});
await writeFile(process.env.TEST_TERN_CALLS,'');
const front=(label,cwd=root,argv=['/usr/local/bin/paseo-tui'],name='paseo-tui',env={})=>{
 if(!children.has(label))children.set(label,spawn(fixtureExe,['60'],{cwd,env:{HOME:fixtureHome,...env},stdio:'ignore'}));
 return {pid:children.get(label).pid,cwd,argv,name};
};
const block=(id,cwd=root,extra={})=>({id,cwd,program:'/bin/zsh',title:'paseo-tui',live:true,exited:null,...extra});
const view=(blocks,window='')=>({sessions:[{id:1,tabs:[{id:10,blocks}],parked:[]}],clients:[{window:'',controls:true},{window:'2',controls:true}],detached:[]});
let fixtures;
async function set(a=[],b=[]){fixtures={'':view(a),'2':view(b,'2')};await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixtures));}
async function edit(id,fn){fixtures=JSON.parse(await readFile(process.env.TEST_TERN_FIXTURE,'utf8'));for(const v of Object.values(fixtures))for(const s of v.sessions)for(const t of s.tabs)for(const p of t.blocks)if(p.id===id)fn(p);await writeFile(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixtures));}
const sdk=(workspaceId,folder=root,opts={})=>({workspaces:{ref:id=>({refresh:async()=>({id,workspaceDirectory:folder,projectId:opts.projectId??'prj_demo',background:!!opts.background,untrusted:!!opts.untrusted})})},hosts:{list:async()=>({self:{serverId:opts.serverId??'srv_demo'}})}});
const bind=(id='wks_one',folder=root,opts={})=>resolveAgentBinding(id,folder,sdk(id,folder,opts));
const status=b=>perform(b.workspaceId,b.root,'connection',{},undefined,b);
test('shell title alone, stale args, explicit remote, nested cwd, and non-TUI foreground never attach',async()=>{
 await set([block(1,root,{foreground:front(44,root,['zsh'],'zsh')}),block(2,root,{foreground:front(45,root,['paseo-tui','--host','other:6767'])}),block(3,root,{foreground:front(46,nested)}),block(4,root,{foreground:front(47,root,['paseo-tui','--home=/tmp/other'])}),block(5,root,{foreground:front(48,root,['echo','paseo-tui'],'echo')}),block(6,root,{foreground:front(49),hibernated:true}),block(7,root,{foreground:front(50,root,['paseo-tui'],'paseo-tui',{PASEO_HOST:'other:6767'})})]);
 assert.equal(await bind(),null);
});
test('actual foreground TUI in remote viewer window attaches exact folder automatically, across workspaces',async()=>{
 await set([block(1,root,{foreground:front(51,root,['zsh'],'zsh')}),block(2,other,{foreground:front(52,other)})],[block(3,root,{foreground:front(53)}),block(4,nested,{foreground:front(54,nested)})]);
 const a=await bind();assert.equal(a.mode,'tui');assert.equal(a.anchorPane,3);assert.equal(a.window,'2');assert.equal(a.tuiPid,children.get(53).pid);
 const b=await bind('wks_two');assert.equal(b.anchorPane,3);assert.equal(b.workspaceId,'wks_two');assert.equal((await status(b)).connected,true);
 assert.equal((await perform('wks_two',root,'context',{},undefined,b)).anchor.pane,3);
 let hook;const dispose=contribute({addHook(name,handler){hook=handler;}});
 try{const paseo=sdk('wks_two'),request={workspaceId:'wks_two',cwd:root,purpose:'interactive',background:false,tools:[],capabilities:{tools:true,disabledTools:[],appendSystemPrompt:true}};
 const out=await hook({request},{paseo});assert.equal(out.tools.length,9);
 const result=await out.tools.find(t=>t.name==='tern_connection_status').execute({},{agent:{workspaceId:'wks_two',cwd:root},paseo,signal:new AbortController().signal});
 assert.equal(result.structuredContent.connected,true);
 }finally{dispose();}
 assert.equal(await bind('wks_untrusted',root,{untrusted:true}),null);
 assert.equal(await bind('wks_background',root,{background:true}),null);
 assert.equal(await bind('wks_wrong',root,{projectId:'prj_wrong'}),null);
 assert.equal(await bind('wks_foreign',root,{serverId:'srv_other'}),null);
 assert.notEqual((await bind('wks_other',other)).anchorPane,b.anchorPane);
});
test('two views remain stable across focus changes; quit disconnects or rebinds to remaining TUI',async()=>{
 await set([block(1,root,{foreground:front(60),focused:true})],[block(3,root,{foreground:front(53),focused:false})]);
 const a=await bind();assert.equal(a.anchorPane,3);
 await edit(3,p=>p.foreground=front(70,root,['zsh'],'zsh'));
 assert.equal((await status(a)).connected,false);
 const b=await bind();assert.equal(b.anchorPane,1);
 await edit(1,p=>p.foreground=front(72,root,['zsh'],'zsh'));
 const c=await bind();assert.equal((await status(c)).status,'disconnected');
 await assert.rejects(()=>perform('wks_one',root,'run',{command:'echo ignored'},undefined,c),/not connected/);
});
test('reopening in same pane with new PID reconnects without changing explicit WebUI state',async()=>{
 const manual={version:2,serverId:'srv_demo',projectId:'prj_demo',workspaceId:'wks_manual',root,anchorPane:99,window:'',tern:fake,mode:'bind-only'};
 await saveProjectBinding(manual);
 await set([block(1,root,{foreground:front(80)})]);
 const a=await bind();assert.equal(a.mode,'tui');assert.equal(a.tuiPid,children.get(80).pid);
 assert.deepEqual(await readProjectBinding('srv_demo',root),manual);
 await edit(1,p=>p.foreground=front(81));assert.equal((await status(a)).connected,false);
 const b=await bind();assert.equal(b.tuiPid,children.get(81).pid);assert.equal((await status(b)).connected,true);
 await edit(1,p=>p.processError=true);assert.equal((await status(b)).status,'unknown');
 assert.equal((await bind()).mode,'bind-only');
});
test('TUI-owned visible job can be archived and closed by existing sweeper',async()=>{
 await set([block(1,root,{foreground:front(90)})]);
 const b=await bind();assert.equal(b.mode,'tui');
 process.env.TEST_TERN_JOB_EXIT='live';const j=await perform(b.workspaceId,root,'run',{command:'echo test'},undefined,b);delete process.env.TEST_TERN_JOB_EXIT;
 assert.equal(j.status,'running');
 await edit(j.pane,p=>{p.live=false;p.exited=0});
 // User quits the TUI meanwhile: existing tagged job remains eligible for cleanup.
 await edit(1,p=>p.foreground=null);
 await sweepJobs();
 const c=await perform(b.workspaceId,root,'read',{jobId:j.jobId},undefined,b);assert.equal(c.archived,true);assert.match(c.output,/pytest passed/);
 assert.equal((await status(b)).connected,false);
});
test('discovery off returns only explicit binding, never a stored auto connection',async()=>{
 process.env.PASEO_TERN_AUTO_TUI='0';try{await set([block(1,root,{foreground:front(100)})]);assert.equal((await bind()).mode,'bind-only');}finally{delete process.env.PASEO_TERN_AUTO_TUI;}
});
test.after(async()=>{for(const p of children.values())p.kill();await rm(dir,{recursive:true,force:true});});
}
