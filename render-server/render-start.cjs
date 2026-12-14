const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
fs.copyFileSync(path.join(root,'src/server-config.cjs'),path.join(root,'vendor/server/config/config.js'));
fs.writeFileSync(path.join(root,'vendor/server/config/chatrooms.json'),JSON.stringify([{title:'Lobby',auth:{},autojoin:true,section:'official'}]));
for(const dir of ['Data','vendor/server/logs','vendor/server/config/chat-plugins'])fs.mkdirSync(path.join(root,dir),{recursive:true});
async function start(){
const store=process.env.CUSTOM_SERVER_PERSIST_CHAT==='1'?require('../src/lobby-store.cjs').create():null;
if(store){const saved=await store.load();fs.writeFileSync(path.join(root,'Data/lobby-history.json'),JSON.stringify(saved),{mode:0o600});store.close();}
const child=spawn(process.execPath,['pokemon-showdown','start','--skip-build'],{cwd:path.join(root,'vendor/server'),env:process.env,stdio:'inherit'});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('exit',code=>process.exit(code??1));

}
start().catch(()=>{console.error("Could not restore saved lobby history; refusing to overwrite it with an empty snapshot.");process.exitCode=1;});
