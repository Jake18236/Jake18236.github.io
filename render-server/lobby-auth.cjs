const fs=require('node:fs'),path=require('node:path');

// Keep configured owners across both process restarts and fresh Render deploys.
// Merge into existing room settings so adding an owner never replaces staff.
exports.prepare=function(root){
 const file=path.join(root,'vendor/server/config/chatrooms.json');
 let rooms;
 try{rooms=JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;rooms=[];}
 if(!Array.isArray(rooms))throw Error('Invalid saved chatroom settings.');
 let lobby=rooms.find(room=>room.title?.toLowerCase()==='lobby');
 if(!lobby){lobby={title:'Lobby',auth:{},autojoin:true,section:'official'};rooms.push(lobby);}
 lobby.auth={...lobby.auth,cat111ca:'#'};
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file+'.tmp',JSON.stringify(rooms),{mode:0o600});
 fs.renameSync(file+'.tmp',file);
 return rooms;
};
