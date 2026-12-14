const fs=require('node:fs'),path=require('node:path');
const file=path.join(process.env.CUSTOM_SERVER_DATA_DIR||path.join(__dirname,'../Data'),'lobby-history.json');
const backup=file+'.previous';
const storeModule=require('./lobby-store.cjs'),store=process.env.CUSTOM_SERVER_PERSIST_CHAT==='1'?storeModule.create():null;let cloudEpoch=null;
let installed=false,timer=null,current=null,history=[];
const publicLine=line=>typeof line==='string'&&line.length<30000&&/^\|(?:c:|c|html|raw|uhtml|uhtmlchange)\|/.test(line);
function write(target,data){fs.writeFileSync(target+'.tmp',data,{mode:0o600});fs.renameSync(target+'.tmp',target);}
function save(){clearTimeout(timer);timer=null;if(!current)return;try{
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const data=JSON.stringify({schema:1,lines:history,...(cloudEpoch?{cloudEpoch}:{})});
 // A previous valid snapshot also survives an interrupted/corrupt write.
 if(fs.existsSync(file)){const previous=fs.readFileSync(file,'utf8');try{const parsed=JSON.parse(previous);if(parsed.schema===1&&Array.isArray(parsed.lines))write(backup,previous);}catch{}}
 write(file,data);
 }catch(error){console.error('Could not save lobby history:',error.code||'write failed');}}
exports.save=save;
exports.clear=function(){if(store)cloudEpoch=store.clear();history=[];if(current){current.log=[];current.broadcastBuffer=[];current.visibleMessageCount=0;}save();try{write(backup,JSON.stringify({schema:1,lines:[]}));}catch{}};
exports.install=function(){
 if(installed)return;const room=global.Rooms?.get('lobby');if(!room?.log)return;installed=true;current=room.log;
 let restored=false;
 for(const candidate of [file,backup]){try{const saved=JSON.parse(fs.readFileSync(candidate,'utf8'));if(saved.schema!==1||!Array.isArray(saved.lines))continue;history=saved.lines.filter(publicLine).slice(-500);cloudEpoch=saved.cloudEpoch||null;if(store&&cloudEpoch)store.setEpoch(cloudEpoch);restored=true;break;}catch(error){if(error.code!=='ENOENT')console.error('Lobby history snapshot could not be read:',path.basename(candidate));}}
 if(!restored)history=current.log.filter(publicLine).slice(-500);
 current.log=history.slice();current.visibleMessageCount=history.length;
 const add=current.add;current.add=function(...args){const result=add.apply(this,args);const line=current.log.at(-1);if(publicLine(line)){if(store)store.append(line);history.push(line);if(history.length>500)history.splice(0,history.length-500);clearTimeout(timer);timer=setTimeout(save,150);timer.unref();}return result;};
 // Restore from the independent archive on every join, rather than exposing
 // only the 100-line buffer that Showdown periodically truncates.
 const scrollback=current.getScrollback;if(scrollback)current.getScrollback=function(...args){const live=this.log;try{this.log=history.slice();return scrollback.apply(this,args);}finally{this.log=live;}};
 process.once('exit',save);
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,async()=>{save();if(store)await store.drain(5000);process.exit(0);});
};
