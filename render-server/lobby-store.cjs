const crypto=require('node:crypto');
const publicLine=line=>typeof line==='string'&&line.length<30000&&/^\|(?:c:|c|html|raw|uhtml|uhtmlchange)\|/.test(line);
const INIT="local v=redis.call('GET',KEYS[1]);if not v then redis.call('SET',KEYS[1],ARGV[1]);v=ARGV[1] end;return v";
const APPEND="local v=redis.call('GET',KEYS[1]);if not v then return redis.error_reply('Lobby snapshot missing') end;local d=cjson.decode(v);if d.epoch~=ARGV[1] then return 0 end;local seen={};for _,e in ipairs(d.entries) do seen[e.id]=true end;for _,e in ipairs(cjson.decode(ARGV[2])) do if not seen[e.id] then table.insert(d.entries,e);seen[e.id]=true end end;while #d.entries>500 do table.remove(d.entries,1) end;redis.call('SET',KEYS[1],cjson.encode(d));return 1";
const CLEAR="redis.call('SET',KEYS[1],ARGV[1]);return 1";
exports.publicLine=publicLine;
exports.create=function(options={}){
 const url=options.url||process.env.UPSTASH_REDIS_REST_URL,token=options.token||process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!url&&!token)return null;
 if(!url||!token)throw Error('Both Upstash lobby storage settings are required.');
 const endpoint=new URL(url);if(endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.upstash.io')||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error('Invalid lobby storage endpoint.');
 const key=options.key||process.env.CUSTOM_SERVER_LOBBY_KEY||'custom-server:lobby:v1',fetcher=options.fetch||fetch;
 let epoch=options.epoch||null,queue=[],working=null,retry=null,delay=1000,closed=false,lastWarning=0;
 const empty=()=>({schema:1,epoch:crypto.randomUUID(),entries:[]});
 async function command(args){const response=await fetcher(endpoint.origin,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('Lobby storage request failed ('+response.status+').');const data=await response.json();if(data.error)throw Error('Lobby storage command failed.');return data.result;}
 async function load(){const value=JSON.parse(await command(['EVAL',INIT,'1',key,JSON.stringify(empty())]));if(value.schema!==1||typeof value.epoch!=='string'||!Array.isArray(value.entries))throw Error('Invalid saved lobby history.');epoch=value.epoch;return{schema:1,cloudEpoch:epoch,lines:value.entries.map(e=>e.line).filter(publicLine).slice(-500)};}
 async function pump(){
  if(working||retry||!queue.length||closed)return working;
  working=(async()=>{try{if(!epoch)await load();while(queue.length){const op=queue[0];op.sending=true;if(op.type==='clear')await command(['EVAL',CLEAR,'1',key,JSON.stringify({schema:1,epoch:op.epoch,entries:[]})]);else await command(['EVAL',APPEND,'1',key,op.epoch||epoch,JSON.stringify(op.entries)]);if(queue[0]===op)queue.shift();delay=1000;}}
   catch{if(Date.now()-lastWarning>30000){lastWarning=Date.now();console.error('Lobby cloud save unavailable; retrying. Local history is retained.');}if(!closed){retry=setTimeout(()=>{retry=null;pump();},delay);retry.unref?.();delay=Math.min(delay*2,30000);}}
   finally{working=null;}})();return working;
 }
 return{
  load,
  async putReplay(id,replay){
   if(!/^[a-f0-9]{36}$/.test(id)||typeof replay?.title!=='string'||typeof replay?.log!=='string'||Buffer.byteLength(replay.log)>2*1024*1024)throw Error('Invalid replay.');
   const result=await command(['SET','custom-server:replay:v1:'+id,JSON.stringify(replay),'NX']);if(result!=='OK')throw Error('Replay could not be saved.');
  },
  async getReplay(id){
   if(!/^[a-f0-9]{36}$/.test(id))return null;const raw=await command(['GET','custom-server:replay:v1:'+id]);if(!raw)return null;
   const replay=JSON.parse(raw);if(typeof replay?.title!=='string'||typeof replay?.log!=='string')throw Error('Invalid stored replay.');return replay;
  },
  setEpoch(value){epoch=value;},
  append(line){if(!publicLine(line))return;let op=queue.at(-1);if(!op||op.type!=='append'||op.epoch!==epoch||op.sending){op={type:'append',epoch,entries:[]};queue.push(op);}op.entries.push({id:crypto.randomUUID(),line});if(op.entries.length>500)op.entries.splice(0,op.entries.length-500);pump();},
  clear(){epoch=crypto.randomUUID();queue=[{type:'clear',epoch}];clearTimeout(retry);retry=null;pump();return epoch;},
  async drain(timeout=5000){const deadline=Date.now()+timeout;while((queue.length||working)&&Date.now()<deadline){clearTimeout(retry);retry=null;await Promise.race([pump()||Promise.resolve(),new Promise(r=>setTimeout(r,Math.min(100,Math.max(1,deadline-Date.now()))))]);if(queue.length)await new Promise(r=>setTimeout(r,30));}return !queue.length&&!working;},
  close(){closed=true;clearTimeout(retry);},
  get pending(){return queue.length;}
 };
};
