const assert=require('node:assert/strict'),path=require('node:path');
const root=process.env.CUSTOM_SERVER_TEST_ROOT||'/app';
const {Battle,Dex}=require(path.join(root,'vendor/server/dist/sim'));
const {shift}=require(path.join(root,'src/type-cycle.cjs'));
for(const format of ['gen9typecycle','gen9championstypecycle','gen9championsnationaldextypecycle']){
 for(const n of [-1,0,1,2,18,20]){
  const battle=new Battle({formatid:format+'@@@Type Cycle = '+n,seed:[1,2,3,4]});
  battle.setPlayer('p1',{name:'One',team:[{species:'Charizard',ability:'Blaze',moves:['Protect']}]});
  battle.setPlayer('p2',{name:'Two',team:[{species:'Pikachu',ability:'Static',moves:['Protect']}]});battle.makeChoices('team 1','team 1');
  for(const pokemon of battle.getAllActive()){
   pokemon.side.addSideCondition('stealthrock',pokemon);
   const hp=pokemon.hp;
   const expected=Math.floor(pokemon.maxhp*(2**battle.dex.getEffectiveness(shift('Rock',n),pokemon))/8);
   battle.singleEvent('SwitchIn',battle.dex.conditions.get('stealthrock'),pokemon.side.sideConditions.stealthrock,pokemon);
   assert.equal(hp-pokemon.hp,expected,format+'/'+n+'/'+pokemon.species.name);
   pokemon.hp=pokemon.maxhp;pokemon.setItem('Heavy-Duty Boots');
   battle.singleEvent('SwitchIn',battle.dex.conditions.get('stealthrock'),pokemon.side.sideConditions.stealthrock,pokemon);
   assert.equal(pokemon.hp,pokemon.maxhp);
  }
  battle.destroy();
 }
}
assert.equal(Dex.mod('gen9').moves.get('Stealth Rock').type,'Rock');
console.log('PASS Type Cycle Stealth Rock: cycled effectiveness, signed/wrapped offsets, Boots and parent isolation');
