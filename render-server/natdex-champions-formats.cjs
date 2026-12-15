// Add National Dex legality without changing the parent format's OM mechanics.
exports.formats=function(official,custom){
 const names=['Almost Any Ability','Balanced Hackmons','Godly Gift','Mix and Mega','STABmons','Pokebilities','Shared Power','Type Cycle'];
 return names.map(name=>{
  const base=[...official,...custom].find(f=>f.name==='[Gen 9 Champions] '+name);
  if(!base)throw Error('Missing Champions format: '+name);
  return {name:'[Gen 9 Champions] National Dex '+name,mod:name==='STABmons'?'championsnatdexstabmons':base.mod,searchShow:false,
   ruleset:[base.name,...(name==='STABmons'?['!STABmons Move Legality','OM Unobtainable Moves']:[]),'NatDex Mod'],desc:'National Dex legality with Champions '+name+' mechanics.'};
 });
};
