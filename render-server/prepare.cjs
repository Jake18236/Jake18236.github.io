// Build-time format metadata avoids loading every historical Dex on connection.
const fs=require('node:fs'),path=require('node:path');const root=path.resolve(__dirname,'..');
if(process.argv.includes('--levels')){
 const{Dex}=require(path.join(root,'vendor/server/dist/sim'));const levels={};
 for(const f of Dex.formats.all())if(f.name&&(f.challengeShow||f.searchShow||f.tournamentShow)){const rules=Dex.formats.getRuleTable(f);levels[f.id]=rules.adjustLevel||rules.adjustLevelDown||rules.maxLevel;}
 fs.writeFileSync(path.join(root,'src/render-format-levels.json'),JSON.stringify(levels));console.log('Precomputed '+Object.keys(levels).length+' format levels');
}else{
 const file=path.join(root,'vendor/server/server/rooms.ts'),text=fs.readFileSync(file,'utf8');
 const old='const ruleTable = Dex.formats.getRuleTable(format);\n\t\t\tconst level = ruleTable.adjustLevel || ruleTable.adjustLevelDown || ruleTable.maxLevel;';
 const replacement="const level = process.env.CUSTOM_SERVER_LIGHTWEIGHT === '1' ? require('../../../../src/render-format-levels.json')[format.id] : (() => { const ruleTable = Dex.formats.getRuleTable(format); return ruleTable.adjustLevel || ruleTable.adjustLevelDown || ruleTable.maxLevel; })();";
 if(!text.includes(old))throw Error('Native format-list anchor changed');fs.writeFileSync(file,text.replace(old,replacement));
}
