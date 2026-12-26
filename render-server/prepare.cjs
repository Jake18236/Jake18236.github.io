// Build-time format metadata avoids loading every historical Dex on connection.
const fs=require('node:fs'),path=require('node:path');const root=path.resolve(__dirname,'..');
if(process.argv.includes('--levels')){
 const{Dex}=require(path.join(root,'vendor/server/dist/sim'));const levels={};
 for(const f of Dex.formats.all())if(f.name&&(f.challengeShow||f.searchShow||f.tournamentShow)){const rules=Dex.formats.getRuleTable(f);levels[f.id]=rules.adjustLevel||rules.adjustLevelDown||rules.maxLevel;}
 fs.writeFileSync(path.join(root,'src/render-format-levels.json'),JSON.stringify(levels));console.log('Precomputed '+Object.keys(levels).length+' format levels');
}else{
 const tournamentFile=path.join(root,'vendor/server/server/tournaments/index.ts');
 const tournamentSource=fs.readFileSync(tournamentFile,'utf8');
 if(!tournamentSource.includes('if (!Config.noipchecks && !Config.noguestsecurity) {')){
  if(tournamentSource.split('if (!Config.noipchecks) {').length!==3)throw Error('Tournament guest-entry anchors changed');
  fs.writeFileSync(tournamentFile,tournamentSource.replaceAll('if (!Config.noipchecks) {','if (!Config.noipchecks && !Config.noguestsecurity) {'));
 }
 const users=path.join(root,'vendor/server/server/users.ts');
 const previous="\t\t\tif (Users.isTrusted(userid)) {";
 const updated="\t\t\tif (Users.isTrusted(userid) && !require('../../../../src/lobby-auth.cjs').canUseGuestName(userid)) {";
 let userSource=fs.readFileSync(users,'utf8');
 if(!userSource.includes(updated)){if(!userSource.includes(previous))throw Error('Guest owner login anchor changed');fs.writeFileSync(users,userSource.replace(previous,updated));}
 const custom=path.join(root,'vendor/server/config/custom-formats.ts');
 const entry="require('../../../../src/champions-sharedpower.cjs').format(require('./formats').Formats.find((f:any)=>f.name==='[Gen 9] Shared Power'))";
 let formats=fs.readFileSync(custom,'utf8');if(!formats.includes('champions-sharedpower.cjs'))formats=formats.replace('Formats.push(...require', 'Formats.push('+entry+'); Formats.push(...require');fs.writeFileSync(custom,formats);
 fs.cpSync(path.join(root,'src/champions-sharedpower'),path.join(root,'vendor/server/data/mods/championssharedpower'),{recursive:true});
 const file=path.join(root,'vendor/server/server/rooms.ts'),text=fs.readFileSync(file,'utf8');
 const old='const ruleTable = Dex.formats.getRuleTable(format);\n\t\t\tconst level = ruleTable.adjustLevel || ruleTable.adjustLevelDown || ruleTable.maxLevel;';
 const replacement="const level = process.env.CUSTOM_SERVER_LIGHTWEIGHT === '1' ? require('../../../../src/render-format-levels.json')[format.id] : (() => { const ruleTable = Dex.formats.getRuleTable(format); return ruleTable.adjustLevel || ruleTable.adjustLevelDown || ruleTable.maxLevel; })();";
 if(!text.includes(old))throw Error('Native format-list anchor changed');fs.writeFileSync(file,text.replace(old,replacement));
}
