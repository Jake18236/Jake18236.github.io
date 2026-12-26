// Reuse the browser sandbox parser and mechanics against the native server battle.
const path=require('node:path');
const load=name=>require(path.join(__dirname,'../vendor/server/dist',name.replace(/^\/ps\//,'')));
const {BattleStream}=load('/ps/sim/battle-stream');
const {extractChannelMessages}=load('/ps/sim/battle');
const {Dex}=load('/ps/sim/dex');
const {Teams}=load('/ps/sim/teams');
const {TeamValidator}=load('/ps/sim/team-validator');
const toID=Dex.toID;
let session=null,requestSerial=0;
// Intercept only actual simulator draws. Fixed outcomes and immunities stay fixed.
// Hooks belong to this Battle instance; no prototypes or shared Dex are changed.
function installRng(battle, owner) {
    const random = battle.random;
    const chance = battle.randomChance;
    // Identify draws by the simulator operation, not browser-specific stack text.
    // These wrappers belong only to this battle's actions instance.
    let operation='',secondaryIndex=-1,secondaryCount=0,secondaryTarget='',secondaryTargets=[],damageTarget=null;
    for(const name of ['randomizer','secondaries','hitStepAccuracy','getDamage']) {
        const target=name==='randomizer'?battle:battle.actions;
        const original=target[name];
        if(typeof original!=='function')continue;
        target[name]=function(...args) {
            const previous=operation,prevIndex=secondaryIndex,prevCount=secondaryCount,prevTarget=secondaryTarget,prevTargets=secondaryTargets,prevDamage=damageTarget;operation=name;if(name==='getDamage')damageTarget=args[1];if(name==='secondaries'){secondaryIndex=-1;secondaryCount=args[3]?.secondaries?.length||1;secondaryTargets=(args[0]||[]).filter(Boolean);secondaryTarget='';}
            try{return original.apply(this,args);}finally{operation=previous;secondaryIndex=prevIndex;secondaryCount=prevCount;secondaryTarget=prevTarget;secondaryTargets=prevTargets;damageTarget=prevDamage;}
        };
    }
    const runEvent=battle.runEvent;
    battle.runEvent=function(name,target,...args){const value=runEvent.call(this,name,target,...args);if(operation==='secondaries'&&name==='ModifySecondaries'){secondaryTarget=target;secondaryIndex=-1;secondaryCount=value?.length||1;}return value;};
    const key=p=>p?.getSlot?.()||'';
    function rule(kind) {
        const source = battle.activePokemon;
        const move = battle.activeMove;
        const recipient=kind==='secondary'?secondaryTarget:kind==='accuracy'?battle.activeTarget:damageTarget;
        const matches=owner.rules.filter(r=>(r.persistent||r.turn===battle.turn) && r.kind===kind && r.side===source?.side?.id && (!r.move || r.move===move?.id) && (!r.pokemon || r.pokemon===toID(source?.name)) && (kind!=='secondary'||r.effect===undefined||r.effect===secondaryIndex%secondaryCount) && (!r.target||r.target===toID(key(recipient))||r.target===recipient?.side?.id||r.target===toID(recipient?.side?.id+':'+recipient?.name)));
        return matches.find(r=>!r.persistent)||matches[matches.length-1];
    }
    const speedSort=battle.speedSort;
    battle.speedSort=function(list,comparator=this.comparePriority) {
        return speedSort.call(this,list,(a,b)=>{
            const natural=comparator(a,b);if(natural)return natural;
            const pa=a.pokemon||a,pb=b.pokemon||b;
            const candidates=owner.rules.filter(r=>(r.persistent||r.turn===battle.turn) && r.kind==='speed' && [pa.side?.id,pb.side?.id].includes(r.side) && (!r.pokemon || [toID(pa.name),toID(pb.name)].includes(r.pokemon)));
            const selected=candidates.slice().reverse().find(rule=>!rule.persistent)||candidates[candidates.length-1];
            if(!selected || pa.side?.id===pb.side?.id)return 0;
            selected.applied++;
            const winner=selected.value?selected.side:pa.side?.id===selected.side?pb.side?.id:pa.side?.id;return pa.side?.id===winner?-1:1;
        });
    };
    const loop=battle.actions.hitStepMoveHitLoop;
    battle.actions.hitStepMoveHitLoop=function(targets,pokemon,move) {
        const selected=rule('hits'),range=move.multihit;
        // Preserve Skill Link and Loaded Dice guarantees.
        if(!selected || !Array.isArray(range) || pokemon.hasAbility('skilllink') || (pokemon.hasItem('loadeddice') && selected.value<4))return loop.apply(this,arguments);
        if(selected.value<range[0] || selected.value>range[1])return loop.apply(this,arguments);
        const prior=move.multihit;move.multihit=selected.value;selected.applied++;
        try{return loop.call(this,targets,pokemon,move);}finally{move.multihit=prior;}
    };
    battle.random = function(...args) {
        const natural = random.apply(this,args);
        if (!owner.rules.some(r=>(r.persistent||r.turn===battle.turn))) return natural;
        if (args.length===1 && args[0]===16 && operation==='randomizer') {
            const selected = rule('roll');
            if (selected) {selected.applied++;return selected.value;}
        }
        if (args.length===1 && args[0]===100 && operation==='secondaries') {
            secondaryIndex++;const selected = rule('secondary');
            if (selected) {selected.applied++;return selected.value ? 0 : 99;}
        }
        return natural;
    };
    battle.randomChance = function(n,d) {
        const natural = chance.call(this,n,d);
        const confusionPokemon=this.effect?.id==='confusion'&&this.event?.id==='BeforeMove'?this.event.target:null;
        if(confusionPokemon){const selected=owner.rules.filter(r=>(r.persistent||r.turn===battle.turn)&&r.kind==='confusion'&&r.side===confusionPokemon.side.id&&(!r.pokemon||r.pokemon===toID(confusionPokemon.name))).at(-1);if(selected){selected.applied++;return selected.value;}}
        if (n<=0 || (n>=d && operation!=='hitStepAccuracy') || !owner.rules.some(r=>(r.persistent||r.turn===battle.turn))) return natural;
        const selected = operation==='hitStepAccuracy' ? rule('accuracy') : operation==='getDamage' ? rule('crit') : null;
        if (!selected) return natural;
        selected.applied++;
        return selected.value;
    };
}

function singleLine(value, label, max) {
    if (typeof value!=='string' || !value.length || value.length>max || /[\r\n\x00]/.test(value)) throw new Error('Invalid '+label+'.');
    return value;
}
function newSession() {
    const s={autoEdits:[],stream:new BattleStream({keepAlive:true,noCatch:true}),requests:{p1:null,p2:null},frames:{p1:[],p2:[]},rqid:0,history:[],rules:[],ended:false};
    s.stream.push = chunk => {
        const [type,...lines]=chunk.split('\n');
        if (type==='update') {
            const channels=extractChannelMessages(lines.join('\n'),[1,2]);
            for(const side of ['p1','p2']) s.frames[side].push(...channels[side==='p1'?1:2]);
        } else if (type==='sideupdate') {
            const side=lines.shift();
            if (!['p1','p2'].includes(side)) return;
            const body=lines.join('\n');
            if (body.startsWith('|request|')) {
                const request=JSON.parse(body.slice(9));
                request.rqid=++requestSerial;
                if(session?.stream?.battle?.[side])for(const mon of session.stream.battle[side].pokemon)mon.qolTeamSlot??=mon.position;
                s.requests[side]=request;
                s.frames[side].push('|request|'+JSON.stringify(request));
            } else s.frames[side].push(...lines);
        } else if (type==='end') s.ended=true;
        else if (type==='error') throw new Error(lines.join('\n'));
    };
    return s;
}
function current() {if (!session) throw new Error('No local battle is open.');return session;}
function requestIds(s){return Object.fromEntries(Object.entries(s.requests).map(([side,r])=>[side,r?.rqid]));}
function restoreRequestIds(ids){for(const [side,id]of Object.entries(ids))if(session.requests[side])session.requests[side].rqid=id;}
function result(s) {
    const requests={};
    for(const side of ['p1','p2']) {
        const request=s.requests[side];
        requests[side]=request && s.stream.battle[side]?.isChoiceDone() ? {wait:true,side:request.side,rqid:request.rqid} : request;
    }
    const timeline=s.timeline||{history:s.history,checkpoints:s.checkpoints};
    const canUndo={};for(const side of ['p1','p2'])canUndo[side]=!s.ended&&!!s.requests[side]&&!s.requests[side].wait&&s.stream.battle[side].isChoiceDone();
    const response={canUndo,frames:s.frames,requests,ended:s.ended,turn:s.stream.battle.turn,rules:s.rules.map(r=>({...r})),history:s.history,cursor:s.history.length,total:(s.journal||s.timeline?.history||s.history).length,sandbox:inspectSandbox(s),turns:[...timeline.checkpoints.keys()],latestTurn:Math.max(...timeline.checkpoints.keys())};
    s.frames={p1:[],p2:[]};
    return response;
}
function addRule(s, spec) {
    if (s.stream.battle.gen<3) throw new Error('RNG overrides currently support Gen 3 and later. This older-generation battle can still be played normally.');
    if (!spec || !['p1','p2'].includes(spec.side) || !['roll','crit','accuracy','secondary','speed','hits','confusion'].includes(spec.kind)) throw new Error('Invalid RNG rule.');
    if (spec.kind==='roll' ? !Number.isInteger(spec.value)||spec.value<0||spec.value>15 : spec.kind==='hits' ? !Number.isInteger(spec.value)||spec.value<1||spec.value>10 : typeof spec.value!=='boolean') throw new Error('Invalid RNG outcome.');
    const move=toID(spec.move);
    if (move && !s.stream.battle.dex.moves.get(move).exists) throw new Error('Unknown move: '+spec.move);
    const pokemon=toID(spec.pokemon);
    s.rules=s.rules.filter(r=>!((!!r.persistent===!!spec.persistent)&&r.side===spec.side && r.move===move && r.kind===spec.kind && (r.pokemon||'')===pokemon && r.effect===spec.effect && (r.target||'')===toID(spec.target)));
    if(spec.effect!==undefined)number(spec.effect,0,23,'Secondary effect');
    s.rules.push({persistent:!!spec.persistent,effect:spec.effect,target:toID(spec.target),side:spec.side,move,pokemon,kind:spec.kind,value:spec.value,turn:s.stream.battle.turn,applied:0});
}
async function action(s, entry, restoring=false) {
    const battle=s.stream.battle;
    // Editing after a seek creates a new future. Navigation alone retains it.
    if(entry.type==='autosettings'){s.autoEdits=clone(entry.edits);s.rules=s.rules.filter(r=>!r.persistent).concat(clone(entry.rules));for(const rule of s.autoEdits)applyAutomaticEdit(s,rule);refreshEditedRequests(s);battle.sendUpdates();}else if (entry.type==='edit') {await sandboxEdit(s,entry);refreshEditedRequests(s);} else if(entry.type==='reroll') {battle.prng=new PRNG(entry.seed);note(battle,'RNG rerolled');battle.sendUpdates();} else if (entry.type==='rng') {
        if (entry.rule===null){s.rules=[];note(battle,'RNG overrides cleared.');}else{addRule(s,entry.rule);const r=entry.rule,move=r.move?battle.dex.moves.get(r.move).name:'',name=r.pokemon||'active Pokémon';let outcome=r.kind==='roll'?(100-r.value)+'%':r.kind==='hits'?r.value+' hits':r.kind==='accuracy'?(r.value?'Hit':'Miss'):r.kind==='speed'?(r.value?'Win':'Lose'):r.value?'Yes':'No';note(battle,r.side.toUpperCase()+' '+name+(move?' · '+move:'')+': '+({crit:'Critical hit',accuracy:'Accuracy',roll:'Damage roll',secondary:'Secondary effect '+((r.effect??0)+1),speed:'Speed tie',hits:'Hit count'}[r.kind])+' set to '+outcome+' this turn.');}battle.sendUpdates();
    } else if(entry.type==='unrng') {
        s.rules=s.rules.filter(r=>!((r.persistent||r.turn===battle.turn) && r.side===entry.side && r.kind===entry.kind && r.move===toID(entry.move) && (r.pokemon||'')===toID(entry.pokemon) && (entry.effect===undefined||r.effect===entry.effect) && (r.target||'')===toID(entry.target)));note(battle,entry.side.toUpperCase()+' '+(entry.pokemon||'active Pokémon')+': '+entry.kind+(entry.effect!==undefined?' effect '+(entry.effect+1):'')+' reset to normal RNG.');battle.sendUpdates();
    } else if (entry.type==='choose' || entry.type==='undo') {
        const side=entry.side;
        if (!['p1','p2'].includes(side)) throw new Error('Invalid side.');
        const request=s.requests[side];
        if (!restoring && entry.rqid!==undefined && Number(entry.rqid)!==request?.rqid) throw new Error('That choice is stale. Choose again.');
        if (s.ended || !request || request.wait) throw new Error('This side is not choosing.');
        if (entry.type==='choose') {
            if (battle[side].isChoiceDone()) throw new Error('This side has already chosen.');
            const choice=singleLine(entry.choice,'choice',500);
            if (!/^(?:team\s+[\d, ]+|(?:move|switch|pass|shift)\b[^\r\n]*)$/.test(choice) || /\bdefault\b/.test(choice)) throw new Error('Unsupported choice.');
            await s.stream.write('>'+side+' '+choice);
        } else await s.stream.write('>'+side+' undo');
    } else if(entry.type==='notice') {note(battle,entry.text);battle.sendUpdates();} else if (entry.type==='forfeit') {
        if (!['p1','p2'].includes(entry.side)) throw new Error('Invalid side.');
        await s.stream.write('>forcelose '+entry.side);
    } else throw new Error('Unsupported local action.');
    if(!restoring && s.timeline)s.timeline=null;
    s.history.push(entry);
    if(!s.checkpoints.has(battle.turn))s.checkpoints.set(battle.turn,s.history.length);
}
// These functions are bundled into the isolated simulator Worker, never the page.
const SANDBOX_VERSION='21.10.0', ENGINE_VERSION='d106d9675a900df7b563ce12b527dcd0369fb34e';
const {Pokemon}=load('/ps/sim/pokemon');
const {PRNG}=load('/ps/sim/prng');
const clone=value=>JSON.parse(JSON.stringify(value));
function stable(value){return Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;}
function stateSignature(state){return JSON.stringify(stable({...state,log:state.log.filter(l=>!l.startsWith('|t:|'))}));}
const clean=value=>String(value??'').replace(/[|\r\n<>]/g,' ').slice(0,200);
function number(value,min,max,label){if(!Number.isFinite(value)||value<min||value>max||!Number.isInteger(value))throw Error(label+' must be an integer from '+min+' to '+max+'.');return value;}
function getTarget(b,e){if(!['p1','p2'].includes(e.side))throw Error('Choose P1 or P2.');return b[e.side].pokemon[number(e.slot,0,b[e.side].pokemon.length-1,'Team slot')];}
function checkedSet(b,input){
 const set=clone(input),dex=b.dex;
 const sp=dex.species.get(set.species||set.name);if(!sp.exists)throw Error('Unknown species: '+set.species);
 set.species=sp.name;set.name=clean(set.name||sp.baseSpecies).slice(0,20);
 if(!Array.isArray(set.moves)||!set.moves.length||set.moves.length>24)throw Error('Choose 1–24 moves.');
 set.moves=set.moves.map(n=>{const m=dex.moves.get(n);if(!m.exists)throw Error('Unknown move: '+n);return m.name;});
 for(const [key,pool] of [['item',dex.items],['ability',dex.abilities]])if(set[key]){const value=pool.get(set[key]);if(!value.exists)throw Error('Unknown '+key+': '+set[key]);set[key]=value.name;}
 if(set.nature&&!dex.natures.get(set.nature).exists)throw Error('Unknown nature: '+set.nature);
 if(set.level!==undefined)number(set.level,1,9999,'Level');
 for(const key of ['evs','ivs'])if(set[key])for(const v of Object.values(set[key]))number(v,0,key==='ivs'?31:255,key.toUpperCase());
 return set;
}
function note(b,text){}
function warn(s,text){s.warnings??=[];if(!s.warnings.includes(text))s.warnings.push(text);}
function pokemonView(p){return {details:p.details,status:p.status,item:p.item,ability:p.ability,hp:p.hp,maxhp:p.maxhp,types:p.getTypes(true).join('/'),boosts:{...p.boosts}};}
function syncPokemon(b,p,prior){
 const details=prior.details!==p.details;
 if(details)b.add('detailschange',p,p.details,'[qolinstant]');
 if(prior.status!==p.status){if(prior.status)b.add('-curestatus',p,prior.status,'[silent]');if(p.status)b.add('-status',p,p.status,'[silent]');}
 if(prior.hp!==p.hp||prior.maxhp!==p.maxhp)b.add('-sethp',p,p.getHealth,'[silent]');
 if(details||prior.types!==p.getTypes(true).join('/'))b.add('-start',p,'typechange',p.getTypes(true).join('/'),'[silent]');
 for(const [stat,value]of Object.entries(p.boosts))if(prior.boosts?.[stat]!==value)b.add('-setboost',p,stat,value,'[silent]');
 if(prior.item!==p.item){if(prior.item)b.add('-enditem',p,b.dex.items.get(prior.item).name,'[silent]');if(p.item)b.add('-item',p,b.dex.items.get(p.item).name,'[silent]');}
 if(details||prior.ability!==p.ability){if(p.ability)b.add('-ability',p,b.dex.abilities.get(p.ability).name,'[silent]');else if(prior.ability)b.add('-endability',p,'[silent]');}
}
function changeSet(s,p,set){
 const b=s.stream.battle,prior=pokemonView(p),old=p.set,fresh=new Pokemon(checkedSet(b,{...set,gender:set.gender||p.gender}),p.side);
 if(Teams.export([fresh.set])===Teams.export([{...old,gender:p.gender}]))return;
 const changed=key=>key==='moves'?old.moves.map(toID).join(',')!==fresh.set.moves.map(toID).join(','):['species','ability','item','nature'].includes(key)?toID(old[key])!==toID(fresh.set[key]):JSON.stringify(stable(old[key]))!==JSON.stringify(stable(fresh.set[key]));
 const species=changed('species'),ability=changed('ability'),item=changed('item'),moves=changed('moves');
 const spread=species||['level','nature','evs','ivs'].some(changed),ratio=p.hp/p.maxhp;
 if(p.isActive&&ability&&p.ability!==fresh.ability)b.singleEvent('End',b.dex.abilities.get(p.ability),p.abilityState,p);
 if(p.isActive&&item&&p.item!==fresh.item)b.singleEvent('End',b.dex.items.get(p.item),p.itemState,p);
 p.set=fresh.set;
 for(const key of ['name','fullname','shiny','level','gender','happiness','pokeball'])if(key==='fullname'||changed(key))p[key]=fresh[key];
 if(species){p.baseSpecies=fresh.baseSpecies;p.speciesState=b.initEffectState({id:fresh.species.id});p.setSpecies(fresh.baseSpecies);p.baseTypes=p.types.slice();}
 if(spread){const stats=b.spreadModify(p.species.baseStats,p.set);if(p.species.maxHP)stats.hp=p.species.maxHP;p.baseStoredStats={...stats};p.storedStats={...stats};p.baseMaxhp=stats.hp;p.maxhp=p.volatiles.dynamax?2*stats.hp:stats.hp;p.hp=p.fainted?0:Math.max(1,Math.round(p.maxhp*ratio));p.updateSpeed();}
 if(moves){for(const slots of [fresh.moveSlots,fresh.baseMoveSlots])for(const slot of slots){const previous=p.moveSlots.find(m=>m.id===slot.id);if(previous)slot.pp=Math.min(previous.pp,slot.maxpp);}p.moveSlots=fresh.moveSlots;p.baseMoveSlots=fresh.baseMoveSlots;p.ppUps=fresh.ppUps;}
 if(ability){p.baseAbility=fresh.baseAbility;p.ability=fresh.ability;p.abilityState=b.initEffectState({id:p.ability,target:p});}
 if(item){p.item=fresh.item;p.itemState=b.initEffectState({id:p.item,target:p});}
 if(changed('teraType')){p.teraType=fresh.teraType;if(p.canTerastallize)p.canTerastallize=fresh.canTerastallize;}
 if(species||item){p.canMegaEvo=b.actions.canMegaEvo(p);p.canUltraBurst=b.actions.canUltraBurst(p);}
 if(['ivs','hpType'].some(changed))for(const key of ['hpType','hpPower','baseHpType','baseHpPower'])p[key]=fresh[key];
 p.details=p.getUpdatedDetails();p.set.name=p.name;p.side.team=editorRoster(p.side).map(member=>clone(member.set));
 if(p.isActive)syncPokemon(b,p,prior);
 const start=()=>{if(p.isActive&&p.hp&&ability&&prior.ability!==p.ability&&p.ability)b.singleEvent('Start',b.dex.abilities.get(p.ability),p.abilityState,p);if(p.isActive&&p.hp&&item&&prior.item!==p.item&&p.item)b.singleEvent('Start',b.dex.items.get(p.item),p.itemState,p);};
 if(s.editStarts)s.editStarts.push(start);else start();
}
function setSandboxLife(s,side,slot,revive){
 const b=s.stream.battle,p=editorRoster(b[side])[number(slot,1,b[side].pokemon.length,'Team slot')-1];
 if(revive){
  if(!p.fainted)return;
  p.fainted=false;p.faintQueued=false;p.hp=p.maxhp;p.status='';p.statusState=b.initEffectState({id:'',target:p});p.switchFlag=false;p.forceSwitchFlag=false;p.side.pokemonLeft++;
  b.add('-heal',p,p.getHealth,'[from] move: Revival Blessing');
 }else{
  if(p.fainted)return;
  const active=p.side.active.includes(p);p.faint();b.resolveFaints();if(active&&!b.ended&&b.canSwitch(p.side))p.switchFlag=true;
 }
 refresh(s);
}

function refresh(s){const b=s.stream.battle;for(const side of b.sides)if(!side.pokemonLeft&&!b.ended)b.win(side.foe);if(!b.ended){const force=b.sides.some(side=>side.active.some(p=>p?.fainted)&&b.canSwitch(side));b.makeRequest(force?'switch':b.requestState||'move');}b.sendUpdates();if(!b.ended&&!b.sentRequests){for(const side of b.sides)side.emitRequest();b.sentRequests=true;}}
function inspectSandbox(s){
 const b=s.stream.battle;
 return {autoEdits:clone(s.autoEdits||[]),format:s.currentFormat||s.cfg?.format,turn:b.turn,weather:b.field.weather,terrain:b.field.terrain,pseudoWeather:Object.keys(b.field.pseudoWeather),
  sides:['p1','p2'].map(side=>({id:side,name:b[side].name,conditions:Object.keys(b[side].sideConditions),conditionStates:Object.entries(b[side].sideConditions).map(([id,v])=>({id,layers:v.layers||1})),paste:Teams.export(editorRoster(b[side]).map(p=>p.set)),pokemon:b[side].pokemon.map((p,slot)=>({slot,teamSlot:p.qolTeamSlot??p.position,name:p.name,details:p.details,item:p.item,ability:p.ability,baseAbility:p.baseAbility,teraType:p.teraType,terastallized:p.terastallized,species:p.species.name,baseStats:{...p.species.baseStats},active:p.isActive,activeSlot:p.side.active.indexOf(p),hp:p.hp,maxhp:p.maxhp,status:p.status,volatiles:Object.keys(p.volatiles),boosts:{...p.boosts},set:clone(p.set),moves:p.moveSlots.map(m=>({id:m.id,name:m.move,pp:m.pp,maxpp:m.maxpp,multihit:b.dex.moves.get(m.id).multihit,secondaries:(b.dex.moves.get(m.id).secondaries||[]).map((v,i)=>({index:i,label:JSON.stringify(v)}))}))}))})),
  overrides:s.rules.filter(r=>(r.persistent||r.turn===b.turn)).map(r=>({...r})),warnings:s.warnings||[]};
}
async function sandboxEdit(s,e){
 const b=s.stream.battle;if(b.ended)throw Error('Rewind before the end of the battle to edit it.');
 // Choices are explicitly cancelled after an edit, so they cannot refer to stale sets.
 if(e.kind==='command')return sandboxCommand(s,e);
 if(e.kind==='teams'){const checked=checkSandboxTeams(s,e.pastes);if(['p1','p2'].every(side=>Teams.export(checked[side])===Teams.export(editorRoster(b[side]).map(p=>p.set))))return;s.editStarts=[];try{for(const side of ['p1','p2'])if(Teams.export(checked[side])!==Teams.export(editorRoster(b[side]).map(p=>p.set)))await sandboxEdit(s,{kind:'team',side,paste:e.pastes[side],deferRequest:true});const starts=s.editStarts;s.editStarts=null;for(const start of starts)start();}finally{s.editStarts=null;}refresh(s);return;}
 if(e.kind==='pokemon'){
  const p=getTarget(b,e),set={...clone(p.set),...e.set};
  if(e.set)changeSet(s,p,set);
  const prior=pokemonView(p);
  if(e.hp!==undefined){const wasFainted=p.fainted;p.hp=number(e.hp,0,p.maxhp,'HP');p.fainted=!p.hp;if(wasFainted!==p.fainted){p.side.pokemonLeft+=p.fainted?-1:1;if(p.fainted){b.add('faint',p);p.switchFlag=!!p.isActive;}else note(b,p.side.id+' '+p.name+' revived');}} 
  if(e.status!==undefined){if(!['','brn','par','slp','frz','psn','tox'].includes(e.status))throw Error('Unknown status.');p.status=e.status;p.statusState=b.initEffectState({id:p.status,target:p,time:p.status==='slp'?2:0,startTime:2});}
  if(e.boosts)for(const [key,value]of Object.entries(e.boosts)){if(!Object.hasOwn(p.boosts,key))throw Error('Unknown boost.');p.boosts[key]=number(value,-6,6,key);}
  if(e.pp)for(const [index,value]of e.pp.entries()){const m=p.moveSlots[index];if(!m)throw Error('Unknown move slot.');m.pp=number(value,0,m.maxpp,'PP');p.baseMoveSlots[index].pp=m.pp;}
  syncPokemon(b,p,prior);note(b,p.side.id+' '+p.name+': HP '+p.hp+'/'+p.maxhp+', status '+(p.status||'healthy')+(e.boosts?', boosts '+JSON.stringify(e.boosts):'')+(e.pp?', PP '+e.pp.join('/') :''));
 }else if(e.kind==='team'){
  if(!['p1','p2'].includes(e.side))throw Error('Choose a side.');
  if(typeof e.paste!=='string'||e.paste.length>100000)throw Error('Invalid team paste.');
  const team=Teams.import(e.paste);if(!team?.length||team.length>24)throw Error('Paste 1–24 Pokemon.');
  const sets=team.map(t=>checkedSet(b,t)),side=b[e.side],previousRoster=JSON.stringify(side.pokemon.map(p=>[p.name,p.details]));
  if(sets.length<side.active.length)throw Error('Keep at least one Pokemon for each active slot.');
  if(editorRoster(side).slice(sets.length).some(p=>p.isActive))throw Error('Keep all active slots; edit their sets instead of removing them.');
  const roster=editorRoster(side);sets.forEach((set,i)=>{if(roster[i])changeSet(s,roster[i],set);else{const p=new Pokemon(set,side);p.qolTeamSlot=i;p.position=side.pokemon.length;side.pokemon.push(p);b.add('poke',side.id,p.details);}});
  
  side.pokemon=side.pokemon.filter(p=>p.qolTeamSlot<sets.length);side.pokemon.forEach((p,i)=>p.position=i);side.team=side.pokemon.map(p=>clone(p.set));side.pokemonLeft=side.pokemon.filter(p=>!p.fainted).length;if(previousRoster!==JSON.stringify(side.pokemon.map(p=>[p.name,p.details])))b.add('teamsize',side.id,sets.length);note(b,e.side+' full team edited; active HP ratios, status and boosts preserved.');
 }else if(e.kind==='weather'||e.kind==='terrain'){
  const allowed=e.kind==='weather'?['','sunnyday','raindance','sandstorm','snowscape','hail','desolateland','primordialsea','deltastream']:['','electricterrain','grassyterrain','mistyterrain','psychicterrain'];
  const value=toID(e.value)==='snow'?'snowscape':toID(e.value);if(!allowed.includes(value))throw Error('Choose a supported '+e.kind+'.');
  const source=b.p1.active.find(Boolean);if(e.kind==='weather'){b.field.clearWeather();if(value){if(['desolateland','primordialsea','deltastream'].includes(value)){b.field.weather=value;b.field.weatherState=b.initEffectState({id:value,source,sourceSlot:source.getSlot(),duration:0});b.add('-weather',b.dex.conditions.get(value).name);b.eachEvent('WeatherChange');}else b.field.setWeather(value,source);}}else{b.field.clearTerrain();if(value)b.field.setTerrain(value,source);}const names={sunnyday:'Sun',raindance:'Rain',sandstorm:'Sand',snow:'Snow',hail:'Hail',desolateland:'Harsh sunlight',primordialsea:'Heavy rain',deltastream:'Strong winds',electricterrain:'Electric',grassyterrain:'Grassy',mistyterrain:'Misty',psychicterrain:'Psychic'};if((e.kind==='weather'?b.field.weather:b.field.terrain)!==value)throw Error('The current battle mechanics prevented that '+e.kind+' change.');note(b,(e.kind==='weather'?'Weather':'Terrain')+' set to '+(names[value]||'None')+'.');
 }else if(e.kind==='pseudo'){
  const id=toID(e.value);if(!['trickroom','magicroom','wonderroom','gravity'].includes(id)||typeof e.enabled!=='boolean')throw Error('Choose a supported field condition.');
  b.field.removePseudoWeather(id);if(e.enabled)b.field.addPseudoWeather(id,b.p1.active.find(Boolean));note(b,b.dex.conditions.get(id).name+' '+(e.enabled?'enabled.':'removed.'));
 }else if(e.kind==='condition'){
  if(!['p1','p2'].includes(e.side))throw Error('Choose a side.');
  const id=toID(e.value),allowed=['stealthrock','spikes','toxicspikes','stickyweb','reflect','lightscreen','auroraveil','safeguard','mist','tailwind'];if(!allowed.includes(id))throw Error('Choose a hazard or screen.');
  const side=b[e.side],layers=number(e.layers,0,id==='spikes'?3:id==='toxicspikes'?2:1,'Layers');
  const previous=side.sideConditions[id],current=previous?(previous.layers||1):0;
  if(current!==layers){
   const before=b.log.length,removed=side.removeSideCondition(id);
   // Entry hazards have no SideEnd handler. Their removal must still reach
   // the native client, including before rebuilding a smaller layer count.
   if(removed&&!b.log.slice(before).some(line=>line.startsWith('|-sideend|')&&toID(line.split('|')[3])===id))b.add('-sideend',side,b.dex.conditions.get(id).name,'[silent]');
  for(let i=0;i<layers;i++)side.addSideCondition(id,b[e.side].active.find(Boolean));}note(b,b.dex.conditions.get(id).name+(layers?' set on ':' removed from ')+e.side.toUpperCase()+(layers>1?' ('+layers+' layers)':'')+'.');
 }else throw Error('Unsupported sandbox editor.');
 if(e.deferRequest||['weather','terrain','pseudo','condition'].includes(e.kind))b.sendUpdates();else refresh(s);
}
function transcript(s){return extractChannelMessages(s.stream.battle.log.join('\n'),[1])[1].filter(l=>!l.startsWith('|t:|')).join('\n');}
async function rebuild(old,history,journal){
 const cfg={...old.cfg,history,clearCurrentRng:false};old.stream.destroy();session=null;
 await methods.start(cfg);const s=current();s.journal=journal;if(journal)s.timeline={history:journal,checkpoints:new Map(old.timeline?.checkpoints||old.checkpoints)};
 const response=result(s);response.frames.p1=extractChannelMessages(s.stream.battle.log.join('\n'),[1])[1];response.frames.p2=extractChannelMessages(s.stream.battle.log.join('\n'),[2])[2];return {...response,reset:true};
}
async function navigate(index){const s=current(),all=s.journal||s.timeline?.history||s.history;number(index,0,all.length,'History step');return rebuild(s,all.slice(0,index),all.slice());}
function sandboxSave(s){return {schema:'showdown-local-sandbox/1',scriptVersion:SANDBOX_VERSION,engineVersion:ENGINE_VERSION,cfg:clone(s.cfg),format:s.currentFormat||s.cfg.format,teams:s.stream.battle.sides.map(side=>side.pokemon.map(p=>clone(p.set))),state:clone(s.stream.battle.toJSON()),rngState:clone(s.stream.battle.prng.getSeed()),choices:s.stream.battle.sides.map(side=>side.getChoice()),overrides:clone(s.rules),history:clone(s.journal||s.timeline?.history||s.history),cursor:s.history.length,transcript:transcript(s),warnings:s.warnings||[]};}

const methods={
    async format(format) {
        format=singleLine(format,'format',12000);
        const canonical=Dex.formats.validate(format);
        return {format:canonical,name:Dex.formats.get(canonical).name};
    },
    async prepare({format,packed}){
        const checked=await methods.format(format),f=Dex.formats.get(checked.format),dex=Dex.forFormat(f);
        const team=packed?Teams.unpack(singleLine(packed,'team',60000)):f.team?Teams.generate(f):null;
        if(!team?.length)throw Error('Choose a team for this format.');
        const clean=team.map(set=>checkedSet({dex},set)),problems=new TeamValidator(f.team?'gen'+dex.gen+'customgame':checked.format).validateTeam(clone(clean))||[];
        if(problems.length)throw Error(problems.join(' '));return {...checked,packed:Teams.pack(clean)};
    },
    async checkTeams(pastes){checkSandboxTeams(current(),pastes);return {valid:true};},
    async validate({format,packed}) {
        const checked=await methods.format(format);
        const team=Teams.unpack(singleLine(packed,'team',60000));
        if(!team?.length)throw new Error('Add a Pokémon before validating this team.');
        const problems=new TeamValidator(checked.format).validateTeam(team)||[];
        return {...checked,problems,source:'bundled'};
    },
    async start(cfg) {
        if (session) throw new Error('A local battle is already open.');
        const format=singleLine(cfg.format,'format',12000);
        const base=Dex.formats.get(format.split('@@@')[0]);
        if (!base.exists) throw new Error('This simulator does not include '+format.split('@@@')[0]+'. Use a supported base format with custom rules.');
        // Validates every rule. Never silently substitute OU or discard an OM.
        const formatid=Dex.formats.validate(format);
        if(cfg.shared){await methods.prepare({format,packed:cfg.packedA});await methods.prepare({format,packed:cfg.packedB});}
        const s=newSession();s.checkpoints=new Map();session=s;
        try {
            const seed=cfg.seed || Array.from(crypto.getRandomValues(new Uint16Array(4)));
            await s.stream.write('>start '+JSON.stringify({formatid,seed}));
            installRng(s.stream.battle,s);installAutomaticEdits(s.stream.battle,s);
            const name=String(cfg.name||'Player').replace(/[|\r\n]/g,'').slice(0,30)||'Player';
            await s.stream.write('>player p1 '+JSON.stringify({name,team:singleLine(cfg.packedA,'P1 team',60000)}));
            await s.stream.write('>player p2 '+JSON.stringify({name:String(cfg.nameB||'TestBot').replace(/[|\r\n]/g,'').slice(0,30),team:singleLine(cfg.packedB,'P2 team',60000)}));
            s.cfg={...cfg,format,seed,history:undefined};
            s.checkpoints.set(s.stream.battle.turn,0);
            if (cfg.history) {
                if (!Array.isArray(cfg.history)||cfg.history.length>10000) throw new Error('Invalid saved local battle.');
                for(const event of cfg.history) await action(s,event,true);
            }
            if(cfg.clearCurrentRng && s.rules.some(r=>r.turn===s.stream.battle.turn))await action(s,{type:'rng',rule:null},true);
            return {...result(s),cfg:s.cfg};
        } catch(error) {s.stream.destroy();session=null;throw error;}
    },
    async act(entry) {const s=current(),history=s.history.slice(),cfg=s.cfg,ids=requestIds(s);try{await action(s,entry);s.journal=null;return result(s);}catch(error){if(entry.type==='edit'){await rebuild(s,history,s.journal);restoreRequestIds(ids);}throw error;}},
    async history(index){return navigate(index);},
    async inspect(){return inspectSandbox(current());},
    async catalog(kind,query=''){const b=current().stream.battle,pool={species:b.dex.species,items:b.dex.items,abilities:b.dex.abilities,moves:b.dex.moves,natures:b.dex.natures}[kind];if(!pool)throw Error('Unknown search category.');const q=toID(query);return pool.all().filter(v=>v.exists&&(!q||toID(v.name).includes(q))).slice(0,40).map(v=>v.name);},
    async export(){const s=current();return {save:sandboxSave(s),log:transcript(s),warnings:s.warnings||[]};},
    async import(save){
        if(save?.schema!=='showdown-local-sandbox/1'||save.engineVersion!==ENGINE_VERSION||save.scriptVersion!==SANDBOX_VERSION)throw Error('This save requires its matching engine and userscript versions.');
        if(!Array.isArray(save.history)||save.history.length>10000)throw Error('Invalid save history.');number(save.cursor,0,save.history.length,'Save cursor');
        const old=current(),backup=sandboxSave(old),ids=requestIds(old);
        try{let response=await rebuild({...old,cfg:save.cfg},save.history,null);if(save.cursor!==save.history.length)response=await navigate(save.cursor);const check=sandboxSave(current());
            if(JSON.stringify(check.rngState)!==JSON.stringify(save.rngState)||check.transcript!==save.transcript||JSON.stringify(check.teams)!==JSON.stringify(save.teams)||stateSignature(check.state)!==stateSignature(save.state)||JSON.stringify(check.overrides)!==JSON.stringify(save.overrides)||check.format!==save.format)throw Error('Save did not reproduce its recorded state.');
            return {...response,cfg:current().cfg};
        }catch(error){await rebuild({...session||old,cfg:backup.cfg},backup.history.slice(0,backup.cursor),backup.history);restoreRequestIds(ids);throw error;}
    },
    async rewind(){const s=current(),turn=s.stream.battle.turn-1,index=s.checkpoints.get(turn);if(turn<1||index===undefined)throw Error('Play a complete turn before rewinding.');const edits=clone(s.autoEdits),rules=clone(s.rules.filter(r=>r.persistent));const reset=await rebuild(s,s.history.slice(0,index),null);await action(current(),{type:'autosettings',edits,rules});const fresh=result(current());for(const side of ['p1','p2'])fresh.frames[side]=reset.frames[side].concat(fresh.frames[side]);return {...fresh,reset:true};},
    async reroll(){const s=current(),turn=s.stream.battle.turn-1,index=s.checkpoints.get(turn);if(index===undefined)throw Error('Play a complete turn before rerolling.');const history=s.history.slice(),seed=Array.from(crypto.getRandomValues(new Uint16Array(4)));return rebuild(s,[...history.slice(0,index),{type:'reroll',seed},...history.slice(index)],null);},
    async seek(turn) {const s=current(),all=s.journal||s.timeline?.history||s.history;const checkpoints=s.timeline?.checkpoints||s.checkpoints;if(!Number.isInteger(turn))throw Error('Invalid turn.');let index=checkpoints.get(turn);if(index===undefined){const old=s;await rebuild(s,all,null);index=current().checkpoints.get(turn);if(index===undefined){await rebuild(current(),old.history,all);throw Error('That turn is unavailable.');}}return navigate(index);},
    async view(side) {
        if (!['p1','p2'].includes(side)) throw new Error('Invalid side.');
        const s=current(),snapshot=result(s),channel=side==='p1'?1:2;
        return {lines:extractChannelMessages(s.stream.battle.log.join('\n'),[channel])[channel],request:snapshot.requests[side]};
    },
    async stop() {session?.stream.destroy();session=null;return true;},
};



async function sandboxCommand(s,entry){
 const b=s.stream.battle;if(b.ended)throw Error('Rewind before editing an ended battle.');
 const me=entry.side;if(!['p1','p2'].includes(me))throw Error('Invalid player side.');
 const opp=me==='p1'?'p2':'p1';
 let words=singleLine(entry.text,'sandbox command',250).toLowerCase().replace(/^\/set\s*/,'').trim().split(/\s+/);
 let target=null;const sides=words.filter(word=>['me','opp'].includes(word));if(sides.length>1)throw Error('Choose either me or opp.');
 if(sides.length){target=sides[0]==='me'?me:opp;words=words.filter(word=>!['me','opp'].includes(word));}
 let enabled=true;const flags=words.filter(word=>['on','off'].includes(word));if(flags.length>1)throw Error('Use one on/off option.');
 if(flags.length){enabled=flags[0]==='on';words=words.filter(word=>!['on','off'].includes(word));}
 const suffixAuto=words.includes('auto');words=words.filter(word=>word!=='auto');const prefixAuto=words[0]?.startsWith('auto')&&!['autoroll','autohit','automiss'].includes(words[0]);const automatic=suffixAuto||prefixAuto;if(prefixAuto)words[0]=words[0].slice(4);
 const key=words.join(''),integer=words.filter(word=>/^[+-]?\d+$/.test(word));
 if(['revive','kill'].includes(words[0])){if(automatic||flags.length||words.length!==2||!/^\d+$/.test(words[1]))throw Error('Use /set '+words[0]+' 2 me or opp.');return setSandboxLife(s,target||(words[0]==='revive'?me:opp),Number(words[1]),words[0]==='revive');}
 if(automatic&&!enabled&&words.length===1&&/^(atk|attack|def|defense|defence|spa|spatk|spd|spdef|spe|speed|stats|burn|poison|toxic|paralysis|sleep|freeze|hell|flinch)$/.test(words[0])){s.autoEdits=(s.autoEdits||[]).filter(rule=>!(rule.key===({attack:'atk',defense:'def',defence:'def',spatk:'spa',spdef:'spd',speed:'spe'}[key]||key)&&(!target||rule.side===target)));b.sendUpdates();return;}
 const field=async(kind,value,extra={})=>{
  if(automatic){const side=extra.side||target||me;setAutomaticEdit(s,['condition','pseudo'].includes(kind)?value:kind,side,kind==='condition'?{kind:'condition',value,layers:extra.layers}:kind==='pseudo'?{kind:'pseudo',value,enabled:true}:{kind:'field',field:kind,value},enabled);return;}
  return sandboxEdit(s,{kind,value,...extra});
 };
 const weather={sun:'sunnyday',sunnyday:'sunnyday',rain:'raindance',raindance:'raindance',sand:'sandstorm',sandstorm:'sandstorm',snow:'snowscape',snowscape:'snowscape',hail:'hail',desolateland:'desolateland',harshsunlight:'desolateland',primordialsea:'primordialsea',heavyrain:'primordialsea',deltastream:'deltastream',strongwinds:'deltastream'};
 const terrain={electric:'electricterrain',electricterrain:'electricterrain',grassy:'grassyterrain',grass:'grassyterrain',grassyterrain:'grassyterrain',misty:'mistyterrain',mistyterrain:'mistyterrain',psychic:'psychicterrain',psychicterrain:'psychicterrain'};
 const environmental=key.replace(/^(weather|terrain)/,'');
 if(weather[environmental]){if(target)throw Error('Weather affects the whole field.');return field('weather',automatic||enabled?weather[environmental]:'');}
 if(terrain[environmental]){if(target)throw Error('Terrain affects the whole field.');return field('terrain',automatic||enabled?terrain[environmental]:'');}
 if(['weathernone','weatherclear','terrainnone','terrainclear'].includes(key))return field(key.startsWith('weather')?'weather':'terrain','');
 const pseudo={trickroom:'trickroom',gravity:'gravity',magicroom:'magicroom',wonderroom:'wonderroom'};
 if(pseudo[key])return field('pseudo',pseudo[key],{enabled});
 const condition={spikes:'spikes',tspikes:'toxicspikes',toxicspikes:'toxicspikes',rocks:'stealthrock',rock:'stealthrock',stealthrock:'stealthrock',web:'stickyweb',webs:'stickyweb',stickyweb:'stickyweb',reflect:'reflect',screen:'reflect',lightscreen:'lightscreen',auroraveil:'auroraveil',veil:'auroraveil',tailwind:'tailwind',safeguard:'safeguard',mist:'mist'};
 const conditionKey=words.filter(word=>!integer.includes(word)).join('');
 if(condition[conditionKey]){
  if(integer.length>1)throw Error('Use one layer count.');
  const id=condition[conditionKey],hazard=['spikes','toxicspikes','stealthrock','stickyweb'].includes(id);
  const layers=enabled?(integer.length?Number(integer[0]):1):0;
  return field('condition',id,{side:target||(hazard?opp:me),layers});
 }
 if(['clear','reset'].includes(key)){s.rules=[];s.autoEdits=[];b.sendUpdates();return;}
 if(key==='speedtie'){
  const side=target||me;if(!enabled)s.rules=s.rules.filter(rule=>!(rule.kind==='speed'&&rule.side===side));
  else addRule(s,{side,kind:'speed',value:true,persistent:!!automatic||flags.length>0});b.sendUpdates();return;
 }
 if(key==='hell'){const side=target||opp,rule={kind:'hell',enabled};if(automatic){setAutomaticEdit(s,'hell',side,rule,enabled);if(enabled)refreshEffectChoices(s,side);}else{applyAutomaticEdit(s,{...rule,side});refreshEffectChoices(s,side);}return;}
 if(['confusionhitself','confusionhit','selfhit'].includes(key.replace(/-/g,''))){const side=target||opp;if(!enabled)s.rules=s.rules.filter(r=>!(r.kind==='confusion'&&r.side===side));else addRule(s,{side,kind:'confusion',value:true,persistent:!!automatic});b.sendUpdates();return;}
 const rng=({roll:'autoroll',hit:'autohit',miss:'automiss'})[words[0]]||words[0],auto=['autoroll','autohit','automiss'].includes(rng);
 if(auto||rng==='crit'||rng==='critical'){
  const isCrit=['crit','critical'].includes(rng),kind=isCrit?'crit':rng==='autoroll'?'roll':'accuracy';
  if(rng!=='autoroll'&&words.length!==1)throw Error('Unexpected RNG option. Use /modhelp.');
  if(rng==='autoroll'&&(words.length>2||(words.length===2&&!/^\d+$/.test(words[1]))))throw Error('Use /set autoroll 85–100 on/off.');
  const roll=words.length===2?Number(words[1]):100;if(rng==='autoroll')number(roll,85,100,'Roll');
  const hitSide=target||(rng==='automiss'?me:opp),actor=hitSide==='p1'?'p2':'p1';
  const persistent=automatic||(!suffixAuto&&['autoroll','autohit','automiss'].includes(words[0]))||flags.length>0;
  if(!enabled){s.rules=s.rules.filter(rule=>!(rule.kind===kind&&rule.side===actor&&(!rule.target||rule.target===hitSide)));b.sendUpdates();return;}
  addRule(s,{side:actor,target:hitSide,kind,value:kind==='roll'?100-roll:rng!=='automiss',persistent});b.sendUpdates();return;
 }
 const status={burn:'brn',brn:'brn',poison:'psn',psn:'psn',toxic:'tox',tox:'tox',paralysis:'par',paralyze:'par',paralyse:'par',par:'par',sleep:'slp',slp:'slp',freeze:'frz',frz:'frz',cure:'',healthy:''};
 if(Object.hasOwn(status,key)||key==='flinch'){
  if(automatic){const side=target||(['cure','healthy'].includes(key)?me:opp);setAutomaticEdit(s,key,side,key==='flinch'?{kind:'volatile',value:'flinch',enabled:true}:{kind:'status',value:status[key]},enabled);return;}
  const side=b[target||(['cure','healthy'].includes(key)?me:opp)],active=side.active.filter(p=>p&&!p.fainted);if(!active.length)throw Error('That side has no active Pokémon.');
  for(const p of active){
   if(key==='flinch'){if(enabled)p.addVolatile('flinch');else p.removeVolatile('flinch');continue;}
   setSandboxStatus(b,p,enabled?status[key]:'');
  }
  b.sendUpdates();return;
 }
 const statAlias={atk:'atk',attack:'atk',def:'def',defense:'def',defence:'def',spa:'spa',spatk:'spa',specialattack:'spa',spd:'spd',spdef:'spd',specialdefense:'spd',specialdefence:'spd',spe:'spe',speed:'spe',acc:'accuracy',accuracy:'accuracy',eva:'evasion',evasion:'evasion'};
 const statKey=words.filter(word=>!['drop','lower','down','boost','raise','up'].includes(word)&&!integer.includes(word)).join('');
 const stat=statKey==='stats'?'stats':statAlias[statKey];
 if(stat){
  if(automatic&&!enabled){s.autoEdits=(s.autoEdits||[]).filter(rule=>!(rule.key===stat&&(!target||rule.side===target)));b.sendUpdates();return;}
  const down=words.some(word=>['drop','lower','down'].includes(word)),up=words.some(word=>['boost','raise','up'].includes(word));
  if(down&&up)throw Error('Choose drop or boost.');if(integer.length>1)throw Error('Use one stat-stage amount.');
  if(!down&&!up&&!integer.length)throw Error('Use /set '+words.join(' ')+' drop or boost.');
  let amount=integer.length?Number(integer[0]):1;if(down)amount=-Math.abs(amount);else if(up)amount=Math.abs(amount);
  number(amount,-6,6,'Stat change');
  const sideId=target||(amount<0?opp:me),stats=stat==='stats'?Object.keys(b[sideId].active.find(Boolean)?.boosts||{}):[stat];
  if(automatic){setAutomaticEdit(s,stat,sideId,{kind:'stat',stats,value:amount},enabled);return;}
  const side=b[sideId],active=side.active.filter(p=>p&&!p.fainted);if(!active.length)throw Error('That side has no active Pokémon.');
  for(const p of active)for(const stat of stats){const value=enabled?(!down&&!up?amount:Math.max(-6,Math.min(6,p.boosts[stat]+amount))):0;p.boosts[stat]=value;b.add('-setboost',p,stat,value,'[silent]');}
  b.sendUpdates();return;
 }
 throw Error('Unknown /set option. Use /modhelp for examples.');
}

function checkSandboxTeams(s,pastes){
 const b=s.stream.battle,validated={};
 for(const side of ['p1','p2']){
  const paste=pastes?.[side];if(typeof paste!=='string'||paste.length>100000)throw Error('Paste a team for '+side.toUpperCase()+'.');
  const imported=Teams.import(paste);if(!imported?.length)throw Error(side.toUpperCase()+': Paste at least one Pokémon.');
  const team=imported.map(set=>checkedSet(b,set));
  const problems=new TeamValidator('gen'+b.gen+'customgame').validateTeam(clone(team));
  if(problems?.length)throw Error(side.toUpperCase()+': '+problems.join(' '));
  if(team.length<b[side].active.length)throw Error(side.toUpperCase()+': Keep one team slot for each active Pokémon.');
  if(editorRoster(b[side]).slice(team.length).some(p=>p.isActive))throw Error(side.toUpperCase()+': Keep the active team slots.');
  validated[side]=team;
 }
 return validated;
}
const HELL_EFFECTS=['curse','leechseed','confusion','taunt','torment','healblock','embargo','gastroacid','smackdown','saltcure','syrupbomb','octolock','yawn','perishsong','partiallytrapped','trapped','mustrecharge','flinch','powder','tarshot','foresight','miracleeye','disable','encore','attract','nightmare'];
function setSandboxStatus(b,p,status){
 if(p.status===status)return;
 const old=p.status;p.status=status;p.statusState=b.initEffectState({id:status,target:p,time:status==='slp'?2:0,startTime:2,stage:0});
 if(old)b.add('-curestatus',p,old,'[silent]');if(status)b.add('-status',p,status,'[silent]');
}
function applyAutomaticEdit(s,rule){
 const b=s.stream.battle;if(b.ended||b.turn<1)return;
 const side=b[rule.side],source=side.foe.active.find(p=>p&&!p.fainted);
 if(rule.kind==='field'){
  const field=rule.field,value=rule.value;if(b.field[field]===value)return;
  const source=b.p1.active.find(Boolean);if(field==='terrain'){b.field.clearTerrain();if(value)b.field.setTerrain(value,source);}
  else{b.field.clearWeather();if(['desolateland','primordialsea','deltastream'].includes(value)){b.field.weather=value;b.field.weatherState=b.initEffectState({id:value,source,sourceSlot:source.getSlot(),duration:0});b.add('-weather',b.dex.conditions.get(value).name);b.eachEvent('WeatherChange');}else if(value)b.field.setWeather(value,source);}return;
 }
 if(rule.kind==='pseudo'){if(!b.field.pseudoWeather[rule.value])b.field.addPseudoWeather(rule.value,source);return;}
 if(rule.kind==='condition'){
  const current=side.sideConditions[rule.value],layers=current?(current.layers||1):0;if(layers===rule.layers)return;
  const before=b.log.length,removed=side.removeSideCondition(rule.value);
  if(removed&&!b.log.slice(before).some(line=>line.startsWith('|-sideend|')&&toID(line.split('|')[3])===rule.value))b.add('-sideend',side,b.dex.conditions.get(rule.value).name,'[silent]');
  for(let i=0;i<rule.layers;i++)side.addSideCondition(rule.value,side.active.find(Boolean));return;
 }
 for(const p of side.active.filter(p=>p&&!p.fainted)){
  if(rule.kind==='stat')for(const stat of rule.stats){if(p.boosts[stat]===rule.value)continue;p.boosts[stat]=rule.value;b.add('-setboost',p,stat,rule.value,'[silent]');}
  else if(rule.kind==='status')setSandboxStatus(b,p,rule.value);
  else if(rule.kind==='volatile'){if(rule.enabled)p.addVolatile(rule.value,source,b.dex.moves.get(rule.value));else p.removeVolatile(rule.value);}
  else if(rule.kind==='hell'){
   if(rule.enabled)setSandboxStatus(b,p,'tox');
   for(const stat of Object.keys(p.boosts)){const value=rule.enabled?-6:0;if(p.boosts[stat]!==value){p.boosts[stat]=value;b.add('-setboost',p,stat,value,'[silent]');}}
   for(const effect of HELL_EFFECTS){if(!rule.enabled){if(['yawn','perishsong'].includes(effect)){if(p.volatiles[effect]){delete p.volatiles[effect];b.add('-end',p,b.dex.conditions.get(effect).name,'[silent]');}}else p.removeVolatile(effect);continue;}if(!source||!b.dex.conditions.get(effect).exists||p.volatiles[effect])continue;
    const move=b.dex.moves.get(effect==='partiallytrapped'?'bind':effect);p.addVolatile(effect,source,move.exists?move:b.dex.moves.get('curse'));
   }
   if(!rule.enabled)setSandboxStatus(b,p,'');
  }
 }
}
function setAutomaticEdit(s,key,side,rule,enabled){
 s.autoEdits??=[];s.autoEdits=s.autoEdits.filter(previous=>!(previous.key===key&&previous.side===side));
 if(enabled){const entry={...rule,key,side};s.autoEdits.push(entry);applyAutomaticEdit(s,entry);}s.stream.battle.sendUpdates();
}
function installAutomaticEdits(b,s){
 const request=b.makeRequest,event=b.runEvent;
 const apply=()=>{for(const rule of s.autoEdits||[])applyAutomaticEdit(s,rule);};
 b.makeRequest=function(...args){apply();recomputeSelectionConstraints(this);return request.apply(this,args);};
 b.runEvent=function(name,...args){const result=event.call(this,name,...args);if(name==='SwitchIn')apply();return result;};
}

function refreshEffectChoices(s,side){refreshEditedRequests(s);s.stream.battle.sendUpdates();}

function editorRoster(side){return side.pokemon.slice().sort((a,b)=>(a.qolTeamSlot??a.position)-(b.qolTeamSlot??b.position));}

function recomputeSelectionConstraints(b){
 if(b.turn<1)return;
 for(const p of b.getAllActive()){
  p.maybeDisabled=false;p.maybeLocked=false;
  for(const slot of p.moveSlots){slot.disabled=false;slot.disabledSource='';}
  b.runEvent('DisableMove',p);
  for(const slot of p.moveSlots){const move=b.dex.getActiveMove(slot.id);b.singleEvent('DisableMove',move,null,p);if(move.flags.cantusetwice&&p.lastMove?.id===slot.id)p.disableMove(slot.id);}
  p.trapped=p.maybeTrapped=false;b.runEvent('TrapPokemon',p);
  if(!p.knownType||b.dex.getImmunity('trapped',p))b.runEvent('MaybeTrapPokemon',p);
 }
}
function refreshEditedRequests(s){
 const b=s.stream.battle;if(b.ended||b.requestState!=='move')return;
 recomputeSelectionConstraints(b);const next=b.getRequests('move');
 for(let i=0;i<b.sides.length;i++){
  const side=b.sides[i],old=side.activeRequest,fresh=next[i];
  if(!old||old.wait||JSON.stringify(old.active)===JSON.stringify(fresh.active))continue;
  side.clearChoice();side.emitRequest(fresh);
 }
 b.sendUpdates();
}


// Shared clients use the actual format's timer configuration.
const sharedBaseFormat=methods.format;
methods.format=async function(format){
 const checked=await sharedBaseFormat(format),resolved=Dex.formats.get(checked.format),rules=Dex.formats.getRuleTable(resolved);
 return {...checked,gameType:resolved.gameType,timerSettings:rules.timer?.[0]?JSON.parse(JSON.stringify(rules.timer[0])):null};
};
methods.tie=async function(){const s=current();await s.stream.write('>forcetie');return result(s);};
const baseSandboxCatalog=methods.catalog;
methods.catalog=async function(kind,...args){if(kind==='effects')return sandboxConditionNames(current().stream.battle);return baseSandboxCatalog.call(this,kind,...args);};
methods.timeout=async function({side}){if(side!=='p1'&&side!=='p2')throw Error('Invalid timer side.');const s=current();await s.stream.write('>'+side+' default');return result(s);};

// Set edits update the displayed identity/statbar without pretending that a
// battle move changed the Pokémon's type or healed/damaged it.
syncPokemon=function(b,p,prior){
 const details=prior.details!==p.details;
 if(details)b.add('detailschange',p,p.details,'[qolinstant]');
 if(prior.status!==p.status){if(prior.status)b.add('-curestatus',p,prior.status,'[silent]');if(p.status)b.add('-status',p,p.status,'[silent]');}
 if(prior.hp!==p.hp||prior.maxhp!==p.maxhp)b.add('-sethp',p,p.getHealth,'[silent]','[qolinstant]');
 if(!details&&prior.types!==p.getTypes(true).join('/'))b.add('-start',p,'typechange',p.getTypes(true).join('/'),'[silent]');
 for(const [stat,value]of Object.entries(p.boosts))if(prior.boosts?.[stat]!==value)b.add('-setboost',p,stat,value,'[silent]');
 if(prior.item!==p.item){if(prior.item)b.add('-enditem',p,b.dex.items.get(prior.item).name,'[silent]');if(p.item)b.add('-item',p,b.dex.items.get(p.item).name,'[silent]');}
 if(details||prior.ability!==p.ability){if(p.ability)b.add('-ability',p,b.dex.abilities.get(p.ability).name,'[silent]');else if(prior.ability)b.add('-endability',p,'[silent]');}
};

const nativeInstallRng=installRng;
installRng=function(b,s){
 nativeInstallRng(b,s);s.qolForcedMoves=[];
 const resolve=b.queue.resolveAction;
 b.queue.resolveAction=function(action,...args){
  const forced=action?.choice==='move'&&s.qolForcedMoves.find(rule=>rule.turn===b.turn&&rule.pokemon===action.pokemon);
  if(forced){s.qolForcedMoves=s.qolForcedMoves.filter(rule=>rule!==forced);const move=b.dex.getActiveMove(forced.move);move.qolForced=true;action={...action,moveid:forced.move,move,targetLoc:0,zmove:undefined,maxMove:undefined,priority:undefined};}
  return resolve.call(this,action,...args);
 };
 const runMove=b.actions.runMove;
 b.actions.runMove=function(move,pokemon,...args){
  if(!move?.qolForced)return runMove.call(this,move,pokemon,...args);
  const deduct=pokemon.deductPP;
  pokemon.deductPP=function(selected,...rest){return toID(selected?.id||selected)===move.id&&!this.moveSlots.some(slot=>slot.id===move.id)?1:deduct.call(this,selected,...rest);};
  try{return runMove.call(this,move,pokemon,...args);}finally{pokemon.deductPP=deduct;}
 };
};
const nativeSandboxCommand=sandboxCommand;
sandboxCommand=async function(s,entry){
 const health=/^\/set\s+(?:hp|health)\s+(\d+)(?:\s+(me|opp))?\s*$/i.exec(entry.text);
 if(health){const b=s.stream.battle,percent=number(Number(health[1]),1,100,'HP percentage'),side=b[health[2]?.toLowerCase()==='opp'?(entry.side==='p1'?'p2':'p1'):entry.side],active=side.active.filter(p=>p&&!p.fainted);if(b.ended||b.turn<1)throw Error('Set HP after team preview and before the battle ends.');if(!active.length)throw Error('No unfainted active Pokémon; use /set revive first.');for(const p of active){const prior=pokemonView(p);p.hp=Math.max(1,Math.ceil(p.maxhp*percent/100));syncPokemon(b,p,prior);}if(side.activeRequest)side.emitRequest({...side.activeRequest,side:side.getRequestData()});b.sendUpdates();return;}
 const switchCommand=/^\/set\s+switch\s+(.+?)(?:\s+(me|opp))?\s*$/i.exec(entry.text);
 if(switchCommand){
  const b=s.stream.battle,sideId=switchCommand[2]?.toLowerCase()==='me'?entry.side:(entry.side==='p1'?'p2':'p1'),side=b[sideId];
  if(b.ended||b.turn<1)throw Error('Switch after team preview and before the battle ends.');
  if(side.active.length!==1)throw Error('Use the native switch controls for a multi-active battle.');
  const value=switchCommand[1].trim().replace(/^\[|\]$/g,''),roster=editorRoster(side);
  let target;
  if(/^\d+$/.test(value))target=roster[number(Number(value),1,roster.length,'Original team slot')-1];
  else{const matches=roster.filter(p=>[p.name,p.species.name,p.species.baseSpecies].some(name=>toID(name)===toID(value)));if(matches.length!==1)throw Error(matches.length?'Multiple Pokémon match; use an original team slot.':'No Pokémon on that team matches '+value+'.');target=matches[0];}
  if(target.fainted||!target.hp)throw Error('That Pokémon has fainted.');
  if(target.isActive)throw Error('That Pokémon is already active.');
  if(!b.actions.switchIn(target,0,null,true))throw Error('The switch was prevented.');
  b.resolveFaints();if(!b.ended){for(const player of b.sides)player.clearChoice();b.makeRequest(b.sides.some(player=>player.active.some(p=>p?.fainted))?'switch':'move');}b.sendUpdates();return;
 }
 if(await sandboxConditionCommand(s,entry))return;
 const heaven=/^\/set\s+(?:auto\s*)?heaven(?:\s+(me|opp))?(?:\s+(on|off))?(?:\s+(auto))?\s*$/i.exec(entry.text);
 if(heaven){const side=heaven[1]?.toLowerCase()==='opp'?(entry.side==='p1'?'p2':'p1'):entry.side,enabled=heaven[2]?.toLowerCase()!=='off',automatic=/auto/i.test(entry.text);if(s.stream.battle.ended)throw Error('Rewind before editing an ended battle.');if(!enabled){setAutomaticEdit(s,'heaven',side,{kind:'heaven'},false);applyHeaven(s,side,false);}else if(automatic)setAutomaticEdit(s,'heaven',side,{kind:'heaven',enabled:true},true);else applyHeaven(s,side,true);refreshEffectChoices(s,side);return;}
 const match=/^\/set\s+move\s+(.+?)\s+(opp|me)\s*$/i.exec(entry.text);
 if(!match)return nativeSandboxCommand(s,entry);
 const b=s.stream.battle;if(b.ended||b.turn<1||b.requestState!=='move')throw Error('Override a move while this turn is choosing moves.');
 const move=b.dex.moves.get(match[1]);if(!move.exists)throw Error('Unknown move: '+match[1]);
 const side=match[2].toLowerCase()==='opp'?(entry.side==='p1'?'p2':'p1'):entry.side;
 if(!['p1','p2'].includes(side))throw Error('Invalid player side.');
 const pokemon=b[side].active[0];if(!pokemon||pokemon.fainted)throw Error('That side has no active Pokémon.');
 s.qolForcedMoves=s.qolForcedMoves.filter(rule=>rule.turn===b.turn&&rule.pokemon!==pokemon);
 s.qolForcedMoves.push({turn:b.turn,pokemon,move:move.id});
 // No log line, request refresh, altered move slot or opponent notification.
};

const HEAVEN_EFFECTS=['flashfire','focusenergy','laserfocus','aquaring','magnetrise','charge','defensecurl','stockpile','helpinghand','protect','endure'];
const HEAVEN_SCREENS=['reflect','lightscreen','auroraveil','safeguard','mist','tailwind','luckychant'];
function applyHeaven(s,sideId,enabled){
 const b=s.stream.battle,side=b[sideId];if(!side)throw Error('Invalid player side.');
 for(const p of (enabled?side.active:side.pokemon).filter(p=>p&&!p.fainted)){
  if(enabled){setSandboxStatus(b,p,'');for(const effect of HELL_EFFECTS)if(p.volatiles[effect])removeSandboxCondition(b,p,effect);const prior=pokemonView(p);p.hp=p.maxhp;syncPokemon(b,p,prior);}
  for(const stat of Object.keys(p.boosts)){const amount=enabled?6:0;if(p.boosts[stat]!==amount){p.boosts[stat]=amount;b.add('-setboost',p,stat,amount,'[silent]');}}
  for(const effect of [...HEAVEN_EFFECTS,...(!enabled?['ingrain']:[])]){if(!enabled){removeSandboxCondition(b,p,effect);continue;}if(p.volatiles[effect]||!b.dex.conditions.get(effect).exists)continue;const move=b.dex.moves.get(effect);p.addVolatile(effect,p,move.exists?move:b.dex.moves.get('helpinghand'));}
  if(enabled&&p.volatiles.stockpile)p.volatiles.stockpile.layers=3;
 }
 for(const condition of HEAVEN_SCREENS){if(enabled){if(!side.sideConditions[condition])side.addSideCondition(condition,side.active.find(Boolean));}else side.removeSideCondition(condition);}
 b.sendUpdates();
}
const nativeApplyAutomaticEdit=applyAutomaticEdit;
applyAutomaticEdit=function(s,rule){if(s.stream.battle.ended||s.stream.battle.turn<1)return;if(rule.kind==='heaven')return applyHeaven(s,rule.side,rule.enabled);if(rule.kind==='qolcondition')return applySandboxCondition(s,rule.side,rule.value,rule.enabled,false);return nativeApplyAutomaticEdit(s,rule);};

// Resolve native conditions from the selected generation instead of maintaining
// a small, drifting list of effects. Field and side conditions use existing commands.
function sandboxConditionNames(b){
 const names=new Set(Object.keys(b.dex.data.Conditions));
 for(const move of b.dex.moves.all())if(move.condition)names.add(move.id);
 for(const ability of b.dex.abilities.all())if(ability.condition)names.add(ability.id);
 return [...names].filter(id=>{const c=b.dex.conditions.get(id);return c.exists&&!['brn','par','slp','frz','psn','tox','frostbite'].includes(id)&&!c.onSideStart&&!c.onFieldStart&&!c.onWeather&&!['Weather','Status'].includes(c.effectType)&&!['arceus','silvally','zacian','zamazenta','futuremove','healreplacement','rolloutstorage','commanded','commanding','trapper','twoturnmove','lockedmove','gem','stall'].includes(id);}).sort();
}
function removeSandboxCondition(b,p,id){
 // Perish Song's natural expiry faints the Pokémon; curing it must not do that.
 if(id==='perishsong'&&p.volatiles[id]){delete p.volatiles[id];b.add('-end',p,'Perish Song','[silent]');return;}
 if(!p.volatiles[id])return;
 const offset=b.log.length;p.removeVolatile(id);
 if(!b.log.slice(offset).some(line=>line.startsWith('|-end|'+p+'|')))b.add('-end',p,b.dex.conditions.get(id).name,'[silent]');
}
function applySandboxCondition(s,sideId,id,enabled,strict=true){
 const b=s.stream.battle,side=b[sideId],active=side?.active.filter(p=>p&&!p.fainted)||[];
 if(!active.length){if(strict)throw Error('That side has no active Pokémon.');return;}
 const source=b[sideId==='p1'?'p2':'p1'].active.find(p=>p&&!p.fainted)||active[0];
 for(const p of active){
  if(!enabled){removeSandboxCondition(b,p,id);continue;}
  if(p.volatiles[id])continue;
  const aliases={partiallytrapped:'bind',trapped:'meanlook',mustrecharge:'hyperbeam',choicelock:p.lastMove?.id||'tackle'};
  const move=b.dex.moves.get(aliases[id]||id);
  if(!p.addVolatile(id,source,move.exists?move:b.dex.moves.get('tackle'))&&strict)throw Error('Cannot apply '+id+' now: its native prerequisites must be met.');
  if(id==='perishsong'&&p.volatiles[id])b.add('-start',p,'perish3','[silent]');
 }
 b.sendUpdates();
}
async function sandboxConditionCommand(s,entry){
 const text=String(entry.text).trim();if(!/^\/set\s+/i.test(text))return false;
 const b=s.stream.battle;if(b.ended)throw Error('Rewind before editing an ended battle.');
 let words=text.replace(/^\/set\s+/i,'').toLowerCase().split(/\s+/);
 if(words.length===1&&['effects','statuses'].includes(words[0]))return true;
 const target=words.includes('me')?entry.side:words.includes('opp')?(entry.side==='p1'?'p2':'p1'):entry.side==='p1'?'p2':'p1';
 if(words.includes('me')&&words.includes('opp'))throw Error('Choose either me or opp.');
 const enabled=!words.includes('off'),automatic=words.includes('auto');
 words=words.filter(w=>!['me','opp','on','off','auto'].includes(w));
 const explicit=['effect','volatile'].includes(words[0]),statusPrefix=words[0]==='status';
 if(explicit||statusPrefix)words.shift();
 const alias={infatuation:'attract',seeded:'leechseed',trapping:'partiallytrapped',recharge:'mustrecharge',drowsy:'yawn',perish:'perishsong',sub:'substitute',confused:'confusion',frozen:'freeze',paralyzed:'paralysis',burned:'burn',poisoned:'poison',asleep:'sleep'};
 const raw=toID(words.join('')),id=alias[raw]||raw;
 const statuses={burn:'brn',brn:'brn',paralysis:'par',par:'par',poison:'psn',psn:'psn',toxic:'tox',tox:'tox',sleep:'slp',slp:'slp',freeze:'frz',frz:'frz',frostbite:'frostbite',cure:'',healthy:''};
 if(statusPrefix||Object.hasOwn(alias,raw)&&Object.hasOwn(statuses,id)){
  if(!Object.hasOwn(statuses,id))throw Error('Unknown major status: '+id);
  const value=enabled?statuses[id]:'';if(value&&!b.dex.conditions.get(value).exists)throw Error('That status is unavailable in this generation.');
  if(automatic)setAutomaticEdit(s,'status:'+id,target,{kind:'status',value},enabled);else{for(const p of b[target].active.filter(p=>p&&!p.fainted))setSandboxStatus(b,p,value);b.sendUpdates();}return true;
 }
 const names=sandboxConditionNames(b);if(!explicit&&!names.includes(id))return false;
 if(!names.includes(id))throw Error('Unknown temporary effect. Use /set effects for available names.');
 if(automatic){setAutomaticEdit(s,'effect:'+id,target,{kind:'qolcondition',value:id,enabled:true},enabled);if(!enabled)applySandboxCondition(s,target,id,false);}
 else applySandboxCondition(s,target,id,enabled);
 refreshEffectChoices(s,target);return true;
}

const nativeSandboxCatalog=methods.catalog;
methods.catalog=async function(kind,...args){if(kind==='effects')return sandboxConditionNames(current().stream.battle);return nativeSandboxCatalog(kind,...args);};

function withoutTera(value){
 if(Array.isArray(value))return value.map(withoutTera);
 if(!value||typeof value!=='object')return value;
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['teraType','terastallized','canTerastallize'].includes(key)).map(([key,item])=>[key,withoutTera(item)]));
}
const nativeResult=result;
const nativeInspectSandbox=inspectSandbox;
inspectSandbox=function(s){const value=nativeInspectSandbox(s),b=s.stream.battle;value.teraAllowed=b.gen>=9&&!b.ruleTable.has('terastalclause');if(value.teraAllowed)return value;const hidden=withoutTera(value);for(const team of hidden.sides)team.paste=team.paste.replace(/^Tera Type:.*\n?/gm,'');return hidden;};
result=function(s){
 const value=nativeResult(s),b=s.stream.battle;value.sandbox.teraAllowed=b.gen>=9&&!b.ruleTable.has('terastalclause');
 if(!value.sandbox.teraAllowed){value.requests=withoutTera(value.requests);value.sandbox=withoutTera(value.sandbox);for(const team of value.sandbox.sides)team.paste=team.paste.replace(/^Tera Type:.*\n?/gm,'');for(const side of ['p1','p2'])value.frames[side]=value.frames[side].map(line=>line.startsWith('|request|')?'|request|'+JSON.stringify(withoutTera(JSON.parse(line.slice(9)))):line);}
 return value;
};

// This extension executes only inside the isolated sandbox simulator Worker.
const NUCLEAR_SANDBOX_MOVE={num:-10001,name:'Nuclear Bomb',accuracy:100,basePower:1000,category:'Special',pp:64,noPPBoosts:true,ignoreImmunity:true,onEffectiveness(typeMod,target,type){return type===target.getTypes()[0]?1:0;},priority:7,flags:{protect:1,mirror:1},target:'normal',type:'Fire',onModifyType(move){move.type='Fairy';},onTryMove(pokemon,target,move){move.type='Fairy';},gen:1,isNonstandard:'Custom',shortDesc:'Sandbox only. Displayed as Fire; resolves as Fairy, always super effective (2x), 64 PP.'};
function installSandboxNuclearDex(dex){
 if(dex.data.Moves.nuclearbomb)return;
 dex.data.Moves.nuclearbomb={...NUCLEAR_SANDBOX_MOVE,flags:{...NUCLEAR_SANDBOX_MOVE.flags}};
 dex.moves.moveCache?.delete('nuclearbomb');dex.moves.allCache=null;
}
const nuclearCheckedSet=checkedSet;
checkedSet=function(b,set){installSandboxNuclearDex(b.dex);installSandboxNuclearDex(Dex.forFormat('gen'+b.dex.gen+'customgame'));return nuclearCheckedSet(b,set);};
const nuclearInstallRng=installRng;
installRng=function(b,s){installSandboxNuclearDex(b.dex);return nuclearInstallRng(b,s);};
const nuclearSandboxCommand=sandboxCommand;
sandboxCommand=async function(s,entry){
 const match=/^\/set\s+(?:nuclearbomb|nuclear\s+bomb)(?:\s+(me|opp))?\s*$/i.exec(entry.text);
 if(!match)return nuclearSandboxCommand(s,entry);
 const b=s.stream.battle,side=match[1]?.toLowerCase()==='opp'?(entry.side==='p1'?'p2':'p1'):entry.side;
 if(b.ended||b.turn<1)throw Error('Teach Nuclear Bomb after team preview and before the battle ends.');
 for(const p of b[side].active.filter(p=>p&&!p.fainted)){
  if(p.moveSlots.some(slot=>slot.id==='nuclearbomb'))continue;
  const moves=p.set.moves.slice();if(moves.length<4)moves.push('Nuclear Bomb');else moves[3]='Nuclear Bomb';
  changeSet(s,p,{...p.set,moves});
 }
 refresh(s);
};

// Manual item changes are edits, not consumption/removal events.
const qolEditedSyncPokemon=syncPokemon;
syncPokemon=function(b,p,prior){
 const add=b.add;
 b.add=function(...args){if(['-item','-enditem'].includes(args[0])&&args[1]===p)args.push('[qolinstant]');return add.apply(this,args);};
 try{return qolEditedSyncPokemon(b,p,prior);}finally{b.add=add;}
};
// Scope the bypass to execution of this sandbox-only move. Never remove terrain
// or mutate ability data: normal moves immediately regain all ordinary checks.
const qolNuclearInstall=installRng;
installRng=function(b,s){
 qolNuclearInstall(b,s);
 const handlers=b.findEventHandlers,run=b.actions.runMove;
 b.findEventHandlers=function(...args){const values=handlers.apply(this,args);return s.qolNuclearResolving?values.filter(h=>h.effect?.effectType!=='Ability'&&h.effect?.id!=='psychicterrain'):values;};
 b.actions.runMove=function(move,pokemon,...args){
  if(toID(move?.id||move)!=='nuclearbomb')return run.call(this,move,pokemon,...args);
  const previous=s.qolNuclearResolving;s.qolNuclearResolving=true;
  const restores=[];
  for(const side of b.sides)for(const p of side.pokemon){const own=Object.hasOwn(p,'ignoringAbility'),original=p.ignoringAbility;p.ignoringAbility=()=>true;restores.push(()=>{if(own)p.ignoringAbility=original;else delete p.ignoringAbility;});}
  try{return run.call(this,move,pokemon,...args);}finally{for(const restore of restores)restore();s.qolNuclearResolving=previous;}
 };
};

// Emit only display data. All callbacks and battle mechanics remain in this Worker.
const compatNativeResult=result;
result=function(s){
 const value=compatNativeResult(s);if(!s.cfg?.shared)return value;
 const moves=new Map(),dex=s.stream.battle.dex;
 for(const side of value.sandbox.sides)for(const p of side.pokemon)for(const slot of p.moves||[]){const move=dex.moves.get(slot.id);if(!move.exists)continue;moves.set(move.id,{id:move.id,name:move.name,type:move.type,category:move.category,basePower:move.basePower,accuracy:move.accuracy,pp:move.pp,priority:move.priority,target:move.target,noPPBoosts:!!move.noPPBoosts,shortDesc:String(move.shortDesc||'').replace(/<[^>]*>/g,'').slice(0,500)});}
 value.definitions={schema:1,moves:[...moves.values()]};return value;
};

// A sandbox type override belongs to this Pokemon, survives switches/reloads,
// and never changes shared Dex species data or another Pokemon's types.
const qolNativeTypes=Pokemon.prototype.getTypes;
Pokemon.prototype.getTypes=function(...args){return this.qolSandboxTypes&&(args[1]||!this.terastallized||this.terastallized==='Stellar')?this.qolSandboxTypes.slice():qolNativeTypes.apply(this,args);};
const qolTypeInstall=installRng;
installRng=function(b,s){
 qolTypeInstall(b,s);
 const add=b.add;
 b.add=function(...args){
  const value=add.apply(this,args),p=args[1];
  if(['switch','drag','replace'].includes(args[0])&&p?.qolSandboxTypes)add.call(this,'-start',p,'typechange',p.qolSandboxTypes.join('/'),'[silent]');
  return value;
 };
};
const qolTypeCommand=sandboxCommand;
sandboxCommand=async function(s,entry){
 if(!/^\/set\s+types?(?:\s|$)/i.test(entry.text))return qolTypeCommand(s,entry);
 const b=s.stream.battle;
 if(b.ended||b.turn<1)throw Error('Set types after team preview and before the battle ends.');
 if(!['p1','p2'].includes(entry.side))throw Error('Invalid player side.');
 const words=singleLine(entry.text,'type command',250).trim().split(/\s+/).slice(2);
 const targets=words.filter(w=>/^(me|opp)$/i.test(w));
 if(targets.length>1)throw Error('Choose either me or opp.');
 const side=b[targets[0]?.toLowerCase()==='opp'?(entry.side==='p1'?'p2':'p1'):entry.side];
 let values=words.filter(w=>! /^(me|opp)$/i.test(w)),slot=null;
 if(/^\d+$/.test(values[0]||''))slot=Number(values.shift());
 const roster=editorRoster(side),p=slot===null?side.active[0]:roster[number(slot,1,roster.length,'Original team slot')-1];
 if(!p)throw Error('No Pokemon at that slot.');
 const reset=values.length===1&&/^(reset|clear|off)$/i.test(values[0]);
 let types=[];
 if(!reset){
  const names=values.join(' ').split(/[\s/,]+/).filter(Boolean);
  if(!names.length)throw Error('Use /set type [team slot] [me/opp] Fire Flying, or reset.');
  for(const name of names){const type=b.dex.types.get(name);if(!type.exists||type.name==='Stellar')throw Error('Unknown base type: '+name+'.');if(!types.includes(type.name))types.push(type.name);}
 }
 p.qolSandboxTypes=reset?null:types;
 p.setType(reset?p.species.types:types,true);
 if(p.isActive)b.add('-start',p,'typechange',p.getTypes().join('/'),'[silent]');
 refreshEditedRequests(s);b.sendUpdates();
};

/* QOL_SANDBOX_OM_EDITS_START */
// Shared by the builder and bundled simulator: no tier-based God selection.
function qolChampionsGod(dex, set) {
    if (!set?.species) return null;
    let species = dex.species.get(set.species);
    if (!species?.exists) return null;
    if (typeof species.battleOnly === 'string') species = dex.species.get(species.battleOnly);
    const item = dex.items.get(set.item || '');
    const mega = typeof item.megaStone === 'string'
        ? (!item.megaEvolves || item.megaEvolves === species.name ? item.megaStone : '')
        : item.megaStone?.[species.name];
    if (mega) {
        const forme = dex.species.get(mega);
        if (forme?.exists) return forme;
    }
    if (species.baseSpecies === 'Palafin' && String(set.ability).toLowerCase().replace(/[^a-z0-9]/g, '') === 'zerotohero') {
        const forme = dex.species.get('Palafin-Hero');
        if (forme?.exists) return forme;
    }
    return null;
}
function qolChampionsGiftRule() {
    return {
        name: 'Godly Gift Champions Mod', effectType: 'Rule',
        desc: 'One permanent forme-changing God donates its post-change base stats by team slot.',
        onValidateTeam(team) {
            const gods = team.filter(set => qolChampionsGod(this.dex, set));
            if (gods.length > 1) return ['You have too many Gods. Only one permanent forme-changing God is allowed.'];
            const problems = [];
            for (const set of team) {
                const species = this.dex.species.get(set.species);
                if (['Baxcalibur', 'Medicham'].includes(species.baseSpecies) && !qolChampionsGod(this.dex, set)) {
                    problems.push(`${species.baseSpecies} can only be used as a God with its Mega Stone.`);
                }
            }
            return problems.length ? problems : undefined;
        },
        onBegin() {
            for (const side of this.sides) {
                const set = side.team.find(set => qolChampionsGod(this.dex, set)) || side.team[0];
                const god = qolChampionsGod(this.dex, set) || this.dex.species.get(set.species);
                this.add('-message', `${side.name}'s God is ${god.name}!`);
            }
        },
        onModifySpeciesPriority: 3,
        onModifySpecies(species, target, source) {
            if (source || !target?.side) return;
            const team = target.side.team;
            const god = team.find(set => qolChampionsGod(this.dex, set)) || team[0];
            if (target.set === god) return;
            const stat = this.dex.stats.ids()[team.indexOf(target.set)];
            if (!stat) return;
            const donor = qolChampionsGod(this.dex, god) || this.dex.species.get(god.species);
            const result = this.dex.deepClone(species);
            result.baseStats[stat] = donor.baseStats[stat];
            result.bst = Object.values(result.baseStats).reduce((a, b) => a + b, 0);
            return result;
        },
    };
}

Dex.data.Rulesets.godlygiftchampionsmod=qolChampionsGiftRule();
// Local-only composition. Reuse upstream MnM transformation scripts/items,
// keeping Champions' roster, stat points, PP and changed battle mechanics.
const qolMnmChampionsDexName='championsqolmixandmega';
function qolMnmChampionsDex(){
 const existing=Dex.dexes[qolMnmChampionsDexName];if(existing)return existing;
 const champions=Dex.mod('champions');
 const moduleRoot='/ps/data/mods/'+Dex.formats.get('gen9championsmixandmega').mod;
 const scripts=load(moduleRoot+'/scripts').Scripts;
 const items=load(moduleRoot+'/items').Items;
 const dex=new Dex.constructor(qolMnmChampionsDexName),data={...champions.data};
 data.Items={...champions.data.Items};data.FormatsData={...champions.data.FormatsData};
 for(const [id,override]of Object.entries(items)){
  const {inherit,...values}=override;data.Items[id]={...champions.data.Items[id],...values};
 }
 for(const [id,raw]of Object.entries(data.Items)){
  if(!raw.megaStone&&!raw.onDrive&&!(raw.onPlate&&!raw.zMove)&&!raw.onMemory&&!(raw.forcedForme&&!raw.zMove)&&!raw.isPrimalOrb&&!id.startsWith('rusted'))continue;
  data.Items[id]={...raw,onTakeItem:false,isNonstandard:null};
  for(const forme of Object.values(raw.megaStone||{})){
   const key=toID(forme);data.FormatsData[key]={...data.FormatsData[key],isNonstandard:null};
  }
 }
 data.Scripts={...champions.data.Scripts,...scripts,inherit:'champions',init:undefined,
  actions:{...champions.data.Scripts.actions,...scripts.actions},
  pokemon:{...champions.data.Scripts.pokemon,...scripts.pokemon}};
 data.Rulesets={...champions.data.Rulesets,mixandmegachampionsmod:Dex.data.Rulesets.mixandmegachampionsmod};
 dex.dataCache=data;dex.gen=9;dex.parentMod='champions';Dex.dexes[qolMnmChampionsDexName]=dex;
 return dex;
}
const qolNativeMnmFormat=Dex.formats.get('gen9mixandmega');
Dex.data.Rulesets.mixandmegachampionsmod={
 name:'Mix and Mega Champions Mod',effectType:'Rule',
 desc:'Mix and Mega transformations with Champions mechanics.',
 onValidateTeam:qolNativeMnmFormat.onValidateTeam,
 onBegin:qolNativeMnmFormat.onBegin,
 onSwitchIn:qolNativeMnmFormat.onSwitchIn,
 onSwitchOut:qolNativeMnmFormat.onSwitchOut,
};
const qolMnmOriginalFormatGet=Dex.formats.get;
const qolMnmComposedFormats=new Map();
Dex.formats.get=function(...args){
 const format=qolMnmOriginalFormatGet.apply(this,args);
 let active=false;
 for(const raw of format.customRules||[]){
  if(toID(raw)==='mixandmegachampionsmod')active=!raw.trim().startsWith('!');
 }
 if(!active||format.mod===qolMnmChampionsDexName)return format;
 if(format.mod!=='champions')throw Error('Mix and Mega Champions Mod requires a Champions base format.');
 qolMnmChampionsDex();
 const key=format.id+'@@@'+format.customRules.join(',');
 if(qolMnmComposedFormats.has(key))return qolMnmComposedFormats.get(key);
 const composed=new format.constructor({...format,mod:qolMnmChampionsDexName,ruleTable:null});
 if(qolMnmComposedFormats.size>=64)qolMnmComposedFormats.delete(qolMnmComposedFormats.keys().next().value);
 qolMnmComposedFormats.set(key,composed);return composed;
};

// Refresh per-Pokemon OM state after manual edits without rerunning onBegin
// globally (which would replay unrelated boosts and transformations).
function qolSandboxNativeInnates(b,p){
 const abilities=p.species.abilities;
 if(p.ability===toID(abilities.S))return [];
 return Object.keys(abilities).filter(key=>key!=='S'&&(key!=='H'||!p.species.unreleasedHidden))
  .map(key=>toID(abilities[key])).filter(ability=>ability!==p.ability);
}
function qolSandboxReplaceInnates(b,p,next,key){
 const previous=p.m[key]||[],names=key==='innates'?next.map(id=>'ability:'+id):next;
 const oldNames=key==='innates'?previous.map(id=>'ability:'+id):previous;
 if(JSON.stringify(previous)===JSON.stringify(next))return false;
 p.m[key]=next.slice();
 for(const effect of oldNames)if(!names.includes(effect)&&p.volatiles[effect])p.removeVolatile(effect);
 if(p.isActive&&p.hp&&!p.fainted)for(const effect of names)if(!p.volatiles[effect])p.addVolatile(effect,p,b.dex.abilities.get(effect.slice(8)));
 return true;
}
const qolOmOriginalChangeSet=changeSet;
changeSet=function(s,p,set){
 const b=s.stream.battle,oldSpecies=p.baseSpecies.id,oldSetSpecies=toID(p.set.species),oldAbility=p.baseAbility,poke=b.dex.currentMod==='pokebilities';
 const previousStarts=s.editStarts;
 // End obsolete innates and install the new pool before primary ability/item
 // Start callbacks run; existing multi-team edit transactions keep their queue.
 if(poke&&!previousStarts)s.editStarts=[];
 try{
  qolOmOriginalChangeSet(s,p,set);
  if(oldSpecies!==p.baseSpecies.id||oldAbility!==p.baseAbility){
   if(poke)qolSandboxReplaceInnates(b,p,qolSandboxNativeInnates(b,p),'innates');
   if(oldSetSpecies!==toID(p.set.species)&&Object.hasOwn(p.m,'originalSpecies'))p.m.originalSpecies=b.dex.species.get(p.set.species).name;
  }
  if(poke&&!previousStarts){const starts=s.editStarts;s.editStarts=null;for(const start of starts)start();}
 }finally{if(poke)s.editStarts=previousStarts;}
};
const qolOmOriginalSandboxEdit=sandboxEdit;
sandboxEdit=async function(s,entry){
 const before=new Set(s.stream.battle.sides.flatMap(side=>side.pokemon));
 await qolOmOriginalSandboxEdit(s,entry);
 if(!['pokemon','team','teams'].includes(entry.kind))return;
 const b=s.stream.battle;let changed=false;
 if(b.dex.currentMod==='pokebilities')for(const side of b.sides)for(const p of side.pokemon)if(!before.has(p)){
  // Includes newly added bench slots, which never ran the format's onBegin.
  changed=qolSandboxReplaceInnates(b,p,qolSandboxNativeInnates(b,p),'innates')||changed;
 }
 if(b.dex.currentMod==='sharedpower'){
  const format=b.format.getSharedPower?b.format:b.dex.formats.get('gen9sharedpower');
  for(const side of b.sides)for(const p of side.pokemon){
   const next=[...format.getSharedPower(p)].map(id=>'ability:'+toID(id));
   changed=qolSandboxReplaceInnates(b,p,next,'abils')||changed;
  }
 }
 if(changed){refreshEditedRequests(s);b.sendUpdates();}
};

/* QOL_SANDBOX_OM_EDITS_END */


const sessions=new WeakMap();
function serverSnapshot(s){return {sandbox:inspectSandbox(s),turn:s.stream.battle.turn,ended:s.stream.battle.ended,rules:s.rules};}
function serverReply(stream,side,packet){stream.push('sideupdate\n'+side+'\n|customsandbox|'+JSON.stringify(packet));}
exports.write=async function(stream,chunk){
 for(const line of chunk.split('\n')){
  if(!line.startsWith('>customsandbox ')){
   await stream._writeNative(line);
   const state=sessions.get(stream.battle);if(state)for(const side of state.subscribers||[])serverReply(stream,side,{state:serverSnapshot(state)});
   continue;
  }
  let side='p1';try{
   const entry=JSON.parse(line.slice(15));side=entry.side;
   if(!['p1','p2'].includes(side))throw Error('Invalid player side.');
   const b=stream.battle;if(!b)throw Error('The battle has not started.');
   let s=sessions.get(b);if(!s){
    // Local sandbox starts assign these slots; native server starts do not.
    // Team edits must retain every existing Pokemon and its original identity.
    for(const player of b.sides)for(const p of player.pokemon){const original=player.team.indexOf(p.set);p.qolTeamSlot??=original>=0?original:p.position;}
    s={stream,autoEdits:[],rules:[],requests:{p1:null,p2:null},history:[],checkpoints:new Map(),cfg:{format:b.format.id},warnings:[]};sessions.set(b,s);installRng(b,s);installAutomaticEdits(b,s);
   }
   s.subscribers??=new Set();session=s;
   if(entry.method==='unsubscribe'){s.subscribers.delete(side);continue;}
   if(entry.method==='subscribe'){s.subscribers.add(side);serverReply(stream,side,{state:serverSnapshot(s)});continue;}
   let answer;
   try{
    if(entry.method==='inspect')answer=serverSnapshot(s);
    else if(entry.method==='catalog')answer=await methods.catalog(...(entry.args||[]));
    else if(entry.method==='checkTeams'){checkSandboxTeams(s,entry.args?.[0]);answer={valid:true};}
    else if(entry.method==='act'){
     if(b.ended||b.turn<1)throw Error('Start the battle before editing it.');
     const edit=entry.args?.[0];if(!edit||!['edit','rng','unrng'].includes(edit.type))throw Error('Unsupported battle editor action.');
     // Native choices and turn progression continue through the regular server.
     await action(s,edit);refreshEditedRequests(s);b.sendUpdates();answer=serverSnapshot(s);
    }else{
     if(entry.method||typeof entry.text!=='string'||entry.text.length>250||/[\r\n\x00]/.test(entry.text)||!/^\/set(?:\s|$)/i.test(entry.text))throw Error('Invalid sandbox command.');
     if(b.ended||b.turn<1)throw Error('Start the battle before using sandbox commands.');
     await sandboxCommand(s,entry);refreshEditedRequests(s);b.sendUpdates();
    }
    if(entry.id)serverReply(stream,side,{id:entry.id,result:answer});
    if(!['catalog','checkTeams','inspect'].includes(entry.method))for(const player of s.subscribers)serverReply(stream,player,{state:serverSnapshot(s)});
   }catch(error){if(entry.id)serverReply(stream,side,{id:entry.id,error:error.message});else throw error;}
  }catch(error){stream.push('sideupdate\n'+(['p1','p2'].includes(side)?side:'p1')+'\n|error|'+String(error.message||error).replace(/[\r\n|]/g,' ').slice(0,250));}
 }
};
