exports.format=function(base){
 return {...base,name:'[Gen 9 Champions] Shared Power',mod:'championssharedpower',searchShow:false,
  ruleset:base.ruleset.filter(rule=>!['Evasion Abilities Clause','Evasion Items Clause','Sleep Moves Clause'].includes(rule)),banlist:base.banlist.slice(),unbanlist:base.unbanlist.slice(),restricted:base.restricted.slice(),
  getSharedPower(pokemon){
   const shared=new Set();
   for(const ally of pokemon.side.pokemon){
    if(pokemon.battle.ruleTable.isRestricted('ability:'+ally.baseAbility))continue;
    if(ally.previouslySwitchedIn>0)shared.add(ally.baseAbility);
   }
   shared.delete(pokemon.baseAbility);return shared;
  }};
};
