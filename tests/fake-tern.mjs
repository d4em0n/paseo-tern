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
} else if(args[0]==="agents") {
 console.log(JSON.stringify(window==="2"?[{pane:6,state:"working",model:"demo",last_message:"private"}]:[{pane:2,state:"idle",model:"demo"},{pane:3,state:"waiting_input",model:"secret"}]));
} else if(args[0]==="capture") {
 console.log("line1\nline2\npytest passed");
} else if(args[0]==="split") {
 console.log(JSON.stringify({session:1,tab:10,block:77}));
} else if(args[0]==="browser") {
 const op=JSON.parse(args[1]);
 console.log(JSON.stringify({ok:op.op==="open"?{block:88}:{url:"http://localhost:3000/",nodes:[{ref:"e1",text:"Demo"}]}}));
} else if(args[0]==="plugin"&&args[1]==="dir"&&process.env.TEST_TERN_PLUGIN_DIR){
 console.log(JSON.stringify({dir:process.env.TEST_TERN_PLUGIN_DIR}));
} else if(args[0]==="plugin"&&args[1]==="reload"&&process.env.TEST_TERN_PLUGIN_DIR){console.log("reloaded");
} else if(args[0]==="focus") {console.log("focused");}
else{console.error("unexpected call");process.exit(2);}
