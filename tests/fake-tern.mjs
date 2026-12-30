#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const args=process.argv.slice(2);
const i=args.indexOf("--window");
const window=i<0?"":args[i+1];
let fixtures=JSON.parse(fs.readFileSync(process.env.TEST_TERN_FIXTURE,"utf8"));
fs.appendFileSync(process.env.TEST_TERN_CALLS,JSON.stringify(args)+"\n");
if(args[0]==="inspect"){
 if(!(window in fixtures)) {console.error("unknown window");process.exit(1);}
 console.log(JSON.stringify(fixtures[window]));
} else if(args[0]==="process") {
 const id=Number(args[1]),rows=fixtures[window]?.sessions.flatMap(s=>s.tabs.flatMap(t=>t.blocks))||[];
 const p=rows.find(b=>b.id===id);
 if(!p){console.error("pane not found");process.exit(1);}
 if(p.processError){console.error("process unavailable");process.exit(2);}
 console.log(JSON.stringify({pane:id,child:null,foreground:p.foreground??null}));
} else if(args[0]==="agents") {
 console.log(JSON.stringify(window==="2"?[{pane:6,state:"working",model:"demo",last_message:"private"}]:[{pane:2,state:"idle",model:"demo"},{pane:3,state:"waiting_input",model:"secret"}]));
} else if(args[0]==="capture") {
 if(process.env.TEST_TERN_CAPTURE_FAIL==="1"){console.error("capture failed");process.exit(2);}
 console.log("line1\nline2\npytest passed");
} else if((args[0]==="split"||(args[0]==="new"&&args[1]==="tab"))) {
 const sep=args.indexOf("--"), launch=args.slice(sep+1);
 if(typeof launch.at(-1)==="string"&&launch.at(-1).startsWith("# paseo-tern-job:")){
   const block=77+Math.max(0,...Object.values(fixtures).flatMap(x=>x.sessions.flatMap(s=>[...s.tabs.flatMap(t=>t.blocks),...(s.parked||[])].map(b=>b.id-76))));
   let tab;
   if(args[0]==="new"){
     const session=fixtures[window].sessions.find(s=>s.id===Number(args[2]));
     tab={id:100+block,name:"job",blocks:[]};session.tabs.push(tab);
   }else tab=fixtures[window].sessions.flatMap(s=>s.tabs).find(t=>t.blocks.some(b=>b.id===Number(args[1])));
   const code=process.env.TEST_TERN_JOB_EXIT,exited=code===undefined||code==="live"?null:Number(code);
   tab.blocks.push({id:block,cwd:args[args.indexOf("--cwd")+1],command:launch[0],args:launch.slice(1),live:exited===null,exited});
   fs.writeFileSync(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixtures));
   if(process.env.TEST_TERN_UNCERTAIN==="1"){console.error("launch response lost");process.exit(2);}
   console.log(JSON.stringify({session:1,tab:tab.id,block}));
 }else console.log(JSON.stringify({session:1,tab:10,block:77}));
} else if(args[0]==="park"||args[0]==="pip") {
 if(process.env["TEST_TERN_"+args[0].toUpperCase()+"_FAIL"]==="1"){console.error("no local viewer");process.exit(2);}
 for(const s of fixtures[window].sessions){
   for(const t of s.tabs){
     const block=t.blocks.find(b=>b.id===Number(args[1]));
     if(!block)continue;
     if(args[0]==="park"){s.parked.push(block);t.blocks=t.blocks.filter(b=>b!==block);}
     else block.floating=true;
   }
   s.tabs=s.tabs.filter(t=>t.blocks.length);
 }
 fs.writeFileSync(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixtures));
 console.log("placed");
} else if(args[0]==="close") {
 if(process.env.TEST_TERN_CLOSE_NOOP!=="1"){
   for(const w of Object.values(fixtures))for(const s of w.sessions){
     for(const t of s.tabs)t.blocks=t.blocks.filter(b=>b.id!==Number(args[1]));
     s.parked=s.parked.filter(b=>b.id!==Number(args[1]));
     s.tabs=s.tabs.filter(t=>t.blocks.length);
   }
   fs.writeFileSync(process.env.TEST_TERN_FIXTURE,JSON.stringify(fixtures));
 }
 console.log("closed");
} else if(args[0]==="browser") {
 const op=JSON.parse(args[1]);
 console.log(JSON.stringify({ok:op.op==="open"?{block:88}:{url:"http://localhost:3000/",nodes:[{ref:"e1",text:"Demo"}]}}));
} else if(args[0]==="plugin"&&args[1]==="dir"&&process.env.TEST_TERN_PLUGIN_DIR){
 console.log(JSON.stringify({dir:process.env.TEST_TERN_PLUGIN_DIR}));
} else if(args[0]==="plugin"&&args[1]==="reload"&&process.env.TEST_TERN_PLUGIN_DIR){console.log("reloaded");
} else if(args[0]==="focus") {console.log("focused");}
else{console.error("unexpected call");process.exit(2);}
