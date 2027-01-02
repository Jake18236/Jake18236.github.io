const types=['Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice','Normal','Poison','Psychic','Rock','Steel','Water'];
const shift=(type,steps=1)=>{const i=types.indexOf(type);return i<0?type:types[((i+steps)%types.length+types.length)%types.length];};
const cycle=type=>shift(type);
function scripts(parent){return {gen:9,inherit:parent,init(){
 for(const id of Object.keys(this.data.Pokedex)){
  const raw=this.data.Pokedex[id];if(raw.types)this.modData('Pokedex',id).types=raw.types.map(cycle);
 }
 for(const id of Object.keys(this.data.Moves)){
  const raw=this.data.Moves[id];if(!raw.type)continue;
  const move=this.modData('Moves',id);move.type=cycle(raw.type);
  // Dynamic move callbacks produce an uncycled type (Weather Ball, Hidden
  // Power, Judgment, etc.). Translate their output once, after the callback.
  for(const event of ['onModifyType','onModifyMove'])if(['weatherball','hiddenpower','judgment','technoblast','multiattack','naturalgift','aurawheel','ragingbull','ivycudgel'].includes(id)&&typeof raw[event]==='function'){
   const original=raw[event];move[event]=function(m,...args){const before=m.type;const result=original.call(this,m,...args);if(m.type!==before)m.type=cycle(m.type);return result;};
  }
 }
 // Entry damage follows the move type, including custom Type Cycle steps.
 const rock=this.modData('Moves','stealthrock');
 rock.condition={...rock.condition,onSwitchIn(pokemon){
  if(pokemon.hasItem('heavydutyboots'))return;
  const hazard=this.dex.getActiveMove('stealthrock');hazard.type=shift(hazard.type,steps(this)-1);
  const typeMod=this.clampIntRange(pokemon.runEffectiveness(hazard),-6,6);
  this.damage(pokemon.maxhp*(2**typeMod)/8);
 }};
 // Never leave parent Species/Move objects cached during mod initialization.
 this.species.speciesCache.clear();this.moves.moveCache.clear();
}};}
const steps=battle=>Number(battle.ruleTable.valueRules.get('typecyclesteps')??1);
const hooks={
 onBegin(){this.add('rule','Type Cycle: '+steps(this));},
 onModifySpecies(species,target,source,effect){
  const n=steps(this);if(n===1||effect&&['transform','imposter'].includes(effect.id))return;
  return {...species,types:species.types.map(type=>shift(type,n-1))};
 },
 onModifyTypePriority:100,
 onModifyType(move){
  if(move.typeCycleOffsetApplied)return;
  move.typeCycleOffsetApplied=true;move.type=shift(move.type,steps(this)-1);
 },
};
const rule={name:'Type Cycle Steps',effectType:'ValidatorRule',hasValue:true,onValidateRule(value){
 if(!/^[+-]?\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('Type Cycle must be an integer, such as 2 or -1.');
 if(!/typecycle/.test(this.dex.currentMod))throw Error('Type Cycle = N requires a Type Cycle format.');
 return String(Number(value));
}};
const announce=function(pokemon){this.add('-start',pokemon,'typechange',pokemon.getTypes().join('/'),'[silent]');};
const formats=[
 {name:'[Gen 9] Type Cycle',mod:'typecycle',...hooks,searchShow:false,ruleset:['Standard AG'],desc:'Pokemon and moves advance one type alphabetically; Water wraps to Bug.',onSwitchIn:announce,onAfterMega:announce},
 {name:'[Gen 9 Champions] Type Cycle',mod:'championstypecycle',...hooks,searchShow:false,ruleset:['Standard AG'],desc:'Champions with Pokemon and moves advancing one type alphabetically.',onSwitchIn:announce,onAfterMega:announce},
];
module.exports={types,cycle,shift,scripts,formats,rule};
