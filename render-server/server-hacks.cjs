exports.install=function(Chat){
 if(!Chat.commands||Chat.__customServerHacks)return;Chat.__customServerHacks=true;
 const enabled=(room,user)=>room?.websiteHackUsers?.has(user)&&room.battle?.playerTable?.[user.id];
 function player(context,room,user){if(!room?.battle||!room.battle.playerTable?.[user.id])throw new Chat.ErrorMessage('Use /hack in a battle you are playing.');return room.battle.playerTable[user.id];}
 Chat.commands.hack=function(target,room,user){
  const p=player(this,room,user);room.websiteHackUsers??=new WeakSet();
  if(room.websiteHackUsers.has(user)){room.websiteHackUsers.delete(user);void room.battle.stream.write('>customsandbox '+JSON.stringify({side:p.slot,method:'unsubscribe'}));this.sendReply('|customsandbox|'+JSON.stringify({enabled:false,side:p.slot}));this.sendReply('Sandbox commands disabled for you.');return;}
  room.websiteHackUsers.add(user);room.add('|c|~|'+user.name+' has hacked the mainframe').update();
  this.sendReply('|customsandbox|'+JSON.stringify({enabled:true,side:p.slot}));
  void room.battle.stream.write('>customsandbox '+JSON.stringify({side:p.slot,method:'subscribe'}));
  this.sendReply('Sandbox commands enabled for you. Use /set hp 50 me, /set rain, /set atk +2 opp, /set status burn opp, or /help editbattle. Type /hack again to disable.');
 };
 Chat.commands.hacks='hack';
 Chat.commands.qolhack=function(target,room,user){
  const p=player(this,room,user);if(!enabled(room,user))throw new Chat.ErrorMessage('Type /hack first to enable your sandbox commands.');
  if(typeof target!=='string'||target.length>150000||/[\r\n\x00]/.test(target))throw new Chat.ErrorMessage('Invalid battle editor request.');
  let request;try{request=JSON.parse(target);}catch{throw new Chat.ErrorMessage('Invalid battle editor request.');}
  if(!Number.isSafeInteger(request.id)||request.id<1||!['inspect','catalog','checkTeams','act'].includes(request.method))throw new Chat.ErrorMessage('Unsupported battle editor request.');
  void room.battle.stream.write('>customsandbox '+JSON.stringify({side:p.slot,id:request.id,method:request.method,args:request.args}));
 };

 const previousSet=Chat.commands.set;
 Chat.commands.set=function(target,room,user,...args){
  if(!room?.battle){if(typeof previousSet==='function')return previousSet.call(this,target,room,user,...args);throw new Chat.ErrorMessage('Use /set in a battle after typing /hack.');}
  const p=player(this,room,user);if(!enabled(room,user))throw new Chat.ErrorMessage('Type /hack first to enable your sandbox commands.');
  if(typeof target!=='string'||target.length>240||/[\r\n\x00]/.test(target))throw new Chat.ErrorMessage('Invalid sandbox command.');
  void room.battle.stream.write('>customsandbox '+JSON.stringify({side:p.slot,text:'/set '+target}));
 };
 const editbattle=Chat.commands.editbattle;
 Chat.commands.editbattle=function(target,room,user,...args){if(!enabled(room,user))return editbattle.call(this,target,room,user,...args);player(this,room,user);if(!target||target.length>500||/[\r\n\x00]/.test(target))throw new Chat.ErrorMessage('Use /help editbattle for commands.');void room.battle.stream.write('>editbattle user:'+user.name+', '+target);};
};
