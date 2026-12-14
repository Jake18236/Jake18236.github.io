const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const store=require('./lobby-store.cjs').create();
const directory=path.join(process.env.CUSTOM_SERVER_DATA_DIR||path.join(__dirname,'../Data'),'replays');
exports.install=function(Chat){
  require('./lobby-history.cjs').install();
  if(!Chat.__customReplayInstaller){
    const load=Chat.loadPlugins;
    Chat.loadPlugins=function(...args){const result=load.apply(this,args);exports.install(this);return result;};
    Chat.__customReplayInstaller=true;
  }
  if(!Chat.commands)return;
  require('./server-hacks.cjs').install(Chat);

  Chat.commands.clearroomchat=function(target,room,user){
    if(room?.roomid!=='lobby')throw new Chat.ErrorMessage('Use this command in the lobby.');
    require('./lobby-history.cjs').clear();
    room.send('|customclear|');room.add('|c|~|Chat cleared.').update();require('./lobby-history.cjs').save();
  };
  Chat.commands.clear='clearroomchat';
  Chat.commands.sharereplay=async function(target,room,user,connection){
    if(!room?.battle||!room.battle.ended)throw new Chat.ErrorMessage('Finish the battle before sharing its replay.');
    if(!user.named||!room.users[user.id])throw new Chat.ErrorMessage('Join this battle with a name before sharing its replay.');
    if(!room.websiteReplay){
      // Use the spectator channel, never either player's private requests/HP.
      const log=room.getLog(0);
      if(Buffer.byteLength(log)>2*1024*1024)throw new Chat.ErrorMessage('This replay is too large. Use Download replay instead.');
      room.websiteReplay=(async()=>{
        const id=crypto.randomBytes(18).toString('hex');
        await fs.mkdir(directory,{recursive:true});
        const replay={title:room.title,log};
        if(store)await store.putReplay(id,replay);
        await fs.writeFile(path.join(directory,id+'.json'),JSON.stringify(replay),{flag:'wx'});
        return id;
      })();
    }
    let id;
    try{id=await room.websiteReplay;}catch(error){room.websiteReplay=null;throw new Chat.ErrorMessage('Could not save the replay. You can still download it.');}
    connection.send('|queryresponse|sharereplay|'+JSON.stringify({id,room:room.roomid,durable:!!store}));
  };
  Chat.commands.savereplay=Chat.commands.sharereplay;
  Chat.commands.uploadreplay='savereplay';
};
