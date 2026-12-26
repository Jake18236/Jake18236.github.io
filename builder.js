window.__qolServerSandbox=true;
// ==UserScript==
// @name         PokÃ©mon Showdown Teambuilder QOL
// @author       jl
// @namespace    https://github.com/Jake18236/showdown-teambuilder-mod
// @version      22.15.59
// @description  Adds Teambuilder and damage calculator support for some OMs
// @match        https://play.pokemonshowdown.com/*
// @match        https://smogtours.psim.us/*
// @match        https://calc.pokemonshowdown.com/*
// @grant        none
// @sandbox      raw
// @inject-into  page
// @run-at       document-start
// @updateURL    https://github.com/Jake18236/Showdown-Teambuilder-Mod/releases/latest/download/showdown-teambuilder.user.js
// @downloadURL  https://github.com/Jake18236/Showdown-Teambuilder-Mod/releases/latest/download/showdown-teambuilder.user.js
// ==/UserScript==

// Maintains native Showdown controls. Self-battles run locally; online team validation uses the server.
//
// FILE LAYOUT
//   Core: constants and mod metadata, room / patch helpers, server banlists,
//         stat and type transforms, search providers and filters, teambuilder
//         patches, battle patches, DOM decorators, and boot.
//   Features: self-challenge, custom format import, usage stats, and calculator OMs.
// Page-context execution keeps native methods and our callbacks in the same
// realm. Retain the window resolver for managers exposing a legacy unsafeWindow.
(function (__qolPageWindow, __qolResourceReader) {
    with (__qolPageWindow) {
(function () {
    'use strict';
    const window = __qolPageWindow;
    const GM_getResourceText = __qolResourceReader;

    const LOG = '[Teambuilder QOL]';
    // Multiple enabled copies must not register another observer/listener tree.
    if (window.__showdownTeambuilderQolRuntime) return;
    window.__showdownTeambuilderQolRuntime = Object.freeze({version: '22.15.58'});

    const IS_DAMAGE_CALC = location.hostname === 'calc.pokemonshowdown.com';

    // ====================================================================
    // 1. CONSTANTS & UTILITIES
    // ====================================================================

    const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
    const BOOSTABLE_STATS = STATS.slice(1); // everything but hp
    const sumStats = (s) => STATS.reduce((n, st) => n + s[st], 0);
    const copy = (obj) => Object.assign({}, obj);
    const clamp255 = (n) => Math.max(1, Math.min(255, n));
    const clampBaseStats = (stats) => {
        if (!stats) return stats;
        const bounded = copy(stats);
        for (const stat of STATS) bounded[stat] = clamp255(bounded[stat]);
        return bounded;
    };
    const listOf = (s) => s.split(/\s+/).filter(Boolean);
    const setOf = (s) => new Set(listOf(s));
    const capitalize = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase();
    const toSearchId = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const dropEmptyHeaders = (rows) =>
    rows.filter((row, i) => row[0] !== 'header' || (rows[i + 1] && rows[i + 1][0] !== 'header'));

    const MOD = {
        TIER_SHIFT: 'tierShift',
        MIX_AND_MEGA: 'mixAndMega',
        BAD_N_BOOSTED: 'badNBoosted',
        GODLY_GIFT: 'godlyGift',
        CROSS_EVOLUTION: 'crossEvolution',
        SCALEMONS: 'scalemons',
        FRANTIC_FUSIONS: 'franticFusions',
        INHERITANCE: 'inheritance',
        REEVOLUTION: 'reevolution',
        FLIPPED: 'flipped',
        THREE_FIFTY_CUP: 'threeFiftyCup',
        NATURE_SWAP: 'natureSwap',
        NO_HOLDS_BARRED: 'noHoldsBarred',
        REVELATIONMONS: 'revelationmons',
        CATEGORY_SWAP: 'categorySwap',
        CAMOMONS: 'camomons',
        BONUS_TYPE: 'bonusType',
        THE_CARD_GAME: 'theCardGame',
        TYPE_SPLIT: 'typeSplit',
        FORTEMONS: 'fortemons',
        SKETCHMONS: 'sketchmons',
        TYPEMONS: 'typemons',
        STABMONS: 'stabmons',
        // Movepool / ability-list mods (no stat changes of their own)
        CONVERGENCE: 'convergence',
        ALPHABET_CUP: 'alphabetCup',
        ALL_MOVES: 'allMoves', // Camove Chaos: every move is legal
        ALMOST_ANY_ABILITY: 'almostAnyAbility',
    };

    // Format matching is keyword based, so prefixes/suffixes such as
    // "nationaldex" (gen9nationaldexmixandmega) don't break detection.
    const formatIdCache = new Map();
    const fmtId = (f) => {
        const raw = String(f || '');
        if (formatIdCache.has(raw)) return formatIdCache.get(raw);
        const id = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (formatIdCache.size >= 128) formatIdCache.delete(formatIdCache.keys().next().value);
        formatIdCache.set(raw, id);return id;
    };
    const fmtHas = (f, ...keys) => {
        const id = fmtId(f);
        return keys.some((k) => id.includes(k));
    };
    const stripGen = (id) => String(id || '').replace(/^gen\d+/, '');
    const NO_HOLDS_BARRED_FORMAT = 'gen9noholdsbarred';
    const isNoHoldsBarredFormat = (format) =>
        /^(?:gen9)?noholdsbarred$/.test(fmtId(String(format || '').split('@@@')[0]));

    // Complete challenge-rule catalog supplied with this version. Presence here means
    // we can parse/name the rule; simulator-only hooks continue to run server-side.
    const SHOWDOWN_RULE_NAMES = Object.freeze([
"Standard AG",
"Standard",
"Standard NEXT",
"Flat Rules",
"Limit Two Restricted",
"Limit One Restricted",
"Standard Doubles",
"Standard OMs",
"Standard NatDex",
"NatDex Mod",
"Standard Draft",
"Obtainable",
"Obtainable Moves",
"Obtainable Abilities",
"Obtainable Formes",
"Obtainable Misc",
"Hoenn Pokedex",
"Sinnoh Pokedex",
"Old Unova Pokedex",
"New Unova Pokedex",
"Kalos Pokedex",
"Old Alola Pokedex",
"New Alola Pokedex",
"Galar Pokedex",
"Isle of Armor Pokedex",
"Crown Tundra Pokedex",
"Galar Expansion Pokedex",
"Paldea Pokedex",
"Kitakami Pokedex",
"Blueberry Pokedex",
"PotD",
"Team Preview",
"Tera Type Preview",
"One vs One",
"Two vs Two",
"Little Cup",
"DC Timer",
"DC Timer Bank",
"Timeout Auto Choose",
"Timer Accelerate",
"Blitz",
"VGC Timer",
"Species Clause",
"Nickname Clause",
"Beat Up Nicknames Mod",
"OHKO Clause",
"Evasion Clause",
"Evasion Abilities Clause",
"Evasion Items Clause",
"Evasion Moves Clause",
"Accuracy Moves Clause",
"Accuracy Trap Clause",
"Sleep Moves Clause",
"Gravity Sleep Clause",
"Endless Battle Clause",
"DryPass Clause",
"Baton Pass Clause",
"One Baton Pass Clause",
"One Boost Passer Clause",
"Baton Pass Stat Clause",
"Speed Pass Clause",
"Baton Pass Trap Clause",
"Baton Pass Stat Trap Clause",
"CFZ Clause",
"Z-Move Clause",
"Not Fully Evolved",
"HP Percentage Mod",
"Exact HP Mod",
"Cancel Mod",
"Sleep Clause Mod",
"Stadium Sleep Clause",
"Switch Priority Clause Mod",
"Desync Clause Mod",
"Deoxys Camouflage Clause Mod",
"Freeze Clause Mod",
"No Freeze Mod",
"Same Type Clause",
"Enforce Same Tera Type",
"Same Color Clause",
"Same Letter Clause",
"Mega Rayquaza Clause",
"Dynamax Clause",
"Terastal Clause",
"Full Arceus Clause",
"Inverse Mod",
"OM Unobtainable Moves",
"STABmons Move Legality",
"Alphabet Cup Move Legality",
"Sketchmons Move Legality",
"Camomons Mod",
"Allow Tradeback",
"LGPE Normal Rules",
"NFE Clause",
"Gems Clause",
"Sketch Post-Gen 7 Moves",
"Mimic Glitch Clause",
"Pomeg Glitch Clause",
"Overflow Stat Mod",
"Forme Clause",
"350 Cup Mod",
"Flipped Mod",
"Scalemons Mod",
"Team Type Preview",
"Open Team Sheets",
"Force Open Team Sheets",
"AAA Restricted Abilities",
"Event Moves Clause",
"Stadium Items Clause",
"NC 2000 Move Legality",
"APT Clause",
"NC 1997 Move Legality",
"Stadium Poke Cup Rentals",
"No Switching",
"Guaranteed Secondary Mod",
"Chimera 1v1 Rule",
"Bonus Type Mod",
"First Blood Rule",
"Tier Shift Mod",
"Revelationmons Mod",
"Re-Evolution Mod",
"Broken Record Mod",
"Force of the Fallen Mod",
"Category Swap Mod",
"Godly Gift Mod",
"VoltTurn Mayhem Mod",
"Convergence Legality",
"Hackmons Forme Legality",
"Species Reveal Clause",
"Frantic Fusions Mod",
"Protean Palace Mod",
"Illusion Level Mod",
"Fervent Impersonation Mod",
"Twisted Dimension Mod",
"Mix and Mega Old Aggronite",
"Bad 'n Boosted Mod",
"Data Preview",
"Rebalance Levels"
]);
    const SHOWDOWN_VALUE_RULE_NAMES = Object.freeze([
"Force Monotype",
"Force Monocolor",
"Force Tera Type",
"Force Select",
"EV Limits",
"Timer Starting",
"Timer Grace",
"Timer Add Per Turn",
"Timer Max Per Turn",
"Timer Max First Turn",
"Item Clause",
"Ability Clause",
"Min Source Gen",
"Picked Team Size",
"Min Team Size",
"EV Limit",
"Max Team Size",
"Max Move Count",
"Max Total Level",
"Min Level",
"Max Level",
"Default Level",
"Adjust Level",
"Adjust Level Down",
"Best Of",
"Allowed Pokemoves",
"Unique Pokemoves"
]);
    const SHOWDOWN_EDITOR_RULES = {"standardag":{"name":"Standard AG","ruleset":["Obtainable","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause"]},"standard":{"name":"Standard","ruleset":["Standard AG","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Items Clause","Evasion Moves Clause"]},"standardnext":{"name":"Standard NEXT","ruleset":["+Unreleased","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","HP Percentage Mod","Cancel Mod"],"banlist":["Soul Dew"]},"flatrules":{"name":"Flat Rules","ruleset":["Obtainable","Team Preview","Species Clause","Nickname Clause","Item Clause = 1","Adjust Level Down = 50","Picked Team Size = Auto","Cancel Mod"],"banlist":["Mythical","Restricted Legendary","Greninja-Bond"]},"limittworestricted":{"name":"Limit Two Restricted"},"limitonerestricted":{"name":"Limit One Restricted"},"standarddoubles":{"name":"Standard Doubles","ruleset":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Gravity Sleep Clause"]},"standardoms":{"name":"Standard OMs","ruleset":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Overflow Stat Mod"]},"standardnatdex":{"name":"Standard NatDex","ruleset":["Standard AG","NatDex Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Clause","Sleep Clause Mod"]},"natdexmod":{"name":"NatDex Mod","ruleset":["+Unobtainable","+Past","Sketch Post-Gen 7 Moves"]},"standarddraft":{"name":"Standard Draft","ruleset":["Obtainable","Nickname Clause","Beat Up Nicknames Mod","+Unreleased","+CAP","Sketch Post-Gen 7 Moves","Team Preview","Sleep Clause Mod","OHKO Clause","Evasion Clause","Endless Battle Clause","HP Percentage Mod","Cancel Mod"]},"obtainable":{"name":"Obtainable","ruleset":["Obtainable Moves","Obtainable Abilities","Obtainable Formes","EV Limit = Auto","Obtainable Misc"],"banlist":["Unreleased","Unobtainable","Nonexistent"]},"obtainablemoves":{"name":"Obtainable Moves"},"obtainableabilities":{"name":"Obtainable Abilities"},"obtainableformes":{"name":"Obtainable Formes"},"obtainablemisc":{"name":"Obtainable Misc"},"hoennpokedex":{"name":"Hoenn Pokedex"},"sinnohpokedex":{"name":"Sinnoh Pokedex"},"oldunovapokedex":{"name":"Old Unova Pokedex"},"newunovapokedex":{"name":"New Unova Pokedex"},"kalospokedex":{"name":"Kalos Pokedex"},"oldalolapokedex":{"name":"Old Alola Pokedex","banlist":["Pikachu-Partner","Marowak-Alola-Totem","Ribombee-Totem","Araquanid-Totem","Lycanroc-Dusk","Necrozma-Dusk-Mane","Necrozma-Dawn-Wings"]},"newalolapokedex":{"name":"New Alola Pokedex"},"galarpokedex":{"name":"Galar Pokedex","banlist":["Raichu-Alola","Weezing-Base"]},"isleofarmorpokedex":{"name":"Isle of Armor Pokedex"},"crowntundrapokedex":{"name":"Crown Tundra Pokedex"},"galarexpansionpokedex":{"name":"Galar Expansion Pokedex"},"paldeapokedex":{"name":"Paldea Pokedex","banlist":["Arcanine-Hisui","Avalugg-Hisui","Basculin-White-Striped","Braviary-Hisui","Diglett-Alola","Dugtrio-Alola","Electrode-Hisui","Gimmighoul-Roaming","Goodra-Hisui","Grimer-Alola","Growlithe-Hisui","Lilligant-Hisui","Meowth-Alola","Meowth-Galar","Muk-Alola","Persian-Alola","Qwilfish-Hisui","Raichu-Alola","Sliggoo-Hisui","Slowbro-Galar","Slowking-Galar","Slowpoke-Galar","Sneasel-Hisui","Voltorb-Hisui","Tauros-Base","Wooper-Base","Zorua-Hisui","Zoroark-Hisui"]},"kitakamipokedex":{"name":"Kitakami Pokedex","banlist":["Wooper-Paldea","Raichu-Alola","Vulpix-Alola","Ninetales-Alola","Growlithe-Hisui","Arcanine-Hisui","Geodude-Alola","Graveler-Alola","Golem-Alola","Sandshrew-Alola","Sandslash-Alola","Weezing-Galar","Sneasel-Hisui","Sliggoo-Hisui","Goodra-Hisui","Basculin-Red-Striped","Basculin-Blue-Striped","Ursaluna-Base"]},"blueberrypokedex":{"name":"Blueberry Pokedex","banlist":["Diglett-Base","Dugtrio-Base","Grimer-Base","Muk-Base","Slowpoke-Base","Slowbro-Base","Slowking-Base","Geodude-Base","Graveler-Base","Golem-Base","Qwilfish-Base","Sandshrew-Base","Sandslash-Base","Vulpix-Base","Ninetales-Base","Typhlosion-Hisui","Samurott-Hisui","Greninja-Bond","Decidueye-Hisui"]},"potd":{"name":"PotD"},"forcemonotype":{"name":"Force Monotype","hasValue":true},"forcemonocolor":{"name":"Force Monocolor","hasValue":true},"forceteratype":{"name":"Force Tera Type","hasValue":true},"forceselect":{"name":"Force Select","hasValue":true},"evlimits":{"name":"EV Limits","hasValue":true},"teampreview":{"name":"Team Preview"},"teratypepreview":{"name":"Tera Type Preview"},"onevsone":{"name":"One vs One","ruleset":["Picked Team Size = 1"]},"twovstwo":{"name":"Two vs Two","ruleset":["Picked Team Size = 2"]},"littlecup":{"name":"Little Cup","ruleset":["Max Level = 5"]},"timerstarting":{"name":"Timer Starting","hasValue":"positive-integer"},"dctimer":{"name":"DC Timer"},"dctimerbank":{"name":"DC Timer Bank"},"timergrace":{"name":"Timer Grace","hasValue":"positive-integer"},"timeraddperturn":{"name":"Timer Add Per Turn","hasValue":"integer"},"timermaxperturn":{"name":"Timer Max Per Turn","hasValue":"positive-integer"},"timermaxfirstturn":{"name":"Timer Max First Turn","hasValue":"positive-integer"},"timeoutautochoose":{"name":"Timeout Auto Choose"},"timeraccelerate":{"name":"Timer Accelerate"},"blitz":{"name":"Blitz","ruleset":["Timer Starting = 15","Timer Grace = 30","Timer Add Per Turn = 5","Timer Max Per Turn = 15","Timer Max First Turn = 40"]},"vgctimer":{"name":"VGC Timer","ruleset":["Timer Starting = 420","Timer Grace = 90","Timer Add Per Turn = 0","Timer Max Per Turn = 55","Timer Max First Turn = 90","Timeout Auto Choose","DC Timer Bank"]},"speciesclause":{"name":"Species Clause"},"nicknameclause":{"name":"Nickname Clause"},"beatupnicknamesmod":{"name":"Beat Up Nicknames Mod"},"itemclause":{"name":"Item Clause","hasValue":"positive-integer"},"abilityclause":{"name":"Ability Clause","hasValue":"positive-integer"},"ohkoclause":{"name":"OHKO Clause","banlist":["Fissure","Guillotine","Horn Drill","Sheer Cold"]},"evasionclause":{"name":"Evasion Clause","ruleset":["Evasion Abilities Clause","Evasion Items Clause","Evasion Moves Clause"]},"evasionabilitiesclause":{"name":"Evasion Abilities Clause","banlist":["Sand Veil","Snow Cloak"]},"evasionitemsclause":{"name":"Evasion Items Clause","banlist":["Bright Powder","Lax Incense"]},"evasionmovesclause":{"name":"Evasion Moves Clause","banlist":["Acupressure","Minimize","Double Team"]},"accuracymovesclause":{"name":"Accuracy Moves Clause","banlist":["Flash","Kinesis","Leaf Tornado","Mirror Shot","Mud Bomb","Mud-Slap","Muddy Water","Night Daze","Octazooka","Sand Attack","Smokescreen"]},"accuracytrapclause":{"name":"Accuracy Trap Clause"},"sleepmovesclause":{"name":"Sleep Moves Clause","banlist":["Dark Void","Grass Whistle","Hypnosis","Lovely Kiss","Sing","Sleep Powder","Spore","Yawn"]},"gravitysleepclause":{"name":"Gravity Sleep Clause","banlist":["Gravity ++ Dark Void","Gravity ++ Grass Whistle","Gravity ++ Hypnosis","Gravity ++ Lovely Kiss","Gravity ++ Sing","Gravity ++ Sleep Powder"]},"endlessbattleclause":{"name":"Endless Battle Clause"},"drypassclause":{"name":"DryPass Clause","ruleset":["Baton Pass Stat Clause","Baton Pass Stat Trap Clause"],"banlist":["Baton Pass + Substitute","Baton Pass + Ingrain","Baton Pass + Aqua Ring","Baton Pass + Block","Baton Pass + Mean Look","Baton Pass + Spider Web","Baton Pass + Jaw Lock"]},"batonpassclause":{"name":"Baton Pass Clause","banlist":["Baton Pass > 1"]},"onebatonpassclause":{"name":"One Baton Pass Clause","banlist":["Baton Pass > 1"]},"oneboostpasserclause":{"name":"One Boost Passer Clause"},"batonpassstatclause":{"name":"Baton Pass Stat Clause"},"speedpassclause":{"name":"Speed Pass Clause"},"batonpasstrapclause":{"name":"Baton Pass Trap Clause"},"batonpassstattrapclause":{"name":"Baton Pass Stat Trap Clause"},"cfzclause":{"name":"CFZ Clause","banlist":["10,000,000 Volt Thunderbolt","Acid Downpour","All-Out Pummeling","Black Hole Eclipse","Bloom Doom","Breakneck Blitz","Catastropika","Clangorous Soulblaze","Continental Crush","Corkscrew Crash","Devastating Drake","Extreme Evoboost","Genesis Supernova","Gigavolt Havoc","Guardian of Alola","Hydro Vortex","Inferno Overdrive","Let's Snuggle Forever","Light That Burns the Sky","Malicious Moonsault","Menacing Moonraze Maelstrom","Never-Ending Nightmare","Oceanic Operetta","Pulverizing Pancake","Savage Spin-Out","Searing Sunraze Smash","Shattered Psyche","Sinister Arrow Raid","Soul-Stealing 7-Star Strike","Splintered Stormshards","Stoked Sparksurfer","Subzero Slammer","Supersonic Skystrike","Tectonic Rage","Twinkle Tackle"]},"zmoveclause":{"name":"Z-Move Clause"},"notfullyevolved":{"name":"Not Fully Evolved"},"hppercentagemod":{"name":"HP Percentage Mod"},"exacthpmod":{"name":"Exact HP Mod"},"cancelmod":{"name":"Cancel Mod"},"sleepclausemod":{"name":"Sleep Clause Mod"},"stadiumsleepclause":{"name":"Stadium Sleep Clause"},"switchpriorityclausemod":{"name":"Switch Priority Clause Mod"},"desyncclausemod":{"name":"Desync Clause Mod"},"deoxyscamouflageclausemod":{"name":"Deoxys Camouflage Clause Mod"},"freezeclausemod":{"name":"Freeze Clause Mod"},"nofreezemod":{"name":"No Freeze Mod"},"sametypeclause":{"name":"Same Type Clause"},"enforcesameteratype":{"name":"Enforce Same Tera Type"},"samecolorclause":{"name":"Same Color Clause"},"sameletterclause":{"name":"Same Letter Clause"},"megarayquazaclause":{"name":"Mega Rayquaza Clause"},"dynamaxclause":{"name":"Dynamax Clause"},"terastalclause":{"name":"Terastal Clause"},"fullarceusclause":{"name":"Full Arceus Clause"},"inversemod":{"name":"Inverse Mod"},"minsourcegen":{"name":"Min Source Gen","hasValue":"positive-integer"},"omunobtainablemoves":{"name":"OM Unobtainable Moves"},"stabmonsmovelegality":{"name":"STABmons Move Legality","ruleset":["OM Unobtainable Moves"]},"alphabetcupmovelegality":{"name":"Alphabet Cup Move Legality","ruleset":["OM Unobtainable Moves"]},"sketchmonsmovelegality":{"name":"Sketchmons Move Legality","ruleset":["OM Unobtainable Moves"]},"camomonsmod":{"name":"Camomons Mod"},"allowtradeback":{"name":"Allow Tradeback"},"lgpenormalrules":{"name":"LGPE Normal Rules","ruleset":["Adjust Level = 50"]},"nfeclause":{"name":"NFE Clause"},"gemsclause":{"name":"Gems Clause"},"sketchpostgen7moves":{"name":"Sketch Post-Gen 7 Moves"},"mimicglitchclause":{"name":"Mimic Glitch Clause"},"pomegglitchclause":{"name":"Pomeg Glitch Clause"},"overflowstatmod":{"name":"Overflow Stat Mod"},"formeclause":{"name":"Forme Clause"},"350cupmod":{"name":"350 Cup Mod"},"flippedmod":{"name":"Flipped Mod"},"scalemonsmod":{"name":"Scalemons Mod"},"teamtypepreview":{"name":"Team Type Preview"},"openteamsheets":{"name":"Open Team Sheets"},"forceopenteamsheets":{"name":"Force Open Team Sheets"},"aaarestrictedabilities":{"name":"AAA Restricted Abilities"},"eventmovesclause":{"name":"Event Moves Clause"},"pickedteamsize":{"name":"Picked Team Size","hasValue":"positive-integer"},"minteamsize":{"name":"Min Team Size","hasValue":"positive-integer"},"evlimit":{"name":"EV Limit","hasValue":"integer"},"maxteamsize":{"name":"Max Team Size","hasValue":"positive-integer"},"maxmovecount":{"name":"Max Move Count","hasValue":"positive-integer"},"maxtotallevel":{"name":"Max Total Level","hasValue":"positive-integer"},"minlevel":{"name":"Min Level","hasValue":"positive-integer"},"maxlevel":{"name":"Max Level","hasValue":"positive-integer"},"defaultlevel":{"name":"Default Level","hasValue":"positive-integer"},"adjustlevel":{"name":"Adjust Level","hasValue":"positive-integer"},"adjustleveldown":{"name":"Adjust Level Down","hasValue":"positive-integer"},"stadiumitemsclause":{"name":"Stadium Items Clause","banlist":["Fast Ball","Friend Ball","Great Ball","Heavy Ball","Level Ball","Love Ball","Lure Ball","Master Ball","Moon Ball","Park Ball","Poke Ball","Safari Ball","Ultra Ball","Fire Stone","Leaf Stone","Moon Stone","Sun Stone","Thunder Stone","Upgrade","Water Stone","Mail"]},"nc2000movelegality":{"name":"NC 2000 Move Legality"},"aptclause":{"name":"APT Clause","banlist":["Agility + Wrap","Agility + Fire Spin","Agility + Bind","Agility + Clamp"]},"nc1997movelegality":{"name":"NC 1997 Move Legality"},"stadiumpokecuprentals":{"name":"Stadium Poke Cup Rentals"},"noswitching":{"name":"No Switching"},"guaranteedsecondarymod":{"name":"Guaranteed Secondary Mod"},"chimera1v1rule":{"name":"Chimera 1v1 Rule","ruleset":["Team Preview","Picked Team Size = 6"]},"bonustypemod":{"name":"Bonus Type Mod"},"firstbloodrule":{"name":"First Blood Rule"},"tiershiftmod":{"name":"Tier Shift Mod","ruleset":["Overflow Stat Mod"]},"revelationmonsmod":{"name":"Revelationmons Mod"},"reevolutionmod":{"name":"Re-Evolution Mod"},"brokenrecordmod":{"name":"Broken Record Mod"},"forceofthefallenmod":{"name":"Force of the Fallen Mod"},"categoryswapmod":{"name":"Category Swap Mod"},"godlygiftmod":{"name":"Godly Gift Mod"},"voltturnmayhemmod":{"name":"VoltTurn Mayhem Mod"},"convergencelegality":{"name":"Convergence Legality"},"hackmonsformelegality":{"name":"Hackmons Forme Legality","banlist":["CAP","Future"]},"speciesrevealclause":{"name":"Species Reveal Clause"},"franticfusionsmod":{"name":"Frantic Fusions Mod"},"proteanpalacemod":{"name":"Protean Palace Mod"},"bestof":{"name":"Best Of","hasValue":"positive-integer"},"illusionlevelmod":{"name":"Illusion Level Mod"},"allowedpokemoves":{"name":"Allowed Pokemoves","hasValue":"positive-integer"},"uniquepokemoves":{"name":"Unique Pokemoves","hasValue":"positive-integer"},"ferventimpersonationmod":{"name":"Fervent Impersonation Mod"},"twisteddimensionmod":{"name":"Twisted Dimension Mod"},"mixandmegaoldaggronite":{"name":"Mix and Mega Old Aggronite"},"badnboostedmod":{"name":"Bad 'n Boosted Mod"},"datapreview":{"name":"Data Preview"},"rebalancelevels":{"name":"Rebalance Levels"}};
    const RULE_CATALOG = new Map([...SHOWDOWN_RULE_NAMES, ...SHOWDOWN_VALUE_RULE_NAMES]
        .map((name) => [toSearchId(name), {name, valueRule: SHOWDOWN_VALUE_RULE_NAMES.includes(name)}]));
    for(const [id,rule]of Object.entries(SHOWDOWN_EDITOR_RULES))if(rule.name)RULE_CATALOG.set(id,{name:rule.name,valueRule:!!rule.hasValue});
    const formatGeneration = (format, fallback = null) => {
        const base = String(format || '').split('@@@')[0].trim();
        const match = /^(?:\[\s*gen\s*(\d+)\s*\]|gen\s*(\d+)(?=[^0-9]|$))/i.exec(base);
        return match ? Number(match[1] || match[2]) : fallback;
    };
    // Return structured tokens: never confuse a removal (!Rule), replacement
    // (!!Value Rule = x), ban (-X), or unban (+X) with an added game mod.
    RULE_CATALOG.set('mixandmegachampionsmod', {name: 'Mix and Mega Champions Mod', valueRule: false});
    RULE_CATALOG.set('godlygiftchampionsmod', {name: 'Godly Gift Champions Mod', valueRule: false});
    function parseChallengeRule(token) {
        const raw = String(token || '').trim();
        if (!raw) return null;
        const match = /^(!!|!|\+|-|\*)\s*(.*)$/.exec(raw);
        const sign = match ? match[1] : '';
        const text = (match ? match[2] : raw).trim();
        const eq = ['-','+','*'].includes(sign) ? [text,text,undefined] : /^([^=]+?)(?:\s*=\s*(.*))?$/.exec(text);
        const name = eq?.[1]?.trim() || text;
        const value = eq?.[2] === undefined ? null : eq[2].trim();
        const id = toSearchId(name);
        const known = RULE_CATALOG.get(id) || null;
        const fromFormat = window.BattleFormats?.[id] || null;
        const kind = sign === '-' ? 'ban' : sign === '+' ? 'unban' : sign === '*' ? 'restrict'
            : sign === '!' ? 'remove' : sign === '!!' ? 'replace' : value !== null ? 'value' : 'rule';
        const complex=/\s\+\+?\s/.test(name),teamWide=/\s\+\+\s/.test(name);
        const typed=/^(pokemon|basepokemon|species|basespecies|ability|move|item|tag|type|teratype)\s*:\s*(.+)$/i.exec(name);
        const numeric=/^(.+?)\s*(<=|>=|<|>)\s*(\d+)$/.exec(name);
        return {raw, sign, kind, complex,teamWide,components:complex?name.split(/\s\+\+?\s/).map(t=>t.trim()):null,targetType:typed?.[1]?.toLowerCase()||null,predicate:numeric?{tag:numeric[1].trim(),operator:numeric[2],value:Number(numeric[3])}:null, name: known?.name || name, id, value,
            known: !!known || !!fromFormat || !!MOD_DEFINITIONS.find((d) =>
                d.challengeRule && toSearchId(d.challengeRule) === id),
            valueRule: !!known?.valueRule};
    }
function websiteFormatCode(format) { const [base,...rules]=String(format||"").split("@@@"); const code={"gen9championsalmostanyability":"gen9championsalmostanyability","gen9championsbalancedhackmons":"gen9championsbalancedhackmons","gen9championsgodlygift":"gen9championsgodlygift","gen9championsmixandmega":"gen9championsmixandmega","gen9championsstabmons":"gen9championsstabmons"}[base]; return code ? code+(rules.length?(code.includes("@@@")?",":"@@@")+rules.join(","):"") : format; }
    function formatRuleTokens(format) {
        format=websiteFormatCode(format);
        const key = String(format || '');
        const cache = searchPassContext && (searchPassContext.ruleTokens ||= new Map());
        if (cache?.has(key)) return cache.get(key);
        const tokens = key.split('@@@').slice(1).join('@@@').split(',').map(parseChallengeRule).filter(Boolean);
        cache?.set(key, tokens);return tokens;
    }
    // Effective *explicit* custom rules in input order (base-format inherited
    // clauses are handled by the server). Last explicit action wins.
    function explicitRuleState(format) {
        const active = new Map();
        const removed = new Set();
        const operations = formatRuleTokens(format);
        for (const op of operations) {
            if (op.kind === 'remove') {active.delete(op.id); removed.add(op.id);}
            else if (op.kind === 'rule' || op.kind === 'value' || op.kind === 'replace') {
                active.set(op.id, op); removed.delete(op.id);
            }
        }
        return {active, removed, operations};
    }


    // Order matters: first match wins.

    const isNationalDexFormat = (format) => {
        const cache = searchPassContext && (searchPassContext.natdexModes ||= new Map());
        if (cache?.has(format)) return cache.get(format);
        const base = String(format || '').split('@@@')[0];
        let enabled = fmtHas(base, 'nationaldex', 'natdex');
        for (const op of formatRuleTokens(format)) {
            if (op.id === 'natdexmod' || op.id === 'standardnatdex') {
                if (op.kind === 'remove') enabled = false;
                else if (['rule', 'replace'].includes(op.kind)) enabled = true;
            }
        }
        cache?.set(format, enabled);
        return enabled;
    };

    const isNationalDexMixAndMegaFormat = (format) =>
    isNationalDexFormat(format) && fmtHas(format, 'mixandmega');

    const isStandardMixAndMegaFormat = (format) =>
    fmtHas(format, 'mixandmega') && !isNationalDexFormat(format);

    // `modifySpeciesPriority` mirrors Showdown's onModifySpeciesPriority. Within a priority
    // bracket, modifiers retain their order in the challenge format.
    const MOD_DEFINITIONS = [
        {
            id: MOD.TIER_SHIFT, formatKeywords: ['tiershift'],
            label: 'Tier Shift', challengeRule: 'tiershiftmod',
        },
        {
            id: MOD.MIX_AND_MEGA, formatKeywords: ['mixandmega'],
            label: 'Mix and Mega', challengeRule: 'mixandmegamod', modifySpeciesPriority: 4,
        },
        {
            id: MOD.BAD_N_BOOSTED, formatKeywords: ['badnboosted', 'staaabnb'],
            label: 'Bad â€™n Boosted', challengeRule: 'badnboostedmod',
            modifySpeciesPriority: 2,
            calcOm: 'badnboosted',
        },
        {id: MOD.GODLY_GIFT, formatKeywords: ['godlygift'], label: 'Godly Gift', challengeRule: 'godlygiftmod', modifySpeciesPriority: 3},
        {
            id: MOD.CROSS_EVOLUTION, formatKeywords: ['crossevolution'],
            label: 'Cross Evolution', challengeRule: 'crossevolutionmod', exclusiveGroup: 'fusion',
        },
        {
            id: MOD.SCALEMONS, formatKeywords: ['aaaubers', 'scalemons'],
            label: 'Scalemons', challengeRule: 'scalemonsmod',
            modifySpeciesPriority: 1, calcOm: 'scalemons',
        },
        {
            id: MOD.FRANTIC_FUSIONS, formatKeywords: ['franticfusions'],
            label: 'Frantic Fusions', challengeRule: 'franticfusionsmod', exclusiveGroup: 'fusion',
        },
        {
            id: MOD.INHERITANCE, formatKeywords: ['inheritance'],
            label: 'Inheritance', challengeRule: 'inheritancemod', exclusiveGroup: 'fusion',
        },
        {
            id: MOD.REEVOLUTION, formatKeywords: ['reevolution', 'reevolutionmod'],
            label: 'Re-Evolution', challengeRule: 'reevolutionmod',
        },
        {
            id: MOD.FLIPPED, formatKeywords: ['flipped'],
            label: 'Flipped', challengeRule: 'flippedmod',
            modifySpeciesPriority: 2, calcOm: 'flipped',
        },
        {
            id: MOD.THREE_FIFTY_CUP, formatKeywords: ['350cup'],
            label: '350 Cup', challengeRule: '350cupmod',
            modifySpeciesPriority: 2, calcOm: '350cup',
        },
        {
            id: MOD.NATURE_SWAP, formatKeywords: ['natureswap'],
            label: 'Nature Swap', challengeRule: 'natureswapmod', modifySpeciesPriority: -1,
        },
        {
            id: MOD.CAMOMONS, formatKeywords: ['camomons', 'camove'],
            label: 'Camomons', challengeRule: 'camomonsmod',
            modifySpeciesPriority: 2,
        },
        {
            id: MOD.FORTEMONS, formatKeywords: ['fortemons'],
            label: 'Fortemons', challengeRule: 'fortemonsmod',
        },
        {
            id: MOD.SKETCHMONS, formatKeywords: ['sketchmons'],
            label: 'Sketchmons', challengeRule: 'sketchmonsmod',
        },
        {id: MOD.REVELATIONMONS, formatKeywords: ['revelationmons'], label: 'Revelationmons', challengeRule: 'Revelationmons Mod'},
        {id: MOD.CATEGORY_SWAP, formatKeywords: ['categoryswap'], label: 'Category Swap', challengeRule: 'Category Swap Mod'},
        {id: MOD.NO_HOLDS_BARRED, label: 'No Holds Barred!'},
        {id: MOD.THE_CARD_GAME, formatKeywords: ['thecardgame'], label: 'The Card Game'},
        {id: MOD.TYPE_SPLIT, formatKeywords: ['typesplit'], label: 'Type Split'},
        {id: MOD.BONUS_TYPE, formatKeywords: ['bonustype'], label: 'Bonus Type', challengeRule: 'Bonus Type Mod', modifySpeciesPriority: 1},
        {id: MOD.TYPEMONS, providerKeywords: ['typemons'], label: 'Typemons'},
        {id: MOD.STABMONS, providerKeywords: ['stabmons', 'staaab'], label: 'STABmons', challengeRule: 'STABmons Move Legality'},
        {id: MOD.CONVERGENCE, providerKeywords: ['convergence'], label: 'Convergence', challengeRule: 'Convergence Legality'},
        {id: MOD.ALPHABET_CUP, providerKeywords: ['alphabetcup'], label: 'Alphabet Cup'},
        {id: MOD.ALL_MOVES, providerKeywords: ['camove'], label: 'Every Move'},
        {
            id: MOD.ALMOST_ANY_ABILITY,
            providerKeywords: ['pokebilitiesaaa', 'pokeaaa', 'almostanyability', 'aaarestrictedabilities', 'staaab'],
            label: 'Almost Any Ability',
        },
    ];
    const MOD_DEFINITION_BY_ID = new Map(MOD_DEFINITIONS.map((definition) => [definition.id, definition]));
    const MOD_BY_CALC_OM = new Map(MOD_DEFINITIONS
                                   .filter((definition) => definition.calcOm)
                                   .map((definition) => [definition.calcOm, definition.id]));
    const FORMAT_MOD_KEYWORDS = MOD_DEFINITIONS.flatMap((definition) =>
                                                        (definition.formatKeywords || []).map((keyword) => [keyword, definition.id])
                                                       );

    function modFromFormat(format) {
        const id = fmtId(format);
        for (const [keyword, mod] of FORMAT_MOD_KEYWORDS) {
            if (id.includes(keyword)) return mod;
        }
        return null;
    }

    const isFusionMod = (mod) => MOD_DEFINITION_BY_ID.get(mod)?.exclusiveGroup === 'fusion';
    const FUSION_FORMAT_KEYWORDS = [...new Set(MOD_DEFINITIONS
                                               .filter((definition) => definition.exclusiveGroup === 'fusion')
                                               .flatMap((definition) => definition.formatKeywords || []))];
    const isCrossFormat = (format) => fmtHas(format, ...FUSION_FORMAT_KEYWORDS);

    // Provider mods can coexist with the primary format mod (for example,
    // Camove is both Camomons and an all-moves format).
    const FORMAT_PROVIDER_KEYWORDS = MOD_DEFINITIONS.flatMap((definition) =>
                                                             (definition.providerKeywords || []).map((keyword) => [keyword, definition.id])
                                                            );

    // ====================================================================
    // 2. ROOM HELPERS
    // ====================================================================

    const getTeambuilderRoom = () => window.app?.rooms?.teambuilder || null;
    let battleCommandRoom = null;
    const getActiveTeambuilderRoom = () =>
    battleCommandRoom || getTeambuilderRoom() || (window.room?.curTeam ? window.room : null);
    const getEngine = () => getTeambuilderRoom()?.search?.engine;

    // ---------- format stacking ----------
    //
    // A team's format can carry custom rules ("gen9ou@@@badnboostedmod, flippedmod"), which is how
    // OMs are stacked.

    const asMods = (m) => (Array.isArray(m) ? m : m ? [m] : []);

    function resolveExclusive(mods) {
        // Cross Evolution and Frantic Fusions can both modify the same set.
        // Inheritance replaces the learnset, so keep the first fusion family.
        const first = mods.find(isFusionMod);
        return first === MOD.INHERITANCE
            ? mods.filter((mod) => !isFusionMod(mod) || mod === first)
            : mods.filter((mod) => mod !== MOD.INHERITANCE);
    }

    // ModifySpecies event handlers run by priority, high to low. Stable source
    // order within a priority bracket follows the challenge code's rule order. I do that bc its random in showdowns code lol.
    function orderModsByShowdownPriority(mods) {
        return asMods(mods).map((mod, index) => ({
            mod,
            index,
            priority: MOD_DEFINITION_BY_ID.get(mod)?.modifySpeciesPriority || 0,
        })).sort((a, b) =>
                 b.priority - a.priority || a.index - b.index
                ).map(({mod}) => mod);
    }

    // Mods a format string turns on by itself: its own mod, provider mods, and "@@@" rule mods.
    const formatModsCache = new Map();
    function modsFromFormatString(format) {
        const key = String(format || '');
        const cached = formatModsCache.get(key);
        if (cached) return cached.slice();
        const mods = [];
        const add = (mod) => {if (mod && !mods.includes(mod)) mods.push(mod);};
        const remove = (mod) => {const idx = mods.indexOf(mod); if (idx >= 0) mods.splice(idx, 1);};
        const matchBase = (text) => {
            const id = fmtId(text);
            for (const [keyword, mod] of FORMAT_MOD_KEYWORDS) if (id.includes(keyword)) add(mod);
            for (const [keyword, mod] of FORMAT_PROVIDER_KEYWORDS) if (id.includes(keyword)) add(mod);
        };
        const base = String(format || '').split('@@@')[0].trim();
        matchBase(base);
        // The mechanic belongs to the server format's damage hook.
        // Including the format as an inherited rule only imports its ruleset.
        if (isNoHoldsBarredFormat(base)) add(MOD.NO_HOLDS_BARRED);
        if (/^(gen\d+)?(nationaldex|natdex)?aaa$/.test(fmtId(base))) add(MOD.ALMOST_ANY_ABILITY);

        // Do NOT run substring matching on signed rules (a removed rule must not
        // activate its mod). Rules are applied in their source order.
        let unrestrictedAbilities = false;
        let unrestrictedMoves = false;
        for (const op of formatRuleTokens(format)) {
            if (!['rule', 'value', 'replace', 'remove'].includes(op.kind)) continue;
            const on = op.kind !== 'remove';
            const id = op.id;
            if (id === 'obtainable') {
                unrestrictedAbilities = !on;
                unrestrictedMoves = !on;
            } else if (id === 'obtainableabilities') unrestrictedAbilities = !on;
            else if (id === 'obtainablemoves') unrestrictedMoves = !on;

            const inherited = /^gen\d+/.test(id) && stripGen(id);
            const portable = (d) => ![MOD.MIX_AND_MEGA, MOD.NATURE_SWAP, MOD.INHERITANCE].includes(d.id);
            let matching = MOD_DEFINITIONS.filter((d) =>
                (inherited && portable(d) && [...(d.formatKeywords || []), ...(d.providerKeywords || [])].includes(inherited)) ||
                toSearchId(d.challengeRule || '') === id ||
                (d.formatKeywords || []).some((keyword) => id === keyword || id === keyword + 'mod') ||
                (d.providerKeywords || []).some((keyword) => id === keyword ||
                    id === keyword + 'mod' || id === keyword + 'movelegality')
            ).map((d) => d.id);
            // Showdown's current ruleset uses these precise legality names.
            if (id === 'convergencelegality') matching.push(MOD.CONVERGENCE);
            if (id === 'mixandmegachampionsmod') matching.push(MOD.MIX_AND_MEGA);
            if (id === 'aaarestrictedabilities') matching.push(MOD.ALMOST_ANY_ABILITY);
            if (id === 'godlygiftmod' || id === 'godlygiftchampionsmod') matching.push(MOD.GODLY_GIFT);
            if (id === 'sketchmonsmovelegality') matching.push(MOD.SKETCHMONS);
            for (const mod of new Set(matching)) on ? add(mod) : remove(mod);
        }
        const effective=codedFormatLegality(format);
        if(effective){unrestrictedAbilities=!effective.has('obtainableabilities');unrestrictedMoves=!effective.has('obtainablemoves');}
        if (unrestrictedAbilities && !mods.includes(MOD.FRANTIC_FUSIONS) && !mods.includes(MOD.INHERITANCE)) {
            add(MOD.ALMOST_ANY_ABILITY);
        }
        if (unrestrictedMoves) add(MOD.ALL_MOVES);
        // RenderSet/stat/type paths ask repeatedly while a team is redrawn.
        // Cache only format-derived metadata, never order-sensitive team stats.
        if (formatModsCache.size >= 32) formatModsCache.delete(formatModsCache.keys().next().value);
        formatModsCache.set(key, Object.freeze(mods.slice()));
        return mods;
    }

    // Shared inputs belong to one synchronous search/render, not to each row.
    // Drop the entire context afterwards: format edits and server replies must
    // be visible on the next search, and old search objects must not accumulate.
    let searchPassContext = null;
    function withSearchPass(fn) {
        if (searchPassContext) return fn();
        searchPassContext = {bans: new Map(), clauses: new WeakMap(), mods: new WeakMap(), activeMods: new Set(), inverse: new Map(), effectiveness: new Map()};
        try { return fn(); } finally { searchPassContext = null; }
    }
    function patchSearchPassCache() {
        const wrap = original => function (...args) {
            return withSearchPass(() => original.apply(this, args));
        };
        const ui = window.BattleSearch?.prototype;
        if (ui) for (const key of ['find', 'update', 'updateResults', 'updateScroll']) {
            if (typeof ui[key] === 'function') patchMethod(ui, key, '__qolSearchPassCache', wrap);
        }
        for (const Search of [window.BattlePokemonSearch, window.BattleMoveSearch, window.BattleAbilitySearch, window.BattleItemSearch]) {
            patchMethod(Search?.prototype, 'getResults', '__qolSearchPassCache', wrap);
        }
        return !!ui;
    }

    let modsMemo = null;

    // Every ordered mod that applies to the team being edited. The array is shared (memoized):
    // never mutate it.
    function getActiveMods(room = getActiveTeambuilderRoom()) {
        const team = room?.curTeam;
        if (!searchPassContext?.activeMods.has(team)) {
            isGodlyGiftFormat(room);
            isTierShiftAAAFormat(room); // side effects: start the banlist fetches
            searchPassContext?.activeMods.add(team);
        }

        const m = modsMemo;
        if (m && m.team === team && m.format === team?.format) return m.mods;

        const result = Object.freeze(resolveExclusive(modsFromFormatString(team?.format)));
        modsMemo = {team, format: team?.format, mods: result};
        return result;
    }

    // The team's first mod (kept for callers that only care about "the" mod).
    const getActiveMod = (room = getActiveTeambuilderRoom()) => getActiveMods(room)[0] || null;

    // Mods for a search object (move / ability / pokemon / item search). Uses the team being
    // edited when the search belongs to its format, so the team's extras apply too.
    const searchFormatId = (f) => stripGen(fmtId(String(f || '').split('@@@')[0]));
    function modsForSearch(search) {
        if (!search || !searchPassContext) return computeModsForSearch(search);
        if (!searchPassContext.mods.has(search)) searchPassContext.mods.set(search, computeModsForSearch(search));
        return searchPassContext.mods.get(search);
    }
    function computeModsForSearch(search) {
        if (search?.__qolProviderMods) return search.__qolProviderMods;
        const room = getActiveTeambuilderRoom();
        const team = room?.curTeam;
        const engine = room?.search?.engine;
        // PS strips generation, National Dex, doubles, etc. from search.format.
        // Prefer ownership; comparing the raw format strings loses custom rules.
        const owned = search && [engine?.typedSearch, engine?.moveSearch, engine?.abilitySearch].includes(search);
        if (team && search && (owned || searchFormatId(team.format) === searchFormatId(search.format))) {
            return getActiveMods(room);
        }
        return resolveExclusive(modsFromFormatString(search?.format));
    }

    // Redraws everything that depends on the team's format / mod list.
    function refreshAfterFormatChange(room) {
        if (!room) return;
        prepareFormatDependencies(room.curTeam?.format, room.curTeam?.dex || window.Dex);

        const engine = room.search?.engine;
        if (room.curSet && engine?.typedSearch && String(room.curTeam?.format).includes('@@@')) {
            room.search.setType(engine.typedSearch.searchType, room.curTeam.format, room.curSet || {});
        }
        if (engine?.filters && !fmtHas(room.curTeam?.format, 'monocolor', 'monocolour')) {
            engine.filters = engine.filters.filter(([type]) => baseFilterType(type) !== 'color');
            if (room.search) room.search.filters = engine.filters;
        }
        for (const search of [engine?.typedSearch, engine?.moveSearch, engine?.abilitySearch]) {
            if (!search) continue;
            search.__qolFusionKey = null;
            clearSearchCache(search);
        }

        try {
            if (room.curSet) {
                refreshTypeIcons(room);
                room.updateStatForm();
                room.updateStatGraph();
            } else {
                room.update?.(); // team view: re-render the set rows and the format button
            }
        } catch (e) {
            console.warn(LOG, 'format refresh failed:', e);
        }

        refreshSearch(room, {clearBase: true});
        // Showdown's native editor may create the EV controls only after its
        // update finishes; recompute once on the next frame, not per mutation.
        if (room.curSet && !room.__qolFormatStatRefreshPending) {
            room.__qolFormatStatRefreshPending = true;
            requestAnimationFrame(() => {
                room.__qolFormatStatRefreshPending = false;
                if (getActiveTeambuilderRoom() !== room || !room.curSet) return;
                try {
                    room.updateStatForm?.();
                    room.updateStatGraph?.();
                } catch (e) { console.warn(LOG, 'Deferred stat refresh failed:', e); }
            });
        }
    }

    // ====================================================================
    // 3. PATCH HELPERS
    // ====================================================================

    function hasPatchTag(fn, tag) {
        while (typeof fn === 'function') {
            if (fn[tag]) return true;
            fn = fn.__original;
        }
        return false;
    }

    // Wraps target[key] exactly once; `wrap(original)` returns the replacement.
    function patchMethod(target, key, tag, wrap) {
        if (!target || typeof target[key] !== 'function') return false;
        if (hasPatchTag(target[key], tag)) return true;

        const original = target[key];
        const wrapped = wrap(original);

        wrapped[tag] = true;
        wrapped.__original = original;
        target[key] = wrapped;
        return true;
    }

    function findPrototypeWithMethod(obj, methodName) {
        let proto = obj;
        while (proto) {
            if (Object.prototype.hasOwnProperty.call(proto, methodName)) return proto;
            proto = Object.getPrototypeOf(proto);
        }
        return null;
    }

    // Patches a method on whatever prototype owns it for the live search engine.
    function patchEngineMethod(key, tag, wrap) {
        return patchMethod(findPrototypeWithMethod(getEngine(), key), key, tag, wrap);
    }

    function patchNativeFormatRefresh() {
        const proto = window.TeambuilderRoom?.prototype;
        const change = patchMethod(proto, 'changeFormat', '__qolNativeFormatChangeRefresh', (original) =>
            function (...args) {
                const before = this.curTeam?.format;
                const result = original.apply(this, args);
                if (this.curTeam?.format !== before) refreshAfterFormatChange(this);
                return result;
            });
        const open = patchMethod(proto, 'edit', '__qolNativeTeamOpenRefresh', (original) =>
            function (...args) {
                const storage = window.Storage;
                const fields = ['curTeam','curSet','curSetList','curTeamIndex','curTeamLoc','curSetLoc','curChartName','curChartType'];
                const previous = Object.fromEntries(fields.map(key => [key,this[key]]));
                const active = storage.activeSetList, oldTeam = this.curTeam;
                const oldIcon = oldTeam?.iconCache;
                // A failed native render must not leave another team marked as
                // the owner of the shared active list. That marker makes the
                // next save replace its Pokemon with whichever team is open.
                if (oldTeam?.iconCache === '!' && this.curSetList === active) storage.getPackedTeam(oldTeam);
                const openingTeam = storage.teams?.[Number(args[0])];
                localizeImportedTeam(openingTeam);
                try {
                    const result = original.apply(this, args);
                    if (oldTeam && oldTeam !== this.curTeam && oldTeam.iconCache === '!') oldTeam.iconCache = '';
                    if (this.curTeam) refreshAfterFormatChange(this);
                    return result;
                } catch (error) {
                    const failedTeam = this.curTeam;
                    if (failedTeam && failedTeam !== oldTeam && failedTeam.iconCache === '!') failedTeam.iconCache = '';
                    Object.assign(this, previous);
                    storage.activeSetList = active;
                    if (oldTeam) oldTeam.iconCache = oldIcon;
                    throw error;
                }
            });
        return change && open;
    }

    // Temporarily makes `dex.species.get` return `targetSpecies` with fields
    // overridden. This is how every mod fakes a stat change without touching
    // Showdown's real dex data.
    function withSpeciesOverrides(dex, targetSpecies, overrides, fn) {
        if (!dex?.species?.get || !targetSpecies) return fn();

        const originalGet = dex.species.get;
        const modified = Object.assign({}, targetSpecies, overrides);

        dex.species.get = function (name) {
            const result = originalGet.call(this, name);
            return result === targetSpecies ? modified : result;
        };

        try {
            return fn();
        } finally {
            dex.species.get = originalGet;
        }
    }

    // A native stat render is recursive: updateStatForm -> getStat/updateStatGraph
    // -> guesser/optimizer -> getStat. All those paths share a Dex instance.
    // Applying a species transform twice is incorrect (35 -> 70 -> 140 in BnB).
    const activeStatOverrides = new WeakMap();
    const isStatOverrideActive = (dex, speciesId) => {
        const active = dex && activeStatOverrides.get(dex);
        return !!active && active.has(toID(speciesId));
    };
    function withSpeciesBaseStats(dex, speciesId, baseStats, fn) {
        if (!dex?.species?.get || !baseStats) return fn();
        const id = toID(speciesId);
        let active = activeStatOverrides.get(dex);
        if (active?.has(id)) return fn(); // already transformed by an outer wrapper
        const species = dex.species.get(speciesId);
        if (!species?.exists) return fn();
        if (!active) { active = new Set(); activeStatOverrides.set(dex, active); }
        active.add(id);
        try {
            return withSpeciesOverrides(dex, species, {baseStats: copy(baseStats)}, fn);
        } finally {
            active.delete(id);
            if (!active.size) activeStatOverrides.delete(dex);
        }
    }

    // Same idea for call sites that read `pokemon.getSpecies()`.
    function withOverriddenGetSpecies(pokemon, shiftedSpecies, fn) {
        if (!pokemon?.getSpecies) return fn();

        const original = pokemon.getSpecies;
        pokemon.getSpecies = () => shiftedSpecies;

        try {
            return fn();
        } finally {
            pokemon.getSpecies = original;
        }
    }

    // ====================================================================
    // 4. SEARCH-RESULT HELPERS
    // ====================================================================

    function refreshSearchUi(room) {
        const ui = room?.search;
        if (!ui) return;
        if (typeof ui.update === 'function') ui.update();
        else if (typeof ui.updateResults === 'function') ui.updateResults();
    }

    const clearSearchCache = (search) => {
        search.__qolProviderPools = null;
        search.baseResults = null;
        search.baseIllegalResults = null;
        search.illegalReasons = null;
    };

    // Throws away the engine's results (and optionally the typed search's
    // cached base results) and redraws the open search list.
    function refreshSearch(room, {clearBase = false} = {}) {
        const engine = room?.search?.engine;
        if (!engine) return;
        const query = typeof engine.query === 'string' ? engine.query : '';
        if (clearBase && engine.typedSearch) clearSearchCache(engine.typedSearch);
        engine.results = null;
        // Some clients only repaint cached rows (or have no update method).
        // After a delayed rules reply this leaves stale/empty item, move or
        // ability results until another query. Rebuild every search kind first.
        if (typeof room.search.find === 'function') {
            engine.query = undefined;
            room.search.find(query);
        } else refreshSearchUi(room);
    }

    // Runs fn with the search temporarily pointed at a different species.
    function withSearchSpecies(search, speciesName, fn) {
        const savedSpecies = search.species;
        const savedSet = search.set;

        search.species = toID(speciesName);
        search.set = Object.assign({}, savedSet, {species: speciesName, name: ''});

        try {
            return fn();
        } finally {
            search.species = savedSpecies;
            search.set = savedSet;
        }
    }

    // Flat result list -> [{header, rows}].
    function splitIntoSections(rows) {
        const sections = [];
        let cur = {header: null, rows: []};
        sections.push(cur);

        for (const row of rows) {
            if (row[0] === 'header') {
                cur = {header: row, rows: []};
                sections.push(cur);
            } else {
                cur.rows.push(row);
            }
        }
        return sections;
    }

    // Adds each move from `extra` that `base` lacks into the section with the
    // same header, so the movepools read as one list.
    function mergeMoveResults(base, extra) {
        const sections = splitIntoSections(base);
        const sectionKey = (s) => (s.header ? String(s.header[1]) : '');
        const byKey = new Map(sections.map((s) => [sectionKey(s), s]));

        const have = new Set(base.filter((r) => r[0] === 'move').map((r) => r[1]));
        const wasSorted = new Map(
            sections.map((s) => {
                const ids = s.rows.map((r) => String(r[1]));
                return [s, ids.every((id, i) => i === 0 || ids[i - 1] <= id)];
            })
        );
        const touched = new Set();

        for (const section of splitIntoSections(extra)) {
            for (const row of section.rows) {
                if (row[0] !== 'move' || have.has(row[1])) continue;
                have.add(row[1]);

                let target = byKey.get(sectionKey(section));
                if (!target) {
                    target = {header: section.header, rows: []};
                    sections.push(target);
                    byKey.set(sectionKey(section), target);
                    wasSorted.set(target, true);
                }

                target.rows.push(row);
                touched.add(target);
            }
        }

        // Keep alphabetical order in any section that already had it.
        for (const s of touched) {
            if (wasSorted.get(s)) s.rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
        }

        return sections.flatMap((s) => (s.header ? [s.header, ...s.rows] : s.rows));
    }

    // Adds brand-new move ids (Alphabet Cup letters, National Dex movepool...)
    // under the native "Moves" / "Usually useless moves" headers.
    function addMovesToResults(search, results, species, newIds) {
        let usableHeader = null;
        let uselessHeader = null;
        let lastHeader = null;
        let seenMove = false;

        for (const r of results) {
            if (r[0] === 'header') {
                lastHeader = r;
                const text = String(r[1]);
                if (!uselessHeader && /useless/i.test(text) && !/z-move/i.test(text)) uselessHeader = r;
            } else if (r[0] === 'move' && !seenMove) {
                seenMove = true;
                usableHeader = lastHeader;
            }
        }
        if (usableHeader && usableHeader === uselessHeader) usableHeader = ['header', 'Moves'];

        // Sort the new moves with the client's own "is this useless" check.
        const allIds = results.filter((r) => r[0] === 'move').map((r) => r[1]).concat(newIds);
        const isUsable = (id) => {
            if (typeof search.moveIsNotUseless !== 'function') return true;
            try {
                return !!search.moveIsNotUseless(id, species, allIds, search.set);
            } catch (e) {
                return true;
            }
        };

        const usable = [];
        const useless = [];
        for (const id of newIds) (isUsable(id) ? usable : useless).push(['move', id]);

        const extra = [];
        if (usable.length) extra.push(...(usableHeader ? [usableHeader] : []), ...usable);
        if (useless.length) extra.push(uselessHeader || ['header', 'Usually useless moves'], ...useless);

        return extra.length ? mergeMoveResults(results, extra) : results;
    }

    function pokemonIconHtml(speciesId) {
        const icon = Dex.getPokemonIcon(speciesId);
        if (typeof icon !== 'string') return '';
        // Some client versions return a full <span>, others just the CSS.
        return icon.trim().startsWith('<') ? icon : `<span class="picon" style="${icon}"></span>`;
    }

    // ====================================================================
    // 5. SERVER BANLISTS
    //
    // Banlists live server-side only, so we ask via a silent `/tier` command
    // and parse the `/raw` reply (which is then hidden from chat).
    //   - Named lists: Tier Shift AAA, Godly Gift, Convergence
    //   - Generic: every other format (species / tier bans only)
    // ====================================================================

    const BL = {
        tsa: {command: '/tier tiershiftaaa', loaded: false, sent: false, silent: false},
        gg: {command: '/tier godly gift', loaded: false, sent: false, silent: false},
        conv: {command: '/tier convergence', loaded: false, sent: false, silent: false},
    };

    let tsaBanlist = new Set();
    let godlyGiftRestricted = new Set();
    let convergenceBans = null;

    const BAN_TIER_IDS = new Set([
        'ag', 'uber', 'ou', 'uubl', 'uu', 'rubl', 'ru', 'nubl', 'nu',
        'publ', 'pu', 'zubl', 'zu', 'nfe', 'lc',
    ]);

    // "Uber" -> 'uber'; National Dex's "ND Uber" -> 'uber' as well (judged on National Dex tiers, see
    // natdexTierMap). Null if the token isn't a tier.
    const banTierId = (id) =>
    BAN_TIER_IDS.has(id) ? id : (/^nd/.test(id) && BAN_TIER_IDS.has(id.slice(2)) ? id.slice(2) : null);

    function requestBanlist(key) {
        if(battleCommandRoom?.__qolIgnoreBans)return;
        const b = BL[key];
        if (b.loaded || b.sent) return;
        const sharedId={conv:'gen9convergence',gg:'gen9godlygift',tsa:'gen9tiershiftaaa'}[key];
        const shared=genericBanlists.get(sharedId);
        if (key==='conv' && shared?.verified) { convergenceBans=shared.bans; b.loaded=true; return; }
        if (!window.app || typeof app.send !== 'function') return;

        // Install the receiver before sending: a fast server response must not
        // arrive before the suppression hook has been attached.
        patchServerReceive();
        b.sent = true;
        b.silent = true;
        b.sentAt = Date.now();
        app.send(b.command);
    }

    // Checking "is this format active" also kicks off the fetch the first time.
    function formatActive(room, keyword, key) {
        const active = fmtHas(room?.curTeam?.format, keyword);
        if (active) requestBanlist(key);
        return active;
    }

    // The restricted list comes from the generic base banlist (plus custom rules), so nothing
    // is requested here: getMergedBans() asks the server once per format.
    const isGodlyGiftFormat = (room) => modsFromFormatString(room?.curTeam?.format).includes(MOD.GODLY_GIFT);
    const isTierShiftAAAFormat = (room) => formatActive(room, 'tiershiftaaa', 'tsa');
    // The Convergence Megamons challenge code is based on Anything Goes and adds
    // Convergence Legality, !Obtainable Formes and individual +Mega entries.
    // It is NOT Mix and Mega: the Mega formes are starting species, not stone effects.
    // Keep the same path for the eventual standalone Showdown format.
    function isConvergenceMegamons(format) {
        const name = String(format || '').split('@@@')[0];
        if (fmtHas(name, 'convergencemegamons', 'megamonsconvergence')) return true;
        // A removed Convergence rule is not an active Convergence format.
        if (!modsFromFormatString(format).includes(MOD.CONVERGENCE)) return false;
        const ops = formatRuleTokens(format);
        const allowedMega = ops.some((op) => op.kind === 'unban' && /-mega(?:-[a-z0-9]+)?$/i.test(op.name || ''));
        return allowedMega || removesObtainableFormes(ops);
    }

    function removesObtainableFormes(ops) {
        let removed = false;
        for (const op of ops) if (op?.id === 'obtainableformes') {
            if (op.kind === 'remove') removed = true;
            else if (['rule', 'replace'].includes(op.kind)) removed = false;
        }
        return removed;
    }

    function allowsConvergenceBattleFormes(format, bans) {
        return isConvergenceMegamons(format) && removesObtainableFormes([
            ...(bans?.ruleset || []).map(parseChallengeRule),
            ...formatRuleTokens(format),
        ]);
    }

    function isConvergenceEnabled(format) {
        return modsFromFormatString(format).includes(MOD.CONVERGENCE) || isConvergenceMegamons(format);
    }

    function explicitlyUnbannedForms(format) {
        const ids = new Set();
        // Follow Showdown custom-rule ordering. A later ban cancels an earlier
        // unban, and a later unban re-enables the form.
        for (const op of formatRuleTokens(format)) {
            if (op.kind !== 'unban' && op.kind !== 'ban') continue;
            const name = String(op.name || '').trim();
            if (!name || /^(?:ability|move|item|type|teratype)\s*:/i.test(name)) continue;
            const id = toID(name);
            if (op.kind === 'unban') ids.add(id);
            else ids.delete(id);
        }
        return ids;
    }

    const isConvergenceFormat = (room) => {
        const format = room?.curTeam?.format;
        if (isConvergenceMegamons(format)) return true;
        const active = isConvergenceEnabled(format);
        if (active) {
            const base = genericBanFormatId(format);
            if (base === 'gen9convergence') requestBanlist('conv');
            else if (base) requestGenericBanlist(base);
        }
        return active;
    };

    // ---------- parsing ----------

    // Splits the `/raw` blob into {Bans: [...], Unbans: [...], ...}.
    // `header` is optional: pass null to skip the "is this the right format" check.
    function parseFormatSectionTokens(html, header) {
        if (!html || (header && !html.includes(header))) return null;

        const doc = new DOMParser().parseFromString(html, 'text/html');
        // The official /formathelp HTML places <summary>Banlist/Ruleset</summary>
        // directly against <b>Ruleset</b>. textContent otherwise becomes
        // 'Banlist/RulesetRuleset - ...', so the old regexp misses EVERY rule.
        doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
        doc.querySelectorAll('summary, h2, hr, b').forEach((node) => node.before(doc.createTextNode('\n')));
        const text = doc.body.textContent || '';

        const re = /(^|[^A-Za-z])(Bans|Unbans|Restricted|Restrictions|Unrestricted|Ruleset|Rules|Custom Rules)\s+-\s+/g;
        const marks = [];
        let m;
        while ((m = re.exec(text))) {
            marks.push({
                label: m[2],
                labelStart: m.index + m[1].length,
                bodyStart: m.index + m[0].length,
            });
        }

        const sections = {};
        marks.forEach((mark, i) => {
            const end = i + 1 < marks.length ? marks[i + 1].labelStart : text.length;
            const tokens = text.slice(mark.bodyStart, end).split(',').map((t) => t.trim()).filter(Boolean);
            sections[mark.label] = (sections[mark.label] || []).concat(tokens);
        });

        return sections;
    }

    // Species ids from a "<Label> - a, b, c" list under a given format header.
    function parseNameListFromHtml(html, sectionHeader, listLabel) {
        const sections = parseFormatSectionTokens(html, sectionHeader);
        if (!sections?.[listLabel]) return null;

        const ids = new Set();
        for (const name of sections[listLabel]) {
            const species = Dex.species.get(name);
            if (species?.exists) ids.add(species.id);
        }
        return ids;
    }

    const isBaseForme = (sp) => sp.name === (sp.baseSpecies || sp.name);

    // "Urshifu" bans every forme; "Urshifu-Base" / "Urshifu-Single-Strike" only
    // resolve to Urshifu via aliasing, so they ban that one forme.
    const bansWholeSpecies = (token, sp) =>
    toID(token) === toID(sp.baseSpecies || sp.name);

    // Shared by Convergence and the generic per-format banlists.
    const RESTRICTED_KEY = {abilities: 'restrictedAbilities', moves: 'restrictedMoves', items: 'restrictedItems'};
    function classifyRuleToken(token) {
        const text = String(token || '').trim();
        const typed = /^(pokemon|species|move|ability|item|type|teratype)\s*:\s*(.+)$/i.exec(text);
        const forced = typed?.[1]?.toLowerCase() || '';
        const value = typed ? typed[2].trim() : text;
        if(!typed&&/^(?:nonexistent|past|unobtainable|future|cap|lgpe|gigantamax)$/i.test(value))return {kind:'tags',id:toID(value)};
        if (forced === 'type' || forced === 'teratype') {
            const type = Dex.types?.get?.(value);
            return type?.exists ? {kind: forced === 'type' ? 'types' : 'teraTypes', id: toID(type.name)} : null;
        }
        if (forced === 'pokemon' || forced === 'species') {
            const species = Dex.species.get(value);
            return species?.exists ? {kind: 'species', id: species.id} : null;
        }
        const kinds = {ability: ['abilities', Dex.abilities], move: ['moves', Dex.moves], item: ['items', Dex.items]};
        const lookup=(kind,database)=>{
            const table=window[{abilities:'BattleAbilities',moves:'BattleMovedex',items:'BattleItems'}[kind]];
            const id=toID(value),canonical=toID(window.BattleAliases?.[id]||value);
            // Client Dex getters cache failed lookups in their global tables.
            // Do not populate the ability table while classifying move bans.
            if(table&&(!Object.hasOwn(table,canonical)||table[canonical]?.exists===false))return null;
            const hit=database.get(value);return hit?.exists?hit:null;
        };
        if (forced) {
            const entry = kinds[forced];
            if (!entry) return null;
            const hit = lookup(entry[0],entry[1]);
            return hit?.exists ? {kind: entry[0], id: hit.id} : null;
        }
        for (const [kind, database] of Object.values(kinds)) {
            const hit = lookup(kind,database);
            if (hit?.exists) return {kind, id: hit.id};
        }
        return null;
    }

    function parseBanSections(sections) {
        const bans = {
            species: new Set(), baseSpecies: new Set(), tiers: new Set(), tags: new Set(),
            types: new Set(), teraTypes: new Set(),
            unbanned: new Set(), unbannedBase: new Set(),
            unbannedMoves: new Set(), unbannedAbilities: new Set(), unbannedItems: new Set(), abilities: new Set(),
            restricted: new Set(),
            restrictedBase: new Set(),
            restrictedAbilities: new Set(), // "*Comatose": only usable by PokÃ©mon that natively have it
            moves: new Set(), items: new Set(), restrictedMoves: new Set(), restrictedItems: new Set(),
            abilityCombos: new Set(),       // "-Regenerator + Wimp Out": can't have both
            ruleset: [],                    // the format's own rules, in order ("!Obtainable Abilities"...)
        };
        let sawNonSpeciesBan = false;

        for (const token of sections.Bans || []) {
            const id = toID(token);
            if(/^all(?:pokemon|items|abilities|moves|natures)$/.test(id)){bans.tags.add(id);continue;}
            const tierId = banTierId(id);
            if (tierId) {
                bans.tiers.add(tierId);
                continue;
            }

            if (/\s\+\s/.test(token)) { // "Regenerator + Wimp Out"
                const parts = token.split('+').map((p) => Dex.abilities.get(p.trim().replace(/^ability\s*:\s*/i, '')));
                if (parts.length >= 2 && parts.every((a) => a?.exists)) bans.abilityCombos.add(comboKey(parts.map((a) => a.id)));
                else sawNonSpeciesBan = true;
                continue;
            }

            let sp = Dex.species.get(token);
            let formeOnly = false;
            if (!sp?.exists && /-base$/i.test(token)) {
                sp = Dex.species.get(token.replace(/-base$/i, ''));
                formeOnly = true; // bans just the base forme, not the whole species
            }
            if (!sp?.exists) {
                const hit = classifyRuleToken(token);
                if (hit) bans[hit.kind].add(hit.id);
                sawNonSpeciesBan = true;
                continue;
            }
            ((formeOnly || !bansWholeSpecies(token, sp)) ? bans.species : bans.baseSpecies).add(sp.id);
        }

        // Do not infer Evasion Abilities Clause merely because some other
        // ability/item/move is banned; it is an independent rule.

        for (const token of sections.Unbans || []) {
            const id = toID(token);
            if (!id) continue;
            const sp = Dex.species.get(token);
            // Mega formes may be absent from the local PokÃ©dex, even though the
            // server explicitly legalizes them. Preserve those species tokens.
            const isSpecies = sp?.exists || /-mega(?:-[a-z0-9]+)?$/i.test(token);
            const typed = isSpecies ? null : classifyRuleToken(token);
            // +Spore, +Arena Trap, +King's Rock, etc. are NOT species unbans.
            // The server's Unbans section contains all these kinds of entries.
            if (typed && typed.kind !== 'species') {
                if (typed.kind === 'moves') bans.unbannedMoves.add(typed.id);
                if (typed.kind === 'abilities') bans.unbannedAbilities.add(typed.id);
                if (typed.kind === 'items') bans.unbannedItems.add(typed.id);
                if (typed.kind === 'tags') bans.unbanned.add(typed.id);
                continue;
            }
            // Retain raw species IDs for formes not yet present in the client Dex.
            bans.unbanned.add(id);
            if (sp?.exists) {
                bans.unbanned.add(sp.id);
                if (bansWholeSpecies(token, sp)) bans.unbannedBase.add(sp.id);
            }
        }

        for (const token of [...(sections.Restricted || []), ...(sections.Restrictions || [])]) {
            const sp = Dex.species.get(token);
            if (!sp?.exists) {
                const hit = classifyRuleToken(token);
                if (hit) bans[RESTRICTED_KEY[hit.kind]].add(hit.id);
                continue;
            }

            const tokenId = toID(token);
            const baseId = toID(sp.baseSpecies || sp.name);

            // Only an explicit base-species entry restricts every forme.
            if (tokenId === toID(sp.name) && sp.id === baseId) {
                bans.restrictedBase.add(baseId);
            } else {
                // Preserve forme-specific restrictions, including aliases.
                bans.restricted.add(sp.id);
            }
        }

        bans.ruleset = (sections.Ruleset || sections.Rules || []).slice();
        return bans;
    }

    const comboKey = (ids) => ids.slice().sort().join('+');

    // `tierId`: the species' tier id when it isn't sp.tier (National Dex); '' = no tier known.
    function isBannedByList(bans, sp, ignoreTiers = false, tierId = undefined) {
        if (!bans || !sp?.exists) return false;

        const baseId = toID(sp.baseSpecies || sp.name);
        if (bans.unbanned.has(sp.id) || bans.unbannedBase.has(baseId)) return false;

        const restricted = bans.restricted.has(sp.id) || bans.restrictedBase.has(baseId);
        return bans.tags?.has('allpokemon') || bans.species.has(sp.id) ||
            bans.baseSpecies.has(baseId) ||
            sp.types?.some((type) => bans.types?.has(toID(type))) ||
            (!ignoreTiers && !restricted && bans.tiers.has(tierId ?? toID(sp.tier)));
    }

    // ---------- custom rules ("-X" ban, "+X" unban, "*X" restrict) on top of a base banlist ----------

    const cloneBans = (bans) => {
        const out = {};
        for (const key of Object.keys(bans)) out[key] = Array.isArray(bans[key]) ? bans[key].slice() : new Set(bans[key]);
        return out;
    };

    // Rules apply in the order written, so a later "-X" beats an earlier "+X" and vice versa.
    function applyCustomRuleTokens(base, tokens) {
        const bans = cloneBans(base);

        for (let raw of tokens) {
            raw = raw.trim();
            const sign = raw[0];
            if (sign !== '-' && sign !== '+' && sign !== '*') {
                bans.ruleset.push(raw); // "!Obtainable Abilities", "Terastal Clause"...: rules, not lists
                continue;
            }
            let token = raw.slice(1).trim();
            if (!token) continue;
            const group=/^(?:tag\s*:\s*)?(all\s*(?:pokemon|items|abilities|moves|natures))$/i.exec(token);
            if(group){const id=toID(group[1]);if(sign==='-')bans.tags.add(id);else if(sign==='+')bans.tags.delete(id);continue;}
            const scoped=/^(basepokemon|basespecies|pokemon|species)\s*:\s*(.+)$/i.exec(token);
            if(scoped)token=scoped[2].trim();

            if (/\s\+\s/.test(token)) { // ability combination
                const parts = token.split('+').map((p) => Dex.abilities.get(p.trim().replace(/^ability\s*:\s*/i, '')));
                if (parts.length >= 2 && parts.every((a) => a?.exists)) {
                    const key = comboKey(parts.map((a) => a.id));
                    if (sign === '-') bans.abilityCombos.add(key);
                    else if (sign === '+') bans.abilityCombos.delete(key);
                }
                continue;
            }

            const tierId = banTierId(toID(token));
            if (tierId) {
                if (sign === '-') bans.tiers.add(tierId);
                else if (sign === '+') bans.tiers.delete(tierId);
                continue;
            }

            let sp = Dex.species.get(token);
            let formeOnly = false;
            if (!sp?.exists && /-base$/i.test(token)) {
                sp = Dex.species.get(token.replace(/-base$/i, ''));
                formeOnly = true;
            }

            if (!sp?.exists) {
                const hit = classifyRuleToken(token);
                if (hit) {
                    const unbans = hit.kind === 'moves' ? bans.unbannedMoves :
                        hit.kind === 'abilities' ? bans.unbannedAbilities :
                        hit.kind === 'items' ? bans.unbannedItems : hit.kind==='tags'?bans.unbanned:null;
                    if (sign === '-') { bans[hit.kind].add(hit.id); unbans?.delete(hit.id); }
                    else if (sign === '+') { bans[hit.kind].delete(hit.id); unbans?.add(hit.id); }
                    else if (RESTRICTED_KEY[hit.kind]) bans[RESTRICTED_KEY[hit.kind]].add(hit.id);
                }
                continue;
            }

            const whole = scoped ? /^base/.test(scoped[1].toLowerCase()) : !formeOnly && bansWholeSpecies(token, sp);

            if (sign === '-') {
                (whole ? bans.baseSpecies : bans.species).add(sp.id);
                bans.unbanned.delete(sp.id);
                if (whole) bans.unbannedBase.delete(sp.id);
            } else if (sign === '+') {
                bans.unbanned.add(sp.id);
                if (whole) bans.unbannedBase.add(sp.id);
                bans.species.delete(sp.id);
                if (whole) bans.baseSpecies.delete(sp.id);
            } else {
                // Only an explicit base-species entry restricts every forme.
                if (whole && sp.id === toID(sp.baseSpecies || sp.name)) bans.restrictedBase.add(sp.id);
                else bans.restricted.add(sp.id);
            }
        }
        return bans;
    }

    // Source: smogon/pokemon-showdown data/rulesets.ts, rule definitions.
    // Named rulesets are expanded locally for UI display without requesting
    // /formathelp for each individual clause (which created needless PMs).
    const SHOWDOWN_RULE_INHERITANCE = Object.freeze({
        ...{"standardag":["Obtainable","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause"],"standard":["Standard AG","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Items Clause","Evasion Moves Clause"],"standardnext":["+Unreleased","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","HP Percentage Mod","Cancel Mod"],"flatrules":["Obtainable","Team Preview","Species Clause","Nickname Clause","Item Clause = 1","Adjust Level Down = 50","Picked Team Size = Auto","Cancel Mod"],"standarddoubles":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Gravity Sleep Clause"],"standardoms":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Overflow Stat Mod"],"standardnatdex":["Standard AG","NatDex Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Clause","Sleep Clause Mod"],"natdexmod":["+Unobtainable","+Past","Sketch Post-Gen 7 Moves"],"standarddraft":["Obtainable","Nickname Clause","Beat Up Nicknames Mod","+Unreleased","+CAP","Sketch Post-Gen 7 Moves","Team Preview","Sleep Clause Mod","OHKO Clause","Evasion Clause","Endless Battle Clause","HP Percentage Mod","Cancel Mod"],"obtainable":["Obtainable Moves","Obtainable Abilities","Obtainable Formes","EV Limit = Auto","Obtainable Misc"],"onevsone":["Picked Team Size = 1"],"twovstwo":["Picked Team Size = 2"],"littlecup":["Max Level = 5"],"blitz":["Timer Starting = 15","Timer Grace = 30","Timer Add Per Turn = 5","Timer Max Per Turn = 15","Timer Max First Turn = 40"],"vgctimer":["Timer Starting = 420","Timer Grace = 90","Timer Add Per Turn = 0","Timer Max Per Turn = 55","Timer Max First Turn = 90","Timeout Auto Choose","DC Timer Bank"],"evasionclause":["Evasion Abilities Clause","Evasion Items Clause","Evasion Moves Clause"],"drypassclause":["Baton Pass Stat Clause","Baton Pass Stat Trap Clause"],"stabmonsmovelegality":["OM Unobtainable Moves"],"alphabetcupmovelegality":["OM Unobtainable Moves"],"sketchmonsmovelegality":["OM Unobtainable Moves"],"lgpenormalrules":["Adjust Level = 50"],"chimera1v1rule":["Team Preview","Picked Team Size = 6"],"tiershiftmod":["Overflow Stat Mod"]},
        standardag: ['Obtainable', 'Team Preview', 'HP Percentage Mod', 'Cancel Mod', 'Endless Battle Clause'],
        standard: ['Standard AG', 'Sleep Clause Mod', 'Species Clause', 'Nickname Clause', 'OHKO Clause', 'Evasion Items Clause', 'Evasion Moves Clause'],
        tiershiftmod: ['Overflow Stat Mod'],
        standardoms: ['Standard AG', 'Species Clause', 'Nickname Clause', 'OHKO Clause', 'Evasion Moves Clause', 'Overflow Stat Mod'],
        standardnatdex: ['Standard AG', 'NatDex Mod', 'Species Clause', 'Nickname Clause', 'OHKO Clause', 'Evasion Clause', 'Sleep Clause Mod'],
        standarddoubles: ['Standard AG', 'Species Clause', 'Nickname Clause', 'OHKO Clause', 'Evasion Moves Clause', 'Gravity Sleep Clause'],
        evasionclause: ['Evasion Abilities Clause', 'Evasion Items Clause', 'Evasion Moves Clause'],
    });
    const SHOWDOWN_RULE_BANLIST = Object.freeze({
        ohkoclause: {moves: ['fissure', 'guillotine', 'horndrill', 'sheercold']},
        // Exact server banlist; do not infer from move.status because other
        // sleep-related moves do not automatically fall under this clause.
        sleepmovesclause: {moves: ['darkvoid', 'grasswhistle', 'hypnosis', 'lovelykiss', 'sing', 'sleeppowder', 'spore', 'yawn']},
        evasionabilitiesclause: {abilities: ['sandveil', 'snowcloak']},
        evasionitemsclause: {items: ['brightpowder', 'laxincense']},
        evasionmovesclause: {moves: ['acupressure', 'doubleteam', 'minimize']},
        accuracymovesclause: {moves: ['flash', 'kinesis', 'leaftornado', 'mirrorshot', 'mudbomb', 'mudslap', 'muddywater', 'nightdaze', 'octazooka', 'sandattack', 'smokescreen']},
        cfzclause: {moves: ['10000000voltthunderbolt', 'aciddownpour', 'alloutpummeling', 'blackholeeclipse', 'bloomdoom', 'breakneckblitz', 'catastropika', 'clangoroussoulblaze', 'continentalcrush', 'corkscrewcrash', 'devastatingdrake', 'extremeevoboost', 'genesissupernova', 'gigavolthavoc', 'guardianofalola', 'hydrovortex', 'infernooverdrive', 'letssnuggleforever', 'lightthatburnsthesky', 'maliciousmoonsault', 'menacingmoonrazemaelstrom', 'neverendingnightmare', 'oceanicoperetta', 'pulverizingpancake', 'savagespinout', 'searingsunrazesmash', 'shatteredpsyche', 'sinisterarrowraid', 'soulstealing7starstrike', 'splinteredstormshards', 'stokedsparksurfer', 'subzeroslammer', 'supersonicskystrike', 'tectonicrage', 'twinkletackle']},
    });

    const overflowRuleCache = new Map();
    function hasOverflowStatMod(format) {
        const cached = overflowRuleCache.get(format);
        if (cached !== undefined) return cached;
        const bans = getMergedBansForFormat(format);
        const base = searchFormatId(format);
        const standardOM = base === 'noholdsbarred' || MOD_DEFINITIONS.some((d) =>
            [...(d.formatKeywords || []), ...(d.providerKeywords || [])].includes(base));
        // A named OM's Standard OMs rules apply while formathelp is loading.
        // Explicit custom removals still run last through resolveClauseRules.
        const ruleset = bans?.ruleset?.length ? bans.ruleset : standardOM ? ['Standard OMs'] : [];
        const enabled = resolveClauseRules({...bans, ruleset}, format).has('overflowstatmod');
        if (overflowRuleCache.size >= 40) overflowRuleCache.delete(overflowRuleCache.keys().next().value);
        overflowRuleCache.set(format, enabled);
        return enabled;
    }

    // Gen 3+ nature multiplication truncates the product to 16 bits.
    // Neutral stats and HP do not pass through that multiplication.
    function natureStatValue(raw, multiplier, overflowMod) {
        if (multiplier === 1.1) {
            raw = overflowMod ? Math.min(raw, 595) : raw;
            return Math.floor(((raw * 110) & 65535) / 100);
        }
        if (multiplier === 0.9) {
            raw = overflowMod ? Math.min(raw, 728) : raw;
            return Math.floor(((raw * 90) & 65535) / 100);
        }
        return Math.floor(raw * multiplier);
    }

    function resolvedNativeStat(original, receiver, dex, format, stat, set, evOverride, natureOverride) {
        if (championsRosterHint(format)) {
            const facade = Object.create(receiver);
            const mechanics = withoutChampionsRosterHint(format);
            if (receiver.curTeam) facade.curTeam = {...receiver.curTeam, format:mechanics};
            if (receiver.formatid) facade.formatid = mechanics;
            return resolvedNativeStat(original, facade, dex, mechanics, stat, set, evOverride, natureOverride);
        }
        if(set&&dex?.species&&isChampionsBuilderFormat(format)&&String(format).includes('@@@'))return championsBuilderStat(dex,format,stat,set,evOverride,natureOverride);
        if (!set || dex?.gen < 3 || stat === 'hp' ||
            /letsgo|champions/.test(String(format))) {
            return original.call(receiver, stat, set, evOverride, natureOverride);
        }
        const natures = window.BattleNatures || (typeof BattleNatures !== 'undefined' ? BattleNatures : {});
        const nature = natures[set.nature];
        let multiplier = natureOverride || (nature?.plus === nature?.minus ? 1 :
            nature?.plus === stat ? 1.1 : nature?.minus === stat ? 0.9 : 1);
        // Nature Swap's own statModify hook applies only the positive nature.
        if (multiplier === 0.9 && searchFormatId(format) === 'natureswap') multiplier = 1;
        if (multiplier === 1) return original.call(receiver, stat, set, evOverride, natureOverride);
        const raw = original.call(receiver, stat, set, evOverride, 1);
        return natureStatValue(raw, multiplier, hasOverflowStatMod(format));
    }

    function resolveClauseRules(bans, format) {
        if (!searchPassContext) return computeClauseRules(bans, format);
        let cache = searchPassContext.clauses.get(bans);
        if (!cache) searchPassContext.clauses.set(bans, cache = new Map());
        if (!cache.has(format)) cache.set(format, computeClauseRules(bans, format));
        return cache.get(format);
    }
/* QOL_CHAMPIONS_BUILDER_START */
// Champions-specific editor defaults. Mechanics and legality still come from
// the selected base format plus its explicit challenge rules, not OM presets.
const CHAMPIONS_EDITOR_RULES={
 standardag:['Obtainable','Team Preview','Cancel Mod','Endless Battle Clause','Adjust Level = 50','Species Clause','Item Clause = 1','Min Team Size = 6'],
 standardoms:['Standard AG','Sleep Moves Clause','Nickname Clause','OHKO Clause','Evasion Clause','Overflow Stat Mod'],
 standard:['Standard AG','Sleep Moves Clause','Nickname Clause','OHKO Clause','Evasion Clause'],
 standarddoubles:['Standard AG','Nickname Clause','OHKO Clause','Evasion Moves Clause','Gravity Sleep Clause'],
 standardnatdex:['Obtainable','NatDex Mod','Team Preview','Cancel Mod','Endless Battle Clause','Species Clause','Level Clause Mod','Sleep Moves Clause','Nickname Clause','OHKO Clause','Evasion Clause','Z-Move Clause','Terastal Clause'],
 standarddraft:['Standard AG','Nickname Clause','Sleep Clause Mod','OHKO Clause','Evasion Clause','!Item Clause'],
 flatrules:['Obtainable','Team Preview','Species Clause','Nickname Clause','Item Clause = 1','Adjust Level = 50','Picked Team Size = Auto','Min Team Size = 6','Cancel Mod'],
};
const CHAMPIONS_BASE_EDITOR_RULES={...{"gen9championsalmostanyability":["Standard OMs","+Unobtainable","!Obtainable Abilities","Ability Clause = 2"],"gen9championsbalancedhackmons":["-Nonexistent","Adjust Level = 50","Min Team Size = 6","OHKO Clause","Evasion Clause","Forme Clause","Team Preview","Cancel Mod","Sleep Moves Clause","Endless Battle Clause","EV Limit = 192","Hackmons Forme Legality"],"gen9championsgodlygift":["Standard OMs","Godly Gift Mod"],"gen9championsmixandmega":["Standard OMs"],"gen9championsstabmons":["Standard OMs","STABmons Move Legality"]},"gen9championsou":["Standard"],"gen9championsuu":["[Gen 9 Champions] OU"],"gen9championsdoubles":["Standard Doubles"],"gen9championsbssregmc":["Flat Rules","VGC Timer"],"gen9championsvgc2026regmc":["Flat Rules","VGC Timer","Open Team Sheets"],"gen9championsvgc2026regmcbo3":["Flat Rules","VGC Timer","Force Open Team Sheets","Best of = 3"],"gen9championscustomgame":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 50"],"gen9championsdoublescustomgame":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 50"],"gen9championsmegaevolutionbattle":["Flat Rules","VGC Timer"],"gen9championsdraft":["Standard Draft"],"gen9champions4v4doublesdraft":["Flat Rules","VGC Timer"],"gen9championsnatdexdraft":["Standard Draft","NatDex Mod"],"gen9championsnationaldex":["Standard NatDex"],"gen9championsdoublesou":["Standard Doubles","Evasion Abilities Clause"],"gen9championsvgc2026regmd":["Flat Rules","VGC Timer","Open Team Sheets"],"gen9championsvgc2026regmdbo3":["Flat Rules","VGC Timer","Force Open Team Sheets","Best of = 3"],"gen9championsbssregmd":["Flat Rules","VGC Timer"]};
const INHERITED_EDITOR_FORMAT_RULES={"gen9ou":["Standard","Evasion Abilities Clause","Sleep Moves Clause","!Sleep Clause Mod"],"gen9anythinggoes":["Standard AG"],"gen9customgame":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"gen9balancedhackmons":["OHKO Clause","Evasion Clause","Species Clause","Team Preview","HP Percentage Mod","Cancel Mod","Sleep Moves Clause","Endless Battle Clause","Hackmons Forme Legality","Species Reveal Clause","Terastal Clause"],"gen9purehackmons":["Team Preview","HP Percentage Mod","Cancel Mod","Hackmons Forme Legality","Species Reveal Clause","Endless Battle Clause"],"gen9almostanyability":["Standard OMs","!Obtainable Abilities","Ability Clause = 1","Sleep Moves Clause","Terastal Clause"],"gen9stabmons":["Standard OMs","STABmons Move Legality","Sleep Moves Clause","Terastal Clause"],"gen9godlygift":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause","Godly Gift Mod"]};
Object.assign(CHAMPIONS_BASE_EDITOR_RULES,{"gen9championsalmostanyability":["Standard OMs","+Unobtainable","!Obtainable Abilities","Ability Clause = 2","-Gengar-Mega","-Regigigas","-Arena Trap","-Comatose","-Contrary","-Fur Coat","-Good as Gold","-Gorilla Tactics","-Huge Power","-Ice Scales","-Illusion","-Imposter","-Innards Out","-Magic Bounce","-Magnet Pull","-Moody","-Neutralizing Gas","-Orichalcum Pulse","-Parental Bond","-Poison Heal","-Pure Power","-Shadow Tag","-Simple","-Speed Boost","-Spicy Spray","-Stakeout","-Unburden","-Water Bubble","-Wonder Guard","-King's Rock","-Baton Pass","-Last Respects"],"gen9championsbalancedhackmons":["-Nonexistent","Adjust Level = 50","Min Team Size = 6","OHKO Clause","Evasion Clause","Forme Clause","Team Preview","Cancel Mod","Sleep Moves Clause","Endless Battle Clause","EV Limit = 192","Hackmons Forme Legality","-Regigigas","-Contrary","-Huge Power","-Illusion","-Innards Out","-Moody","-Parental Bond","-Poison Heal","-Pure Power","-Shadow Tag","-Simple","-Spicy Spray","-Stakeout","-Water Bubble","-Gengarite","-King's Rock","-Baton Pass","-Belly Drum","-Ceaseless Edge","-Electrify","-Imprison","-Last Respects","-Revival Blessing","-Shed Tail","-Shell Smash","-Substitute"],"gen9championsgodlygift":["Standard OMs","Godly Gift Mod","-Araquanid","-Dragapult","-Gengar-Mega","-Gholdengo","-Medicham","-Huge Power","-Moody","-Focus Band","-King's Rock","-Quick Claw","-Baton Pass","-Last Respects","-Shed Tail","*Baxcalibur","*Zero to Hero"],"gen9championsmixandmega":["Standard OMs","-Moody","-Beedrillite","-Blazikenite","-Gengarite","-Kangaskhanite","-Lucarionite Z","-Malamarite","-Mawilite","-Medichamite","-Pidgeotite","-Raichunite Y","-Red Orb","-Scovillainite","-Starminite","-Baton Pass","-Last Respects","-Shed Tail","*Ceruledge","*Regigigas"],"gen9championsstabmons":["Standard OMs","STABmons Move Legality","-Baxcalibur","-Dragapult","-Gengar-Mega","-Kingambit","-Salamence-Mega","-Starmie-Mega","-Moody","-King's Rock","-Baton Pass","-Last Respects","-Shed Tail","*Belly Drum","*Ceaseless Edge","*Clangorous Soul","*Dragon Energy","*Electro Shot","*Extreme Speed","*Final Gambit","*No Retreat","*Revival Blessing","*Shell Smash","*Shift Gear","*Triple Arrows"]});
function isChampionsBuilderFormat(format){return /^gen\d+champions/.test(String(format||'').split('@@@')[0]);}
function editorRuleChildren(id,format){return isChampionsBuilderFormat(format)&&Object.hasOwn(CHAMPIONS_EDITOR_RULES,id)?CHAMPIONS_EDITOR_RULES[id]:isChampionsBuilderFormat(format)&&CHAMPIONS_BASE_EDITOR_RULES[id]||INHERITED_EDITOR_FORMAT_RULES[id]||SHOWDOWN_RULE_INHERITANCE[id];}
function championsBaseEditorRules(format){return CHAMPIONS_BASE_EDITOR_RULES[String(format||'').split('@@@')[0]]||[];}
const codedFormatLegalityCache=new Map();
function codedFormatLegality(format){
 if(!String(format||'').includes('@@@')&&!/^gen\d+champions(?:almostanyability|balancedhackmons|godlygift|mixandmega|stabmons)$/.test(String(format)))return null;
 const base=String(format).split('@@@')[0],rules=CHAMPIONS_BASE_EDITOR_RULES[base]||INHERITED_EDITOR_FORMAT_RULES[base];
 if(!rules)return null;
 if(codedFormatLegalityCache.has(format))return codedFormatLegalityCache.get(format);
 const clauses=computeClauseRules({ruleset:rules},format);
 if(codedFormatLegalityCache.size>=64)codedFormatLegalityCache.delete(codedFormatLegalityCache.keys().next().value);
 codedFormatLegalityCache.set(format,clauses);return clauses;
}
function codedFormeFreedom(format){const rules=codedFormatLegality(format);return !!rules&&!rules.has('obtainableformes');}
function patchCodedFormeSelection(){
 return patchMethod(window.TeambuilderRoom?.prototype,'setPokemon','__qolCodeFormeFreedom',original=>function(val,...args){
  const dex=this.curTeam?.dex,species=dex?.species?.get(val),prior=this.curSet?.species;
  const rules=codedFormatLegality(this.curTeam?.format);
  const result=species?.exists&&rules&&!rules.has('obtainableformes')?withSpeciesOverrides(dex,species,{requiredItems:[],requiredItem:''},()=>original.call(this,val,...args)):original.call(this,val,...args);
  // Native code also uses a case-sensitive "hackmons" substring here; an
  // explicit re-addition of Obtainable Formes must take priority over that.
  if(rules?.has('obtainableformes')&&species?.exists&&prior!==species.name&&species.requiredItems?.length===1&&this.curSet?.item!==species.requiredItems[0]){
   this.curSet.item=species.requiredItems[0];this.$?.('input[name=item]').val(this.curSet.item);refreshItemIcon(this);this.save?.();
  }
  return result;
 });
}
function paintCodedGenderChoices(room){
 const rules=codedFormatLegality(room?.curTeam?.format);if(!rules||rules.has('obtainablemisc'))return;
 for(const row of room.el.querySelectorAll('.detailsform .formrow')){
  if(row.querySelector('.formlabel')?.textContent.trim()!=='Gender:'||row.dataset.qolFreeGender)continue;
  const content=[...row.children].find(el=>el.tagName==='DIV');if(!content)continue;
  content.replaceChildren();row.dataset.qolFreeGender='true';
  for(const [value,text]of [['M','Male'],['F','Female'],['N','Genderless']]){
   const label=document.createElement('label'),input=document.createElement('input');label.className='checkbox inline';input.type='radio';input.name='gender';input.value=value;input.checked=room.curSet?.gender===value;label.append(input,document.createTextNode(' '+text));content.append(label,document.createTextNode(' '));
  }
 }
}
function challengeEditorValues(format,ops){
 const values=new Map();
 const apply=(raw,path=new Set(),removing=false)=>{
  const op=parseChallengeRule(raw);if(!op||path.has(op.id))return;
  const remove=removing||op.kind==='remove';
  if(remove)values.delete(op.id);else if(['value','replace'].includes(op.kind))values.set(op.id,op.value);
  if(['rule','remove'].includes(op.kind))for(const child of editorRuleChildren(op.id,format)||[])apply(child,new Set([...path,op.id]),remove);
 };
 for(const raw of ops)apply(raw);return values;
}
function championsBuilderStat(dex,format,stat,set,evOverride,natureOverride){
 // Native getStat initializes these before returning; renderSet immediately
 // reads set.evs[stat] afterwards. Packed all-zero spreads omit the objects.
 // Preserve that contract even when our Champions formula bypasses native code.
 if(!set.evs)set.evs={};
 if(!set.ivs)set.ivs={hp:31,atk:31,def:31,spa:31,spd:31,spe:31};
 if(set.ivs[stat]===undefined)set.ivs[stat]=31;
 if(!set.level)set.level=window.Dex.formats.get(format).defaultLevel;
 const species=dex.species.get(set.species);
 if(!species.exists)return 0;
 const base=species.baseStats[stat];
 if(stat==='hp'&&base===1)return 1;
 const sp=evOverride===undefined?(set.evs?.[stat]||0):evOverride;
 const level=set.level||window.Dex.formats.get(format).defaultLevel;
 const profile=editorRuleProfile(format);
 let raw=profile.clauses.has('levelclausemod')?Math.floor((2*base+31+Math.max(2*sp-1,0))*level/100)+(stat==='hp'?level+10:5):base+sp+(stat==='hp'?75:20);
 if(stat==='hp')return raw;
 const nature=window.BattleNatures?.[set.nature];
 const multiplier=natureOverride||(nature?.plus===nature?.minus?1:nature?.plus===stat?1.1:nature?.minus===stat?0.9:1);
 return natureStatValue(raw,multiplier,hasOverflowStatMod(format));
}
function patchChampionsBuilderDefaults(){
 if(!window.Dex?.formats?.get)return false;
 return patchMethod(window.Dex.formats,'get','__qolChampionsCodeDefaults',original=>{
 const levels=new Map();
 return function(format,...args){
  const result=original.call(this,format,...args);
  if(typeof format!=='string'||!format.includes('@@@')||!isChampionsBuilderFormat(format))return result;
  const base=original.call(this,format.split('@@@')[0],...args);
  const key=format+'|'+base.defaultLevel;
  if(levels.has(key))return {...result,defaultLevel:levels.get(key)};
  const values=challengeEditorValues(format,[...championsBaseEditorRules(format),...formatRuleTokens(format).map(op=>op.raw)]);
  const value=values.get('adjustlevel')||values.get('defaultlevel');
  const inherited=challengeEditorValues(format,championsBaseEditorRules(format));
  const level=/^\d+$/.test(value||'')?Number(value):inherited.has('adjustlevel')&&!values.has('adjustlevel')?100:base.defaultLevel||50;
  if(levels.size>=64)levels.delete(levels.keys().next().value);levels.set(key,level);
  return {...result,defaultLevel:level};
 };});
}

/* QOL_CHAMPIONS_BUILDER_END */
    function computeClauseRules(bans, format) {
        const effective = new Set();
        // /formathelp's ruleset supplies the named format's server-verified
        // rules, and @@@ tokens supply overrides for imported formats.
        // Inline custom rules are processed in order, never by substring.
        const ops = [...(bans.ruleset || []), ...formatRuleTokens(format).map((op) => op.raw)];
        const activate = (id, path = new Set()) => {
            if (path.has(id)) return;
            effective.add(id);
            const children = editorRuleChildren(id,format);
            if (children) for (const name of children) {const op=parseChallengeRule(name);if(op?.kind==='remove')deactivate(op.id,new Set([...path,id]));else if(op)activate(op.id,new Set([...path,id]));}
        };
        const deactivate = (id, path = new Set()) => {
            if (path.has(id)) return;
            effective.delete(id);
            const children = editorRuleChildren(id,format);
            if (children) for (const name of children) {const op=parseChallengeRule(name);if(op&&op.kind!=='remove')deactivate(op.id,new Set([...path,id]));}
        };
        for (const token of ops) {
            const op = parseChallengeRule(token);
            if (!op || !['rule', 'value', 'replace', 'remove'].includes(op.kind)) continue;
            if (op.kind === 'remove') deactivate(op.id);
            else activate(op.id);
        }
        return effective;
    }

    // This is an editor overlay, not a substitute for Showdown's TeamValidator.
    // Especially for team-wide/compound clauses, the server is authoritative.
    function addExplicitClauseBans(bans, format) {
        if (!bans) return bans;
        const effective = resolveClauseRules(bans, format);
        for (const id of effective) {
            const lists = SHOWDOWN_RULE_BANLIST[id];
            if (!lists) continue;
            for (const [kind, entries] of Object.entries(lists)) {
                const unbanned = kind === 'moves' ? bans.unbannedMoves :
                    kind === 'items' ? bans.unbannedItems : bans.unbannedAbilities;
                for (const moveId of entries) if (!unbanned?.has(moveId)) bans[kind].add(moveId);
            }
        }
        if (effective.has('zmoveclause') || effective.has('gemsclause')) {
            for (const [key, item] of Object.entries(window.BattleItems || {})) {
                const id = toID(item?.id || key);
                if (!id || bans.unbannedItems?.has(id)) continue;
                if (effective.has('zmoveclause') && item?.zMove) bans.items.add(id);
                if (effective.has('gemsclause') && item?.isGem) bans.items.add(id);
            }
        }
        return bans;
    }

    // The format's bans with the team's custom rules applied; null until the base list has loaded.
    function getMergedBansForFormat(format, seen = new Set()) {
        if (!searchPassContext || seen.size || battleCommandRoom?.__qolIgnoreBans) return computeMergedBansForFormat(format, seen);
        if (!searchPassContext.bans.has(format)) searchPassContext.bans.set(format, computeMergedBansForFormat(format, seen));
        return searchPassContext.bans.get(format);
    }
    function computeMergedBansForFormat(format, seen) {
        if(battleCommandRoom?.__qolIgnoreBans) return emptyBanSections();
        const baseId = fmtId(String(format || '').split('@@@')[0]);
        if (!baseId || seen.has(baseId)) return emptyBanSections();
        seen.add(baseId);
        // Convergence has a named list of its own, but is excluded from the
        // generic /tier cache. Keep its bans available to the ability search
        // decorator as well as the movepool provider.
        if (!isConvergenceMegamons(format) && baseId === 'gen9convergence' && isConvergenceEnabled(format) && convergenceBans) {
            const rules = String(format).split('@@@')[1] || '';
            if (!rules.trim()) return addExplicitClauseBans(cloneBans(convergenceBans), format);
            const tokens = rules.split(',').map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
            return addExplicitClauseBans(applyCustomRuleTokens(convergenceBans, tokens), format);
        }

        const id = genericBanFormatId(format);
        if (!id) return null;

        const entry = requestGenericBanlist(id);
        if (!entry.loaded || !entry.bans) {const fallback=emptyBanSections();fallback.ruleset=championsBaseEditorRules(format);return String(format).includes('@@@')?addExplicitClauseBans(applyCustomRuleTokens(fallback,formatRuleTokens(format).map(op=>op.raw)),format):null;}

        const rules = String(format).split('@@@')[1] || '';
        let merged = applyCustomRuleTokens(entry.bans, entry.bans.ruleset.filter(rule => /^[+*-]/.test(rule)));
        const tokens = rules.split(',').map((t) => t.trim()).filter(Boolean);
        const removed = new Set(tokens.filter((t) => t.startsWith('!')).map((t) => toID(t.slice(1))));
        for (const rule of [...entry.bans.ruleset, ...tokens]) {
            if (/^[!+*-]/.test(rule)) continue;
            const id = toID(rule);
            // Named rules/clause inheritance is handled by resolveClauseRules.
            // They are not independent ladder formats; requesting /formathelp
            // for every rule causes spurious PMs and unusable banlist caches.
            if (removed.has(id) || RULE_CATALOG.has(id) || !window.BattleFormats?.[id]) continue;
            const inherited = getMergedBansForFormat(id, new Set(seen));
            if (!inherited) continue;
            for (const key of Object.keys(merged)) {
                if (merged[key] instanceof Set) for (const value of inherited[key] || []) merged[key].add(value);
            }
        }
        return addExplicitClauseBans(applyCustomRuleTokens(merged, tokens), format);
    }

    const getMergedBans = (room) => getMergedBansForFormat(room?.curTeam?.format);

    function parseTSABanlist(html) {
        const ids = parseNameListFromHtml(html, '[Gen 9] Tier Shift AAA', 'Bans');
        if (!ids) return false;

        tsaBanlist = ids;
        BL.tsa.loaded = true;
        console.log(LOG, 'Loaded Tier Shift AAA banlist:', [...ids]);
        return true;
    }

    function parseGodlyGiftRestricted(html) {
        const ids = parseNameListFromHtml(html, '[Gen 9] Godly Gift', 'Restricted');
        if (!ids) return false;

        godlyGiftRestricted = ids;
        BL.gg.loaded = true;
        console.log(LOG, 'Loaded Godly Gift Restricted list:', [...ids]);
        return true;
    }

    function parseConvergenceBanlist(html) {
        const sections = parseFormatSectionTokens(html, null);
        if (!sections || !Object.keys(sections).length) return false;

        convergenceBans = parseBanSections(sections);
        BL.conv.loaded = true;
        overflowRuleCache.clear();
        challengeEditorProfiles.clear();
        convergenceIndexCache.clear();
        convergenceMoveCache.clear();
        console.log(LOG, 'Loaded Convergence bans');

        // Rebuild the open search once the banlist arrives.
        const room = getTeambuilderRoom();
        if (getActiveMods(room).includes(MOD.CONVERGENCE)) {
            refreshSearch(room, {clearBase: true});
        }
        return true;
    }

    // ---------- generic (every other format) ----------
    //
    // Infer standard tier bans immediately, then fill in the format's declared
    // lists from /formathelp. Named format inheritance is merged at read time.
    const genericBanlists = new Map();
    let formatDataRevision = 0;

    // Keep the generation in the key: `/tier gen5pu` and `/tier gen9pu` have
    // different inherited bans. Some client versions omit it from search.format,
    // so recover it from the active team when the base format matches.
    function genericBanFormatId(format) {
        let id = fmtId(String(format || '').split('@@@')[0]);
        if (id && !/^gen\d+/.test(id)) {
            const teamId = fmtId(String(getActiveTeambuilderRoom()?.curTeam?.format || '').split('@@@')[0]);
            if (/^gen\d+/.test(teamId) && stripGen(teamId) === id) id = teamId;
        }
        if (!id) return null;
        if(['convmegamons','convergencemegamons','gen9convmegamons'].includes(id))return 'gen9convergencemegamons';
        return id;
    }

    function emptyBanSections() {
        return {
            species: new Set(), baseSpecies: new Set(), tiers: new Set(), tags: new Set(),
            types: new Set(), teraTypes: new Set(),
            unbanned: new Set(), unbannedBase: new Set(),
            unbannedMoves: new Set(), unbannedAbilities: new Set(), unbannedItems: new Set(), abilities: new Set(),
            restricted: new Set(), restrictedBase: new Set(), restrictedAbilities: new Set(),
            abilityCombos: new Set(), ruleset: [],
            moves: new Set(), items: new Set(), restrictedMoves: new Set(), restrictedItems: new Set(),
        };
    }

    // The lower standard singles tiers ban every tier above them. The current
    // tier membership is read from the format's generation-specific Dex below.
    const STANDARD_TIER_ORDER = [
        'ag', 'uber', 'ou', 'uubl', 'uu', 'rubl', 'ru', 'nubl', 'nu', 'publ', 'pu', 'zubl', 'zu', 'nfe', 'lc',
    ];
    const NATIVE_FORMAT_RULE_FALLBACKS={"gen9randombattle":{"Ruleset":["PotD","Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9ou":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Moves Clause","!Sleep Clause Mod"],"Bans":["Uber","AG","Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail","Tera Blast"],"Unbans":[],"Restricted":[]},"gen9championsou":{"Ruleset":["Standard"],"Bans":["AG","Uber","Moody","Damp Rock","King's Rock","Light Clay","Quick Claw","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9championsnationaldex":{"Ruleset":["Standard NatDex"],"Bans":["ND Uber","ND AG","Arena Trap","Moody","Power Construct","Shadow Tag","King's Rock","Quick Claw","Razor Fang","Assist","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9doublesou":{"Ruleset":["Standard Doubles","Evasion Abilities Clause"],"Bans":["DUber","Shadow Tag","Commander"],"Unbans":[],"Restricted":[]},"gen9championsdoublesou":{"Ruleset":["Standard Doubles","Evasion Abilities Clause"],"Bans":["DUber"],"Unbans":[],"Restricted":[]},"gen9championsvgc2026regmd":{"Ruleset":["Flat Rules","VGC Timer","Open Team Sheets"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsvgc2026regmdbo3":{"Ruleset":["Flat Rules","VGC Timer","Force Open Team Sheets","Best of = 3"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsbssregmd":{"Ruleset":["Flat Rules","VGC Timer"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9unratedrandombattle":{"Ruleset":["Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9freeforallrandombattle":{"Ruleset":["Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9randombattleblitz":{"Ruleset":["[Gen 9] Random Battle","Blitz"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9multirandombattle":{"Ruleset":["Max Team Size = 3","Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9ubers":{"Ruleset":["Standard"],"Bans":["AG","Moody","King's Rock","Razor Fang","Baton Pass","Last Respects"],"Unbans":[],"Restricted":[]},"gen9uu":{"Ruleset":["[Gen 9] OU"],"Bans":["OU","UUBL"],"Unbans":[],"Restricted":[]},"gen9ru":{"Ruleset":["[Gen 9] UU"],"Bans":["UU","RUBL","Light Clay"],"Unbans":[],"Restricted":[]},"gen9nu":{"Ruleset":["[Gen 9] RU"],"Bans":["RU","NUBL","Drought","Grassy Surge","Quick Claw"],"Unbans":[],"Restricted":[]},"gen9pu":{"Ruleset":["[Gen 9] NU"],"Bans":["NU","PUBL","Damp Rock"],"Unbans":[],"Restricted":[]},"gen9lc":{"Ruleset":["Little Cup","Standard"],"Bans":["Basculin-White-Striped","Cutiefly","Diglett-Base","Dunsparce","Duraludon","Flittle","Gastly","Girafarig","Gligar","Magby","Meditite","Misdreavus","Murkrow","Porygon","Qwilfish-Hisui","Rufflet","Scraggy","Scyther","Shellder","Sneasel","Sneasel-Hisui","Snivy","Stantler","Torchic","Voltorb-Hisui","Vullaby","Vulpix","Vulpix-Alola","Yanma","Moody","Heat Rock","Baton Pass","Sticky Web"],"Unbans":[],"Restricted":[]},"gen9monotype":{"Ruleset":["Standard","Evasion Abilities Clause","Same Type Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Blaziken","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Giratina","Giratina-Origin","Gliscor","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kingambit","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Solgaleo","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Moody","Shadow Tag","Booster Energy","Damp Rock","Focus Band","King's Rock","Quick Claw","Razor Fang","Smooth Rock","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9cap":{"Ruleset":["[Gen 9] OU","+CAP"],"Bans":["Crucibellite","Rage Fist"],"Unbans":[],"Restricted":[]},"gen9bssregi":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 9","VGC Timer","Limit Two Restricted"],"Bans":[],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen9customgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9randomdoublesbattle":{"Ruleset":["PotD","Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Illusion Level Mod","Sleep Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9doublesubers":{"Ruleset":["Standard Doubles","!Gravity Sleep Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9doublesuu":{"Ruleset":["[Gen 9] Doubles OU"],"Bans":["DOU","DBL"],"Unbans":[],"Restricted":[]},"gen9doubleslc":{"Ruleset":["Standard Doubles","Little Cup","Sleep Clause Mod"],"Bans":["Basculin-White-Striped","Dunsparce","Duraludon","Girafarig","Gligar","Misdreavus","Murkrow","Qwilfish-Hisui","Scyther","Sneasel","Sneasel-Hisui","Stantler","Vulpix","Vulpix-Alola","Yanma"],"Unbans":[],"Restricted":[]},"gen9doublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsrandombattle":{"Ruleset":["Obtainable","Species Clause","Cancel Mod","Sleep Clause Mod","Illusion Level Mod","Level Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsuu":{"Ruleset":["[Gen 9 Champions] OU"],"Bans":["OU","UUBL","Drought"],"Unbans":[],"Restricted":[]},"gen9championsbssregmc":{"Ruleset":["Flat Rules","VGC Timer"],"Bans":["Cobalion","Cryogonal","Dondozo","Flamigo","Flygon","Grafaiai","Greninja-Bond","Grumpig","Heatran","Kecleon","Latias","Latios","Porygon-Z","Regice","Regidrago","Regieleki","Regigigas","Regirock","Registeel","Seviper","Tatsugiri","Terrakion","Virizion","Zangoose","Adrenaline Orb","Assault Vest","Choice Band","Choice Specs","Flame Orb","Heatranite","Latiasite","Latiosite","Mirror Herb","Tatsugirinite","Toxic Orb","Weakness Policy"],"Unbans":[],"Restricted":[]},"gen9championsrandomdoublesbattle":{"Ruleset":["Obtainable","Species Clause","Cancel Mod","Sleep Clause Mod","Illusion Level Mod","Level Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsvgc2026regmc":{"Ruleset":["Flat Rules","VGC Timer","Open Team Sheets"],"Bans":["Cobalion","Cryogonal","Dondozo","Flamigo","Flygon","Grafaiai","Greninja-Bond","Grumpig","Heatran","Kecleon","Latias","Latios","Porygon-Z","Regice","Regidrago","Regieleki","Regigigas","Regirock","Registeel","Seviper","Tatsugiri","Terrakion","Virizion","Zangoose","Adrenaline Orb","Assault Vest","Choice Band","Choice Specs","Flame Orb","Heatranite","Latiasite","Latiosite","Mirror Herb","Tatsugirinite","Toxic Orb","Weakness Policy"],"Unbans":[],"Restricted":[]},"gen9championsvgc2026regmcbo3":{"Ruleset":["Flat Rules","VGC Timer","Force Open Team Sheets","Best of = 3"],"Bans":["Cobalion","Cryogonal","Dondozo","Flamigo","Flygon","Grafaiai","Greninja-Bond","Grumpig","Heatran","Kecleon","Latias","Latios","Porygon-Z","Regice","Regidrago","Regieleki","Regigigas","Regirock","Registeel","Seviper","Tatsugiri","Terrakion","Virizion","Zangoose","Adrenaline Orb","Assault Vest","Choice Band","Choice Specs","Flame Orb","Heatranite","Latiasite","Latiosite","Mirror Herb","Tatsugirinite","Toxic Orb","Weakness Policy"],"Unbans":[],"Restricted":[]},"gen9championsrosterranchrumble":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 10","Picked Team Size = 4"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championscustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 50"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsdoublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 50"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9draft":{"Ruleset":["Standard Draft","Min Source Gen = 9"],"Bans":[],"Unbans":[],"Restricted":[]},"gen96v6doublesdraft":{"Ruleset":["Standard Draft","!Sleep Clause Mod","!Evasion Clause","Min Source Gen = 9"],"Bans":[],"Unbans":[],"Restricted":[]},"gen94v4doublesdraft":{"Ruleset":["Standard Draft","Item Clause = 1","VGC Timer","!Sleep Clause Mod","!OHKO Clause","!Evasion Clause","Adjust Level = 50","Picked Team Size = 4","Min Source Gen = 9"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9natdexdraft":{"Ruleset":["Standard Draft","+Unobtainable","+Past","Min Source Gen = 1"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9natdex6v6doublesdraft":{"Ruleset":["[Gen 9] 6v6 Doubles Draft","+Unobtainable","+Past","!! Min Source Gen = 3"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9natdexlcdraft":{"Ruleset":["[Gen 9] NatDex Draft","Item Clause = 2","Little Cup"],"Bans":["Dragon Rage","Sonic Boom"],"Unbans":[],"Restricted":[]},"gen9championsdraft":{"Ruleset":["Standard Draft"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9champions4v4doublesdraft":{"Ruleset":["Flat Rules","VGC Timer"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnatdexdraft":{"Ruleset":["Standard Draft","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8draft":{"Ruleset":["Standard Draft","Dynamax Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8natdexdraft":{"Ruleset":["Standard Draft","NatDex Mod","Dynamax Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8natdex4v4doublesdraft":{"Ruleset":["Standard Draft","Item Clause = 1","NatDex Mod","!Sleep Clause Mod","!OHKO Clause","!Evasion Moves Clause","Adjust Level = 50","Picked Team Size = 4"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7draft":{"Ruleset":["Standard Draft","+LGPE"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6draft":{"Ruleset":["Standard Draft"],"Bans":["Moody","Soul Dew","Swagger"],"Unbans":[],"Restricted":[]},"gen5draft":{"Ruleset":["Standard Draft","-Unreleased","DryPass Clause","Gems Clause","Sleep Moves Clause"],"Bans":["Moody","King's Rock","Quick Claw","Soul Dew","Assist","Swagger","Drizzle ++ Swift Swim","Drought ++ Chlorophyll","Sand Stream ++ Sand Rush","Landorus + Sheer Force","Excadrill + Sand Rush"],"Unbans":[],"Restricted":[]},"gen4draft":{"Ruleset":["Standard Draft","DryPass Clause","!Team Preview","!Evasion Abilities Clause","Accuracy Moves Clause"],"Bans":["King's Rock","Quick Claw","Assist","Swagger","Sand Stream ++ Sand Veil","Snow Warning ++ Snow Cloak","No Guard + Dynamic Punch","Baton Pass + Magnet Rise"],"Unbans":[],"Restricted":[]},"gen3draft":{"Ruleset":["Standard Draft"],"Bans":["Assist"],"Unbans":[],"Restricted":[]},"gen99for9randombattle":{"Ruleset":["[Gen 9] Random Battle","Max Team Size = 9"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9typemons":{"Ruleset":["Standard OMs","Evasion Clause","!Obtainable Moves","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Azumarill","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Enamorus-Incarnate","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Komala","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Urshifu-Rapid-Strike","Urshifu","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Stench","Damp Rock","Heat Rock","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":["Blazing Torque","Combat Torque","Corrosive Gas","Magical Torque","Noxious Torque"],"Restricted":["Belly Drum","Boomburst","Burning Bulwark","Ceaseless Edge","Clangorous Soul","Dire Claw","Dragon Energy","Encore","Eruption","Esper Wing","Extreme Speed","Fillet Away","Final Gambit","Glare","Lumina Crash","No Retreat","Quiver Dance","Rage Fist","Revival Blessing","Shell Smash","Shift Gear","Tail Glow","Tidy Up","Transform","Triple Arrows","V-create","Victory Dance","Water Spout","Wicked Blow","Wicked Torque"]},"gen9camomons":{"Ruleset":["Standard OMs","Sleep Clause Mod","Evasion Items Clause","Evasion Abilities Clause","Terastal Clause","Camomons Mod"],"Bans":["Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dragonite","Drednaw","Enamorus-Incarnate","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kommo-o","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Manaphy","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Roaring Moon","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Tornadus-Therian","Ursaluna-Bloodmoon","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Booster Energy","King's Rock","Light Clay","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9nationaldexpokebilitiesaaa":{"Ruleset":["Standard OMs","NatDex Mod","!Obtainable Abilities","Ability Clause = 2","AAA Restricted Abilities","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause","Terastal Clause","Z-Move Clause"],"Bans":["Annihilape","Arcanine-Hisui","Arceus","Arctozolt","Basculin","Basculegion","Baxcalibur","Bisharp","Blacephalon","Blastoise-Mega","Blaziken-Mega","Braviary-Hisui","Calyrex-Ice","Calyrex-Shadow","Ceruledge","Cetitan","Chien-Pao","Chi-Yu","Clefable","Cloyster","Conkeldurr","Darkrai","Darmanitan-Galar","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dracovish","Dracozolt","Dragapult","Dragonite","Drednaw","Enamorus-Incarnate","Espathra","Eternatus","Excadrill","Flutter Mane","Genesect","Gengar-Mega","Gholdengo","Hoopa-Unbound","Giratina","Giratina-Origin","Gouging Fire","Groudon","Hawlucha","Ho-Oh","Iron Bundle","Iron Valiant","Kangaskhan-Mega","Kartana","Kingambit","Kingdra","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lucario-Mega","Lugia","Lunala","Magearna","Marshadow","Melmetal","Mewtwo","Miraidon","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palkia","Palkia-Origin","Poliwrath","Porygon-Z","Pheromosa","Raging Bolt","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Shedinja","Sneasler","Solgaleo","Spectrier","Tapu Lele","Urshifu-Rapid-Strike","Urshifu-Single-Strike","Volcarona","Walking Wake","Weavile","Xerneas","Xurkitree","Yveltal","Zacian","Zacian-Crowned","Zekrom","Zygarde-50%","Arena Trap","Emergency Exit","Magnet Pull","Moody","Neutralizing Gas","Regenerator > 2","Shadow Tag","Wimp Out","King's Rock","Quick Claw","Razor Fang","Assist","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Comatose","Contrary","Fur Coat","Good as Gold","Gorilla Tactics","Hadron Engine","Huge Power","Ice Scales","Illusion","Imposter","Innards Out","Magic Bounce","Orichalcum Pulse","Parental Bond","Poison Heal","Pure Power","Quick Draw","Simple","Speed Boost","Stakeout","Stench","Tinted Lens","Toxic Debris","Triage","Unburden","Water Bubble","Wonder Guard"]},"gen9nfe":{"Ruleset":["Standard OMs","Not Fully Evolved","Sleep Moves Clause","Terastal Clause"],"Bans":["Basculin-White-Striped","Bisharp","Chansey","Combusken","Dipplin","Duraludon","Dusclops","Electabuzz","Gligar","Gurdurr","Haunter","Magmar","Magneton","Misdreavus","Porygon2","Primeape","Qwilfish-Hisui","Rhydon","Scraggy","Scyther","Sneasel","Sneasel-Hisui","Ursaring","Vigoroth","Vulpix-Base","Arena Trap","Magnet Pull","Moody","Shadow Tag","Toxic Debris","Baton Pass","Toxic Spikes"],"Unbans":[],"Restricted":[]},"gen9nationaldexubersuu":{"Ruleset":["[Gen 9] National Dex Ubers"],"Bans":["Alomomola","Arceus-Normal","Arceus-Dark","Arceus-Ground","Calyrex-Ice","Deoxys-Attack","Deoxys-Speed","Ditto","Dondozo","Eternatus","Giratina-Origin","Groudon-Primal","Ho-Oh","Kyogre-Primal","Lunala","Marshadow","Mewtwo-Mega-Y","Necrozma-Dusk-Mane","Necrozma-Ultra","Salamence-Mega","Smeargle","Yveltal","Zacian-Crowned","Zygarde-50%","Arceus-Dragon","Arceus-Fairy","Arceus-Fire","Arceus-Flying","Arceus-Ghost","Arceus-Water","Blaziken-Mega","Chi-Yu","Chien-Pao","Dracovish","Flutter Mane","Groudon","Kyogre","Kyurem-Black","Rayquaza","Shaymin-Sky","Zacian","Zekrom","Power Construct","Light Clay","Ultranecrozium Z","Last Respects"],"Unbans":[],"Restricted":[]},"gen9touhoumonsrandombattle":{"Ruleset":["[Gen 9] Random Battle","Terastal Clause","Data Preview"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5uu":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Clause Mod"],"Bans":["Uber","OU","UUBL","Arena Trap","Drought","Sand Stream","Snow Warning","Prankster + Assist","Prankster + Copycat","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen1su":{"Ruleset":["[Gen 1] ZU"],"Bans":["Butterfree","Dragonair","Drowzee","Flareon","Kingler","Machamp","Muk","Nidoqueen","Omanyte","Onix","Parasect","Sandslash","Slowpoke","Tentacool","Vileplume","Weezing","Wigglytuff","Flash","Sand Attack","Smokescreen"],"Unbans":[],"Restricted":[]},"gen6vgc2016":{"Ruleset":["Flat Rules","Min Source Gen = 6","Limit Two Restricted"],"Bans":["Soul Dew"],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen9championsalmostanyability":{"Ruleset":["Standard OMs","+Unobtainable","!Obtainable Abilities","Ability Clause = 2"],"Bans":["Gengar-Mega","Regigigas","Arena Trap","Comatose","Contrary","Fur Coat","Good as Gold","Gorilla Tactics","Huge Power","Ice Scales","Illusion","Imposter","Innards Out","Magic Bounce","Magnet Pull","Moody","Neutralizing Gas","Orichalcum Pulse","Parental Bond","Poison Heal","Pure Power","Shadow Tag","Simple","Speed Boost","Spicy Spray","Stakeout","Unburden","Water Bubble","Wonder Guard","King's Rock","Baton Pass","Last Respects"],"Unbans":[],"Restricted":[]},"gen9championsbalancedhackmons":{"Ruleset":["-Nonexistent","Adjust Level = 50","Min Team Size = 6","OHKO Clause","Evasion Clause","Forme Clause","Team Preview","Cancel Mod","Sleep Moves Clause","Endless Battle Clause","EV Limit = 192","Hackmons Forme Legality"],"Bans":["Regigigas","Contrary","Huge Power","Illusion","Innards Out","Moody","Parental Bond","Poison Heal","Pure Power","Shadow Tag","Simple","Spicy Spray","Stakeout","Water Bubble","Gengarite","King's Rock","Baton Pass","Belly Drum","Ceaseless Edge","Electrify","Imprison","Last Respects","Revival Blessing","Shed Tail","Shell Smash","Substitute"],"Unbans":[],"Restricted":[]},"gen9championsgodlygift":{"Ruleset":["Standard OMs","Godly Gift Mod"],"Bans":["Araquanid","Dragapult","Gengar-Mega","Gholdengo","Medicham","Huge Power","Moody","Focus Band","King's Rock","Quick Claw","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Baxcalibur","Zero to Hero"]},"gen9championsmixandmega":{"Ruleset":["Standard OMs"],"Bans":["Moody","Beedrillite","Blazikenite","Gengarite","Kangaskhanite","Lucarionite Z","Malamarite","Mawilite","Medichamite","Pidgeotite","Raichunite Y","Red Orb","Scovillainite","Starminite","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Ceruledge","Regigigas"]},"gen9championsstabmons":{"Ruleset":["Standard OMs","STABmons Move Legality"],"Bans":["Baxcalibur","Dragapult","Gengar-Mega","Kingambit","Salamence-Mega","Starmie-Mega","Moody","King's Rock","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Belly Drum","Ceaseless Edge","Clangorous Soul","Dragon Energy","Electro Shot","Extreme Speed","Final Gambit","No Retreat","Revival Blessing","Shell Smash","Shift Gear","Triple Arrows"]},"gen9almostanyability":{"Ruleset":["Standard OMs","!Obtainable Abilities","Ability Clause = 1","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Ceruledge","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dragapult","Dragonite","Enamorus-Incarnate","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Hoopa-Unbound","Iron Bundle","Iron Valiant","Keldeo","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Noivern","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regigigas","Reshiram","Shaymin-Sky","Slaking","Sneasler","Solgaleo","Spectrier","Urshifu","Urshifu-Rapid-Strike","Volcarona","Walking Wake","Weavile","Zacian","Zacian-Crowned","Zekrom","Arena Trap","Comatose","Contrary","Fur Coat","Good as Gold","Gorilla Tactics","Huge Power","Ice Scales","Illusion","Imposter","Innards Out","Magic Bounce","Magnet Pull","Moody","Neutralizing Gas","Orichalcum Pulse","Parental Bond","Poison Heal","Pure Power","Shadow Tag","Simple","Speed Boost","Stakeout","Toxic Debris","Triage","Unburden","Water Bubble","Wonder Guard","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9balancedhackmons":{"Ruleset":["OHKO Clause","Evasion Clause","Species Clause","Team Preview","HP Percentage Mod","Cancel Mod","Sleep Moves Clause","Endless Battle Clause","Hackmons Forme Legality","Species Reveal Clause","Terastal Clause"],"Bans":["Calyrex-Shadow","Deoxys-Attack","Diancie-Mega","Gengar-Mega","Mewtwo-Mega-X","Mewtwo-Mega-Y","Rayquaza-Mega","Regigigas","Shedinja","Slaking","Arena Trap","Contrary","Gorilla Tactics","Hadron Engine","Huge Power","Illusion","Innards Out","Libero","Liquid Ooze","Magnet Pull","Moody","Neutralizing Gas","Orichalcum Pulse","Parental Bond","Poison Heal","Protean","Pure Power","Shadow Tag","Stakeout","Water Bubble","Wonder Guard","King's Rock","Razor Fang","Baton Pass","Belly Drum","Ceaseless Edge","Clangorous Soul","Dire Claw","Electro Shot","Fillet Away","Imprison","Last Respects","Lumina Crash","No Retreat","Photon Geyser","Power Trip","Quiver Dance","Rage Fist","Revival Blessing","Shed Tail","Sleep Talk","Substitute","Shell Smash","Tail Glow","V-create"],"Unbans":[],"Restricted":[]},"gen9godlygift":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause","Godly Gift Mod"],"Bans":["Blissey","Calyrex-Shadow","Chansey","Deoxys-Attack","Koraidon","Kyurem-Black","Miraidon","Arena Trap","Gale Wings","Huge Power","Moody","Pure Power","Shadow Tag","Swift Swim","Focus Band","King's Rock","Quick Claw","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Alomomola","Annihilape","Araquanid","Arceus","Baxcalibur","Calyrex-Ice","Chien-Pao","Chi-Yu","Crawdaunt","Deoxys-Normal","Deoxys-Speed","Dialga","Dialga-Origin","Dragapult","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gliscor","Gouging Fire","Groudon","Hawlucha","Ho-Oh","Iron Bundle","Iron Hands","Kingambit","Kyogre","Kyurem","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regieleki","Reshiram","Serperior","Shaymin-Sky","Smeargle","Solgaleo","Spectrier","Terapagos","Toxapex","Ursaluna","Ursaluna-Bloodmoon","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom"]},"gen9mixandmega":{"Ruleset":["Standard OMs","Evasion Items Clause","Evasion Abilities Clause","Sleep Moves Clause","Terastal Clause"],"Bans":["Calyrex-Shadow","Koraidon","Kyogre","Miraidon","Moody","Shadow Tag","Beedrillite","Blazikenite","Gengarite","Kangaskhanite","Lucarionite Z","Malamarite","Mawilite","Medichamite","Pidgeotite","Raichunite Y","Red Orb","Scovillainite","Starminite","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Arceus","Calyrex-Ice","Ceruledge","Deoxys-Normal","Deoxys-Attack","Dialga","Eternatus","Flutter Mane","Gholdengo","Giratina","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kyurem-Black","Kyurem-White","Lugia","Lunala","Manaphy","Mewtwo","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Rayquaza","Regigigas","Reshiram","Slaking","Sneasler","Solgaleo","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Walking Wake","Zacian","Zekrom"]},"gen9pokebilitiesaaa":{"Ruleset":["Standard OMs","!Obtainable Abilities","Ability Clause = 2","AAA Restricted Abilities","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arcanine-Hisui","Arceus","Archaludon","Azumarill","Basculegion","Basculin","Baxcalibur","Blaziken","Braviary-Hisui","Calyrex-Ice","Calyrex-Shadow","Ceruledge","Cetitan","Chi-Yu","Chien-Pao","Cinccino","Clefable","Cloyster","Conkeldurr","Darkrai","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dragapult","Dragonite","Drednaw","Enamorus-Incarnate","Espathra","Eternatus","Excadrill","Floatzel","Flutter Mane","Gholdengo","Giratina","Giratina-Origin","Gouging Fire","Groudon","Hawlucha","Ho-Oh","Hoopa-Unbound","Houndstone","Iron Bundle","Iron Valiant","Kingambit","Kingdra","Kleavor","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Noivern","Ogerpon-Hearthflame","Palkia","Palkia-Origin","Poliwrath","Porygon-Z","Raging Bolt","Rayquaza","Reshiram","Reuniclus","Roaring Moon","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Ursaluna","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Venusaur","Victreebel","Volcarona","Walking Wake","Weavile","Yanmega","Zacian","Zacian-Crowned","Zapdos-Galar","Zekrom","Arena Trap","Magnet Pull","Moody","Neutralizing Gas","Shadow Tag","Regenerator > 2","King's Rock","Quick Claw","Razor Fang","Baton Pass","Shed Tail","Stored Power"],"Unbans":[],"Restricted":["Comatose","Contrary","Emergency Exit","Fur Coat","Good as Gold","Gorilla Tactics","Hadron Engine","Huge Power","Ice Scales","Illusion","Imposter","Innards Out","Magic Bounce","Orichalcum Pulse","Parental Bond","Poison Heal","Pure Power","Quick Draw","Simple","Speed Boost","Stakeout","Stench","Tinted Lens","Toxic Debris","Triage","Unburden","Water Bubble","Wimp Out","Wonder Guard"]},"gen9sharedpower":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Conkeldurr","Deoxys-Attack","Eternatus","Greninja","Kingambit","Kyogre","Kyurem-Black","Kyurem-White","Koraidon","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Rayquaza","Regieleki","Reshiram","Rillaboom","Scizor","Shaymin-Sky","Spectrier","Sneasler","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Neutralizing Gas","Shadow Tag","Speed Boost","Stench","Sturdy","Swift Swim","King's Rock","Leppa Berry","Razor Fang","Starf Berry","Baton Pass","Extreme Speed","Last Respects"],"Unbans":["Arceus-Bug","Arceus-Dragon","Arceus-Fire","Arceus-Ice"],"Restricted":["Armor Tail","Chlorophyll","Comatose","Contrary","Dazzling","Fur Coat","Gale Wings","Good as Gold","Huge Power","Ice Scales","Illusion","Imposter","Magic Bounce","Magic Guard","Magnet Pull","Mold Breaker","Multiscale","Poison Heal","Prankster","Protosynthesis","Psychic Surge","Pure Power","Quark Drive","Queenly Majesty","Quick Draw","Quick Feet","Regenerator","Sand Rush","Simple","Slush Rush","Stakeout","Stamina","Surge Surfer","Technician","Tinted Lens","Triage","Unaware","Unburden","Water Bubble"]},"gen9stabmons":{"Ruleset":["Standard OMs","STABmons Move Legality","Sleep Moves Clause","Terastal Clause"],"Bans":["Arceus","Azumarill","Baxcalibur","Basculegion-M","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dragapult","Dragonite","Enamorus-Incarnate","Eternatus","Flutter Mane","Garchomp","Giratina","Giratina-Origin","Gouging Fire","Groudon","Gyarados","Ho-Oh","Iron Bundle","Komala","Koraidon","Kyogre","Kyurem-Base","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Meloetta","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Ogerpon-Wellspring","Palkia","Palkia-Origin","Porygon-Z","Raging Bolt","Rayquaza","Reshiram","Roaring Moon","Shaymin-Sky","Solgaleo","Spectrier","Terapagos","Thundurus-Therian","Ursaluna","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Walking Wake","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Zoroark-Hisui","Arena Trap","Moody","Shadow Tag","Damp Rock","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Astral Barrage","Belly Drum","Ceaseless Edge","Clangorous Soul","Combat Torque","Dire Claw","Dragon Energy","Electro Shot","Esper Wing","Extreme Speed","Fillet Away","Final Gambit","Flower Trick","Gigaton Hammer","No Retreat","Rage Fist","Revival Blessing","Shell Smash","Shift Gear","Surging Strikes","Torch Song","Triple Arrows","V-create","Victory Dance","Water Shuriken","Wicked Blow","Wicked Torque"]},"gen6purehackmons":{"Ruleset":["-Nonexistent","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause","EV limit = 510"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9nationaldex":{"Ruleset":["Standard NatDex","Terastal Clause"],"Bans":["ND Uber","ND AG","Arena Trap","Moody","Power Construct","Shadow Tag","King's Rock","Quick Claw","Razor Fang","Assist","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9nationaldexubers":{"Ruleset":["Standard NatDex","!Evasion Clause","Evasion Moves Clause","Evasion Items Clause","Mega Rayquaza Clause"],"Bans":["ND AG","Shedinja","Assist","Baton Pass"],"Unbans":[],"Restricted":[]},"gen9nationaldexuu":{"Ruleset":["[Gen 9] National Dex"],"Bans":["ND OU","ND UUBL","Drizzle","Drought","Light Clay"],"Unbans":[],"Restricted":[]},"gen9nationaldexru":{"Ruleset":["[Gen 9] National Dex UU"],"Bans":["ND UU","ND RUBL","Slowbronite"],"Unbans":[],"Restricted":[]},"gen9nationaldexlc":{"Ruleset":["Standard NatDex","Little Cup"],"Bans":["Aipom","Basculin-White-Striped","Clamperl","Corsola-Galar","Cutiefly","Drifloon","Dunsparce","Duraludon","Flittle","Girafarig","Gligar","Meditite","Misdreavus","Murkrow","Porygon","Qwilfish-Hisui","Rufflet","Scraggy","Scyther","Sneasel","Sneasel-Hisui","Stantler","Swirlix","Tangela","Voltorb-Hisui","Woobat","Yanma","Zigzagoon-Base","Chlorophyll","Moody","Eevium Z","King's Rock","Quick Claw","Razor Fang","Assist","Aurora Veil","Baton Pass","Dragon Rage","Sonic Boom","Sticky Web"],"Unbans":[],"Restricted":[]},"gen9nationaldexdoublesubers":{"Ruleset":["Standard Doubles","NatDex Mod","!Gravity Sleep Clause"],"Bans":["Shedinja","Assist"],"Unbans":[],"Restricted":[]},"gen9nationaldexmonotype":{"Ruleset":["Standard NatDex","Same Type Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Blastoise-Mega","Blaziken","Blaziken-Mega","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dracovish","Dragapult","Espathra","Eternatus","Flutter Mane","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Hoopa-Unbound","Iron Bundle","Kangaskhan-Mega","Kartana","Kingambit","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lucario-Mega","Lugia","Lunala","Magearna","Marshadow","Mawile-Mega","Medicham-Mega","Metagross-Mega","Mewtwo","Miraidon","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Pheromosa","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Zygarde-50%","Zygarde-Complete","Moody","Shadow Tag","Power Construct","Booster Energy","Damp Rock","Focus Band","Icy Rock","King's Rock","Leppa Berry","Quick Claw","Razor Fang","Smooth Rock","Terrain Extender","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9nationaldexdoubles":{"Ruleset":["Standard Doubles","NatDex Mod","Evasion Abilities Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-White","Lugia","Lunala","Magearna","Marshadow","Melmetal","Metagross-Mega","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Necrozma-Ultra","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shedinja","Solgaleo","Stakataka","Terapagos","Urshifu","Urshifu-Rapid-Strike","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Zygarde-50%","Zygarde-Complete","Commander","Power Construct","Shadow Tag","Eevium Z","Assist","Coaching","Dark Void","Swagger"],"Unbans":[],"Restricted":[]},"gen9nationaldex1v1":{"Ruleset":["Standard AG","NatDex Mod","Nickname Clause","Evasion Moves Clause","OHKO Clause","Species Clause","Sleep Moves Clause","Terastal Clause","Accuracy Moves Clause","Picked Team Size = 1","Max Team Size = 3"],"Bans":["Arceus","Archaludon","Blastoise-Mega","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Deoxys-Normal","Deoxys-Attack","Deoxys-Defense","Dialga","Dialga-Origin","Dragonite","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Jirachi","Kangaskhan-Mega","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Marshadow","Melmetal","Metagross-Mega","Mew","Mewtwo","Mimikyu","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Cornerstone","Palkia","Palkia-Origin","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Snorlax","Solgaleo","Terapagos","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Moody","Custap Berry","Focus Band","Focus Sash","Fightinium Z + Detect","Perish Song"],"Unbans":[],"Restricted":[]},"gen9nationaldex35pokes":{"Ruleset":["Standard NatDex","!Species Clause","Forme Clause","Sleep Moves Clause","Terastal Clause","DryPass Clause","Mega Rayquaza Clause"],"Bans":["ND Uber","ND AG","ND OU","ND UUBL","ND UU","ND RUBL","ND RU","ND NFE","ND LC","Battle Bond","Moody","Power Construct","Shadow Tag","Tangled Feet","Berserk Gene","Booster Energy","King's Rock","Quick Claw","Razor Fang","Hidden Power","Last Respects","Shed Tail","Baton Pass + Contrary","Baton Pass + Rapid Spin","Baton Pass + Well-Baked Body"],"Unbans":["Alakazam-Base","Ludicolo","Gorebyss","Dugtrio-Alola","Bruxish","Camerupt-Base","Absol-Base","Furret","Samurott-Base","Heracross-Base","Sawk","Pachirisu","Regirock","Illumise","Bastiodon","Lycanroc-Midnight","Maractus","Tropius","Swampert-Base","Scrafty-Base","Lapras","Vanilluxe","Kingler","Snorlax","Bouffalant","Omastar","Tyrantrum","Shuckle","Hitmonchan","Noctowl","Dodrio","Zangoose","Floatzel","Mismagius","Machamp","Ultranecrozium Z","Solganium Z","Lunalium Z","Mewnium Z","Marshadium Z","Yawn"],"Restricted":[]},"gen9nationaldexag":{"Ruleset":["Standard AG","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9nationaldexaaa":{"Ruleset":["Standard NatDex","!Obtainable Abilities","Ability Clause = 2","!Sleep Clause Mod","Sleep Moves Clause","Terastal Clause","Z-Move Clause"],"Bans":["Annihilape","Arceus","Archeops","Baxcalibur","Bisharp","Blacephalon","Blastoise-Mega","Blaziken-Mega","Calyrex-Ice","Calyrex-Shadow","Ceruledge","Darkrai","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dracovish","Dragapult","Enamorus-Incarnate","Eternatus","Flutter Mane","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Hoopa-Unbound","Iron Bundle","Iron Valiant","Kangaskhan-Mega","Kartana","Keldeo","Kingambit","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Lucario-Mega","Lugia","Lunala","Magearna","Marshadow","Melmetal","Mewtwo","Miraidon","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Noivern","Palkia","Palkia-Origin","Pheromosa","Rayquaza","Regigigas","Reshiram","Salamence-Mega","Shaymin-Sky","Shedinja","Slaking","Sneasler","Solgaleo","Spectrier","Urshifu","Urshifu-Rapid-Strike","Weavile","Xerneas","Xurkitree","Yveltal","Zacian","Zacian-Crowned","Zekrom","Zygarde-50%","Arena Trap","Comatose","Contrary","Fur Coat","Good as Gold","Gorilla Tactics","Hadron Engine","Huge Power","Ice Scales","Illusion","Imposter","Innards Out","Intrepid Sword","Magic Bounce","Magnet Pull","Moody","Neutralizing Gas","Orichalcum Pulse","Parental Bond","Poison Heal","Pure Power","Shadow Tag","Simple","Speed Boost","Stakeout","Triage","Unburden","Water Bubble","Wonder Guard","King's Rock","Light Clay","Assist","Baton Pass","Electrify","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9nationaldexbh":{"Ruleset":["Standard AG","-Nonexistent","NatDex Mod","!Obtainable","Forme Clause","Sleep Moves Clause","Ability Clause = 2","OHKO Clause","Evasion Moves Clause","Dynamax Clause","CFZ Clause","Terastal Clause"],"Bans":["Cramorant-Gorging","Calyrex-Shadow","Darmanitan-Galar-Zen","Eternatus-Eternamax","Greninja-Ash","Groudon-Primal","Rayquaza-Mega","Shedinja","Terapagos-Stellar","Arena Trap","Contrary","Gorilla Tactics","Hadron Engine","Huge Power","Illusion","Innards Out","Magnet Pull","Moody","Neutralizing Gas","Orichalcum Pulse","Parental Bond","Pure Power","Shadow Tag","Stakeout","Water Bubble","Wonder Guard","Berserk Gene","Gengarite","Baton Pass","Belly Drum","Bolt Beak","Ceaseless Edge","Chatter","Double Iron Bash","Electrify","Imprison","Last Respects","Octolock","Rage Fist","Revival Blessing","Shed Tail","Shell Smash","Sleep Talk"],"Unbans":[],"Restricted":["Arceus"]},"gen9nationaldexgodlygift":{"Ruleset":["Standard NatDex","Terastal Clause","!Sleep Clause Mod","Sleep Moves Clause","Godly Gift Mod","Mega Rayquaza Clause"],"Bans":["Blissey","Calyrex-Shadow","Chansey","Deoxys-Attack","Groudon-Primal","Koraidon","Miraidon","Shuckle","Xerneas","Arena Trap","Huge Power","Moody","Pure Power","Shadow Tag","Swift Swim","King's Rock","Quick Claw","Assist","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Arceus","Blastoise-Mega","Blaziken-Mega","Calyrex-Ice","Chi-Yu","Chien-Pao","Darmanitan-Galar","Deoxys-Normal","Deoxys-Defense","Deoxys-Speed","Dialga","Dialga-Origin","Dracovish","Dragapult","Espathra","Eternatus","Flutter Mane","Genesect","Gengar Mega","Giratina","Giratina-Origin","Groudon","Hawlucha","Ho-Oh","Iron Bundle","Kangaskhan-Mega","Kingambit","Kyogre","Kyogre-Primal","Kyurem-Black","Kyurem-White","Lucario-Mega","Lugia","Lunala","Magearna","Marowak-Alola","Marshadow","Mawile-Mega","Medicham-Mega","Melmetal","Metagross-Mega","Mewtwo","Mewtwo-Mega-X","Mewtwo-Mega-Y","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Pheromosa","Pikachu","Rayquaza","Reshiram","Sableye-Mega","Salamence-Mega","Serperior","Shaymin-Sky","Smeargle","Solgaleo","Spectrier","Swellow","Toxapex","Ursaluna","Ursaluna-Bloodmoon","Yveltal","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Power Construct"]},"gen9nationaldexmonoletter":{"Ruleset":["[Gen 9] National Dex","Same Letter Clause"],"Bans":["Light Clay","Tapu Lele"],"Unbans":["Naganadel","Ogerpon-Hearthflame","Ursaluna-Bloodmoon","Urshifu","Walking Wake","Yveltal"],"Restricted":[]},"gen9nationaldexstabmons":{"Ruleset":["Standard NatDex","STABmons Move Legality","!Sleep Clause Mod","Sleep Moves Clause","Terastal Clause"],"Bans":["Araquanid","Arceus","Azumarill","Baxcalibur","Blastoise-Mega","Blaziken-Mega","Basculegion","Basculegion-F","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Chi-Yu","Cloyster","Darkrai","Darmanitan-Galar","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dracovish","Dragapult","Dragonite","Enamorus-Incarnate","Espathra","Eternatus","Flutter Mane","Garchomp","Gengar-Mega","Genesect","Giratina","Giratina-Origin","Groudon","Gouging Fire","Ho-Oh","Iron Bundle","Kangaskhan-Mega","Kartana","Koraidon","Komala","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lilligant-Hisui","Lucario-Mega","Lugia","Lunala","Magearna","Manaphy","Marshadow","Metagross-Mega","Mewtwo","Miraidon","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Ogerpon-Wellspring","Palkia","Palkia-Origin","Porygon-Z","Pheromosa","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Silvally","Solgaleo","Spectrier","Tapu Koko","Tapu Lele","Terapagos","Thundurus-Therian","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Walking Wake","Xerneas","Xurkitree","Yveltal","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Zoroark-Hisui","Zygarde-50%","Arena Trap","Moody","Shadow Tag","Power Construct","Damp Rock","King's Rock","Quick Claw","Razor Fang","Assist","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Astral Barrage","Belly Drum","Bolt Beak","Chatter","Clangorous Soul","Dire Claw","Double Iron Bash","Dragon Energy","Electrify","Extreme Speed","Fillet Away","Final Gambit","Fishious Rend","Geomancy","Gigaton Hammer","No Retreat","Rage Fist","Revival Blessing","Shell Smash","Shift Gear","Thousand Arrows","Trick-or-Treat","Triple Arrows","V-create","Victory Dance","Wicked Blow","Wicked Torque"]},"gen8nationaldex":{"Ruleset":["Standard NatDex","Dynamax Clause"],"Bans":["ND Uber","ND AG","Arena Trap","Moody","Power Construct","Shadow Tag","King's Rock","Razor Fang","Quick Claw","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8nationaldexubers":{"Ruleset":["Standard NatDex","!Evasion Clause","Evasion Moves Clause","Evasion Abilities Clause","Mega Rayquaza Clause","Dynamax Clause"],"Bans":["ND AG","Ultranecrozium Z","Moody","Shadow Tag","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8nationaldexuu":{"Ruleset":["[Gen 8] National Dex"],"Bans":["ND OU","ND UUBL","Drizzle","Drought","Light Clay","Slowbronite"],"Unbans":[],"Restricted":[]},"gen8nationaldexru":{"Ruleset":["[Gen 8] National Dex UU"],"Bans":["ND UU","ND RUBL"],"Unbans":[],"Restricted":[]},"gen8nationaldexdoubles":{"Ruleset":["Standard Doubles","NatDex Mod","Evasion Abilities Clause","Dynamax Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Dialga","Eternatus","Gengar-Mega","Giratina","Giratina-Origin","Groudon","Ho-Oh","Kyogre","Kyurem-White","Lugia","Lunala","Magearna","Melmetal","Mewtwo","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Rayquaza","Reshiram","Solgaleo","Urshifu-Base","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Zygarde-Complete","Power Construct","Shadow Tag","Beat Up","Dark Void","Eevium Z","Guard Split","Swagger"],"Unbans":[],"Restricted":[]},"gen8nationaldexmonotype":{"Ruleset":["Standard NatDex","Same Type Clause","!Evasion Clause","Evasion Moves Clause","Evasion Items Clause","Dynamax Clause"],"Bans":["Arceus","Blastoise-Mega","Blaziken","Blaziken-Mega","Calyrex-Ice","Calyrex-Shadow","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dracovish","Dragapult","Eternatus","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Greninja-Bond","Greninja-Ash","Groudon","Ho-Oh","Hoopa-Unbound","Kangaskhan-Mega","Kartana","Kyogre","Kyurem-Black","Kyurem-White","Lucario-Mega","Lugia","Lunala","Magearna","Marshadow","Mawile-Mega","Medicham-Mega","Metagross-Mega","Mewtwo","Moltres-Galar","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Pheromosa","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Solgaleo","Spectrier","Urshifu-Single-Strike","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Zygarde-50%","Zygarde-Complete","Battle Bond","Power Construct","Moody","Shadow Tag","Damp Rock","Focus Band","King's Rock","Quick Claw","Razor Fang","Smooth Rock","Terrain Extender","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8dlc1nationaldexag":{"Ruleset":["Standard AG","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9mixandmegalimitedsupplyrandombattle":{"Ruleset":["[Gen 9] Random Battle","Terastal Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9chatbats":{"Ruleset":["Obtainable","Species Clause","HP Percentage Mod","Sleep Clause Mod","Data Preview","Cancel Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9petmodsshalloween":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Moves Clause","!Sleep Clause Mod","Terastal Clause","Data Preview","Rubba Dub Sub Rule"],"Bans":["All Pokemon"],"Unbans":["Petmod"],"Restricted":[]},"gen9petmodsshalloweenrandombattle":{"Ruleset":["[Gen 9] Random Battle","Terastal Clause","Data Preview","Rubba Dub Sub Rule"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9touhoumons":{"Ruleset":["Standard NatDex","Terastal Clause","!Evasion Clause","Evasion Moves Clause","Data Preview","Z-Move Clause"],"Bans":["All Pokemon"],"Unbans":["Petmod"],"Restricted":[]},"gen9touhoumonsdoubles":{"Ruleset":["[Gen 9] Touhoumons"],"Bans":[],"Unbans":[],"Restricted":[]},"gen91v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Terastal Clause","Sleep Moves Clause","Accuracy Moves Clause","!Sleep Clause Mod"],"Bans":["Arceus","Archaludon","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Cinderace","Deoxys","Deoxys-Attack","Deoxys-Defense","Deoxys-Speed","Dialga","Dialga-Origin","Dragonite","Eternatus","Flutter Mane","Gholdengo","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Jirachi","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Meloetta","Mew","Mewtwo","Mimikyu","Miraidon","Necrozma","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Cornerstone","Ogerpon-Hearthflame","Palkia","Palkia-Origin","Rayquaza","Regidrago","Reshiram","Scream Tail","Shaymin-Sky","Solgaleo","Terapagos","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Moody","Custap Berry","Focus Band","Focus Sash","King's Rock","Razor Fang","Quick Claw","Perish Song"],"Unbans":[],"Restricted":[]},"gen92v2doubles":{"Ruleset":["Picked Team Size = 2","Max Team Size = 4","Standard Doubles","Accuracy Moves Clause","Terastal Clause","Sleep Clause Mod","Evasion Items Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Deoxys-Attack","Dialga","Dialga-Origin","Eternatus","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Reshiram","Solgaleo","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Commander","Moody","Focus Sash","King's Rock","Razor Fang","Ally Switch","Final Gambit","Perish Song","Swagger"],"Unbans":[],"Restricted":[]},"gen9champions4v4doublesuu":{"Ruleset":["[Gen 9 Champions] VGC 2026 Reg M-B","Evasion Clause","OHKO Clause","Gravity Sleep Clause"],"Bans":["Aegislash","Aerodactyl","Archaludon","Basculegion-M","Charizard-Mega-Y","Delphox-Mega","Excadrill","Farigiraf","Floette-Mega","Froslass-Mega","Garchomp","Gardevoir-Mega","Gengar-Mega","Incineroar","Kingambit","Kommo-o","Maushold","Meganium-Mega","Milotic","Ninetales-Alola","Pelipper","Rotom-Wash","Scizor-Mega","Scovillain-Mega","Sinistcha","Sneasler","Talonflame","Tyranitar-Mega","Venusaur","Whimsicott","Focus Band","King's Rock","Quick Claw"],"Unbans":[],"Restricted":[]},"gen9anythinggoes":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9zu":{"Ruleset":["[Gen 9] PU"],"Bans":["PU","ZUBL","Unburden","Heat Rock"],"Unbans":[],"Restricted":[]},"gen9freeforall":{"Ruleset":["Standard","Sleep Moves Clause","!Sleep Clause Mod","!Evasion Items Clause","!Species Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dondozo","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Hoopa-Unbound","Iron Bundle","Koraidon","Kyogre","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Solgaleo","Spectrier","Terapagos","Ursaluna","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zekrom","Moody","Shadow Tag","Toxic Chain","Toxic Debris","Aromatic Mist","Baton Pass","Coaching","Court Change","Decorate","Dragon Cheer","Final Gambit","Flatter","Fling","Floral Healing","Follow Me","Heal Pulse","Heart Swap","Last Respects","Malignant Chain","Poison Fang","Rage Powder","Skill Swap","Spicy Extract","Swagger","Toxic","Toxic Spikes"],"Unbans":[],"Restricted":[]},"gen9lcuu":{"Ruleset":["[Gen 9] LC"],"Bans":["Chinchou","Elekid","Foongus","Glimmet","Gothita","Growlithe-Hisui","Impidimp","Mareanie","Mienfoo","Mudbray","Sandshrew-Alola","Tinkatink","Toedscool","Deerling","Minccino","Stunky","Wingull","Light Clay"],"Unbans":[],"Restricted":[]},"gen9monocolor":{"Ruleset":["[Gen 9] OU","Same Color Clause"],"Bans":["Ogerpon-Wellspring","Regieleki"],"Unbans":["Archaludon","Volcarona","Tera Blast"],"Restricted":[]},"gen9statmons":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Moves Clause","!Sleep Clause Mod"],"Bans":["AG","Uber","Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass","Last Respects","Tera Blast","Shed Tail"],"Unbans":["Archaludon"],"Restricted":[]},"gen9ubersuu":{"Ruleset":["[Gen 9] Ubers"],"Bans":["Arceus-Normal","Arceus-Fairy","Arceus-Ground","Arceus-Water","Blissey","Calyrex-Ice","Deoxys-Attack","Deoxys-Speed","Eternatus","Flutter Mane","Giratina-Origin","Glimmora","Gliscor","Groudon","Hatterene","Ho-Oh","Kingambit","Koraidon","Kyogre","Kyurem-Black","Landorus-Therian","Lunala","Necrozma-Dusk-Mane","Ribombee","Terapagos","Ting-Lu","Zacian-Crowned","Arceus-Dragon","Arceus-Electric","Arceus-Fire","Arceus-Flying","Arceus-Ghost","Arceus-Steel","Giratina","Necrozma-Dawn-Wings","Rayquaza","Shaymin-Sky","Spectrier","Zacian","Zekrom"],"Unbans":[],"Restricted":[]},"gen9randomroulette":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"gen9superstaffbrosultimate":{"Ruleset":["HP Percentage Mod","Cancel Mod","Sleep Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9monotyperandombattle":{"Ruleset":["Obtainable","Same Type Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9randombattlesharedpowerb12p6":{"Ruleset":["[Gen 9] Random Battle","Team Preview","Max Team Size = 12","Picked Team Size = 6"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9randombattlemayhem":{"Ruleset":["[Gen 9] Random Battle","Team Preview","Camomons Mod","Inverse Mod","Scalemons Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9battlefactory":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen91v1factory":{"Ruleset":["[Gen 9] 1v1"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9bssfactory":{"Ruleset":["Flat Rules","VGC Timer"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9draftfactory":{"Ruleset":["Standard Draft","!Team Preview"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9babyrandombattle":{"Ruleset":["Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9hackmonscup":{"Ruleset":["HP Percentage Mod","Cancel Mod"],"Bans":["CAP","Custom","Future","LGPE","MissingNo.","Pikachu-Cosplay","Pichu-Spiky-eared","Xerneas-Neutral"],"Unbans":[],"Restricted":[]},"gen9doubleshackmonscup":{"Ruleset":["[Gen 9] Hackmons Cup"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9brokencup":{"Ruleset":["HP Percentage Mod","Cancel Mod"],"Bans":["All Pokemon","All Abilities","All Items","All Moves"],"Unbans":["10,000,000 Volt Thunderbolt","Abomasnow-Mega","Absol-Mega","Accelerock","Acid Spray","Adaptability","Aeroblast","Aerodactyl-Mega","Aftermath","Aggron","Aggron-Mega","Aguav Berry","Air Balloon","Air Slash","Alakazam-Mega","Alluring Voice","Altaria-Mega","Ampharos-Mega","Analytic","Anchor Shot","Anger Shell","Annihilape","Anticipation","Apple Acid","Aqua Step","Arcanine","Arcanine-Hisui","Archaludon","Archeops","Arena Trap","Armarouge","Armor Cannon","Aromatherapy","Articuno","Articuno-Galar","As One (Glastrier)","As One (Spectrier)","Assault Vest","Astral Barrage","Attack Order","Audino-Mega","Aura Sphere","Axe Kick","Azelf","Baddy Bad","Baneful Bunker","Banette-Mega","Barb Barrage","Basculegion","Basculegion-F","Baton Pass","Baxcalibur","Beads of Ruin","Beak Blast","Beast Boost","Behemoth Bash","Behemoth Blade","Belly Drum","Berserk","Bitter Blade","Bitter Malice","Blacephalon","Blastoise","Blastoise-Mega","Blaziken","Blaziken-Mega","Blazing Torque","Bleakwind Storm","Blissey","Blizzard","Blood Moon","Blue Flare","Blunder Policy","Body Press","Body Slam","Bolt Beak","Bolt Strike","Boomburst","Bouncy Bubble","Brave Bird","Bright Powder","Brute Bonnet","Bug Buzz","Bullet Punch","Burning Bulwark","Buzzwole","Buzzy Buzz","Calm Mind","Calyrex-Ice","Calyrex-Shadow","Camerupt-Mega","Catastropika","Ceaseless Edge","Celebi","Celesteela","Centiskorch","Ceruledge","Charizard","Charizard-Mega-X","Charizard-Mega-Y","Chatter","Chesnaught","Chesto Berry","Chi-Yu","Chien-Pao","Chilan Berry","Chilling Neigh","Chilly Reception","Choice Band","Choice Scarf","Choice Specs","Cinderace","Circle Throw","Clanging Scales","Clangorous Soul","Clangorous Soulblaze","Clear Amulet","Clear Body","Clear Smog","Close Combat","Cloyster","Cobalion","Coil","Collision Course","Comatose","Combat Torque","Competitive","Compound Eyes","Contrary","Core Enforcer","Cosmic Power","Cotton Guard","Court Change","Covert Cloak","Crabhammer","Cresselia","Crobat","Cross Chop","Curse","Custap Berry","Dark Pulse","Darkest Lariat","Darkrai","Darmanitan-Galar-Zen","Darmanitan-Zen","Decidueye","Decidueye-Hisui","Defend Order","Defiant","Defog","Delphox","Deoxys","Deoxys-Attack","Deoxys-Defense","Deoxys-Speed","Desolate Land","Dialga","Dialga-Origin","Diamond Storm","Diancie","Diancie-Mega","Dire Claw","Disable","Discharge","Dondozo","Doom Desire","Double Iron Bash","Download","Draco Meteor","Draco Plate","Dragapult","Dragon Ascent","Dragon Dance","Dragon Darts","Dragon Energy","Dragon Hammer","Dragon Pulse","Dragon Tail","Dragonite","Drain Punch","Dread Plate","Drill Peck","Drizzle","Drought","Drum Beating","Dry Skin","Duraludon","Dusknoir","Dynamax Cannon","Earth Eater","Earth Plate","Earth Power","Earthquake","Eerie Spell","Effect Spore","Eject Pack","Electivire","Electric Surge","Electro Drift","Emboar","Empoleon","Enamorus","Enamorus-Therian","Encore","Energy Ball","Entei","Eruption","Espeon","Esper Wing","Eternatus","Eternatus-Eternamax","Exeggutor","Exeggutor-Alola","Expanding Force","Expert Belt","Explosion","Extreme Evoboost","Extreme Speed","Fake Out","Feraligatr","Fezandipiti","Fickle Beam","Fiery Wrath","Figy Berry","Filter","Fire Blast","Fire Lash","First Impression","Fishious Rend","Fist Plate","Flame Body","Flame Charge","Flame Plate","Flamethrower","Flare Blitz","Flareon","Flash Cannon","Fleur Cannon","Flip Turn","Floaty Fall","Florges","Flower Trick","Fluffy","Flutter Mane","Focus Blast","Focus Sash","Forewarn","Foul Play","Freeze-Dry","Freezing Glare","Freezy Frost","Frost Breath","Full Metal Body","Fur Coat","Fusion Bolt","Fusion Flare","Future Sight","G-Max Befuddle","G-Max Cannonade","G-Max Centiferno","G-Max Resonance","G-Max Steelsurge","G-Max Stonesurge","G-Max Sweetness","G-Max Vine Lash","G-Max Volcalith","G-Max Wildfire","G-Max Wind Rage","Gallade-Mega","Garchomp","Garchomp-Mega","Gardevoir-Mega","Gear Grind","Genesect","Genesis Supernova","Gengar-Mega","Gholdengo","Giga Drain","Gigaton Hammer","Giratina","Giratina-Origin","Glaceon","Glacial Lance","Glaive Rush","Glalie-Mega","Glare","Glastrier","Glimmora","Glitzy Glow","Gogoat","Golisopod","Good as Gold","Goodra","Goodra-Hisui","Gooey","Gorilla Tactics","Gouging Fire","Grassy Surge","Grav Apple","Great Tusk","Greninja","Greninja-Ash","Grim Neigh","Groudon","Groudon-Primal","Guardian of Alola","Gunk Shot","Guzzlord","Gyarados","Gyarados-Mega","Hadron Engine","Hammer Arm","Haxorus","Haze","Head Charge","Head Smash","Headlong Rush","Heal Bell","Heal Order","Healing Wish","Heart Swap","Heat Crash","Heat Wave","Heatran","Heavy-Duty Boots","Heracross-Mega","High Horsepower","High Jump Kick","Hippowdon","Ho-Oh","Hone Claws","Hoopa","Hoopa-Unbound","Horn Leech","Houndoom-Mega","Huge Power","Hurricane","Hustle","Hydreigon","Hydrapple","Hydro Pump","Hydro Steam","Hyper Drill","Iapapa Berry","Ice Beam","Ice Hammer","Ice Scales","Ice Shard","Ice Spinner","Icicle Plate","Illusion","Imposter","Incineroar","Infernape","Innards Out","Insect Plate","Inteleon","Intimidate","Intrepid Sword","Iron Barbs","Iron Boulder","Iron Bundle","Iron Crown","Iron Hands","Iron Head","Iron Jugulis","Iron Leaves","Iron Moth","Iron Plate","Iron Tail","Iron Thorns","Iron Treads","Iron Valiant","Ivy Cudgel","Jet Punch","Jirachi","Jolteon","Judgment","Jungle Healing","Kangaskhan-Mega","Kartana","Keldeo","Keldeo-Resolute","King's Rock","King's Shield","Kingambit","Kingdra","Knock Off","Kommo-o","Koraidon","Kyogre","Kyogre-Primal","Kyurem","Kyurem-Black","Kyurem-White","Landorus","Landorus-Therian","Lapras","Last Respects","Latias","Latias-Mega","Latios","Latios-Mega","Lava Plume","Leaf Blade","Leaf Storm","Leafeon","Leech Life","Leech Seed","Leftovers","Leppa Berry","Let's Snuggle Forever","Levitate","Libero","Liechi Berry","Life Orb","Light Screen","Light That Burns the Sky","Light of Ruin","Lightning Rod","Liquidation","Lopunny-Mega","Lovely Kiss","Low Kick","Lucario","Lucario-Mega","Lugia","Lum Berry","Lumina Crash","Lunala","Lunar Blessing","Lunar Dance","Lunge","Luster Purge","Mach Punch","Magearna","Magic Bounce","Magic Guard","Magical Torque","Magma Storm","Magmortar","Magnezone","Mago Berry","Make It Rain","Malicious Moonsault","Malignant Chain","Mamoswine","Manaphy","Manectric-Mega","Marshadow","Marvel Scale","Matcha Gotcha","Max Guard","Meadow Plate","Megahorn","Meganium","Melmetal","Meloetta","Meloetta-Pirouette","Memento","Menacing Moonraze Maelstrom","Mental Herb","Meowscarada","Mesprit","Metagross","Metagross-Mega","Meteor Mash","item: Metronome","Mew","Mewtwo","Mewtwo-Mega-X","Mewtwo-Mega-Y","Mighty Cleave","Milk Drink","Milotic","Mind Plate","Mind's Eye","Minimize","Miraidon","Mirror Herb","Mist Ball","Misty Surge","Mold Breaker","Moltres","Moltres-Galar","Moody","Moonblast","Moongeist Beam","Moonlight","Morning Sun","Mortal Spin","Mountain Gale","Moxie","Multiscale","Munkidori","Muscle Band","Mystical Fire","Mystical Power","Naganadel","Nasty Plot","Natural Cure","Nature's Madness","Necrozma","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Necrozma-Ultra","Neuroforce","Neutralizing Gas","Night Daze","Night Shade","Nihilego","No Retreat","Noivern","Noxious Torque","Nuzzle","Oblivion Wing","Obstruct","Oceanic Operetta","Octolock","Ogerpon","Ogerpon-Cornerstone","Ogerpon-Hearthflame","Ogerpon-Wellspring","Okidogi","Opportunist","Orichalcum Pulse","Origin Pulse","Outrage","Overdrive","Overheat","Pain Split","Palafin-Hero","Palkia","Palkia-Origin","Parental Bond","Parting Shot","Pecharunt","Perish Body","Perish Song","Petaya Berry","Pheromosa","Photon Geyser","Pidgeot-Mega","Pinsir-Mega","Pixie Plate","Plasma Fists","Play Rough","Poison Heal","Poison Point","Poison Touch","Pollen Puff","Poltergeist","Population Bomb","Porygon-Z","Power Gem","Power Trip","Power Whip","Prankster","Precipice Blades","Primarina","Primordial Sea","Prism Armor","Probopass","Protean","Protect","Psyblade","Psychic Fangs","Psychic Surge","move:Psychic","Psycho Boost","Psyshield Bash","Psystrike","Pulverizing Pancake","Pure Power","Purifying Salt","Pursuit","Pyro Ball","Quaquaval","Quick Claw","Quiver Dance","Rage Fist","Raging Bolt","Raging Bull","Raging Fury","Raikou","Rapid Spin","Rayquaza","Rayquaza-Mega","Razor Claw","Recover","Red Card","Reflect","Regenerator","Regice","Regidrago","Regieleki","Regigigas","Regirock","Registeel","Reshiram","Rest","Revelation Dance","Revival Blessing","Rhyperior","Rillaboom","Roar","Roaring Moon","Rocky Helmet","Roost","Rough Skin","Ruination","Sacred Fire","Sacred Sword","Salac Berry","Salamence","Salamence-Mega","Salt Cure","Samurott","Samurott-Hisui","Sandsear Storm","Sandy Shocks","Sap Sipper","Sappy Seed","Scald","Sceptile","Sceptile-Mega","Scizor-Mega","Scope Lens","Scream Tail","Searing Shot","Searing Sunraze Smash","Secret Sword","Seed Flare","Seismic Toss","Serene Grace","Serperior","Shadow Ball","Shadow Bone","Shadow Shield","Shadow Sneak","Shadow Tag","Sharpedo-Mega","Shaymin","Shaymin-Sky","Shed Skin","Shed Tail","Sheer Force","Shell Side Arm","Shell Smash","Shield Dust","Shift Gear","Silk Scarf","Silk Trap","Silvally","Simple","Sinister Arrow Raid","Sitrus Berry","Sizzly Slide","Skeledirge","Sky Plate","Slack Off","Slaking","Sleep Powder","Slither Wing","Slowbro-Mega","Sludge Bomb","Sludge Wave","Snarl","Snipe Shot","Snorlax","Soft-Boiled","Solgaleo","Solid Rock","Soul-Heart","Soul-Stealing 7-Star Strike","Spacial Rend","Sparkly Swirl","Spectral Thief","Spectrier","Speed Boost","Spikes","Spiky Shield","Spin Out","Spirit Break","Spirit Shackle","Splash Plate","Splintered Stormshards","Splishy Splash","Spooky Plate","Spore","Springtide Storm","Stakataka","Stakeout","Stamina","Static","Stealth Rock","Steam Eruption","Steelix-Mega","Sticky Web","Stoked Sparksurfer","Stone Axe","Stone Edge","Stone Plate","Stored Power","Storm Drain","Storm Throw","Strange Steam","Strength Sap","Sturdy","Sucker Punch","Suicune","Sunsteel Strike","Super Fang","Supercell Slam","Superpower","Supreme Overlord","Surf","Surging Strikes","Swampert","Swampert-Mega","Sword of Ruin","Swords Dance","Sylveon","Synthesis","Tablets of Ruin","Tachyon Cutter","Tail Glow","Tangling Hair","Tangrowth","Tapu Bulu","Tapu Fini","Tapu Koko","Tapu Lele","Taunt","Techno Blast","Teleport","Tera Blast","Tera Starstorm","Terapagos-Stellar","Terapagos-Terastal","Teravolt","Terrakion","Thermal Exchange","Thick Fat","Thousand Arrows","Thousand Waves","Throat Spray","Thunder Cage","Thunder Wave","Thunder","Thunderbolt","Thunderclap","Thunderous Kick","Thundurus","Thundurus-Therian","Tidy Up","Ting-Lu","Tinted Lens","Togekiss","Topsy-Turvy","Torch Song","Tornadus","Tornadus-Therian","Torterra","Tough Claws","Toxic Chain","Toxic Debris","Toxic Plate","Toxic Spikes","Toxic","Tri Attack","Triage","Triple Arrows","Triple Axel","Turboblaze","Type: Null","Typhlosion","Typhlosion-Hisui","Tyranitar","Tyranitar-Mega","U-turn","Umbreon","Unaware","Unburden","Ursaluna","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Uxie","V-create","Vanilluxe","Vaporeon","Venusaur","Venusaur-Mega","Vessel of Ruin","Victini","Victory Dance","Virizion","Volcanion","Volcarona","Volt Absorb","Volt Switch","Volt Tackle","Walking Wake","Walrein","Water Absorb","Water Bubble","Water Shuriken","Water Spout","Waterfall","Wave Crash","Weakness Policy","Well-Baked Body","Whirlwind","White Herb","Wicked Blow","Wicked Torque","Wide Lens","Wiki Berry","Wild Charge","Wildbolt Storm","Will-O-Wisp","Wise Glasses","Wish","Wishiwashi-School","Wo-Chien","Wonder Guard","Wood Hammer","Wyrdeer","Xerneas","Xurkitree","Yawn","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zap Plate","Zapdos","Zapdos-Galar","Zarude","Zekrom","Zeraora","Zing Zap","Zippy Zap","Zygarde","Zygarde-Complete"],"Restricted":[]},"gen9challengecup1v1":{"Ruleset":["Obtainable","HP Percentage Mod","Cancel Mod","Team Preview","Terastal Clause","Picked Team Size = 1"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9challengecup2v2":{"Ruleset":["Obtainable","HP Percentage Mod","Cancel Mod","Team Preview","Picked Team Size = 2"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9challengecup6v6":{"Ruleset":["Obtainable","HP Percentage Mod","Cancel Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9metronomebattle":{"Ruleset":["Max Team Size = 2","HP Percentage Mod","Cancel Mod"],"Bans":["type:Steel","teratype:Steel","Chandelure-Mega","Pokestar Spirit","Pecharunt","Terapagos","Shedinja + Sturdy","Cheek Pouch","Commander","Cursed Body","Dry Skin","Earth Eater","Fur Coat","Gorilla Tactics","Grassy Surge","Huge Power","Ice Body","Iron Barbs","Moody","Neutralizing Gas","Opportunist","Parental Bond","Perish Body","Poison Heal","Power Construct","Pressure","Pure Power","Rain Dish","Rough Skin","Sand Spit","Sand Stream","Seed Sower","Spicy Spray","Stamina","Toxic Chain","Volt Absorb","Water Absorb","Wonder Guard","Harvest + Jaboca Berry","Harvest + Rowap Berry","Aguav Berry","Assault Vest","Berry","Berry Juice","Berserk Gene","Black Sludge","Chandelurite","Chimechite","Enigma Berry","Figy Berry","Gold Berry","Iapapa Berry","Kangaskhanite","Leftovers","Mago Berry","Mawilite","Medichamite","Scovillainite","Starminite","Steel Memory","Oran Berry","Rocky Helmet","Shell Bell","Sitrus Berry","Tatsugirinite","Wiki Berry"],"Unbans":[],"Restricted":[]},"gen8randombattle":{"Ruleset":["PotD","Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8freeforallrandombattle":{"Ruleset":["Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8multirandombattle":{"Ruleset":["Max Team Size = 3","Obtainable","Species Clause","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8battlefactory":{"Ruleset":["Standard","Dynamax Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8bssfactory":{"Ruleset":["Flat Rules"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8hackmonscup":{"Ruleset":["HP Percentage Mod","Cancel Mod"],"Bans":["Nonexistent"],"Unbans":[],"Restricted":[]},"gen8cap1v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Species Clause","Team Preview","HP Percentage Mod","Cancel Mod","Sleep Clause Mod","Dynamax Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8bdsprandombattle":{"Ruleset":["[Gen 8] Random Battle","!PotD"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7randombattle":{"Ruleset":["Obtainable","Sleep Clause Mod","HP Percentage Mod","Cancel Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7battlefactory":{"Ruleset":["Obtainable","Sleep Clause Mod","Team Preview","HP Percentage Mod","Cancel Mod","Mega Rayquaza Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7bssfactory":{"Ruleset":["Flat Rules"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7hackmonscup":{"Ruleset":["HP Percentage Mod","Cancel Mod"],"Bans":["Nonexistent"],"Unbans":[],"Restricted":[]},"gen7letsgorandombattle":{"Ruleset":["Obtainable","HP Percentage Mod","Cancel Mod","Sleep Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6randombattle":{"Ruleset":["Obtainable","Sleep Clause Mod","HP Percentage Mod","Cancel Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6battlefactory":{"Ruleset":["Obtainable","Sleep Clause Mod","Team Preview","HP Percentage Mod","Cancel Mod","Mega Rayquaza Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5randombattle":{"Ruleset":["Obtainable","Sleep Clause Mod","HP Percentage Mod","Cancel Mod","Illusion Level Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen4randombattle":{"Ruleset":["Obtainable","Sleep Clause Mod","HP Percentage Mod","Cancel Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen3randombattle":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen2randombattle":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1randombattle":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1challengecup":{"Ruleset":["Obtainable","HP Percentage Mod","Cancel Mod","Desync Clause Mod","Sleep Clause Mod","Freeze Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1hackmonscup":{"Ruleset":["HP Percentage Mod","Cancel Mod","Desync Clause Mod","Sleep Clause Mod","Freeze Clause Mod","Team Type Preview"],"Bans":["Nonexistent"],"Unbans":[],"Restricted":[]},"gen912switch":{"Ruleset":["Standard OMs","Gravity Sleep Clause"],"Bans":["Annihilape","Arceus","Basculegion-M","Calyrex-Ice","Calyrex-Shadow","Darkrai","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Lugia","Lunala","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Reshiram","Tatsugiri","Terapagos","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Moody","Shadow Tag"],"Unbans":[],"Restricted":[]},"gen9350cup":{"Ruleset":["Standard OMs","Sleep Moves Clause","350 Cup Mod","Evasion Clause"],"Bans":["Calyrex-Shadow","Clefairy","Flittle","Gastly","Miraidon","Pikachu","Rufflet","Smeargle","Arena Trap","Moody","Shadow Tag","Eviolite","Baton Pass"],"Unbans":[],"Restricted":[]},"gen9alphabetcup":{"Ruleset":["Standard OMs","Alphabet Cup Move Legality","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Blaziken","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dragapult","Dragonite","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kingambit","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mamoswine","Meowscarada","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Sceptile","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Ursaluna","Urshifu-Single-Strike","Weavile","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Damp Rock","Heat Rock","King's Rock","Light Clay","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Belly Drum","Burning Bulwark","Ceaseless Edge","Clangorous Soul","Dire Claw","Extreme Speed","Fillet Away","Glacial Lance","Glare","Lumina Crash","Rage Fist","Revival Blessing","Sacred Fire","Salt Cure","Shell Smash","Shift Gear","Surging Strikes","Tail Glow","Triple Arrows"]},"gen9badnboosted":{"Ruleset":["Standard OMs","Bad 'n Boosted Mod","Sleep Moves Clause"],"Bans":["AG","Araquanid","Cyclizar","Espathra","Espeon","Pawmot","Polteageist","Huge Power","Moody","Pure Power","Shadow Tag","Eviolite","King's Rock","Razor Fang","Baton Pass","Last Respects"],"Unbans":[],"Restricted":[]},"gen9battlefields":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Abilities Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Gholdengo","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Sneasler","Spectrier","Terapagos","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Aurora Veil","Baton Pass","Fairy Lock","Last Respects","Light Screen","Quick Guard","Reflect","Shed Tail","Tailwind","Trick Room"],"Unbans":[],"Restricted":[]},"gen9biomechmons":{"Ruleset":["Standard OMs","Sleep Moves Clause"],"Bans":["Annihilape","Arceus","Archaludon","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Chi-Yu","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Regigigas","Reshiram","Roaring Moon","Slaking","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Terapagos","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Sand Veil","Shadow Tag","Snow Cloak","Bright Powder","Choice Band","Choice Specs","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9categoryswap":{"Ruleset":["Standard OMs","Sleep Clause Mod","Category Swap Mod"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Speed","Dialga","Dialga-Origin","Dragapult","Eternatus","Giratina","Giratina-Origin","Groudon","Ho-Oh","Iron Valiant","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Roaring Moon","Solgaleo","Spectrier","Terapagos","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Damp Rock","King's Rock","Razor Fang","Baton Pass","Draco Meteor","Last Respects","Overheat","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9convergence":{"Ruleset":["Standard OMs","Ability Clause = 1","Sleep Moves Clause","Convergence Legality","Terastal Clause","!Obtainable Abilities"],"Bans":["Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Comfey","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Speed","Dialga","Dialga-Origin","Dondozo","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Haxorus","Ho-oh","Inteleon","Iron Bundle","Iron Hands","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lilligant-Hisui","Lugia","Lunala","Magearna","Manaphy","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Porygon-Z","Primarina","Rayquaza","Regieleki","Regigigas","Reshiram","Roaring Moon","Shaymin-Sky","Solgaleo","Slaking","Smeargle","Sneasler","Spectrier","Umbreon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Walking Wake","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Comatose","Contrary","Drizzle","Drought","Imposter","Moody","Pure Power","Shadow Tag","Speed Boost","Unburden","King's Rock","Light Clay","Razor Fang","Baton Pass","Belly Drum","Boomburst","Extreme Speed","Final Gambit","Last Respects","Population Bomb","Quiver Dance","Rage Fist","Shed Tail","Shell Smash","Transform"],"Unbans":[],"Restricted":[]},"gen9crossevolution":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause"],"Bans":["Basculin-White-Striped","Duraludon","Kyogre","Miraidon","Scyther","Sneasel","Sneasel-Hisui","Ursaring","Arena Trap","Huge Power","Pure Power","Shadow Tag","Moody","King's Rock","Razor Fang","Baton Pass","Shed Tail"],"Unbans":[],"Restricted":["Cloyster","Espathra","Frosmoth","Gallade","Lilligant-Hisui","Lunala","Solgaleo"]},"gen9ferventimpersonation":{"Ruleset":["Standard OMs","Sleep Moves Clause","Fervent Impersonation Mod","!Nickname Clause"],"Bans":["Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass","Dire Claw","Shed Tail","Last Respects"],"Unbans":[],"Restricted":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Solgaleo","Terapagos","Urshifu-Single-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom"]},"gen9flipped":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Abilities Clause","Evasion Items Clause","Flipped Mod"],"Bans":["Annihilape","Araquanid","Arceus","Azumarill","Blissey","Calyrex-Ice","Calyrex-Shadow","Cloyster","Cyclizar","Deoxys-Attack","Deoxys-Normal","Deoxys-Speed","Dialga","Dialga-Origin","Espathra","Eternatus","Giratina","Giratina-Origin","Groudon","Ho-Oh","Hoopa-Unbound","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Mienshao","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Snorlax","Solgaleo","Sylveon","Terapagos","Torkoal","Tornadus-Therian","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Damp Rock","King's Rock","Light Clay","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9forceofthefallen":{"Ruleset":["Standard OMs","Force of the Fallen Mod","Sleep Moves Clause","Terastal Clause"],"Bans":["Arceus","Archaludon","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Deoxys-Speed","Dialga","Dialga-Origin","Espathra","Eternatus","Falinks","Flutter Mane","Giratina","Giratina-Origin","Gouging-Fire","Groudon","Ho-Oh","Iron Bundle","Komala","Kommo-o","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lilligant-Hisui","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Roaring-Moon","Shaymin-Sky","Smeargle","Sneasler","Solgaleo","Spectrier","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Contrary","Moody","Shadow Tag","Booster Energy","Damp Rock","Heat Rock","King's Rock","Light Clay","Razor Fang","Baton Pass","Last Respects","Rage Fist","Shed Tail"],"Unbans":[],"Restricted":["Belly Drum","Destiny Bond","Extreme Speed","Population Bomb","Quiver Dance","Revival Blessing","Shell Smash","Tail Glow"]},"gen9foresighters":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Chi-Yu","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Sand Veil","Snow Cloak","King's Rock","Razor Fang","Baton Pass","Dire Claw","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Belly Drum","Clangorous Soul","Dragon Dance","Endeavor","Quiver Dance","Shell Smash","Shift Gear","Tail Glow","Tidy Up","Victory Dance"]},"gen9formemons":{"Ruleset":["Standard AG","!Obtainable Formes","+Past","+LGPE","Evasion Clause","Forme Clause","OHKO Clause","Overflow Stat Mod","Sleep Moves Clause","Species Reveal Clause","Hackmons Forme Legality","Mega Rayquaza Clause","Terastal Clause"],"Bans":["Calyrex-Shadow","Gengar-Mega","Miraidon","Moody","King's Rock","Razor Fang","Baton Pass"],"Unbans":[],"Restricted":[]},"gen9fortemons":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Archaludon","Azumarill","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Cloyster","Cobalion","Comfey","Deoxys-Normal","Deoxys-Attack","Dialga-Base","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina-Altered","Groudon","Ho-Oh","Iron Bundle","Iron Treads","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Meowscarada","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Quaquaval","Raging Bolt","Rayquaza","Reshiram","Riolu","Samurott-Hisui","Shaymin-Sky","Skeledirge","Smeargle","Solgaleo","Spectrier","Sneasler","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Serene Grace","Shadow Tag","Damp Rock","Heat Rock","Light Clay","Baton Pass","Beat Up","Fake Out","Last Respects","move:Metronome","Shed Tail"],"Unbans":[],"Restricted":["Doom Desire","Dynamic Punch","Electro Ball","Explosion","Gyro Ball","Final Gambit","Flail","Flip Turn","Fury Cutter","Future Sight","Grass Knot","Grassy Glide","Hard Press","Heavy Slam","Heat Crash","Inferno","Low Kick","Misty Explosion","Nuzzle","Power Trip","Rapid Spin","Reversal","Self-Destruct","Spit Up","Stored Power","Tera Blast","U-turn","Volt Switch","Weather Ball","Zap Cannon"]},"gen9franticfusions":{"Ruleset":["Standard OMs","!Nickname Clause","!Obtainable Abilities","Ability Clause = 2","Sleep Moves Clause","Frantic Fusions Mod","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Comfey","Cresselia","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Speed","Dialga","Dialga-Origin","Ditto","Dragapult","Enamorus-Incarnate","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Hoopa-Unbound","Iron Boulder","Iron Bundle","Iron Moth","Iron Valiant","Keldeo","Koraidon","Komala","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Numel","Ogerpon-Hearthflame","Ogerpon-Wellspring","Palafin","Palkia","Palkia-Origin","Persian-Alola","Rayquaza","Regieleki","Regigigas","Reshiram","Shaymin-Sky","Slaking","Sneasler","Solgaleo","Spectrier","Toxapex","Urshifu","Urshifu-Rapid-Strike","Volcarona","Walking Wake","Weavile","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Contrary","Huge Power","Ice Scales","Illusion","Magnet Pull","Moody","Neutralizing Gas","Poison Heal","Pure Power","Shadow Tag","Stakeout","Stench","Speed Boost","Unburden","Water Bubble","Damp Rock","Heat Rock","King's Rock","Quick Claw","Razor Fang","Baton Pass","Last Respects","Revival Blessing","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9fullpotential":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause","Terastal Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Deoxys","Deoxys-Attack","Deoxys-Defense","Deoxys-Speed","Dialga","Dialga-Origin","Diancie","Dragapult","Electrode-Hisui","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Goodra-Hisui","Groudon","Ho-Oh","Jolteon","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Mewtwo","Miraidon","Necrozma-Dusk-Mane","Necrozma-Dawn-Wings","Palkia","Palkia-Origin","Rayquaza","Regieleki","Scream Tail","Shaymin-Sky","Spectrier","Solgaleo","Talonflame","Terapagos","Toxapex","Tyranitar","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Chlorophyll","Drought","Moody","Sand Rush","Shadow Tag","Slush Rush","Speed Boost","Surge Surfer","Swift Swim","Unburden","Booster Energy","Choice Scarf","Heat Rock","King's Rock","Light Clay","Razor Fang","Agility","Baton Pass","Last Respects","Shed Tail","Tailwind"],"Unbans":[],"Restricted":[]},"gen9inheritance":{"Ruleset":["Standard OMs","Ability Clause = 1","Sleep Moves Clause","Terastal Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Cresselia","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dondozo","Dragapult","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Hoopa-Unbound","Ho-Oh","Iron Bundle","Iron Valiant","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Pecharunt","Rayquaza","Regieleki","Regigigas","Reshiram","Roaring Moon","Sableye","Scream Tail","Shaymin-Sky","Slaking","Smeargle","Solgaleo","Spectrier","Urshifu-Single-Strike","Ursaluna-Base","Weavile","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Drizzle","Drought","Good as Gold","Huge Power","Imposter","Magic Bounce","Magnet Pull","Moody","Neutralizing Gas","Poison Heal","Pure Power","Shadow Tag","Sheer Force","Speed Boost","Stakeout","Water Bubble","King's Rock","Razor Fang","Baton Pass","Ceaseless Edge","Fillet Away","Last Respects","Quiver Dance","Rage Fist","Shed Tail","Shell Smash"],"Unbans":[],"Restricted":[]},"gen9inverse":{"Ruleset":["Standard OMs","Sleep Moves Clause","Inverse Mod","Terastal Clause"],"Bans":["Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Deoxys-Speed","Espathra","Eternatus","Flutter Mane","Giratina-Origin","Groudon","Ho-Oh","Indeedee","Indeedee-F","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Lunala","Maushold","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Palafin","Palkia","Palkia-Origin","Porygon-Z","Rayquaza","Regidrago","Regieleki","Reshiram","Rillaboom","Shaymin-Sky","Spectrier","Ursaluna","Ursaluna-Bloodmoon","Zacian","Zacian-Crowned","Zamazenta-Hero","Zekrom","Arena Trap","Moody","Shadow Tag","King's Rock","Light Clay","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9linked":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Archaludon","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Jirachi","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lunala","Magearna","Meloetta","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Roaring Moon","Shaymin-Sky","Sneasler","Spectrier","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Chlorophyll","Drought","Electric Surge","Moody","Sand Rush","Serene Grace","Shadow Tag","Slush Rush","Speed Boost","Swift Swim","Unburden","Booster Energy","King's Rock","Quick Claw","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Assurance","Baneful Bunker","Bounce","Burning Bulwark","Copycat","Detect","Dig","Dive","Encore","Endeavor","Fake Out","Fly","Imprison","Nasty Plot","Phantom Force","Protect","Ruination","Shadow Force","Shell Smash","Silk Trap","Spiky Shield","Sunny Day","Super Fang","Swords Dance","Taunt","Trick Room"]},"gen9natureswap":{"Ruleset":["Standard OMs","Sleep Moves Clause"],"Bans":["Annihilape","Arceus","Azumarill","Blissey","Calyrex-Ice","Calyrex-Shadow","Chansey","Chi-Yu","Chien-Pao","Cloyster","Deoxys","Deoxys-Attack","Deoxys-Defense","Deoxys-Speed","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Hoopa-Unbound","Iron Bundle","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Sneasler","Solgaleo","Terapagos","Ursaluna","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9noholdsbarred":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Sleep Moves Clause"],"Bans":["Annihilape","Arceus","Archaludon","Blissey","Calyrex-Ice","Calyrex-Shadow","Chansey","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dondozo","Espathra","Eternatus","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Solgaleo","Terapagos","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9partnersincrime":{"Ruleset":["Standard Doubles","Evasion Abilities Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Cresselia","Darkrai","Deoxys-Attack","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Oricorio","Oricorio-Pa'u","Oricorio-Pom-Pom","Oricorio-Sensu","Palkia","Palkia-Origin","Rayquaza","Reshiram","Smeargle","Solgaleo","Terapagos","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Contrary","Huge Power","Moody","Pure Power","Serene Grace","Shadow Tag","Stench","Bright Powder","King's Rock","Razor Fang","Ally Switch","Dragon Cheer","Last Respects","Revival Blessing","Swagger"],"Unbans":[],"Restricted":[]},"gen9passiveaggressive":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Items Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Gholdengo","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Reshiram","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Speed Boost","Heat Rock","King's Rock","Razor Fang","Quick Claw","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9pokebilities":{"Ruleset":["Standard OMs","Sleep Moves Clause"],"Bans":["Arceus","Annihilape","Archaludon","Basculegion","Basculegion-F","Baxcalibur","Braviary-Hisui","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Conkeldurr","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Excadrill","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kingambit","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Miraidon","Mewtwo","Necrozma-Dusk-Mane","Necrozma-Dawn-Wings","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Porygon-Z","Rayquaza","Regieleki","Reshiram","Roaring Moon","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Terapagos","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Bright Powder","Damp Rock","Icy Rock","King's Rock","Razor Fang","Smooth Rock","Baton Pass","Shed Tail","Last Respects"],"Unbans":[],"Restricted":[]},"gen9pokemoves":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause","Evasion Abilities Clause","Evasion Items Clause","Allowed Pokemoves = 1","Unique Pokemoves = 1"],"Bans":["Arceus","Annihilape","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dragapult","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Hoopa-Unbound","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Regieleki","Shaymin-Sky","Solgaleo","Spectrier","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Damp Rock","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Araquanid","Baxcalibur","Beartic","Cacnea","Cacturne","Chandelure","Conkeldurr","Crabominable","Cubchoo","Dewpider","Diglett","Diglett-Alola","Dragonite","Dugtrio","Dugtrio-Alola","Enamorus","Enamorus-Therian","Excadrill","Froslass","Gabite","Garchomp","Gholdengo","Gible","Glaceon","Glastrier","Great Tusk","Grimer-Base","Hatterene","Haxorus","Hoopa-Confined","Iron Hands","Iron Moth","Iron Thorns","Kingambit","Landorus-Therian","Medicham","Meditite","Metagross","Muk-Base","Ninetales-Alola","Polteageist","Porygon-Z","Raging Bolt","Rampardos","Regigigas","Rhyperior","Roaring Moon","Salamence","Sandshrew","Sandshrew-Alola","Sandslash","Sandslash-Alola","Skuntank","Slaking","Slither Wing","Stunky","Thundurus-Therian","Tyranitar","Ursaluna","Ursaluna-Bloodmoon","Vikavolt","Volcarona","Vulpix-Alola","Yanma","Yanmega"]},"gen9purehackmons":{"Ruleset":["Team Preview","HP Percentage Mod","Cancel Mod","Hackmons Forme Legality","Species Reveal Clause","Endless Battle Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9relayrace":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Archaludon","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Chi-Yu","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Enamorus-Incarnate","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Ogerpon-Wellspring","Palafin","Palkia","Palkia-Origin","Rayquaza","Reshiram","Shaymin-Sky","Sneasler","Solgaleo","Skeledirge","Spectrier","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Sand Veil","Shadow Tag","Snow Cloak","Speed Boost","Bright Powder","King's Rock","Razor Fang","Clangorous Soul","Last Respects","Mud-Slap","Muddy Water","Night Daze","No Retreat","Perish Song","Sand Attack","Shell Smash","Smokescreen","Quiver Dance","Victory Dance"],"Unbans":[],"Restricted":[]},"gen9revelationmons":{"Ruleset":["Standard OMs","Sleep Clause Mod","Revelationmons Mod","Terastal Clause"],"Bans":["Arcanine-Hisui","Arceus","Archaludon","Barraskewda","Basculegion-M","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dragapult","Dragonite","Enamorus-Incarnate","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gliscor","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kommo-o","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Noivern","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Polteageist","Rayquaza","Reshiram","Roaring Moon","Shaymin-Sky","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Urshifu","Urshifu-Single-Strike","Zacian","Zacian-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["U-turn","Volt Switch"]},"gen9sharingiscaring":{"Ruleset":["Standard OMs","Evasion Items Clause","Sleep Moves Clause","Terastal Clause"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Solgaleo","Spectrier","Terapagos","Urshifu-Single-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Scope Lens","Shadow Tag","Choice Band","Choice Scarf","Choice Specs","Focus Band","Focus Sash","King's Rock","Quick Claw","Razor Fang","Baton Pass","Last Respects","Revival Blessing","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9sketchmons":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Terastal Clause","Sleep Moves Clause","Sketchmons Move Legality"],"Bans":["Annihilape","Arceus","Basculegion-M","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chien-Pao","Chi-Yu","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Dragapult","Dragonite","Enamorus-Incarnate","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Komala","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Ogerpon-Wellspring","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regieleki","Reshiram","Roaring Moon","Serperior","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Magnet Pull","Moody","Shadow Tag","Damp Rock","King's Rock","Light Clay","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":["Belly Drum","Boomburst","Burning Bulwark","Ceaseless Edge","Clangorous Soul","Dire Claw","Dragon Energy","Extreme Speed","Eruption","Final Gambit","Gigaton Hammer","Fillet Away","Lumina Crash","No Retreat","Quiver Dance","Rage Fist","Revival Blessing","Shell Smash","Shift Gear","Tail Glow","Transform","Triple Arrows","V-create","Victory Dance","Water Spout","Wicked Blow"]},"gen9teradonation":{"Ruleset":["Standard OMs","Sleep Moves Clause","Tera Type Preview"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Speed","Dialga","Dialga-Origin","Espathra","Eternatus","Giratina","Giratina-Origin","Groudon","Flutter Mane","Ho-Oh","Hoopa-Unbound","Iron Bundle","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Solgaleo","Spectrier","Terapagos","Urshifu","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Booster Energy","Heat Rock","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9teraoverride":{"Ruleset":["Standard OMs","Evasion Abilities Clause","Evasion Items Clause","Tera Type Preview"],"Bans":["Annihilape","Arceus","Archaludon","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Attack","Deoxys-Normal","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Hawlucha","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ninetales-Alola","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Roaring Moon","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Terapagos","Ursaluna-Bloodmoon","Urshifu","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Magnet Pull","Moody","Shadow Tag","Focus Band","King's Rock","Razor Fang","Quick Claw","Baton Pass","Last Respects","Shed Tail","Weather Ball"],"Unbans":[],"Restricted":[]},"gen9thecardgame":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Abilities Clause","Evasion Items Clause","Terastal Clause"],"Bans":["Annihilape","Arceus","Baxcalibur","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Dragapult","Dragonite","Dudunsparce","Eternatus","Garchomp","Giratina","Giratina-Origin","Gouging Fire","Groudon","Haxorus","Ho-Oh","Hydreigon","Iron Valiant","Kommo-o","Koraidon","Kyogre","Kyurem","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Latias","Latios","Lugia","Lunala","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Noivern","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regidrago","Regieleki","Reshiram","Roaring Moon","Salamence","Shaymin-Sky","Solgaleo","Ursaluna","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Walking Wake","Zacian","Zacian-Crowned","Zekrom","Arena Trap","Moody","Shadow Tag","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9thelosersgame":{"Ruleset":["Standard OMs","Sleep Clause Mod","!OHKO Clause","Picked Team Size = 6","Adjust Level = 100"],"Bans":["Infiltrator","Choice Scarf","Explosion","Final Gambit","Healing Wish","Lunar Dance","Magic Room","Memento","Misty Explosion","Self-Destruct"],"Unbans":[],"Restricted":[]},"gen9tiershift":{"Ruleset":["Standard OMs","Sleep Moves Clause","Terastal Clause","Evasion Clause","Tier Shift Mod"],"Bans":["Arceus","Calyrex-Shadow","Koraidon","Kyogre","Medicham","Miraidon","Necrozma-Dusk-Mane","Zacian-Crowned","Drizzle","Moody","Arena Trap","Shadow Tag","Baton Pass","Last Respects","Shed Tail","Heat Rock","King's Rock","Light Clay","Razor Fang"],"Unbans":["Arceus-Bug","Arceus-Grass","Arceus-Ice"],"Restricted":[]},"gen9trademarked":{"Ruleset":["Standard OMs","Sleep Moves Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Decidueye-Base","Deoxys-Attack","Deoxys-Base","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Hoopa-Unbound","Keldeo","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mew","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Reshiram","Shaymin-Sky","Slaking","Smeargle","Sneasler","Solgaleo","Spectrier","Urshifu-Base","Urshifu-Rapid-Strike","Volcarona","Weavile","Zacian-Hero","Zamazenta","Zekrom","Arena Trap","Moody","Shadow Tag","Light Clay","Baton Pass","Last Respects","Revival Blessing","Shed Tail"],"Unbans":[],"Restricted":["Agility","Baneful Bunker","Belly Drum","Block","Burning Bulwark","Chilly Reception","Confuse Ray","Copycat","Dragon Dance","Detect","Destiny Bond","Endure","Encore","Fairy Lock","Flatter","Focus Energy","Glare","Heal Bell","Instruct","Mean Look","move:Metronome","Nasty Plot","Parting Shot","Poison Gas","Poison Powder","Protect","Roar","Silk Trap","Spikes","Spiky Shield","Sleep Talk","Shell Smash","Stun Spore","Substitute","Supersonic","Swagger","Sweet Kiss","Switcheroo","Swords Dance","Tail Glow","Tailwind","Taunt","Teeter Dance","Teleport","Thunder Wave","Toxic","Toxic Thread","Trick","Trick Room","Will-O-Wisp","Wish","Whirlwind"]},"gen9triples":{"Ruleset":["Standard Doubles","Evasion Abilities Clause"],"Bans":["Annihilape","Arceus","Calyrex-Ice","Calyrex-Shadow","Darkrai","Dialga","Dialga-Origin","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Indeedee-M","Indeedee-F","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Reshiram","Solgaleo","Terapagos","Urshifu","Urshifu-Rapid-Strike","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Moody","Shadow Tag","Bright Powder","King's Rock","Razor Fang"],"Unbans":[],"Restricted":[]},"gen9typesplit":{"Ruleset":["Standard OMs","Sleep Moves Clause","Evasion Abilities Clause"],"Bans":["Annihilape","Arceus","Archaludon","Calyrex-Shadow","Chi-Yu","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Palkia-Origin","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Sneasler","Solgaleo","Terapagos","Volcarona","Zacian-Crowned","Zamazenta-Crowned","Arena Trap","Moody","Shadow Tag","Bright Powder","Damp Rock","King's Rock","Razor Fang","Baton Pass","Last Respects","Shed Tail"],"Unbans":[],"Restricted":[]},"gen9voltturnmayhem":{"Ruleset":["Standard OMs","Sleep Moves Clause","VoltTurn Mayhem Mod"],"Bans":["Arceus","Chi-Yu","Chien-Pao","Calyrex-Ice","Calyrex-Shadow","Darkrai","Deoxys-Attack","Deoxys-Normal","Deoxys-Speed","Dialga","Dialga-Origin","Dragonite","Eternatus","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palafin","Palkia","Palkia-Origin","Raging Bolt","Rayquaza","Regieleki","Reshiram","Shaymin-Sky","Solgaleo","Terapagos","Urshifu-Single-Strike","Zacian","Zacian-Crowned","Zekrom","King's Rock","Razor Fang","Fake Out","Last Respects","Revival Blessing"],"Unbans":[],"Restricted":[]},"gen7purehackmons":{"Ruleset":["-Nonexistent","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9nationaldexmixandmega":{"Ruleset":["Standard OMs","NatDex Mod","Mega Rayquaza Clause","Evasion Items Clause","Evasion Abilities Clause","Sleep Moves Clause","Terastal Clause"],"Bans":["Calyrex-Shadow","Koraidon","Miraidon","Moody","Shadow Tag","Beedrillite","Blazikenite","Gengarite","Kangaskhanite","Lucarionite Z","Malamarite","Mawilite","Medichamite","Pidgeotite","Raichunite Y","Scovillainite","Starminite","Zygardite","Assist","Baton Pass","Shed Tail"],"Unbans":[],"Restricted":["Arceus","Calyrex-Ice","Deoxys-Attack","Deoxys-Normal","Dialga","Eternatus","Flutter Mane","Giratina","Groudon","Ho-Oh","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Iron Bundle","Marshadow","Melmetal","Mewtwo","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Pheromosa","Rayquaza","Regigigas","Reshiram","Shedinja","Slaking","Sneasler","Solgaleo","Urshifu-Single-Strike","Victini","Xerneas","Yveltal","Zacian","Zekrom"]},"gen8ou":{"Ruleset":["Standard","Dynamax Clause"],"Bans":["Uber","AG","Arena Trap","Moody","Power Construct","Sand Veil","Shadow Tag","Snow Cloak","King's Rock","Baton Pass"],"Unbans":[],"Restricted":[]},"gen7ou":{"Ruleset":["Standard"],"Bans":["Uber","Arena Trap","Power Construct","Shadow Tag","Baton Pass"],"Unbans":[],"Restricted":[]},"gen6ou":{"Ruleset":["Standard","Evasion Abilities Clause"],"Bans":["Uber","Arena Trap","Shadow Tag","King's Rock","Quick Claw","Razor Fang","Soul Dew","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen5ou":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Moves Clause","Gems Clause","Baton Pass Stat Clause"],"Bans":["Uber","Arena Trap","Drizzle ++ Swift Swim","Drought ++ Chlorophyll","Sand Rush","Shadow Tag","King's Rock","Razor Fang","Soul Dew","Assist","Swagger"],"Unbans":[],"Restricted":[]},"gen4ou":{"Ruleset":["Standard","Evasion Abilities Clause","Baton Pass Stat Trap Clause","Freeze Clause Mod","Sleep Moves Clause","!Sleep Clause Mod"],"Bans":["AG","Uber","Arena Trap","Quick Claw","Soul Dew","Swagger"],"Unbans":[],"Restricted":[]},"gen3ou":{"Ruleset":["Standard","One Boost Passer Clause","Accuracy Trap Clause","Freeze Clause Mod","Speed Pass Clause"],"Bans":["Uber","Smeargle + Ingrain","Sand Veil","Soundproof","Quick Claw","Assist","Baton Pass + Block","Baton Pass + Mean Look","Baton Pass + Spider Web","Swagger"],"Unbans":[],"Restricted":[]},"gen2ou":{"Ruleset":["Standard"],"Bans":["Uber","Mean Look + Baton Pass","Spider Web + Baton Pass"],"Unbans":[],"Restricted":[]},"gen1ou":{"Ruleset":["Standard"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen8doublesou":{"Ruleset":["Standard Doubles","Dynamax Clause"],"Bans":["DUber","Power Construct","Shadow Tag","Swagger"],"Unbans":[],"Restricted":[]},"gen7doublesou":{"Ruleset":["Standard Doubles"],"Bans":["DUber","Power Construct","Eevium Z","Dark Void","Swagger"],"Unbans":[],"Restricted":[]},"gen6doublesou":{"Ruleset":["Standard Doubles"],"Bans":["DUber","Soul Dew","Dark Void","Swagger"],"Unbans":[],"Restricted":[]},"gen5doublesou":{"Ruleset":["Standard","Evasion Abilities Clause","Sleep Clause Mod"],"Bans":["DUber","Shadow Tag","Soul Dew","Dark Void","Gravity","Swagger"],"Unbans":[],"Restricted":[]},"gen4doublesou":{"Ruleset":["Standard","Evasion Abilities Clause"],"Bans":["AG","Uber","Soul Dew","Explosion","Dark Void","Self-Destruct","Swagger","Thunder Wave"],"Unbans":["Machamp","Manaphy","Mew","Salamence","Wobbuffet","Wynaut"],"Restricted":[]},"gen3doublesou":{"Ruleset":["Standard","!Switch Priority Clause Mod"],"Bans":["Uber","Quick Claw","Soul Dew","Explosion","Self-Destruct","Swagger"],"Unbans":["Wobbuffet","Wynaut"],"Restricted":[]},"gen9championsvgc2026regmb":{"Ruleset":["Flat Rules","VGC Timer","Open Team Sheets"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsvgc2026regmbbo3":{"Ruleset":["Flat Rules","VGC Timer","Force Open Team Sheets","Best of = 3"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9vgc2025regi":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 9","VGC Timer","Open Team Sheets","Limit Two Restricted"],"Bans":[],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen9vgc2024regg":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 9","VGC Timer","Open Team Sheets","Limit One Restricted"],"Bans":[],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen9vgc2023regd":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 9","VGC Timer","Open Team Sheets"],"Bans":["Walking Wake","Iron Leaves"],"Unbans":[],"Restricted":[]},"gen9vgc2023regc":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 9","VGC Timer","Open Team Sheets","Paldea Pokedex"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8vgc2022":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 8","VGC Timer","Limit Two Restricted"],"Bans":[],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen8vgc2021":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 8","VGC Timer"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8vgc2020":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 8","VGC Timer"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7vgc2019":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 7","VGC Timer","Limit Two Restricted"],"Bans":["Unown","Battle Bond"],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen7vgc2018":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 7","VGC Timer","!! Timer Starting = 300"],"Bans":["Oranguru + Symbiosis","Passimian + Defiant","Unown","Custap Berry","Enigma Berry","Jaboca Berry","Micle Berry","Rowap Berry","Battle Bond"],"Unbans":[],"Restricted":[]},"gen7vgc2017":{"Ruleset":["Flat Rules","Old Alola Pokedex","!! Adjust Level = 50","Min Source Gen = 7","VGC Timer","!! Timer Starting = 900"],"Bans":["Mega","Custap Berry","Enigma Berry","Jaboca Berry","Micle Berry","Rowap Berry"],"Unbans":[],"Restricted":[]},"gen6vgc2015":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":["Soul Dew","Articuno + Snow Cloak","Zapdos + Static","Moltres + Flame Body","Dragonite + Barrier"],"Unbans":[],"Restricted":[]},"gen6vgc2014":{"Ruleset":["Flat Rules","Kalos Pokedex","Min Source Gen = 6"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5vgc2013":{"Ruleset":["Flat Rules"],"Bans":["Chatot","Dark Void","Sky Drop","Soul Dew"],"Unbans":[],"Restricted":[]},"gen5vgc2012":{"Ruleset":["Flat Rules"],"Bans":["Dark Void","Sky Drop"],"Unbans":[],"Restricted":[]},"gen5vgc2011":{"Ruleset":["Flat Rules","Old Unova Pokedex"],"Bans":["Sky Drop","Belue Berry","Durin Berry","Nomel Berry","Rabuta Berry","Spelon Berry","Watmel Berry"],"Unbans":[],"Restricted":[]},"gen4vgc2010":{"Ruleset":["Flat Rules"],"Bans":["Soul Dew"],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen4vgc2009":{"Ruleset":["Flat Rules","! Adjust Level Down","Max Level = 50"],"Bans":["Tyranitar","Rotom","Judgment","Soul Dew"],"Unbans":[],"Restricted":[]},"gen8ubers":{"Ruleset":["Standard","Dynamax Clause"],"Bans":["AG","Shadow Tag","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8uu":{"Ruleset":["[Gen 8] OU"],"Bans":["OU","UUBL","Light Clay"],"Unbans":[],"Restricted":[]},"gen8ru":{"Ruleset":["[Gen 8] UU"],"Bans":["UU","RUBL"],"Unbans":[],"Restricted":[]},"gen8nu":{"Ruleset":["[Gen 8] RU"],"Bans":["RU","NUBL","Drizzle","Drought","Slush Rush"],"Unbans":[],"Restricted":[]},"gen8pu":{"Ruleset":["[Gen 8] NU"],"Bans":["NU","PUBL"],"Unbans":[],"Restricted":[]},"gen8lc":{"Ruleset":["Little Cup","Standard","Dynamax Clause"],"Bans":["Corsola-Galar","Cutiefly","Drifloon","Gastly","Gothita","Magby","Rufflet","Scraggy","Scyther","Sneasel","Swirlix","Tangela","Vulpix-Alola","Woobat","Zigzagoon-Base","Chlorophyll","Moody","Baton Pass","Sticky Web"],"Unbans":[],"Restricted":[]},"gen8monotype":{"Ruleset":["Same Type Clause","Standard","Evasion Abilities Clause","Dynamax Clause"],"Bans":["Blaziken","Calyrex-Ice","Calyrex-Shadow","Dialga","Dracovish","Eternatus","Genesect","Giratina","Giratina-Origin","Groudon","Ho-Oh","Kartana","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Marshadow","Mewtwo","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Pheromosa","Rayquaza","Reshiram","Solgaleo","Urshifu-Single-Strike","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Zygarde-50%","Moody","Power Construct","Shadow Tag","Damp Rock","Focus Band","King's Rock","Quick Claw","Smooth Rock","Terrain Extender","Baton Pass"],"Unbans":[],"Restricted":[]},"gen81v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Obtainable","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Accuracy Moves Clause","Team Preview","HP Percentage Mod","Cancel Mod","Dynamax Clause","Endless Battle Clause"],"Bans":["Calyrex-Ice","Calyrex-Shadow","Cinderace","Dialga","Dragonite","Eternatus","Genesect","Giratina","Giratina-Origin","Groudon","Ho-Oh","Jirachi","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Magearna","Marshadow","Melmetal","Mew","Mewtwo","Mimikyu","Necrozma","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Rayquaza","Reshiram","Sableye","Snorlax","Solgaleo","Victini","Xerneas","Yveltal","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Moody","Power Construct","Bright Powder","Focus Band","Focus Sash","Lax Incense","Quick Claw","Hypnosis","Perish Song","Sing"],"Unbans":[],"Restricted":[]},"gen8anythinggoes":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8zu":{"Ruleset":["[Gen 8] PU"],"Bans":["PU","ZUBL","Damp Rock","Grassy Seed"],"Unbans":[],"Restricted":[]},"gen8cap":{"Ruleset":["[Gen 8] OU","+CAP"],"Bans":["Crucibellite"],"Unbans":[],"Restricted":[]},"gen8battlestadiumsingles":{"Ruleset":["Flat Rules","!! Adjust Level = 50","Min Source Gen = 8","VGC Timer","Limit Two Restricted"],"Bans":[],"Unbans":[],"Restricted":["Restricted Legendary"]},"gen8bdspou":{"Ruleset":["Standard","Evasion Abilities Clause"],"Bans":["Uber","Arena Trap","Drizzle","Moody","Shadow Tag","King's Rock","Razor Fang","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8bdspubers":{"Ruleset":["Standard"],"Bans":["AG","Baton Pass"],"Unbans":[],"Restricted":[]},"gen8customgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8doublesubers":{"Ruleset":["Standard Doubles","!Gravity Sleep Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8doublesuu":{"Ruleset":["[Gen 8] Doubles OU"],"Bans":["DOU","DBL"],"Unbans":[],"Restricted":[]},"gen8bdspdoublesou":{"Ruleset":["Standard Doubles","Evasion Abilities Clause","Evasion Items Clause"],"Bans":["DUber","Dark Void"],"Unbans":[],"Restricted":[]},"gen8bdspbattlefestivaldoubles":{"Ruleset":["Flat Rules","Min Source Gen = 8"],"Bans":[],"Unbans":[],"Restricted":[]},"gen8doublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7ubers":{"Ruleset":["Standard","Mega Rayquaza Clause"],"Bans":["Baton Pass","Hypnosis + Gengarite"],"Unbans":[],"Restricted":[]},"gen7uu":{"Ruleset":["[Gen 7] OU"],"Bans":["OU","UUBL","Drizzle","Drought","Kommonium Z","Mewnium Z"],"Unbans":[],"Restricted":[]},"gen7ru":{"Ruleset":["[Gen 7] UU"],"Bans":["UU","RUBL","Mimikyu","Aurora Veil"],"Unbans":["Drought"],"Restricted":[]},"gen7nu":{"Ruleset":["[Gen 7] RU"],"Bans":["RU","NUBL","Drought"],"Unbans":[],"Restricted":[]},"gen7pu":{"Ruleset":["[Gen 7] NU"],"Bans":["NU","PUBL"],"Unbans":[],"Restricted":[]},"gen7lc":{"Ruleset":["Little Cup","Standard"],"Bans":["Aipom","Cutiefly","Drifloon","Gligar","Gothita","Meditite","Misdreavus","Murkrow","Porygon","Scyther","Sneasel","Swirlix","Tangela","Trapinch","Vulpix-Base","Vulpix-Alola","Wingull","Yanma","Eevium Z","Baton Pass","Dragon Rage","Sonic Boom","Sticky Web","Swagger"],"Unbans":[],"Restricted":[]},"gen7monotype":{"Ruleset":["Same Type Clause","Standard","Evasion Abilities Clause"],"Bans":["Aegislash","Arceus","Blaziken","Darkrai","Deoxys-Normal","Deoxys-Attack","Dialga","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Groudon","Ho-Oh","Hoopa-Unbound","Kangaskhan-Mega","Kartana","Kyogre","Kyurem-White","Lucario-Mega","Lugia","Lunala","Magearna","Marshadow","Mawile-Mega","Medicham-Mega","Metagross-Mega","Mewtwo","Naganadel","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Pheromosa","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Solgaleo","Tapu Lele","Xerneas","Yveltal","Zekrom","Zygarde","Battle Bond","Shadow Tag","Damp Rock","Focus Band","King's Rock","Quick Claw","Razor Fang","Smooth Rock","Terrain Extender","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen71v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Obtainable","Species Clause","Nickname Clause","OHKO Clause","Sleep Moves Clause","Evasion Moves Clause","Accuracy Moves Clause","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause"],"Bans":["Arceus","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Defense","Dialga","Giratina","Giratina-Origin","Groudon","Ho-Oh","Kangaskhan-Mega","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Lunala","Marshadow","Mew","Mewtwo","Mimikyu","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Palkia","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Snorlax","Solgaleo","Tapu Koko","Xerneas","Yveltal","Zekrom","Moody","Focus Sash","Perish Song","Swagger","Detect + Fightinium Z"],"Unbans":[],"Restricted":[]},"gen7anythinggoes":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7zu":{"Ruleset":["[Gen 7] PU"],"Bans":["PU","ZUBL"],"Unbans":[],"Restricted":[]},"gen7cap":{"Ruleset":["[Gen 7] OU","+CAP"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7battlespotsingles":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":["Battle Bond"],"Unbans":[],"Restricted":[]},"gen7letsgoou":{"Ruleset":["Standard","Sleep Moves Clause"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen7customgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen7doublesuu":{"Ruleset":["[Gen 7] Doubles OU"],"Bans":["DOU","DBL"],"Unbans":[],"Restricted":[]},"gen7battlespotdoubles":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":["Battle Bond"],"Unbans":[],"Restricted":[]},"gen7letsgodoublesou":{"Ruleset":["Standard Doubles","Sleep Clause Mod"],"Bans":["DUber"],"Unbans":[],"Restricted":[]},"gen7doublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6ubers":{"Ruleset":["Standard","Mega Rayquaza Clause"],"Bans":["Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen6uu":{"Ruleset":["Standard"],"Bans":["Uber","OU","UUBL","Arena Trap","Drizzle","Drought","Shadow Tag","Soul Dew","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen6ru":{"Ruleset":["[Gen 6] UU"],"Bans":["UU","RUBL"],"Unbans":[],"Restricted":[]},"gen6nu":{"Ruleset":["[Gen 6] RU"],"Bans":["RU","NUBL"],"Unbans":[],"Restricted":[]},"gen6pu":{"Ruleset":["[Gen 6] NU"],"Bans":["NU","PUBL","Chatter"],"Unbans":[],"Restricted":[]},"gen6lc":{"Ruleset":["Standard","Little Cup","Pomeg Glitch Clause"],"Bans":["Drifloon","Gligar","Meditite","Misdreavus","Murkrow","Scyther","Sneasel","Swirlix","Tangela","Yanma","Baton Pass","Dragon Rage","Sonic Boom","Swagger"],"Unbans":[],"Restricted":[]},"gen6monotype":{"Ruleset":["Standard","Evasion Abilities Clause","Same Type Clause"],"Bans":["Aegislash","Altaria-Mega","Arceus","Blaziken","Darkrai","Deoxys-Normal","Deoxys-Attack","Deoxys-Speed","Dialga","Genesect","Gengar-Mega","Giratina","Giratina-Origin","Greninja","Groudon","Ho-Oh","Hoopa-Unbound","Kangaskhan-Mega","Keldeo","Kyogre","Kyurem-White","Lucario-Mega","Lugia","Mawile-Mega","Medicham-Mega","Metagross-Mega","Mewtwo","Palkia","Rayquaza","Reshiram","Sableye-Mega","Salamence-Mega","Shaymin-Sky","Slowbro-Mega","Talonflame","Xerneas","Yveltal","Zekrom","Shadow Tag","Damp Rock","Focus Band","King's Rock","Quick Claw","Razor Fang","Smooth Rock","Soul Dew","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen61v1":{"Ruleset":["Max Team Size = 3","Picked Team Size = 1","Obtainable","Nickname Clause","OHKO Clause","Evasion Moves Clause","Accuracy Moves Clause","Endless Battle Clause","HP Percentage Mod","Cancel Mod","Team Preview"],"Bans":["Arceus","Charizard-Mega-X","Charizard-Mega-Y","Deoxys-Normal","Deoxys-Attack","Deoxys-Defense","Dialga","Giratina","Giratina-Origin","Groudon","Ho-Oh","Kangaskhan-Mega","Kyogre","Kyurem-White","Lugia","Mew","Mewtwo","Palkia","Rayquaza","Reshiram","Salamence-Mega","Shaymin-Sky","Snorlax","Xerneas","Yveltal","Zekrom","Moody","Focus Sash","Soul Dew","Dark Void","Grass Whistle","Hypnosis","Perish Song","Sing","Sleep Powder","Swagger","Yawn"],"Unbans":[],"Restricted":[]},"gen6anythinggoes":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6zu":{"Ruleset":["[Gen 6] PU"],"Bans":["PU","ZUBL","Light Clay"],"Unbans":[],"Restricted":[]},"gen6cap":{"Ruleset":["[Gen 6] OU","+CAP"],"Bans":["Cawmodore"],"Unbans":[],"Restricted":[]},"gen6battlespotsingles":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":["Soul Dew"],"Unbans":[],"Restricted":[]},"gen6customgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6battlespotdoubles":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":["Soul Dew"],"Unbans":[],"Restricted":[]},"gen6doublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6battlespottriples":{"Ruleset":["Flat Rules","Min Source Gen = 6"],"Bans":[],"Unbans":[],"Restricted":[]},"gen6triplescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5ubers":{"Ruleset":["Standard","Sleep Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5ru":{"Ruleset":["[Gen 5] UU","Baton Pass Clause","!Sleep Clause Mod","Sleep Moves Clause"],"Bans":["UU","RUBL","Shadow Tag","Assist","Shell Smash + Baton Pass"],"Unbans":["Prankster + Copycat","Baton Pass"],"Restricted":[]},"gen5nu":{"Ruleset":["[Gen 5] RU","!Sleep Moves Clause","Sleep Clause Mod"],"Bans":["RU","NUBL","Copycat"],"Unbans":[],"Restricted":[]},"gen5pu":{"Ruleset":["[Gen 5] NU","Sleep Moves Clause"],"Bans":["NU","PUBL","Damp Rock"],"Unbans":[],"Restricted":[]},"gen5monotype":{"Ruleset":["[Gen 5] OU","Same Type Clause","!Gems Clause"],"Bans":["Latios"],"Unbans":["Cloyster"],"Restricted":[]},"gen5lc":{"Ruleset":["Standard","Little Cup","Pomeg Glitch Clause","Sleep Moves Clause"],"Bans":["Gligar","Meditite","Misdreavus","Murkrow","Scraggy","Scyther","Sneasel","Tangela","Vulpix","Yanma","Sand Rush","Sand Veil","Berry Juice","Soul Dew","Baton Pass","Dragon Rage","Sonic Boom","Swagger"],"Unbans":[],"Restricted":[]},"gen51v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Baton Pass Clause","Accuracy Moves Clause","Sleep Moves Clause"],"Bans":["Arceus","Blaziken","Cottonee","Darkrai","Deoxys","Dialga","Dragonite","Giratina","Groudon","Ho-Oh","Jirachi","Kyogre","Kyurem-Black","Kyurem-White","Lugia","Mew","Mewtwo","Palkia","Rayquaza","Reshiram","Shaymin-Sky","Thundurus-Incarnate","Togekiss","Victini","Whimsicott","Zekrom","Focus Band","Focus Sash","Quick Claw","Soul Dew","Perish Song","Swagger"],"Unbans":[],"Restricted":[]},"gen5cap":{"Ruleset":["[Gen 5] OU","+CAP"],"Bans":["Cawmodore"],"Unbans":[],"Restricted":[]},"gen5zu":{"Ruleset":["[Gen 5] PU"],"Bans":["PU","ZUBL","King's Rock","Quick Claw","Razor Fang","Baton Pass"],"Unbans":["Damp Rock"],"Restricted":[]},"gen5gbusingles":{"Ruleset":["Flat Rules"],"Bans":["Chatot","Dark Void","Sky Drop","Soul Dew"],"Unbans":[],"Restricted":[]},"gen5bw1ou":{"Ruleset":["Standard","Sleep Clause Mod","Baton Pass Stat Clause"],"Bans":["Uber","Drizzle ++ Swift Swim","King's Rock","Razor Fang","Soul Dew","Swagger"],"Unbans":[],"Restricted":[]},"gen5customgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5doublescustomgame":{"Ruleset":["Team Preview","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen5triplescustomgame":{"Ruleset":["Team Preview","Cancel Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen4ubers":{"Ruleset":["Standard"],"Bans":["AG"],"Unbans":[],"Restricted":[]},"gen4uu":{"Ruleset":["[Gen 4] OU","!Baton Pass Stat Trap Clause","!Freeze Clause Mod"],"Bans":["OU","UUBL","Baton Pass"],"Unbans":["Arena Trap","Snow Cloak","Quick Claw","Swagger"],"Restricted":[]},"gen4nu":{"Ruleset":["[Gen 4] UU","Baton Pass Clause","!Sleep Moves Clause","Sleep Clause Mod"],"Bans":["UU","NUBL"],"Unbans":["Sand Veil","Baton Pass"],"Restricted":[]},"gen4lc":{"Ruleset":["Standard","Little Cup","Pomeg Glitch Clause","Evasion Abilities Clause","Sleep Moves Clause"],"Bans":["Meditite","Misdreavus","Murkrow","Scyther","Sneasel","Tangela","Yanma","Berry Juice","Deep Sea Tooth","Dragon Rage","Sonic Boom","Swagger"],"Unbans":[],"Restricted":[]},"gen4anythinggoes":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen41v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Accuracy Moves Clause","Sleep Moves Clause","Team Preview"],"Bans":["Arceus","Clefable","Darkrai","Deoxys-Attack","Deoxys-Normal","Deoxys-Defense","Deoxys-Speed","Dialga","Garchomp","Giratina","Groudon","Ho-Oh","Jirachi","Kyogre","Latias","Latios","Lugia","Machamp","Manaphy","Mew","Mewtwo","Palkia","Porygon-Z","Rayquaza","Salamence","Shaymin","Shaymin-Sky","Snorlax","Togekiss","Focus Band","Focus Sash","Quick Claw","Soul Dew","Destiny Bond","Explosion","Perish Song","Self-Destruct"],"Unbans":[],"Restricted":[]},"gen4cap":{"Ruleset":["[Gen 4] OU","+CAP"],"Bans":[],"Unbans":[],"Restricted":[]},"gen4pu":{"Ruleset":["[Gen 4] NU","!Baton Pass Clause"],"Bans":["NU","PUBL","Baton Pass"],"Unbans":[],"Restricted":[]},"gen4zu":{"Ruleset":["[Gen 4] PU","Baton Pass Clause"],"Bans":["PU","ZUBL","Damp Rock"],"Unbans":["Baton Pass"],"Restricted":[]},"gen4platinumou":{"Ruleset":["Standard"],"Bans":["AG","Uber","Soul Dew"],"Unbans":["Acupressure","King's Rock","Razor Fang","Bright Powder","Lax Incense"],"Restricted":[]},"gen4customgame":{"Ruleset":["Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen4doublescustomgame":{"Ruleset":["Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen3ubers":{"Ruleset":["Standard","Deoxys Camouflage Clause Mod","One Baton Pass Clause"],"Bans":["Wobbuffet + Leftovers","Wynaut + Leftovers","Baton Pass"],"Unbans":[],"Restricted":[]},"gen3ru":{"Ruleset":["Standard"],"Bans":["Uber","OU","UUBL","UU","RUBL","Glalie","Smeargle + Ingrain","Arena Trap","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen3uu":{"Ruleset":["Standard"],"Bans":["Uber","OU","UUBL","Smeargle + Ingrain","Arena Trap","Baton Pass","Swagger"],"Unbans":[],"Restricted":[]},"gen3nu":{"Ruleset":["Standard","One Boost Passer Clause"],"Bans":["Uber","OU","UUBL","UU","RUBL","RU","NUBL","Smeargle + Ingrain"],"Unbans":[],"Restricted":[]},"gen3pu":{"Ruleset":["Standard","Baton Pass Stat Clause"],"Bans":["Uber","OU","UUBL","UU","RUBL","RU","NUBL","NU","PUBL","Baton Pass + Substitute"],"Unbans":[],"Restricted":[]},"gen31v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Accuracy Moves Clause","Sleep Moves Clause","Team Preview"],"Bans":["Clefable","Deoxys","Deoxys-Attack","Deoxys-Defense","Deoxys-Speed","Groudon","Ho-Oh","Kyogre","Latias","Latios","Lugia","Mew","Mewtwo","Rayquaza","Slaking","Snorlax","Suicune","Zapdos","Destiny Bond","Explosion","Perish Song","Self-Destruct","Focus Band","King's Rock","Quick Claw"],"Unbans":[],"Restricted":[]},"gen3uubl":{"Ruleset":["Standard","One Boost Passer Clause","Accuracy Moves Clause","Freeze Clause Mod","Speed Pass Clause"],"Bans":["Uber","OU","Smeargle + Ingrain","Baton Pass + Block","Baton Pass + Mean Look","Baton Pass + Spider Web","Assist","Confuse Ray","Supersonic","Swagger","Sweet Kiss","Flail","Reversal","Flatter","Teeter Dance","King's Rock","Quick Claw"],"Unbans":["Regice","Porygon2","Sand Veil"],"Restricted":[]},"gen3zu":{"Ruleset":["Standard","Sleep Moves Clause","Baton Pass Stat Trap Clause"],"Bans":["Uber","OU","UUBL","UU","RUBL","RU","NUBL","NU","PUBL","PU","ZUBL","Swagger","Baton Pass + Substitute"],"Unbans":[],"Restricted":[]},"gen3lc":{"Ruleset":["Standard","Little Cup","Pomeg Glitch Clause","Sleep Moves Clause","Accuracy Moves Clause"],"Bans":["Abra","Chansey","Diglett","Meditite","Omanyte","Porygon","Scyther","Wynaut","Zigzagoon","Deep Sea Tooth","Baton Pass","Dragon Rage","Sonic Boom","Swagger","Thunder Wave"],"Unbans":[],"Restricted":[]},"gen3frlgou":{"Ruleset":["Standard","One Boost Passer Clause","Freeze Clause Mod"],"Bans":["Uber","Sand Veil","King's Rock"],"Unbans":[],"Restricted":[]},"gen3adv200":{"Ruleset":["Standard","One Boost Passer Clause"],"Bans":["Uber","Swagger"],"Unbans":[],"Restricted":[]},"gen3adv200doubles":{"Ruleset":["Standard","!Switch Priority Clause Mod"],"Bans":["Uber","Quick Claw","Soul Dew","Swagger"],"Unbans":[],"Restricted":[]},"gen3orrecolosseum":{"Ruleset":["Obtainable","Team Preview","Species Clause","Stadium Sleep Clause","Freeze Clause Mod","Max Team Size = 6","VGC Timer","Nickname Clause","Beat Up Nicknames Mod","Endless Battle Clause","Cancel Mod","Picked Team Size = 4","Exact HP Mod","Item Clause = 1","Open Team Sheets"],"Bans":["Restricted Legendary","Mythical","Soul Dew"],"Unbans":[],"Restricted":[]},"gen3hoennstadium":{"Ruleset":["Obtainable","Team Preview","Species Clause","Stadium Sleep Clause","Freeze Clause Mod","Max Team Size = 6","VGC Timer","Nickname Clause","Beat Up Nicknames Mod","Endless Battle Clause","Cancel Mod","Picked Team Size = 3","Exact HP Mod","Item Clause = 1","Open Team Sheets"],"Bans":["Soul Dew","Restricted Legendary","Mythical","Wobbuffet + Leftovers","Wynaut + Leftovers"],"Unbans":[],"Restricted":[]},"gen3customgame":{"Ruleset":["HP Percentage Mod","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen3doublescustomgame":{"Ruleset":["HP Percentage Mod","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen2ubers":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen2uu":{"Ruleset":["[Gen 2] OU"],"Bans":["OU","UUBL","Agility + Baton Pass"],"Unbans":["Mean Look + Baton Pass","Spider Web + Baton Pass"],"Restricted":[]},"gen2nu":{"Ruleset":["[Gen 2] UU"],"Bans":["UU","NUBL","Swagger"],"Unbans":["Agility + Baton Pass"],"Restricted":[]},"gen2pu":{"Ruleset":["[Gen 2] NU"],"Bans":["NU","PUBL","Baton Pass + Mean Look","Baton Pass + Spider Web"],"Unbans":["Swagger"],"Restricted":[]},"gen21v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Accuracy Moves Clause","Sleep Moves Clause","Team Preview"],"Bans":["Alakazam","Celebi","Clefable","Ho-Oh","Lugia","Mew","Mewtwo","Snorlax","Zapdos","Berserk Gene","Focus Band","King's Rock","Quick Claw","Attract","Destiny Bond","Explosion","Perish Song","Present","Self-Destruct","Confuse Ray","Supersonic","Swagger","Sweet Kiss"],"Unbans":[],"Restricted":[]},"gen2zu":{"Ruleset":["[Gen 2] PU"],"Bans":["PU","ZUBL","Baton Pass + Mean Look","Baton Pass + Spider Web"],"Unbans":["Baton Pass"],"Restricted":[]},"gen2nc2000":{"Ruleset":["Picked Team Size = 3","Min Level = 50","Max Level = 55","Max Total Level = 155","Obtainable","Stadium Sleep Clause","Freeze Clause Mod","Species Clause","Item Clause = 1","Endless Battle Clause","Cancel Mod","Event Moves Clause","Nickname Clause","Beat Up Nicknames Mod","Team Preview"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen2stadiumou":{"Ruleset":["Standard"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen2customgame":{"Ruleset":["HP Percentage Mod","Cancel Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1ubers":{"Ruleset":["Standard"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1uu":{"Ruleset":["[Gen 1] OU"],"Bans":["OU","UUBL","Bind","Clamp","Confuse Ray","Fire Spin","Supersonic","Wrap"],"Unbans":[],"Restricted":[]},"gen1nu":{"Ruleset":["[Gen 1] UU"],"Bans":["UU","NUBL"],"Unbans":[],"Restricted":[]},"gen1pu":{"Ruleset":["[Gen 1] NU"],"Bans":["NU","PUBL"],"Unbans":[],"Restricted":[]},"gen1zu":{"Ruleset":["[Gen 1] PU"],"Bans":["PU","ZUBL"],"Unbans":[],"Restricted":[]},"gen1lc":{"Ruleset":["Little Cup","Standard","!Max Level","Adjust Level = 5","Sleep Moves Clause","Accuracy Moves Clause"],"Bans":["Dragon Rage","Fire Spin","Sonic Boom","Wrap"],"Unbans":[],"Restricted":[]},"gen11v1":{"Ruleset":["Picked Team Size = 1","Max Team Size = 3","Standard","Accuracy Moves Clause","Sleep Moves Clause","Team Preview"],"Bans":["Mew","Mewtwo","Bind","Clamp","Explosion","Fire Spin","Self-Destruct","Wrap"],"Unbans":[],"Restricted":[]},"gen1nc1997":{"Ruleset":["Picked Team Size = 3","Min Level = 50","Max Level = 55","Max Total Level = 155","Obtainable","Team Preview","Stadium Sleep Clause","Species Clause","Nickname Clause","Cancel Mod","NC 1997 Move Legality"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen1japaneseou":{"Ruleset":["Standard"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen1stadiumou":{"Ruleset":["Standard"],"Bans":["Uber","Nidoking + Fury Attack + Thrash","Exeggutor + Poison Powder + Stomp","Exeggutor + Sleep Powder + Stomp","Exeggutor + Stun Spore + Stomp","Jolteon + Focus Energy + Thunder Shock","Flareon + Focus Energy + Ember"],"Unbans":[],"Restricted":[]},"gen1stadiumrentals":{"Ruleset":["Standard AG","Stadium Poke Cup Rentals","Species Clause"],"Bans":["Uber"],"Unbans":[],"Restricted":[]},"gen1tradebacksou":{"Ruleset":["[Gen 1] OU","Allow Tradeback"],"Bans":[],"Unbans":[],"Restricted":[]},"gen1customgame":{"Ruleset":["HP Percentage Mod","Cancel Mod","Desync Clause Mod","Max Team Size = 24","Max Move Count = 24","Max Level = 9999","Default Level = 100"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9typecycle":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championstypecycle":{"Ruleset":["Standard AG"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championspokebilities":{"Ruleset":["Standard"],"Bans":["AG","Uber","Moody","Damp Rock","King's Rock","Light Clay","Quick Claw","Baton Pass","Last Respects","Shed Tail","Arceus","Annihilape","Archaludon","Basculegion","Basculegion-F","Baxcalibur","Braviary-Hisui","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Conkeldurr","Deoxys-Normal","Deoxys-Attack","Dialga","Dialga-Origin","Espathra","Eternatus","Excadrill","Flutter Mane","Giratina","Giratina-Origin","Gouging Fire","Groudon","Ho-Oh","Iron Bundle","Kingambit","Koraidon","Kyogre","Kyurem-Black","Kyurem-White","Landorus-Incarnate","Lugia","Lunala","Magearna","Miraidon","Mewtwo","Necrozma-Dusk-Mane","Necrozma-Dawn-Wings","Ogerpon-Hearthflame","Palafin","Palkia","Palkia-Origin","Porygon-Z","Rayquaza","Regieleki","Reshiram","Roaring Moon","Shaymin-Sky","Sneasler","Solgaleo","Spectrier","Terapagos","Ursaluna-Bloodmoon","Urshifu-Single-Strike","Urshifu-Rapid-Strike","Volcarona","Zacian","Zacian-Crowned","Zamazenta-Crowned","Zekrom","Arena Trap","Shadow Tag","Icy Rock","Razor Fang","Smooth Rock"],"Unbans":[],"Restricted":[]},"gen9championssharedpower":{"Ruleset":["Standard OMs"],"Bans":["Arceus","Calyrex-Ice","Calyrex-Shadow","Chi-Yu","Chien-Pao","Conkeldurr","Deoxys-Attack","Eternatus","Greninja","Kingambit","Kyogre","Kyurem-Black","Kyurem-White","Koraidon","Lunala","Magearna","Mewtwo","Miraidon","Necrozma-Dawn-Wings","Necrozma-Dusk-Mane","Ogerpon-Hearthflame","Palafin","Rayquaza","Regieleki","Reshiram","Rillaboom","Scizor","Shaymin-Sky","Spectrier","Sneasler","Zacian","Zacian-Crowned","Zamazenta","Zamazenta-Crowned","Zekrom","Arena Trap","Moody","Neutralizing Gas","Shadow Tag","Speed Boost","Stench","Sturdy","Swift Swim","King's Rock","Leppa Berry","Razor Fang","Starf Berry","Baton Pass","Extreme Speed","Last Respects"],"Unbans":["Arceus-Bug","Arceus-Dragon","Arceus-Fire","Arceus-Ice"],"Restricted":["Armor Tail","Chlorophyll","Comatose","Contrary","Dazzling","Fur Coat","Gale Wings","Good as Gold","Huge Power","Ice Scales","Illusion","Imposter","Magic Bounce","Magic Guard","Magnet Pull","Mold Breaker","Multiscale","Poison Heal","Prankster","Protosynthesis","Psychic Surge","Pure Power","Quark Drive","Queenly Majesty","Quick Draw","Quick Feet","Regenerator","Sand Rush","Simple","Slush Rush","Stakeout","Stamina","Surge Surfer","Technician","Tinted Lens","Triage","Unaware","Unburden","Water Bubble"]},"gen9championsnationaldexalmostanyability":{"Ruleset":["[Gen 9 Champions] Almost Any Ability","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexbalancedhackmons":{"Ruleset":["[Gen 9 Champions] Balanced Hackmons","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexgodlygift":{"Ruleset":["[Gen 9 Champions] Godly Gift","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexmixandmega":{"Ruleset":["[Gen 9 Champions] Mix and Mega","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexstabmons":{"Ruleset":["[Gen 9 Champions] STABmons","!STABmons Move Legality","OM Unobtainable Moves","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexpokebilities":{"Ruleset":["[Gen 9 Champions] Pokebilities","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldexsharedpower":{"Ruleset":["[Gen 9 Champions] Shared Power","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"gen9championsnationaldextypecycle":{"Ruleset":["[Gen 9 Champions] Type Cycle","NatDex Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"standardag":{"Ruleset":["Obtainable","Team Preview","HP Percentage Mod","Cancel Mod","Endless Battle Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"standard":{"Ruleset":["Standard AG","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Items Clause","Evasion Moves Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"standardnext":{"Ruleset":["+Unreleased","Sleep Clause Mod","Species Clause","Nickname Clause","OHKO Clause","HP Percentage Mod","Cancel Mod"],"Bans":["Soul Dew"],"Unbans":[],"Restricted":[]},"flatrules":{"Ruleset":["Obtainable","Team Preview","Species Clause","Nickname Clause","Item Clause = 1","Adjust Level Down = 50","Picked Team Size = Auto","Cancel Mod"],"Bans":["Mythical","Restricted Legendary","Greninja-Bond"],"Unbans":[],"Restricted":[]},"limittworestricted":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"limitonerestricted":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"standarddoubles":{"Ruleset":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Gravity Sleep Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"standardoms":{"Ruleset":["Standard AG","Species Clause","Nickname Clause","OHKO Clause","Evasion Moves Clause","Overflow Stat Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"standardnatdex":{"Ruleset":["Standard AG","NatDex Mod","Species Clause","Nickname Clause","OHKO Clause","Evasion Clause","Sleep Clause Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"natdexmod":{"Ruleset":["+Unobtainable","+Past","Sketch Post-Gen 7 Moves"],"Bans":[],"Unbans":[],"Restricted":[]},"standarddraft":{"Ruleset":["Obtainable","Nickname Clause","Beat Up Nicknames Mod","+Unreleased","+CAP","Sketch Post-Gen 7 Moves","Team Preview","Sleep Clause Mod","OHKO Clause","Evasion Clause","Endless Battle Clause","HP Percentage Mod","Cancel Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"obtainable":{"Ruleset":["Obtainable Moves","Obtainable Abilities","Obtainable Formes","EV Limit = Auto","Obtainable Misc"],"Bans":["Unreleased","Unobtainable","Nonexistent"],"Unbans":[],"Restricted":[]},"obtainablemoves":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"obtainableabilities":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"obtainableformes":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"obtainablemisc":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"hoennpokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sinnohpokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"oldunovapokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"newunovapokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"kalospokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"oldalolapokedex":{"Ruleset":[],"Bans":["Pikachu-Partner","Marowak-Alola-Totem","Ribombee-Totem","Araquanid-Totem","Togedemaru-Totem","Rockruff-Dusk","Lycanroc-Dusk","Necrozma-Dusk-Mane","Necrozma-Dawn-Wings"],"Unbans":[],"Restricted":[]},"newalolapokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"galarpokedex":{"Ruleset":[],"Bans":["Raichu-Alola","Weezing-Base"],"Unbans":[],"Restricted":[]},"isleofarmorpokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"crowntundrapokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"galarexpansionpokedex":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"paldeapokedex":{"Ruleset":[],"Bans":["Arcanine-Hisui","Avalugg-Hisui","Basculin-White-Striped","Braviary-Hisui","Diglett-Alola","Dugtrio-Alola","Electrode-Hisui","Gimmighoul-Roaming","Goodra-Hisui","Grimer-Alola","Growlithe-Hisui","Lilligant-Hisui","Meowth-Alola","Meowth-Galar","Muk-Alola","Persian-Alola","Qwilfish-Hisui","Raichu-Alola","Sliggoo-Hisui","Slowbro-Galar","Slowking-Galar","Slowpoke-Galar","Sneasel-Hisui","Voltorb-Hisui","Tauros-Base","Wooper-Base","Zorua-Hisui","Zoroark-Hisui"],"Unbans":[],"Restricted":[]},"kitakamipokedex":{"Ruleset":[],"Bans":["Wooper-Paldea","Raichu-Alola","Vulpix-Alola","Ninetales-Alola","Growlithe-Hisui","Arcanine-Hisui","Geodude-Alola","Graveler-Alola","Golem-Alola","Sandshrew-Alola","Sandslash-Alola","Weezing-Galar","Sneasel-Hisui","Sliggoo-Hisui","Goodra-Hisui","Basculin-Red-Striped","Basculin-Blue-Striped","Ursaluna-Base"],"Unbans":[],"Restricted":[]},"blueberrypokedex":{"Ruleset":[],"Bans":["Diglett-Base","Dugtrio-Base","Grimer-Base","Muk-Base","Slowpoke-Base","Slowbro-Base","Slowking-Base","Geodude-Base","Graveler-Base","Golem-Base","Qwilfish-Base","Sandshrew-Base","Sandslash-Base","Vulpix-Base","Ninetales-Base","Typhlosion-Hisui","Samurott-Hisui","Greninja-Bond","Decidueye-Hisui"],"Unbans":[],"Restricted":[]},"potd":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forcemonotype":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forcemonocolor":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forceteratype":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forceselect":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"evlimits":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"teampreview":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"teratypepreview":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"onevsone":{"Ruleset":["Picked Team Size = 1"],"Bans":[],"Unbans":[],"Restricted":[]},"twovstwo":{"Ruleset":["Picked Team Size = 2"],"Bans":[],"Unbans":[],"Restricted":[]},"littlecup":{"Ruleset":["Max Level = 5"],"Bans":[],"Unbans":[],"Restricted":[]},"timerstarting":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"dctimer":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"dctimerbank":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timergrace":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timeraddperturn":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timermaxperturn":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timermaxfirstturn":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timeoutautochoose":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"timeraccelerate":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"blitz":{"Ruleset":["Timer Starting = 15","Timer Grace = 30","Timer Add Per Turn = 5","Timer Max Per Turn = 15","Timer Max First Turn = 40"],"Bans":[],"Unbans":[],"Restricted":[]},"vgctimer":{"Ruleset":["Timer Starting = 420","Timer Grace = 90","Timer Add Per Turn = 0","Timer Max Per Turn = 55","Timer Max First Turn = 90","Timeout Auto Choose","DC Timer Bank"],"Bans":[],"Unbans":[],"Restricted":[]},"speciesclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"nicknameclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"beatupnicknamesmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"itemclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"abilityclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"ohkoclause":{"Ruleset":[],"Bans":["Fissure","Guillotine","Horn Drill","Sheer Cold"],"Unbans":[],"Restricted":[]},"evasionclause":{"Ruleset":["Evasion Abilities Clause","Evasion Items Clause","Evasion Moves Clause"],"Bans":[],"Unbans":[],"Restricted":[]},"evasionabilitiesclause":{"Ruleset":[],"Bans":["Sand Veil","Snow Cloak"],"Unbans":[],"Restricted":[]},"evasionitemsclause":{"Ruleset":[],"Bans":["Bright Powder","Lax Incense"],"Unbans":[],"Restricted":[]},"evasionmovesclause":{"Ruleset":[],"Bans":["Acupressure","Minimize","Double Team"],"Unbans":[],"Restricted":[]},"accuracymovesclause":{"Ruleset":[],"Bans":["Flash","Kinesis","Leaf Tornado","Mirror Shot","Mud Bomb","Mud-Slap","Muddy Water","Night Daze","Octazooka","Sand Attack","Smokescreen"],"Unbans":[],"Restricted":[]},"accuracytrapclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sleepmovesclause":{"Ruleset":[],"Bans":["Dark Void","Grass Whistle","Hypnosis","Lovely Kiss","Sing","Sleep Powder","Spore","Yawn"],"Unbans":[],"Restricted":[]},"gravitysleepclause":{"Ruleset":[],"Bans":["Gravity ++ Dark Void","Gravity ++ Grass Whistle","Gravity ++ Hypnosis","Gravity ++ Lovely Kiss","Gravity ++ Sing","Gravity ++ Sleep Powder"],"Unbans":[],"Restricted":[]},"endlessbattleclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"drypassclause":{"Ruleset":["Baton Pass Stat Clause","Baton Pass Stat Trap Clause"],"Bans":["Baton Pass + Substitute","Baton Pass + Ingrain","Baton Pass + Aqua Ring","Baton Pass + Block","Baton Pass + Mean Look","Baton Pass + Spider Web","Baton Pass + Jaw Lock"],"Unbans":[],"Restricted":[]},"batonpassclause":{"Ruleset":[],"Bans":["Baton Pass > 1"],"Unbans":[],"Restricted":[]},"onebatonpassclause":{"Ruleset":[],"Bans":["Baton Pass > 1"],"Unbans":[],"Restricted":[]},"oneboostpasserclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"batonpassstatclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"speedpassclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"batonpasstrapclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"batonpassstattrapclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"cfzclause":{"Ruleset":[],"Bans":["10,000,000 Volt Thunderbolt","Acid Downpour","All-Out Pummeling","Black Hole Eclipse","Bloom Doom","Breakneck Blitz","Catastropika","Clangorous Soulblaze","Continental Crush","Corkscrew Crash","Devastating Drake","Extreme Evoboost","Genesis Supernova","Gigavolt Havoc","Guardian of Alola","Hydro Vortex","Inferno Overdrive","Let's Snuggle Forever","Light That Burns the Sky","Malicious Moonsault","Menacing Moonraze Maelstrom","Never-Ending Nightmare","Oceanic Operetta","Pulverizing Pancake","Savage Spin-Out","Searing Sunraze Smash","Shattered Psyche","Sinister Arrow Raid","Soul-Stealing 7-Star Strike","Splintered Stormshards","Stoked Sparksurfer","Subzero Slammer","Supersonic Skystrike","Tectonic Rage","Twinkle Tackle"],"Unbans":[],"Restricted":[]},"zmoveclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"notfullyevolved":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"hppercentagemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"exacthpmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"cancelmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sleepclausemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"stadiumsleepclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"switchpriorityclausemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"desyncclausemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"deoxyscamouflageclausemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"freezeclausemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"nofreezemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sametypeclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"enforcesameteratype":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"samecolorclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sameletterclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"megarayquazaclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"terapagosterastallizationclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"dynamaxclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"terastalclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"fullarceusclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"inversemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"minsourcegen":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"omunobtainablemoves":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"stabmonsmovelegality":{"Ruleset":["OM Unobtainable Moves"],"Bans":[],"Unbans":[],"Restricted":[]},"alphabetcupmovelegality":{"Ruleset":["OM Unobtainable Moves"],"Bans":[],"Unbans":[],"Restricted":[]},"sketchmonsmovelegality":{"Ruleset":["OM Unobtainable Moves"],"Bans":[],"Unbans":[],"Restricted":[]},"camomonsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"allowtradeback":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"lgpenormalrules":{"Ruleset":["Adjust Level = 50"],"Bans":[],"Unbans":[],"Restricted":[]},"nfeclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"gemsclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"sketchpostgen7moves":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"mimicglitchclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"pomegglitchclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"overflowstatmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"formeclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"350cupmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"flippedmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"scalemonsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"teamtypepreview":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"openteamsheets":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forceopenteamsheets":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"aaarestrictedabilities":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"eventmovesclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"pickedteamsize":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"minteamsize":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"evlimit":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"maxteamsize":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"maxmovecount":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"maxtotallevel":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"minlevel":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"maxlevel":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"defaultlevel":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"adjustlevel":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"adjustleveldown":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"stadiumitemsclause":{"Ruleset":[],"Bans":["Fast Ball","Friend Ball","Great Ball","Heavy Ball","Level Ball","Love Ball","Lure Ball","Master Ball","Moon Ball","Park Ball","Poke Ball","Safari Ball","Ultra Ball","Fire Stone","Leaf Stone","Moon Stone","Sun Stone","Thunder Stone","Upgrade","Water Stone","Mail"],"Unbans":[],"Restricted":[]},"nc2000movelegality":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"aptclause":{"Ruleset":[],"Bans":["Agility + Wrap","Agility + Fire Spin","Agility + Bind","Agility + Clamp"],"Unbans":[],"Restricted":[]},"nc1997movelegality":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"stadiumpokecuprentals":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"noswitching":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"guaranteedsecondarymod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"chimera1v1rule":{"Ruleset":["Team Preview","Picked Team Size = 6"],"Bans":[],"Unbans":[],"Restricted":[]},"bonustypemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"firstbloodrule":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"tiershiftmod":{"Ruleset":["Overflow Stat Mod"],"Bans":[],"Unbans":[],"Restricted":[]},"revelationmonsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"reevolutionmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"brokenrecordmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"forceofthefallenmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"categoryswapmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"godlygiftmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"voltturnmayhemmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"convergencelegality":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"hackmonsformelegality":{"Ruleset":[],"Bans":["CAP","Future"],"Unbans":[],"Restricted":[]},"speciesrevealclause":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"franticfusionsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"proteanpalacemod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"bestof":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"illusionlevelmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"allowedpokemoves":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"uniquepokemoves":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"ferventimpersonationmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"twisteddimensionmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"mixandmegaoldaggronite":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"badnboostedmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"datapreview":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"rebalancelevels":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"typecyclesteps":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"godlygiftchampionsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]},"mixandmegachampionsmod":{"Ruleset":[],"Bans":[],"Unbans":[],"Restricted":[]}};
    function inferredTierBans(id) {
        if(NATIVE_FORMAT_RULE_FALLBACKS[id])return parseBanSections(NATIVE_FORMAT_RULE_FALLBACKS[id]);
        const bans = emptyBanSections();
        const genMatch = String(id).match(/^gen(\d+)/);
        if (!genMatch || /nationaldex|natdex/.test(id)) return bans;
        const tier = id.slice(genMatch[0].length);
        const index = STANDARD_TIER_ORDER.indexOf(tier);
        if (index > 0) for (const bannedTier of STANDARD_TIER_ORDER.slice(0, index)) bans.tiers.add(bannedTier);
        return bans;
    }

    // Keep explicit custom rules usable while the format details are loading.
    function requestGenericBanlist(id) {
        let entry = genericBanlists.get(id);
        if (!entry) {
            // The inferred bans are a temporary UI hint, not a complete RuleTable.
            // Convergence must NOT treat this as verified donor legality.
            entry = {loaded: true, verified: !!NATIVE_FORMAT_RULE_FALLBACKS[id] && window.BattleFormats?.[id]?.section !== 'Custom Metagames', silent: false, bans: inferredTierBans(id)};
            genericBanlists.set(id, entry);
        }
        // A request sent before the socket was ready must not disable bans
        // for the rest of the page session. Retry at most three times.
        const canRetry=!entry.sentAt||Date.now()-entry.sentAt>=SILENT_BANLIST_TIMEOUT;
        if ((NATIVE_FORMAT_RULE_FALLBACKS[id] || window.BattleFormats?.[id]?.section === 'Custom Metagames') && canRetry && !entry.verified && (entry.attempts||0)<3 && window.app?.send) {
            entry.attempts=(entry.attempts||0)+1;
            patchServerReceive();
            entry.sentAt = Date.now();
            entry.silent = true;
            app.send('/formathelp ' + id);
        }
        return entry;
    }

    // PMs created by /formathelp and /tier have no request ID. Match their
    // headings against *outstanding* script requests, never against old cache
    // entries: otherwise users' own /tier replies can disappear.
    const SILENT_BANLIST_TIMEOUT = 30000;
    const pendingGenericEntries = () => [...genericBanlists.entries()].filter(([, entry]) =>
        entry.silent && entry.sentAt && Date.now() - entry.sentAt < SILENT_BANLIST_TIMEOUT);
    const namedRequestPending = (key) => {
        const entry = BL[key];
        return !!entry?.silent && !!entry.sentAt && Date.now() - entry.sentAt < SILENT_BANLIST_TIMEOUT;
    };

    function cacheGenericBanlistReply(formatId, html) {
        cacheSmogonPageReply(formatId, html);
        const sections = parseFormatSectionTokens(html, null);
        if (!sections || !Object.keys(sections).length) return false;
        const entry = genericBanlists.get(formatId) || {loaded: false, verified: false};
        entry.bans = parseBanSections(sections);
        formatDataRevision++;
        for (const tier of inferredTierBans(formatId).tiers) entry.bans.tiers.add(tier);
        entry.merged = null;
        entry.loaded = true;
        entry.verified = true;
        entry.silent = false;
        genericBanlists.set(formatId, entry);
        overflowRuleCache.clear();
        challengeEditorProfiles.clear();
        convergenceIndexCache.clear();
        convergenceMoveCache.clear();
        const room = getTeambuilderRoom();
        const engine = room?.search?.engine;
        const activeFormat=room?.curTeam?.format||'',activeId=genericBanFormatId(activeFormat);
        const dependencies=[...(genericBanlists.get(activeId)?.bans?.ruleset||[]),...formatRuleTokens(activeFormat).filter(op=>op.kind==='rule').map(op=>op.name)];
        const affectsActive=activeId===formatId||dependencies.some(rule=>fmtId(rule)===formatId);
        if(affectsActive)for (const search of [engine?.typedSearch, engine?.moveSearch, engine?.abilitySearch]) {
            if (search) clearSearchCache(search);
        }
        if (engine&&affectsActive) {
            refreshSearch(room, {clearBase: true});

        }
        if (affectsActive && room?.curSet && getActiveMods(room).includes(MOD.GODLY_GIFT)) {
            try { room.updateStatForm?.(); room.updateStatGraph?.(); } catch (e) { /* not on screen */ }
        }
        return true;
    }

    function finishGenericBanlistReply(formatId, html) {
        const entry = genericBanlists.get(formatId);
        if (!entry?.silent) return false;
        // Unrecognized responses still belong to the script, but they must
        // not incorrectly mark a placeholder banlist as server-verified.
        if (!cacheGenericBanlistReply(formatId, html)) entry.silent = false;
        return true;
    }

    // /formathelp can also be shown in room chat as |c|~|/raw, as in the
    // user's Alphabet Cup log. Learn its rules without removing that message
    // or creating a hidden /formathelp request. Only accept the exact active
    // format title; never import unrelated room chatter into the team rules.
    function observePublicFormatHelp(packet) {
        if (typeof packet !== 'string' || !packet.includes('/raw')) return;
        const active = getActiveTeambuilderRoom()?.curTeam?.format;
        const id = fmtId(String(active || '').split('@@@')[0]);
        if (!id) return;
        for (const line of packet.split('\n')) {
            const match = /^(?:\|c\|~\|\/raw |\|raw\|)(<div[\s\S]*)/.exec(line);
            if (!match) continue;
            const html = match[1];
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const title = doc.querySelector('h2')?.textContent || '';
            if (fmtId(title) !== id) continue;
            cacheGenericBanlistReply(id, html);
        }
    }

    function handleGenericBanlistRaw(html) {
        if (!html) return false;
        const waiting = pendingGenericEntries();
        if (!waiting.length) return false;
        const title = new DOMParser().parseFromString(html, 'text/html').querySelector('h2')?.textContent || '';
        const normFmt = (id) => id.replace(/natdex/g, 'nationaldex');
        const titleId = normFmt(fmtId(title));
        let formatId = titleId ? waiting.find(([id]) => normFmt(id) === titleId)?.[0] : null;
        if(!formatId&&titleId)formatId=waiting.find(([id])=>{const name=fmtId(window.BattleFormats?.[id]?.name);return name&&normFmt(name)===titleId;})?.[0];
        if (!formatId && waiting.length === 1 && !titleId && /<table\b/i.test(html)) {
            // /formathelp may reply with a table when its search finds many
            // matches, rather than a single format's <h2> heading.
            formatId = waiting[0][0];
        }
        return formatId ? finishGenericBanlistReply(formatId, html) : false;
    }

    // First native ability (any slot) of `sp` that the format bans, else null.
    function nativeBannedAbility(bans, sp) {
        if ((!bans?.abilities?.size&&!bans?.tags?.has('allabilities')) || !sp?.abilities) return null;
        if(sp.abilities.S&&!categoryBanned(bans,'abilities',toID(sp.abilities.S)))return null;
        for (const [slot,name] of Object.entries(sp.abilities)) {
            if(slot==='S'||slot==='H'&&sp.unreleasedHidden)continue;
            const id = toID(name);
            if (id && categoryBanned(bans,'abilities',id)) return name;
        }
        return null;
    }

    // First banned ability combination ("Regenerator + Wimp Out") among a PokÃ©mon's native abilities.
    function nativeBannedCombo(bans, sp) {
        if (!bans?.abilityCombos?.size || !sp?.abilities) return null;
        if(sp.abilities.S&&!categoryBanned(bans,'abilities',toID(sp.abilities.S)))return null;
        const ids = new Set(Object.entries(sp.abilities).filter(([slot])=>slot!=='S'&&(slot!=='H'||!sp.unreleasedHidden)).map(([,n]) => toID(n)).filter(Boolean));
        for (const combo of bans.abilityCombos) {
            if (combo.split('+').every((id) => ids.has(id))) {
                return combo.split('+').map((id) => Dex.abilities.get(id)?.name || id).join(' + ');
            }
        }
        return null;
    }

    // Is `abilityId` banned for this PokÃ©mon? (the ability itself, or, in PokÃ©bilities, a banned
    // combination with one of its native abilities, since they're all active at once.)
    function abilityBanned(bans, abilityId, nativeIds, pokebilities) {
        if (!bans) return false;
        if (categoryBanned(bans,'abilities',abilityId)) return true;
        return !!pokebilities && !!bans.abilityCombos?.size &&
            nativeIds.some((n) => n !== abilityId && bans.abilityCombos.has(comboKey([abilityId, n])));
    }

    function isRestrictedInFormat(search, species) {
        const banFormat =
              getActiveTeambuilderRoom()?.curTeam?.format || search.format;
        const bans = getMergedBansForFormat(banFormat);
        if (!bans?.restricted.size && !bans?.restrictedBase.size) return false;
        const baseId = toID(species.baseSpecies || species.name);
        return bans.restricted.has(species.id) || bans.restrictedBase.has(baseId);
    }
    // ---------- battle-aware commands ----------
    const battleFormatJobs = new WeakMap();
    let battleFormatQueue = Promise.resolve();
    const battleDataRequests = new Map();
    function cleanChallengeFormat(format) {
        const [base, ...parts] = String(format || '').trim().split('@@@');
        const rules = parts.join(',').split(',').map(squash).filter(rule =>
            rule && (isBanRule(rule) || fmtId(rule) !== fmtId(base)));
        return base + (rules.length ? '@@@' + rules.join(',') : '');
    }
    function battlePublicFormat(room) {
        const b = room.battle;
        const raw = b?.format?.id || b?.tier || '';
        const base = resolveFormatKey(raw, b?.gen || 9) || fmtId(raw);
        const rules = Object.keys(b?.rules || {}).filter(rule =>
            MOD_DEFINITIONS.some(d => fmtId(d.challengeRule) === fmtId(rule)));
        return cleanChallengeFormat(base + (rules.length ? '@@@' + rules.join(',') : ''));
    }
    function battleFormat(room) {
        if (room.__qolFullFormat) return Promise.resolve(room.__qolFullFormat);
        if (battleFormatJobs.has(room)) return battleFormatJobs.get(room);
        const fallback = battlePublicFormat(room);
        // fullformat is intentionally restricted by PS to battle participants.
        if (!room.request?.side || !window.app?.once) return Promise.resolve(fallback);
        const job = battleFormatQueue.catch(() => {}).then(() => new Promise(resolve => {
            let done = false;
            const finish = value => {
                if (done) return;
                done = true; clearTimeout(timer);
                window.app.off?.('response:fullformat', receive);
                const format = typeof value === 'string' && value ? cleanChallengeFormat(value) : fallback;
                if (value) room.__qolFullFormat = format;
                resolve(format);
            };
            const receive = value => finish(value);
            const timer = setTimeout(() => finish(null), 4000);
            window.app.once('response:fullformat', receive);
            window.app.send('/cmd fullformat ' + room.id);
        }));
        battleFormatQueue = job;
        battleFormatJobs.set(room, job);
        job.finally(() => battleFormatJobs.delete(room));
        return job;
    }
    function battleTargetSides(room, target = '', multiple = false) {
        const b = room.battle;
        if (!b) throw new Error('Use this command in a battle chat.');
        const sides = [...new Set(b.sides || [b.p1, b.p2, b.p3, b.p4])].filter(s => s?.name);
        const name = fmtId(smogonPageQuery(target));
        if (name) {
            const side = sides.find(s => fmtId(s.name) === name || s.sideid === name || s.id === name);
            if (!side) throw new Error('That player is not in this battle.');
            return [side];
        }
        const mine = (localBattleSession?.roomids?.includes(room.id)?(localBattleSession.localPlayerSide||'p1'):room.request?.side?.id) || sides.find(s => fmtId(s.name) === fmtId(window.app?.user?.get?.('name')))?.id;
        const own = sides.find(s => (s.sideid || s.id) === mine);
        let candidates = own ? sides.filter(s => s !== own && (!own.ally || s !== own.ally)) : [];
        if (!candidates.length && b.farSide?.name) candidates = [b.farSide];
        if (!candidates.length) throw new Error('No opponent is available yet. Specify a player name.');
        if (candidates.length > 1 && !multiple) throw new Error('There is more than one opponent. Use /stealteam playername.');
        return candidates;
    }
    function battleKnownSet(pokemon, dex, format) {
        const detail = String(pokemon.details || '').split(',')[0];
        let species = dex.species.get(detail || pokemon.speciesForme || '');
        if (!species?.exists) return null;
        // Battle-only transformations aren't selectable on ordinary teams.
        if (!/hackmons|\bbh\b/.test(searchFormatId(format)) && !formatRuleTokens(format).some(op => op.kind === 'remove' && ['obtainable','obtainableformes'].includes(op.id)) && !allowsConvergenceBattleFormes(format, getMergedBansForFormat(format)) && species.battleOnly) {
            species = dex.species.get(typeof species.battleOnly === 'string' ? species.battleOnly : species.baseSpecies);
        }
        const moves = [...new Set([...(pokemon.moves || []), ...(pokemon.moveTrack || []).map(m => m[0])]
            .filter(m => m && !m.startsWith('*') && fmtId(m) !== 'struggle'))]
            .map(m => dex.moves.get(m)).filter(m => m.exists && !m.isZ && !m.isMax).map(m => m.name).slice(0, 4);
        const set = {species: species.name, name: pokemon.name || species.name, moves,
            ability: pokemon.baseAbility || '', item: '', nature: pokemon.nature || '',
            gender: pokemon.gender || '', level: pokemon.level || 100, shiny: !!pokemon.shiny};
        // The original item, when revealed and then consumed/removed, is more
        // useful than an item received from Trick. Unknown remains blank.
        if (pokemon.prevItem && !/trick|switcheroo|bestow|pickup/i.test(pokemon.prevItemEffect || '')) set.item = pokemon.prevItem;
        else if (!/trick|switcheroo|bestow|pickup/i.test(pokemon.itemEffect || '')) set.item = pokemon.item || '';
        if (pokemon.teraType || pokemon.terastallized) set.teraType = pokemon.teraType || pokemon.terastallized;
        return set;
    }
    function battleCommandContext(room, format, pokemon = null, speciesName = '') {
        const dex = room.battle.dex || window.Dex;
        const set = pokemon ? battleKnownSet(pokemon, dex, format) : {species: speciesName, name: '', item: '', ability: '', moves: []};
        if (!set) throw new Error('The PokÃ©mon has not been revealed yet.');
        if (!pokemon && room.__qolArgumentSet) Object.assign(set, room.__qolArgumentSet);
        if (pokemon) {
            const current = pokemon.getSpeciesForme?.() || pokemon.speciesForme || set.species;
            const transformed = pokemon.__qolMnmEvolved || (/mega|primal/i.test(current) && current !== pokemon.speciesForme);
            if (modsFromFormatString(format).includes(MOD.MIX_AND_MEGA) && transformed && set.item) {
                set.species = pokemon.speciesForme;
            } else {
                set.species = current;
                if (modsFromFormatString(format).includes(MOD.MIX_AND_MEGA)) set.item = '';
            }
        }

        const side = pokemon?.side;
        const sets = side?.pokemon?.map(p => battleKnownSet(p, dex, format)).filter(Boolean) || [set];
        const index = pokemon ? side?.pokemon?.indexOf(pokemon) : 0;
        if (index >= 0) sets[index] = set;
        return {dex, set, pokemon, format, mods: room.__qolCommandMods||modsFromFormatString(format), room: {__qolIgnoreBans:!!room.__qolIgnoreBans,curTeam: {format, gen: dex.gen, dex}, curSet: set, curSetList: sets}};
    }
    function withBattleCommandContext(ctx, fn) {
        const prior = battleCommandRoom;
        battleCommandRoom = ctx.room;
        try { return fn(); } finally { battleCommandRoom = prior; }
    }
    function battleModBadge(mods) { return ''; }
    function battleStealSets(room, side, sideId, dex, format) {
        // Use the original published sheet, not mutable battle state (Trick,
        // Transform, consumed items, and unrevealed party members).
        const lines = room.battle.stepQueue || [];
        for (let i = lines.length - 1; i >= 0; i--) {
            const match = /^\|showteam\|(p[1-4])\|(.+)$/.exec(lines[i]);
            if (match?.[1] !== sideId || !window.Storage?.unpackTeam) continue;
            const sheet = window.Storage.unpackTeam(match[2]);
            if (sheet?.length) return sheet;
        }
        const requestSide = room.request?.side;
        const privateTeam = requestSide?.id === sideId && requestSide.pokemon?.length ? requestSide.pokemon : room.battle.myPokemon;
        // myPokemon belongs to the participant, even when the public viewpoint
        // is flipped. Check its identifiers before using any private data.
        if (privateTeam?.length && privateTeam.every(p => String(p.ident || '').startsWith(sideId + ':'))) {
            return privateTeam.map(p => {
                const known = {...p, name: p.name || String(p.ident).slice(4)};
                room.battle.parseDetails?.(known.name, p.ident, p.details, known);
                const set = battleKnownSet(known, dex, format);
                if (set) set.moves = (p.moves || []).map(name => dex.moves.get(name)).filter(move => move.exists).map(move => move.name);
                return set;
            }).filter(Boolean);
        }
        return side.pokemon.map(p => battleKnownSet(p, dex, format)).filter(Boolean);
    }
    async function stealBattleTeam(room, target) {
        const local=isLocalBattleRoom(room.id)&&localBattleSession?.roomids.includes(room.id)?localBattleSession:null;
        if(local)await local.serial;
        const side = battleTargetSides(room, target)[0];
        const format = await battleFormat(room);
        const dex = room.battle.dex || window.Dex;
        const sideId=side.sideid||(side===room.battle.p1?'p1':side===room.battle.p2?'p2':side.id);
        const sets = local ? local.sandbox.sides.find(team=>team.id===sideId).pokemon.map(p=>JSON.parse(JSON.stringify(p.set))) : battleStealSets(room, side, sideId, dex, format);
        if (!sets.length) throw new Error('No PokÃ©mon have been revealed for that player yet.');
        const storage = window.Storage;
        if (!storage?.packTeam || !Array.isArray(storage.teams)) throw new Error('The teambuilder is not ready yet.');
        const key = side.id;
        const stolen = room.__qolStolenTeams || (room.__qolStolenTeams = new Map());
        let team = stolen.get(key);
        const previousIndex = team ? storage.teams.indexOf(team) : -1;
        const existing = previousIndex >= 0;
        const next = {name: side.name, format, gen: room.battle.gen || 9, folder: '', team: storage.packTeam(sets), iconCache: ''};
        const previous = existing ? {...team} : null;
        if (existing) { Object.assign(team, next); storage.teams.splice(previousIndex, 1); }
        else team = next;
        storage.teams.unshift(team);
        try { storage.saveTeam ? storage.saveTeam(team) : storage.saveTeams(); }
        catch (e) {
            storage.teams.splice(storage.teams.indexOf(team), 1);
            if (existing) { Object.assign(team, previous); storage.teams.splice(previousIndex, 0, team); }
            throw e;
        }
        stolen.set(key, team);
        window.app.user?.trigger?.('saveteams');
        const builder = getTeambuilderRoom();
        if (builder?.curTeam) builder.curTeamLoc = storage.teams.indexOf(builder.curTeam);
        else builder?.update?.();
        room.add('|raw|Created team ' + smogonPageEsc(side.name) + '.');
    }
    function uncachedBattleMovePool(ctx) {
        return withBattleCommandContext(ctx, () => {
            const Search = window.BattleMoveSearch;
            if (!Search) throw new Error('Showdownâ€™s move data is not loaded yet. Open the teambuilder once and retry.');
            const search = new Search('move', ctx.format, ctx.set);
            search.dex = ctx.dex; search.species = fmtId(ctx.set.species); search.set = ctx.set;
            search.__qolNatdexMoves = isNationalDexFormat(ctx.format);
            search.__qolHackmonsMoves = ctx.mods.includes(MOD.ALL_MOVES) || /hackmons|bh$/.test(searchFormatId(ctx.format));
            return [...new Set(search.getBaseResults().filter(row => row[0] === 'move').map(row => row[1]))]
                .map(id => ctx.dex.moves.get(id)).filter(m => m?.exists);
        });
    }
    function battleMovePredicate(term, dex) {
        let raw = term.trim().toLowerCase();
        const exclude = raw.startsWith('!');
        if (exclude) raw = raw.slice(1).trim();
        const choices = raw.split('|').map(s => s.trim());
        const tests = choices.map(value => {
            const id = fmtId(value.replace(/ type$/, ''));
            if (['physical', 'special', 'status'].includes(id)) return m => m.category.toLowerCase() === id;
            if (window.BattleTypeChart && Object.keys(window.BattleTypeChart).some(t => fmtId(t) === id)) return m => fmtId(m.type) === id;
            const number = /^(bp|basepower|power|accuracy|acc|pp|priority|gen)\s*(<=|>=|=|<|>)\s*(-?\d+)$/.exec(value.replace(/base power/, 'basepower'));
            if (number) return m => {
                const key = {bp: 'basePower', basepower: 'basePower', power: 'basePower', acc: 'accuracy'}[number[1]] || number[1];
                const a = m[key] === true ? 100 : m[key], b = Number(number[3]);
                return ({'<': a < b, '>': a > b, '=': a === b, '<=': a <= b, '>=': a >= b})[number[2]];
            };
            if (['contact','sound','punch','bite','pulse','slicing','bullet','wind','powder','protect','reflectable','snatch','mirror','defrost','gravity','distance','heal','bypasssub'].includes(id)) return m => !!m.flags?.[id];
            if (id === 'recovery') return m => !!m.heal || !!m.drain;
            if (id === 'priority') return m => m.priority > 0;
            if (id === 'all' || id === 'natdex') return () => true;
            const move = dex.moves.get(value);
            if (move.exists) return m => m.id === move.id;
            throw new Error('Unsupported move-search filter in the local OM search: ' + term + '. Use an explicit mod=genN for native search syntax.');
        });
        return m => exclude !== tests.some(test => test(m));
    }
    async function runBattleMoves(room, argument, cmd) {
        const parts = argument.split(',').map(s => s.trim()).filter(Boolean);
        const dex = room.battle.dex || window.Dex;
        let speciesIndex = parts.findIndex(p => dex.species.get(p).exists);
        if (speciesIndex < 0 && parts.length === 1 && !Object.keys(window.BattleTypeChart||{}).some(t=>fmtId(t)===fmtId(parts[0])) && !/^(physical|special|status|all)$/i.test(parts[0])) {
            parts[0] = resolveBattleSpecies(dex, parts[0]).name; speciesIndex = 0;
        }
        if (speciesIndex < 0) return false;
        const species = dex.species.get(parts.splice(speciesIndex, 1)[0]);
        const format = await battleFormat(room);
        const ctx = battleCommandContext(room, format, null, species.name);
        if (cmd === 'nms' || parts.some(p => fmtId(p) === 'natdex')) ctx.format += (ctx.format.includes('@@@') ? ',' : '@@@') + 'NatDex Mod';
        ctx.room.curTeam.format = ctx.format;
        // Wait for the same authoritative banlist used by the teambuilder.
        if (ctx.mods.includes(MOD.CONVERGENCE) && !room.__qolIgnoreBans) {
            const base = fmtId(format.split('@@@')[0]);
            await waitForFormatDependencies(format,dex);
            if (!genericBanlists.get(base)?.verified) throw new Error('The battle formatâ€™s banlist has not loaded. Retry shortly; donor legality is not guessed.');
        }
        const tests = parts.map(p => battleMovePredicate(p, dex));
        let moves = battleMovePool(ctx);
        moves = withBattleCommandContext(ctx, () => withMovePreviews(dex, ctx.set, ctx.mods, undefined,
            () => moves.filter(m => tests.every(test => test(dex.moves.get(m.id))))));
        moves.sort((a,b) => a.name.localeCompare(b.name));
        const mapLinks = list => list.map(m => `<a href="//dex.pokemonshowdown.com/moves/${m.id}" target="_blank" class="subtle" style="white-space:nowrap">${smogonPageEsc(m.name)}</a>`).join(', ');
        const message = '/' + cmd + ' ' + argument;
        const header = smogonPageEsc(message + ' (' + moves.length + ' results)') + battleModBadge(ctx.mods);
        const preview = moves.length > 10 ? mapLinks(moves.slice(0, 10)) + ', and ' + (moves.length - 10) + ' more. <span class="ilink">Show all</span>' : mapLinks(moves);
        const html = moves.length > 30
            ? `<details class="details"><summary><span class="gray">${header}</span><br/><span class="details-preview">${preview}</span></summary>${mapLinks(moves)}</details>`
            : `<span class="gray">Matching moves found in learnset(s) for</span> ${smogonPageEsc(species.name)}:${battleModBadge(ctx.mods)}<br />${mapLinks(moves) || 'No moves found.'}`;
        room.add('|raw|<div class="infobox">' + html + '</div>');
        return true;
    }
    function patchBattleDtHtml(html, ctx) {
        if (!ctx.dex.species.get(ctx.set.species).exists) return html;
        return renderDataPreviewCard(ctx, ctx.pokemon);
    }
    function transformBattleCommandReplies(packet) {
        if (typeof packet !== 'string' || !packet.startsWith('>')) return packet;
        const lines = packet.split('\n');
        const id = lines[0].slice(1);
        const requests = (battleDataRequests.get(id) || []).filter(r => Date.now() - r.at < 15000);
        if (!requests.length) return packet;
        let active = null;
        for (let i = 1; i < lines.length; i++) {
            const match = /^(\|c(?:\:\|\d+)?\|([^|]+)\|\/raw )([\s\S]*)$/.exec(lines[i]);
            if (!match || fmtId(match[2]) !== fmtId(window.app?.user?.get?.('name'))) continue;
            let html = match[3];
            const name = /class="col pokemonnamecol"[^>]*><a[^>]*>([^<]+)<\/a>/.exec(html)?.[1];
            if (name) {
                active = requests.find(r => fmtId(r.displaySpecies || r.ctx.set.species) === fmtId(name));
                if (!active) continue;
                html = patchBattleDtHtml(html, active.ctx);
                if (!active.details) { requests.splice(requests.indexOf(active), 1); }
            } else if (active && /<font\b/.test(html)) {
                html = html.replace(/<\/font>/, battleModBadge(active.ctx.mods) + '</font>');
                requests.splice(requests.indexOf(active), 1); active = null;
            }
            lines[i] = match[1] + html;
        }
        battleDataRequests.set(id, requests);
        return lines.join('\n');
    }
    async function runBattleData(room, cmd, argument, send) {
        const format = await battleFormat(room);
        const dex = room.battle.dex || window.Dex;
        const explicit = argument.includes(',') || /\d$/.test(cmd);
        if (explicit) { send('/' + cmd + (argument ? ' ' + argument : '')); return; }
        const facing = argument ? [] : battleTargetSides(room, '', true).flatMap(s => s.active || []).filter(Boolean);
        let resolvedArgument = argument;
        if (argument && !dex.species.get(argument).exists && !dex.moves.get(argument).exists && !dex.items.get(argument).exists && !dex.abilities.get(argument).exists) resolvedArgument = resolveBattleSpecies(dex, argument).name;
        const targets = argument ? [{name: resolvedArgument, pokemon: null}] :
            facing.map(p => ({name: p.speciesForme, pokemon: p}));
        if (!targets.length) throw new Error('No opposing PokÃ©mon are active yet. Use /dt PokÃ©mon.');
        for (const target of targets) {
            const species = dex.species.get(target.name);
            if (species.exists) {
                const ctx = battleCommandContext(room, format, null, species.name);
                const requests = (battleDataRequests.get(room.id) || []).filter(r => Date.now() - r.at < 15000 && r.ctx.format === format);
                requests.push({ctx, displaySpecies: species.name, details: /^(dt|details)$/.test(cmd), at: Date.now()});
                battleDataRequests.set(room.id, requests);
            }
            send('/' + cmd + ' ' + target.name);
        }
    }
    async function runBattleLearn(room, argument) {
        const parts = argument.split(',').map(s => s.trim()).filter(Boolean);
        const dex = room.battle.dex || window.Dex;
        const species = dex.species.get(parts.shift() || '');
        if (!species.exists || !parts.length) throw new Error('Use /learn PokÃ©mon, move, move.');
        const format = await battleFormat(room);
        const ctx = battleCommandContext(room, format, null, species.name);
        if (ctx.mods.includes(MOD.CONVERGENCE) && !room.__qolIgnoreBans) {
            const base = fmtId(format.split('@@@')[0]);
            await waitForFormatDependencies(format,dex);
            if (!genericBanlists.get(base)?.verified) throw new Error('The battle formatâ€™s banlist is still loading. Retry shortly.');
        }
        const pool = new Set(battleMovePool(ctx).map(m => m.id));
        const results = parts.map(name => {
            const move = dex.moves.get(name);
            if (!move.exists) throw new Error('Unknown move: ' + name);
            return smogonPageEsc(move.name) + ': ' + (pool.has(move.id) ? 'in this formatâ€™s movepool' : 'not in this formatâ€™s movepool');
        });
        showSmogonPageReply(room, '<strong>' + smogonPageEsc(species.name) + '</strong>' + battleModBadge(ctx.mods) + '<br />' +
            results.join('<br />') + '<br /><small>Movepool membership; use team validation to check the complete set.</small>');
    }
    async function runBattleWeakness(room, cmd, argument, send) {
        const format=room.__qolFullFormat||await battleFormat(room),dex=room.battle.dex||window.Dex;
        const species=resolveBattleSpecies(dex,argument),ctx=battleCommandContext(room,format,null,species.name);
        const types=modifiedTypes(ctx.mods,dex,ctx.set)||species.types,tcg=ctx.mods.includes(MOD.THE_CARD_GAME),chart=typeChartForMods(dex,ctx.mods);
        const inverse=fmtHas(format,'inverse')||formatRuleTokens(format).some(op=>op.kind==='rule'&&op.id==='inversemod');
        const groups=new Map();
        for(const attack of Object.keys(chart||{})){
            let multiplier=1;
            for(const rawType of types){
                const type=tcg?cardGameType(rawType):rawType,name=capitalize(attack);
                let code=chart[toID(type)]?.damageTaken?.[name]??0;
                if(tcg&&inverse&&type==='Normal'&&name==='Fighting')code=1;
                const factor=code===1?2:code===2?.5:code===3?0:1;multiplier*=inverse?(factor===0?2:1/factor):factor;
            }
            if((cmd==='resist'&&multiplier>=1)||(cmd!=='resist'&&multiplier===1))continue;
            if(!groups.has(multiplier))groups.set(multiplier,[]);groups.get(multiplier).push(capitalize(attack));
        }
        const text=[...groups].sort((a,b)=>b[0]-a[0]).map(([factor,names])=>factor+'Ã—: '+names.join(', ')).join('<br />');
        room.add('|raw|<div class="infobox"><strong>'+smogonPageEsc(species.name)+' ('+types.map(smogonPageEsc).join('/')+')</strong><br />'+text+'</div>');
    }
    function dataPreviewEnabled() {
        try { return JSON.parse(localStorage.getItem('qol-data-preview') || 'false') === true; } catch (e) { return false; }
    }
    const battlePoolCache = new WeakMap();
    function battleMovePool(ctx) {
        let cache = battlePoolCache.get(ctx.dex);
        if (!cache) battlePoolCache.set(ctx.dex, cache = new Map());
        const key = JSON.stringify([ctx.format, ctx.set, !!ctx.room.__qolIgnoreBans]);
        const bans = genericBanlists.get(fmtId(ctx.format.split('@@@')[0]))?.bans || convergenceBans;
        const prior = cache.get(key);
        if (prior && prior.bans === bans && prior.revision === formatDataRevision) return prior.moves.slice();
        const moves = withBattleCommandContext(ctx,()=>{
            const bans=getMergedBansForFormat(ctx.format);
            return uncachedBattleMovePool(ctx).filter(move=>!categoryBanned(bans,'moves',move.id));
        });
        if (cache.size > 32) cache.delete(cache.keys().next().value);
        cache.set(key, {bans, moves, revision: formatDataRevision});
        return moves.slice();
    }
    // Shared by editor format changes and battle startup. These are the same
    // cache entries consumed by legality and movepool providers, not copies.
    const preparedFormats = new Map();
    function prepareFormatDependencies(format, dex = window.Dex) {
        const key=String(format || '');
        if(!key || !dex) return null;
        let prepared=preparedFormats.get(key);
        if(!prepared) {
            prepared={format:key,mods:modsFromFormatString(key),dependencies:new Set(),base:null};
            if(preparedFormats.size>=64)preparedFormats.delete(preparedFormats.keys().next().value);
            preparedFormats.set(key,prepared);
        }
        const visit=(value,seen=new Set())=>{
            const id=fmtId(String(value).split('@@@')[0]);
            if(!id || seen.has(id))return;
            seen.add(id);prepared.dependencies.add(id);
            let entry=genericBanlists.get(id);
            if(entry?.sentAt && !entry.verified && Date.now()-entry.sentAt>=SILENT_BANLIST_TIMEOUT) {
                entry.sentAt=0;entry.silent=false;
            }
            entry=requestGenericBanlist(id);
            if(!prepared.base)prepared.base=entry;
            const explicit=String(value).split('@@@').slice(1).join(',').split(',');
            const removed=new Set(explicit.map(parseChallengeRule).filter(op=>op?.kind==='remove').map(op=>op.id));
            for(const token of [...(entry.bans?.ruleset||[]),...explicit]) {
                const op=parseChallengeRule(token);
                if(op?.kind==='rule' && !removed.has(op.id) && !RULE_CATALOG.has(op.id) && window.BattleFormats?.[op.id]) visit(op.id,seen);
            }
        };
        visit(key);
        // Populate the shared generation-aware item/move rule caches too.
        moveFormatRules(key);
        getMergedBansForFormat(key);
        prepared.ready=[...prepared.dependencies].every(id=>genericBanlists.get(id)?.verified);
        return prepared;
    }
    async function waitForFormatDependencies(format,dex) {
        let prepared=prepareFormatDependencies(format,dex);
        if(!prepared)return false;
        const waited=new Set();
        while(!prepared.ready) {
            const missing=[...prepared.dependencies].filter(id=>!genericBanlists.get(id)?.verified && !waited.has(id));
            if(!missing.length)return false;
            await Promise.all(missing.map(id=>{waited.add(id);return requestSmogonPageResources(id);}));
            prepared=prepareFormatDependencies(format,dex);
        }
        return true;
    }
    function warmBattleFormat(room,format) {
        const generation=(room.__qolWarmGeneration||0)+1;
        room.__qolWarmGeneration=generation;
        const dex=room.battle.dex||window.Dex;
        const prepared=prepareFormatDependencies(format,dex);
        if(!prepared)return;
        const warm=()=>{
            if(room.__qolWarmGeneration!==generation || window.app?.rooms?.[room.id]!==room)return;
            const plan=prepareFormatDependencies(format,dex);
            if(!plan?.ready)return;
            const sides=room.battle.sides||[room.battle.p1,room.battle.p2];
            const pokemon=sides.filter(Boolean).flatMap(side=>side.pokemon||[]).filter(p=>p.speciesForme && p.details);
            const types=new Set();
            // One group initializes the shared Convergence donor index. Reuse
            // it for remaining types rather than rebuilding a pool for every mon.
            for(const p of pokemon) {
                const ctx=battleCommandContext(room,format,p);
                const sp=dex.species.get(ctx.set.species);
                if(!sp.exists)continue;
                const typeKey=sp.types.join('/');
                if(types.has(typeKey))continue;
                types.add(typeKey);
                withBattleCommandContext(ctx,()=>{
                    if(plan.mods.includes(MOD.CONVERGENCE))getConvergenceGroup(dex,sp,format);
                });
            }
        };
        if(prepared.ready)warm();
        else waitForFormatDependencies(format,dex).then(ready=>{if(ready)warm();}).catch(error=>console.warn(LOG,'Format preload failed',error));
    }
    function primeBattleCommands() {
        for (const room of Object.values(window.app?.rooms || {})) {
            if (!room?.battle || room.__qolBattlePrimed || !room.battle.tier) continue;
            if (!dataPreviewEnabled()) continue;
            room.__qolBattlePrimed = true;
            battleFormat(room).then(format => {
                warmBattleFormat(room,format);
                if (dataPreviewEnabled()) updateBattleDataPreview(room);
            }).catch(error => { console.warn(LOG, 'Battle format preload failed', error); });
        }
    }
    // Format data stays separate from temporary battle state, but team-dependent
    // rules still need the original roster and the receiver's actual slot.
    function battleDataPreviewContext(room, format, pokemon) {
        const speciesName = String(pokemon.details || pokemon.speciesForme).split(',')[0];
        const ctx = battleCommandContext(room, format, null, speciesName);
        ctx.pokemon = pokemon;
        if (ctx.mods.some(mod => [MOD.CROSS_EVOLUTION, MOD.FRANTIC_FUSIONS, MOD.INHERITANCE].includes(mod))) {
            ctx.set.name = pokemon.name || '';
        }
        const members = pokemon.side?.pokemon;
        const index = members?.indexOf(pokemon) ?? -1;
        if (index >= 0) {
            // Unknown entries must keep their positions; filtering them out
            // would give later receivers the wrong donated stat.
            ctx.room.curSetList = members.map(member => member && battleKnownSet(member, ctx.dex, format) || {species: ''});
            if (ctx.mods.includes(MOD.GODLY_GIFT)) {
                ctx.room.__qolDataPreviewGod = findGodSet(ctx.room) || ctx.room.curSetList[0];
            }
            ctx.room.curSetList[index] = ctx.set;
        }
        return ctx;
    }

    function dataPreviewSpecies(ctx, pokemon) {
        if (ctx.commandSpecies) return ctx.commandSpecies;
        const species = ctx.dex.species.get(ctx.set.species);
        const baseStats = withBattleCommandContext(ctx, () => computeModsBaseStats(ctx.mods, ctx)) || species.baseStats;
        const types = withBattleCommandContext(ctx, () => modifiedTypes(ctx.mods, ctx.dex, ctx.set)) || species.types;
        let abilities = species.abilities;
        if (ctx.mods.includes(MOD.CROSS_EVOLUTION)) abilities = resolveCrossEvolution(ctx.dex, ctx.set)?.cross?.abilities || abilities;
        const stoneAbility = ctx.mods.includes(MOD.MIX_AND_MEGA) && mixAndMegaFutureAbility(ctx.dex, ctx.set);
        if (stoneAbility) abilities = {0: stoneAbility};
        const visible = null; // Data Preview is format data; Tera and live type changes do not alter it.
        const actualTypes = Array.isArray(visible?.[0]) ? [...new Set([...visible[0], ...(visible[1] ? [visible[1]] : [])])] : types;
        return {...species,...modifiedDimensions(ctx.mods,ctx.dex,ctx.set),baseStats,types:actualTypes,abilities,bst:sumStats(baseStats)};
    }
    function renderDataPreviewCard(ctx, pokemon, {compact = false} = {}) {
        const sp = dataPreviewSpecies(ctx, pokemon);
        const esc = smogonPageEsc;
        let html = '<li class="result"><span class="col numcol">' + 'Mod' + '</span> ' +
            `<span class="col iconcol"><psicon pokemon="${esc(sp.id)}"/></span> ` +
            `<span class="col pokemonnamecol" style="white-space:nowrap"><a href="https://dex.pokemonshowdown.com/pokemon/${esc(sp.id)}" target="_blank">${esc(sp.name)}</a></span> ` +
            '<span class="col typecol" style="width:'+Math.max(68,sp.types.length*34)+'px;white-space:nowrap">' + sp.types.map(type => `<img src="https://play.pokemonshowdown.com/sprites/types/${encodeURIComponent(type)}.png" alt="${esc(type)}" height="14" width="32">`).join('') + '</span> ';
        if (ctx.dex.gen >= 3) {
            const a = sp.abilities || {};
            html += '<span style="float:left;min-height:26px">';
            html += a[1] ? `<span class="col twoabilitycol">${esc(a[0] || '')}<br />${esc(a[1])}</span>` : `<span class="col abilitycol">${esc(a[0] || '')}</span>`;
            const hidden = [a.H, a.S && '(' + a.S + ')'].filter(Boolean);
            html += `<span class="col ${hidden.length > 1 ? 'twoabilitycol' : 'abilitycol'}${sp.unreleasedHidden ? ' unreleasedhacol' : ''}"><em>${hidden.map(esc).join('<br />')}</em></span></span>`;
        }
        html += '<span style="float:left;min-height:26px">';
        const labels = {hp:'HP',atk:'Atk',def:'Def',spa:ctx.dex.gen === 1 ? 'Spc' : 'SpA',spd:'SpD',spe:'Spe'};
        for (const stat of STATS) {
            if (ctx.dex.gen === 1 && stat === 'spd') continue;
            html += `<span class="col statcol"><em>${labels[stat]}</em><br />${sp.baseStats[stat]}</span> `;
        }
        html += `<span class="col bstcol"><em>BST<br />${sp.bst}</em></span> </span></li>`;
        if(compact)return `<div class="message"><ul class="utilichart">${html}<li style="clear:both"></li></ul></div>`;
        const kg=Number(sp.weightkg??Number(sp.weighthg||0)/10),bp=kg<10?20:kg<25?40:kg<50?60:kg<100?80:kg<200?100:120;
        const details=[['Dex#',esc(sp.num)],['Generation',esc(sp.gen)],['Height',`${esc(sp.heightm)} m`],['Weight',`${esc(kg)} kg <em>(${bp} BP)</em>`],['Color',esc(sp.color||'Unknown')],['Egg Groups',esc((sp.eggGroups||[]).join(', ')||'Unknown')]];
        const ratio=sp.genderRatio||window.BattlePokedex?.[sp.id]?.genderRatio||{M:.5,F:.5};
        details.push(['Gender',sp.gender==='N'?'Genderless':sp.gender==='M'?'Male':sp.gender==='F'?'Female':ratio?`Male: ${ratio.M*100}%, Female: ${ratio.F*100}%`:'Unknown']);
        if(sp.prevo)details.push(['Pre-Evolution',esc(ctx.dex.species.get(sp.prevo).name)]);
        details.push(sp.evos?.length?['Evolutions',sp.evos.map(id=>esc(ctx.dex.species.get(id).name)).join(', ')]:['Does Not Evolve','']);
        // Use the same small text, gray labels and separators as native /dt.
        const detailHtml=details.map(([label,value])=>`<span class="gray">${label}${value?':':''}</span>${value?' '+value:''}`).join('&nbsp;|&ThickSpace;');
        return `<div class="message"><ul class="utilichart">${html}<li style="clear:both"></li></ul><font size="1" class="qol-dt-details">${detailHtml}</font></div>`;
    }
    function previewRoomForBattle(battle) {
        return Object.values(window.app?.rooms || {}).find(room => room.battle === battle);
    }
    function updateBattleDataPreview(room, force = false, all = false) {
        if (!room?.battle) return;
        const battle = room.battle;
        const format = room.__qolFullFormat || battlePublicFormat(room);
        const state = room.__qolPreviewState || (room.__qolPreviewState = new Map());
        const sides = battleTargetSides(room, '', true);
        for (const side of sides) for (const pokemon of (all ? side.pokemon : side.active) || []) {
            if (!pokemon?.speciesForme || !pokemon.details) continue;
            try {
                const ctx = battleDataPreviewContext(room, format, pokemon);
                const sp = dataPreviewSpecies(ctx, pokemon);
                if (!sp.exists) continue;
                const signature = JSON.stringify([format, sp.id, sp.baseStats, sp.types, sp.abilities]);
                if (!force && state.get(pokemon) === signature) continue;
                state.set(pokemon, signature);
                if (typeof battle.log === 'function') battle.log(['raw', renderDataPreviewCard(ctx, pokemon, {compact:true})]);
                else room.add('|raw|' + renderDataPreviewCard(ctx, pokemon, {compact:true}));
            } catch (error) { console.warn(LOG, 'Data preview failed', error); }
        }
    }
    // /dp is a one-shot team lookup. A stable native UHTML block replaces
    // the previous result and moves the fresh cards to the bottom of the log.
    function writeCommandDataPreview(room, cards, generation) {
        if (room && generation !== room.__qolDpGeneration) return;
        const html = cards.join('');
        const log = room?.battle?.scene?.log;
        if (typeof log?.changeUhtml === 'function') {
            log.changeUhtml('qolcommanddatapreview', html, true);
            for (const parent of [log.innerElem, log.preemptElem]) {
                for (const element of parent?.children || []) {
                    if (element.classList.contains('uhtml-qolcommanddatapreview')) element.setAttribute('data-qol-chat-only', '');
                }
            }
        } else if (room?.add) {
            room.add('|uhtml|qolcommanddatapreview|' + html);
        } else {
            showSmogonPageReply(room, html);
        }
    }
    async function dataPreviewChallengeContext(room) {
        if (!room?.battle) return {battle:{dex:window.Dex}, __qolFullFormat:'gen'+(window.Dex.gen||9)+'customgame'};
        await battleFormat(room);
        let format=room.__qolFullFormat;
        if (!format) {
            // A spectator may not receive /cmd fullformat. Use the public base
            // and any explicit code it contains; do not synthesize rules from
            // battle effects, visible rule messages, saved names or builder state.
            const raw=String(room.battle.format?.id||room.battle.tier||'');
            const [base,...rules]=raw.split('@@@');
            format=(resolveFormatKey(base,room.battle.gen||9)||fmtId(base))+(rules.length?'@@@'+rules.join(','):'');
        }
        return {battle:room.battle,__qolFullFormat:cleanChallengeFormat(format)};
    }
    async function showTeamDataPreview(room, generation) {
        if (generation === undefined) generation = room.__qolDpGeneration = (room.__qolDpGeneration || 0) + 1;
        const contextRoom = await dataPreviewChallengeContext(room), format = contextRoom.__qolFullFormat;
        const cards = [];
        for (const side of battleTargetSides(room, '', true)) for (const pokemon of side.pokemon || []) {
            if (!pokemon?.speciesForme || !pokemon.details) continue;
            const ctx = battleDataPreviewContext(contextRoom, format, pokemon);
            if (dataPreviewSpecies(ctx, pokemon).exists) cards.push(renderDataPreviewCard(ctx, pokemon, {compact:true}));
        }
        if (!cards.length) throw new Error('No revealed PokÃ©mon are available to preview yet.');
        writeCommandDataPreview(room, cards, generation);
    }
    function patchDataPreview() {
        patchMethod(window.app, 'receive', '__qolBattlePreload', original => function(...args) {
            const result = original.apply(this, args);
            primeBattleCommands();
            return result;
        });
        const proto = window.BattleOptionsPopup?.prototype;
        patchMethod(proto, 'initialize', '__qolDataPreviewOption', original => function(data) {
            const result = original.call(this, data);
            const room = data.room;
            const option = '<p><label class="checkbox" title="Shows previews on this client. Shared previews require Data Preview in the challenge rules.">' +
                '<input type="checkbox" name="qoldatapreview"' + (dataPreviewEnabled() ? ' checked' : '') + '/> Data preview (local)</label></p>';
            this.$el.find('input[name=ignoreopp]').closest('p').after(option);
            this.$el.off('change.qoldp').on('change.qoldp', 'input[name=qoldatapreview]', event => {
                room.__qolDataPreview = !!event.currentTarget.checked;
                try { localStorage.setItem('qol-data-preview', JSON.stringify(room.__qolDataPreview)); } catch (e) {}
                if (room.__qolDataPreview) updateBattleDataPreview(room);
            });
            return result;
        });
        patchMethod(window.Battle?.prototype, 'run', '__qolDataPreviewEvents', original => function(line, ...args) {
            const result = original.call(this, line, ...args);
            if (typeof line !== 'string' || !/^\|(?:switch|drag|replace|detailschange|-formechange|-mega|-primal|-burst|-transform|-ability|-item|-enditem|-start|-end)\|/.test(line)) return result;
            if (/^\|-(?:mega|primal|burst)\|/.test(line)) {
                const pokemon = this.getPokemon?.(line.split('|')[2]);
                if (pokemon) pokemon.__qolMnmEvolved = true;
            }
            const room = previewRoomForBattle(this);
            if (room && dataPreviewEnabled()) updateBattleDataPreview(room);
            return result;
        });
        primeBattleCommands();
        return !!proto && !!window.Battle?.prototype?.run;
    }
    function resolveBattleSpecies(dex, text) {
        const direct = dex.species.get(text);
        if (direct.exists) return direct;
        const wanted=fmtId(text);
        if (!wanted || wanted.length < 3) throw new Error('PokÃ©mon not found: '+text);
        const distance=(a,b)=>{
            let prev=Array.from({length:b.length+1},(_,i)=>i);
            for(let i=1;i<=a.length;i++) {
                const next=[i];
                for(let j=1;j<=b.length;j++) next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
                prev=next;
            }
            return prev[b.length];
        };
        const limit=Math.min(2,Math.max(1,Math.floor(wanted.length/4)));
        let best=limit+1, matches=[];
        for(const key of Object.keys(window.BattlePokedex||{})) {
            if(Math.abs(key.length-wanted.length)>limit) continue;
            const d=distance(wanted,key);
            if(d>best) continue;
            const sp=dex.species.get(key);
            if(!sp.exists || sp.gen>dex.gen) continue;
            if(d<best) {best=d;matches=[];}
            if(d===best) matches.push(sp);
        }
        if(matches.length!==1) throw new Error(matches.length?'No exact match for '+text+'. Possible matches: '+matches.slice(0,6).map(sp=>sp.name).join(', '):'PokÃ©mon not found: '+text);
        return matches[0];
    }
    function battleQueryView(room, format, name, item = null) {
        const resolved = resolveBattleSpecies(room.battle.dex || window.Dex, name);
        name = resolved.name;
        // Command calculations are format-only. Live PokÃ©mon data belongs to
        // Data Preview and team export, never to this lookup path.
        const pokemon = null;
        const ctx = battleCommandContext(room, format, null, name);
        if (item !== null) {
            ctx.set = {...ctx.set, species:name, item};ctx.room={...ctx.room,curSet:ctx.set};ctx.hypothetical=true;
            if(!ctx.mods.includes(MOD.MIX_AND_MEGA))ctx.mods=[...ctx.mods,MOD.MIX_AND_MEGA];
            const lookup=mnmLookup(ctx.dex,ctx.set);if(!lookup?.forme)throw Error('Mega Stone/Primal Orb not found in this generation.');
            // Build the raw stone forme before ModifySpecies handlers. Never apply
            // BnB to the base and then add a stone delta to already doubled stats.
            const raw=ctx.dex.species.get(name),baseStats=withBattleCommandContext(ctx,()=>computeModsBaseStats(ctx.mods,ctx))||raw.baseStats;
            const types=withBattleCommandContext(ctx,()=>modifiedTypes(ctx.mods,ctx.dex,ctx.set))||raw.types;
            ctx.commandSpecies={...raw,...modifiedDimensions(ctx.mods,ctx.dex,ctx.set),baseStats,types,abilities:lookup.forme.formeSpecies.abilities,bst:sumStats(baseStats)};
        }
        return {ctx, species: dataPreviewSpecies(ctx, pokemon)};
    }
    async function runBattleTransform(room, command, argument) {
        // Freeze the room view first. The requested command operates on this
        // snapshot, independently of battle hook priority ordering.
        const format = room.__qolFullFormat || await battleFormat(room);
        const {ctx, species: input} = battleQueryView(room, format, argument.trim());
        if (!input.exists) throw new Error('PokÃ©mon not found.');
        let stats;
        if (['scale','scalemons'].includes(command)) {
            stats = {...input.baseStats};
            const keys = ctx.dex.gen === 1 ? ['hp','atk','def','spa','spe'] : STATS;
            const denominator = keys.reduce((sum,key)=>sum+stats[key],0)-stats.hp;
            for (const key of keys) if (key !== 'hp') stats[key] = clamp255(Math.floor(stats[key]*((ctx.dex.gen===1?500:600)-stats.hp)/denominator));
            if (ctx.dex.gen === 1) stats.spd = stats.spa;
        } else if (['flip','flipped'].includes(command)) {
            stats = ctx.dex.gen === 1 ? {hp:input.baseStats.spe,atk:input.baseStats.spa,def:input.baseStats.def,spa:input.baseStats.atk,spd:input.baseStats.atk,spe:input.baseStats.hp} : flippedModifiedStats(input,input.baseStats);
        } else if (['bnb','badnboosted'].includes(command)) stats=badNBoostedModifiedStats(input,input.baseStats);
        else if (['ts','tiershift'].includes(command)) stats=tierShiftModifiedStats(input,input.baseStats);
        else stats=threeFiftyCupModifiedStats(input,input.baseStats);
        ctx.commandSpecies={...input,baseStats:stats,bst:sumStats(stats)};
        room.add('|raw|'+renderDataPreviewCard(ctx,null));
    }
    async function runBattleMnm(room, argument) {
        const match = /^(.+?)\s*@\s*([^,]+)$/.exec(argument);
        if (!match) throw new Error('Use /mnm PokÃ©mon @ Mega Stone. An explicit generation uses the native command.');
        const format = room.__qolFullFormat || await battleFormat(room);
        const {ctx, species} = battleQueryView(room, format, match[1].trim(), match[2].trim());
        if (!species.exists) throw new Error('PokÃ©mon not found.');
        room.add('|raw|' + renderDataPreviewCard(ctx, null));
        const original = ctx.dex.species.get(ctx.set.species);
        const stone = mnmLookup(ctx.dex, ctx.set)?.forme;
        const weight = Math.max(1, (original.weighthg || 0) + (stone?.formeSpecies.weighthg || 0) - (stone?.baseSpecies.weighthg || 0));
        const height = Math.max(0.1,(original.heightm || 0) + (stone?.formeSpecies.heightm || 0) - (stone?.baseSpecies.heightm || 0));
        const bp = weight >= 2000 ? 120 : weight >= 1000 ? 100 : weight >= 500 ? 80 : weight >= 250 ? 60 : weight >= 100 ? 40 : 20;
        const details = [['Dex#',original.num],['Gen',original.gen],['Height',Number(height.toFixed(1))+' m'],['Weight',weight/10+' kg ('+bp+' BP)'],['Dex Colour',original.color],['Egg Group(s)',original.eggGroups?.join(', ')]]
            .filter(([,v])=>v !== undefined).map(([k,v])=>'<span class="gray">'+smogonPageEsc(k)+':</span> '+smogonPageEsc(v));
        room.add('|raw|<font size="1">'+details.join('&nbsp;|&ThickSpace;')+'&nbsp;|&ThickSpace;<span class="gray">Does Not Evolve</span></font>');
    }
    async function runBattleDexSearch(room, argument) {
        const format = room.__qolFullFormat || await battleFormat(room);
        const dex = room.battle.dex || window.Dex;
        let sort = null;
        const terms = argument.split(',').map(s=>s.trim()).filter(Boolean).filter(term=>{
            const hit = /^(hp|atk|def|spa|spd|spe|bst)\s+(asc|desc)$/i.exec(term);
            if (hit) {sort=hit;return false;}
            return !/^all$/i.test(term);
        });
        const statNames={hp:'hp',attack:'atk',atk:'atk',defense:'def',def:'def',specialattack:'spa',spa:'spa',specialdefense:'spd',spd:'spd',speed:'spe',spe:'spe',bst:'bst'};
        const tests=terms.map(term=>{
            const negative=term.startsWith('!');
            const alternatives=(negative?term.slice(1):term).split('|').map(s=>s.trim());
            const checks=alternatives.map(value=>{
                const numeric=/^([a-z ]+)\s*(>=|<=|>|<|=)\s*(\d+)$/i.exec(value);
                if(numeric && statNames[fmtId(numeric[1])]) return sp=>{
                    const key=statNames[fmtId(numeric[1])], a=key==='bst'?sp.bst:sp.baseStats[key], b=+numeric[3];
                    return ({'>':a>b,'<':a<b,'=':a===b,'>=':a>=b,'<=':a<=b})[numeric[2]];
                };
                const type=Object.keys(window.BattleTypeChart||{}).find(t=>fmtId(t)===fmtId(value.replace(/ type$/i,'')));
                if(type) return sp=>sp.types.some(t=>fmtId(t)===fmtId(type));
                const mon=dex.species.get(value);
                if(mon.exists) return sp=>sp.id===mon.id;
                const ability=dex.abilities.get(value);
                if(ability.exists) return sp=>Object.values(sp.abilities||{}).some(a=>fmtId(a)===ability.id);
                if(/^(nfe|fe)$/i.test(value)) return sp=>value.toLowerCase()==='nfe'?!!sp.evos?.length:!sp.evos?.length;
                const tier=/^(ag|uber|ou|uu|ru|nu|pu|zu|lc|nfe)$/i.test(value);
                if(tier) return sp=>fmtId(sp.tier)===fmtId(value);
                throw new Error('Unsupported battle /ds filter: '+value+'. Use an explicit generation for native search syntax.');
            });
            return sp=>negative !== checks.some(test=>test(sp));
        });
        const hits=[];
        for(const name of Object.keys(window.BattlePokedex||{})) {
            const base=dex.species.get(name);
            if(!base.exists || base.gen>dex.gen) continue;
            const view=battleQueryView(room,format,base.name);
            if(tests.every(test=>test(view.species))) hits.push(view);
        }
        if(sort) hits.sort((a,b)=>{
            const key=sort[1].toLowerCase(); const stat=sp=>key==='bst'?sp.bst:sp.baseStats[key];
            return (stat(a.species)-stat(b.species))*(sort[2].toLowerCase()==='asc'?1:-1);
        });
        if(hits.length===1) {room.add('|raw|'+renderDataPreviewCard(hits[0].ctx,hits[0].ctx.pokemon));return;}
        const links=list=>list.map(({species:sp})=>`<a class="subtle" style="white-space:nowrap" href="//dex.pokemonshowdown.com/pokemon/${sp.id}" target="_blank">${smogonPageEsc(sp.name)}</a>`).join(', ');
        const title=smogonPageEsc('/ds '+argument+' ('+hits.length+' results)');
        const html=hits.length>30?`<details class="details"><summary><span class="gray">${title}</span><br/><span class="details-preview">${links(hits.slice(0,10))}, and ${hits.length-10} more. <span class="ilink">Show all</span></span></summary>${links(hits)}</details>`:`<span class="gray">${title}</span><br/>${links(hits)||'No PokÃ©mon found.'}`;
        room.add('|raw|<div class="infobox">'+html+'</div>');
    }
    function nativeBattleStatcalc(target, room, user) {
		if (!target) return this.parse("/help statcalc");
		if (!this.runBroadcast()) return;

		const targets = target.split(' ');

		let lvlSet = false;
		let natureSet = false;
		let ivSet = false;
		let evSet = false;
		let baseSet = false;
		let modSet = false;
		let realSet = false;

		let pokemon;
		let useStat = '';

		let level = 100;
		let calcHP = false;
		let nature = 1.0;
		let iv = 31;
		let ev = 252;
		let baseStat = -1;
		let modifier = 0;
		let positiveMod = true;
		let realStat = 0;

		for (const arg of targets) {
			const lowercase = arg.toLowerCase();

			if (!lvlSet) {
				if (lowercase === 'lc') {
					level = 5;
					lvlSet = true;
					continue;
				} else if (lowercase === 'vgc') {
					level = 50;
					lvlSet = true;
					continue;
				} else if (lowercase.startsWith('lv') || lowercase.startsWith('level')) {
					level = parseInt(arg.replace(/\D/g, ''));
					lvlSet = true;
					if (isNaN(level)) {
						return this.sendReplyBox('Invalid value for level: ' + smogonPageEsc(arg));
					}
					if (level < 1 || level > 9999) {
						return this.sendReplyBox('Level should be between 1 and 9999.');
					}
					continue;
				}
			}

			if (!useStat) {
				switch (lowercase) {
				case 'hp':
				case 'hitpoints':
					calcHP = true;
					useStat = 'hp';
					continue;
				case 'atk':
				case 'attack':
					useStat = 'atk';
					continue;
				case 'def':
				case 'defense':
					useStat = 'def';
					continue;
				case 'spa':
					useStat = 'spa';
					continue;
				case 'spd':
				case 'sdef':
					useStat = 'spd';
					continue;
				case 'spe':
				case 'speed':
					useStat = 'spe';
					continue;
				}
			}

			if (!natureSet) {
				if (lowercase === 'boosting' || lowercase === 'positive') {
					nature = 1.1;
					natureSet = true;
					continue;
				} else if (lowercase === 'negative' || lowercase === 'inhibiting') {
					nature = 0.9;
					natureSet = true;
					continue;
				} else if (lowercase === 'neutral') {
					continue;
				}
			}

			if (!pokemon) {
				const testPoke = this.species(arg);
				if (testPoke.exists) {
					pokemon = testPoke.baseStats;
					baseSet = true;
					continue;
				}
			}

			if (!ivSet) {
				if (lowercase.endsWith('iv') || lowercase.endsWith('ivs')) {
					iv = parseInt(arg);
					ivSet = true;

					if (isNaN(iv)) {
						return this.sendReplyBox('Invalid value for IVs: ' + smogonPageEsc(arg));
					}

					continue;
				}
			}

			if (!evSet) {
				if (lowercase === 'invested' || lowercase === 'max') {
					evSet = true;
					if (lowercase === 'max' && !natureSet) {
						nature = 1.1;
						natureSet = true;
					}
				} else if (lowercase === 'uninvested') {
					ev = 0;
					evSet = true;
				} else if (lowercase.endsWith('ev') || lowercase.endsWith('evs') ||
					lowercase.endsWith('+') || lowercase.endsWith('-')) {
					ev = parseInt(arg);
					evSet = true;

					if (isNaN(ev)) {
						return this.sendReplyBox('Invalid value for EVs: ' + smogonPageEsc(arg));
					}
					if (ev > 255 || ev < 0) {
						return this.sendReplyBox('The amount of EVs should be between 0 and 255.');
					}

					if (!natureSet) {
						if (arg.includes('+')) {
							nature = 1.1;
							natureSet = true;
						} else if (arg.includes('-')) {
							nature = 0.9;
							natureSet = true;
						}
					}

					continue;
				}
			}

			if (!modSet) {
				if (['band', 'scarf', 'specs'].includes(arg)) {
					modifier = 1;
					modSet = true;
				} else if (arg.startsWith('+')) {
					modifier = parseInt(arg.charAt(1));
					modSet = true;
				} else if (arg.startsWith('-')) {
					positiveMod = false;
					modifier = parseInt(arg.charAt(1));
					modSet = true;
				}
				if (isNaN(modifier)) {
					return this.sendReplyBox('Invalid value for modifier: ' + smogonPageEsc(String(modifier)));
				}
				if (modifier > 6) {
					return this.sendReplyBox('Modifier should be a number between -6 and +6');
				}
				if (modSet) continue;
			}

			const tempStat = parseInt(arg);

			if (!realSet) {
				if (lowercase.endsWith('real')) {
					realStat = tempStat;
					realSet = true;

					if (isNaN(realStat)) {
						return this.sendReplyBox('Invalid value for target real stat: ' + smogonPageEsc(arg));
					}
					if (realStat < 0) {
						return this.sendReplyBox('The target real stat must be greater than 0.');
					}
					continue;
				}
			}

			if (!isNaN(tempStat) && !baseSet && tempStat > 0 && tempStat < 256) {
				baseStat = tempStat;
				baseSet = true;
			}
		}

		if (pokemon) {
			if (useStat) {
				baseStat = pokemon[useStat];
			} else {
				return this.sendReplyBox('No stat found.');
			}
		}

		if (realSet) {
			if (!baseSet) {
				if (calcHP) {
					baseStat = Math.ceil((100 * (realStat - 10) - level * (Math.floor(ev / 4) + iv + 100)) / (2 * level));
				} else {
					if (!positiveMod) {
						realStat *= (2 + modifier) / 2;
					} else {
						realStat *= 2 / (2 + modifier);
					}

					baseStat = Math.ceil(
						(100 * Math.ceil(realStat) - nature * (level * (Math.floor(ev / 4) + iv) + 500)) /
						(2 * level * nature)
					);
				}
				if (baseStat < 0) {
					return this.sendReplyBox('No valid value for base stat possible with given parameters.');
				}
			} else if (!evSet) {
				if (calcHP) {
					ev = Math.ceil(100 * (realStat - 10) / level - 2 * (baseStat + 50));
				} else {
					if (!positiveMod) {
						realStat *= (2 + modifier) / 2;
					} else {
						realStat *= 2 / (2 + modifier);
					}

					ev = Math.ceil(-1 * (2 * (nature * (baseStat * level + 250) - 50 * Math.ceil(realStat))) / (level * nature));
				}
				ev -= 31;
				if (ev < 0) {
					iv += ev;
					ev = 0;
				}
				ev *= 4;
				if (iv < 0 || ev > 255) {
					return this.sendReplyBox(`No valid EV/IV combination possible with given parameters. Maybe try a different nature?${ev}`);
				}
			} else {
				return this.sendReplyBox('Too many parameters given; nothing to calculate.');
			}
		} else if (baseStat < 0) {
			return this.sendReplyBox('No valid value for base stat found.');
		}

		let output;

		if (calcHP) {
			output = (((iv + (2 * baseStat) + Math.floor(ev / 4) + 100) * level) / 100) + 10;
		} else {
			output = Math.floor(nature * Math.floor((((iv + (2 * baseStat) + Math.floor(ev / 4)) * level) / 100) + 5));
			if (positiveMod) {
				output *= (2 + modifier) / 2;
			} else {
				output *= 2 / (2 + modifier);
			}
		}
		return this.sendReplyBox(`Base ${baseStat} ${calcHP ? ' HP ' : ' '}at level ${level} with ${iv} IVs, ${ev}${nature === 1.1 ? '+' : nature === 0.9 ? '-' : ''} EVs${modifier > 0 && !calcHP ? ` at ${positiveMod ? '+' : '-'}${modifier}` : ''}: <b>${Math.floor(output)}</b>.`);
    }
    const BATTLE_COMMAND_ALIASES = {
        ns:'natureswap',ce:'crossevolve',crossevo:'crossevolve',fuse:'franticfusions',reevo:'reevo',
        dsearch:'ds',nds:'ds',msearch:'ms',learnset:'learn',learnall:'learn',stats:'data',
        eff:'effectiveness',type:'effectiveness',matchup:'effectiveness',cover:'coverage',
    };
    async function runBattleAdditional(room,command,argument,send) {
        const format=room.__qolFullFormat || await battleFormat(room);
        const parts=argument.split(',').map(s=>s.trim()).filter(Boolean);
        if(command==='statcalc') {
            const handler={runBroadcast:()=>true,parse:()=>{throw new Error('Use /statcalc PokÃ©mon stat [EVs, IVs, level].');},
                sendReplyBox:html=>room.add('|raw|<div class="infobox">'+html+'</div>'),
                species:name=>{
                    const raw=(room.battle.dex||window.Dex).species.get(name);
                    return raw.exists?battleQueryView(room,format,raw.name).species:raw;
                }};
            return nativeBattleStatcalc.call(handler,argument,room,null);
        }
        if(command==='coverage') return send('/coverage '+argument);
        if(command==='effectiveness') {
            if(parts.length!==2) throw new Error('Use /eff attacking type or move, defending PokÃ©mon or type.');
            const dex=room.battle.dex||window.Dex;
            const move=dex.moves.get(parts[0]);
            const mods=modsFromFormatString(format),tcg=mods.includes(MOD.THE_CARD_GAME),chartData=typeChartForMods(dex,mods);
            const rawAttack=move.exists?move.type:Object.keys(window.BattleTypeChart||{}).find(t=>fmtId(t)===fmtId(parts[0]));
            const attack=tcg?cardGameType(capitalize(rawAttack||'')):rawAttack;
            const defender=dex.species.get(parts[1]);
            const rawTypes=defender.exists?battleQueryView(room,format,defender.name).species.types:parts[1].split('/').map(t=>Object.keys(window.BattleTypeChart||{}).find(key=>fmtId(key)===fmtId(t)));
            const types=[...new Set(rawTypes.map(t=>t?(tcg?cardGameType(capitalize(t)):capitalize(t)):t))];
            if(!attack || types.some(t=>!t)) throw new Error('Unknown attacking or defending type.');
            const inverse=formatRuleTokens(format).some(op=>op.kind==='rule'&&op.id==='inversemod');
            let multiplier=1;
            for(const type of types) {
                const entry=dex.types?.get?.(type);
                const chart=tcg?chartData?.[toID(type)]?.damageTaken:entry?.damageTaken||window.BattleTypeChart?.[toID(type)]?.damageTaken;
                if(!chart) throw new Error('Type data is not loaded.');
                let code=chart[attack];
                if(tcg&&inverse&&type==='Normal'&&attack==='Fighting')code=1;
                let factor=code===1?2:code===2?0.5:code===3?0:1;
                if(move.id==='freezedry' && type==='Water')factor=2;
                if(move.id==='thousandarrows' && type===(tcg?'Normal':'Flying'))factor=1;
                if(inverse)factor=factor===0?2:1/factor;
                multiplier*=factor;
                if(move.id==='flyingpress') {
                    const flying=chart[tcg?'Normal':'Flying'];
                    let f=flying===1?2:flying===2?0.5:flying===3?0:1;
                    if(inverse)f=f===0?2:1/f;
                    multiplier*=f;
                }
            }
            return room.add('|raw|<div class="infobox">'+smogonPageEsc(parts[0])+' is <strong>'+multiplier+'Ã—</strong> effective against '+smogonPageEsc(parts[1])+' ('+types.map(smogonPageEsc).join('/')+').</div>');
        }
        let name=parts[0],nature;
        if(command==='natureswap') {
            if(parts.length!==2) throw new Error('Use /ns nature, PokÃ©mon.');
            const names=window.BattleNatures||{};
            const key=Object.keys(names).find(n=>fmtId(n)===fmtId(parts[0]));
            nature=names[key];name=parts[1];
            if(!nature || room.battle.gen<3) throw new Error('Nature not found in this generation.');
        }
        if(!name) throw new Error('Specify a PokÃ©mon.');
        const {ctx,species:input}=battleQueryView(room,format,name);
        let stats={...input.baseStats},types=input.types.slice(),abilities=input.abilities;
        if(command==='natureswap') {
            if(nature.plus && nature.minus) [stats[nature.plus],stats[nature.minus]]=[stats[nature.minus],stats[nature.plus]];
        } else if(command==='franticfusions') {
            const donor=parts[1]?battleQueryView(room,format,parts[1]).species:null;
            if(donor?.id===input.id) throw new Error('PokÃ©mon cannot fuse with themselves.');
            for(const stat of STATS) if(stat!=='hp') stats[stat]=donor?clamp255(stats[stat]+Math.floor(donor.baseStats[stat]/4)):Math.floor(stats[stat]/4);
            if(!donor) stats.hp=0;
            const names=[...new Set([...Object.values(abilities||{}),...Object.values(donor?.abilities||{})])];
            abilities={0:names.slice(0,Math.ceil(names.length/2)).join(' / '),1:names.slice(Math.ceil(names.length/2)).join(' / ')};
        } else if(command==='crossevolve') {
            if(parts.length!==2) throw new Error('Use /ce base PokÃ©mon, evolved PokÃ©mon.');
            const donor=battleQueryView(room,format,parts[1]).species;
            if(!input.evos?.length || !donor.prevo) throw new Error('The base must evolve and the donor must have a pre-evolution.');
            const pre=battleQueryView(room,format,donor.prevo).species;
            const stage=sp=>{let n=1;while(sp.prevo && n<4){n++;sp=ctx.dex.species.get(sp.prevo);}return n;};
            if(stage(input)+1!==stage(donor)) throw new Error('Cross evolution must follow evolutionary stages.');
            for(const stat of STATS) stats[stat]=clamp255(stats[stat]+donor.baseStats[stat]-pre.baseStats[stat]);
            if(donor.types[0]!==pre.types[0])types[0]=donor.types[0];
            if(donor.types[1]!==pre.types[1])types[1]=donor.types[1]||donor.types[0];
            types=[...new Set(types.filter(Boolean))];abilities=donor.abilities;
        } else if(command==='showevo' || command==='reevo') {
            const evo=input.prevo?input:ctx.dex.species.get(input.changesFrom || (Array.isArray(input.battleOnly)?input.battleOnly[0]:input.battleOnly)||input.name);
            if(!evo.prevo) throw new Error('That PokÃ©mon is not an evolution.');
            const base=battleQueryView(room,format,evo.name).species;
            const pre=battleQueryView(room,format,evo.prevo).species;
            for(const stat of STATS) stats[stat]=command==='reevo'?clamp255(input.baseStats[stat]+base.baseStats[stat]-pre.baseStats[stat]):input.baseStats[stat]-pre.baseStats[stat];
            if(command==='showevo')types=[input.types[0]!==pre.types[0]?input.types[0]:null,input.types[1]!==pre.types[1]?(input.types[1]||input.types[0]):null].filter(Boolean);
        } else if(command==='pokemove') {
            const power=Math.max(stats.atk,stats.spa),category=stats.spa>=stats.atk?'Special':'Physical';
            return room.add('|raw|<ul class="utilichart"><li class="result"><span class="col movenamecol">'+smogonPageEsc(input.name)+'</span><span class="col typecol"><img src="https://play.pokemonshowdown.com/sprites/types/'+encodeURIComponent(types[0])+'.png" alt="'+smogonPageEsc(types[0])+'" width="32" height="14"><img src="https://play.pokemonshowdown.com/sprites/categories/'+category+'.png" alt="'+category+'" width="32" height="14"></span><span class="col labelcol"><em>Power</em><br />'+power+'</span><span class="col labelcol"><em>Accuracy</em><br />100%</span><span class="col pplabelcol"><em>PP</em><br />5</span><span class="col movedesccol">Gives '+smogonPageEsc(abilities[0])+' as a second ability after use.</span></li></ul>');
        }
        ctx.commandSpecies={...input,baseStats:stats,types,abilities,bst:sumStats(stats)};
        room.add('|raw|'+renderDataPreviewCard(ctx,null));
    }

    const COMMAND_MODIFIER_ALIASES = {
        flipped:MOD.FLIPPED,flip:MOD.FLIPPED,ts:MOD.TIER_SHIFT,tiershift:MOD.TIER_SHIFT,
        bnb:MOD.BAD_N_BOOSTED,badnboosted:MOD.BAD_N_BOOSTED,scale:MOD.SCALEMONS,scalemons:MOD.SCALEMONS,
        mnm:MOD.MIX_AND_MEGA,mixandmega:MOD.MIX_AND_MEGA,convergence:MOD.CONVERGENCE,conv:MOD.CONVERGENCE,
        ce:MOD.CROSS_EVOLUTION,crossevo:MOD.CROSS_EVOLUTION,crossevolution:MOD.CROSS_EVOLUTION,reevo:MOD.REEVOLUTION,reevolution:MOD.REEVOLUTION,
        ff:MOD.FRANTIC_FUSIONS,fuse:MOD.FRANTIC_FUSIONS,gg:MOD.GODLY_GIFT,cam:MOD.CAMOMONS,camo:MOD.CAMOMONS,
        '350':MOD.THREE_FIFTY_CUP,cup350:MOD.THREE_FIFTY_CUP,rev:MOD.REVELATIONMONS,forte:MOD.FORTEMONS,
        aaa:MOD.ALMOST_ANY_ABILITY,stab:MOD.STABMONS,staaab:MOD.STABMONS,sketch:MOD.SKETCHMONS,alpha:MOD.ALPHABET_CUP,
        tcg:MOD.THE_CARD_GAME,tradingcardgame:MOD.THE_CARD_GAME,thecardgame:MOD.THE_CARD_GAME,split:MOD.TYPE_SPLIT,typesplit:MOD.TYPE_SPLIT,tsplit:MOD.TYPE_SPLIT,
        bonus:MOD.BONUS_TYPE,category:MOD.CATEGORY_SWAP,allmoves:MOD.ALL_MOVES,inherit:MOD.INHERITANCE,
    };
    function parseCommandModifiers(argument,dex) {
        const args=argument.split(',').map(s=>s.trim()).filter(Boolean);
        const remaining=[],rules=[],mods=[];
        const set={};
        let recognized=false,ignoreBans=false;
        for(const [index,token] of args.entries()) {
            if(index===0) {remaining.push(token);continue;}
            const id=fmtId(token);
            if(id==='ag') {recognized=true;ignoreBans=true;continue;}
            const donor=/^(ce|crossevo|crossevolution|ff|fuse|fusion|inherit)\s*:\s*(.+)$/i.exec(token);
            if(donor){const sp=resolveBattleSpecies(dex,donor[2]);recognized=true;set.name=sp.name;mods.push(/^(ce|crossevo|crossevolution)$/i.test(donor[1])?MOD.CROSS_EVOLUTION:/inherit/i.test(donor[1])?MOD.INHERITANCE:MOD.FRANTIC_FUSIONS);continue;}
            const nature=/^ns\s*:\s*(.+)$/i.exec(token);
            if(nature) {
                recognized=true;
                const name=Object.keys(window.BattleNatures||{}).find(n=>fmtId(n)===fmtId(nature[1]));
                if(!name)throw new Error('Unknown nature: '+nature[1]);
                set.nature=name;mods.push(MOD.NATURE_SWAP);continue;
            }
            const mod=COMMAND_MODIFIER_ALIASES[id] || MOD_DEFINITIONS.find(d=>
                fmtId(d.label)===id || fmtId(d.challengeRule)===id || d.formatKeywords?.includes(id))?.id;
            if(mod) {recognized=true;mods.push(mod);continue;}
            if(dex?.items?.get(token)?.exists) {
                const item=dex?.items?.get(token);
                if(item?.exists && resolveMegaForme(dex,item)) {
                    recognized=true;set.item=item.name || token;mods.push(MOD.MIX_AND_MEGA);continue;
                }
            }
            remaining.push(token);
        }
        for(const mod of new Set(mods)) {
            const rule=MOD_DEFINITION_BY_ID.get(mod)?.challengeRule;
            if(rule)rules.push(rule);
            else if(MOD_DEFINITION_BY_ID.get(mod)?.providerKeywords?.length) rules.push(MOD_DEFINITION_BY_ID.get(mod).providerKeywords[0]+'movelegality');
        }
        return {ignoreBans,recognized,argument:remaining.join(', '),set,rules,mods:[...new Set(mods)]};
    }
    async function commandModifierRoom(room,parsed) {
        const dex=parsed.gen?(window.Dex.forGen?.(parsed.gen)||window.Dex):room?.battle?.dex || window.Dex;
        const gen=parsed.gen || dex?.gen || 9;
        let format='gen'+gen+(parsed.mods.includes(MOD.CONVERGENCE)?'convergence':parsed.mods.includes(MOD.THE_CARD_GAME)?'thecardgame':parsed.mods.includes(MOD.TYPE_SPLIT)?'typesplit':'customgame');
        if(parsed.rules.length)format+=(format.includes('@@@')?',':'@@@')+parsed.rules.join(',');
        const facade=Object.create(room || null);
        facade.id=room?.id || '';
        facade.battle={dex,gen,tier:format,format:{id:format}};
        facade.__qolFullFormat=format;
        facade.__qolArgumentSet={...parsed.set};facade.__qolCommandMods=parsed.mods;
        facade.__qolIgnoreBans=parsed.ignoreBans;
        facade.add=html=>{
            if(room?.add)room.add(html);
            else showSmogonPageReply(room,html.replace(/^\|raw\|/,''));
        };
        return facade;
    }

    async function renderLocalData(room,argument){
        const dex=room.battle.dex,format=room.__qolFullFormat||await battleFormat(room);
        const species=resolveBattleSpecies(dex,argument);if(species.gen>dex.gen||species.isNonstandard==='Future')throw Error(species.name+' does not exist in Gen '+dex.gen+'.');
        const ctx=battleCommandContext(room,format,null,species.name);room.add('|raw|'+renderDataPreviewCard(ctx,null));
    }
    async function showDataPreviewTarget(room,argument) {
        const name=String(argument||'').trim();
        const generation=room?(room.__qolDpGeneration=(room.__qolDpGeneration||0)+1):0;
        if(!name || name.toLowerCase()==='team') {
            if(!room?.battle)throw new Error('Use /dp team in a battle chat.');
            return showTeamDataPreview(room,generation);
        }
        const dex=room?.battle?.dex||window.Dex;
        const contextRoom=await dataPreviewChallengeContext(room),format=contextRoom.__qolFullFormat;
        const species=resolveBattleSpecies(dex,name);
        const matches=room?.battle ? battleTargetSides(contextRoom,'',true).flatMap(side=>side.pokemon||[])
            .filter(pokemon=>pokemon?.details && fmtId(String(pokemon.details).split(',')[0])===species.id) : [];
        const contexts=matches.length ? matches.map(pokemon=>battleDataPreviewContext(contextRoom,format,pokemon))
            : [battleCommandContext(contextRoom,format,null,species.name)];
        writeCommandDataPreview(room,contexts.map(ctx=>renderDataPreviewCard(ctx,ctx.pokemon||null,{compact:true})),generation);
    }
    function patchBattleCommands() {
        patchMethod(window.app, 'receive', '__qolBattleCommandReceive', original => function(data) {
            try { data = transformBattleCommandReplies(data); } catch (e) { console.warn(LOG, 'Battle data rendering failed', e); }
            return original.call(this, data);
        });
        return patchMethod(window.app, 'send', '__qolBattleCommandSend', original => function(data, ...rest) {
            let text = data, id = typeof rest[0] === 'string' ? rest[0] : rest[0]?.id;
            if (rest[0] === true && typeof data === 'string' && data.includes('|')) {
                const split = data.indexOf('|'); id = data.slice(0, split); text = data.slice(split + 1);
            }
            const match = typeof text === 'string' && /^\/(ns\d?|natureswap|ce|crossevo|crossevolve|fuse\d?|franticfusions|reevo|showevo|pokemove|statcalc|eff|effectiveness|type|matchup|cover|coverage|dsearch|nds|msearch|learnset|learnall|stats|stealteam|steal|dp|datapreview|mnm|mixandmega|scale\d?|scalemons|flip\d?|flipped|ts\d?|tiershift|bnb|badnboosted|350|350cup|ds|dexsearch|dt\d?|details|data|dex|pokedex|pstats|ms\d?|movesearch|nms|learn|canlearn|weak|weakness|weaknesses|resist)(?:\s+([^\r\n]*))?$/i.exec(text);
            if (!match) return original.call(this, data, ...rest);
            const room = this.rooms?.[id];
            const rawCommand=match[1].toLowerCase();
            const cmd=BATTLE_COMMAND_ALIASES[rawCommand]||rawCommand, arg=(match[2]||'').trim();
            // Fast native pass-through: parsing runs only for data commands
            // with comma-separated options; it issues no network requests.
            if ((['dt','details','data','dex','pokedex','pstats','ms','movesearch','nms','weak','weakness','weaknesses','resist','effectiveness'].includes(cmd)||/^dt[1-9]$/.test(cmd)) && (arg.includes(',')||/^dt[1-9]$/.test(cmd))) {
                let parsed;
                try { const gen=/^dt([1-9])$/.exec(cmd)?.[1];parsed=parseCommandModifiers(arg,gen?(window.Dex.forGen?.(Number(gen))||window.Dex):room?.battle?.dex || window.Dex);if(gen){parsed.gen=Number(gen);parsed.recognized=true;} }
                catch(error) {showSmogonPageReply(room,smogonPageEsc(error.message));return;}
                if(parsed.recognized) {
                    if(!['ms','movesearch','nms','effectiveness'].includes(cmd) && parsed.argument.includes(',')) {
                        showSmogonPageReply(room,'Unrecognized modifier or conflicting format argument: '+smogonPageEsc(parsed.argument.split(',').slice(1).join(',')));return;
                    }
                    const send=value=>original.call(this,rest[0]===true?id+'|'+value:value,...rest);
                    commandModifierRoom(room,parsed).then(context=>{
                        if(['ms','movesearch','nms'].includes(cmd))return runBattleMoves(context,parsed.argument,cmd).then(handled=>{
                            if(!handled)throw new Error('Specify a PokÃ©mon for a modified move search.');
                        });
                        if(['weak','weakness','weaknesses','resist'].includes(cmd))return runBattleWeakness(context,cmd,parsed.argument,send);
                        if(cmd==='effectiveness')return runBattleAdditional(context,cmd,parsed.argument,send);
                        return renderLocalData(context,parsed.argument);
                    }).catch(error=>showSmogonPageReply(room,smogonPageEsc(error.message||error)));
                    return;
                }
            }
            let job;
            if(cmd==='dp'||cmd==='datapreview')job=showDataPreviewTarget(room,arg);
            else if(cmd==='stealteam'||cmd==='steal') {
                if(!room?.battle) {showSmogonPageReply(room,'Use /stealteam in a battle chat.');return;}
                job=stealBattleTeam(room,arg);
            } else return original.call(this,data,...rest);
            Promise.resolve(job).catch(error => showSmogonPageReply(room, smogonPageEsc(error.message || error)));
        });
    }

    // ---------- local /smogonpage command ----------

    // Use stable post IDs: thread titles change and one megathread can contain
    // several unrelated hubs. Keep explicit generations separate from aliases.
    const SMOGON_PAGE_HUBS = [
        {name: '[Gen 9] Convergence Megamons', aliases: ['convergence megamons', 'convmegamons'],
            url: 'https://www.smogon.com/forums/posts/11005950/'},
        {name: '[Gen 9] Ultra Mix', aliases: ['ultra mix', 'ultra mix and mega', 'ultramnm'],
            url: 'https://www.smogon.com/forums/posts/10931584/'},
    ];
    const SMOGON_PAGE_STORAGE = 'qol-smogon-pages-v1';
    const smogonPageResources = new Map();
    const smogonPageWaiters = new Map();
    const smogonPageEsc = (text) => String(text).replace(/[&<>"']/g, c =>
        ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

    function smogonPageQuery(text) {
        let query = String(text || '').trim();
        // Optional brackets around the whole argument, not around [Gen 9].
        if (query.startsWith('[') && query.endsWith(']')) query = query.slice(1, -1).trim();
        return query;
    }

    function smogonPageKey(text) {
        const id = fmtId(smogonPageQuery(text));
        return id && (/^gen\d+/.test(id) ? id : 'gen9' + id);
    }

    function safeSmogonPageUrl(text) {
        try {
            const url = new URL(text);
            if (url.protocol !== 'https:' || url.hostname !== 'www.smogon.com' || url.port ||
                url.username || url.password || !/^\/forums\/(?:threads|posts)\//.test(url.pathname)) return null;
            return url.href;
        } catch (e) { return null; }
    }

    function savedSmogonPages() {
        try {
            const pages = JSON.parse(localStorage.getItem(SMOGON_PAGE_STORAGE) || '{}');
            return pages && typeof pages === 'object' && !Array.isArray(pages) ? pages : {};
        } catch (e) { return {}; }
    }

    function findSmogonPageHub(query) {
        const key = smogonPageKey(query);
        const saved = savedSmogonPages()[key];
        const url = safeSmogonPageUrl(saved?.url);
        if (url) return {name: String(saved.name || query), url};
        return SMOGON_PAGE_HUBS.find(hub => smogonPageKey(hub.name) === key ||
            hub.aliases.some(alias => smogonPageKey(alias) === key)) || null;
    }

    function parseSmogonPageResources(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const found = new Map();
        for (const anchor of doc.querySelectorAll('a[href]')) {
            if (anchor.closest?.('details')) continue; // rule explanations aren't format resources
            const url = safeSmogonPageUrl(anchor.getAttribute('href'));
            if (url && !found.has(url)) found.set(url, {url, name: anchor.textContent.trim() || 'Forum resource'});
        }
        return [...found.values()];
    }

    function cacheSmogonPageReply(formatId, html) {
        const resources = parseSmogonPageResources(html);
        smogonPageResources.set(formatId, resources);
        smogonPageWaiters.get(formatId)?.finish(resources);
    }

    function observeSmogonPageReply(html) {
        if (!smogonPageWaiters.size) return;
        const title = new DOMParser().parseFromString(html, 'text/html').querySelector('h2')?.textContent;
        if (!title) return;
        const norm = text => fmtId(text).replace(/natdex/g, 'nationaldex');
        for (const id of smogonPageWaiters.keys()) {
            if (norm(title) === norm(id) || norm(title) === norm(window.BattleFormats?.[id]?.name)) {
                cacheSmogonPageReply(id, html);
                break;
            }
        }
    }

    function requestSmogonPageResources(id) {
        if (smogonPageResources.has(id)) return Promise.resolve(smogonPageResources.get(id));
        if (smogonPageWaiters.has(id)) return smogonPageWaiters.get(id).promise;
        let finish;
        let timer;
        const promise = new Promise(resolve => {
            finish = resources => {
                clearTimeout(timer);
                smogonPageWaiters.delete(id);
                resolve(resources);
            };
        });
        smogonPageWaiters.set(id, {promise, finish});
        timer = setTimeout(() => finish(null), 10000);
        try {
            // Share the existing silent request and never start a second one
            // for a lookup already in flight for the teambuilder.
            const prior = genericBanlists.get(id);
            if (prior && !prior.verified && Date.now() - (prior.sentAt || 0) >= SILENT_BANLIST_TIMEOUT) prior.sentAt = 0;
            if (prior?.verified) finish([]);
            else requestGenericBanlist(id);
        } catch (e) { finish(null); }
        return promise;
    }

    function smogonPageSearchHtml(query, timedOut = false) {
        const url = 'https://www.google.com/search?q=' + encodeURIComponent('site:smogon.com/forums/ ' + query + ' hub');
        return `${timedOut ? 'The resource lookup did not finish.' : 'No verified hub is indexed for ' + smogonPageEsc(query) + '.'} ` +
            `<a href="${smogonPageEsc(url)}" target="_blank" rel="noopener noreferrer">Search Smogon for this format</a>. ` +
            'Save its hub with <code>/smogonpage set format name | https://www.smogon.com/forums/â€¦</code>.';
    }

    function showSmogonPageReply(room, html) {
        if (typeof room?.add === 'function') room.add('|raw|<div class="infobox">' + html + '</div>');
        else if (window.Popup && window.app?.addPopup) window.app.addPopup(window.Popup, {htmlMessage: html});
        else window.app?.addPopupMessage?.(new DOMParser().parseFromString(html, 'text/html').body.textContent);
    }

    async function runSmogonPageCommand(argument, room) {
        const query = smogonPageQuery(argument);
        const show = html => showSmogonPageReply(room, html);
        if (!query) {
            show('Usage: <code>/smogonpage format name</code>. Example: <code>/smogonpage convergence megamons</code>. ' +
                'Add or update a hub with <code>/smogonpage set format name | URL</code>; remove a saved link with <code>/smogonpage unset format name</code>.');
            return;
        }
        const setting = /^(set|unset)\s+([\s\S]+)$/i.exec(query);
        if (setting) {
            const unset = setting[1].toLowerCase() === 'unset';
            const split = setting[2].indexOf('|');
            const name = smogonPageQuery(unset ? setting[2] : setting[2].slice(0, split));
            const key = smogonPageKey(name);
            const url = unset ? null : safeSmogonPageUrl(setting[2].slice(split + 1).trim());
            if (!key || name.length > 160 || (!unset && (split < 1 || !url))) {
                show('Use <code>/smogonpage set format name | URL</code> with an HTTPS Smogon forum thread or post URL.');
                return;
            }
            try {
                const saved = savedSmogonPages();
                if (unset) delete saved[key];
                else saved[key] = {name, url};
                localStorage.setItem(SMOGON_PAGE_STORAGE, JSON.stringify(saved));
                show(unset ? 'Removed the saved link for ' + smogonPageEsc(name) + '.' :
                    `Saved <a href="${smogonPageEsc(url)}" target="_blank" rel="noopener noreferrer">${smogonPageEsc(name)}</a>.`);
            } catch (e) { show('The browser could not save this link.'); }
            return;
        }
        const hub = findSmogonPageHub(query);
        if (hub) {
            show(`<a href="${smogonPageEsc(hub.url)}" target="_blank" rel="noopener noreferrer">${smogonPageEsc(hub.name)} â€” hub</a>`);
            return;
        }
        // Never infer a custom mashup's hub from its base format's resources.
        const id = !query.includes('@@@') && resolveFormatKey(query, 9);
        if (!id || !window.BattleFormats?.[id]) { show(smogonPageSearchHtml(query)); return; }
        show('Looking up Smogon resources for ' + smogonPageEsc(query) + 'â€¦');
        const resources = await requestSmogonPageResources(id);
        if (!resources?.length) { show(smogonPageSearchHtml(query, resources === null)); return; }
        show(smogonPageEsc(window.BattleFormats[id].name || query) + ': ' + resources.map(resource =>
            `<a href="${smogonPageEsc(resource.url)}" target="_blank" rel="noopener noreferrer">${smogonPageEsc(resource.name)}</a>`).join(' Â· '));
    }

    function patchSmogonPageCommand() {
        return patchMethod(window.app, 'send', '__qolSmogonPageSendPatched', original => function (data, ...rest) {
            if (typeof data !== 'string' || data.includes('\n')) return original.call(this, data, ...rest);
            let command = data;
            let roomId = typeof rest[0] === 'string' ? rest[0] : rest[0]?.id;
            // app.send(data, true) accepts an already room-prefixed packet.
            if (rest[0] === true) {
                const pipe = data.indexOf('|');
                if (pipe >= 0) { roomId = data.slice(0, pipe); command = data.slice(pipe + 1); }
            }
            const match = /^\/smogonpage(?:\s+([^\r\n]*))?\s*$/i.exec(command);
            if (!match) return original.call(this, data, ...rest);
            const room = this.rooms?.[roomId] || this.curSideRoom || this.curRoom;
            runSmogonPageCommand(match[1] || '', room).catch(error => {
                console.warn(LOG, 'Smogon page lookup failed:', error);
                showSmogonPageReply(room, 'The Smogon page lookup failed. Please try again.');
            });
        });
    }

    // ---------- server message receiver ----------

    const RAW_HANDLERS = [
        ['[Gen 9] Tier Shift AAA', 'tsa', parseTSABanlist],
        ['[Gen 9] Godly Gift', 'gg', parseGodlyGiftRestricted],
        ['[Gen 9] Convergence', 'conv', parseConvergenceBanlist],
    ];

    // /tier and /formathelp replies are routed through the special PM target
    // "~". Real server packets normally look like
    //     |pm| userName|~|/raw <div ...>
    // NOT necessarily |pm|~|~|/raw; the old matcher ignored the real packets.
    // Check exactly one side is the ~ command target and only consume replies
    // when a matching script-owned lookup is outstanding. Never block player
    // PMs, room chat, manually requested /tier, or other protocol traffic.
    // https://github.com/smogon/pokemon-showdown/blob/master/PROTOCOL.md
    function scriptPendingBanlist() {
        return Object.keys(BL).some(namedRequestPending) || pendingGenericEntries().length > 0;
    }

    function consumeRawLine(html) {
        observeSmogonPageReply(html);
        let suppress = false;
        for (const [header, key, parse] of RAW_HANDLERS) {
            if (!html.includes(header) || !namedRequestPending(key)) continue;
            try { parse(html); } catch (e) { console.warn(LOG, `Failed to parse ${key} bans:`, e); }
            BL[key].silent = false;
            suppress = true;
        }
        // A resource lookup and a named banlist request can share a response.
        // Resolve both caches, including the generic request's silent flag.
        try {
            if (handleGenericBanlistRaw(html)) suppress = true;
        } catch (e) {
            console.warn(LOG, 'Generic banlist parse failed:', e);
        }
        return suppress;
    }

    function consumeScriptServerPm(line) {
        const match = /^\|pm\|([^|]*)\|([^|]*)\|([\s\S]*)$/.exec(line);
        if (!match) return false;
        // Pokemon Showdown uses the recipient "~" as its command-result PM box.
        // The sender may be the logged-in user's displayed name (with rank and
        // leading space), as in |pm| username|~|/raw ... . Some server/client
        // variants reverse those positions, and older variants use ~ for both.
        const sender = match[1].trim();
        const receiver = match[2].trim();
        if (sender !== '~' && receiver !== '~') return false;
        const message = match[3];
        if (message.startsWith('/raw ')) return consumeRawLine(message.slice(5));

        // /formathelp replies with /error when the requested format doesn't
        // exist. These errors were the main source of phantom PM windows.
        // Mark only one outstanding query as finished; don't hide any other PM.
        if (/^\/error\s+(?:No matched formats found\.|No matched formats found|The format .* does not exist\.?)/i.test(message)) {
            const generic = pendingGenericEntries();
            if (generic.length) {
                generic[0][1].silent = false;
                smogonPageWaiters.get(generic[0][0])?.finish([]);
                return true;
            }
            const namedKey = Object.keys(BL).find(namedRequestPending);
            if (namedKey) { BL[namedKey].silent = false; return true; }
        }
        return false;
    }

    // Remove the *entire* protocol PM line before Showdown creates the PM tab.
    // This also works when several messages share a single WebSocket packet.
    function filterSilentServerMessages(data) {
        if (typeof data !== 'string' || !data.includes('|pm|') || !scriptPendingBanlist()) return data;
        const parts = data.split('\n');
        const kept = parts.filter((line) => !consumeScriptServerPm(line));
        return kept.length === parts.length ? data : kept.join('\n');
    }

    function patchServerReceive() {
        return patchMethod(window.app, 'receive', '__qolPatched', (original) =>
            function (data) {
                let payload = data;
                try { observePublicFormatHelp(data); } catch (e) { console.warn(LOG, 'Formathelp observer failed:', e); }
                try { payload = filterSilentServerMessages(data); }
                catch (e) { console.warn(LOG, 'Failed to filter banlist PM:', e); }
                if (!payload || !payload.trim() || /^>[^\n]+\n?$/.test(payload)) return;
                return original.call(this, payload);
            }
        );
    }

    // Tier Shift AAA: ban list applied on top of the Gen 9 pool.
    function patchTsaSearchLegality() {
        return patchMethod(window.BattlePokemonSearch?.prototype, 'getBaseResults', '__qolPatched', (original) =>
                           function () {
            if (!fmtHas(this.format, 'tiershiftaaa')) return original.call(this);

            requestBanlist('tsa'); // no-op once loaded/requested

            // The base legal pool must come from Gen 9, not TSA's stale format data.
            const savedFormat = this.format;
            this.format = 'customgame'; // PS has already stripped the generation prefix.
            let gen9Results;
            try {
                gen9Results = original.call(this);
            } finally {
                this.format = savedFormat;
            }

            return gen9Results.filter((result) => {
                if (result[0] !== this.searchType) return true;
                if (tsaBanlist.has(result[1])) return false;

                // Arceus is banned as a species, so every forme is banned.
                return this.dex.species.get(result[1])?.baseSpecies !== 'Arceus';
            });
        }
                          );
    }

    // ====================================================================
    // 6. PER-MOD STAT MODIFIERS
    // ====================================================================

    const TIER_SHIFT_BOOSTS = {
        UU: 15, RUBL: 15,
        RU: 20, NUBL: 20,
        NU: 25, PUBL: 25,
        PU: 30, ZU: 30, ZUBL: 30, LC: 30, NFE: 30,
    };
    const getTierShiftBoost = (tier) => TIER_SHIFT_BOOSTS[tier] || 0;

    // Null if this tier isn't boosted, so callers fall back to unmodified stats.
    // Species-level modifiers take (species, from): `from` is the stats produced by the
    // mods before this one in the stack (defaults to the species' own base stats).
    function tierShiftModifiedStats(species, from = species?.baseStats) {
        if (!from) return null;

        const boost = getTierShiftBoost(species?.tier);
        if (!boost) return null;

        const stats = copy(from);
        for (const stat of BOOSTABLE_STATS) stats[stat] = clamp255(stats[stat] + boost);
        return stats;
    }

    // Re-Evolution: double the stat difference between this species and its
    // immediately previous evolution stage. Species without a previous stage
    // are unchanged. Base stats are capped at 255, as in the OM.
    function reevolutionModifiedStats(species, from = species?.baseStats,
        dex = getActiveTeambuilderRoom()?.curTeam?.dex || window.Dex) {
        if (!species?.baseStats || !from || !species.prevo) return null;
        const prevo = dex?.species?.get?.(species.prevo);
        if (!prevo?.exists || !prevo.baseStats || prevo.battleOnly) return null;
        const stats = copy(from);
        for (const stat of STATS) {
            stats[stat] = clamp255(2 * stats[stat] - prevo.baseStats[stat]);
        }
        return stats;
    }

    // Every base stat of 70 or lower is doubled.
    function badNBoostedModifiedStats(species, from = species.baseStats) {
        const stats = copy(from);
        for (const stat of STATS) {
            if (stats[stat] <= 70) stats[stat] = clamp255(stats[stat] * 2);
            else stats[stat] = clamp255(stats[stat]);
        }
        return stats;
    }

    // HP is unchanged; every other stat is scaled so BST ~= 600.
    function scalemonsModifiedStats(species, from = species.baseStats, _dex, bst) {
        const stats = copy(from);
        const pst = (bst ?? sumStats(stats)) - stats.hp;
        if (!pst) return stats;

        const scale = 600 - stats.hp;
        for (const stat of BOOSTABLE_STATS) {
            stats[stat] = clamp255(Math.floor(stats[stat] * scale / pst));
        }
        return stats;
    }

    // HP/Atk/Def/SpA/SpD/Spe -> Spe/SpD/SpA/Def/Atk/HP
    function flippedModifiedStats(species, from = species.baseStats) {
        const s = from;
        return {hp: s.spe, atk: s.spd, def: s.spa, spa: s.def, spd: s.atk, spe: s.hp};
    }

    // BST <= 350: every stat (HP included) doubled. Eligibility uses the stats
    // produced by modifiers that run before this transform.
    function threeFiftyCupModifiedStats(species, from = species?.baseStats, _dex, bst) {
        if (!species?.baseStats || !from || (bst ?? sumStats(from)) > 350) return null;
        const stats = {};
        for (const stat of STATS) stats[stat] = clamp255(from[stat] * 2);
        return stats;
    }

    // Mods whose change depends only on the species (so it can be shown in
    // the search list, the battle speed tooltip, and the stat calculator).
    const SPECIES_STAT_MODIFIERS = {
        [MOD.TIER_SHIFT]: tierShiftModifiedStats,
        [MOD.BAD_N_BOOSTED]: badNBoostedModifiedStats,
        [MOD.SCALEMONS]: scalemonsModifiedStats,
        [MOD.FLIPPED]: flippedModifiedStats,
        [MOD.THREE_FIFTY_CUP]: threeFiftyCupModifiedStats,
        [MOD.REEVOLUTION]: reevolutionModifiedStats,
    };

    // Species-only mods are folded in Showdown priority order. Null if none applies.
    function foldSpeciesStats(mods, species) {
        let stats = null;
        for (const mod of orderModsByShowdownPriority(mods)) {
            const next = SPECIES_STAT_MODIFIERS[mod]?.(
                species, stats || species.baseStats, getActiveTeambuilderRoom()?.curTeam?.dex || window.Dex);
            if (next) stats = clampBaseStats(next);
        }
        return stats;
    }

    // `mods` may be a single mod or the whole ordered list.
    const hasSearchListStats = (mods) => asMods(mods).some((m) => !!SPECIES_STAT_MODIFIERS[m]);

    // Stats used when sorting/rendering the PokÃ©mon search list.
    const searchListStats = (species, mods) => foldSpeciesStats(mods, species) || species.baseStats;

    function speciesModBaseStats(mod, dex, set, from, bst) {
        const species = dex?.species?.get(set?.species);
        return species?.exists ? SPECIES_STAT_MODIFIERS[mod](species, from || species.baseStats, dex, bst) : null;
    }

    // The +stat and -stat base stats trade places. Neutral natures: no change.
    function natureSwapBaseStats(dex, set, from) {
        const species = dex?.species?.get(set?.species);
        const nature = BattleNatures[set?.nature];
        if (!species?.exists || !nature?.plus || !nature?.minus) return null;

        const stats = copy(from || species.baseStats);
        [stats[nature.plus], stats[nature.minus]] = [stats[nature.minus], stats[nature.plus]];
        return stats;
    }

    // One step of the stat fold: (statsSoFar | null, ctx) -> new stats, or null for "no change".
    // ctx = {dex, set, room}. Every transform starts from the species' own stats when given null.
    const MOD_STAT_TRANSFORMS = {
        [MOD.MIX_AND_MEGA]: (from, {dex, set}) => mixAndMegaBaseStats(dex, set, from),
        [MOD.GODLY_GIFT]: (from, {room, set}) => godlyGiftBaseStats(room, set, from),
        [MOD.CROSS_EVOLUTION]: (from, {dex, set}) => crossEvolutionBaseStats(dex, set, from),
        [MOD.FRANTIC_FUSIONS]: (from, {dex, set}) => franticFusionsBaseStats(dex, set, from),
        [MOD.REEVOLUTION]: (from, {dex, set}) => reevolutionModifiedStats(dex?.species?.get(set?.species), from, dex),
        [MOD.NATURE_SWAP]: (from, {dex, set}) => natureSwapBaseStats(dex, set, from),
    };
    for (const mod of Object.keys(SPECIES_STAT_MODIFIERS)) {
        MOD_STAT_TRANSFORMS[mod] = (from, {dex, set, bst}) => speciesModBaseStats(mod, dex, set, from, bst);
    }

    // Showdown builds the stone's raw forme first, then runs ModifySpecies
    // handlers. Conditional modifiers use the resulting intermediate stats.
    function computeModsBaseStats(mods, ctx) {
        const list = orderModsByShowdownPriority(mods);
        const stone = list.includes(MOD.MIX_AND_MEGA) && mnmLookup(ctx.dex, ctx.set);
        const transformed = stone?.forme && stone.species.name !== stone.forme.formeSpecies.name;
        let stats = null;
        const state = {...ctx};
        for (const mod of list) {
            // Godly Gift does not donate a stat on item-triggered forme changes.
            if (transformed && mod === MOD.GODLY_GIFT && !isChampionsGodlyGift(ctx.room?.curTeam?.format)) continue;
            const next = MOD_STAT_TRANSFORMS[mod]?.(stats, state);
            if (!next) continue;
            stats = mod === MOD.NATURE_SWAP ? next : clampBaseStats(next);
            if (mod === MOD.MIX_AND_MEGA && transformed) {
                // Showdown's synthetic stone form retains the original BST
                // until a rule (such as 350 Cup or Scalemons) rebuilds it.
                state.bst = stone.species.bst ?? sumStats(stone.species.baseStats);
            } else if (mod !== MOD.FLIPPED) {
                state.bst = undefined;
            }
        }
        return stats;
    }

    // Single-mod form, kept for the battle-side callers (battle format = one mod).
    const computeModBaseStats = (mod, ctx) => computeModsBaseStats(mod, ctx);

    // ====================================================================
    // 7. TYPES / NATURE SWAP / CAMOMONS
    // ====================================================================

    // Types come from moves 1 and 2 (blank until a move is set).
    function camomonsTypes(dex, set) {
        if (!dex || !set) return [];
        const typeOf = (id) => {
            if (!id) return null;
            const move = dex.moves.get(id);
            return move?.exists ? move.type : null;
        };
        const t1 = typeOf(set.moves?.[0]);
        const t2 = typeOf(set.moves?.[1]);
        return [...new Set([t1, t2].filter(Boolean))]; // same type -> mono
    }

    const cardGameType = type => ({Bug:'Grass', Ice:'Water', Ghost:'Psychic', Fairy:'Psychic', Poison:'Dark', Rock:'Fighting', Ground:'Fighting', Flying:'Normal'})[type] || type;

    const TCG_MATCHUPS = {
        Dark:{weak:['Fighting'],resists:['Dark'],immune:['Psychic']},
        Dragon:{weak:['Dragon'],resists:['Electric','Fire','Grass','Water']},
        Electric:{resists:['Electric','Steel']}, Fighting:{weak:['Psychic'],resists:['Dark']},
        Fire:{weak:['Water'],resists:['Fire','Grass','Steel']},
        Grass:{weak:['Fire'],resists:['Electric','Water','Grass']},
        Normal:{immune:['Fighting']}, Psychic:{weak:['Dark'],resists:['Fighting','Psychic']},
        Steel:{weak:['Fire','Fighting'],resists:['Grass','Steel','Normal','Psychic','Dragon']},
        Water:{weak:['Grass','Electric'],resists:['Fire','Steel','Water']},
    };
    let tcgTypeChartSource, tcgTypeChartCache;
    function typeChartForMods(dex, mods=getActiveMods()) {
        if(!mods.includes(MOD.THE_CARD_GAME))return window.BattleTypeChart;
        if(tcgTypeChartSource!==window.BattleTypeChart){
            tcgTypeChartSource=window.BattleTypeChart;tcgTypeChartCache={};
            for(const [type,matchups]of Object.entries(TCG_MATCHUPS)){
                const damageTaken={};for(const attack of Object.keys(TCG_MATCHUPS))damageTaken[attack]=0;
                for(const [kind,code]of [['weak',1],['resists',2],['immune',3]])for(const attack of matchups[kind]||[])damageTaken[attack]=code;
                tcgTypeChartCache[toID(type)]={...window.BattleTypeChart?.[toID(type)],damageTaken};
            }
        }
        return tcgTypeChartCache;
    }
    function modifiedDimensions(mods,dex,set) {
        const species=dex.species.get(set.species);
        let weighthg=Number(species.weighthg??Number(species.weightkg||0)*10),heightm=Number(species.heightm||0);
        if(mods.includes(MOD.MIX_AND_MEGA)){
            const stone=mnmLookup(dex,set)?.forme;
            if(stone){weighthg=Math.max(1,weighthg+Number(stone.formeSpecies.weighthg??stone.formeSpecies.weightkg*10)-Number(stone.baseSpecies.weighthg??stone.baseSpecies.weightkg*10));heightm=Math.max(.1,Math.round((heightm+stone.formeSpecies.heightm-stone.baseSpecies.heightm)*10)/10);}
        }
        if(mods.includes(MOD.CROSS_EVOLUTION)){
            const ce=resolveCrossEvolution(dex,set);
            if(ce){const donor=ce.cross,prevo=dex.species.get(donor.prevo);weighthg=Math.max(1,weighthg+Number(donor.weighthg??donor.weightkg*10)-Number(prevo.weighthg??prevo.weightkg*10));}
        }
        return {weighthg,weightkg:weighthg/10,heightm};
    }

    // Start from the stone's typing, then apply ModifySpecies events in order.
    function modifiedTypes(mods, dex, set) {
        let types = null;
        for (const mod of orderModsByShowdownPriority(mods)) {
            let next = null;
            if (mod === MOD.MIX_AND_MEGA) next = mixAndMegaModifiedTypes(dex, set, types);
            else if (mod === MOD.CROSS_EVOLUTION) next = crossEvolutionTypes(dex, set, types);
            else if (mod === MOD.CAMOMONS) {
                // Keep the editor's blank preview until a move is selected.
                next = camomonsTypes(dex, set);
            } else if (mod === MOD.BONUS_TYPE && set?.teraType && dex?.types?.get) {
                const bonus = dex.types.get(set.teraType);
                if (bonus?.exists) {
                    const natural = types || dex.species.get(set.species)?.types || [];
                    next = [...new Set([...natural, bonus.name])];
                }
            }
            if (mod === MOD.THE_CARD_GAME) next = [...new Set((types || dex.species.get(set.species)?.types || []).map(cardGameType))];
            if (next) types = next;
        }
        return types;
    }

    const typeIconsHtml = (types) => types.map((t) => Dex.getTypeIcon(t)).join('');

    function refreshTypeIcons(room) {
        const dex = room?.curTeam?.dex;
        const set = room?.curSet;
        const cell = room?.$?.('.setcell-typeicons');
        if (!dex || !set?.species || !cell?.length) return;

        const types = modifiedTypes(getActiveMods(room), dex, set) || dex.species.get(set.species)?.types || [];
        cell.html(typeIconsHtml(types));
    }

    let nsCamoListenerInstalled = false;
    function installNatureSwapCamomonsListener() {
        if (nsCamoListenerInstalled) return;
        nsCamoListenerInstalled = true;

        document.addEventListener('change', (e) => {
            const name = e.target?.getAttribute?.('name') || '';
            const room = getActiveTeambuilderRoom();
            if (!room) return;
            const mods = getActiveMods(room);

            // rAF so Showdown commits the value to curSet first.
            if (mods.includes(MOD.NATURE_SWAP) && name === 'nature') {
                requestAnimationFrame(() => { room.updateStatForm(); room.updateStatGraph(); });
            } else if (mods.includes(MOD.CAMOMONS) && /^move[1-4]$/.test(name)) {
                requestAnimationFrame(() => refreshTypeIcons(room));
            }
        }, true);
    }

    // ====================================================================
    // 8. MIX AND MEGA
    // ====================================================================

    // Blue/Red Orb and Arceus Plates don't behave like ordinary Mega Stones
    // in the dex (itemUser/megaStone is unreliable for them), so map explicitly.
    const MNM_ARCEUS_PLATE_TYPES = {
        flameplate: 'Fire', splashplate: 'Water', zapplate: 'Electric',
        meadowplate: 'Grass', icicleplate: 'Ice', fistplate: 'Fighting',
        toxicplate: 'Poison', earthplate: 'Ground', skyplate: 'Flying',
        mindplate: 'Psychic', insectplate: 'Bug', stoneplate: 'Rock',
        spookyplate: 'Ghost', dracoplate: 'Dragon', dreadplate: 'Dark',
        ironplate: 'Steel', pixieplate: 'Fairy',
    };

    function resolveSpecialMixAndMegaForme(dex, item) {
        let formeName, baseName;

        if (item.id === 'blueorb') [formeName, baseName] = ['Kyogre-Primal', 'Kyogre'];
        else if (item.id === 'redorb') [formeName, baseName] = ['Groudon-Primal', 'Groudon'];
        else if (MNM_ARCEUS_PLATE_TYPES[item.id]) {
            [formeName, baseName] = [`Arceus-${MNM_ARCEUS_PLATE_TYPES[item.id]}`, 'Arceus'];
        } else return null;

        const formeSpecies = dex.species.get(formeName);
        const baseSpecies = dex.species.get(baseName);
        return formeSpecies?.exists && baseSpecies?.exists ? {formeSpecies, baseSpecies} : null;
    }

    // Which forme an item turns a PokÃ©mon into, and the (non-mega) species
    // that forme's stat changes are measured against.
    function resolveMegaForme(dex, item) {
        if (!item?.exists) return null;
        if (item.zMove || item.zMoveType) return null; // Z-crystals aren't Mega Stones

        const special = resolveSpecialMixAndMegaForme(dex, item);
        if (special) return special;

        const formeName =
              (typeof item.megaStone==='string'?item.megaStone:Object.values(item.megaStone||{})[0]) || item.itemUser?.[0];
        if (!formeName) return null;

        const formeSpecies = dex.species.get(formeName);
        if (!formeSpecies?.exists) return null;

        let baseSpecies = formeSpecies;

        if (formeSpecies.name === 'Zygarde-Mega') {
            baseSpecies = dex.species.get('Zygarde-Complete'); // MnM's base forme
        } else if (formeSpecies.isMega && formeSpecies.battleOnly) {
            const battleOnly = Array.isArray(formeSpecies.battleOnly)
            ? formeSpecies.battleOnly[0]
            : formeSpecies.battleOnly;
            baseSpecies = dex.species.get(battleOnly);
        } else if (formeSpecies.baseSpecies) {
            baseSpecies = dex.species.get(formeSpecies.baseSpecies);
        }

        return baseSpecies?.exists ? {formeSpecies, baseSpecies} : null;
    }

    function mixAndMegaStatDelta(dex, item, stat) {
        const forme = resolveMegaForme(dex, item);
        return forme ? forme.formeSpecies.baseStats[stat] - forme.baseSpecies.baseStats[stat] : 0;
    }

    // Shared lookup: {species, forme} (forme may be null) or null if unusable.
    function mnmLookup(dex, set) {
        if (!set?.species || !set?.item || !dex) return null;

        const species = dex.species.get(set.species);
        const item = dex.items.get(set.item);
        if (!species?.exists || !item?.exists) return null;

        return {species, forme: resolveMegaForme(dex, item)};
    }

    function mixAndMegaBaseStats(dex, set, from) {
        const m = mnmLookup(dex, set);
        if (!m?.forme) return null;

        const {species, forme} = m;
        const stats = copy(from || species.baseStats);
        if (species.name === forme.formeSpecies.name) return stats;

        for (const stat of STATS) {
            const delta = forme.formeSpecies.baseStats[stat] - forme.baseSpecies.baseStats[stat];
            stats[stat] = clamp255(stats[stat] + delta);
        }
        return stats;
    }

    // Ability: MnM replaces the ability when Mega Evolving, but the set's own
    // ability is still the starting one, so we only preview it.
    function mixAndMegaFutureAbility(dex, set) {
        const m = mnmLookup(dex, set);
        if (!m) return null;

        // Showdown already applies these formes' abilities to the species.
        const {species} = m;
        if (
            species.battleOnly ||
            species.forme === 'Crowned' ||
            species.forme === 'Origin' ||
            species.forme === 'Primal'
        ) {
            return null;
        }

        return m.forme?.formeSpecies.abilities['0'] || null;
    }

    // A battle-only input can have no future replacement: its existing
    // ability must still be visible in stone previews, including Illegal rows.
    function mixAndMegaStoneAbility(dex,set){
        return mixAndMegaFutureAbility(dex,set)||set?.ability||dex.species.get(set?.species).abilities?.['0']||'';
    }

    // Ports getFormeChangeDeltas() from the sim's mixandmega mod.
    function mixAndMegaTypeDelta(baseSpecies, formeSpecies) {
        let type = null;
        let formeType = null;

        if (baseSpecies.name === 'Arceus' || baseSpecies.name === 'Silvally') {
            type = formeSpecies.types[0];
            formeType = 'Primary';
        } else if (formeSpecies.types.length > baseSpecies.types.length) {
            type = formeSpecies.types[1]; // mono -> dual: gain the secondary
        } else if (formeSpecies.types.length < baseSpecies.types.length) {
            type = baseSpecies.types[0]; // dual -> mono: gain the mega's base primary
        } else if (formeSpecies.types[1] !== baseSpecies.types[1]) {
            type = formeSpecies.types[1];
        } else if (formeSpecies.types[0] !== baseSpecies.types[0]) {
            type = formeSpecies.types[0];
            formeType = 'Primary';
        }

        return {type, formeType};
    }

    // Applies the delta to the holder's own types (mutateOriginalSpecies()).
    // Null if no mega-stone-like item resolves.
    function mixAndMegaModifiedTypes(dex, set, from) {
        const m = mnmLookup(dex, set);
        if (!m?.forme) return null;

        const delta = mixAndMegaTypeDelta(m.forme.baseSpecies, m.forme.formeSpecies);
        const types = (from || m.species.types).slice();

        if (delta.formeType === 'Primary') {
            const second = types[1];
            return second && second !== delta.type ? [delta.type, second] : [delta.type];
        }

        if (!delta.type) return types;
        if (types[0] === delta.type) return [types[0]];
        return [types[0], delta.type];
    }

    // Pre-Mega speed, including other stacked base-stat mods (e.g. Scalemons
    // and Tier Shift), but excluding the Mega stone's own stat delta.
    function getPreMegaSpeed(set, room = getActiveTeambuilderRoom()) {
        const dex = room?.curTeam?.dex;
        const species = dex?.species?.get(set?.species);
        if (!species?.exists) return 0;

        const mods = getActiveMods(room).filter((mod) => mod !== MOD.MIX_AND_MEGA);
        const baseStats = computeModsBaseStats(mods, {dex, set, room}) || species.baseStats;

        if(isChampionsBuilderFormat(room?.curTeam?.format))return withSpeciesBaseStats(dex,set.species,baseStats,()=>room.getStat('spe',set));
        const iv = set.ivs?.spe ?? 31;
        const ev = set.evs?.spe ?? 0;
        const level = set.level || 100;

        let speed =
            Math.floor((Math.floor(2 * baseStats.spe + iv + Math.floor(ev / 4)) * level) / 100) + 5;

        const nature = BattleNatures[set.nature];
        const multiplier = nature?.plus === nature?.minus ? 1 :
            nature?.plus === 'spe' ? 1.1 :
                nature?.minus === 'spe' && searchFormatId(room?.curTeam?.format) !== 'natureswap' ? 0.9 : 1;
        speed = natureStatValue(speed, multiplier, hasOverflowStatMod(room?.curTeam?.format || ''));

        return speed;
    }

    function updateMixAndMegaSpeedNote(room) {
        const note = room?.$chart?.find('.mnm-speed-note');
        if (!note?.length || !room.curSet) return;
        note.find('.mnm-speed-value').text(getPreMegaSpeed(room.curSet));
    }

    function updateMixAndMegaSpeedNotePosition(room) {
        const note = room?.$chart?.find('.mnm-speed-note');
        if (!note?.length) return;

        const suggested = room.$chart.find('.statform .suggested');
        const hasGuessedSpread =
              suggested.length && !suggested.text().includes('Please choose 4 moves');

        note.css('top', hasGuessedSpread ? '318px' : '300px');
    }

    function renderMixAndMegaSpeedNote(room) {
        const chart = room.$chart;
        if (!chart) return;

        chart.find('.basestatscol').css('position', 'relative');

        if (!chart.find('.mnm-speed-note').length) {
            chart.find('.basestatscol').after($(
                '<div class="mnm-speed-note" style="position:absolute;left:330px;top:350px;z-index:10;">' +
                'Pre-Speed is <span class="mnm-speed-value">0</span></div>'
            ));
        }

        updateMixAndMegaSpeedNote(room);
        updateMixAndMegaSpeedNotePosition(room);
    }

    // ====================================================================
    // 9. FUSIONS: CROSS EVOLUTION / FRANTIC FUSIONS / INHERITANCE
    //    (nickname = the donor / evolution target)
    // ====================================================================

    // Frantic Fusions + Inheritance: any species can fuse with any other
    // (no prevo/NFE rules).
    function resolveFusion(dex, set) {
        if (!dex || !set?.species || !set?.name) return null;

        const species = dex.species.get(set.species);
        const donor = dex.species.get(set.name);
        if (!species?.exists || !donor?.exists) return null;
        if (species.id === donor.id || species.battleOnly || donor.battleOnly) return null;

        return {species, donor};
    }

    // +floor(donor / 4) to every stat except HP.
    function franticFusionsBaseStats(dex, set, from) {
        const ff = resolveFusion(dex, set);
        if (!ff) return null;

        const stats = copy(from || ff.species.baseStats);
        for (const stat of BOOSTABLE_STATS) {
            stats[stat] = clamp255(stats[stat] + Math.floor(ff.donor.baseStats[stat] / 4));
        }
        return stats;
    }

    const isNfe = (species) => species.nfe ?? (species.evos?.length > 0);

    // {species, cross, crossPrevo} if set.name is a legal cross-evolution
    // target for set.species, else null.
    function resolveCrossEvolution(dex, set) {
        if (!dex || !set?.species || !set?.name) return null;

        const species = dex.species.get(set.species);
        const cross = dex.species.get(set.name);
        if (!species?.exists || !cross?.exists || species.id === cross.id) return null;

        if (species.battleOnly || !isNfe(species)) return null;
        if (cross.battleOnly || !cross.prevo) return null;

        const crossPrevo = dex.species.get(cross.prevo);
        if (!crossPrevo?.exists) return null;

        // Base and the target's prevo must be at the same evolution stage.
        if (!crossPrevo.prevo !== !species.prevo) return null;

        return {species, cross, crossPrevo};
    }

    function crossEvolutionBaseStats(dex, set, from) {
        const ce = resolveCrossEvolution(dex, set);
        if (!ce) return null;

        const start = from || ce.species.baseStats;
        const stats = {};
        for (const stat of STATS) {
            stats[stat] = clamp255(
                start[stat] + ce.cross.baseStats[stat] - ce.crossPrevo.baseStats[stat]
            );
        }
        return stats;
    }

    function crossEvolutionTypes(dex, set, from) {
        const ce = resolveCrossEvolution(dex, set);
        if (!ce) return null;

        const types = (from || ce.species.types).slice();
        if (ce.cross.types[0] !== ce.crossPrevo.types[0]) types[0] = ce.cross.types[0];
        if (ce.cross.types[1] !== ce.crossPrevo.types[1]) {
            types[1] = ce.cross.types[1] || ce.cross.types[0];
        }

        return types[0] === types[1] ? [types[0]] : types.filter(Boolean);
    }

    // A restricted Cross Evolution species is legal as an ordinary base, but
    // the server rejects it as the nicknamed donor (see config/formats.ts).
    // Explicitly banned species cannot be donors either.
    function crossEvolutionDonorAllowed(dex, donor, format = getActiveTeambuilderRoom()?.curTeam?.format || '', bansOverride = undefined) {
        if (!donor?.exists || donor.battleOnly || !donor.prevo || donor.gen > dex.gen) return false;
        const bans = bansOverride !== undefined ? bansOverride : (format ? getMergedBansForFormat(format) : null);
        if (bans && (isBannedByList(bans, donor) ||
            bans.restricted.has(donor.id) ||
            bans.restrictedBase.has(toID(donor.baseSpecies || donor.name)))) return false;
        // Match Cross Evolution's validator: outside NatDex, Past/Future
        // species cannot be nickname donors, nor unreleased evolutions.
        const rules = bans && resolveClauseRules(bans, format);
        const natdex = isNationalDexFormat(format) || !!rules?.has('natdexmod');
        if (donor.isNonstandard === 'Future' ||
            (donor.isNonstandard === 'Past' && !natdex) ||
            (donor.isNonstandard === 'CAP' && !rules?.has('+tag:cap'))) return false;
        if (donor.tier === 'Unreleased' && donor.isNonstandard === 'Unobtainable' &&
            !/(?:^|,)\s*\+\s*unobtainable\s*(?:,|$)/i.test(String(format).split('@@@').slice(1).join(','))) return false;
        return true;
    }

    // 1 = unevolved (Pikachu), 2 = evolved once (Clodsire),
    // 3 = evolved twice (Charizard). A missing/cyclic prevo is not an evo.
    function crossEvolutionStage(dex, species) {
        if (!species?.exists) return 0;
        let stage = 1;
        const seen = new Set([species.id]);
        let prev = species.prevo;
        while (prev && stage < 4) {
            const mon = dex.species.get(prev);
            if (!mon?.exists || seen.has(mon.id)) return 0;
            seen.add(mon.id);
            stage++;
            prev = mon.prevo;
        }
        return stage;
    }

    // Showdown /showevo semantics: display an evolution's *delta* from
    // its direct pre-evolution, not the evolved species' finished stats.
    function crossEvolutionDelta(dex, species) {
        const stage = crossEvolutionStage(dex, species);
        if ((stage !== 2 && stage !== 3) || species.battleOnly) return null;
        const prevo = dex.species.get(species.prevo);
        if (!prevo?.exists) return null;
        const stats = {};
        for (const stat of STATS) stats[stat] = species.baseStats[stat] - prevo.baseStats[stat];
        const types = [];
        if (species.types[0] !== prevo.types[0]) types[0] = species.types[0];
        if (species.types[1] !== prevo.types[1]) types[1] = species.types[1] || species.types[0];
        // Preserve which type *slot* changed. Gyarados gains Flying in slot
        // two, while Vaporeon changes the primary slot to Water.
        const changedTypes = [...new Set(types.filter(Boolean))];
        return {stage, stats, types: changedTypes, typeSlots: [types[0] || null, types[1] || null], bst: sumStats(stats)};
    }

    function isCrossEvolutionDonorFilter(engine) {
        return ['ce', 'stage2', 'stage3'].some((kind) => !!getIntoFilterId(engine, kind));
    }

    // Cross-evolved / fused view of `speciesLike` as if nicknamed after
    // `targetId`, or null if that isn't legal. Used by the "into" filters.
    function crossEvolveView(dex, speciesLike, targetId, {
        mods = getActiveMods(), baseSet, stoneId, room = getActiveTeambuilderRoom(), allowBanned = false,
    } = {}) {
        const target = dex?.species?.get(targetId);
        if (!speciesLike?.exists || !target?.exists) return null;

        const set = {...baseSet, species: speciesLike.name, name: target.name, item: stoneId || ''};
        const ce = mods.includes(MOD.CROSS_EVOLUTION) && resolveCrossEvolution(dex, set);
        const fusion = mods.some((mod) => mod === MOD.FRANTIC_FUSIONS || mod === MOD.INHERITANCE) &&
            resolveFusion(dex, set);
        if (!ce && !fusion) return null;
        if (ce && !allowBanned && !crossEvolutionDonorAllowed(dex, ce.cross)) return null;
        if (!ce && mods.includes(MOD.CROSS_EVOLUTION) &&
            searchFormatId(room?.curTeam?.format) === 'crossevolution') return null;

        const stoneAbility = stoneId && mixAndMegaFutureAbility(dex, set);
        const donorAbilities = ce?.cross?.abilities ||
            (mods.includes(MOD.INHERITANCE) ? fusion?.donor.abilities : null);
        const previewRoom = godlyGiftPreviewRoom(mods, room, set);
        return {
            baseStats: computeModsBaseStats(mods, {dex, set, room: previewRoom}) || speciesLike.baseStats,
            types: modifiedTypes(mods, dex, set) || speciesLike.types,
            abilities: stoneAbility ? {0: ce ? donorAbilities[0] : stoneAbility} : donorAbilities || null,
        };
    }

    // Godly Gift uses the slot of the candidate as well as the team around it.
    function godlyGiftPreviewRoom(mods, room, seóM¼ÛFòµë(š+myÒ–b†–æ—F–Â—¶FVÆ—fW"†–BÅ²wÆ–æ—GÆ&GFÆRrÂwÇF—FÆWÂr²‡2æ—56†&VCõ7G&–ær†6frææÖR’²rg2ârµ7G&–ær†6frææÖT"“¢tÆö6Â&7F–6R(	Brµ7G&–ær†6frææÖWÇÂuÆ–W"r’ç&WÆ6R‚õ·ÅÇ%ÆåÒörÂrr’²rg2âFW7D&÷Br•Ò“¶–b‡2æ—56†&VB–FVÆ—fW"†–BÅ²wÆ§Âr¶6frææÖRÂwÆ§Âr¶6frææÖT%Ò“·Ð¢–b†ç&öö×3òå¶–EÒ–ç&öö×5¶–EÒåõ÷öÄgVÆÄf÷&ÖC×&W7VÇBç6æF&÷ƒòæf÷&ÖGÇÇ2æ6fsòæf÷&ÖGÇÆ6fræf÷&ÖC°¢òòöæR&VæFW&W"&V6V—fW2F†RV&Æ–2&GFÆR7G&VÒâ&WVW7G2f÷ ¢òòV6‚Æ–W"7F’6W&FRæBöæÇ’F†R6VÆV7FVBöæR—26†÷vâà¢6öç7BÆ–æW3×&W7VÇBæg&ÖW5·2æ—56†&VC÷2æÆö6ÅÆ–W%6–FS¢wuÒæf–ÇFW"†Æ–æSÓâÆ–æRç7F'G5v—F‚‚wÇ&WVW7GÂr’’æÖ†Æ–æSÓç¶–b‡2æ—56†&VBbbõåÇÇÆ–W%ÇÇ³%ÕÇÂòçFW7B†Æ–æR’—¶6öç7B'G3ÖÆ–æRç7Æ—B‚wÂr“·'G5³EÓÕ7G&–ær‡'G5³%ÓÓÓÒwsö6fræfF$ÇÇ'G5³E×ÇÂss¦6fræfF$'ÇÇ'G5³E×ÇÂsr“·&WGW&â'G2æ¦ö–â‚wÂr“·×&WGW&âÆ–æS·Ò“°¢6öç7B&ööÓÖç&öö×3òå¶–EÓ°¢–b†VçG'“òæ¶–æCÓÓÒv6öÖÖæBrbbõåÂ÷6WEÇ2²ƒó¦¶–ÆÇÇ&Wf—fR•Æ"ö’çFW7B†VçG'’çFW‡B’––FVçF–g”Æö6Ä&Væ6‚‡2çf–Ww2ævWB†–B“òæ6öçG&öÆÆW#òæ&GFÆWÇÇ&ööÓòæ&GFÆRÇ&W7VÇBç6æF&÷‚“°¢–b‡&W7VÇBç&W6WBbb&ööÓòæ&GFÆR’°¢&ööÒç&WVW7CÖçVÆÃ·&ööÒæ6†ö–6SÖçVÆÃ·&ööÒæ6öçG&öÇ56†÷vãÖfÇ6S·&ööÒæ&GFÆTVæFVCÖfÇ6S°¢òò–çFW''WBF†RöÆBVWVR&Vf÷&R&WÆ6–ær—G2†—7F÷'’âæF—fR&W6WB‚¢òòW6W2Æ–&6²æB7F'G2&WÆ––ærF†RöÆBVWVR–ÖÖVF–FVÇ’à¢òò6VV²F†R&WÆ6VÖVçB7G&VÒöæ6RÂF†Vâ&VÖ–â–âÆ—fRÖöFRà¢6öç7B&GFÆS×&ööÒæ&GFÆS°¢2çVæF–æu&WVW7CÖçVÆÃ·2æF—7Æ–VE&WVW7D¶W“Òrs°¢&GFÆRç66VæRææ–ÖF–öäöfb‚“°¢&GFÆRçW6VCÖfÇ6S¶&GFÆRç6VV¶–æsÔ–æf–æ—G“°¢&GFÆRç6WEVWVR†Æ–æW2“°¢&GFÆRç66VæRç&W7VÖR‚“°¢ÒVÇ6RFVÆ—fW"†–BÆÆ–æW2“°¢GF6‚†–B“°¢–b‡&W7VÇBç&W6WB—2æ7F—fU6–FS×2æ—56†&VC÷2æÆö6ÅÆ–W%6–FS¢ws°¢6öç7B6†ö÷6–æs×2æ—56†&VC÷2æÆö6ÅÆ–W%6–FS¢2ç&WVW7G2çòçv—Còws¢2ç&WVW7G2ç#òçv—Còw"s§2æ7F—fU6–FS°¢6öç7B&WVW7D¶W“Ö6†ö÷6–ær²s¢r·2ç&WVW7G5¶6†ö÷6–æuÓòç'–B²s¢r²2ç&WVW7G5¶6†ö÷6–æuÓòçv—C¶–b†–æ—F–ÇÇÇ&W7VÇBç&W6WGÇÂ‚2æ—56†&VBbb†VçG'“òçG—SÓÓÒv6†ö÷6RwÇÆVçG'“òçG—SÓÓÒwVæFòr’—ÇÇ2æF—7Æ–VE&WVW7D¶W’Ó×&WVW7D¶W’—2çVæF–æu&WVW7C×·6–FS¦6†ö÷6–ærÆ¶W“§&WVW7D¶W—Ó·&W6VçE&WVW7B‚“·&VæFW"†–B“·2çf–Ww2ævWB†–B“òçFööÇ3òçWFFR‡2ç6æF&÷‚“·2çf–Ww2ævWB†–B“òçÆ–&6³òæ¶–6²‚“°¢Ð¢6fR‚“°¢Ð¢gVæ7F–öâ6ÆÂ†ÖWF†öBÂââæ&w2’°¢–b‡2ç7F÷VBÇÂ2çv÷&¶W"—&WGW&â&öÖ—6Rç&V¦V7B†æWrW'&÷"‚tÆö6Â6–×VÆF÷"6Æ÷6VBâr’“°¢&WGW&âæWr&öÖ—6R‚‡&W6öÇfRÇ&V¦V7B“Óç°¢6öç7B–CÒ²·2æ6÷VçFW#°¢6öç7BF–ÖW#×6WEF–ÖV÷WB‚‚“Óç·2çVæF–æræFVÆWFR†–B“·&V¦V7B†æWrW'&÷"‚uF†RÆö6Â6–×VÆF÷"7F÷VB&W7öæF–ærâr’“·2ç7F÷‚“·ÒÃS“°¢2çVæF–ærç6WB†–BÇ·&W6öÇfRÇ&V¦V7BÇF–ÖW'Ò“°¢2çv÷&¶W"ç÷7DÖW76vR‡¶–BÆÖWF†öBÆ&w7Ò“°¢Ò“°¢Ð¢2ç6WD†6´Væ&ÆVCÖVæ&ÆVCÓç·2æ†6´Væ&ÆVCÖVæ&ÆVC·6fR‚“¶f÷"†6öç7B¶–BÇf–WuÖöb2çf–Ww2—·f–Wrç&ö÷Bæ6Æ74Æ—7BçFövvÆR‚wöÂÖ†6²ÖVæ&ÆVBrÆVæ&ÆVB“¶–b†Væ&ÆVBbbf–WrçFööÇ2—¶6öç7B&ööÓÖç&öö×5¶–EÓ·f–WrçFööÇ3Ö7&VFTÆö6Ä&GFÆUFööÇ2‡2Ç&ööÒÂ†ÖWF†öBÂââæ&w2“Óç2ç'2†ÖWF†öBÂââæ&w2’“·f–WræVF—F÷#Ö7&VFU6æF&÷„VF—F÷'2‡2Ç&ööÒ“·f–WrçFööÇ2çWFFR‡2ç6æF&÷‚“·ÖVÇ6R–b‚Væ&ÆVB—·f–WrçFööÇ3òæFW7G&÷’‚“·f–WræVF—F÷#òæFW7G&÷’‚“·f–WrçFööÇ3ÖçVÆÃ·f–WræVF—F÷#ÖçVÆÃ·××Ó°¢2æÇ•&VÖ÷FSÒ‡&W7VÇBÆVçG'’“Óç¶–b‡2ç7F÷VB—&WGW&ã¶6öç7B–æ—F–ÃÒ2ç&VÖ÷FU7F'FVC¶–b†–æ—F–Â—2æ6fs×²ââæ6frÂââç&W7VÇBæ6fwÓ·WFFR‡&W7VÇBÆ–æ—F–ÂÆVçG'’“·2ç&VÖ÷FU7F'FVC×G'VS¶–b†–æ—F–Â–æfö7W5&ööÓòâ‡&ööÔf÷"‚’“·Ó°¢2ç&V6V—fT6Æö6³ÖÆ–æSÓæFVÆ—fW"‡&ööÔf÷"‚’Å¶Æ–æUÒ“°¢2æ&6³Ò‚“Óç2æ7F—fU6–FSÓÓÒw"rbg2æ6åVæFóòç÷2æVçVWVR‡·G—S¢wVæFòrÇ6–FS¢wwÒÇ&ööÔf÷"‚’“§2ç6W&–Ã°¢6öç7B&Wf–÷W5GW&ãÒ‚“Óå²âââ‡2çGW&ç7ÇÅµÒ•Òæf–ÇFW"‡CÓçCÇ2çGW&â’ç6÷'B‚†Æ"“Óæ"Ö•³ÓóöçVÆÃ°¢6öç7BæW‡EGW&ãÒ‚“Óå²âââ‡2çGW&ç7ÇÅµÒ•Òæf–ÇFW"‡CÓçCç2çGW&â’ç6÷'B‚†Æ"“ÓæÖ"•³ÓóöçVÆÃ°¢2ç6VV³×GW&ãÓç°¢–b‡GW&ãÓÓÖçVÆÂÇÂ2ç7F÷VBÇÂ2ç6VV¶–ær—&WGW&â2ç6W&–Ã°¢2ç6VV¶–æs×G'VS·&VæFW"‡&ööÔf÷"‚’“°¢2ç6W&–Ã×2ç6W&–ÂçF†Vâ†7–æ2‚“Óç¶–b‡2ç7F÷VB—&WGW&ã¶6öç7B&W7VÇCÖv—B6ÆÂ‚w6VV²rÇGW&â“·WFFR‡&W7VÇB“·Ò’æ6F6‚†W'&÷#Óç·2æW'&÷#ÖW'&÷"æÖW76vS·Ò’æf–æÆÇ’‚‚“Óç·2ç6VV¶–æsÖfÇ6S·&VæFW"‡&ööÔf÷"‚’“·Ò“°¢&WGW&â2ç6W&–Ã°¢Ó°¢2ç'3Ò†ÖWF†öBÂââæ&w2“Óç°¢ÆWBç7vW#·2ç6W&–Ã×2ç6W&–ÂçF†Vâ†7–æ2‚“Óç¶–b‡2ç7F÷VB—F‡&÷rW'&÷"‚tÆö6Â&GFÆR6Æ÷6VBâr“¶6öç7B&W7öç6SÖv—B6ÆÂ†ÖWF†öBÂââæ&w2“¶–b‡&W7öç6Sòæg&ÖW2—·2æW'&÷#Òrs·WFFR‡&W7öç6RÆfÇ6RÆÖWF†öCÓÓÒv7Bsö&w5³Ó¦çVÆÂ“·Öç7vW#×&W7öç6S·Ò“¶6öç7B÷W&F–öã×2ç6W&–ÂçF†Vâ‚‚“Óæç7vW"“·2ç6W&–Ã×2ç6W&–Âæ6F6‚‚‚“Óç·Ò“·&WGW&â÷W&F–öã°¢Ó°¢2æVçVWVSÒ†VçG'’Æ–B“Óç°¢2ç6W&–Ã×2ç6W&–ÂçF†Vâ†7–æ2‚“Óç°¢–b‡2ç7F÷VB—&WGW&ã°¢2æW'&÷#Òrs°¢6öç7B&W7VÇCÖv—B6ÆÂ‚v7BrÆVçG'’“·WFFR‡&W7VÇBÆfÇ6RÆVçG'’“°¢Ò’æ6F6‚†W'&÷#Óç¶–b‚2ç7F÷VB—·2æW'&÷#ÖW'&÷"æÖW76vS·&VæFW"†–B“¶Æö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR“·×Ò“°¢&WGW&â2ç6W&–Ã°¢Ó°¢2ç6VæCÒ†–BÇFW‡B“Óç°¢–b†f¶T6†ÆÆVævTÖævW#òæ6öÖÖæB‡FW‡BÆç&öö×3òå¶–EÒ’—&WGW&ã°¢–b‡2æ—56†&VBbbõåÂö†6µÇ2¢Bö’çFW7B‡FW‡B’—·2ç6†&VDÆ–æ³òçFövvÆR‚“·&WGW&ã·Ð¢–b‚õåÂöÖöF†VÇÇ2¢Bö’çFW7B‡FW‡B’—·6†÷tÖöD†VÇ†ç&öö×3òå¶–EÒ“·&WGW&ã·Ð¢–b‡2ç6VV¶–ær—&WGW&ã°¢–b‚õåÂ÷6WEÇ2²ƒó¦VffV7G7Ç7FGW6W2•Ç2¢Bö’çFW7B‡FW‡B’—¶6öç7B&ööÓÖç&öö×3òå¶–EÓ·2ç'2‚v6FÆörrÂvVffV7G2r’çF†Vâ†æÖW3Óç¶6öç7BW63×v–æF÷rä&GFÆTÆöræW66T…DÔÃ¶6öç7B‡FÖÃÒsÆF—b6Æ73Ò&–æfö&÷‚öÂÖVffV7BÖ†VÇ#ãÇ7G&öæsâ÷6WBVffV7G3Â÷7G&öæsãÇãÆ6öFSâ÷6WBVffV7BfÇC¶æÖRfwC²ÖRö÷öâööfb¶WFõÓÂö6öFSãÂ÷ãÇâr¶æÖW2æÖ†æÖSÓâsÆ6öFSâr¶W62†æÖR’²sÂö6öFSâr’æ¦ö–â‚rÂr’²sÂ÷ãÇäÖ¦÷"7FGW3¢'W&âÂ&Ç—6—2Âö—6öâÂF÷†–2Â6ÆVWÂg&VW¦RÂ7W&RãÂ÷ãÂöF—câs¶Æö6Ä&GFÆT6†DÆ–æR†–BÂwÇV‡FÖÇÇöÂÖVffV7BÖ†VÇÂr¶‡FÖÂ“·Ò’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢–b‚õåÂ÷6WEÇ2·FV×5Ç2¢Bö’çFW7B‡FW‡B’—¶–b‚2æ†6´Væ&ÆVB—2ç6WD†6´Væ&ÆVB‡G'VR“·2çf–Ww2ævWB†–B“òæVF—F÷#òæ÷Vâ‚wFV×2r“·&WGW&ã·Ð¢–b‚õåÂ÷7FVÂƒó§FVÒ“òƒó¥Ç7ÂB’ö’çFW7B‡FW‡B’—&WGW&â7FVÄ&GFÆUFVÒ†ç&öö×5¶–EÒÇFW‡Bç&WÆ6R‚õåÂõÇrµÇ2¢òÂrr’’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“°¢–b‚õåÂ÷6WBƒó¥Ç7ÂB’ö’çFW7B‡FW‡B’—&WGW&â2æVçVWVR‡·G—S¢vVF—BrÆ¶–æC¢v6öÖÖæBrÇ6–FS§2æÆö6ÅÆ–W%6–FWÇÂwrÇFW‡GÒÆ–B“°¢–b‚õåÂ÷&Wv–æEÇ2¢Bö’çFW7B‡FW‡B’—&WGW&â2ç'2‚w&Wv–æBr’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“°¢–b‚õåÂòƒó¦æ÷&WÇ•Ç2µÂò“öÆVfUÆ"òçFW7B‡FW‡B’—&WGW&â2æ6Æ÷6U&ööÒ†–B“°¢–b‡2æ—56†&VBbbõåÂòƒó§F–ÖW'ÆWF÷F–ÖW"•Æ"òçFW7B‡FW‡B’—·2ç6†&VDÆ–æ³òçF–ÖW"‚õÇ2¶öfeÇ2¢BòçFW7B‡FW‡B’’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢–b‚õåÂòƒó¦¦ö–çÆ6ÖBgVÆÆf÷&ÖGÇF–ÖW'ÆWF÷F–ÖW"•Æ"òçFW7B‡FW‡B’—&WGW&ã°¢6öç7B6–FS×6–FTf÷"†–B’Æ6†ö÷6SÒõåÂò†6†ö÷6WÇFVÒ•Ç2²‚â³ò’ƒó¥ÇÂ…ÆB²’“òBòæW†V2‡FW‡B“°¢–b†6†ö÷6R’°¢2æVçVWVR‡·G—S¢v6†ö÷6RrÇ6–FRÆ6†ö–6S¢†6†ö÷6U³ÓÓÓÒwFVÒsòwFVÒs¢rr’¶6†ö÷6U³%ÒÇ'–C¦6†ö÷6U³5ÓÓÓ×VæFVf–æVC÷2ç&WVW7G5·6–FUÓòç'–C¤çVÖ&W"†6†ö÷6U³5Ò—ÒÆ–B“·&WGW&ã°¢Ð¢–b‚õåÂ÷VæFòƒó¥ÇÅÆB²“òBòçFW7B‡FW‡B’—&WGW&â2æVçVWVR‡·G—S¢wVæFòrÇ6–FWÒÆ–B“°¢–b‚õåÂòƒó¦f÷&fV—GÆ6öæ6VFR’BòçFW7B‡FW‡B’—&WGW&â2æVçVWVR‡·G—S¢vf÷&fV—BrÇ6–FWÒÆ–B“°¢–b‚õåÂò†GE³Ó•Ó÷ÆFFÆFWF–Ç2’ƒó¥Ç7ÂB’ö’çFW7B‡FW‡B’—·G'—¶6öç7B&wVÖVçC×FW‡Bç&WÆ6R‚õåÂõÇrµÇ2¢òÂrr’Ç'6VC×'6T6öÖÖæDÖöF–f–W'2†&wVÖVçBÆç&öö×3òå¶–EÓòæ&GFÆSòæFW‡ÇÇv–æF÷räFW‚“¶–b‚'6VBç&V6övæ—¦VBbg2æFF'&–FvRç6VæB†–BÇFW‡B’—&WGW&ã·Ö6F6‚†W'&÷"—¶Æö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR“·&WGW&ã·×Ð¢–b‚õåÂò†GE³Ó•Ó÷ÆFFÆFWF–Ç7ÆGÆFF&Wf–Wr’ƒó¥Ç7ÂB’ö’çFW7B‡FW‡B’—¶6öç7BÖF6ƒÒõåÂò…Çr²•Ç2¢‚â¢’BòæW†V2‡FW‡B’Ç&ööÓÖç&öö×3òå¶–EÓµ&öÖ—6Rç&W6öÇfR‚’çF†Vâ†7–æ2‚“Óç¶–b‚õæGÆFF&Wf–WrBö’çFW7B†ÖF6…³Ò’—&WGW&â6†÷tFF&Wf–WuF&vWB‡&ööÒÆÖF6…³%Ò“¶6öç7BvVãÒöGB…³Ó•Ò’òæW†V2†ÖF6…³Ò“òå³ÒÇ'6VC×'6T6öÖÖæDÖöF–f–W'2†ÖF6…³%ÒÆvVã÷v–æF÷räFW‚æf÷$vVâ„çVÖ&W"†vVâ’“§&ööÒæ&GFÆRæFW‚“¶–b†vVâ—·'6VBævVãÔçVÖ&W"†vVâ“·'6VBç&V6övæ—¦VC×G'VS·Ö6öç7B6öçFW‡C×'6VBç&V6övæ—¦VCöv—B6öÖÖæDÖöF–f–W%&ööÒ‡&ööÒÇ'6VB“§&ööÓ·&WGW&â&VæFW$Æö6ÄFF†6öçFW‡BÇ'6VBæ&wVÖVçGÇÇ2ç6æF&÷‚ç6–FW5³Òçö¶VÖöâæf–æB‡Óçæ7F—fR“òç7V6–W7ÇÂrr“·Ò’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢–b‚õåÂ÷6ÖövöçvRƒó¥Ç7ÂB’ö’çFW7B‡FW‡B’—·'Vå6ÖövöåvT6öÖÖæB‡FW‡Bç&WÆ6R‚õåÂõÇrµÇ2¢òÂrr’Æç&öö×5¶–EÒ’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢6öç7BÖ÷fU6V&6ƒÒõåÂò†×5³Ó•Ó÷ÆÖ÷fW6V&6‡Æ×6V&6‡Ææ×2’ƒó¥Ç2²…µÇ5Å5Ò¢’“òBö’æW†V2‡FW‡B“°¢–b†Ö÷fU6V&6‚—°¢G'—¶6öç7B6öÖÖæCÖÖ÷fU6V&6…³ÒçFôÆ÷vW$66R‚’ÆvVãÒõæ×2…³Ó•Ò’BòæW†V2†6öÖÖæB“òå³ÒÇ&ööÓÖç&öö×5¶–EÒÇ'6VC×'6T6öÖÖæDÖöF–f–W'2†Ö÷fU6V&6…³%×ÇÂrrÆvVãò‡v–æF÷räFW‚æf÷$vVãòâ„çVÖ&W"†vVâ’—ÇÇv–æF÷räFW‚“§&ööÒæ&GFÆRæFW‡ÇÇv–æF÷räFW‚“¶–b†vVâ—·'6VBævVãÔçVÖ&W"†vVâ“·'6VBç&V6övæ—¦VC×G'VS·Ð¢–b‡'6VBç&V6övæ—¦VB—¶6öÖÖæDÖöF–f–W%&ööÒ‡&ööÒÇ'6VB’çF†Vâ†6öçFW‡CÓç'Vä&GFÆTÖ÷fW2†6öçFW‡BÇ'6VBæ&wVÖVçBÆ6öÖÖæCÓÓÒvæ×2sòvæ×2s¢v×2r’’çF†Vâ††æFÆVCÓç¶–b‚†æFÆVB–Æö6Ä&GFÆTW'&÷"†–BÂu7V6–g’ö¼:–Ööâf÷"ÖöF–f–VBÖ÷fR6V&6‚âr“·Ò’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢Ö6F6‚†W'&÷"—¶Æö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR“·&WGW&ã·Ð¢Ð¢–b‡2æFF'&–FvRç6VæB†–BÇFW‡B’—&WGW&ã°¢–b‡FW‡Bç7F'G5v—F‚‚ròòr’—FW‡C×FW‡Bç6Æ–6Rƒ“°¢VÇ6R–b‚õåÂòƒó§6—ÇFW‡B•Ç2ö’çFW7B‡FW‡B’—FW‡C×FW‡Bç&WÆ6R‚õåÂõÇrµÇ2òÂrr“°¢VÇ6R–b‡FW‡Bç7F'G5v—F‚‚ròr’—¶6öç7B6öÖÖæCÒròr·FW‡Bç6Æ–6Rƒ’ç7Æ—B‚õÇ2ò•³ÒçFôÆ÷vW$66R‚“¶Æö6Ä&GFÆTW'&÷"†–BÂuF†R6öÖÖæB"r¶6öÖÖæB²r"FöW2æ÷BW†—7BâFò6VæBÖW76vR7F'F–ærv—F‚"r¶6öÖÖæB²r"ÂG—R"òr¶6öÖÖæB²r"âr“·&WGW&ã·Ð¢–b‡2æ—56†&VB—·2ç6†&VDÆ–æ³òç&÷÷6R‡¶ÖWF†öC¢v6†BrÇFW‡GÒ’æ6F6‚†W'&÷#ÓæÆö6Ä&GFÆTW'&÷"†–BÆW'&÷"æÖW76vR’“·&WGW&ã·Ð¢f÷"†6öç7B&–Böb2ç&ööÖ–G2–Æö6Ä&GFÆT6†DÆ–æR‡&–BÂwÆ7Ârµ7G&–ær†çW6W#òævWCòâ‚væÖRr—ÇÂuÆ–W"r’ç&WÆ6R‚õ·ÅÇ%ÆåÒörÂrr’²wÂr·FW‡B“°¢Ó°¢2æ6Æ÷6U&ööÓÖ–CÓç°¢–b‚2ç&ööÖ–G2æ–æ6ÇVFW2†–B’—&WGW&ã°¢2æ6Æ÷6VBæFB†–B“¶FWF6‚†–B“°¢–b‡2æ6Æ÷6VBç6—¦SÓÓ×2ç&ööÖ–G2æÆVæwF‚—2ç7F÷‚“°¢Ó°¢2æ÷Vå&ööÓÖ–CÓç¶–b‚2ç7F÷VBbb2ç&ööÖ–G2æ–æ6ÇVFW2†–B’–æfö7W5&ööÓòâ†–B“·Ó°¢2ç7F÷Ò‚“Óç°¢–b‡2ç7F÷VB—&WGW&ã°¢2ç7F÷VC×G'VS·2æ÷fW#×G'VS·2æFF'&–FvSòæFW7G&÷’‚“°¢–b‡2ç7F'EF–ÖW"–6ÆV%F–ÖV÷WB‡2ç7F'EF–ÖW"“°¢2ç&V¦V7E&VG“òâ†æWrW'&÷"‚tÆö6Â6–×VÆF÷"6Æ÷6VBâr’“°¢f÷"†6öç7B–Böb2ç&ööÖ–G2—°¢FWF6‚†–B“°¢6öç7B&ööÓÖç&öö×3òå¶–EÓ°¢–b‡&ööÒ—·&ööÒæW‡—&VC×G'VS·&ööÒæ&GFÆTVæFVC×G'VS·&ööÒç&WV—&Tf÷&fV—CÖfÇ6S·Ð¢Ð¢2çv÷&¶W#òçFW&Ö–æFR‚“·2çv÷&¶W#ÖçVÆÃ°¢–b‡2çW&Â•U$Âç&Wfö¶Tö&¦V7EU$Â‡2çW&Â“·2çW&ÃÖçVÆÃ°¢f÷"†6öç7BVæF–æröb2çVæF–ærçfÇVW2‚’—¶6ÆV%F–ÖV÷WB‡VæF–ærçF–ÖW"“·VæF–ærç&V¦V7B†æWrW'&÷"‚tÆö6Â6–×VÆF÷"6Æ÷6VBâr’“·×2çVæF–æræ6ÆV"‚“°¢G'—·6W76–öå7F÷&vRç&VÖ÷fT—FVÒ„Äô4Åõ4”Õõ5Dõ$R“·Ö6F6‡·Ð¢v–æF÷rç&VÖ÷fTWfVçDÆ—7FVæW"‚wvV†–FRrÇvV†–FR“°¢–b†Æö6Ä&GFÆU6W76–öãÓÓ×2–Æö6Ä&GFÆU6W76–öãÖçVÆÃ°¢Ó°¢2æFF'&–FvSÖ7&VFTÆö6ÄFF'&–FvR‡2“°¢gVæ7F–öâvV†–FR‚—·6fR‚“·2ç7F÷‚“²ò¢¶VWF†R6fVB&V6—Rf÷"&VÆöBâ¢÷G'—¶–b‡2æ6frbb6frç6†&VB—6W76–öå7F÷&vRç6WD—FVÒ„Äô4Åõ4”Õõ5Dõ$RÄ¥4ôâç7G&–æv–g’‡²ââç2æ6frÇFö¶VâÆ†—7F÷'“§2æ†—7F÷'’Æ†6´Væ&ÆVC¢2æ†6´Væ&ÆVBÇ6fVDC¤FFRææ÷r‚—Ò’“·Ö6F6‡·×Ð¢v–æF÷ræFDWfVçDÆ—7FVæW"‚wvV†–FRrÇvV†–FR“°¢–b†6frç6†&VCòç&VÖ÷FR—·2æ6fsÖ6fs·&WGW&â3·Ð¢G'’°¢6öç7B&W&VCÖv—B7V—&TÆö6Å6–×VÆF÷%v÷&¶W"‚“°¢–b‡2ç7F÷VB—·&W&VBæF—7÷6R‚“·&WGW&â3·Ð¢2çW&Ã×&W&VBçW&Ã·2çv÷&¶W#×&W&VBçv÷&¶W#°¢2çv÷&¶W"æöæW'&÷#ÖWfVçCÓç¶Æö6Ä&GFÆTW'&÷"‡&ööÔf÷"‚’ÆWfVçBæÖW76vWÇÂtÆö6Â6–×VÆF÷"f–ÆVBâr“·2ç7F÷‚“·Ó°¢2çv÷&¶W"æöæÖW76vSÖWfVçCÓç¶6öç7B×6sÖWfVçBæFFÇVæF–æs×2çVæF–ærævWB†×6sòæ–B“¶–b‚VæF–ær—&WGW&ã¶6ÆV%F–ÖV÷WB‡VæF–ærçF–ÖW"“·2çVæF–æræFVÆWFR†×6ræ–B“¶–b†×6ræW'&÷"—VæF–ærç&V¦V7B„W'&÷"†×6ræW'&÷"’“¶VÇ6RVæF–ærç&W6öÇfR†×6rç&W7VÇB“·Ó°¢–b‡2ç7F÷VB—&WGW&â3°¢6öç7B&W7VÇCÖv—B6ÆÂ‚w7F'BrÇ²ââæ6frÆ6ÆV$7W'&VçE&æs¦fÇ6WÒ“·2æ6fs×&W7VÇBæ6fs·WFFR‡&W7VÇBÇG'VR“¶–b†6fræ†—7F÷'“òæÆVæwF‚—¶6öç7B&GFÆSÖç&öö×3òå·&ööÔf÷"‚•Óòæ&GFÆS¶&GFÆSòç6VVµGW&â„–æf–æ—G’ÇG'VR“·&W6VçE&WVW7B‚“·Ö–b†6fræ†6´Væ&ÆVB—2ç6WD†6´Væ&ÆVB‡G'VR“°¢–b‚2æ6Æ÷6VBæ†2‡2ç&ööÖ–G5³Ò’–æfö7W5&ööÓòâ‡2ç&ööÖ–G5³Ò“°¢Ò6F6‚†W'&÷"’·2ç7F÷‚“¶–b†W'&÷"æÖW76vRÓÒtÆö6Â6–×VÆF÷"6Æ÷6VBâr–æFE÷WÖW76vR‚t6÷VÆBæ÷B7F'BF†RÆö6Â&GFÆS¢r¶W'&÷"æÖW76vR“·Ð¢&WGW&â3°¢Ð ¢gVæ7F–öâ7F'E6VÆd6†ÆÆVævR†6fr’°¢–b‡v–æF÷rçöÅ6VÆbbbv–æF÷rçöÅ6VÆbæ÷fW"’¶æFE÷WÖW76vR‚t6VÆbÖ&GFÆR—2Ç&VG’'Vææ–ærâr“·&WGW&ã·Ð¢6öç7Bf÷&ÖCÖ—4æô†öÆG4&'&VDf÷&ÖB†6fræf÷&ÖB“ôäõô„ôÄE5ô$%$TEôdõ$ÔC¦6fræf÷&ÖC°¢òòæòÆöv–âÂwVW7B66÷VçBÂ76W'F–öâ&WVW7BÂ÷WFÒÂ÷"ö6†ÆÆVævRà¢'Vå6VÆe6W76–öâ‡²ââæ6frÆ†6´Væ&ÆVC§G'VRÆf÷&ÖBÇvçDæÖS¥4TÄbä$õEôäÔRÆæÖS¦çW6W#òævWCòâ‚væÖRr—ÇÂuÆ–W"wÒ“°¢Ð ¢gVæ7F–öâ&W7VÖU6VÆd6†ÆÆVævR‚’°¢F6„Æö6Ä&GFÆU&÷WF–ær‚“°¢ÆWB6fVC°¢G'’·6fVCÔ¥4ôâç'6R‡6W76–öå7F÷&vRævWD—FVÒ„Äô4Åõ4”Õõ5Dõ$R’“·Ö6F6‡·Ð¢–b‚6fVB—&WGW&ã°¢–b„FFRææ÷r‚’Ò‡6fVBç6fVDGÇÃ“å4TÄbäÔ…ôtR’·G'—·6W76–öå7F÷&vRç&VÖ÷fT—FVÒ„Äô4Åõ4”Õõ5Dõ$R“·Ö6F6‡·×&WGW&ã·Ð¢ÆWBG&–W3Ó°¢6öç7Bv—CÒ‚“Óç°¢–b‡v–æF÷ræòç&V6V—fRbbv–æF÷ræòç6VæBbbv–æF÷rä&GFÆTÆörbbFö7VÖVçBæ&öG’’°¢–b‚v–æF÷rçöÅ6VÆbÇÂv–æF÷rçöÅ6VÆbæ÷fW"—'Vå6VÆe6W76–öâ‡6fVB“°¢ÒVÇ6R–b‚²·G&–W3Ã#—6WEF–ÖV÷WB‡v—BÃS“°¢Ó°¢v—B‚“°¢Ð  ¢òòÒÒÒÒÒÒÒÒÒÒ÷W…6†÷vF÷vâw2÷vâ÷W6ò—BÖF6†W2F†R6Æ–VçB’ÒÒÒÒÒÒÒÒÒÐ ¢ÆWB6VÆe÷W6Æ72ÒçVÆÃ° ¢gVæ7F–öâ6VÆeFVÔVçG&–W2‚’°¢6öç7B÷WBÒµÓ°¢‡v–æF÷rå7F÷&vSòçFV×2ÇÂµÒ’æf÷$V6‚‚‡BÂ–æFW‚’Óâ°¢6öç7Bf÷&ÖD¶W’ÒFõ6V&6„–B‡Còæf÷&ÖB“°¢–b‚BÇÂf÷&ÖD¶W’ÇÂ6VÆe6¶VDöb‡B’’&WGW&ã°¢÷WBçW6‚‡¶–æFW‚ÂBÂf÷&ÖD¶W’Â&s¢7G&–ær‡Bæf÷&ÖB—Ò“°¢Ò“°¢&WGW&â÷WC°¢Ð ¢gVæ7F–öâvWE6VÆe÷W6Æ72‚’°¢–b‡6VÆe÷W6Æ72’&WGW&â6VÆe÷W6Æ73° ¢6VÆe÷W6Æ72Òv–æF÷rå÷WæW‡FVæB‡°¢G—S¢w6VÖ–ÖöFÂrÀ ¢WfVçG3¢°¢w7V&Ö—Bf÷&Òs¢w7V&Ö—BrÀ¢v6†ævR6VÆV7E¶æÖSÖf÷&ÖEÒs¢vf–ÆÅFV×2rÀ¢v6Æ–6²'WGFöå¶FF×öÃÖ6æ6VÅÒs¢v6æ6VÅ6VÆbrÀ¢v6Æ–6²'WGFöå¶FF×öÃ×7F÷Òs¢w7F÷6VÆbrÀ¢v6Æ–6²'WGFöå¶FF×öÃ×WFFR×6–×VÆF÷%Òs¢wWFFU6–×VÆF÷"rÀ¢ÒÀ ¢–æ—F–Æ—¦R‚’°¢6öç7B'Vææ–ærÒv–æF÷rçöÅ6VÆbbbv–æF÷rçöÅ6VÆbæ÷fW#°¢–b‡'Vææ–ær’°¢F†—2âFVÂæ‡FÖÂ€¢sÆF—b7G–ÆSÒ'v–GFƒ¦Ö–âƒ3‚Ãs‡gr’#âr°¢sÇãÇ7G&öæså6VÆbÖ&GFÆR–â&öw&W73Â÷7G&öæsãÂ÷âr°¢sÇ6Æ73Ò&'WGFöæ&"#âr°¢sÆ'WGFöâG—SÒ&'WGFöâ"FF×öÃÒ'7F÷"6Æ73Ò&'WGFöâ#å7F÷6VÆbÖ&GFÆSÂö'WGFöãâr°¢sÆ'WGFöâG—SÒ&'WGFöâ"FF×öÃÒ&6æ6VÂ"6Æ73Ò&'WGFöâ#ä6Æ÷6SÂö'WGFöããÂ÷ãÂöF—câp¢“°¢&WGW&ã°¢Ð ¢F†—2æVçG&–W2Ò6VÆeFVÔVçG&–W2‚“°¢F†—2æf÷&ÖG2ÒæWrÖ‚“°¢f÷"†6öç7BRöbF†—2æVçG&–W2’°¢–b‚F†—2æf÷&ÖG2æ†2†Ræf÷&ÖD¶W’’’°¢F†—2æf÷&ÖG2ç6WB†Ræf÷&ÖD¶W’Â·&s¢Rç&rÂæÖS¢F—7Æ”f÷&ÖDæÖR†Rç&r—Ò“°¢Ð¢Ð ¢–b‚F†—2æVçG&–W2æÆVæwF‚’°¢F†—2âFVÂæ‡FÖÂ€¢sÆF—b7G–ÆSÒ'v–GFƒ¦Ö–âƒ3‚Ãs‡gr’#ãÇå–÷RæVVBBÆV7BöæR6fVBFVÒ–âF†RFVÖ'V–ÆFW"ãÂ÷âr°¢sÇ6Æ73Ò&'WGFöæ&"#ãÆ'WGFöâG—SÒ&'WGFöâ"FF×öÃÒ&6æ6VÂ"6Æ73Ò&'WGFöâ#ä6Æ÷6SÂö'WGFöããÂ÷ãÂöF—câp¢“°¢&WGW&ã°¢Ð ¢6öç7B&Vg2Ò6VÆdÆöB…4TÄbå$Te2’ÇÂ·Ó°¢6öç7B¶W—2Ò²ââçF†—2æf÷&ÖG2æ¶W—2‚•Òç6÷'B‚†Â"’Óà¢F†—2æf÷&ÖG2ævWB†’ææÖRæÆö6ÆT6ö×&R‡F†—2æf÷&ÖG2ævWB†"’ææÖR’“°¢6öç7Bf÷&ÖD÷F–öç2Ò¶W—2æÖ‚†²’Óà¢Æ÷F–öâfÇVSÒ"G·6VÆdW62†²—Ò#âG·6VÆdW62‡F†—2æf÷&ÖG2ævWB†²’ææÖR—ÓÂö÷F–öãæ’æ¦ö–â‚rr“°¢6öç7B6VÂÒv6Æ73Ò&'WGFöâ"7G–ÆSÒ'v–GFƒ£S¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‚"s° ¢F†—2âFVÂæ‡FÖÂ€¢sÆf÷&Ò7G–ÆSÒ'v–GFƒ¦Ö‚Ö6öçFVçC¶Ö–â×v–GFƒ£#ƒƒ¶Ö‚×v–GFƒ¦6Æ2ƒgrÒC‚’#âr°¢sÇ7G–ÆS×FW‡BÖÆ–vã¦6VçFW#ãÇ7G&öæså6æF&÷ƒÂ÷7G&öæsãÂ÷âr°¢ÇãÆÆ&VÂ6Æ73Ò&Æ&VÂ#äf÷&ÖCÆ'#ãÇ6VÆV7BæÖSÒ&f÷&ÖB"G·6VÇÓâG¶f÷&ÖD÷F–öç7ÓÂ÷6VÆV7CãÂöÆ&VÃãÂ÷æ°¢ÇãÆÆ&VÂ6Æ73Ò&Æ&VÂ#å–÷W"FVÓÆ'#ãÇ6VÆV7BæÖSÒ'FVÔ"G·6VÇÓãÂ÷6VÆV7CãÂöÆ&VÃãÂ÷æ°¢ÇãÆÆ&VÂ6Æ73Ò&Æ&VÂ#ä÷öæVçBw2FVÓÆ'#ãÇ6VÆV7BæÖSÒ'FVÔ""G·6VÇÓãÂ÷6VÆV7CãÂöÆ&VÃãÂ÷æ°¢sÇ6Æ73Ò&'WGFöæ&""FF×öÂÖÆö6ÂÖ7F–öç27G–ÆSÒ&F—7Æ“¦–æÆ–æRÖfÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶v£Wƒ·v†—FR×76S¦æ÷w&#ãÆ'WGFöâG—SÒ'7V&Ö—B"6Æ73Ò&'WGFöâ#ãÇ7G&öæså7F'BÆö6Â&GFÆSÂ÷7G&öæsãÂö'WGFöãâr°¢sÆ'WGFöâG—SÒ&'WGFöâ"FF×öÃÒ&6æ6VÂ"6Æ73Ò&'WGFöâ#ä6æ6VÃÂö'WGFöãâr°¢sÆ'WGFöâG—SÒ&'WGFöâ"–CÒ'öÂ×WFFR×6–×VÆF÷""FF×öÃÒ'WFFR×6–×VÆF÷""6Æ73Ò&'WGFöâ#åWFFR6–×VÆF÷#Âö'WGFöããÂ÷ãÂöf÷&Óâr ¢“° ¢6öç7Bf÷&ÒÒF†—2âB‚vf÷&Òr•³ÒÂ7F–öç2ÒF†—2âB‚u¶FF×öÂÖÆö6ÂÖ7F–öç5Òr•³Ó°¢6öç7Bf—D7F–öç2Ò‚’Óâ°¢6öç7B66ÆRÒÖF‚æÖ–âƒÂf÷&Òæ6Æ–VçEv–GF‚ò†7F–öç2ç67&öÆÅv–GF‚ÇÂ’“°¢7F–öç2ç7G–ÆRçG&ç6f÷&Ô÷&–v–âÒvÆVgBF÷s°¢7F–öç2ç7G–ÆRçG&ç6f÷&ÒÒ66ÆRÂò66ÆR‚G·66ÆWÒ–¢rs°¢Ó°¢F†—2æ7F–öå&W6—¦RÒæWr&W6—¦Tö'6W'fW"†f—D7F–öç2“°¢F†—2æ7F–öå&W6—¦Ræö'6W'fR†f÷&Ò“°¢f—D7F–öç2‚“° ¢–b‡&Vg2æf÷&ÖD¶W’bbF†—2æf÷&ÖG2æ†2‡&Vg2æf÷&ÖD¶W’’’F†—2âB‚w6VÆV7E¶æÖSÖf÷&ÖEÒr’çfÂ‡&Vg2æf÷&ÖD¶W’“°¢F†—2æf–ÆÅFV×2†çVÆÂÂ&Vg2“°¢ÒÀ ¢òò6ÆÆVBöâf÷&ÖB6†ævR†WfVçB&rf—'7B’æBöæ6Rg&öÒ–æ—F–Æ—¦R‡&Vg26V6öæB’à¢f–ÆÅFV×2†RÂ&Vg2’°¢6öç7B¶W’ÒF†—2âB‚w6VÆV7E¶æÖSÖf÷&ÖEÒr’çfÂ‚“°¢6öç7BÆ—7BÒF†—2æVçG&–W2æf–ÇFW"‚†Vâ’ÓâVâæf÷&ÖD¶W’ÓÓÒ¶W’“°¢6öç7B÷G2ÒÆ—7BæÖ‚†Vâ’Óà¢Æ÷F–öâfÇVSÒ"G¶Vâæ–æFW‡Ò#âG·6VÆdW62‚†VâçBæföÆFW"òVâçBæföÆFW"²ròr¢rr’²VâçBææÖR—ÓÂö÷F–öãæ’æ¦ö–â‚rr“°¢6öç7BÒF†—2âB‚w6VÆV7E¶æÖS×FVÔÒr’æ‡FÖÂ†÷G2“°¢6öç7B"ÒF†—2âB‚w6VÆV7E¶æÖS×FVÔ%Òr’æ‡FÖÂ†÷G2“°¢–b‚Æ—7BæÆVæwF‚’&WGW&ã° ¢6öç7B'”æÖRÒ†æÖR’ÓâÆ—7Bæf–æB‚†Vâ’ÓâVâçBææÖRÓÓÒæÖR“°¢6öç7B–6´Ò'”æÖR‡&Vg3òææÖT’ÇÂÆ—7E³Ó°¢6öç7B–6´"Ò'”æÖR‡&Vg3òææÖT"’ÇÂÆ—7E³ÒÇÂÆ—7E³Ó°¢çfÂ…7G&–ær‡–6´æ–æFW‚’“°¢"çfÂ…7G&–ær‡–6´"æ–æFW‚’“°¢ÒÀ ¢7V&Ö—B†R’°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“°¢6öç7B¶W’ÒF†—2âB‚w6VÆV7E¶æÖSÖf÷&ÖEÒr’çfÂ‚“°¢6öç7BFVÔÒ7F÷&vRçFV×5´çVÖ&W"‡F†—2âB‚w6VÆV7E¶æÖS×FVÔÒr’çfÂ‚’•Ó°¢6öç7BFVÔ"Ò7F÷&vRçFV×5´çVÖ&W"‡F†—2âB‚w6VÆV7E¶æÖS×FVÔ%Òr’çfÂ‚’•Ó°¢6öç7Bf×BÒF†—2æf÷&ÖG2ævWB†¶W’“°¢–b‚FVÔÇÂFVÔ"ÇÂf×B’&WGW&ã° ¢6VÆe6fR…4TÄbå$Te2Â¶f÷&ÖD¶W“¢¶W’ÂæÖT¢FVÔææÖRÂæÖT#¢FVÔ"ææÖWÒ“°¢F†—2æ6Æ÷6R‚“°¢7F'E6VÆd6†ÆÆVævR‡¶f÷&ÖC¢f×Bç&rÂ6¶VD¢6VÆe6¶VDöb‡FVÔ’Â6¶VD#¢6VÆe6¶VDöb‡FVÔ"—Ò“°¢ÒÀ ¢7F÷6VÆb‚’°¢v–æF÷rçöÅ6VÆcòç7F÷òâ‡¶f÷&fV—C¢G'VWÒ“°¢F†—2æ6Æ÷6R‚“°¢ÒÀ ¢&VÖ÷fR‚’°¢F†—2æ7F–öå&W6—¦SòæF—66öææV7B‚“°¢&WGW&âv–æF÷rå÷Wç&÷F÷G—Rç&VÖ÷fRæÇ’‡F†—2Â&wVÖVçG2“°¢ÒÀ ¢WFFU6–×VÆF÷"†R’°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“°¢÷Vå6–×VÆF÷%WFFW"†Ræ7W'&VçEF&vWB“°¢ÒÀ ¢6æ6VÅ6VÆb‚’°¢F†—2æ6Æ÷6R‚“°¢ÒÀ¢Ò“° ¢&WGW&â6VÆe÷W6Æ73°¢Ð ¢gVæ7F–öâ÷Vå6VÆd6†ÆÆVævU÷W‚’°¢–b‚v–æF÷ræòæFE÷WÇÂv–æF÷rå÷W’&WGW&ã°¢æFE÷W†vWE6VÆe÷W6Æ72‚’“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒÖ–âÖVçR'WGFöâ†&VÆ÷rF÷W&æÖVçG2’ÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ–ç7FÆÅ6VÆd6†ÆÆVævT'WGFöâ‚’°¢–b„•5ôDÔtUô4Ä2’&WGW&ã° ¢6öç7BF÷W&æÖVçG2ÒFö7VÖVçBçVW'•6VÆV7F÷"‚ræÖVçVw&÷W'WGFöå·fÇVSÒ"÷6ÖöwF÷W'2%Òr“°¢6öç7Bw&÷WÒF÷W&æÖVçG3òæ6Æ÷6W7B‚ræÖVçVw&÷Wr“°¢–b‚w&÷WÇÂw&÷WçVW'•6VÆV7F÷"‚r7öÂ×6VÆbÖ6†ÆÆVævRr’’&WGW&ã° ¢6öç7B'WGFöâÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“°¢'WGFöâçG—RÒv'WGFöâs°¢'WGFöâæ–BÒwöÂ×6VÆbÖ6†ÆÆVævRs°¢'WGFöâæ6Æ74æÖRÒv'WGFöâÖ–æÖVçSBs²òò6ÖRÆöö²2F÷W&æÖVçG0¢ö&¦V7Bæ76–vâ†'WGFöâç7G–ÆRÂ°¢7W'6÷#¢wö–çFW"rÀ¢F—7Æ“¢v–æÆ–æRÖfÆW‚rÀ¢Æ–vä—FV×3¢v6VçFW"rÀ¢§W7F–g”6öçFVçC¢v6VçFW"rÀ¢FW‡DÆ–vã¢v6VçFW"rÀ¢FF–æt&Æö6³¢sG‚rÀ¢Ò“°¢'WGFöâçFW‡D6öçFVçBÒu6æF&÷‚s°¢'WGFöâæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“°¢G'’²÷Vå6VÆd6†ÆÆVævU÷W‚“²Ò6F6‚†W'"’²6öç6öÆRæW'&÷"‚u·6VÆeÒ÷Wf–ÆVC¢rÂW'"“²Ð¢Ò“° ¢6öç7B&÷rÒFö7VÖVçBæ7&VFTVÆVÖVçB‚wr“°¢&÷ræVæD6†–ÆB†'WGFöâ“°¢6öç7BgFW"ÒF÷W&æÖVçG2æ6Æ÷6W7B‚wr“°¢–b†gFW"’gFW"ægFW"‡&÷r“²VÇ6Rw&÷WæVæD6†–ÆB‡&÷r“°¢Ð  ¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ¢òò”Õõ%Bdõ$Ô@¢òò7FR"ö6†ÆÆVævRÆf÷&ÖCâÇ'VÆW3â"†÷"#Æf÷&ÖCäÇ'VÆW3â"Â÷"§W7B'VÆW2’æBF†P¢òò÷VâFVÒw2f÷&ÖB&V6öÖW2F†B7W7FöÒ×'VÆW2f÷&ÖBà¢òòÒÖöG26öÖRg&öÒF†R'VÆRæÖW2‚&&Fæ&ö÷7FVFÖöB"âââ¢òòÒ"Õ‚"&ç2Â"µ‚"Væ&ç2æB"¥‚"&W7G&–7G2öâF÷öbF†R&6Rf÷&ÖBw2÷vâ&æÆ—7@¢òò‡6VRvWDÖW&vVD&ç2’Â6òvöFÇ’v–gBw2vöG2–æ6ÇVFR–÷W""¢"ö¼:–Ööà¢òò6f–æræBW‡÷'F–ær&RF†Ræ÷&ÖÂ6Æ–VçBw2¦ö#¢—B—2§W7Bf÷&ÖB7G&–ærà¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ ¢6öç7BÖöDÆ&VÂÒ†ÖöB’ÓâÔôEôDTd”ä•D”ôåô%•ô”BævWB†ÖöB“òæÆ&VÂÇÂÖöC°¢6öç7B—4&å'VÆRÒ‡Fö¶Vâ’Óâõå²²¢ÕÒòçFW7B‡Fö¶Vâ“°¢6öç7B7V6‚Ò‡FW‡B’Óâ7G&–ær‡FW‡BÇÂrr’ç&WÆ6R‚õÇ2²örÂrr’çG&–Ò‚“° ¢6öç7B5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’ÒwöÂÖ7W7FöÒÖf÷&ÖBÖÆ&VÇ2s°¢6öç7B„”DDTåô”Õõ%DTEôdõ$ÔE5ô´U’ÒwöÂÖ†–FFVâÖ–×÷'FVBÖf÷&ÖG2s°¢6öç7BDTÄUDTEô”Õõ%DTEôdõ$ÔE5ô´U’ÒwöÂÖFVÆWFVBÖ–×÷'FVBÖf÷&ÖG2s°¢6öç7BTÅE$ôÔ•…ôdõ$ÔBÒvvVã—VÇG&Ö—†æFÖVvs°¢gVæ7F–öâ7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB’°¢6öç7B¶&6RÂ'VÆW5ÒÒ7G&–ær†f÷&ÖBÇÂrr’ç7Æ—B‚tr“°¢–b‚'VÆW2’&WGW&ârs°¢&WGW&â7G&–ær†f÷&ÖB’çG&–Ò‚“°¢Ð¢gVæ7F–öâvWD7W7FöÔf÷&ÖDÆ&VÇ2‚’°¢G'’°¢6öç7BÆ&VÇ2Ò¥4ôâç'6R†Æö6Å7F÷&vRævWD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’’ÇÂw·Òr“°¢&WGW&âÆ&VÇ2bbG—VöbÆ&VÇ2ÓÓÒvö&¦V7Brbb'&’æ—4'&’†Æ&VÇ2’òÆ&VÇ2¢·Ó°¢Ò6F6‚†R’°¢&WGW&â·Ó°¢Ð¢Ð¢ÆWB7W7FöÔÆ&VÅ&VD66†RÒ·&s¢çVÆÂÂÆ&VÇ3¢·×Ó°¢gVæ7F–öâvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB’°¢6öç7B¶W’Ò7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB“°¢–b‚¶W’’&WGW&ârs°¢G'’°¢6öç7B&rÒÆö6Å7F÷&vRævWD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’’ÇÂw·Òs°¢–b‡&rÓÒ7W7FöÔÆ&VÅ&VD66†Rç&r’°¢6öç7BÆ&VÇ2Ò¥4ôâç'6R‡&r“°¢7W7FöÔÆ&VÅ&VD66†RÒ·&rÂÆ&VÇ3¢Æ&VÇ2bbG—VöbÆ&VÇ2ÓÓÒvö&¦V7Brbb'&’æ—4'&’†Æ&VÇ2’òÆ&VÇ2¢·×Ó°¢Ð¢&WGW&â7G&–ær†7W7FöÔÆ&VÅ&VD66†RæÆ&VÇ5¶¶W•ÒÇÂrr’çG&–Ò‚“°¢Ò6F6‚²&WGW&ârs²Ð¢Ð¢gVæ7F–öâ6fT7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖBÂÆ&VÂÂ&WÆ6–æsÖçVÆÂ’°¢6öç7B¶W’Ò7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB“°¢–b‚¶W’’&WGW&ã°¢6öç7BæÖTW'&÷#Ö7W7FöÔf÷&ÖDæÖTW'&÷"†f÷&ÖBÆÆ&VÂÇ&WÆ6–ær“¶–b†æÖTW'&÷"—F‡&÷ræWrW'&÷"†æÖTW'&÷"“°¢6öç7B7F—fSÖ7F—fT–×÷'FVDf÷&ÖD6öFW2‚“°¢–b‚7F—fRæ–æ6ÇVFW2†¶W’’—¶7F—fRçW6‚†¶W’“·G'—¶Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ7F—fRÖ–×÷'FVBÖf÷&ÖG2×crÄ¥4ôâç7G&–æv–g’†7F—fR’“·Ö6F6‚†R—·×Ð¢6öç7BÆ&VÇ2ÒvWD7W7FöÔf÷&ÖDÆ&VÇ2‚“°¢6öç7B6ÆVâÒ7V6‚†Æ&VÂ“° ¢–b†6ÆVâ’Æ&VÇ5¶¶W•ÒÒ6ÆVã°¢VÇ6RFVÆWFRÆ&VÇ5¶¶W•Ó°¢G'’²Æö6Å7F÷&vRç6WD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’Â¥4ôâç7G&–æv–g’†Æ&VÇ2’“²Ð¢6F6‚†R’²6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷B6fR7W7FöÒf÷&ÖBæÖS¢rÂR“²Ð¢–b†6ÆVâ’°¢6öç7B†–FFVâÒvWD†–FFVä–×÷'FVDf÷&ÖD¶W—2‚’æf–ÇFW"‚†VçG'’’ÓâVçG'’ÓÒ¶W’“°¢G'’²Æö6Å7F÷&vRç6WD—FVÒ„„”DDTåô”Õõ%DTEôdõ$ÔE5ô´U’Â¥4ôâç7G&–æv–g’††–FFVâ’“²Ð¢6F6‚†R’²6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷B&W7F÷&R–×÷'FVBf÷&ÖC¢rÂR“²Ð¢6öç7BFVÆWFVBÒvWDFVÆWFVD–×÷'FVDf÷&ÖD¶W—2‚’æf–ÇFW"‚†VçG'’’ÓâVçG'’ÓÒ¶W’“°¢G'’²Æö6Å7F÷&vRç6WD—FVÒ„DTÄUDTEô”Õõ%DTEôdõ$ÔE5ô´U’Â¥4ôâç7G&–æv–g’†FVÆWFVB’“²Ð¢6F6‚†R’²6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷B&W7F÷&R–×÷'FVBf÷&ÖC¢rÂR“²Ð¢Ð¢Ð ¢gVæ7F–öâvWD†–FFVä–×÷'FVDf÷&ÖD¶W—2‚’°¢G'’°¢6öç7B¶W—2Ò¥4ôâç'6R†Æö6Å7F÷&vRævWD—FVÒ„„”DDTåô”Õõ%DTEôdõ$ÔE5ô´U’’ÇÂuµÒr“°¢&WGW&â'&’æ—4'&’†¶W—2’ò¶W—2æf–ÇFW"‚†¶W’’ÓâG—Vöb¶W’ÓÓÒw7G&–ærr’¢µÓ°¢Ò6F6‚†R’²&WGW&âµÓ²Ð¢Ð ¢gVæ7F–öâvWDFVÆWFVD–×÷'FVDf÷&ÖD¶W—2‚’°¢G'’°¢6öç7B¶W—2Ò¥4ôâç'6R†Æö6Å7F÷&vRævWD—FVÒ„DTÄUDTEô”Õõ%DTEôdõ$ÔE5ô´U’’ÇÂuµÒr“°¢&WGW&â'&’æ—4'&’†¶W—2’ò¶W—2æf–ÇFW"‚†¶W’’ÓâG—Vöb¶W’ÓÓÒw7G&–ærr’¢µÓ°¢Ò6F6‚†R’²&WGW&âµÓ²Ð¢Ð ¢gVæ7F–öâ–×÷'FVDf÷&ÖD¶W’†f÷&ÖB’°¢&WGW&â7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB’ÇÂ7G&–ær†f÷&ÖBÇÂrr’çG&–Ò‚“°¢Ð ¢gVæ7F–öâ–×÷'FVD7W7FöÔf÷&ÖG2‡¶–æ6ÇVFT†–FFVâÒfÇ6WÒÒ·Ò’°¢6öç7B†–FFVâÒæWr6WB†vWD†–FFVä–×÷'FVDf÷&ÖD¶W—2‚’“°¢6öç7BFVÆWFVBÒæWr6WB†vWDFVÆWFVD–×÷'FVDf÷&ÖD¶W—2‚’“°¢6öç7B'”¶W’ÒæWrÖ‚“°¢f÷"†6öç7Bf÷&ÖBöb7F—fT–×÷'FVDf÷&ÖD6öFW2‚’’°¢6öç7BÆ&VÃÖvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB—ÇÆF—7Æ”f÷&ÖDæÖR†f÷&ÖB“°¢6öç7B¶W’Ò–×÷'FVDf÷&ÖD¶W’†f÷&ÖB“°¢–b‚¶W’ÇÂFVÆWFVBæ†2†¶W’’’6öçF–çVS°¢'”¶W’ç6WB†¶W’Â¶f÷&ÖBÂ¶W’ÂÆ&VÃ¢7V6‚†Æ&VÂ’Â†–FFVã¢†–FFVâæ†2†¶W’—Ò“°¢Ð¢f÷"†6öç7BFVÒöbv–æF÷rå7F÷&vSòçFV×2ÇÂµÒ’°¢6öç7Bf÷&ÖBÒ7G&–ær‡FVÓòæf÷&ÖBÇÂrr“°¢6öç7B¶W’Ò7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB“°¢–b‚¶W’ÇÂFVÆWFVBæ†2†¶W’’ÇÂ'”¶W’æ†2†¶W’’’6öçF–çVS°¢'”¶W’ç6WB†¶W’Â¶f÷&ÖC¢¶W’Â¶W’ÂÆ&VÃ¢F—7Æ”f÷&ÖDæÖR†¶W’’Â†–FFVã¢†–FFVâæ†2†¶W’—Ò“°¢Ð¢&WGW&â²ââæ'”¶W’çfÇVW2‚•Ð¢æf–ÇFW"‚†VçG'’’ÓâVçG'’æÆ&VÂbb†–æ6ÇVFT†–FFVâÇÂVçG'’æ†–FFVâ’¢ç6÷'B‚†Â"’ÓâæÆ&VÂæÆö6ÆT6ö×&R†"æÆ&VÂ’ÇÂæf÷&ÖBæÆö6ÆT6ö×&R†"æf÷&ÖB’“°¢Ð ¢òò6†÷vF÷vâw26¶VB×FVÒ7F÷&vRW6W2f÷&ÖEÖæÖWÇFVÖâ7W7FöÒ×'VÆP¢òòf÷&ÖB6â—G6VÆb6öçF–âF†÷6RFVÆ–Ö—FW'2Âv†–6‚Ö¶W2—G2÷vâÆöFW ¢òò7Æ—BF†RÆ–æR–âF†Rw&öærÆ6RöâF†RæW‡BvRÆöBâ7F÷&R7V6€¢òòf÷&ÖG2&V†–æBFVÆ–Ö—FW"×6fRFö¶VâæBFV6öFRF†VÒgFW"Vç6¶–ærà¢6öç7B5Dõ$TEô5U5DôÕôdõ$ÔEõ$Td•‚ÒwöÆ7W7FöÖf×Eòs°¢gVæ7F–öâVæ6öFU7F÷&VD7W7FöÔf÷&ÖB†f÷&ÖB’°¢6öç7BFW‡BÒ7G&–ær†f÷&ÖB“°¢òò÷&F–æ'’7W7FöÒ'VÆW2&R6fR–â6†÷vF÷vâw2FVÒÖWFFFâöæÇ¢òòVæ6öFRv†VâF†Rf÷&ÖB—G6VÆb6öçF–ç2ÖWFFFFVÆ–Ö—FW#²¶VW–æp¢òòæ÷&ÖÂf÷&ÖG2&VF&ÆR&WfVçG2÷VRFö¶Vç2ÆV¶–ærF‡&÷Vv‚–b¢òòW6W'67&—BWFFR&6W2F†RFVÒw2–æ—F–ÂVç6²à¢–b‚FW‡Bæ–æ6ÇVFW2‚tr’’&WGW&âf÷&ÖC°¢G'’°¢6öç7BVæ6öFVBÒ'Fö‡VæW66R†Væ6öFUU$”6ö×öæVçB‡FW‡B’’¢ç&WÆ6R‚õÂ²örÂrÒr’ç&WÆ6R‚õÂòörÂuòr’ç&WÆ6R‚óÒ²BörÂrr“°¢òò&W6W'fRF†R7GVÂvVâ&Vf—‚6ò6†÷vF÷vâw2æF—fRVç6¶W ¢òò76–vç2F†R&–v‡BvVæW&F–öâ¦&Vf÷&R¢÷W"FV6öFW"'Vç2à¢&WGW&âvVâG¶f÷&ÖDvVæW&F–öâ‡FW‡BÂv–æF÷räFWƒòævVâÇÂ’—ÒGµ5Dõ$TEô5U5DôÕôdõ$ÔEõ$Td•‡ÒG¶Væ6öFVGÖ°¢Ò6F6‚†R’°¢&WGW&âf÷&ÖC°¢Ð¢Ð¢gVæ7F–öâFV6öFU7F÷&VD7W7FöÔf÷&ÖB†f÷&ÖB’°¢6öç7B&Vf—‚Òõâƒó¦vVåÆB²“÷öÆ7W7FöÖf×EòòæW†V2…7G&–ær†f÷&ÖBÇÂrr’“òå³Ó°¢–b‚&Vf—‚’&WGW&âf÷&ÖC°¢G'’°¢6öç7BVæ6öFVBÒ7G&–ær†f÷&ÖB’ç6Æ–6R‡&Vf—‚æÆVæwF‚¢ç&WÆ6R‚òÒörÂr²r’ç&WÆ6R‚õòörÂròr“°¢6öç7BFFVBÒVæ6öFVB²sÒrç&WVB‚ƒBÒVæ6öFVBæÆVæwF‚RB’RB“°¢&WGW&âFV6öFUU$”6ö×öæVçB†W66R†Fö"‡FFVB’’“°¢Ò6F6‚†R’°¢&WGW&âf÷&ÖC°¢Ð¢Ð ¢gVæ7F–öâ&V6÷fW$'&ö¶Vä7W7FöÔf÷&ÖEFV×2‚’°¢6öç7B7F÷&vRÒv–æF÷rå7F÷&vS°¢–b‚'&’æ—4'&’‡7F÷&vSòçFV×2’ÇÂ7F÷&vRçFV×2æÆVæwF‚’&WGW&âfÇ6S°¢ÆWB6¶VBÒrs°¢G'’°¢6¶VBÒÆö6Å7F÷&vRævWD—FVÒ‚w6†÷vF÷vå÷FV×5öÆö6Âr’ÇÂÆö6Å7F÷&vRævWD—FVÒ‚w6†÷vF÷vå÷FV×2r’ÇÂrs°¢Ò6F6‚†R’²&WGW&âfÇ6S²Ð¢–b‚6¶VBÇÂ6¶VBæ–æ6ÇVFW2‚tr’’&WGW&âfÇ6S° ¢ÆWB6†ævVBÒfÇ6S°¢f÷"†6öç7BÆ–æRöb6¶VBç7Æ—B‚uÆâr’’°¢6öç7Bf—'7E—RÒÆ–æRæ–æFW„öb‚wÂr“°¢6öç7Bf÷&ÖE7F'BÒõåÆBµÅ²òçFW7B†Æ–æR’òÆ–æRæ–æFW„öb‚u²r’²¢°¢6öç7B6Æ÷6RÒÆ–æRæ–æFW„öb‚uÒrÂf÷&ÖE7F'B“°¢6öç7BFVÕ—RÒ6Æ÷6RãÒòÆ–æRæ–æFW„öb‚wÂrÂ6Æ÷6R²’¢Ó°¢–b†f—'7E—RÂÇÂ6Æ÷6RÂÇÂFVÕ—RÂÇÂ6Æ÷6RÃÒf—'7E—R’6öçF–çVS°¢6öç7Bf÷&ÖBÒÆ–æRç6Æ–6R†f÷&ÖE7F'BÂ6Æ÷6R“°¢–b‚f÷&ÖBæ–æ6ÇVFW2‚tr’’6öçF–çVS° ¢òòW†—7F–ær6Æ–VçBfW'6–öç2Ö’†fR'6VBF†Rf—'7B—R–ç6–FP¢òòF†Rf÷&ÖB2F†RFVÒ6W&F÷"â—G2–âÖÖVÖ÷'’FVÒf–VÆBF†Và¢òò6öçF–ç2F†R&VÖ–æFW"öbF†R÷&–v–æÂ6W&–Æ—¦VBÆ–æRà¢6öç7B'&ö¶Vå&VÖ–æFW"ÒÆ–æRç6Æ–6R†f—'7E—R²“°¢6öç7BVçG'’Ò7F÷&vRçFV×2æf–æB‚‡FVÒ’ÓâFVÓòçFVÒÓÓÒ'&ö¶Vå&VÖ–æFW"“°¢–b‚VçG'’’6öçF–çVS° ¢6öç7BÆö6F–öâÒÆ–æRç6Æ–6R†6Æ÷6R²ÂFVÕ—R“°¢6öç7B6Æ6‚ÒÆö6F–öâæÆ7D–æFW„öb‚ròr“°¢VçG'’æf÷&ÖBÒf÷&ÖC°¢VçG'’ææÖRÒ6Æ6‚ãÒòÆö6F–öâç6Æ–6R‡6Æ6‚²’¢Æö6F–öã°¢VçG'’æföÆFW"Ò6Æ6‚ãÒòÆö6F–öâç6Æ–6RƒÂ6Æ6‚’¢rs°¢VçG'’çFVÒÒÆ–æRç6Æ–6R‡FVÕ—R²“°¢VçG'’ævVâÒf÷&ÖDvVæW&F–öâ†f÷&ÖBÂVçG'’ævVâÇÂv–æF÷räFWƒòævVâÇÂ’“°¢6†ævVBÒG'VS°¢Ð¢&WGW&â6†ævVC°¢Ð ¢òò7W7FöÒ6†ÆÆVævRFV×2&RÆö6Â6÷–W3¢&WF–æ–ær6Æ÷VB”BÆWG2F†P¢òòæW‡B&VÆöBF÷væÆöBF†RöÆB6W'fW"&÷7FW"÷fW"F†RVF—FVBÆö6Â6÷’à¢gVæ7F–öâÆö6Æ—¦T–×÷'FVEFVÒ‡FVÒ’°¢–b‚FVÓòçFVÖ–BÇÂ7G&–ær‡FVÒæf÷&ÖBÇÂrr’æ–æ6ÇVFW2‚tr’’&WGW&âfÇ6S°¢òò–ç7V7B6W&–Æ—¦VBf–VÆG3¢Vç6µFVÒf–ÆÇ2–âFVfVÇB&–Æ—F–W2À¢òòv†–6‚v÷VÆBÖ¶R7V6–W2ÖöæÇ’6W'fW"&Wf–WrÆöö²6ö×ÆWFRà¢6öç7B6ö×ÆWFRÒFVÒæÆöFVBÓÓÒG'VRÇÂ7G&–ær‡FVÒçFVÒÇÂrr’ç7Æ—B‚uÒr’ç6öÖR†Æ–æRÓà¢Æ–æRç7Æ—B‚wÂr’ç6Æ–6Rƒ"Âr’ç6öÖR†f–VÆBÓâf–VÆB’“°¢òò&VÖ÷FRÆ—7BVçG&–W26öçF–â7V6–W2ÖöæÇ’&Wf–Ww2Âæ÷BgVÆÂ6WG2à¢òòÆVfRF†÷6RÆ–æ¶VBVçF–ÂF†V—"6ö×ÆWFR&÷7FW"†2&VVâF÷væÆöFVBà¢–b‚6ö×ÆWFR’&WGW&âfÇ6S°¢FVÆWFRFVÒçFVÖ–C°¢FVÒæÆöFVBÒG'VS°¢&WGW&âG'VS°¢Ð ¢6öç7B7F÷&vTÖ–w&F–öå7FFRÒæWrvV´Ö‚“°¢gVæ7F–öâF6„7W7FöÔf÷&ÖE7F÷&vR‚’°¢6öç7B7F÷&vRÒv–æF÷rå7F÷&vS°¢–b‚7F÷&vR’&WGW&âfÇ6S°¢6öç7B6¶VBÒF6„ÖWF†öB‡7F÷&vRÂw6´ÆÅFV×2rÂuõ÷öÅ6fT7W7FöÔf÷&ÖE6²rÂ†÷&–v–æÂ’Óà¢gVæ7F–öâ‡FV×2’°¢6öç7B6fUFV×2Ò‡FV×2ÇÂµÒ’æÖ‚‡FVÒ’Óâ°¢–b‚FVÓòæf÷&ÖCòæ–æ6ÇVFW2‚tr’’&WGW&âFVÓ°¢Æö6Æ—¦T–×÷'FVEFVÒ‡FVÒ“°¢òòæF—fR6¶–ær6öÖÖ—G27F÷&vRæ7F—fU6WDÆ—7BöçFòF†—2W†7@¢òòö&¦V7Bâ6¶–ær6ÆöæRÆVfW2F†RÆ—fRFVÒV×G’÷7FÆS°¢òògFW"F†RVF—F÷"6Æ÷6W2ÂÆFW"6fR6âW&6R—G2ö¶VÖöâà¢6öç7B6¶VBÒ7F÷&vRævWE6¶VEFVÒ‡FVÒ“°¢&WGW&â²ââçFVÒÂFVÓ§6¶VBÂ–6öä66†S§FVÒæ–6öä66†RÓÓÒrròrr¢FVÒæ–6öä66†RÀ¢f÷&ÖC¦Væ6öFU7F÷&VD7W7FöÔf÷&ÖB‡FVÒæf÷&ÖB—Ó°¢Ò“°¢&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2Â6fUFV×2“°¢Ò“°¢6öç7BVç6¶VBÒF6„ÖWF†öB‡7F÷&vRÂwVç6´ÆÅFV×2rÂuõ÷öÅ6fT7W7FöÔf÷&ÖEVç6²rÂ†÷&–v–æÂ’Óà¢gVæ7F–öâ‚ââæ&w2’°¢6öç7BFV×2Ò÷&–v–æÂæÇ’‡F†—2Â&w2“°¢–b‚'&’æ—4'&’‡FV×2’’&WGW&âFV×3°¢f÷"†6öç7BFVÒöbFV×2’°¢–b‚FVÒ’6öçF–çVS°¢6öç7BFV6öFVBÒFV6öFU7F÷&VD7W7FöÔf÷&ÖB‡FVÒæf÷&ÖB“°¢–b†FV6öFVBÓÒFVÒæf÷&ÖB’°¢FVÒæf÷&ÖBÒFV6öFVC°¢FVÒævVâÒf÷&ÖDvVæW&F–öâ†FV6öFVBÂFVÒævVâÇÂv–æF÷räFWƒòævVâÇÂ’“°¢Ð¢Æö6Æ—¦T–×÷'FVEFVÒ‡FVÒ“°¢Ð¢&WGW&âFV×3°¢Ò“°¢òò7F÷&vRÖ’†fRVç6¶VB—G2FV×2&Vf÷&RF†—2F6‚v2–ç7FÆÆVBà¢òòFV6öFRÆVv7’Fö¶Vç2–âF†RÆ—fR'&’FöòÂW7V6–ÆÇ’gFW"67&—@¢òòWFFRv†W&RF†RVç6²†öö²6â÷F†W'v—6RÖ—72F†Rf—'7BÆöBà¢6öç7BFV×2Ò7F÷&vRçFV×3°¢ÆWB&W—&VDæÖW3ÖfÇ6S°¢f÷"†6öç7BFVÒöbFV×7ÇÅµÒ—¶6öç7Bf÷&ÖCÕ7G&–ær‡FVÓòæf÷&ÖGÇÂrr“¶–b‚f÷&ÖBæ–æ6ÇVFW2‚tr—ÇÂf÷&ÖBæ–æ6ÇVFW2‚ròr’–6öçF–çVS°¢6öç7B&Vf—ƒÖf÷&ÖBç6Æ–6R†f÷&ÖBæÆ7D–æFW„öb‚ròr’³’²‡FVÒæ66—G“ÓÓÓ#CòrÖ&÷…Òs¢uÒr“°¢–b…7G&–ær‡FVÒææÖWÇÂrr’ç7F'G5v—F‚‡&Vf—‚’—·FVÒææÖS×FVÒææÖRç6Æ–6R‡&Vf—‚æÆVæwF‚“·&W—&VDæÖW3×G'VS·×Ð¢–b‡&W—&VDæÖW2—7F÷&vRç6fUFV×3òâ‚“°¢6öç7BÖ–w&FVBÒ7F÷&vTÖ–w&F–öå7FFRævWB‡7F÷&vR“°¢–b†Ö–w&FVCòçFV×2ÓÓÒFV×2bbÖ–w&FVCòæÆVæwF‚ÓÓÒFV×3òæÆVæwF‚’&WGW&â6¶VBbbVç6¶VC°¢ÆWBFV6öFVDW†—7F–ærÒfÇ6S°¢f÷"†6öç7BFVÒöbFV×2ÇÂµÒ’°¢–b‚FVÒ’6öçF–çVS°¢–b†Æö6Æ—¦T–×÷'FVEFVÒ‡FVÒ’’FV6öFVDW†—7F–ærÒG'VS°¢6öç7BFV6öFVBÒFV6öFU7F÷&VD7W7FöÔf÷&ÖB‡FVÒæf÷&ÖB“°¢–b†FV6öFVBÓÓÒFVÒæf÷&ÖB’6öçF–çVS°¢FVÒæf÷&ÖBÒFV6öFVC°¢FVÒævVâÒf÷&ÖDvVæW&F–öâ†FV6öFVBÂFVÒævVâÇÂv–æF÷räFWƒòævVâÇÂ’“°¢Æö6Æ—¦T–×÷'FVEFVÒ‡FVÒ“°¢FV6öFVDW†—7F–ærÒG'VS°¢Ð¢–b†FV6öFVDW†—7F–ær’7F÷&vRç6fUFV×3òâ‚“°¢6öç7B&V6÷fW&VBÒ&V6÷fW$'&ö¶Vä7W7FöÔf÷&ÖEFV×2‚“°¢–b‡&V6÷fW&VB’7F÷&vRç6fUFV×3òâ‚“°¢òòÆFRÖÆöFVB÷&WÆ6VB'&—2æBæWvÇ’FFVBFV×2&R7F–ÆÂ6†V6¶VBà¢7F÷&vTÖ–w&F–öå7FFRç6WB‡7F÷&vRÂ·FV×2ÂÆVæwFƒ¢FV×3òæÆVæwF‡Ò“°¢&WGW&â6¶VBbbVç6¶VC°¢Ð ¢òò&æF–öæÆFW†vöFÇ–v–gB"Óâ&vVã–æF–öæÆFW†vöFÇ–v–gB"‡F†R6Æ–VçBw2÷vâf÷&ÖB–B’Â÷"çVÆÂà¢gVæ7F–öâ&W6öÇfTf÷&ÖD¶W’‡FW‡BÂ&VfW'&VDvVæW&F–öâÒçVÆÂ’°¢6öç7B&rÒ7G&–ær‡FW‡BÇÂrr’çG&–Ò‚“°¢6öç7B–BÒFõ6V&6„–B‡&r“°¢–b‚–B’&WGW&âçVÆÃ°¢6öç7Bf÷&ÖG2Òv–æF÷rä&GFÆTf÷&ÖG2ÇÂ·Ó°¢–b†f÷&ÖG5¶–EÒ’&WGW&â–C°¢–b†–BÓÓÒvæö†öÆG6&'&VBr’&WGW&âäõô„ôÄE5ô$%$TEôdõ$ÔC° ¢òò%´vVâEÒõR"Â$vVâBõR"ÂæB&vVãF÷R"&W6öÇfRFòF†R6ÖR¶W’à¢6öç7BÆ&VÆÆVBÒõâƒó¥ÅµÇ2¦vVåÇ2¢…ÆB²•Ç2¥Å×ÆvVåÇ2¢…ÆB²’•Ç2¢‚â²’Bö’æW†V2‡&r“°¢–b†Æ&VÆÆVB’°¢6öç7BvVâÒçVÖ&W"†Æ&VÆÆVE³ÒÇÂÆ&VÆÆVE³%Ò“°¢6öç7B7Vff—‚ÒFõ6V&6„–B†Æ&VÆÆVE³5Ò“°¢–b„çVÖ&W"æ—4–çFVvW"†vVâ’bbvVââbb7Vff—‚’&WGW&âvVâG¶vVçÒG·7Vff—‡Ö°¢Ð¢6öç7BW‡Æ–6—DvVâÒõævVâ…ÆB²’‚â²’BòæW†V2†–B“°¢–b†W‡Æ–6—DvVâ’&WGW&â–C²òò¶VWFVÆ–&W&FR7W7FöÒöÆVv7’vVæW&F–öâ”G0¢6öç7B7W"ÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓ°¢6öç7B&VfW'&VBÒ&VfW'&VDvVæW&F–öâóòf÷&ÖDvVæW&F–öâ†7W#òæf÷&ÖBÂ7W#òævVâ“°¢–b„çVÖ&W"æ—4–çFVvW"‡&VfW'&VB’bbf÷&ÖG5¶vVâG·&VfW'&VGÒG¶–GÖÒ’&WGW&âvVâG·&VfW'&VGÒG¶–GÖ° ¢òò6fVBæÖW2&W6öÇfRF‡&÷Vv‚F†V—"÷vâ7F÷&vRÂæ÷Bf¶RæF—fP¢òò&Vv—7G'’VçG&–W2â¶VW–×÷'FVBÖæÖR7W÷'BgFW"–6¶W"6ÆVçWà¢6öç7BæÖVD7W7FöÓÔö&¦V7BæVçG&–W2†vWD7W7FöÔf÷&ÖDÆ&VÇ2‚’’æf–ÇFW"‚…¶6öFRÆÆ&VÅÒ“Óæ6öFRæ–æ6ÇVFW2‚tr’bgFõ6V&6„–B†Æ&VÂ“ÓÓÖ–B“°¢–b†æÖVD7W7FöÒæÆVæwFƒÓÓÓ—&WGW&âæÖVD7W7FöÕ³Õ³Ó°¢òòÇ6ò66WBF†R6Æ–VçBf÷&ÖBw2F—7Æ’æÖR†Rærâ$vVâBUR"’à¢6öç7BæÖT†—BÒö&¦V7Bæ¶W—2†f÷&ÖG2’æf–æB‚†¶W’’ÓâFõ6V&6„–B†f÷&ÖG5¶¶W•ÓòææÖR’ÓÓÒ–B“°¢–b†æÖT†—B’&WGW&âæÖT†—C°¢6öç7BvVäöbÒ†¶W’’Óâf÷&ÖDvVæW&F–öâ†¶W’Â’ÇÂ°¢6öç7B†—G2Òö&¦V7Bæ¶W—2†f÷&ÖG2’æf–ÇFW"‚†¶W’’Óâ7G&—vVâ†¶W’’ÓÓÒ–B¢ç6÷'B‚†Â"’ÓâvVäöb†"’ÒvVäöb†’“°¢&WGW&â†—G5³ÒÇÂçVÆÃ°¢Ð ¢òò$æF–öæÂFW‚vöFÇ’v–gB"ò$æF–öæÂFW‚vöFÇ’v–gB²7W7FöÒ#¢v†BF†RT’6ÆÇ2f÷&ÖBà¢gVæ7F–öâF—7Æ”f÷&ÖDæÖR†f÷&ÖB’°¢6öç7B¶&6RÂ'VÆW5ÒÒ7G&–ær†f÷&ÖBÇÂrr’ç7Æ—B‚tr“°¢6öç7B&6T¶W’Ò&W6öÇfTf÷&ÖD¶W’†&6R’ÇÂ&6S°¢òò¶VW†—7F÷&–6ÂvVæW&F–öâÆ&VÇ2f—6–&ÆS¢vVâ2õR7W7FöÒFVÐ¢òò×W7Bæ÷B&R6öægW6VBv—F‚7W'&VçBÖvVæW&F–öâõRFVÒà¢6öç7Böff–6–ÄæÖRÒ7G&–ær‡v–æF÷rä&GFÆTf÷&ÖG3òå¶&6T¶W•ÓòææÖRÇÂ&6T¶W’“°¢6öç7BvVâÒf÷&ÖDvVæW&F–öâ†&6T¶W’“°¢6öç7BÆ–äæÖRÒöff–6–ÄæÖRç&WÆ6R‚õåÅ´vVåÇ2µÆBµÅÕÇ2¢ö’Ârr“°¢6öç7BæÖRÒvVâbbvVâÓÒ‡v–æF÷räFWƒòævVâÇÂ’’ò´vVâG¶vVçÕÒG·Æ–äæÖWÖ¢Æ–äæÖS°¢&WGW&â'VÆW2bb'VÆW2çG&–Ò‚’òvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB’ÇÂæÖR²r²7W7FöÒr¢æÖS°¢Ð ¢gVæ7F–öâFV6÷&FT–×÷'FVDf÷&ÖE–6¶W"‚’°¢–b„•5ôDÔtUô4Ä2—&WGW&ã°¢òò&VÖ÷fRöÆBDôÒÖ–æ¦V7FVB6V7F–öç22vVÆÂ2&Vv—7G'’Ö÷væVB&÷w2à¢Fö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ7W7FöÒÖf÷&ÖG2ÂçöÂÖ–×÷'FVBÖö×2ÂçöÂÖ6†ÆÆVævV&ÆRÖf÷&ÖBÂçöÂÖ6†ÆÆVævV&ÆRÖöÒ×VÇG&Ö—‚ÂçöÂÖ6†ÆÆVævV&ÆRÖö×2r’æf÷$V6‚†VÆVÖVçCÓæVÆVÖVçBç&VÖ÷fR‚’“°¢&VÖ÷fT–æ¦V7FVDf÷&ÖDVçG&–W2‚“°¢Ð ¢gVæ7F–öâ–ç7FÆÅFVÖ'V–ÆFW%7FG4'WGFöâ‚’°¢–b„•5ôDÔtUô4Ä2’&WGW&ã°¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢6öç7B&ö÷BÒ&ööÓòæVÃ°¢–b‚&ö÷BÇÂ&ööÒæ7W%FVÒ’&WGW&ã°¢6öç7B6ÆV$'WGFöâÒ²ââç&ö÷BçVW'•6VÆV7F÷$ÆÂ‚v'WGFöâr•Òæf–æB‚†'WGFöâ’Óà¢ö6ÆV"â§FV×2ö’çFW7B…¶'WGFöâçFW‡D6öçFVçBÂ'WGFöâçF—FÆRÂ'WGFöâævWDGG&–'WFR‚v&–ÖÆ&VÂr’À¢'WGFöâævWDGG&–'WFR‚væÖRr’Â'WGFöâævWDGG&–'WFR‚vFFÖ6ÖBr•Òæ¦ö–â‚rr’¢“°¢&ö÷BçVW'•6VÆV7F÷"‚rçöÂÖ–×÷'BÖf÷&ÖG2Ö'WGFöâr“òç&VÖ÷fR‚“°¢ÆWB'WGFöâÒ&ö÷BçVW'•6VÆV7F÷"‚rçöÂ×FVÖ'V–ÆFW"×7FG2Ö'WGFöâr“°¢–b‚'WGFöâ’°¢'WGFöâÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“°¢'WGFöâçG—RÒv'WGFöâs°¢'WGFöâæ6Æ74æÖRÒv'WGFöâöÂ×FVÖ'V–ÆFW"×7FG2Ö'WGFöâs°¢'WGFöâæ–ææW$…DÔÂÒsÆ’6Æ73Ò&ffÖ&"Ö6†'B#ãÂö“â7FG2s°¢'WGFöâæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“°¢G'’²÷VåW6vU7FG5F"‚“²Ò6F6‚†W'"’²6öç6öÆRæW'&÷"„ÄôrÂu7FG2vRf–ÆVC¢rÂW'"“²Ð¢Ò“°¢Ð¢–b†6ÆV$'WGFöãòç&VçDVÆVÖVçB’°¢–b†'WGFöâææW‡DVÆVÖVçE6–&Æ–ærÓÒ6ÆV$'WGFöâ’6ÆV$'WGFöâæ&Vf÷&R†'WGFöâ“°¢ÒVÇ6R–b‚'WGFöâæ—46öææV7FVB’°¢6öç7BæRÒ&ö÷BçVW'•6VÆV7F÷"‚rçFV×æRr’ÇÂ&ö÷C°¢6öç7BÆ7E&w&‚ÒæRçVW'•6VÆV7F÷"‚w¦Æ7BÖöb×G—Rr“°¢–b†Æ7E&w&‚’°¢'WGFöâç7G–ÆRæ775FW‡BÒvfÆöC§&–v‡C¶Ö&v–ã£G‚s°¢Æ7E&w&‚æVæD6†–ÆB†'WGFöâ“°¢ÒVÇ6R°¢'WGFöâç7G–ÆRæ775FW‡BÒvF—7Æ“¦&Æö6³¶Ö&v–ã£‡‚‡‚WFòs°¢æRæVæD6†–ÆB†'WGFöâ“°¢Ð¢Ð¢Ð ¢ÆWB–×÷'FVDf÷&ÖD6Æ–6´–ç7FÆÆVBÒfÇ6S°¢gVæ7F–öâ–ç7FÆÄ–×÷'FVDf÷&ÖD6Æ–6²‚’°¢–b†–×÷'FVDf÷&ÖD6Æ–6´–ç7FÆÆVB’&WGW&ã°¢–×÷'FVDf÷&ÖD6Æ–6´–ç7FÆÆVBÒG'VS°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢6öç7B'WGFöâÒRçF&vWCòæ6Æ÷6W7Còâ‚v'WGFöâçöÂÖ6†ÆÆVævV&ÆRÖf÷&ÖBr“°¢–b‚'WGFöâ’&WGW&ã°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷–ÖÖVF–FU&÷vF–öâ‚“°¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢–b‚&ööÓòæ7W%FVÒ’&WGW&ã°¢6öç7BVçG'’Ò–×÷'FVD7W7FöÔf÷&ÖG2‚’æf–æB‚†—FVÒ’Óâ—FVÒæf÷&ÖBÓÓÒ'WGFöâæFF6WBçöÄ–×÷'FVDf÷&ÖB“°¢–b‚VçG'’’&WGW&ã°¢6öç7B¶&6RÂ'VÆUFW‡BÒruÒÒVçG'’æf÷&ÖBç7Æ—B‚tr“°¢6öç7B&6T¶W’Ò&W6öÇfTf÷&ÖD¶W’†&6R“°¢–b‚&6T¶W’’&WGW&ã°¢òò¶VW6†÷vF÷vâw2FVÒVF—F÷"æBFW‚–â7–æ2ÂF†Vâ&W7F÷&RF†RgVÆÀ¢òò7W7FöÒ×'VÆR7G&–ærF‡&÷Vv‚F†R6ÖRF‚2F†R–×÷'BF–Æörà¢6öç7Bf÷&ÖD'WGFöâÒ&ööÒæVÃòçVW'•6VÆV7F÷"‚v'WGFöå¶æÖSÒ&f÷&ÖB%Òr“°¢–b†f÷&ÖD'WGFöâ’°¢f÷&ÖD'WGFöâçfÇVRÒ&6T¶W“°¢f÷&ÖD'WGFöâæF—7F6„WfVçB†æWrWfVçB‚v6†ævRrÂ¶'V&&ÆW3¢G'VWÒ’“°¢Ð¢Ç•FVÔf÷&ÖB‡&ööÒÂ&6T¶W’Â'VÆUFW‡Bç7Æ—B‚rÂr’æÖ‡7V6‚’æf–ÇFW"„&ööÆVâ’ÂVçG'’æÆ&VÂÇÂrrÂVçG'’æf÷&ÖB“°¢v–æF÷ræòæ6Æ÷6U÷Wòâ‚“°¢ÒÂG'VR“°¢Ð ¢òòÓâ¶&6RÂ'VÆW7Ò÷"¶W'&÷'Ð¢gVæ7F–öâ'6Tf÷&ÖD–×÷'B‡FW‡BÂ¶7W'&VçDf÷&ÖBÒrwÒÒ·Ò’°¢ÆWB2Ò7G&–ær‡FW‡BÇÂrr’çG&–Ò‚“°¢–b‚2’&WGW&â¶W'&÷#¢u7FRf÷&ÖBf—'7BâwÓ°¢2Ò2ç&WÆ6R‚õåÂòƒó¦6†ÆÆVævWÆ6†ÆÇÇWFÒ•Ç2²ö’Ârr’çG&–Ò‚“° ¢òò6†ÆÆVævRÆ–æW26â7F'Bv—F‚%W6W&æÖRÂ"âæWfW"7Æ—BF†R7GVÀ¢òò'VÆRÆ—7Böâ6öÖÖVæÆW726W&F–ærF†R&V6—–VçB¦&Vf÷&R¢à¢6öç7BBÒ2æ–æFW„öb‚tr“°¢6öç7BÆVgBÒ†BãÒò2ç6Æ–6RƒÂB’¢2’çG&–Ò‚“°¢6öç7B'VÆUFW‡BÒBãÒò2ç6Æ–6R†B²2’çG&–Ò‚’¢rs°¢6öç7B6æF–FFRÒÆVgBç6Æ–6R†ÆVgBæÆ7D–æFW„öb‚rÂr’²’çG&–Ò‚“°¢6öç7B&VfW'&VDvVâÒf÷&ÖDvVæW&F–öâ†7W'&VçDf÷&ÖB“°¢6öç7B&W6öÇfVBÒ&W6öÇfTf÷&ÖD¶W’†6æF–FFRÂ&VfW'&VDvVâ“°¢6öç7B&6TÆöö·4Æ–¶Tf÷&ÖBÒ&W6öÇfVBÇÂõåÇ2¢ƒó¥ÅµÇ2¦vVåÇ2¥ÆBµÇ2¥Å×ÆvVåÇ2¥ÆB²’ö’çFW7B†6æF–FFR“°¢6öç7BöæÇ•'VÆW2ÒBÂbb&6TÆöö·4Æ–¶Tf÷&ÖC°¢6öç7B&6RÒ†öæÇ•'VÆW2ÇÂ†BãÒbb6æF–FFR’¢ò‡&W6öÇfTf÷&ÖD¶W’…7G&–ær†7W'&VçDf÷&ÖBÇÂrr’ç7Æ—B‚tr•³Ò’ÇÂ7G&–ær†7W'&VçDf÷&ÖBÇÂrr’ç7Æ—B‚tr•³ÒçG&–Ò‚’¢¢‡&W6öÇfVCòç7Æ—B‚tr•³ÒÇÂ&W6öÇfTf÷&ÖD¶W’†6æF–FFRç&WÆ6R‚õåÅ´vVåÇ2¢…ÆB²•ÅÒö’ÂvvVâCr’Â&VfW'&VDvVâ’“°¢–b‚&6R’&WGW&â¶W'&÷#¢öæÇ•'VÆW0¢òt÷VâFVÒf—'7BÂ÷"–æ6ÇVFRf÷&ÖBæÖRâp¢¢Væ¶æ÷vâf÷&ÖB"G¶6æF–FFWÒ"âW6R6†÷vF÷vâf÷&ÖB”B†RærâvVãF÷R’æÓ°¢6öç7B–æ†W&—FVE'VÆW2ÒöæÇ•'VÆW2bb&W6öÇfVCòæ–æ6ÇVFW2‚tr’ò&W6öÇfVBç7Æ—B‚tr’ç6Æ–6Rƒ’æ¦ö–â‚rÂr’¢rs°¢6öç7B'VÆW2Ò¶–æ†W&—FVE'VÆW2ÂöæÇ•'VÆW2ò2¢'VÆUFW‡EÒæf–ÇFW"„&ööÆVâ’æ¦ö–â‚rÂr’ç7Æ—B‚rÂr’æÖ‡7V6‚’æf–ÇFW"‡Fö¶VâÓà¢Fö¶Vâbb‚õå¶×¥ÅµÒö’çFW7B‡Fö¶Vâ’ÇÂf×D–B‡Fö¶Vâ’ÓÒf×D–B†&6R’’“² ¢òòF†R6fVBf÷&ÖB×W7BW6RF†RæF—fR¤”B¢Âæ÷BF†RF—7Æ’7G&–ær÷ ¢òòF†R÷&–v–æÂ"ö6†ÆÆVævR"&V6—–VçBÂ÷"vVâæBFW‚v–ÆÂG&–gBà¢&WGW&â¶&6RÂ'VÆW2Âf÷&ÖC¢&6R²‡'VÆW2æÆVæwF‚òtr²'VÆW2æ¦ö–â‚rÂr’¢rr—Ó°¢Ð ¢òòWG2&6T'VÆW6öâF†R÷VâFVÒ†¶VW2F†RvVæW&F–öâòFW‚–â7FW’à¢gVæ7F–öâÇ•FVÔf÷&ÖB‡&ööÒÂ&6RÂ'VÆW2Â7W7FöÔæÖRÒrrÂ&tf÷&ÖBÒçVÆÂ’°¢6öç7BFVÒÒ&ööÓòæ7W%FVÓ°¢–b‚FVÒ’&WGW&âfÇ6S° ¢6öç7BöÆDf÷&ÖC×FVÒæf÷&ÖC°¢6öç7BöÆDvVâÒ7G&–ær‡FVÒæf÷&ÖBÇÂrr’æÖF6‚‚õævVâ…ÆB²’ò“òå³Ó°¢6öç7BæWtvVâÒ7G&–ær†&6R’æÖF6‚‚õævVâ…ÆB²’ò“òå³Ó° ¢6öç7BæW‡Df÷&ÖBÒ6ÆVä6†ÆÆVævTf÷&ÖB‡&tf÷&ÖBóò‡'VÆW2æÆVæwF‚ò&6R²tr²'VÆW2æ¦ö–â‚rÂr’¢&6R’“°¢6öç7Bf÷&ÖD6†ævVBÒFVÒæf÷&ÖBÓÒæW‡Df÷&ÖC° ¢FVÒæf÷&ÖBÒæW‡Df÷&ÖC°¢Æö6Æ—¦T–×÷'FVEFVÒ‡FVÒ“°¢6öç7G&–ä6†ÆÆVævU&ööÒ‡&ööÒ“°¢–b‡'VÆW2æÆVæwF‚bb7W7FöÔæÖR’6fT7W7FöÔf÷&ÖDÆ&VÂ‡FVÒæf÷&ÖBÂ7W7FöÔæÖRÂ‡v–æF÷rå7F÷&vRçFV×7ÇÅµÒ’ç6öÖR‡CÓçBÓ×FVÒbf6†ÆÆVævTf÷&ÖD–FVçF—G’‡Bæf÷&ÖB“ÓÓÖ6†ÆÆVævTf÷&ÖD–FVçF—G’†öÆDf÷&ÖB’“öçVÆÃ¦öÆDf÷&ÖB“°¢–b‚f÷&ÖD6†ævVB’°¢7–æ4W‡Æ–6—Df÷&ÖDvVæW&F–öâ‡FVÒ“°¢&ööÒç6fSòâ‚“°¢òòæÖR6†ævR6†÷VÆBæ÷B&W6WBF†RVF—F÷"÷"GWÆ–6FR—G2&÷w2à¢FV6÷&FT7W7FöÔf÷&ÖDæÖW2‚“°¢&WGW&âG'VS°¢Ð¢òò7–æ6‡&öæ—¦RWfVâv†VâF†Rf÷&ÖB&Vf—‚—2Væ6†ævVC¢FVÒævVâ6à¢òò&R7FÆRgFW"–×÷'F–ær÷"&V÷Væ–ærâW†—7F–ær7W7FöÒÖf÷&ÖBFVÒà¢7–æ4W‡Æ–6—Df÷&ÖDvVæW&F–öâ‡FVÒ“° ¢&ööÒç6fSòâ‚“°¢–b†öÆDf÷&ÖBÓÖæW‡Df÷&ÖBbb‡v–æF÷rå7F÷&vRçFV×7ÇÅµÒ’ç6öÖR‡CÓçBæf÷&ÖCÓÓÖöÆDf÷&ÖB’–Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ7F—fRÖ–×÷'FVBÖf÷&ÖG2×crÄ¥4ôâç7G&–æv–g’†7F—fT–×÷'FVDf÷&ÖD6öFW2‚’æf–ÇFW"†cÓæbÓÖöÆDf÷&ÖB’’“°¢&Vg&W6„gFW$f÷&ÖD6†ævR‡&ööÒ“°¢&WGW&âG'VS°¢Ð ¢òò&W7VÇBf÷"F†R÷Wò6öç6öÆS¢¶ö²Âf÷&ÖBÂÆ&VÂÂÖöG2ÂVæ¶æ÷vâÂ6÷VçG7Ò÷"¶W'&÷'Òà¢gVæ7F–öâ–×÷'Df÷&ÖEFW‡B‡&ööÒÂFW‡BÂ7W7FöÔæÖRÒrr’°¢–b‚&ööÓòæ7W%FVÒ’&WGW&â¶W'&÷#¢t÷VâFVÒf—'7BâwÓ°¢–b‡&ööÒæ7W%FVÒçFVÖ–Bbb&ööÒæ7W%FVÒæÆöFVBÓÒG'VR’&WGW&â¶W'&÷#¢uv—Bf÷"F†—2FVÒFòf–æ—6‚F÷væÆöF–ær&Vf÷&R–×÷'F–ærf÷&ÖBâwÓ°¢6öç7B'6VBÒ'6Tf÷&ÖD–×÷'B‡FW‡BÂ¶7W'&VçDf÷&ÖC¢&ööÒæ7W%FVÒæf÷&ÖGÒ“°¢–b‡'6VBæW'&÷"’&WGW&â¶W'&÷#¢'6VBæW'&÷'Ó°¢6öç7BÆ&VÂÒ7V6‚†7W7FöÔæÖR“°¢6öç7BæÖTW'&÷#Ö7W7FöÔf÷&ÖDæÖTW'&÷"‡'6VBæf÷&ÖBÆÆ&VÂÂ‡v–æF÷rå7F÷&vRçFV×7ÇÅµÒ’ç6öÖR‡CÓçBÓ×&ööÒæ7W%FVÒbf6†ÆÆVævTf÷&ÖD–FVçF—G’‡Bæf÷&ÖB“ÓÓÖ6†ÆÆVævTf÷&ÖD–FVçF—G’‡&ööÒæ7W%FVÒæf÷&ÖB’“öçVÆÃ§&ööÒæ7W%FVÒæf÷&ÖB“¶–b†æÖTW'&÷"—&WGW&â¶W'&÷#¦æÖTW'&÷'Ó°¢Ç•FVÔf÷&ÖB‡&ööÒÂ'6VBæ&6RÂ'6VBç'VÆW2ÂÆ&VÂÂ'6VBæf÷&ÖB“° ¢6öç7B6÷VçBÒ‡6–vâ’Óâ'6VBç'VÆW2æf–ÇFW"‚‡B’ÓâE³ÒÓÓÒ6–vâ’æÆVæwFƒ°¢òò–bF†RÆ—fR6Æ–VçB†2æ÷B6†—VB6öÖRæWvÇ’–çG&öGV6VBÖVvFFÀ¢òòFòæ÷B6–ÆVçFÇ’6Æ–ÒF†Bâ–×÷'BÖFRF†÷6R7V6–W2W6&ÆRà¢6öç7BVç&W6öÇfVDf÷&×2Òf÷&ÖE'VÆUFö¶Vç2‡'6VBæf÷&ÖB¢æf–ÇFW"‚†÷’Óâ÷æ¶–æBÓÓÒwVæ&ârbbòÖÖVvƒó¢Õ¶×£Ó•Ò²“òBö’çFW7B†÷ææÖRÇÂrr’b`¢FW‚ç7V6–W2ævWB†÷ææÖR“òæW†—7G2¢æÖ‚†÷’Óâ÷ææÖR“°¢&WGW&â°¢ö³¢G'VRÀ¢f÷&ÖC¢&ööÒæ7W%FVÒæf÷&ÖBÀ¢Æ&VÃ¢F—7Æ”f÷&ÖDæÖR‡&ööÒæ7W%FVÒæf÷&ÖB’À¢ÖöG3¢vWD7F—fTÖöG2‡&ööÒ’À¢Vç&W6öÇfVDf÷&×2À¢Væ¶æ÷vã¢'6VBç'VÆW2æÖ‡'6T6†ÆÆVævU'VÆR’æf–ÇFW"‚†÷’Óà¢÷bb…²v&ârÂwVæ&ârÂw&W7G&–7BuÒæ–æ6ÇVFW2†÷æ¶–æB¢òv–æF÷rä&GFÆTf÷&ÖG3òå¶÷æ–EÒbb÷æ–BÓÒ6†×–öç5&÷7FW$†–çB‡'6VBæf÷&ÖB’¢÷æ¶æ÷vâ¢’æÖ‚†÷’Óâ÷ç&r’À¢'VÆW3¢f÷&ÖE'VÆUFö¶Vç2‡&ööÒæ7W%FVÒæf÷&ÖB’À¢vVæW&F–öã¢f÷&ÖDvVæW&F–öâ‡&ööÒæ7W%FVÒæf÷&ÖBÂ&ööÒæ7W%FVÒævVâ’À¢6÷VçG3¢¶&ç3¢6÷VçB‚rÒr’ÂVæ&ç3¢6÷VçB‚r²r’Â&W7G&–7FVC¢6÷VçB‚r¢r—ÒÀ¢Ó°¢Ð ¢gVæ7F–öâ&VÖ÷fT7W7FöÕ'VÆW2‡&ööÒ’°¢6öç7B&6RÒ7G&–ær‡&ööÓòæ7W%FVÓòæf÷&ÖBÇÂrr’ç7Æ—B‚tr•³Ó°¢&WGW&â&6RòÇ•FVÔf÷&ÖB‡&ööÒÂ&6RÂµÒ’¢fÇ6S°¢Ð ¦ÆWB–×÷'E÷W6Æ72ÒçVÆÃ° ¢gVæ7F–öâvWD–×÷'E÷W6Æ72‚’°¢–b†–×÷'E÷W6Æ72’&WGW&â–×÷'E÷W6Æ73° ¢6öç7B$õ‚Òv&÷‚×6—¦–æs¦&÷&FW"Ö&÷ƒ¶Ö‚×v–GFƒ£Rs° ¢–×÷'E÷W6Æ72Òv–æF÷rå÷WæW‡FVæB‡°¢G—S¢w6VÖ–ÖöFÂrÀ ¢WfVçG3¢°¢w7V&Ö—Bf÷&Òs¢w7V&Ö—BrÀ¢v6Æ–6²'WGFöå¶FF×öÆf×EÒs¢v7BrÀ¢ÒÀ ¢–æ—F–Æ—¦R†FF×·Ò’°¢F†—2ç66÷SÖFFç66÷WÇÆçVÆÃ°¢F†—2æG&r‚“·F†—2çöÅ6VÆV7F–öä6ÆVçW×&W6W'fTVF—F÷%6VÆV7F–öâ‡F†—2æVÂ“°¢ÒÀ¢&VÖ÷fR‚—·F†—2çöÅ6VÆV7F–öä6ÆVçWòâ‚“·&WGW&âv–æF÷rå÷Wç&÷F÷G—Rç&VÖ÷fRæÇ’‡F†—2Æ&wVÖVçG2“·ÒÀ ¢G&r‡FW‡BÒçVÆÂÂæ÷FT‡FÖÂÒrrÂ7W7FöÔæÖRÒçVÆÂ’°¢6öç7Bw&Ò†–ææW"’Óà¢ÆF—b7G–ÆSÒ'v–GFƒ¦Ö–âƒ3ƒ‚Ãƒgr“²G´$õ‡Ó¶föçB×6—¦S£'ƒ¶Æ–æRÖ†V–v‡C£ãC·v†—FR×76S¦æ÷&ÖÃ¶÷fW&fÆ÷r×w&¦ç—v†W&R#âG¶–ææW'ÓÂöF—cæ°¢6öç7BFVÒÒF†—2ç66÷S÷¶f÷&ÖC§F†—2ç66÷Ræf÷&ÖGÓ¦vWEFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓ°¢–b‚FVÒ’°¢F†—2âFVÂæ‡FÖÂ‡w&€¢sÇä÷VâFVÒf—'7BãÂ÷âr°¢sÇ6Æ73Ò&'WGFöæ&"#ãÆ'WGFöâG—SÒ&'WGFöâ"6Æ73Ò&'WGFöâ"FF×öÆf×CÒ&6Æ÷6R#ä6Æ÷6SÂö'WGFöããÂ÷âp¢’“°¢&WGW&ã°¢Ð ¢6öç7B7W'&VçBÒ6ÆVä6†ÆÆVævTf÷&ÖB‡FVÒæf÷&ÖBÇÂrr“°¢6öç7B†5'VÆW2Ò7W'&VçBæ–æ6ÇVFW2‚tr“°¢6öç7BfÇVRÒFW‡Bóò‚rö6†ÆÆVævRr²7W'&VçB“°¢6öç7BæÖUfÇVRÒ7W7FöÔæÖRóò†vWD7W7FöÔf÷&ÖDÆ&VÂ†7W'&VçB’ÇÂF—7Æ”f÷&ÖDæÖR†7W'&VçB’“° ¢F†—2âFVÂæ‡FÖÂ‡w&€¢sÆf÷&Óâr°¢sÇ7G–ÆSÒ&föçB×6—¦S£G‚#ãÇ7G&öæsâr²‡F†—2ç66÷SòtVF—Bf÷&ÖBf÷"r·F†—2ç66÷RçFV×2æÆVæwF‚²rFV×2s¢t–×÷'Bf÷&ÖBr’²sÂ÷7G&öæsãÂ÷âr°¢‡F†—2ç66÷SòsÇåF†—26†ævW2F†Rf÷&ÖBöbÆÂr·F†—2ç66÷RçFV×2æÆVæwF‚²rFV×2–âF†—2f÷&ÖBföÆFW"âFVÒæÖW2æB&÷7FW'2&R¶WBãÂ÷âs¢rr’°¢sÇ7G–ÆSÒ&÷6—G“¢ãsR#å7FR6†ÆÆVævRÆ–æRÂRærãÆ'#âr°¢sÇ7â7G–ÆSÒ&föçBÖfÖ–Ç“¦Ööæ÷76R#âö6†ÆÆVævRvVã–÷RfÆ—VFÖöBÂµ–¶6‡SÂ÷7ããÂ÷âr°¢sÇ7G–ÆSÒ&Ö&v–ã£g‚#ä7W7FöÒf÷&ÖBæÖSÆ'#âr°¢Æ–çWBG—SÒ'FW‡B"æÖSÒ'öÆf×FæÖR"Ö†ÆVæwFƒÒ#S"Æ6V†öÆFW#Ò&Rærâö¼:–&–Æ—F–W2"fÇVSÒ"G·6VÆdW62†æÖUfÇVR—Ò"°¢7G–ÆSÒ&F—7Æ“¦&Æö6³·v–GFƒ£R–×÷'FçC²G´$õ‡Ò–×÷'FçC¶föçB×6—¦S£'‚#ãÂ÷æ°¢sÇ7G–ÆSÒ&Ö&v–ã£g‚#ãÇFW‡F&VæÖSÒ'öÆf×B"&÷w3Ò#b"6öÇ3Ò#"7VÆÆ6†V6³Ò&fÇ6R"r°¢7G–ÆSÒ&F—7Æ“¦&Æö6³·v–GFƒ£R–×÷'FçC¶Ö–â×v–GFƒ£–×÷'FçC²G´$õ‡Ò–×÷'FçC¶föçB×6—¦S£'ƒ·&W6—¦S§fW'F–6Â#æ°¢G·6VÆdW62‡fÇVR—ÓÂ÷FW‡F&VãÂ÷æ°¢æ÷FT‡FÖÂ°¢sÇ6Æ73Ò&'WGFöæ&"#ãÆ'WGFöâG—SÒ'7V&Ö—B"6Æ73Ò&'WGFöâ#ãÇ7G&öæsä–×÷'CÂ÷7G&öæsãÂö'WGFöãâr°¢††5'VÆW2bbF†—2ç66÷RòsÆ'WGFöâG—SÒ&'WGFöâ"6Æ73Ò&'WGFöâ"FF×öÆf×CÒ'&VÖ÷fR#å&VÖ÷fR7W7FöÒ'VÆW3Âö'WGFöãâr¢rr’°¢sÆ'WGFöâG—SÒ&'WGFöâ"6Æ73Ò&'WGFöâ"FF×öÆf×CÒ&6Æ÷6R#ä6Æ÷6SÂö'WGFöããÂ÷ãÂöf÷&Óâp¢’“°¢ÒÀ ¢7V&Ö—B†R’°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“° ¢6öç7BFW‡BÒF†—2âB‚wFW‡F&V¶æÖS×öÆf×EÒr’çfÂ‚“°¢6öç7B7W7FöÔæÖRÒF†—2âB‚v–çWE¶æÖS×öÆf×FæÖUÒr’çfÂ‚“°¢6öç7B&W2ÒF†—2ç66÷SöÇ”'VÆ´6†ÆÆVævTf÷&ÖB†vWEFVÖ'V–ÆFW%&ööÒ‚’ÇF†—2ç66÷RÇFW‡BÆ7W7FöÔæÖR“¦–×÷'Df÷&ÖEFW‡B†vWEFVÖ'V–ÆFW%&ööÒ‚’ÂFW‡BÂ7W7FöÔæÖR“°¢–b‡F†—2ç66÷Rbg&W2æö²—·F†—2æ6Æ÷6R‚“·&WGW&ã·Ð ¢–b‡&W2æW'&÷"’°¢F†—2æG&r‡FW‡BÂÇ7G–ÆSÒ&6öÆ÷#¢633“&"#âG·6VÆdW62‡&W2æW'&÷"—ÓÂ÷æÂ7W7FöÔæÖR“°¢&WGW&ã°¢Ð ¢6öç7B'G2ÒµÓ°¢–b‡&W2æ6÷VçG2æ&ç2’'G2çW6‚†G·&W2æ6÷VçG2æ&ç7Ò&âG·&W2æ6÷VçG2æ&ç2âòw2r¢rwÖ“°¢–b‡&W2æ6÷VçG2çVæ&ç2’'G2çW6‚†G·&W2æ6÷VçG2çVæ&ç7ÒVæ&âG·&W2æ6÷VçG2çVæ&ç2âòw2r¢rwÖ“°¢–b‡&W2æ6÷VçG2ç&W7G&–7FVB’'G2çW6‚†G·&W2æ6÷VçG2ç&W7G&–7FVGÒ&W7G&–7FVF“° ¢ÆWBæ÷FRÒÇãÇ7G&öæsäæ÷s£Â÷7G&öæsâG·6VÆdW62‡&W2æÆ&VÂ—Ò„vVâG·&W2ævVæW&F–öâÇÂsòwÒ–°¢‡&W2æÖöG2æÆVæwF‚òÇ7â7G–ÆSÒ&÷6—G“¢ãsR#â‚G·6VÆdW62‡&W2æÖöG2æÖ†ÖöDÆ&VÂ’æ¦ö–â‚r²r’—Ò“Â÷7ãæ¢rr’°¢sÂ÷âs°¢6öç7B&V6övæ—¦VBÒ&W2ç'VÆW2æf–ÇFW"‚†÷’Óâ÷æ¶æ÷vâ’æÆVæwFƒ°¢6öç7BfÇVW2Ò&W2ç'VÆW2æf–ÇFW"‚†÷’Óâ÷æ¶–æBÓÓÒwfÇVRrÇÂ÷æ¶–æBÓÓÒw&WÆ6Rr’æÆVæwFƒ°¢6öç7B7VÖÖ'’Ò²ââç'G2ÂG·&V6övæ—¦VGÒ&V6övæ—¦VB'VÆRG·&V6övæ—¦VBÓÓÒòrr¢w2wÖÀ¢âââ‡fÇVW2ò¶G·fÇVW7ÒfÇVR'VÆRG·fÇVW2ÓÓÒòrr¢w2wÖÒ¢µÒ•Ó°¢–b‡7VÖÖ'’æÆVæwF‚’æ÷FR³ÒÇ7G–ÆSÒ&÷6—G“¢ãsS¶föçB×6—¦S£'‚#âG·6VÆdW62‡7VÖÖ'’æ¦ö–â‚r+rr’—ÓÂ÷æ°¢–b‡&W2çVæ¶æ÷vâæÆVæwF‚’æ÷FR³ÒÇ7G–ÆSÒ&6öÆ÷#¢6#SS#"#åVç&V6övæ—¦VB'VÆW3¢G·6VÆdW62‡&W2çVæ¶æ÷vâæ¦ö–â‚rÂr’—ÒâF†R6W'fW"—2F†Rf–æÂWF†÷&—G’öâv†WF†W"F†W6R&RfÆ–BãÂ÷æ°¢–b‡&W2çVç&W6öÇfVDf÷&×2æÆVæwF‚’æ÷FR³ÒÇ7G–ÆSÒ&6öÆ÷#¢6#SS#"#âG·&W2çVç&W6öÇfVDf÷&×2æÆVæwF‡ÒVæ&ææVBÖVvf÷&ÖR‡2’&RÖ—76–ærg&öÒF†—26Æ–VçN(	—27W'&VçBö¼:–FW‚‚G·6VÆdW62‡&W2çVç&W6öÇfVDf÷&×2ç6Æ–6RƒÂ‚’æ¦ö–â‚rÂr’—ÒG·&W2çVç&W6öÇfVDf÷&×2æÆVæwF‚â‚òrÂ(
br¢rwÒ’âF†Rf÷&ÖBv2–×÷'FVBÂ'WBF†÷6Rf÷&ÖW26ææ÷B&RF—7Æ–VBVçF–Â6†÷vF÷vâ–æ6ÇVFW2F†V—"FFãÂ÷æ°¢F†—2æG&r†çVÆÂÂæ÷FRÂ7W7FöÔæÖR“°¢ÒÀ ¢7B†R’°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“° ¢6öç7B7F–öâÒRæ7W'&VçEF&vWBæFF6WBçöÆf×C°¢–b†7F–öâÓÓÒv6Æ÷6Rr’°¢F†—2æ6Æ÷6R‚“°¢ÒVÇ6R–b†7F–öâÓÓÒw&VÖ÷fRr’°¢&VÖ÷fT7W7FöÕ'VÆW2†vWEFVÖ'V–ÆFW%&ööÒ‚’“°¢F†—2æG&r†çVÆÂÂsÇãÇ7G&öæsä7W7FöÒ'VÆW2&VÖ÷fVBãÂ÷7G&öæsãÂ÷âr“°¢Ð¢ÒÀ¢Ò“° ¢&WGW&â–×÷'E÷W6Æ73°¢Ð ¢gVæ7F–öâ÷Vä–×÷'Df÷&ÖE÷W‚’°¢–b‚v–æF÷ræòæFE÷WÇÂv–æF÷rå÷W’&WGW&ã°¢æFE÷W†vWD–×÷'E÷W6Æ72‚’“°¢Ð ¢òòÇv—2Ö7F—fR$–×÷'Bf÷&ÖB"'WGFöâ†æBâÇS#sRv†–ÆR7W7FöÒ'VÆW2&Röâ’–âF†RFVÒf–Wrà¢òò—BöæÇ’&÷'&÷w2fÆ–FFRw2÷6—F–öã¢—G2÷vâ6Æ76W2Â6òw&W–VBÖ÷WBfÆ–FFRFöW6âwBffV7B—Bà¢gVæ7F–öâ–ç7FÆÄ–×÷'Df÷&ÖD'WGFöâ‚’°¢–b„•5ôDÔtUô4Ä2’&WGW&ã° ¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢6öç7BFVÒÒ&ööÓòæ7W%FVÓ°¢–b‚FVÒ’¶–ç7FÆÄ'VÆ´f÷&ÖD'WGFöâ‡&ööÒ“·&WGW&ã·Ð ¢6öç7B66÷RÒ&ööÒæVÂÇÂFö7VÖVçC°¢6öç7Bæ6†÷"Ò66÷RçVW'•6VÆV7F÷"‚v'WGFöå¶æÖSÒ'fÆ–FFR%Òr’ÇÂ66÷RçVW'•6VÆV7F÷"‚v'WGFöå¶æÖSÒ&f÷&ÖB%Òr“°¢–b‚æ6†÷#òç&VçDVÆVÖVçB’&WGW&ã°¢6öç7B&÷rÒæ6†÷"ç&VçDVÆVÖVçC° ¢6öç7BÖ¶T'WGFöâÒ†6Ç2Â‡FÖÂÂF—FÆRÂöä6Æ–6²’Óâ°¢6öç7B'WGFöâÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“°¢'WGFöâçG—RÒv'WGFöâs°¢'WGFöâæ6Æ74æÖRÒv'WGFöâr²6Ç3°¢'WGFöâç7G–ÆRæÖ&v–äÆVgBÒsG‚s°¢'WGFöâçF—FÆRÒF—FÆS°¢'WGFöâæ–ææW$…DÔÂÒ‡FÖÃ°¢'WGFöâæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷&÷vF–öâ‚“°¢G'’²öä6Æ–6²‚“²Ò6F6‚†W'"’²6öç6öÆRæW'&÷"„ÄôrÂt–×÷'Bf÷&ÖBf–ÆVC¢rÂW'"“²Ð¢Ò“°¢&WGW&â'WGFöã°¢Ó° ¢ÆWB–×÷'D'FâÒ&÷rçVW'•6VÆV7F÷"‚s§66÷RâçöÂÖf×BÖ'Fâr“°¢–b‚–×÷'D'Fâ’°¢–×÷'D'FâÒÖ¶T'WGFöâ‚wöÂÖf×BÖ'FârÂsÆ’6Æ73Ò&ff×WÆöB#ãÂö“â–×÷'Bf÷&ÖBrÀ¢u7FRö6†ÆÆVævRÆ–æRFòv—fRF†—2FVÒ7W7FöÒ×'VÆW2f÷&ÖBrÂ÷Vä–×÷'Df÷&ÖE÷W“°¢Ð¢–×÷'D'FâæF—6&ÆVBÒfÇ6S°¢–×÷'D'Fâæ6Æ74Æ—7Bç&VÖ÷fR‚vF—6&ÆVBr“°¢–b†–×÷'D'Fâç&Wf–÷W4VÆVÖVçE6–&Æ–ærÓÒæ6†÷"’æ6†÷"ægFW"†–×÷'D'Fâ“° ¢6öç7B†5'VÆW2Ò7G&–ær‡FVÒæf÷&ÖBÇÂrr’æ–æ6ÇVFW2‚tr“°¢ÆWB6ÆV$'FâÒ&÷rçVW'•6VÆV7F÷"‚s§66÷RâçöÂÖf×BÖ6ÆV"r“°¢–b††5'VÆW2bb6ÆV$'Fâ’°¢6ÆV$'FâÒÖ¶T'WGFöâ‚wöÂÖf×BÖ6ÆV"rÂsÆ’6Æ73Ò&ff×F–ÖW2#ãÂö“ârÀ¢u&VÖ÷fRF†—2FVÕÇS#—27W7FöÒ'VÆW2rÂ‚’Óâ&VÖ÷fT7W7FöÕ'VÆW2†vWEFVÖ'V–ÆFW%&ööÒ‚’’“°¢Ð¢–b††5'VÆW2bb6ÆV$'Fâç&Wf–÷W4VÆVÖVçE6–&Æ–ærÓÒ–×÷'D'Fâ’–×÷'D'FâægFW"†6ÆV$'Fâ“°¢–b‚†5'VÆW2bb6ÆV$'Fâ’6ÆV$'Fâç&VÖ÷fR‚“°¢Ð ¢òò'VâF†R&VÂ'VæFÆVBfÆ–FF÷"v—F†÷WBWÆöF–ærFV×2÷"æÖ–ærwVW7Bà¢7–æ2gVæ7F–öâÆö6Å6–×VÆF÷%F6²†ÖWF†öBÂââæ&w2—°¢&w3Ö&w2æÖ†&sÓçG—Vöb&sÓÓÒ'7G&–ær#÷vV'6—FTf÷&ÖD6öFR†&r“¦&rbgG—Vöb&sÓÓÒ&ö&¦V7B"bf&ræf÷&ÖC÷²ââæ&rÆf÷&ÖC§vV'6—FTf÷&ÖD6öFR†&ræf÷&ÖB—Ó¦&r“°¢–b‚²vf÷&ÖBrÂwfÆ–FFRrÂw&W&RuÒæ–æ6ÇVFW2†ÖWF†öB’—F‡&÷rW'&÷"‚uVç7W÷'FVBÆö6Â6†V6²âr“°¢6öç7BVçG'“Öv—B7V—&TÆö6Å6–×VÆF÷%v÷&¶W"‚“°¢&WGW&âæWr&öÖ—6R‚‡&W6öÇfRÇ&V¦V7B“Óç¶ÆWBFöæSÖfÇ6S°¢gVæ7F–öâf–æ—6‚†W'&÷"ÇfÇVRÇ&WW6&ÆS×G'VR—¶–b†FöæR—&WGW&ã¶FöæS×G'VS¶6ÆV%F–ÖV÷WB‡F–ÖW"“¶–b‡&WW6&ÆR—&VÆV6TÆö6Å6–×VÆF÷%v÷&¶W"†VçG'’“¶VÇ6RVçG'’æF—7÷6R‚“¶W'&÷#÷&V¦V7B†W'&÷"“§&W6öÇfR‡fÇVR“·Ð¢6öç7BF–ÖW#×6WEF–ÖV÷WB‚‚“Óæf–æ—6‚„W'&÷"‚uF†RÆö6ÂfÆ–FF÷"F–ÖVB÷WBâr’ÆçVÆÂÆfÇ6R’Ã3“°¢VçG'’çv÷&¶W"æöæW'&÷#ÖSÓæf–æ—6‚„W'&÷"†RæÖW76vWÇÂtÆö6ÂfÆ–FF÷"f–ÆVBâr’ÆçVÆÂÆfÇ6R“°¢VçG'’çv÷&¶W"æöæÖW76vSÖSÓç¶6öç7BÖW76vSÖRæFF¶–b†ÖW76vSòæ–CÓÓÓ–f–æ—6‚†ÖW76vRæW'&÷#ôW'&÷"†ÖW76vRæW'&÷"“¦çVÆÂÆÖW76vRç&W7VÇB“·Ó°¢G'—¶VçG'’çv÷&¶W"ç÷7DÖW76vR‡¶–C£ÆÖWF†öBÆ&w7Ò“·Ö6F6‚†W'&÷"—¶f–æ—6‚†W'&÷"ÆçVÆÂÆfÇ6R“·Ð¢Ò“°¢Ð¢ÆWB7W7FöÕfÆ–FF–öãÖçVÆÃ°¢7–æ2gVæ7F–öâfÆ–FFT7W7FöÔf÷&ÖDÆö6ÆÇ’‡FVÒ’°¢–b†7W7FöÕfÆ–FF–öâ—&WGW&âæFE÷WÖW76vR‚tFVÒ6†V6²—2Ç&VG’'Vææ–ærâr“°¢6öç7B&ööÓÖvWEFVÖ'V–ÆFW%&ööÒ‚“·&ööÓòç6fSòâ‚“°¢6öç7B6¶VC×6VÆe6¶VDöb‡FVÒ’Æf÷&ÖCÖ6ÆVä6†ÆÆVævTf÷&ÖB‡FVÒæf÷&ÖB“°¢–b‚6¶VB—&WGW&âæFE÷WÖW76vR‚tFBö¼:–Ööâ&Vf÷&RfÆ–FF–ærF†—2FVÒâr“°¢6öç7B'WGFöã×&ööÓòæVÃòçVW'•6VÆV7F÷"‚v'WGFöå¶æÖS×fÆ–FFUÒr“°¢6öç7B7FFS×¶'WGFöâÆÆ&VÃ¦'WGFöãòçFW‡D6öçFVçGÓ¶7W7FöÕfÆ–FF–öã×7FFS°¢–b†'WGFöâ—¶'WGFöâæF—6&ÆVC×G'VS¶'WGFöâçFW‡D6öçFVçCÒt6†V6¶–æ~(
bs·Ð¢G'’°¢6öç7B&W7VÇCÖv—BÆö6Å6–×VÆF÷%F6²‚wfÆ–FFRrÇ¶f÷&ÖBÇ6¶VGÒ“°¢6öç7BæÖSÖF—7Æ”f÷&ÖDæÖR†f÷&ÖB“°¢æFE÷WÖW76vR‡&W7VÇBç&ö&ÆV×2æÆVæwFƒòtÆö6ÂfÆ–FF–öâ+rr¶æÖR²uÆåÆâr·&W7VÇBç&ö&ÆV×2æÖ‡Óâ~(
"r·’æ¦ö–â‚uÆâr“¢uFVÒ76VBÆö6ÂfÆ–FF–öâf÷"r¶æÖR²råÆåÆä6†V6¶VBÆÂ7W7FöÒ'VÆW2W6–ærF†R'VæFÆVB6†÷vF÷vâfÆ–FF÷"âöæÆ–æR6W'fW'2Ö’†fRæWvW"'VÆW2âr“°¢&WGW&â&W7VÇC°¢Ö6F6‚†W'&÷"—¶æFE÷WÖW76vR‚t6÷VÆBæ÷BfÆ–FFRF†—2f÷&ÖBÆö6ÆÇ“¢r¶W'&÷"æÖW76vR“·Ð¢f–æÆÇ—¶–b†'WGFöãòæ—46öææV7FVB—¶'WGFöâæF—6&ÆVCÖfÇ6S¶'WGFöâçFW‡D6öçFVçC×7FFRæÆ&VÃ·Ö–b†7W7FöÕfÆ–FF–öãÓÓ×7FFR–7W7FöÕfÆ–FF–öãÖçVÆÃ·Ð¢Ð¢òò6ö×F–&–Æ—G’Æ–6W2f÷"W†—7F–ær–çFVw&F–öç3²æò†VÇW"6öææV7F–öâW†—7G2à¢6öç7BfÆ–FFT7W7FöÔf÷&ÖEv—F„&÷C×fÆ–FFT7W7FöÔf÷&ÖDÆö6ÆÇ“°¢6öç7Bf–ÇFW%fÆ–FF–öåG&ff–3ÖFFÓæFF°¢gVæ7F–öâ6Æ÷6UfÆ–FF–öä†VÇW"‚—·Ð¢gVæ7F–öâfÆ–FF–öäf–æ—6‚‚—·Ð ¢òò7W7FöÒf÷&ÖG2W6RF†R'VæFÆVBfÆ–FF÷#²Æ–âf÷&ÖG2¶VWæF—fRfÆ–FF–öâà¢ÆWBfÆ–FFTÆ—7FVæW$–ç7FÆÆVBÒfÇ6S°¢gVæ7F–öâ–ç7FÆÅfÆ–FFTÆ—7FVæW"‚’°¢–b‡fÆ–FFTÆ—7FVæW$–ç7FÆÆVB’&WGW&ã°¢fÆ–FFTÆ—7FVæW$–ç7FÆÆVBÒG'VS° ¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢6öç7B'WGFöâÒRçF&vWCòæ6Æ÷6W7Còâ‚v'WGFöå¶æÖSÒ'fÆ–FFR%Òr“°¢–b‚'WGFöâ’&WGW&ã° ¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢6öç7BFVÒÒ&ööÓòæ7W%FVÓ°¢–b‚FVÒÇÂ7G&–ær‡FVÒæf÷&ÖBÇÂrr’æ–æ6ÇVFW2‚tr’’&WGW&ã²òòÆ–âf÷&ÖG3¢F†R6Æ–VçB†æFÆW2—@¢–b‚&ööÒæ7W%6WDÆ—7CòæÆVæwF‚’&WGW&ã²òòÆWBF†R6Æ–VçB6’F†RFVÒ—2V×G ¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷–ÖÖVF–FU&÷vF–öâ‚“°¢G'’²fÆ–FFT7W7FöÔf÷&ÖDÆö6ÆÇ’‡FVÒ“²Ð¢6F6‚†W'"’°¢6öç6öÆRæW'&÷"„ÄôrÂt7W7FöÒ6†ÆÆVævRfÆ–FF–öâf–ÆVC¢rÂW'"“°¢7W7FöÕfÆ–FF–öâÒçVÆÃ°¢æFE÷WÖW76vR‚t6÷VÆBæ÷B7F'B7W7FöÒ×'VÆRfÆ–FF–öã¢r²†W'#òæÖW76vRÇÂW'"’“°¢Ð¢ÒÂG'VR“°¢Ð ¢òò6†÷w2#Äf÷&ÖCâ²7W7FöÒ"–ç7FVBöbF†R&r&f÷&ÖD'VÆW2"7G&–ærÂ–âF†RFVÒf–Wrw2f÷&Ö@¢òò'WGFöâæB–âF†RFVÒÆ—7Bà¢gVæ7F–öâFV6÷&FT7W7FöÔf÷&ÖDæÖW2‚’°¢–b„•5ôDÔtUô4Ä2’&WGW&ã° ¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢6öç7B&ö÷BÒ&ööÓòæVÃ°¢–b‚&ö÷B’&WGW&ã° ¢6öç7BFVÒÒ&ööÒæ7W%FVÓ°¢–b‡FVÒ’°¢–b‚7G&–ær‡FVÒæf÷&ÖBÇÂrr’æ–æ6ÇVFW2‚tr’’&WGW&ã°¢6öç7BÆ&VÂÒF—7Æ”f÷&ÖDæÖR‡FVÒæf÷&ÖB“°¢f÷"†6öç7B'WGFöâöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚v'WGFöå¶æÖSÒ&f÷&ÖB%Òr’’°¢–b†'WGFöâçFW‡D6öçFVçBçG&–Ò‚’ÓÒÆ&VÂ’'WGFöâçFW‡D6öçFVçBÒÆ&VÃ°¢Ð ¢6öç7BfÆ–FFRÒ&ö÷BçVW'•6VÆV7F÷"‚v'WGFöå¶æÖSÒ'fÆ–FFR%Òr“°¢–b‡fÆ–FFRbb&ööÒæ7W%6WDÆ—7CòæÆVæwF‚bb‡fÆ–FFRæF—6&ÆVBÇÂfÆ–FFRæ6Æ74Æ—7Bæ6öçF–ç2‚vF—6&ÆVBr’’’°¢fÆ–FFRæF—6&ÆVBÒfÇ6S°¢fÆ–FFRæ6Æ74Æ—7Bç&VÖ÷fR‚vF—6&ÆVBr“°¢Ð¢&WGW&ã°¢Ð ¢òòF†RFVÒÖföÆFW"æRW6W2F†R&rf÷&ÖB7G&–ær–â—G2†VF–æræ@¢òò&WVG2F†RgVÆÂ'VÆRÆ—7BVæFW"F†RæWrFVÒ'WGFöç2â&WÆ6RF†÷6P¢òòö67W'&Væ6W2v—F‚F†Rg&–VæFÇ’Æ&VÂ6fVB'’F†R–×÷'BF–Æörà¢6öç7B7W7FöÔf÷&ÖG2Ò²ââææWrÖ‚‡v–æF÷rå7F÷&vSòçFV×2ÇÂµÒ¢æÖ‚‡6fVB’Óâ7G&–ær‡6fVCòæf÷&ÖBÇÂrr’¢æf–ÇFW"‚†f÷&ÖB’Óâf÷&ÖBæ–æ6ÇVFW2‚tr’¢æÖ‚†f÷&ÖB’Óâ¶7W7FöÔf÷&ÖDÆ&VÄ¶W’†f÷&ÖB’Âf÷&ÖEÒ’¢çfÇVW2‚•Ð¢ç6÷'B‚†Â"’Óâ"æÆVæwF‚ÒæÆVæwF‚“° ¢òòFVÖ'V–ÆFW"f÷&ÖBföÆFW'2öÖ—BF†RvVæW&F–öâ&Vf—‚Âv†–ÆRFVÐ¢òò6&G2W6R6†÷'FVæVBÆ&VÂföÆÆ÷vVB'’F†R&r'VÆRÆ—7Bâ&W6öÇfP¢òòV6‚6&Bv–ç7B7F÷&vRçFV×26ò&÷F‚W6RF†R6ÖRg&–VæFÇ’æÖRà¢f÷"†6öç7B6&Böb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚rçFVÖÆ—7BçFVÕ¶FF×fÇVUÒr’’°¢6öç7B6fVBÒv–æF÷rå7F÷&vSòçFV×3òå´çVÖ&W"†6&BæFF6WBçfÇVR•Ó°¢6öç7Bf÷&ÖBÒ7G&–ær‡6fVCòæf÷&ÖBÇÂrr“°¢6öç7BF—FÆRÒ6&BçVW'•6VÆV7F÷"‚w7G&öærr“°¢–b‚F—FÆR’6öçF–çVS°¢–b‚f÷&ÖBæ–æ6ÇVFW2‚tr’’°¢òòöÆFW"–×÷'G26÷VÆB66–FVçFÆÇ’VæBF†R6ö×ÆWFR'VÆR7G&–æp¢òòFòF†RFVÒæÖRâ&V6÷fW"F†R7Vff—‚f÷"F—7Æ’æBW6RF†P¢òò7GVÂ&6Rf÷&ÖBÆ&VÂ–ç7FVBöbW‡÷6–ærF†R&æÆ—7Bà¢6öç7B6fVDæÖRÒ7G&–ær‡6fVCòææÖRÇÂrr’çG&–Ò‚“°¢6öç7BÆVv7’Ò6fVDæÖRæÖF6‚‚õåÅ¶vVåÇ2¥ÆBµÅÕÇ2¢‚â²•ÅÕÇ2¢‚â²’Bö’“°¢–b†ÆVv7’bbõ²Â²£ÕÒòçFW7B†ÆVv7•³Ò’’°¢6öç7Bf—'7E'VÆTæÖRÒÆVv7•³Òç7Æ—B‚rÂr•³ÒçG&–Ò‚“°¢6öç7BÆ&VÂÒvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB’ÇÂG¶f—'7E'VÆTæÖRÇÂF—7Æ”f÷&ÖDæÖR†f÷&ÖB—Ò²7W7FöÖ°¢6öç7BæW‡EF—FÆRÒ²G¶Æ&VÇÕÒG¶ÆVv7•³%ÒçG&–Ò‚—Ö°¢–b‡F—FÆRçFW‡D6öçFVçBÓÒæW‡EF—FÆR’F—FÆRçFW‡D6öçFVçBÒæW‡EF—FÆS°¢6öçF–çVS°¢Ð ¢òò6öÖRöÆFW"FVÒVçG&–W27F÷&VBöæÇ’F†R&r'VÆR7G&–ær2F†P¢òòFVÒæÖRâ–âF†B66RF†W&R—2æò6Æ÷6–ærÕFVÒæÖV7Vff—ƒ°¢òò&WÆ6RF†RÆöær'VÆRFW‡B–âF†Rf—6–&ÆR6&Bv—F‚—G2ÆVB'VÆRà¢6öç7Bf—'7E'VÆTæÖRÒ6fVDæÖRç7Æ—B‚rÂr•³ÒçG&–Ò‚“°¢6öç7BÆöö·4Æ–¶U&u'VÆW2Ò6fVDæÖRæÆVæwF‚âbbõ²Â²£ÕÒòçFW7B‡6fVDæÖR’b`¢÷ö¶V&–Æ—GÆ6öçfW&vVæ6WÆf÷'FVÖöçÇ6¶WF6†ÖöçÆÇ†&WB7WÆ6ÖöÖöç7Ç66ÆVÖöç7ÇF–W"6†–gGÆÆÖ÷7Bç’&–Æ—G’ö’çFW7B†f—'7E'VÆTæÖR“°¢–b‚Æöö·4Æ–¶U&u'VÆW2’6öçF–çVS°¢6öç7Bg&–VæFÇ’ÒvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB’ÇÂG¶f—'7E'VÆTæÖWÒ²7W7FöÖ°¢6öç7BæW‡EF—FÆRÒF—FÆRçFW‡D6öçFVç@¢ç&WÆ6R‚õåÅ¶vVåÇ2¥ÆBµÅÕÇ2¢ö’Ârr¢ç&WÆ6R‡6fVDæÖRÂg&–VæFÇ’“°¢–b†æW‡EF—FÆRÓÒF—FÆRçFW‡D6öçFVçB’F—FÆRçFW‡D6öçFVçBÒæW‡EF—FÆS°¢6öçF–çVS°¢Ð ¢6öç7B'VÆW2Òf÷&ÖBç7Æ—B‚tr•³ÒÇÂrs°¢6öç7B6fVDæÖRÒ7G&–ær‡6fVBææÖRÇÂrr’çG&–Ò‚“°¢6öç7Bæ÷&ÖÆ—¦VE'VÆW2ÒFõ6V&6„–B‡'VÆW2ç&WÆ6R‚õåÅ¶vVåÇ2¥ÆBµÅÕÇ2¢ö’Ârr’“°¢6öç7Bæ÷&ÖÆ—¦VDæÖRÒFõ6V&6„–B‡6fVDæÖR“°¢6öç7B&u'VÆW5&Vf—‚Òæ÷&ÖÆ—¦VE'VÆW2ç6Æ–6RƒÂÖF‚æÖ–âƒ#BÂæ÷&ÖÆ—¦VE'VÆW2æÆVæwF‚’“°¢6öç7BæÖT—5&u'VÆW2Ò&u'VÆW5&Vf—‚bbæ÷&ÖÆ—¦VDæÖRç7F'G5v—F‚‡&u'VÆW5&Vf—‚“°¢6öç7B7GVÅFVÔæÖRÒæÖT—5&u'VÆW0¢ò6fVDæÖRç6Æ–6R‡6fVDæÖRæÆ7D–æFW„öb‚uÒr’²’çG&–Ò‚¢¢6fVDæÖS°¢6öç7Bg&–VæFÇ”æÖRÒF—7Æ”f÷&ÖDæÖR†f÷&ÖB“°¢6öç7BæW‡EF—FÆRÒ²G¶g&–VæFÇ”æÖWÕÒG¶7GVÅFVÔæÖRòG¶7GVÅFVÔæÖWÖ¢rwÖ°¢–b‡F—FÆRçFW‡D6öçFVçBÓÒæW‡EF—FÆR’F—FÆRçFW‡D6öçFVçBÒæW‡EF—FÆS°¢Ð ¢f÷"†6öç7B†VF–æröb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚rçFV×æRƒ"r’’°¢ÆWBFW‡BÒ†VF–ærçFW‡D6öçFVçC°¢f÷"†6öç7Bf÷&ÖBöb7W7FöÔf÷&ÖG2’°¢–b‡FW‡Bæ–æ6ÇVFW2†f÷&ÖB’’FW‡BÒFW‡Bç&WÆ6R†f÷&ÖBÂF—7Æ”f÷&ÖDæÖR†f÷&ÖB’“°¢Ð¢–b††VF–ærçFW‡D6öçFVçBÓÒFW‡B’†VF–ærçFW‡D6öçFVçBÒFW‡C°¢Ð ¢f÷"†6öç7B'WGFöâöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚rçFV×æR'WGFöâr’’°¢–b‚'WGFöâçFW‡D6öçFVçBæ–æ6ÇVFW2‚t7W7FöÒ'VÆW3¢r’’6öçF–çVS°¢6öç7Bf÷&ÖBÒ7W7FöÔf÷&ÖG2æf–æB‚†6æF–FFR’Óâ°¢6öç7B'VÆW2Ò6æF–FFRç7Æ—B‚tr•³ÒÇÂrs°¢&WGW&â'VÆW2bb'WGFöâçFW‡D6öçFVçBæ–æ6ÇVFW2†7W7FöÒ'VÆW3¢G·'VÆW7Ö“°¢Ò“°¢–b‚f÷&ÖB’6öçF–çVS°¢6öç7BÆ&VÂÒF—7Æ”f÷&ÖDæÖR†f÷&ÖB“°¢6öç7B–6öâÒ'WGFöâçVW'•6VÆV7F÷"‚v’æf×ÇW2Ö6—&6ÆRr“òæ6ÆöæTæöFR‡G'VR“°¢'WGFöâç&WÆ6T6†–ÆG&Vâ‚âââ†–6öâò¶–6öâÂFö7VÖVçBæ7&VFUFW‡DæöFR†æWrG¶Æ&VÇÒFVÖ•Ò ¢¶Fö7VÖVçBæ7&VFUFW‡DæöFR†æWrG¶Æ&VÇÒFVÖ•Ò’“°¢Ð ¢òòÖF6‚föÆFW"Æ&VÇ2WfVâv†Vâ6†÷vF÷vâG&÷2&vVã’"g&öÒF†Rg&öçBà¢6öç7BvÆ¶W"ÒFö7VÖVçBæ7&VFUG&VUvÆ¶W"‡&ö÷BÂæöFTf–ÇFW"å4„õuõDU…B“°¢ÆWBFW‡DæöFS°¢v†–ÆR‚‡FW‡DæöFRÒvÆ¶W"ææW‡DæöFR‚’’’°¢ÆWBFW‡BÒFW‡DæöFRææöFUfÇVRÇÂrs°¢–b‚FW‡Bæ–æ6ÇVFW2‚tr’’6öçF–çVS°¢f÷"†6öç7Bf÷&ÖBöb7W7FöÔf÷&ÖG2’°¢6öç7B6†÷'D&6RÒf÷&ÖBç&WÆ6R‚õâ†vVåÆB²’ö’Ârr“°¢6öç7B6†÷'Df÷&ÖBÒ6†÷'D&6Ræ–æ6ÇVFW2‚tr’ò6†÷'D&6R¢f÷&ÖC°¢f÷"†6öç7B&röb¶f÷&ÖBÂ6†÷'Df÷&ÖEÒ’°¢–b‡&rbbFW‡Bæ–æ6ÇVFW2‡&r’’FW‡BÒFW‡Bç&WÆ6R‡&rÂF—7Æ”f÷&ÖDæÖR†f÷&ÖB’“°¢Ð¢Ð¢–b‡FW‡DæöFRææöFUfÇVRÓÒFW‡B’FW‡DæöFRææöFUfÇVRÒFW‡C°¢Ð ¢f÷"†6öç7BVÂöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚w7G&öærr’’°¢–b‚VÂçFW‡D6öçFVçBæ–æ6ÇVFW2‚tr’’6öçF–çVS°¢VÂçFW‡D6öçFVçBÒVÂçFW‡D6öçFVçBç&WÆ6R€¢õÅ³õÇ2¢†vVåÆBµÇr¤µåÅÕÒ¢•ÅÓòö’À¢†ÖF6‚Âf÷&ÖB’Óâ²G¶F—7Æ”f÷&ÖDæÖR†f÷&ÖB—ÕÖ ¢“°¢Ð¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ$7W7FöÒf÷&ÖG2"6V7F–öâ–âF†Rf÷&ÖBG&÷F÷vâÒÒÒÒÒÒÒÒÒÐ ¢6öç7Bdõ$ÔEô%DâÒv'WGFöå¶æÖSÒ'6VÆV7Df÷&ÖB%Òs° ¢òòWfW'’F—7F–æ7B7W7FöÒ×'VÆRf÷&ÖBg&öÒ6fVBFV×2‚²F†R÷VâFVÒ’à¢gVæ7F–öâ7W7FöÔf÷&ÖDæÖTW'&÷"†f÷&ÖBÆÆ&VÂÇ&WÆ6–æsÖçVÆÂ—°¢6öç7BæÖS×7V6‚†Æ&VÂ’çFôÆ÷vW$66R‚“¶–b‚æÖR—&WGW&ârs°¢6öç7BÆ&VÇ3ÖvWD7W7FöÔf÷&ÖDÆ&VÇ2‚’Æ6öFW3ÖæWr6WB…²ââæ7F—fT–×÷'FVDf÷&ÖD6öFW2‚’Ââââ‡v–æF÷rå7F÷&vSòçFV×7ÇÅµÒ’æÖ‡CÓçCòæf÷&ÖB•Ò“°¢f÷"†6öç7B6öFRöb6öFW2––b†6öFSòæ–æ6ÇVFW2‚tr’bb‚&WÆ6–æwÇÆ6†ÆÆVævTf÷&ÖD–FVçF—G’†6öFR’ÓÖ6†ÆÆVævTf÷&ÖD–FVçF—G’‡&WÆ6–ær’’bf6†ÆÆVævTf÷&ÖD–FVçF—G’†6öFR’ÓÖ6†ÆÆVævTf÷&ÖD–FVçF—G’†f÷&ÖB’bg7V6‚†Æ&VÇ5¶6öFU×ÇÆF—7Æ”f÷&ÖDæÖR†6öFR’’çFôÆ÷vW$66R‚“ÓÓÖæÖR—&WGW&âuF†Bf÷&ÖBæÖRÇ&VG’&VÆöæw2FòF–ffW&VçB6†ÆÆVævR6öFRâ6†ö÷6RF–ffW&VçBæÖRâs°¢&WGW&ârs°¢Ð¢gVæ7F–öâæ÷&ÖÆ—¦T–×÷'FVDf÷&ÖDæÖW2‚—°¢6öç7BÆ&VÇ3ÖvWD7W7FöÔf÷&ÖDÆ&VÇ2‚’Æ6öFW3Õ²ââææWr6WB…²âââ‡v–æF÷rå7F÷&vSòçFV×7ÇÅµÒ’æÖ‡CÓçCòæf÷&ÖB’Âââæ7F—fT–×÷'FVDf÷&ÖD6öFW2‚•Ò•Òæf–ÇFW"†cÓæcòæ–æ6ÇVFW2‚tr’“°¢6öç7B&VæÖW3ÖæWrÖ‚’ÇW6VCÖæWrÖ‚’Ç&W6W'fVCÖæWr6WB†6öFW2æÖ†cÓç7V6‚†Æ&VÇ5¶e×ÇÆF—7Æ”f÷&ÖDæÖR†b’’çFôÆ÷vW$66R‚’’æf–ÇFW"„&ööÆVâ’“¶ÆWB6†ævVCÖfÇ6S°¢f÷"†6öç7B6öFRöb6öFW2—¶6öç7BæÖS×7V6‚†Æ&VÇ5¶6öFU×ÇÆF—7Æ”f÷&ÖDæÖR†6öFR’“¶–b‚æÖR–6öçF–çVS¶–b‚Æ&VÇ5¶6öFUÒ—¶Æ&VÇ5¶6öFUÓÖæÖS¶6†ævVC×G'VS·Ö6öç7B–CÖ6†ÆÆVævTf÷&ÖD–FVçF—G’†6öFR’Æ¶W“ÖæÖRçFôÆ÷vW$66R‚’Ç&–÷#×W6VBævWB†¶W’“°¢–b‚&–÷'ÇÇ&–÷#ÓÓÖ–B—·W6VBç6WB†¶W’Æ–B“¶6öçF–çVS·Ð¢6öç7Bw&÷WÖ–B²uÆâr¶¶W“¶–b‡&VæÖW2æ†2†w&÷W’—¶Æ&VÇ5¶6öFUÓ×&VæÖW2ævWB†w&÷W“¶6†ævVC×G'VS¶6öçF–çVS·Ð¢ÆWBãÓ"ÆæW‡C¶F÷¶æW‡CÖæÖR²r‚r¶â²²²r’s·×v†–ÆR‡&W6W'fVBæ†2†æW‡BçFôÆ÷vW$66R‚’’“°¢Æ&VÇ5¶6öFUÓÖæW‡C·&VæÖW2ç6WB†w&÷WÆæW‡B“·&W6W'fVBæFB†æW‡BçFôÆ÷vW$66R‚’“·W6VBç6WB†æW‡BçFôÆ÷vW$66R‚’Æ–B“¶6†ævVC×G'VS·Ð¢–b†6†ævVB–Æö6Å7F÷&vRç6WD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’Ä¥4ôâç7G&–æv–g’†Æ&VÇ2’“°¢Ð¢gVæ7F–öâ7F—fT–×÷'FVDf÷&ÖD6öFW2‚’°¢&WGW&â²ââææWr6WB‚‡v–æF÷rå7F÷&vSòçFV×7ÇÅµÒ’æÖ‡FVÓÓå7G&–ær‡FVÓòæf÷&ÖGÇÂrr’’æf–ÇFW"†f÷&ÖCÓæf÷&ÖBæ–æ6ÇVFW2‚tr’’•Ó°¢Ð¢ÆWB6fVDf÷&ÖG56æ6†÷BÒçVÆÃ°¢gVæ7F–öâ6fVD7W7FöÔf÷&ÖG2‚’°¢6öç7B6öFW3Ö7F—fT–×÷'FVDf÷&ÖD6öFW2‚“°¢6öç7B6–væGW&SÒ‚“Óä¥4ôâç7G&–æv–g’…¶6öFW2ç6Æ–6R‚’ç6÷'B‚’ÆÆö6Å7F÷&vRævWD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’’ÆÆö6Å7F÷&vRævWD—FVÒ„„”DDTåô”Õõ%DTEôdõ$ÔE5ô´U’’ÆÆö6Å7F÷&vRævWD—FVÒ„DTÄUDTEô”Õõ%DTEôdõ$ÔE5ô´U’•Ò“°¢ÆWB¶W“·G'—¶¶W“×6–væGW&R‚“·Ö6F6‡¶¶W“ÖçVÆÃ·Ð¢–b†¶W’bb6fVDf÷&ÖG56æ6†÷Còæ¶W“ÓÓÖ¶W’bb6fVDf÷&ÖG56æ6†÷Bç&Vv—7G'“ÓÓ×v–æF÷rä&GFÆTf÷&ÖG2—&WGW&â6fVDf÷&ÖG56æ6†÷Bæf÷&ÖG2ç6Æ–6R‚“°¢æ÷&ÖÆ—¦T–×÷'FVDf÷&ÖDæÖW2‚“°¢6öç7BÖÖæWrÖ‚’ÆW†6ÇVFVCÖæWr6WB…²ââævWD†–FFVä–×÷'FVDf÷&ÖD¶W—2‚’ÂââævWDFVÆWFVD–×÷'FVDf÷&ÖD¶W—2‚•ÒæÖ†6†ÆÆVævTf÷&ÖD–FVçF—G’’“°¢f÷"†6öç7Bböb6öFW2—°¢6öç7B–FVçF—G“Ö6†ÆÆVævTf÷&ÖD–FVçF—G’†b“°¢–b†W†6ÇVFVBæ†2†–FVçF—G’’–6öçF–çVS°¢6öç7B–FVçF—G”æDÆ&VÃÔ¥4ôâç7G&–æv–g’…¶–FVçF—G’ÆvWD7W7FöÔf÷&ÖDÆ&VÂ†b•Ò“°¢–b‚Öæ†2†–FVçF—G”æDÆ&VÂ’–Öç6WB†–FVçF—G”æDÆ&VÂÆb“°¢Ð¢6öç7Bf÷&ÖG3Õ²ââæÖçfÇVW2‚•Òç6÷'B‚†Æ"“ÓæF—7Æ”f÷&ÖDæÖR†’æÆö6ÆT6ö×&R†F—7Æ”f÷&ÖDæÖR†"’—ÇÆæÆö6ÆT6ö×&R†"’“°¢G'—¶¶W“×6–væGW&R‚“·Ö6F6‡¶¶W“ÖçVÆÃ·Ð¢–b†¶W’—6fVDf÷&ÖG56æ6†÷C×¶¶W’Ç&Vv—7G'“§v–æF÷rä&GFÆTf÷&ÖG2Æf÷&ÖG7Ó°¢&WGW&âf÷&ÖG2ç6Æ–6R‚“°¢Ð ¢òò¶VWF†RæF—fRG&÷F÷vâæF—fRâ–×÷'FVBf÷&ÖG2&VÖ–â6fVBv—F€¢òòF†V—"FV×2æB–â–×÷'Bf÷&ÖBÂ'WBæWfW"&V6öÖRG&÷F÷vâVçG&–W2à¢gVæ7F–öâ—4–×÷'FVDf÷&ÖDVçG'’†¶W’Âf÷&ÖB’°¢&WGW&âf÷&ÖCòåõ÷öÅ6fVDf÷&ÖBÇÂ7G&–ær†¶W’’æ–æ6ÇVFW2‚tr’ÇÂ7G&–ær†f÷&ÖCòæ–BÇÂrr’æ–æ6ÇVFW2‚tr“°¢Ð¢gVæ7F–öâ&VÖ÷fT–æ¦V7FVDf÷&ÖDVçG&–W2‚’°¢6öç7Bf÷&ÖG3×v–æF÷rä&GFÆTf÷&ÖG3°¢–b‚f÷&ÖG2—&WGW&ã°¢6öç7B6fVCÖæWr6WB‡6fVD7W7FöÔf÷&ÖG2‚’“¶f÷"†6öç7B¶¶W’Æf÷&ÖEÖöbö&¦V7BæVçG&–W2†f÷&ÖG2’––b†—4–×÷'FVDf÷&ÖDVçG'’†¶W’Æf÷&ÖB’bb†f÷&ÖBåõ÷öÅ6fVDf÷&ÖBbff÷&ÖBç6V7F–öãÓÓÒt–×÷'FVBf÷&ÖG2rbg6fVBæ†2†¶W’’’–FVÆWFRf÷&ÖG5¶¶W•Ó°¢Ð¢gVæ7F–öâ–ç7FÆÄæF—fT7W7FöÔf÷&ÖG2‚’°¢6öç7Bf÷&ÖG2Òv–æF÷rä&GFÆTf÷&ÖG3°¢–b†f÷&ÖG2’f÷"†6öç7B¶–BÂæÖUÒöbµ²vvVã–&öçW7G—RrÂt&öçW2G—RuÒÂ²vvVã—F†V6&FvÖRrÂuF†R6&BvÖRuÒÂ²vvVã—G—W7Æ—BrÂuG—R7Æ—BuÒÂ²vvVã–7W7FöÖvÖRrÂt7W7FöÒvÖRuÕÒ’°¢–b‚f÷&ÖG5¶–EÒ’f÷&ÖG5¶–EÒÒ²ââæf÷&ÖG2ævVã–÷RÂ–BÂæÖS¢u´vVâ•Òr²æÖRÀ¢6V7F–öã¢t÷F†W"ÖWFvÖW2rÂ6V&6…6†÷s¢fÇ6RÂ6†ÆÆVævU6†÷s¢fÇ6RÀ¢—5FVÖ'V–ÆFW$f÷&ÖC¢G'VRÂFVÖ'V–ÆFW$f÷&ÖC¢–BÂÖöC¢vvVã’rÂVffV7EG—S¢tf÷&ÖBwÓ°¢f÷&ÖG5¶–EÒæ—5FVÖ'V–ÆFW$f÷&ÖBÒG'VS°¢Ð¢&VÖ÷fT–æ¦V7FVDf÷&ÖDVçG&–W2‚“°¢6öç7B&÷Fó×v–æF÷räf÷&ÖE÷Wòç&÷F÷G—RÆÆös×v–æF÷rä&GFÆTÆös°¢–b‚&÷Fóòç&VæFW$f÷&ÖG7ÇÂÆör—&WGW&ã°¢f÷"†6öç7BÖWF†öBöb²vf÷&ÖDæÖRrÂvW66Tf÷&ÖBuÒ––b‡G—VöbÆöu¶ÖWF†öEÓÓÓÒvgVæ7F–öâr—F6„ÖWF†öB†ÆörÆÖWF†öBÂwöÂ×6fVBÖf÷&ÖBÖÆ&VÂÖöæÇ’rÆ÷&–v–æÃÓægVæ7F–öâ†f÷&ÖBÂââæ&w2—°¢–b…7G&–ær†f÷&ÖGÇÂrr’æ–æ6ÇVFW2‚tr’—¶6öç7BæÖSÖvWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB—ÇÆF—7Æ”f÷&ÖDæÖR†f÷&ÖB“·&WGW&âÖWF†öCÓÓÒvW66Tf÷&ÖBsöÆöræW66T…DÔÂ†æÖR“¦æÖS·Ð¢&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2Æf÷&ÖBÂââæ&w2“°¢Ò“°¢F6„ÖWF†öB‡&÷FòÂw6†÷VÆDF—7Æ”f÷&ÖBrÂwöÂÖ–×÷'FVBÖ6†ÆÆVævRÖöæÇ’rÆ÷&–v–æÃÓægVæ7F–öâ†f÷&ÖBÂââæ&w2—¶–b†f÷&ÖCòåõ÷öÅ6fVDf÷&ÖB—&WGW&âF†—2ç6VÆV7EG—SÓÓÒv6†ÆÆVævRwÇÇF†—2ç6VÆV7EG—SÓÓÒwFVÖ'V–ÆFW"s·&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2Æf÷&ÖBÂââæ&w2“·Ò“°¢F6„ÖWF†öB‡&÷FòÂw&VæFW$f÷&ÖG2rÂwöÂÖ–×÷'FVBÖ6†ÆÆVævRÖf÷&ÖG2rÆ÷&–v–æÃÓægVæ7F–öâ‚ââæ&w2—°¢&VÖ÷fT–æ¦V7FVDf÷&ÖDVçG&–W2‚“°¢6öç7B6fVC×6fVD7W7FöÔf÷&ÖG2‚“°¢f÷"†6öç7B6öFRöb6fVB—¶6öç7B&6S×v–æF÷rä&GFÆTf÷&ÖG3òå¶6öFRç7Æ—B‚tr•³ÕÓ¶–b‚&6R–6öçF–çVS·v–æF÷rä&GFÆTf÷&ÖG5¶6öFUÓ×²ââæ&6RÆ–C¦6öFRÆæÖS¦F—7Æ”f÷&ÖDæÖR†6öFR’ÆVffV7EG—S¢tf÷&ÖBrÆ&GFÆTf÷&ÖC§VæFVf–æVBÇ6V7F–öã¢t–×÷'FVBf÷&ÖG2rÆ6öÇVÖã¤ö&¦V7BçfÇVW2‡v–æF÷rä&GFÆTf÷&ÖG2’æf–æB†cÓâõä6†ÆÆVævV&ÆRô×2Bö’çFW7B†bç6V7F–öçÇÂrr’“òæ6öÇVÖçÇÃ"Ç6V&6…6†÷s¦fÇ6RÆ6†ÆÆVævU6†÷s§G'VRÆ—5FVÖ'V–ÆFW$f÷&ÖC§G'VRÇFVÖ'V–ÆFW$f÷&ÖC¦6öFRÅõ÷öÅ6fVDf÷&ÖC§G'VWÓ·Ð¢ÆWB‡FÖÃ×&VæFW$–×÷'FVDf÷&ÖE6V&6‚‡F†—2Â‚“Óæ÷&–v–æÂæÇ’‡F†—2Æ&w2’“¶f÷"†6öç7B6öFRöb6fVB–‡FÖÃÖ‡FÖÂç7Æ—B‚wfÇVSÒ"r¶6öFR²r"r’æ¦ö–â‚wfÇVSÒ"r¶ÆöræW66T…DÔÂ†6öFR’²r"r“²6öç7B6V7F–öãÒóÇãÆFWF–Ç2…µãåÒ§6V7F–öãÒ$–×÷'FVBf÷&ÖG2%µãåÒ¢“åµÇ5Å5Ò£òƒó£ÅÂöFWF–Ç3ãÅÂ÷çÂƒóÓÅÂ÷VÃâ’’ó°¢6öç7BÖF6ƒ×6V7F–öâæW†V2†‡FÖÂ“¶–b†ÖF6‚—¶6öç7BF&vWCÒóÇãÆFWF–Ç5µãåÒ§6V7F–öãÒ$6†ÆÆVævV&ÆRô×2%µãåÒ£åµÇ5Å5Ò£óÅÂöFWF–Ç3ãÅÂ÷âö“¶–b‡F&vWBçFW7B†‡FÖÂ’—¶‡FÖÃÖ‡FÖÂç&WÆ6R‡6V7F–öâÂrr“¶6öç7B6öçFVçCÖÖF6…³Ò²†ÖF6…³ÒæVæG5v—F‚‚sÂ÷âr“òrs¢sÂöFWF–Ç3ãÂ÷âr“¶‡FÖÃÖ‡FÖÂç&WÆ6R‡F&vWBÆ†VF–æsÓæ†VF–ær¶6öçFVçB“·×Ð¢&WGW&â‡FÖÃ°¢Ò“°¢Ð ¢gVæ7F–öâFV6÷&FT7W7FöÔf÷&ÖDG&÷F÷vâ‚’¶–b‚•5ôDÔtUô4Ä2––ç7FÆÄæF—fT7W7FöÔf÷&ÖG2‚“·Ð ¢òò–6¶–ær7W7FöÒf÷&ÖBv†–ÆRFVÒ—2÷VâÆ–W2—BF—&V7FÇ¢òò‡F†RæF—fR†æFÆW"FöW6âwB¶æ÷rF†W6Rf÷&ÖB7G&–æw2’à¢ÆWB7W7FöÔG&÷F÷väÆ—7FVæW$–ç7FÆÆVBÒfÇ6S°¢gVæ7F–öâ–ç7FÆÄ7W7FöÔf÷&ÖDG&÷F÷väÆ—7FVæW"‚’°¢–b†7W7FöÔG&÷F÷väÆ—7FVæW$–ç7FÆÆVB’&WGW&ã°¢7W7FöÔG&÷F÷väÆ—7FVæW$–ç7FÆÆVBÒG'VS° ¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢6öç7B'FâÒRçF&vWCòæ6Æ÷6W7Còâ‚v'WGFöå¶FF×öÂÖ7W7FöÕÒr“°¢–b‚'Fâ’&WGW&ã°¢–b†RçF&vWBæ6Æ÷6W7B‚ræf×7F"r’’&WGW&ã²òòff÷&—F–æs¢ÆVfR—BFòF†R6Æ–Vç@ ¢6öç7B&ööÒÒvWEFVÖ'V–ÆFW%&ööÒ‚“°¢–b‚&ööÓòæ7W%FVÒ’&WGW&ã²òòFVÒÆ—7Bò÷F†W"–6¶W'3¢ÆWBF†R6Æ–VçB†æFÆR—@ ¢Rç&WfVçDFVfVÇB‚“°¢Rç7F÷–ÖÖVF–FU&÷vF–öâ‚“° ¢6öç7B¶&6RÂ'VÆUFW‡BÒruÒÒ7G&–ær†'FâçfÇVR’ç7Æ—B‚tr“°¢6öç7B'VÆW2Ò'VÆUFW‡Bç7Æ—B‚rÂr’æÖ‡7V6‚’æf–ÇFW"„&ööÆVâ“°¢G'’²Ç•FVÔf÷&ÖB‡&ööÒÂ&6RÂ'VÆW2“²Ð¢6F6‚†W'"’²6öç6öÆRæW'&÷"„ÄôrÂt7W7FöÒf÷&ÖB–6²f–ÆVC¢rÂW'"“²Ð ¢G'’²æ6Æ÷6U÷W‚“²Ò6F6‚†W'"’²ò¢÷WÇ&VG’vöæR¢òÐ¢ÒÂG'VR“°¢Ð ¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ¢òò4ÔôtôâU4tR5DE2D ¢òòFVÖ'V–ÆFW"%7FG2"'WGFöâÓâF"v—F‚ÖöçF‚òf÷&ÖBò&F–æp¢òò&6VÆ–æRò6÷'B6öçG&öÇ2æBÆ—7BöbWfW'’ö¼:–ÖöââV6‚&÷p¢òòW‡æG2–çFòF†RÖ÷fW6WG2FF†&–Æ—F–W2Â—FV×2ÂÖ÷fW2Â7&VG2À¢òòFW&G—W2ÂFVÖÖFW2Â6†V6·2æB6÷VçFW'2’à¢òð¢òòFF¢‡GG3¢ò÷wwrç6Öövöâæ6öÒ÷7FG2óÆÖöçFƒâö6†÷2óÆf÷&ÖCâÓÆ&6VÆ–æSâæ§6öà¢òò‡F†R6†÷2¥4ôâ†öÆG2WfW'—F†–ærF†RÖ÷fW6WBçG‡Bf–ÆW2Fò’à¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ ¢6öç7BU4tRÒ°¢$4S¢v‡GG3¢ò÷wwrç6Öövöâæ6öÒ÷7FG2òrÀ¢$ôôÕô”C¢wf–Wr×öÇW6vW7FG2rÀ¢$Te3¢wöÂ×W6vR×&Vg2rÀ¢òòG&–VB–â÷&FW#²F†Rf—'7BöæRF†Bç7vW'2—2&VÖVÖ&W&VBâ6Öövöâæ6öÐ¢òòÖ’æ÷B6VæB4õ%2†VFW'2Â–âv†–6‚66RF†R&÷†–W2F¶R÷fW"à¢dUD4„U%3¢°¢‡W&Â’Óâv‡GG3¢ò÷6Öövöâ×7FG2æ&ö'F†VGVFS3"çv÷&¶W'2æFWbòr²W&Âç6Æ–6R…U4tRä$4RæÆVæwF‚’À¢‡W&Â’ÓâW&ÂÀ¢ÒÀ¢$4TÄ”äUõ$TdU$Tä4S¢³c3Âc“RÂSÂscÂƒ#UÒÀ¢Ô…ô44„TEôDD4UE3¢BÀ¢Dõ¢¶&–Æ—F–W3¢‚Â—FV×3¢ÂÖ÷fW3¢BÂ7&VG3¢bÂFW&¢bÂFVÖÖFW3¢Â6÷VçFW'3¢‡ÒÀ¢Ó° ¢6öç7BU4tUõ4õ%E2Ò°¢W6vS¢¶Æ&VÃ¢uW6vRRwÒÀ¢&s¢¶Æ&VÃ¢u&r6÷VçBwÒÀ¢f–&–Æ—G“¢¶Æ&VÃ¢uf–&–Æ—G’6V–Æ–ærwÒÀ¢Ó°¢6öç7BU4tUõ5DEôÄ$TÅ2Ò²t…rÂtF²rÂtFVbrÂu7rÂu7BrÂu7RuÓ°¢6öç7BU4tUôÔôåD…2Ò²t¦çV'’rÂtfV''V'’rÂtÖ&6‚rÂt&–ÂrÂtÖ’rÂt§VæRrÂt§VÇ’rÀ¢tVwW7BrÂu6WFVÖ&W"rÂtö7Fö&W"rÂtæ÷fVÖ&W"rÂtFV6VÖ&W"uÓ° ¢6öç7BW6vTW62Ò‡2’Óâ&GFÆTÆöræW66T…DÔÂ…7G&–ær‡2óòrr’“°¢6öç7BW6vTÆ7E6VvÖVçBÒ†‡&Vb’Óâ7G&–ær†‡&Vb’ç&WÆ6R‚õÂò²BòÂrr’ç7Æ—B‚ròr’ç÷‚“° ¢òòÒÒÒÒÒÒÒÒÒÒæWGv÷&²ÒÒÒÒÒÒÒÒÒÐ ¢ÆWBW6vTfWF6†W$–æFW‚Ò° ¢7–æ2gVæ7F–öâW6vTfWF6…FW‡B‡W&ÂÂ—5fÆ–B’°¢6öç7BW'&÷'2ÒµÓ°¢f÷"†ÆWBâÒ²âÂU4tRädUD4„U%2æÆVæwFƒ²â²²’°¢6öç7B’Ò‡W6vTfWF6†W$–æFW‚²â’RU4tRädUD4„U%2æÆVæwFƒ°¢6öç7BF&vWBÒU4tRädUD4„U%5¶•Ò‡W&Â“°¢G'’°¢6öç7B&W7öç6RÒv—BfWF6‚‡F&vWB“°¢–b‚&W7öç6Ræö²’F‡&÷ræWrW'&÷"‚t…EEr²&W7öç6Rç7FGW2“°¢6öç7BFW‡BÒv—B&W7öç6RçFW‡B‚“°¢–b†—5fÆ–Bbb—5fÆ–B‡FW‡B’’F‡&÷ræWrW'&÷"‚wVæW‡V7FVB&W7öç6Rr“°¢W6vTfWF6†W$–æFW‚Ò“°¢&WGW&âFW‡C°¢Ò6F6‚†W'&÷"’°¢W'&÷'2çW6‚†G¶æWrU$Â‡F&vWB’æ†÷7GÓ¢G¶W'&÷"æÖW76vWÖ“°¢Ð¢Ð¢F‡&÷ræWrW'&÷"†W'&÷'2æ¦ö–â‚rÂr’“°¢Ð ¢6öç7BW6vTF—$66†RÒæWrÖ‚“°¢gVæ7F–öâW6vTÆ—7DF—"‡W&Â’°¢–b‚W6vTF—$66†Ræ†2‡W&Â’’°¢6öç7B&öÖ—6RÒW6vTfWF6…FW‡B‡W&ÂÂ‡B’Óâö‡&VeÇ2£Òö’çFW7B‡B’’çF†Vâ‚†‡FÖÂ’Óà¢²ââæ‡FÖÂæÖF6„ÆÂ‚ö‡&VcÒ"…µâ#ò5Ò²’"öv’•ÒæÖ‚†Ò’Óâ°¢G'’²&WGW&âFV6öFUU$”6ö×öæVçB†Õ³Ò“²Ò6F6‚†R’²&WGW&âÕ³Ó²Ð¢Ò¢“°¢W6vTF—$66†Rç6WB‡W&ÂÂ&öÖ—6R“°¢&öÖ—6Ræ6F6‚‚‚’ÓâW6vTF—$66†RæFVÆWFR‡W&Â’“°¢Ð¢&WGW&âW6vTF—$66†RævWB‡W&Â“°¢Ð ¢òòæWvW7Bf—'7Bà¢7–æ2gVæ7F–öâW6vTÖöçF‡2‚’°¢6öç7B‡&Vg2Òv—BW6vTÆ—7DF—"…U4tRä$4R“°¢6öç7BÖöçF‡2ÒæWr6WB†‡&Vg2æÖ‡W6vTÆ7E6VvÖVçB’æf–ÇFW"‚‡2’ÓâõåÆG³GÒÕÆG³'Ò‚Òâ²“òBòçFW7B‡2’’“°¢&WGW&â²ââæÖöçF‡5Òç6÷'B‚†Â"’Óâ"æÆö6ÆT6ö×&R†’“°¢Ð ¢òòf÷&ÖD–BÓâ66VæF–ærÆ—7Böb&F–ær&6VÆ–æW2V&Æ—6†VBF†BÖöçF‚à¢7–æ2gVæ7F–öâW6vTf÷&ÖG2†ÖöçF‚’°¢6öç7B‡&Vg2Òv—BW6vTÆ—7DF—"†GµU4tRä$4WÒG¶ÖöçF‡Òö6†÷2ö“°¢6öç7Bf÷&ÖG2ÒæWrÖ‚“°¢f÷"†6öç7B‡&Vböb‡&Vg2’°¢6öç7BÒÒW6vTÆ7E6VvÖVçB†‡&Vb’æÖF6‚‚õâ‚â²’Ò…ÆB²•Âæ§6öâBò“°¢–b‚Ò’6öçF–çVS°¢–b‚f÷&ÖG2æ†2†Õ³Ò’’f÷&ÖG2ç6WB†Õ³ÒÂµÒ“°¢f÷&ÖG2ævWB†Õ³Ò’çW6‚„çVÖ&W"†Õ³%Ò’“°¢Ð¢f÷"†6öç7BÆ—7Böbf÷&ÖG2çfÇVW2‚’’Æ—7Bç6÷'B‚†Â"’ÓâÒ"“°¢&WGW&âf÷&ÖG3°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒFFÒÒÒÒÒÒÒÒÒÐ ¢òò55TÕD”ôã¢6†÷2¥4ôâ7F÷&W2F†R6V–Æ–ær2â'&’v†÷6Rf—'7BVçG'’—0¢òòF†RçVÖ&W"6†÷vâ–âF†RÖ÷fW6WBçG‡Bâ–bF†RçVÖ&W'2Æöö²w&öærÂ–ç7V7@¢òòâVçG'’w2%f–&–Æ—G’6V–Æ–ær"–âF†R6öç6öÆRæBF§W7BF†—2öæRgVæ7F–öâà¢gVæ7F–öâW6vUf–&–Æ—G’†VçG'’’°¢6öç7BbÒVçG'•²uf–&–Æ—G’6V–Æ–æruÓ°¢–b‚'&’æ—4'&’‡b’’&WGW&âçVÖ&W"æ—4f–æ—FR„çVÖ&W"‡b’’òÖF‚æfÆö÷"„çVÖ&W"‡b’’¢çVÆÃ°¢6öç7BF÷ÒçVÖ&W"‡e³Ò“²òò·Æ–W'2ÂF÷u„RÂ“—F‚W&6VçF–ÆRu„RÂ“WF‚W&6VçF–ÆRu„UÐ¢&WGW&âçVÖ&W"æ—4f–æ—FR‡F÷’òÖF‚æfÆö÷"‡F÷’¢çVÆÃ°¢Ð¢gVæ7F–öâW6vT'V–ÆDFF6WB†§6öâ’°¢6öç7B&÷w2Òö&¦V7BæVçG&–W2†§6öâæFFÇÂ·Ò’æÖ‚…¶æÖRÂVçG'•Ò’Óâ‡°¢æÖRÀ¢–C¢Fô”B†æÖR’À¢W6vS¢çVÖ&W"†VçG'’çW6vR’ÇÂÂòòg&7F–öâöbFV×2‡7V×2Fòb7&÷72f÷&ÖB¢&s¢çVÖ&W"†VçG'•²u&r6÷VçBuÒ’ÇÂÀ¢f–&–Æ—G“¢W6vUf–&–Æ—G’†VçG'’’À¢VçG'’À¢&æ³¢À¢Ò’“°¢&÷w2ç6÷'B‚†Â"’Óâ"çW6vRÒçW6vRÇÂ"ç&rÒç&r“°¢&÷w2æf÷$V6‚‚‡&÷rÂ’’Óâ²&÷rç&æ²Ò’²²Ò“°¢&WGW&â°¢–æfó¢§6öâæ–æfòÇÂ·ÒÀ¢&÷w2À¢'”–C¢æWrÖ‡&÷w2æÖ‚‡"’Óâ·"æ–BÂ%Ò’’À¢Ö…W6vS¢&÷w5³ÓòçW6vRÇÂÀ¢Ó°¢Ð ¢6öç7BW6vTFF6WG2ÒæWrÖ‚“²òò6ÖÆÂÅ%S¢F†W6Rf–ÆW26â&R6WfW&ÂÔ ¢7–æ2gVæ7F–öâW6vTÆöDFF6WB†ÖöçF‚Âf÷&ÖBÂ&6VÆ–æR’°¢6öç7B¶W’ÒG¶ÖöçF‡ÒòG¶f÷&ÖGÒÒG¶&6VÆ–æWÖ°¢–b‡W6vTFF6WG2æ†2†¶W’’’°¢6öç7B†—BÒW6vTFF6WG2ævWB†¶W’“°¢W6vTFF6WG2æFVÆWFR†¶W’“°¢W6vTFF6WG2ç6WB†¶W’Â†—B“°¢&WGW&â†—C°¢Ð ¢6öç7BW&ÂÒGµU4tRä$4WÒG¶ÖöçF‡Òö6†÷2òG¶f÷&ÖGÒÒG¶&6VÆ–æWÒæ§6öæ°¢6öç7BFW‡BÒv—BW6vTfWF6…FW‡B‡W&ÂÂ‡B’ÓâBçG&–Õ7F'B‚’ç7F'G5v—F‚‚w²r’“°¢6öç7BFF6WBÒW6vT'V–ÆDFF6WB„¥4ôâç'6R‡FW‡B’“° ¢W6vTFF6WG2ç6WB†¶W’ÂFF6WB“°¢v†–ÆR‡W6vTFF6WG2ç6—¦RâU4tRäÔ…ô44„TEôDD4UE2’°¢W6vTFF6WG2æFVÆWFR‡W6vTFF6WG2æ¶W—2‚’ææW‡B‚’çfÇVR“°¢Ð¢&WGW&âFF6WC°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒÆ&VÇ2ÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâW6vTÖöçF„Æ&VÂ†–B’°¢6öç7BÒÒ7G&–ær†–B’æÖF6‚‚õâ…ÆG³GÒ’Ò…ÆG³'Ò’ƒó¢Ò‚â²’“òBò“°¢–b‚Ò’&WGW&â–C°¢&WGW&âGµU4tUôÔôåD…5´çVÖ&W"†Õ³%Ò’ÒÒÇÂÕ³%×ÒG¶Õ³×Ö²†Õ³5Òò‚G¶Õ³5×Ò–¢rr“°¢Ð ¢6öç7BW6vTvVäöbÒ†–B’ÓâçVÖ&W"…7G&–ær†–B’æÖF6‚‚õævVâ…ÆB²’ò“òå³Ò’ÇÂ° ¢gVæ7F–öâW6vTf÷&ÖDÆ&VÂ†–B’°¢6öç7B¶æ÷vâÒv–æF÷rä&GFÆTf÷&ÖG3òå¶–EÓòææÖS°¢–b†¶æ÷vâ’&WGW&â¶æ÷vã°¢6öç7BÒÒ7G&–ær†–B’æÖF6‚‚õævVâ…ÆB²’‚â¢’Bò“°¢&WGW&âÒò´vVâG¶Õ³×ÕÒG¶Õ³%ÒÇÂ–GÖ¢–C°¢Ð ¢gVæ7F–öâW6vTFW„f÷"†f÷&ÖB’°¢6öç7BvVâÒW6vTvVäöb†f÷&ÖB“°¢G'’²&WGW&âvVâbbFW‚æf÷$vVâòFW‚æf÷$vVâ†vVâ’¢FWƒ²Ò6F6‚†R’²&WGW&âFWƒ²Ð¢Ð ¢òò·¶vVâÂ—FV×3¢·¶–BÂÆ&VÇÕ×ÕÒÂæWvW7BvVæW&F–öâf—'7Bà¢gVæ7F–öâW6vTw&÷Wf÷&ÖG2†–G2’°¢6öç7Bw&÷W2ÒæWrÖ‚“°¢f÷"†6öç7B–Böb–G2’°¢6öç7BvVâÒW6vTvVäöb†–B“°¢–b‚w&÷W2æ†2†vVâ’’w&÷W2ç6WB†vVâÂµÒ“°¢w&÷W2ævWB†vVâ’çW6‚‡¶–BÂÆ&VÃ¢W6vTf÷&ÖDÆ&VÂ†–B’ç&WÆ6R‚õåÅ´vVâÆBµÅÕÇ2¢òÂrr—Ò“°¢Ð¢&WGW&â²ââæw&÷W2æVçG&–W2‚•Ð¢ç6÷'B‚†Â"’Óâ%³ÒÒ³Ò¢æÖ‚…¶vVâÂ—FV×5Ò’Óâ‡¶vVâÂ—FV×3¢—FV×2ç6÷'B‚†Â"’ÓâæÆ&VÂæÆö6ÆT6ö×&R†"æÆ&VÂ’—Ò’“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ&÷r²FWF–Â…DÔÂÒÒÒÒÒÒÒÒÒÐ ¢6öç7BW6vU7BÒ†â’ÓââçFôf—†VB†âãÒò¢"’²rRs° ¢6öç7BW6vUF÷Ò†ö&¢ÂÆ–Ö—B’Óà¢ö&¦V7BæVçG&–W2†ö&¢ÇÂ·Ò¢æf–ÇFW"‚…¶¶W’ÂfÇVUÒ’Óâ¶W’bbfÇVRâ¢ç6÷'B‚†Â"’Óâ%³ÒÒ³Ò¢ç6Æ–6RƒÂÆ–Ö—B“° ¢òòöæRÆ—7BÆ–æRv—F‚f–çB&"&V†–æB—BâW&6VçFG&—fW2F†R&"à¢gVæ7F–öâW6vTÆ—7E&÷r†–ææW"ÂW&6VçBÂfÇVT‡FÖÂÒçVÆÂÂGG'2Òrr’°¢6öç7Bv–GF‚ÒÖF‚æÖ‚ƒÂÖF‚æÖ–âƒÂW&6VçB’“°¢&WGW&âÆF—b6Æ73Ò'öÂ×W2ÖÆ’"G¶GG'7Ò7G–ÆSÒ"Ò×s¢G·v–GF‚çFôf—†VBƒ—ÒR#æ°¢Ç7â6Æ73Ò'öÂ×W2ÖÆ’ÖæÖR#âG¶–ææW'ÓÂ÷7ãæ°¢Ç7â6Æ73Ò'öÂ×W2ÖÆ’×fÂ#âG·fÇVT‡FÖÂóòW6vU7B‡W&6VçB—ÓÂ÷7ããÂöF—cæ°¢Ð ¢6öç7BW6vU6V7F–öâÒ‡F—FÆRÂ&÷w2Â†–çBÒrr’Óà¢&÷w2æÆVæwF€¢òÇ6V7F–öããÆƒBG¶†–çBòF—FÆSÒ"G·W6vTW62††–çB—Ò&¢rwÓâG·F—FÆWÓÂöƒCâG·&÷w2æ¦ö–â‚rr—ÓÂ÷6V7F–öãæ ¢¢rs° ¢gVæ7F–öâW6vT6÷VçFW$VçG&–W2†VçG'’’°¢ÆWB&rÒVçG'•²t6†V6·2æB6÷VçFW'2uÓ°¢–b‚&r’°¢6öç7B¶W’Òö&¦V7Bæ¶W—2†VçG'’’æf–æB‚†²’Óâö6†V6·Æ6÷VçFW"ö’çFW7B†²’“°¢&rÒ¶W’òVçG'•¶¶W•Ò¢çVÆÃ°¢Ð¢–b‚&rÇÂG—Vöb&rÓÒvö&¦V7Br’&WGW&âµÓ° ¢&WGW&âö&¦V7BæVçG&–W2‡&r’æÖ‚…¶æÖRÂeÒ’Óâ°¢6öç7BçV×2Ò„'&’æ—4'&’‡b’òb¢·eÒ’æÖ„çVÖ&W"’æf–ÇFW"„çVÖ&W"æ—4f–æ—FR“°¢–b‚çV×2æÆVæwF‚’&WGW&âçVÆÃ°¢ÆWBâÒæâÂÂBÒ°¢–b†çV×2æÆVæwF‚ãÒ2’¶âÂÂEÒÒçV×3°¢VÇ6R–b†çV×2æÆVæwF‚ÓÓÒ"’·ÂEÒÒçV×3°¢VÇ6R·ÒÒçV×3°¢–b‡âãR’óÒ°¢–b†BâãR’BóÒ°¢&WGW&â¶æÖRÂâÂÂBÂ66÷&S¢ÒB¢GÓ°¢Ò’æf–ÇFW"„&ööÆVâ’ç6÷'B‚†Â"’Óâ"ç66÷&RÒç66÷&R“°¢Ð ¢gVæ7F–öâW6vTFWF–Ä‡FÖÂ‡&÷rÂFW‚’°¢6öç7BRÒ&÷ræVçG'“°¢6öç7BBÒU4tRåDõ°¢6öç7B7VÒÒ†ö&¢’Óâö&¦V7BçfÇVW2†ö&¢ÇÂ·Ò’ç&VGV6R‚‡2Âb’Óâ2²„çVÖ&W"‡b’ÇÂ’Â“°¢òòWfW'’&GFÆR†2W†7FÇ’öæR&–Æ—G’ö—FVÒ÷7&VBÂ6òV—F†W"7VÒ—2F†RvV–v‡FVBvÖR6÷VçBà¢6öç7BF÷FÂÒ7VÒ†Rä&–Æ—F–W2’ÇÂ7VÒ†Rä—FV×2’ÇÂ7VÒ†Rå7&VG2“°¢6öç7B6†&RÒ‡b’Óâ‡F÷FÂò‡bòF÷FÂ’¢¢“° ¢6öç7B7V6–W2ÒFW‚ç7V6–W2ævWB‡&÷rææÖR“°¢6öç7B6D–6öâÒ†Ö÷fR’Óà¢G—VöbFW‚ævWD6FVv÷'”–6öâÓÓÒvgVæ7F–öâròFW‚ævWD6FVv÷'”–6öâ†Ö÷fRæ6FVv÷'’’¢rs° ¢6öç7B&–Æ—F–W2ÒW6vUF÷†Rä&–Æ—F–W2ÂBæ&–Æ—F–W2’æÖ‚…¶¶W’ÂeÒ’Óâ°¢6öç7B&–Æ—G’ÒFW‚æ&–Æ—F–W2ævWB†¶W’“°¢&WGW&âW6vTÆ—7E&÷r‡W6vTW62†&–Æ—G“òæW†—7G2ò&–Æ—G’ææÖR¢¶W’’Â6†&R‡b’“°¢Ò“° ¢6öç7B—FV×2ÒW6vUF÷†Rä—FV×2ÂBæ—FV×2’æÖ‚…¶¶W’ÂeÒ’Óâ°¢6öç7B—FVÒÒFW‚æ—FV×2ævWB†¶W’“°¢–b‚—FVÓòæW†—7G2’°¢&WGW&âW6vTÆ—7E&÷r‡W6vTW62‡Fô”B†¶W’’ÓÓÒvæ÷F†–ærròtæ÷F†–ærr¢¶W’’Â6†&R‡b’“°¢Ð¢6öç7B–6öâÒÇ7â6Æ73Ò&—FVÖ–6öâ"7G–ÆSÒ"G´FW‚ævWD—FVÔ–6öâ†—FVÒææÖR—Ò#ãÂ÷7ãæ°¢&WGW&âW6vTÆ—7E&÷r†–6öâ²W6vTW62†—FVÒææÖR’Â6†&R‡b’“°¢Ò“° ¢6öç7BÖ÷fW2ÒW6vUF÷†RäÖ÷fW2ÂBæÖ÷fW2’æÖ‚…¶¶W’ÂeÒ’Óâ°¢6öç7BÖ÷fRÒFW‚æÖ÷fW2ævWB†¶W’“°¢–b‚Ö÷fSòæW†—7G2’&WGW&âW6vTÆ—7E&÷r‡W6vTW62†¶W’’Â6†&R‡b’“°¢&WGW&âW6vTÆ—7E&÷r„FW‚ævWEG—T–6öâ†Ö÷fRçG—R’²6D–6öâ†Ö÷fR’²W6vTW62†Ö÷fRææÖR’Â6†&R‡b’“°¢Ò“° ¢6öç7B7&VG2ÒW6vUF÷†Rå7&VG2ÂBç7&VG2’æÖ‚…¶¶W’ÂeÒ’Óâ°¢6öç7B¶æGW&RÂWg2ÒruÒÒ¶W’ç7Æ—B‚s¢r“°¢6öç7B'G2ÒWg2ç7Æ—B‚ròr’æÖ„çVÖ&W"“°¢6öç7BFW‡BÒU4tUõ5DEôÄ$TÅ0¢æÖ‚†Æ&VÂÂ’’Óâ‡'G5¶•ÒòG·'G5¶•×ÒG¶Æ&VÇÖ¢çVÆÂ’¢æf–ÇFW"„&ööÆVâ’æ¦ö–â‚ròr’ÇÂtæòUg2s°¢&WGW&âW6vTÆ—7E&÷r†Æ#âG·W6vTW62†æGW&R—ÓÂö#âfæ'7²G·W6vTW62‡FW‡B—ÖÂ6†&R‡b’ÂçVÆÂÀ¢F—FÆSÒ"G·W6vTW62†¶W’—Ò&“°¢Ò“° ¢6öç7BFW&ÒW6vUF÷†U²uFW&G—W2uÒÂBçFW&’æÖ‚…¶¶W’ÂeÒ’Óâ°¢6öç7BG—RÒ6—FÆ—¦R†¶W’“°¢6öç7B¶æ÷vâÒFW‚çG—W3òævWCòâ‡G—R“òæW†—7G3°¢&WGW&âW6vTÆ—7E&÷r†¶æ÷vâòFW‚ævWEG—T–6öâ‡G—R’¢W6vTW62‡G—R’Â6†&R‡b’“°¢Ò“° ¢6öç7BÖFW2ÒW6vUF÷†RåFVÖÖFW2ÂBçFVÖÖFW2’æÖ‚…¶æÖRÂeÒ’Óâ°¢6öç7B7ÒFW‚ç7V6–W2ævWB†æÖR“°¢&WGW&âW6vTÆ—7E&÷r‡ö¶VÖöä–6öä‡FÖÂ‡Fô”B†æÖR’’²W6vTW62‡7òæW†—7G2ò7ææÖR¢æÖR’Â6†&R‡b’ÂçVÆÂÀ¢FFÖ§V×Ò"G·W6vTW62‡Fô”B†æÖR’—Ò&“°¢Ò“° ¢òò¶Væ6÷VçFW'2Â‡F†—2Ööâ—2´òvB÷"f÷&6VB÷WB’Â7FæF&BFWf–F–öåÐ¢6öç7B6÷VçFW$Æ—7BÒW6vT6÷VçFW$VçG&–W2†R“°¢–b‚6÷VçFW$Æ—7BæÆVæwF‚’6öç6öÆRæÆör„ÄôrÂtæò6†V6·2ö6÷VçFW'2f÷"rÂ&÷rææÖRÂrÒ¶W—3¢rÂö&¦V7Bæ¶W—2†R’“°¢6öç7B6÷VçFW'2Ò6÷VçFW$Æ—7BæÖ‚†2’Óâ°¢6öç7B7ÒFW‚ç7V6–W2ævWB†2ææÖR“°¢6öç7BÆ&VÂÒ7òæW†—7G2ò7ææÖR¢2ææÖS°¢&WGW&âW6vTÆ—7E&÷r€¢ö¶VÖöä–6öä‡FÖÂ‡Fô”B†2ææÖR’’²W6vTW62†Æ&VÂ’Â2ç¢À¢G²†2ç¢’çFôf—†VBƒ—ÓÇ6ÖÆÃì+G²†2æB¢’çFôf—†VBƒ—ÓÂ÷6ÖÆÃæÀ¢FFÖ§V×Ò"G·W6vTW62‡Fô”B†2ææÖR’—Ò& ¢“°¢Ò“° ¢6öç7B†VFW"Ð¢ÆF—b6Æ73Ò'öÂ×W2ÖF†VB#âG·7V6–W3òæW†—7G2òG—T–6öç4‡FÖÂ‡7V6–W2çG—W2’¢rwÖ°¢Ç7ãâG·&÷rç&rçFôÆö6ÆU7G&–ær‚—Ò&rW6W3Â÷7ãæ°¢‡&÷rçf–&–Æ—G’ÒçVÆÂòÇ7ãåf–&–Æ—G’6V–Æ–ærG·&÷rçf–&–Æ—G—ÓÂ÷7ãæ¢rr’²sÂöF—câs° ¢&WGW&â†VFW"°¢W6vU6V7F–öâ‚t&–Æ—F–W2rÂ&–Æ—F–W2’°¢W6vU6V7F–öâ‚t—FV×2rÂ—FV×2’°¢W6vU6V7F–öâ‚tÖ÷fW2rÂÖ÷fW2’°¢W6vU6V7F–öâ‚u7&VG2rÂ7&VG2’°¢W6vU6V7F–öâ‚uFW&G—W2rÂFW&’°¢W6vU6V7F–öâ‚uFVÖÖFW2rÂÖFW2Ât6Æ–6²öæRFò§V×Fò—Br’°¢W6vU6V7F–öâ‚t6†V6·2æB6÷VçFW'2rÂ6÷VçFW'2Ât†÷rögFVâF†—2ö¼:–Ööâ—2´þ(	–B÷"f÷&6VB÷WB'’V6‚öæRŒ+7FæF&BFWf–F–öâ’r“°¢Ð ¢gVæ7F–öâW6vU&÷t‡FÖÂ‡&÷rÂÖ…W6vRÂ÷VâÂFW‚’°¢&WGW&âÆÆ’6Æ73Ò'öÂ×W2×&÷rG¶÷Vâòr÷Vâr¢rwÒ"FFÖ–CÒ"G·&÷ræ–GÒ#æ°¢ÆF—b6Æ73Ò'öÂ×W2Ö†VB"&öÆSÒ&'WGFöâ"F&–æFWƒÒ#"FFÖ7CÒ'FövvÆR"FFÖ–CÒ"G·&÷ræ–GÒ#æ°¢Ç7â6Æ73Ò'öÂ×W2×&æ²#âG·&÷rç&æ·ÓÂ÷7ãæ°¢Ç7â6Æ73Ò'öÂ×W2Ö–6öâ#âG·ö¶VÖöä–6öä‡FÖÂ‡&÷ræ–B—ÓÂ÷7ãæ°¢Ç7â6Æ73Ò'öÂ×W2ÖæÖR#âG·W6vTW62‡&÷rææÖR—ÓÂ÷7ãæ° ¢Ç7â6Æ73Ò'öÂ×W2×7B#âG²‡&÷rçW6vR¢’çFôf—†VBƒ"—ÒSÂ÷7ãæ°¢Ç7â6Æ73Ò'öÂ×W2×&r#âG·&÷rç&rçFôÆö6ÆU7G&–ær‚—ÓÂ÷7ãæ°¢Ç7â6Æ73Ò'öÂ×W2×f–#âG·&÷rçf–&–Æ—G’óò~(	2wÓÂ÷7ããÂöF—cæ°¢†÷VâòÆF—b6Æ73Ò'öÂ×W2ÖFWF–Â#âG·W6vTFWF–Ä‡FÖÂ‡&÷rÂFW‚—ÓÂöF—cæ¢rr’°¢sÂöÆ“âs°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ7G–Æ–ær†æWWG&Â6öÆ÷W'2Â6ò—Bv÷&·2–âÆ–v‡BæBF&²F†VÖW2’ÒÒÒÒÒÒÒÒÒÐ ¢6öç7BU4tUô552Ò ¢çöÂ×W7¶Ö‚×v–GFƒ£ƒ¶Ö&v–ã£WFó·FF–æs£‚'‚C‡Ð¢çöÂ×W2¶†–FFVå×¶F—7Æ“¦æöæR–×÷'FçGÐ¢çöÂ×W2ƒ'¶Ö&v–ã£G‚ƒ¶föçB×6—¦S£‡‡Ð¢çöÂ×W2Ö6öçG&öÇ7¶F—7Æ“¦fÆWƒ¶fÆW‚×w&§w&¶v£‡‚'ƒ¶Æ–vâÖ—FV×3¦fÆW‚ÖVæC¶Ö&v–âÖ&÷GFöÓ£‡‡Ð¢çöÂ×W2Ö6öçG&öÇ2Æ&VÇ¶F—7Æ“¦fÆWƒ¶fÆW‚ÖF—&V7F–öã¦6öÇVÖã¶v£'ƒ¶föçB×6—¦S£‡Ð¢çöÂ×W2Ö6öçG&öÇ2Æ&VÃç7ã¦f—'7BÖ6†–ÆG¶÷6—G“¢ãwÐ¢çöÂ×W2Ö6öçG&öÇ26VÆV7BÂçöÂ×W2Ö6öçG&öÇ2–çWG¶Ö–â×v–GFƒ£#ƒ¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‡Ð¢çöÂ×W2×6÷'Fw&÷W¶F—7Æ“¦fÆWƒ¶v£G‡Ð¢çöÂ×W2Öw&÷w¶fÆWƒ£c‡Ð¢çöÂ×W2Öw&÷r–çWG·v–GFƒ£WÐ¢çöÂ×W2×7FGW7¶Ö–âÖ†V–v‡C£‡ƒ¶Ö&v–ã£g‚¶föçB×6—¦S£'‡Ð¢çöÂ×W2×7FGW2æW'&÷'¶6öÆ÷#¢633“&'Ð¢çöÂ×W2×7VÖÖ'—¶Ö&v–ã£G‚‡ƒ¶föçB×6—¦S£'ƒ¶÷6—G“¢ãƒWÐ ¢çöÂ×W2ÖÆ—7G¶Æ—7B×7G–ÆS¦æöæS¶Ö&v–ã£·FF–æs£¶&÷&FW"×F÷£‚6öÆ–B&v&ƒ#‚Ã#‚Ã#‚Âã2—Ð¢çöÂ×W2×&÷w¶&÷&FW"Ö&÷GFöÓ£‚6öÆ–B&v&ƒ#‚Ã#‚Ã#‚Âã#"—Ð ¢çöÂ×W2Ö†VBÂçöÂ×W2Ö6öÇ7¶F—7Æ“¦w&–C¶w&–B×FV×ÆFRÖ6öÇVÖç3£3‚C‚Ö–æÖ‚ƒÃg"’c'‚ƒG‚Sgƒ¶Æ–vâÖ—FV×3¦6VçFW#¶v£‡ƒ¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷ƒ·v–GFƒ£S¶Ö&v–ã£·FF–æs£gƒ¶6öÆ÷#¦–æ†W&—C¶föçC¦–æ†W&—GÐ¢çöÂ×W2Ö†VG¶Ö–âÖ†V–v‡C£3ƒ¶7W'6÷#§ö–çFW'Ð¢çöÂ×W2Ö†VC¦†÷fW'¶&6¶w&÷VæC§&v&ƒ#‚Ã#‚Ã#‚Âã"—Ð¢çöÂ×W2×&÷ræ÷VãâçöÂ×W2Ö†VG¶&6¶w&÷VæC§&v&ƒ#‚Ã#‚Ã#‚Âãb—Ð¢çöÂ×W2Ö6öÇ7¶föçB×6—¦S£ƒ¶÷6—G“¢ãƒS·FF–ærÖ&÷GFöÓ£7‡Ð¢çöÂ×W2Ö6öÇ2¶FF×6÷'E×¶7W'6÷#§ö–çFW'Ð¢çöÂ×W2Ö6öÇ2¶FF×6÷'EÓ¦†÷fW"ÂçöÂ×W2Ö6öÇ2æ7W'¶föçB×vV–v‡C¦&öÆC¶÷6—G“£Ð ¢çöÂ×W2×&æ··FW‡BÖÆ–vã§&–v‡C¶÷6—G“¢ãc¶föçB×6—¦S£‡Ð¢çöÂ×W2Ö–6öç·v–GFƒ£Cƒ¶†V–v‡C£3‡Ð¢çöÂ×W2ÖæÖW¶Ö–â×v–GFƒ£¶föçB×vV–v‡C¦&öÆC¶÷fW&fÆ÷s¦†–FFVã·FW‡BÖ÷fW&fÆ÷s¦VÆÆ—6—3·v†—FR×76S¦æ÷w&·FW‡BÖÆ–vã¦ÆVgGÐ¢çöÂ×W2Ö6öÇ2çöÂ×W2ÖæÖW¶föçB×vV–v‡C¦æ÷&ÖÇÐ¢çöÂ×W2×7BÂçöÂ×W2×&rÂçöÂ×W2×f–·FW‡BÖÆ–vã§&–v‡GÐ¢çöÂ×W2×&w¶÷6—G“¢ãsWÐ ¢çöÂ×W2ÖFWF–Ç¶F—7Æ“¦w&–C¶w&–B×FV×ÆFRÖ6öÇVÖç3§&WVB†WFòÖf—BÆÖ–æÖ‚ƒ#3‚Ãg"’“¶v£‚‡ƒ·FF–æs£‡‚‚'‚Cgƒ¶&6¶w&÷VæC§&v&ƒ#‚Ã#‚Ã#‚Âãr—Ð¢çöÂ×W2ÖF†VG¶w&–BÖ6öÇVÖã£òÓ¶F—7Æ“¦fÆWƒ¶fÆW‚×w&§w&¶v£G‚Gƒ¶Æ–vâÖ—FV×3¦6VçFW#¶föçB×6—¦S£'‡Ð¢çöÂ×W2ÖF†VB–Öw·fW'F–6ÂÖÆ–vã¦Ö–FFÆWÐ¢çöÂ×W2ÖFWF–ÂƒG¶Ö&v–ã£Gƒ¶föçB×6—¦S£ƒ·FW‡B×G&ç6f÷&Ó§WW&66S¶ÆWGFW"×76–æs¢ãVVÓ¶÷6—G“¢ãs¶&÷&FW"Ö&÷GFöÓ£‚6öÆ–B&v&ƒ#‚Ã#‚Ã#‚Âã2—Ð¢çöÂ×W2ÖÆ—¶F—7Æ“¦fÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶v£gƒ¶Ö–âÖ†V–v‡C£#ƒ·FF–æs£‚Gƒ¶föçB×6—¦S£'ƒ¶&÷&FW"×&F—W3£7ƒ°¢&6¶w&÷VæC¦Æ–æV"Öw&F–VçBƒ“FVrÇ&v&ƒsBÃCBÃ#rÂã#‚’f"‚Ò×rÃR’ÇG&ç7&VçBf"‚Ò×rÃR’—Ð¢çöÂ×W2ÖÆ•¶FFÖ§V××¶7W'6÷#§ö–çFW'Ð¢çöÂ×W2ÖÆ•¶FFÖ§V×Ó¦†÷fW'¶÷WFÆ–æS£‚6öÆ–B&v&ƒ#‚Ã#‚Ã#‚ÂãR—Ð¢çöÂ×W2ÖÆ’ÖæÖW¶fÆWƒ£¶Ö–â×v–GFƒ£¶F—7Æ“¦fÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶v£Gƒ¶÷fW&fÆ÷s¦†–FFVã·v†—FR×76S¦æ÷w&·FW‡BÖ÷fW&fÆ÷s¦VÆÆ—6—7Ð¢çöÂ×W2ÖÆ’ÖæÖR–Öw¶fÆWƒ¦æöæWÐ¢çöÂ×W2ÖÆ’ÖæÖRç–6öç¶fÆWƒ¦æöæS¶Ö&v–ã¢Óg‚Óg‚Óg‚Óƒ·G&ç6f÷&Ó§66ÆR‚ãsR—Ð¢çöÂ×W2ÖÆ’×fÇ¶fÆWƒ¦æöæS¶föçB×f&–çBÖçVÖW&–3§F'VÆ"ÖçV×3¶÷6—G“¢ã—Ð¢çöÂ×W2ÖÆ’×fÂ6ÖÆÇ¶÷6—G“¢ãcS¶Ö&v–âÖÆVgC£'‡Ð¢çöÂ×W2ÖV×G—·FF–æs£Gƒ¶÷6—G“¢ãwÐ ¤ÖVF–†Ö‚×v–GFƒ£cC‚—°¢çöÂ×W2×&æ²ÂçöÂ×W2×&w¶F—7Æ“¦æöæWÐ¢çöÂ×W2Ö†VBÂçöÂ×W2Ö6öÇ7¶w&–B×FV×ÆFRÖ6öÇVÖç3£C‚Ö–æÖ‚ƒÃg"’SG‚Sg‡Ð¢çöÂ×W2ÖFWF–Ç·FF–ærÖÆVgC£‡Ð§Ö° ¢gVæ7F–öâW6vTVç7W&T772‚’°¢–b†Fö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂ×W6vRÖ772r’’&WGW&ã°¢6öç7B7G–ÆRÒFö7VÖVçBæ7&VFTVÆVÖVçB‚w7G–ÆRr“°¢7G–ÆRæ–BÒwöÂ×W6vRÖ772s°¢7G–ÆRçFW‡D6öçFVçBÒU4tUô553°¢Fö7VÖVçBæ†VBæVæD6†–ÆB‡7G–ÆR“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ6öçG&öÆÆW"ÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ7&VFUW6vT6öçG&öÆÆW"‡&ö÷B’°¢6öç7B&Vg2Ò6VÆdÆöB…U4tRå$Te2’ÇÂ·Ó°¢6öç7B2Ò°¢ÖöçF‡3¢µÒÂÖöçFƒ¢çVÆÂÂf÷&ÖG3¢æWrÖ‚’À¢f÷&ÖC¢&Vg2æf÷&ÖBÇÂvvVã–÷RrÀ¢&6VÆ–æS¢çVÖ&W"æ—4f–æ—FR‡&Vg2æ&6VÆ–æR’ò&Vg2æ&6VÆ–æR¢çVÆÂÀ¢6÷'C¢U4tUõ4õ%E5·&Vg2ç6÷'EÒò&Vg2ç6÷'B¢wW6vRrÀ¢FW63¢G—Vöb&Vg2æFW62ÓÓÒv&ööÆVârò&Vg2æFW62¢G'VRÀ¢f–ÇFW#¢rrÂFF¢çVÆÂÂ÷Vã¢æWr6WB‚’ÂFö¶Vã¢À¢Ó° ¢6öç7BBÒ‡6VÆV7F÷"’Óâ&ö÷BçVW'•6VÆV7F÷"‡6VÆV7F÷"“°¢6öç7B6fRÒ‚’Óâ6VÆe6fR…U4tRå$Te2Â¶f÷&ÖC¢2æf÷&ÖBÂ&6VÆ–æS¢2æ&6VÆ–æRÂ6÷'C¢2ç6÷'BÂFW63¢2æFW67Ò“° ¢&ö÷Bæ–ææW$…DÔÂÐ¢sÆF—b6Æ73Ò'öÂ×W2#âr°¢sÆƒ#å6ÖövöâW6vR7FF—7F–73Âöƒ#âr°¢sÆF—b6Æ73Ò'öÂ×W2Ö6öçG&öÇ2#âr°¢sÆÆ&VÃãÇ7ãäÖöçFƒÂ÷7ããÇ6VÆV7B6Æ73Ò&'WGFöâ"FFÖ7FÃÒ&ÖöçF‚#ãÂ÷6VÆV7CãÂöÆ&VÃâr°¢sÆÆ&VÃãÇ7ãäf÷&ÖCÂ÷7ããÇ6VÆV7B6Æ73Ò&'WGFöâ"FFÖ7FÃÒ&f÷&ÖB#ãÂ÷6VÆV7CãÂöÆ&VÃâr°¢sÆÆ&VÃãÇ7ãå&F–ær&6VÆ–æSÂ÷7ããÇ6VÆV7B6Æ73Ò&'WGFöâ"FFÖ7FÃÒ&&6VÆ–æR#ãÂ÷6VÆV7CãÂöÆ&VÃâr°¢sÆÆ&VÃãÇ7ãå6÷'B'“Â÷7ããÇ7â6Æ73Ò'öÂ×W2×6÷'Fw&÷W#âr°¢sÇ6VÆV7B6Æ73Ò&'WGFöâ"FFÖ7FÃÒ'6÷'B#âr°¢ö&¦V7BæVçG&–W2…U4tUõ4õ%E2’æÖ‚…¶²Â5Ò’ÓâÆ÷F–öâfÇVSÒ"G¶·Ò#âG·2æÆ&VÇÓÂö÷F–öãæ’æ¦ö–â‚rr’°¢sÂ÷6VÆV7CãÆ'WGFöâG—SÒ&'WGFöâ"6Æ73Ò&'WGFöâ"FFÖ7FÃÒ&F—"#ãÂö'WGFöããÂ÷7ããÂöÆ&VÃâr°¢sÆÆ&VÂ6Æ73Ò'öÂ×W2Öw&÷r#ãÇ7ãäf–ÇFW#Â÷7ãâr°¢sÆ–çWB6Æ73Ò'FW‡F&÷‚"G—SÒ'6V&6‚"FFÖ7FÃÒ&f–ÇFW""Æ6V†öÆFW#Ò%ö¼:–ÖöâæÖR"WFö6ö×ÆWFSÒ&öfb"7VÆÆ6†V6³Ò&fÇ6R#ãÂöÆ&VÃâr° ¢sÂöF—câr°¢sÆF—b6Æ73Ò'öÂ×W2×7FGW2"FFÖ÷WCÒ'7FGW2#ãÂöF—câr°¢sÆF—b6Æ73Ò'öÂ×W2×7VÖÖ'’"FFÖ÷WCÒ'7VÖÖ'’#ãÂöF—câr°¢sÆF—b6Æ73Ò'öÂ×W2Ö6öÇ2"FFÖ÷WCÒ&6öÇ2"†–FFVããÂöF—câr°¢sÇVÂ6Æ73Ò'öÂ×W2ÖÆ—7B"FFÖ÷WCÒ&Æ—7B#ãÂ÷VÃãÂöF—câs° ¢6öç7B6WE7FGW2Ò†‡FÖÂÂ—4W'&÷"ÒfÇ6R’Óâ°¢6öç7BVÂÒB‚u¶FFÖ÷WC×7FGW5Òr“°¢VÂæ6Æ74æÖRÒwöÂ×W2×7FGW2r²†—4W'&÷"òrW'&÷"r¢rr“°¢VÂæ–ææW$…DÔÂÒ‡FÖÃ°¢Ó° ¢gVæ7F–öâ6†÷tW'&÷"†W'&÷"’°¢6öç6öÆRæW'&÷"„ÄôrÂuW6vR7FG2f–ÆVC¢rÂW'&÷"“°¢6WE7FGW2€¢6÷VÆFî(	—BÆöB7FG3¢G·W6vTW62†W'&÷#òæÖW76vRÇÂW'&÷"—Òâ°¢sÆ'WGFöâG—SÒ&'WGFöâ"6Æ73Ò&'WGFöâ"FFÖ7CÒ'&WG'’#å&WG'“Âö'WGFöããÆ'#âr°¢sÇ6ÖÆÃç6Öövöâæ6öÒÖ’†fR&Æö6¶VBF†R&WVW7BÂ÷"F†—26VÆV7F–öâ†2æòf–ÆRãÂ÷6ÖÆÃârÀ¢G'VP¢“°¢Ð ¢òòÒÒÒÒÒ6VÆV7F–öâ†VÇW'2ÒÒÒÒÐ ¢gVæ7F–öâ–6´f÷&ÖB‚’°¢6öç7B–G2Ò²ââå2æf÷&ÖG2æ¶W—2‚•Ó°¢–b…2æf÷&ÖG2æ†2…2æf÷&ÖB’ÇÂ–G2æÆVæwF‚’&WGW&ã°¢2æf÷&ÖBÒ–G2æ–æ6ÇVFW2‚vvVã–÷Rr¢òvvVã–÷Rp¢¢–G2ç6÷'B‚†Â"’ÓâW6vTvVäöb†"’ÒW6vTvVäöb†’ÇÂæÆö6ÆT6ö×&R†"’•³Ó°¢Ð ¢gVæ7F–öâ–6´&6VÆ–æR‚’°¢6öç7BÆ—7BÒ2æf÷&ÖG2ævWB…2æf÷&ÖB’ÇÂµÓ°¢–b†Æ—7Bæ–æ6ÇVFW2…2æ&6VÆ–æR’’&WGW&ã°¢2æ&6VÆ–æRÒU4tRä$4TÄ”äUõ$TdU$Tä4Ræf–æB‚†"’ÓâÆ—7Bæ–æ6ÇVFW2†"’’óòÆ—7E´ÖF‚æfÆö÷"†Æ—7BæÆVæwF‚ò"•ÒóòçVÆÃ°¢Ð ¢òòÒÒÒÒÒ6öçG&öÇ2ÒÒÒÒÐ ¢6öç7B÷F–öâÒ‡fÇVRÂÆ&VÂÂ6VÆV7FVB’Óà¢Æ÷F–öâfÇVSÒ"G·W6vTW62‡fÇVR—Ò"G·6VÆV7FVBòr6VÆV7FVBr¢rwÓâG·W6vTW62†Æ&VÂ—ÓÂö÷F–öãæ° ¢gVæ7F–öâf–ÆÄÖöçF‡2‚’°¢B‚u¶FFÖ7FÃÖÖöçF…Òr’æ–ææW$…DÔÂÒ2æÖöçF‡2æÖ‚†Ò’Óâ÷F–öâ†ÒÂW6vTÖöçF„Æ&VÂ†Ò’ÂÒÓÓÒ2æÖöçF‚’’æ¦ö–â‚rr“°¢Ð ¢gVæ7F–öâf–ÆÄf÷&ÖG2‚’°¢B‚u¶FFÖ7FÃÖf÷&ÖEÒr’æ–ææW$…DÔÂÒW6vTw&÷Wf÷&ÖG2…²ââå2æf÷&ÖG2æ¶W—2‚•Ò’æÖ‚†w&÷W’Óà¢Æ÷Fw&÷WÆ&VÃÒ"G¶w&÷WævVâòtvVâr²w&÷WævVâ¢t÷F†W"wÒ#æ°¢w&÷Wæ—FV×2æÖ‚†b’Óâ÷F–öâ†bæ–BÂbæÆ&VÂÂbæ–BÓÓÒ2æf÷&ÖB’’æ¦ö–â‚rr’²sÂö÷Fw&÷Wâp¢’æ¦ö–â‚rr“°¢Ð ¢gVæ7F–öâf–ÆÄ&6VÆ–æW2‚’°¢B‚u¶FFÖ7FÃÖ&6VÆ–æUÒr’æ–ææW$…DÔÂÒ…2æf÷&ÖG2ævWB…2æf÷&ÖB’ÇÂµÒ’æÖ‚†"’Óà¢÷F–öâ†"Â"ÓÓÒòs†ÆÂvÖW2’r¢7G&–ær†"’Â"ÓÓÒ2æ&6VÆ–æR¢’æ¦ö–â‚rr“°¢Ð ¢gVæ7F–öâ7–æ56÷'D6öçG&öÇ2‚’°¢B‚u¶FFÖ7FÃ×6÷'EÒr’çfÇVRÒ2ç6÷'C°¢6öç7BF—"ÒB‚u¶FFÖ7FÃÖF—%Òr“°¢F—"çFW‡D6öçFVçBÒ2ç6÷'BÓÓÒvæÖRrò…2æFW62òu®(	4r¢t(	5¢r’¢…2æFW62ò~)kÂr¢~)k"r“°¢F—"çF—FÆRÒ2æFW62òtFW66VæF–ær†6Æ–6²Fò&WfW'6R’r¢t66VæF–ær†6Æ–6²Fò&WfW'6R’s°¢Ð ¢òòÒÒÒÒÒÆ—7BÒÒÒÒÐ ¢gVæ7F–öâf—6–&ÆU&÷w2‚’°¢6öç7BÒFõ6V&6„–B…2æf–ÇFW"“°¢ÆWB&÷w2Ò2æFFç&÷w3°¢–b‡’&÷w2Ò&÷w2æf–ÇFW"‚‡"’Óâ"æ–Bæ–æ6ÇVFW2‡’“° ¢6öç7BF—"Ò2æFW62òÓ¢°¢6öç7B¶W’Ò2ç6÷'C°¢&WGW&â&÷w2ç6Æ–6R‚’ç6÷'B‚†Â"’Óâ°¢–b†¶W’ÓÓÒvæÖRr’&WGW&âææÖRæÆö6ÆT6ö×&R†"ææÖR’¢F—#°¢6öç7B‚Ò¶¶W•Ó°¢6öç7B’Ò%¶¶W•Ó°¢–b‡‚ÓÒçVÆÂbb’ÓÒçVÆÂ’&WGW&âç&æ²Ò"ç&æ³°¢–b‡‚ÓÒçVÆÂ’&WGW&â²òòÖ—76–ærfÇVW2Çv—2Æ7@¢–b‡’ÓÒçVÆÂ’&WGW&âÓ°¢&WGW&â‡‚Ò’’¢F—"ÇÂç&æ²Ò"ç&æ³°¢Ò“°¢Ð ¢gVæ7F–öâ&VæFW%7VÖÖ'’‚’°¢6öç7BVÂÒB‚u¶FFÖ÷WC×7VÖÖ'•Òr“°¢–b‚2æFF’²VÂæ–ææW$…DÔÂÒrs²&WGW&ã²Ð¢6öç7B&GFÆW2ÒçVÖ&W"…2æFFæ–æfõ²vçVÖ&W"öb&GFÆW2uÒ“°¢VÂæ–ææW$…DÔÂÐ¢Æ#âG·W6vTW62‡W6vTf÷&ÖDÆ&VÂ…2æf÷&ÖB’—ÓÂö#â+rG·W6vTW62‡W6vTÖöçF„Æ&VÂ…2æÖöçF‚’—Ò+r°¢&6VÆ–æRGµ2æ&6VÆ–æWÒ+r°¢„çVÖ&W"æ—4f–æ—FR†&GFÆW2’òG¶&GFÆW2çFôÆö6ÆU7G&–ær‚—Ò&GFÆW2+r¢rr“° ¢Ð ¢gVæ7F–öâ&VæFW$6öÇ2‚’°¢6öç7BVÂÒB‚u¶FFÖ÷WCÖ6öÇ5Òr“°¢VÂæ†–FFVâÒ2æFF°¢6öç7B6öÂÒ†¶W’Â6Ç2ÂÆ&VÂÂF—FÆRÒrr’Óà¢Ç7â6Æ73Ò"G¶6Ç7ÒGµ2ç6÷'BÓÓÒ¶W’òr7W"r¢rwÒ"FF×6÷'CÒ"G¶¶W—Ò&°¢G·F—FÆRòF—FÆSÒ"G·W6vTW62‡F—FÆR—Ò&¢rwÓâG¶Æ&VÇÒGµ2ç6÷'BÓÓÒ¶W’ò…2æFW62òr)kÂr¢r)k"r’¢rwÓÂ÷7ãæ°¢VÂæ–ææW$…DÔÂÐ¢sÇ7â6Æ73Ò'öÂ×W2×&æ²#â3Â÷7ããÇ7â6Æ73Ò'öÂ×W2Ö–6öâ#ãÂ÷7ãâr°¢sÇ7â6Æ73Ò'öÂ×W2ÖæÖR#ãÂ÷7ãâr°¢6öÂ‚wW6vRrÂwöÂ×W2×7BrÂuW6vRr’²6öÂ‚w&rrÂwöÂ×W2×&rrÂu&rr’°¢6öÂ‚wf–&–Æ—G’rÂwöÂ×W2×f–rÂt6V–Æ–ærrÂuf–&–Æ—G’6V–Æ–ærr“°¢Ð ¢gVæ7F–öâ&VæFW$Æ—7B‚’°¢6öç7BÆ—7BÒB‚u¶FFÖ÷WCÖÆ—7EÒr“°¢–b‚2æFF’²Æ—7Bæ–ææW$…DÔÂÒrs²&WGW&ã²Ð¢6öç7B&÷w2Òf—6–&ÆU&÷w2‚“°¢6öç7BFW‚ÒW6vTFW„f÷"…2æf÷&ÖB“°¢Æ—7Bæ–ææW$…DÔÂÒ&÷w2æÆVæwF€¢ò&÷w2æÖ‚‡"’ÓâW6vU&÷t‡FÖÂ‡"Â2æFFæÖ…W6vRÂ2æ÷Vâæ†2‡"æ–B’ÂFW‚’’æ¦ö–â‚rr¢¢sÆÆ’6Æ73Ò'öÂ×W2ÖV×G’#äæòö¼:–ÖöâÖF6‚F†Bf–ÇFW"ãÂöÆ“âs°¢Ð ¢gVæ7F–öâ&VæFW$ÆÂ‚’°¢7–æ56÷'D6öçG&öÇ2‚“°¢&VæFW%7VÖÖ'’‚“°¢&VæFW$6öÇ2‚“°¢&VæFW$Æ—7B‚“°¢Ð ¢òòÒÒÒÒÒÆöF–ærÒÒÒÒÐ ¢7–æ2gVæ7F–öâÆöDFF‡Fö¶VâÒ²µ2çFö¶Vâ’°¢6fR‚“°¢2æFFÒçVÆÃ°¢&VæFW$ÆÂ‚“°¢6WE7FGW2†ÆöF–ærG·W6vTW62‡W6vTf÷&ÖDÆ&VÂ…2æf÷&ÖB’—ÒÂG·W6vTW62‡W6vTÖöçF„Æ&VÂ…2æÖöçF‚’—Þ(
b°¢sÇ6ÖÆÃâ†Æ&vRf–ÆW26âF¶RfWr6V6öæG2“Â÷6ÖÆÃâr“°¢G'’°¢6öç7BFFÒv—BW6vTÆöDFF6WB…2æÖöçF‚Â2æf÷&ÖBÂ2æ&6VÆ–æR“°¢–b‡Fö¶VâÓÒ2çFö¶Vâ’&WGW&ã°¢2æFFÒFF°¢2æ÷Vâæ6ÆV"‚“°¢6WE7FGW2‚rr“°¢&VæFW$ÆÂ‚“°¢Ò6F6‚†W'&÷"’°¢–b‡Fö¶VâÓÓÒ2çFö¶Vâ’6†÷tW'&÷"†W'&÷"“°¢Ð¢Ð ¢7–æ2gVæ7F–öâ–æ—B‚’°¢6öç7BFö¶VâÒ²µ2çFö¶Vã°¢G'’°¢6WE7FGW2‚tÆöF–ærf–Æ&ÆRÖöçF‡>(
br“°¢2æÖöçF‡2Òv—BW6vTÖöçF‡2‚“°¢–b‡Fö¶VâÓÒ2çFö¶Vâ’&WGW&ã° ¢òòF†RæWvW7BföÆFW"6âW†—7B&Vf÷&R—G2f–ÆW2FòÂ6òfÆÂ&6²fWrÖöçF‡2à¢f÷"†6öç7BÖöçF‚öb2æÖöçF‡2ç6Æ–6RƒÂB’’°¢6öç7Bf÷&ÖG2Òv—BW6vTf÷&ÖG2†ÖöçF‚’æ6F6‚‚‚’ÓâæWrÖ‚’“°¢–b‡Fö¶VâÓÒ2çFö¶Vâ’&WGW&ã°¢–b†f÷&ÖG2ç6—¦R’²2æÖöçF‚ÒÖöçFƒ²2æf÷&ÖG2Òf÷&ÖG3²'&V³²Ð¢Ð¢–b‚2æf÷&ÖG2ç6—¦R’F‡&÷ræWrW'&÷"‚tæò7FG2f÷VæB–âF†RÆFW7BÖöçF‡2r“° ¢–6´f÷&ÖB‚“°¢–6´&6VÆ–æR‚“°¢f–ÆÄÖöçF‡2‚“°¢f–ÆÄf÷&ÖG2‚“°¢f–ÆÄ&6VÆ–æW2‚“°¢v—BÆöDFF‡Fö¶Vâ“°¢Ò6F6‚†W'&÷"’°¢–b‡Fö¶VâÓÓÒ2çFö¶Vâ’6†÷tW'&÷"†W'&÷"“°¢Ð¢Ð ¢7–æ2gVæ7F–öâ6†ævTÖöçF‚†ÖöçF‚’°¢6öç7BFö¶VâÒ²µ2çFö¶Vã°¢G'’°¢6WE7FGW2‚tÆöF–ærf÷&ÖG>(
br“°¢6öç7Bf÷&ÖG2Òv—BW6vTf÷&ÖG2†ÖöçF‚“°¢–b‡Fö¶VâÓÒ2çFö¶Vâ’&WGW&ã°¢2æÖöçF‚ÒÖöçFƒ°¢2æf÷&ÖG2Òf÷&ÖG3°¢–6´f÷&ÖB‚“°¢–6´&6VÆ–æR‚“°¢f–ÆÄf÷&ÖG2‚“°¢f–ÆÄ&6VÆ–æW2‚“°¢v—BÆöDFF‡Fö¶Vâ“°¢Ò6F6‚†W'&÷"’°¢–b‡Fö¶VâÓÓÒ2çFö¶Vâ’6†÷tW'&÷"†W'&÷"“°¢Ð¢Ð ¢òòÒÒÒÒÒ–çFW&7F–öâÒÒÒÒÐ ¢gVæ7F–öâ6WE6÷'B†¶W’’°¢–b…2ç6÷'BÓÓÒ¶W’’2æFW62Ò2æFW63°¢VÇ6R²2ç6÷'BÒ¶W“²2æFW62Ò¶W’ÓÒvæÖRs²Ð¢6fR‚“°¢&VæFW$ÆÂ‚“°¢Ð ¢gVæ7F–öâFövvÆU&÷r†–B’°¢6öç7BÆ’Ò&ö÷BçVW'•6VÆV7F÷"†çöÂ×W2×&÷u¶FFÖ–CÒ"G¶–GÒ%Ö“°¢6öç7B&÷rÒ2æFFòæ'”–BævWB†–B“°¢–b‚Æ’ÇÂ&÷r’&WGW&ã° ¢6öç7B÷VâÒ2æ÷Vâæ†2†–B“°¢–b†÷Vâ’2æ÷VâæFB†–B“²VÇ6R2æ÷VâæFVÆWFR†–B“°¢Æ’æ6Æ74Æ—7BçFövvÆR‚v÷VârÂ÷Vâ“°¢Æ’çVW'•6VÆV7F÷"‚rçöÂ×W2ÖFWF–Âr“òç&VÖ÷fR‚“°¢–b†÷Vâ’°¢Æ’æ–ç6W'DF¦6VçD…DÔÂ‚v&Vf÷&VVæBrÀ¢ÆF—b6Æ73Ò'öÂ×W2ÖFWF–Â#âG·W6vTFWF–Ä‡FÖÂ‡&÷rÂW6vTFW„f÷"…2æf÷&ÖB’—ÓÂöF—cæ“°¢Ð¢Ð ¢gVæ7F–öâ§V×Fò†–B’°¢–b‚2æFFòæ'”–Bæ†2†–B’’&WGW&ã°¢2æf–ÇFW"Òrs°¢B‚u¶FFÖ7FÃÖf–ÇFW%Òr’çfÇVRÒrs°¢2æ÷VâæFB†–B“°¢&VæFW$Æ—7B‚“°¢&ö÷BçVW'•6VÆV7F÷"†çöÂ×W2×&÷u¶FFÖ–CÒ"G¶–GÒ%Ö“òç67&öÆÄ–çFõf–Wr‡¶&Æö6³¢w7F'BrÂ&V†f–÷#¢w6Öö÷F‚wÒ“°¢Ð ¢&ö÷BæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†R’Óâ°¢6öç7BF&vWBÒRçF&vWBæ6Æ÷6W7Còâ‚u¶FFÖ7EÒÅ¶FF×6÷'EÒÅ¶FFÖ§V×ÒÅ¶FFÖ7FÃÖF—%Òr“°¢–b‚F&vWBÇÂ&ö÷Bæ6öçF–ç2‡F&vWB’’&WGW&ã° ¢–b‡F&vWBæFF6WBç6÷'B’6WE6÷'B‡F&vWBæFF6WBç6÷'B“°¢VÇ6R–b‡F&vWBæFF6WBæ§V×’§V×Fò‡F&vWBæFF6WBæ§V×“°¢VÇ6R–b‡F&vWBæFF6WBæ7FÂÓÓÒvF—"r’²2æFW62Ò2æFW63²6fR‚“²&VæFW$ÆÂ‚“²Ð¢VÇ6R–b‡F&vWBæFF6WBæ7BÓÓÒwFövvÆRr’FövvÆU&÷r‡F&vWBæFF6WBæ–B“°¢VÇ6R–b‡F&vWBæFF6WBæ7BÓÓÒw&WG'’r’°¢–b…2æÖöçF‡2æÆVæwF‚’ÆöDFF‚“²VÇ6R–æ—B‚“°¢Ð¢Ò“° ¢&ö÷BæFDWfVçDÆ—7FVæW"‚v6†ævRrÂ†R’Óâ°¢6öç7B7FÂÒRçF&vWCòæFF6WCòæ7FÃ°¢6öç7BfÇVRÒRçF&vWCòçfÇVS°¢–b†7FÂÓÓÒvÖöçF‚r’6†ævTÖöçF‚‡fÇVR“°¢VÇ6R–b†7FÂÓÓÒvf÷&ÖBr’°¢2æf÷&ÖBÒfÇVS°¢–6´&6VÆ–æR‚“°¢f–ÆÄ&6VÆ–æW2‚“°¢ÆöDFF‚“°¢ÒVÇ6R–b†7FÂÓÓÒv&6VÆ–æRr’°¢2æ&6VÆ–æRÒçVÖ&W"‡fÇVR“°¢ÆöDFF‚“°¢ÒVÇ6R–b†7FÂÓÓÒw6÷'Br’°¢2ç6÷'BÒfÇVS°¢2æFW62ÒfÇVRÓÒvæÖRs°¢6fR‚“°¢&VæFW$ÆÂ‚“°¢Ð¢Ò“° ¢ÆWBf–ÇFW%F–ÖW"ÒçVÆÃ°¢&ö÷BæFDWfVçDÆ—7FVæW"‚v–çWBrÂ†R’Óâ°¢–b†RçF&vWCòæFF6WCòæ7FÂÓÒvf–ÇFW"r’&WGW&ã°¢6ÆV%F–ÖV÷WB†f–ÇFW%F–ÖW"“°¢f–ÇFW%F–ÖW"Ò6WEF–ÖV÷WB‚‚’Óâ²2æf–ÇFW"ÒRçF&vWBçfÇVS²&VæFW$Æ—7B‚“²ÒÂ#“°¢Ò“° ¢òò¶VWG—–ær–âF†Rf–ÇFW"&÷‚g&öÒ&V6†–ærF†R6Æ–VçBw2vÆö&Â†÷F¶W—2à¢&ö÷BæFDWfVçDÆ—7FVæW"‚v¶W–F÷vârÂ†R’ÓâRç7F÷&÷vF–öâ‚’“° ¢7–æ56÷'D6öçG&öÇ2‚“°¢–æ—B‚“°¢&WGW&â3°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒF"ò÷fW&Æ’ò'WGFöâÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâÖ÷VçEW6vUV’††÷7B’°¢6öç7B&ö÷BÒ†÷7B–ç7Fæ6VöbVÆVÖVçBò†÷7B¢†÷7E³Ó°¢–b‚&ö÷B’&WGW&ã°¢W6vTVç7W&T772‚“°¢7&VFUW6vT6öçG&öÆÆW"‡&ö÷B“°¢Ð ¢òòÆ7B×&W6÷'BT’–bF†R6Æ–VçB&VgW6W2Fò7&VFRF#¢Æ–â÷fW&Æ’à¢gVæ7F–öâ÷VåW6vT÷fW&Æ’‚’°¢ÆWB÷fW&Æ’ÒFö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂ×W6vRÖ÷fW&Æ’r“°¢–b†÷fW&Æ’’²÷fW&Æ’æ†–FFVâÒfÇ6S²&WGW&ã²Ð ¢÷fW&Æ’ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢÷fW&Æ’æ–BÒwöÂ×W6vRÖ÷fW&Æ’s°¢÷fW&Æ’ç7G–ÆRæ775FW‡BÐ¢w÷6—F–öã¦f—†VC¶–ç6WC£·¢Ö–æFWƒ£¶&6¶w&÷VæC§&v&ƒÃÃÂãSR“¶F—7Æ“¦fÆWƒ²r°¢vÆ–vâÖ—FV×3¦6VçFW#¶§W7F–g’Ö6öçFVçC¦6VçFW#·FF–æs£'f‚'grs° ¢6öç7BæVÂÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢æVÂç7G–ÆRæ775FW‡BÐ¢w÷6—F–öã§&VÆF—fS·v–GFƒ¦Ö–âƒC‚ÃR“¶Ö‚Ö†V–v‡C£“gfƒ¶÷fW&fÆ÷s¦WFó¶&÷&FW"×&F—W3£gƒ²r°¢v&6¶w&÷VæC¤6çf3¶6öÆ÷#¤6çf5FW‡C¶&÷‚×6†F÷s£G‚#G‚&v&ƒÃÃÂãR’s° ¢6öç7B6Æ÷6RÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“°¢6Æ÷6RçG—RÒv'WGFöâs°¢6Æ÷6Ræ6Æ74æÖRÒv'WGFöâs°¢6Æ÷6RçFW‡D6öçFVçBÒt6Æ÷6Rs°¢6Æ÷6Rç7G–ÆRæ775FW‡BÒw÷6—F–öã§7F–6·“·F÷£gƒ¶fÆöC§&–v‡C¶Ö&v–ã£gƒ·¢Ö–æFWƒ£s°¢6Æ÷6RæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ‚’Óâ²÷fW&Æ’æ†–FFVâÒG'VS²Ò“° ¢6öç7B&öG’ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢æVÂæVæB†6Æ÷6RÂ&öG’“°¢÷fW&Æ’æVæD6†–ÆB‡æVÂ“°¢÷fW&Æ’æFDWfVçDÆ—7FVæW"‚vÖ÷W6VF÷vârÂ†R’Óâ²–b†RçF&vWBÓÓÒ÷fW&Æ’’÷fW&Æ’æ†–FFVâÒG'VS²Ò“°¢Fö7VÖVçBæ&öG’æVæD6†–ÆB†÷fW&Æ’“° ¢Ö÷VçEW6vUV’†&öG’“°¢Ð ¢gVæ7F–öâÖ÷VçEW6vU&ööÒ‡&ööÒ’°¢–b‡&ööÒåõ÷öÅW6vTÖ÷VçFVB’&WGW&ã°¢&ööÒåõ÷öÅW6vTÖ÷VçFVBÒG'VS°¢&ööÒçF—FÆRÒu7FG2s°¢&ööÒæÖ–åv–GF‚Ò&ööÒæÖ–åv–GF‚óò3#°¢&ööÒæÖ…v–GF‚Ò&ööÒæÖ…v–GF‚óò#C°¢&ööÒç&V6V—fRÒgVæ7F–öâ‚’·Ó²òòæ÷F†–ær'&—fW2g&öÒF†R6W'fW"f÷"F†—2F ¢&ööÒâFVÂæFD6Æ72‚w2×&ööÒÖÆ–v‡B67&öÆÆ&ÆRr’æV×G’‚“°¢Ö÷VçEW6vUV’‡&ööÒâFVÂ“° ¢Ð ¢gVæ7F–öâF6…W6vU&ööÕG&ff–2‚’°¢–b‚v–æF÷ræ’&WGW&âfÇ6S°¢6öç7B–BÒU4tRå$ôôÕô”C° ¢òòæWfW"6²F†R6W'fW"&÷WB÷W"f¶R&ööÒà¢F6„ÖWF†öB‡v–æF÷ræÂw6VæBrÂuõ÷öÅW6vU6VæEF6†VBrÂ†÷&–v–æÂ’Óà¢gVæ7F–öâ†FFÂââç&W7B’°¢6öç7B&ÒÒ&W7E³Ó°¢–b‚‡G—Vöb&ÒÓÓÒw7G&–ærrò&Ò¢&Óòæ–B’ÓÓÒ–B’&WGW&ã°¢–b‡G—VöbFFÓÓÒw7G&–ærrbbFFæ–æ6ÇVFW2†–B’’°¢–b‚õåÂöWFö¦ö–åÆ"ö’çFW7B†FF’’&WGW&ã²òòö¦ö–âÂöÆVfRÂWF2à¢6öç7B¶WBÒFFç6Æ–6Rƒ’’ç7Æ—B‚rÂr’æÖ‚‡"’Óâ"çG&–Ò‚’’æf–ÇFW"‚‡"’Óâ"bb"æ–æ6ÇVFW2†–B’“°¢–b‚¶WBæÆVæwF‚’&WGW&ã°¢FFÒröWFö¦ö–âr²¶WBæ¦ö–â‚rÂr“°¢Ð¢&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2ÂFFÂââç&W7B“°¢Ð¢“° ¢òò7vÆÆ÷rF†R&æ÷Bf÷VæB"&WÇ’–böæR7F–ÆÂ6Æ—2F‡&÷Vv‚à¢F6„ÖWF†öB‡v–æF÷ræÂw&V6V—fRrÂuõ÷öÅW6vU&V6V—fUF6†VBrÂ†÷&–v–æÂ’Óà¢gVæ7F–öâ†FF’°¢–b‡G—VöbFFÓÓÒw7G&–ærrbbFFæ–æ6ÇVFW2†–B’’°¢6öç7BÆ–æW2ÒFFç7Æ—B‚uÆâr“°¢6öç7B÷W'2ÒÆ–æW5³ÒÓÓÒsâr²–C°¢6öç7B¶WBÒÆ–æW2æf–ÇFW"‚†ÂÂ’’Óà¢÷W'2ò†’ÓÓÒÇÂÂç7F'G5v—F‚‚wÆæö–æ—GÂr’¢¢†Âæ–æ6ÇVFW2†–B’bbõåÇÂ‡÷WÆæö–æ—GÆW'&÷"•ÇÂòçFW7B†Â’’“°¢–b†÷W'2bb¶WBæÆVæwF‚ÃÒ’&WGW&ã°¢–b‚¶WBæÆVæwF‚ÇÂ†¶WBæÆVæwF‚ÓÓÒbb¶WE³ÒçG&–Ò‚’’’&WGW&ã°¢FFÒ¶WBæ¦ö–â‚uÆâr“°¢Ð¢&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2ÂFF“°¢Ð¢“° ¢òò–bF†R6Æ–VçB&RÖ7&VFVBF†RF"öâ&VÆöBÂf–ÆÂ—B–âà¢6öç7B&ööÒÒv–æF÷ræç&öö×3òå¶–EÓ°¢–b‡&ööÓòâFVÂbb&ööÒåõ÷öÅW6vTÖ÷VçFVB’Ö÷VçEW6vU&ööÒ‡&ööÒ“°¢&WGW&âG'VS°¢Ð ¢gVæ7F–öâ÷VåW6vU7FG5F"‚’°¢–b‚v–æF÷ræ’&WGW&ã°¢6öç7B–BÒU4tRå$ôôÕô”C°¢ÆWB&ööÒÒç&öö×3òå¶–EÓ° ¢–b‚&ööÒ’°¢G'’°¢òòv‡FÖÂr&öö×2&RF†R6Æ–VçBw2vVæW&–26öçFVçBF'3²æö¦ö–âÒFöâwB6²F†R6W'fW"à¢&ööÒÒæFE&ööÒ†–BÂv‡FÖÂrÂG'VRÂu7FG2r’ÇÂç&öö×3òå¶–EÓ°¢Ò6F6‚†W'&÷"’°¢6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷B7&VFR7FG2F"ÂW6–ærâ÷fW&Æ’–ç7FVC¢rÂW'&÷"“°¢&ööÒÒçVÆÃ°¢Ð¢Ð ¢&ööÒÒç&öö×3òå¶–EÒÇÂ&ööÓ°¢–b‡&ööÓòâFVÂ’°¢–b‚&ööÒåõ÷öÅW6vTÖ÷VçFVB’Ö÷VçEW6vU&ööÒ‡&ööÒ“°¢G'’°¢æfö7W5&ööÒ†–B“°¢&WGW&ã°¢Ò6F6‚†W'&÷"’°¢6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷Bfö7W2F†R7FG2F"ÂW6–ærâ÷fW&Æ’–ç7FVC¢rÂW'&÷"“°¢Ð¢Ð¢÷VåW6vT÷fW&Æ’‚“°¢Ð ¢gVæ7F–öâW6vT6ÆVåW&Â‚’°¢6öç7B–BÒU4tRå$ôôÕô”C°¢–b‚Æö6F–öâçF†æÖRæ–æ6ÇVFW2†–B’bbÆö6F–öâæ†6‚æ–æ6ÇVFW2†–B’’&WGW&ã°¢6öç7BF‚ÒÆö6F–öâçF†æÖRç&WÆ6R†–BÂrr’ç&WÆ6R‚õÂ÷³"ÇÒörÂròr’ÇÂròs°¢†—7F÷'’ç&WÆ6U7FFR††—7F÷'’ç7FFRÂrrÂF‚²Æö6F–öâç6V&6‚“°¢Ð ¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ¢òòDÔtR4Ä5TÄDõ"ôÒ5Uõ%@¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ ¢òòF†Röff–6–Â6Æ7VÆF÷"w2ôÒvRÇ&VG’W‡÷6W2F–W"6†–gBÂÖ—‚æ@¢òòÖVvÂæB66ÆVÖöç2âF†W6RW‡G&7v—F6†W2WFFRV6‚6–FRw27FG2æ@¢òòG—W2&Vf÷&R6Æ7VÆF–öâÂv—F†÷WB×WFF–ær6†&VBö¶VFW‚FFà¢6öç7B4Ä5ôôÕôõD”ôå2Ò°¢²wF†V6&FvÖRrÂuF†R6&BvÖRrÂuW6RF†R×G—R6†'BæB6†÷vF÷vâD4rÖV6†æ–72âuÒÀ¢²wG—W7Æ—BrÂuG—R7Æ—BrÂtFWFW&Ö–æRÖ÷fR6FVv÷'’g&öÒ—G2f–æÂG—RâuÒÀ¢²v7&÷76WföÇWF–öârÂt7&÷72WföÇWF–öârÂt–æ†W&—BF†RWföÇWF–öâFVÇFöb6VÆV7FVBWföÇWF–öâF&vWBâuÒÀ¢²v–çfW'6RrÂt–çfW'6RrÂt–çfW'BG—RÖF6‡W2âuÒÀ¢²v&öçW7G—RrÂt&öçW2G—RrÂtFBF†R6VÆV7FVBFW&G—RFòF†R÷&–v–æÂG—–ærâuÒÀ¢²vgVÆÇ÷FVçF–ÂrÂtgVÆÂ÷FVçF–ÂrÂuW6RF†R†–v†W7BÖöF–f–VBæöâÔ…7FBFòGF6²âuÒÀ¢²væö†öÆG6&'&VBrÂtæò†öÆG2&'&VBrÂt6öÖ&–æRöffVç6—fRæBFVfVç6—fR6Æ7VÆFVB7FG2âuÒÀ¢²w76—fVvw&W76—fRrÂu76—fRvw&W76—fRrÂuG—R76—fRVffV7G2'’F†V—"6÷W&6RâuÒÀ¢²vf÷'FVÖöç2rÂtf÷'FVÖöç2rÂt†öÆBâGF6¶–ærÖ÷fRFò–æ†W&—B—G2VffV7G2âuÒÀ¢²w6†&–æv—66&–ærrÂu6†&–ær—26&–ærrÂu6†&RVæ—VR—FV×2g&öÒÆ—f–ærFVÖÖFW2âuÒÀ¢²wFW&÷fW'&–FRrÂuFW&÷fW'&–FRrÂuW6RFW&G—Rf÷"G—R×&VfW&Væ6–ærÖV6†æ–72âuÒÀ¢²wö¶V&–Æ—F–W2rÂuö¼:–&–Æ—F–W2rÂtÆÂæF—fR&–Æ—F–W2ÇW2F†R6VÆV7FVB&–Æ—G’&R7F—fRFövWF†W"âuÒÀ¢²v&Fæ&ö÷7FVBrÂt&Bâ&ö÷7FVBrÂtF÷V&ÆW2V6‚&6R7FBF†B—2s÷"Æ÷vW"âuÒÀ¢²v6ÖöÖöç2rÂt6ÖöÖöç2rÂuW6W2F†RG—W2öbF†Rf—'7BGvò6VÆV7FVBÖ÷fW2âuÒÀ¢²w&WfVÆF–öæÖöç2rÂu&WfVÆF–öæÖöç2rÂt6†ævW2F†Rf—'7BÖ÷fR6Æ÷G2FòÖF6‚F†Rö¼:–Ööî(	—2G—R6Æ÷G2âuÒÀ¢²v6FVv÷'—7vrÂt6FVv÷'’7vrÂu7v2‡—6–6ÂæB7V6–ÂÖ÷fR6FVv÷&–W2âuÒÀ¢²vfÆ—VBrÂtfÆ—VBrÂu&WfW'6W2…òF²òFVbò7ò7Bò7RâuÒÀ¢²w&VWföÇWF–öârÂu&RÔWföÇWF–öârÂtFG2F†R&6R×7FBF–ffW&Væ6Rg&öÒF†R–ÖÖVF–FR&RÖWföÇWF–öâÂ6VBB#SRâuÒÀ¢²s3S7WrÂs3S7WrÂtF÷V&ÆW2WfW'’&6R7FBv†VâF†R÷&–v–æÂ%5B—23S÷"Æ÷vW"âuÒÀ¢²væGW&W7vrÂtæGW&R7vrÂu7v2F†R&6R7FG2&ö÷7FVBæBÆ÷vW&VB'’F†R6VÆV7FVBæGW&RâuÒÀ¢²vg&çF–6gW6–öç2rÂtg&çF–2gW6–öç2rÂtFG2öæRV'FW"öbF†RFöæ÷.(	—2æöâÔ…7FG2âuÒÀ¢²vvöFÇ–v–gBrÂtvöFÇ’v–gBrÂu&V6V—fW2F†R6VÆV7FVBvöN(	—27FBf÷"F†—2FVÒ÷6—F–öââuÒÀ¢²w6†&VG÷vW"rÂu6†&VB÷vW"rÂtV6‚ö¼:–ÖöâÇ6ò†2F†R&–Æ—F–W2Æ—7FVBVæFW"FVÒ&–Æ—F–W2âuÒÀ¢Ó° ¢6öç7B6Æ4öÔÖöFW2ÒæWr6WB‚“°¢6öç7B6Æ4öÔ†2Ò†ÖöFR’Óâ6Æ4öÔÖöFW2æ†2†ÖöFR“°¢6öç7B6Æ4öÔ÷&FW&VBÒ‚’Óâ4Ä5ôôÕôõD”ôå2æÖ‚…¶–EÒ’Óâ–B’æf–ÇFW"†6Æ4öÔ†2“°¢ÆWB6Æ4öÔæF—fT&6VÆ–æRÒçVÆÃ°¢6öç7B6Æ4öÔf÷&ÔÖöFW2Ò‚’Óâ6Æ4öÔ÷&FW&VB‚’æf–ÇFW"†–BÓâ4Ä5ôôÕô$”Ä•E•ôÔôDU2æ†2†–B’bb²wF†V6&FvÖRrÂwG—W7Æ—BrÂw&WfVÆF–öæÖöç2rÂv6FVv÷'—7vrÂv–çfW'6RrÂv&öçW7G—RrÂvgVÆÇ÷FVçF–ÂrÂvæö†öÆG6&'&VBrÂw76—fVvw&W76—fRrÂvf÷'FVÖöç2rÂw6†&–æv—66&–ærrÂwFW&÷fW'&–FRuÒæ–æ6ÇVFW2†–B’’ç6÷'B‚†Æ"“Óâ‡¶vöFÇ–v–gC£2Æ6ÖöÖöç3£"Æ&Fæ&ö÷7FVC£"ÆfÆ—VC£"Âs3S7Ws£"Ç66ÆVÖöç3£ÆæGW&W7v¢ÓÕ¶%×ÇÃ’Ò‡¶vöFÇ–v–gC£2Æ6ÖöÖöç3£"Æ&Fæ&ö÷7FVC£"ÆfÆ—VC£"Âs3S7Ws£"Ç66ÆVÖöç3£ÆæGW&W7v¢ÓÕ¶×ÇÃ’“°¢ÆWB6Æ4öÔ÷fW&fÆ÷rÒG'VS°¢6öç7B6Æ4öÕ6VÆV7FVBÒ‚’Óâ6Æ4öÔ†2‚wö¶V&–Æ—F–W2r’òwö¶V&–Æ—F–W2r¢6Æ4öÔ†2‚w6†&VG÷vW"r’òw6†&VG÷vW"r¢6Æ4öÔ÷&FW&VB‚•³ÒÇÂrs° ¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ¢òò&W&R&÷F‚ö¼:–ÖöâæB&–Æ—G’×7V6–f–2f–VÆBöÖ÷fR&V†f–÷"&Vf÷&RFÖvRà¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ¢òòö¼:–&–Æ—F–W2ò6†&VB÷vW"6÷&P¢òòÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÓÐ ¢ò¢¦W&òÖFVfVç6RfÆÆ&6²FFVBg&öÒ6ÖövöâöFÖvRÖ6Æ2à¥F†RÔ•BÆ–6Vç6R„Ô•B ¤6÷—&–v‡B†2’#2Ó##R†öæ¶òæB÷F†W"6öçG&–'WF÷'0 ¥W&Ö—76–öâ—2†W&V'’w&çFVBÂg&VRöb6†&vRÂFòç’W'6öâö'F–æ–ær6÷’ö`§F†—26ögGv&RæB76ö6–FVBFö7VÖVçFF–öâf–ÆW2‡F†R%6ögGv&R"’ÂFòFVÂ–à§F†R6ögGv&Rv—F†÷WB&W7G&–7F–öâÂ–æ6ÇVF–ærv—F†÷WBÆ–Ö—FF–öâF†R&–v‡G2Fð§W6RÂ6÷’ÂÖöF–g’ÂÖW&vRÂV&Æ—6‚ÂF—7G&–'WFRÂ7V&Æ–6Vç6RÂæBö÷"6VÆÂ6÷–W2ö`§F†R6ögGv&RÂæBFòW&Ö—BW'6öç2Fòv†öÒF†R6ögGv&R—2gW&æ—6†VBFòFò6òÀ§7V&¦V7BFòF†RföÆÆ÷v–ær6öæF—F–öç3  ¥F†R&÷fR6÷—&–v‡Bæ÷F–6RæBF†—2W&Ö—76–öâæ÷F–6R6†ÆÂ&R–æ6ÇVFVB–âÆÀ¦6÷–W2÷"7V'7FçF–Â÷'F–öç2öbF†R6ögGv&Rà ¥D„R4ôeEt$R•2$õd”DTB$2•2"Ât•D„õUBt%$åE’ôbå’´”äBÂU…$U52õ ¤”ÕÄ”TBÂ”ä4ÅTD”är%UBäõBÄ”Ô•DTBDòD„Rt%$åD”U2ôbÔU$4„åD$”Ä•E’Âd•DäU50¤dõ"%D”5TÄ"U%õ4RäBäôä”äe$”ätTÔTåBâ”âäòUdTåB4„ÄÂD„RUD„õ%2õ ¤4õ•$”t…B„ôÄDU%2$RÄ”$ÄRdõ"å’4Ä”ÒÂDÔtU2õ"õD„U"Ä”$”Ä•E’Ât„UD„U ¤”ââ5D”ôâôb4ôåE$5BÂDõ%Bõ"õD„U%t•4RÂ$•4”äre$ôÒÂõUBôbõ"”à¤4ôääT5D”ôât•D‚D„R4ôeEt$Rõ"D„RU4Rõ"õD„U"DTÄ”äu2”âD„R4ôeEt$Rà¢¢ð¦gVæ7F–öâ6Æ4öÕ¦W&ôFVfVç6TVæv–æR†R—¶6öç7Gµ&W7VÇC¦Å7FG3§BÇFô”C¦—ÓÖRÇ3×²$VÆV7G&–26VVB#¢&FVb"Â$w&77’6VVB#¢&FVb"Â$Ö—7G’6VVB#¢'7B"Â%7–6†–26VVB#¢'7B'Ó¶gVæ7F–öâ"†R—·7v—F6‚†R—¶66R$G&6òÆFR# ¦66R$G&vöâfær#§&WGW&â$G&vöâ#¶66R$G&VBÆFR#¦66R$&Æ6²vÆ76W2#§&WGW&â$F&²#¶66R$V'F‚ÆFR#¦66R%6ögB6æB#§&WGW&â$w&÷VæB#¶66R$f—7BÆFR#¦66R$&Æ6²&VÇB#§&WGW&â$f–v‡F–ær £¶66R$fÆÖRÆFR#¦66R$6†&6öÂ#§&WGW&â$f—&R#¶66R$–6–6ÆRÆFR#¦66R$æWfW"ÔÖVÇB–6R#§&WGW&â$–6R#¶66R$–ç6V7BÆFR#¦66R%6–ÇfW"÷vFW"#§&WGW&â$'Vr#¶66R$—&öâÆFR#¦66R$ÖWFÂ6öB#§&WGW&â%7FVVÂ £¶66R$ÖVF÷rÆFR#¦66R%&÷6R–æ6Vç6R#¦66R$Ö—&6ÆR6VVB#§&WGW&â$w&72#¶66R$Ö–æBÆFR#¦66R$öFB–æ6Vç6R#¦66R%Gv—7FVB7ööâ#§&WGW&â%7–6†–2#¶66R$f—'’fVF†W"#¦66R%—†–RÆFR#§&WGW&â$f—'’ £¶66R%6·’ÆFR#¦66R%6†'&V²#§&WGW&â$fÇ––ær#¶66R%7Æ6‚ÆFR#¦66R%6V–æ6Vç6R#¦66R%vfR–æ6Vç6R#¦66R$×—7F–2vFW"#§&WGW&â%vFW"#¶66R%7öö·’ÆFR#¦66R%7VÆÂFr#§&WGW&â$v†÷7B £¶66R%7FöæRÆFR#¦66R%&ö6²–æ6Vç6R#¦66R$†&B7FöæR#§&WGW&â%&ö6²#¶66R%F÷†–2ÆFR#¦66R%ö—6öâ&&"#§&WGW&â%ö—6öâ#¶66R%¦ÆFR#¦66R$ÖvæWB#§&WGW&â$VÆV7G&–2#¶66R%6–Æ²66&b#¦66R%–æ²&÷r# ¦66R%öÆ¶F÷B&÷r#§&WGW&â$æ÷&ÖÂ#¶FVfVÇC§&WGW&ç×Ð¦6öç7BãÖæWr6WB…²%E##B"Â%E##‚"Â%E#3B"Â%E#3’"Â%E#S2"Â%E#SR"Â%E#cB"Â%E#cb"Â%E#s""Â%E#s2%Ò’ÆÃÖæWr6WB…²$†&B7FöæR"Â%&ööÒ6W'f–6R"Â$6Ærf÷76–Â"Â$FöÖRf÷76–Â"Â$†VÆ—‚f÷76–Â"Â$öÆBÖ&W""Â%&ö÷Bf÷76–Â"Â$&Ö÷"f÷76–Â"Â$öÆBÖ&W""Â$f÷76–Æ—¦VB&—&B"Â$f÷76–Æ—¦VBF–æò"Â$f÷76–Æ—¦VBG&¶R"Â$f÷76–Æ—¦VBf—6‚"Â%ÇVÖRf÷76–Â"Â$¦rf÷76–Â"Â$6÷fW"f÷76–Â"Â%6–Âf÷76–Â"Â%&&R&öæR"Â%6·VÆÂf÷76–Â"Â%E#"Â%E#3"Â%E#sR%Ò’ÆóÖæWr6WB…²$FVW6VFö÷F‚"Â%F†–6²6ÇV""Â%E#""Â%E#B"Â%E#R"Â%E#‚"Â%E#"Â%E##""Â%E#3R"Â%E#C""Â%E#CR"Â%E#S"Â%E#c"Â%E#cR"Â%E#cr"Â%E#ƒb"Â%E#“"Â%E#“b%Ò’ÆƒÖæWr6WB…²%E#"Â%E#C"Â%E#c""Â%E#“2"Â%E#“r"Â%E#“‚%Ò’Æ3ÖæWr6WB…²$76VÇBfW7B"Â$&ÇVæFW"öÆ–7’"Â$6†—VB÷B"Â$7&6¶VB÷B"Â$†Vg’ÔGWG’&ö÷G2"Â%vV¶æW72öÆ–7’"Â%V–6²6Ær"Â$Fvâ7FöæR"Â$GW6²7FöæR"Â$VÆV7F—&—¦W""Â$ÖvÖ&—¦W""Â$÷fÂ7FöæR"Â%&÷FV7F÷""Â%66†WB"Â%v†—VBG&VÒ"Â%&¦÷"6Ær"Â%6†–ç’7FöæR"Â%E#b"Â%E#‚"Â%E#’"Â%E##R"Â%E#3""Â%E#32"Â%E#Cr"Â%E#Sb"Â%E#Sr"Â%E#S‚"Â%E#S’"Â%E#c"Â%E#c2"Â%E#c’"Â%E#s"Â%E#sB"Â%E#ƒB"Â%E#ƒr"Â%E#“""Â%E#“R"Â%E#“’%Ò’Ç“ÖæWr6WB…²%ö—6öâ&&""Â$G&vöâfær"Â%÷vW"æ¶ÆWB"Â%÷vW"&æB"Â%÷vW"&VÇB"Â%÷vW"'&6W""Â%÷vW"ÆVç2"Â%÷vW"vV–v‡B%Ò’ÆCÖæWr6WB…²$FÖçB÷&""Â$F×&ö6²"Â$†VB&ö6²"Â$ÆVV²"Â$ÇW7G&÷W2÷&""Â$Ö6†ò'&6R"Â%&ö6·’†VÆÖWB"Â%7F–6²"Â%WF–Æ—G’VÖ'&VÆÆ"Â%FW'&–âW‡FVæFW"%Ò’ÇSÖæWr6WB…²$'6÷&"'VÆ""Â$&Æ6²&VÇB"Â$&Æ6²6ÇVFvR"Â$&Æ6²vÆ76W2"Â$6VÆÂ&GFW'’"Â$6†&6öÂ"Â$FVW6V66ÆR"Â$fÆÖR÷&""Â$¶–ærw2&ö6²"Â$Æ–fR÷&""Â$Æ–v‡B&ÆÂ"Â$Æ–v‡B6Æ’"Â$ÖvæWB"Â$ÖWFÂ6öB"Â$Ö—&6ÆR6VVB"Â$×—7F–2vFW""Â$æWfW"ÔÖVÇB–6R"Â%&¦÷"fær"Â%66÷RÆVç2"Â%6÷VÂFWr"Â%7VÆÂFr"Â%7vVWBÆR"Â%F'BÆR"Â%F‡&öB7&’"Â%F÷†–2÷&""Â%Gv—7FVB7ööâ"Â$G&vöâ66ÆR"Â$VæW&w’÷vFW""Â$f—&R7FöæR"Â$ÆVb7FöæR"Â$Öööâ7FöæR"Â%7Vâ7FöæR"Â%F‡VæFW"7FöæR"Â%WÔw&FR"Â%vFW"7FöæR"Â$&W''’§V–6R"Â$&Æ6²6ÇVFvR"Â%&—6Ò66ÆR"Â$–6R7FöæR"Â$vöÆB&÷GFÆR6"Â$ÇVÖ–æ÷W2Ö÷72"Â$V¦V7B'WGFöâ"Â%6æ÷v&ÆÂ"Â$&÷GFÆR6%Ò’ÆÓÖæWr6WB…²$—"&ÆÆööâ"Â$&W''’7vVWB"Â$6†ö–6R&æB"Â$6†ö–6R66&b"Â$6†ö–6R7V72"Â$6Æ÷fW"7vVWB"Â$FW7F–ç’¶æ÷B"Â$VÆV7G&–26VVB"Â$W‡W'B&VÇB"Â$fÆ÷vW"7vVWB"Â$fö7W2&æB"Â$fö7W266‚"Â$gVÆÂ–æ6Vç6R"Â$w&77’6VVB"Â$Ævv–ærF–Â"Â$Æ‚–æ6Vç6R"Â$ÆVgF÷fW'2"Â$Æ÷fR7vVWB"Â$ÖVçFÂ†W&""Â$ÖWFÂ÷vFW""Â$Ö–çB&W''’"Â$Ö—&6ÆR&W''’"Â$Ö—7G’6VVB"Â$×W66ÆR&æB"Â%÷vW"†W&""Â%7–6†–26VVB"Â$öFB–æ6Vç6R"Â%V–6²÷vFW""Â%&VW"6Æ÷F‚"Â%&VB6&B"Â%&–&&öâ7vVWB"Â%&–ærF&vWB"Â%&ö6²–æ6Vç6R"Â%&÷6R–æ6Vç6R"Â%6V–æ6Vç6R"Â%6†VB6†VÆÂ"Â%6–Æ²66&b"Â%6–ÇfW"÷vFW""Â%6Öö÷F‚&ö6²"Â%6ögB6æB"Â%6ö÷F†R&VÆÂ"Â%7F"7vVWB"Â%7G&v&W''’7vVWB"Â%vfR–æ6Vç6R"Â%v†—FR†W&""Â%v–FRÆVç2"Â%v—6RvÆ76W2"Â%¦ööÒÆVç2"Â%6–ÇfW"÷vFW""Â%÷vW"†W&""Â%E#"Â%E#r"Â%E#""Â%E#2"Â%E#B"Â%E#r"Â%E##"Â%E##"Â%E##2"Â%E##b"Â%E##r"Â%E##’"Â%E#3"Â%E#3r"Â%E#3‚"Â%E#C"Â%E#CB"Â%E#Cb"Â%E#C‚"Â%E#C’"Â%E#S"Â%E#S""Â%E#SB"Â%E#c‚"Â%E#sb"Â%E#sr"Â%E#s’"Â%E#ƒ"Â%E#ƒ2"Â%E#ƒR"Â%E#ƒ‚"Â%E#“%Ò£¶gVæ7F–öâ"†RÆ—¶6öç7BCÖRæ—FV×2ævWB†’†’“òææGW&Äv–gC·&WGW&âC÷·C§BçG—RÇ§Bæ&6U÷vW'Ó§·C¢$æ÷&ÖÂ"Ç£×Ð¦6öç7BÕ²$Ö6†ò'&6R"Â%÷vW"æ¶ÆWB"Â%÷vW"&æB"Â%÷vW"&VÇB"Â%÷vW"'&6W""Â%÷vW"ÆVç2"Â%÷vW"vV–v‡B%Ó¶gVæ7F–öâ2†RÆ—°§&WGW&âæ—4w&f—G—ÇÆRæ†4—FVÒ‚$—&öâ&ÆÂ"—ÇÂRæ†5G—R‚$fÇ––ær"’bbRæ†4&–Æ—G’‚$ÆWf—FFR"Â$VVÆWfFR"’bbRæ†4—FVÒ‚$—"&ÆÆööâ"—ÖgVæ7F–öâb†RÆÇB—¶–b‡BbbƒÓÓ×BæçV×ÇÃ#ÓÓ×BæçVÒ’—¶–b†ãÓ—°¦6öç7BCÕ³ÃãRÃ"Ã"ãRÃ2Ã2ãRÃEÓ¶SÔÖF‚æfÆö÷"†R§E¶Ò—ÖVÇ6W¶6öç7BCÕ³ÃcbÃSÃCÃ32Ã#‚Ã#UÓ¶SÔÖF‚æfÆö÷"†R§E²ÖÒó—×&WGW&âÖF‚æÖ–âƒ““’ÄÖF‚æÖ‚ƒÆR’—Ð¦6öç7B“Õµ³"Ã…ÒÅ³"ÃuÒÅ³"ÃeÒÅ³"ÃUÒÅ³"ÃEÒÅ³"Ã5ÒÅ³"Ã%ÒÅ³2Ã%ÒÅ³BÃ%ÒÅ³RÃ%ÒÅ³bÃ%ÒÅ³rÃ%ÒÅ³‚Ã%ÕÓ·&WGW&âSÖ¢†R¦•³b¶Õ³Ò’ÄÖF‚æfÆö÷"†Rö•³b¶Õ³Ò—ÖgVæ7F–öâ†RÆÇBÆ’Âââç2—°¦6öç7B#Õµ¶Æ’æGF6¶W%6–FUÒÅ·BÆ’æFVfVæFW%6–FUÕÓ¶f÷"†6öç7E¶ÇEÖöb"–f÷"†6öç7B"öb2’'7R#ÓÓ×#öç7FG2ç7SÖr†RÆÆ’ÇB“¦ç7FG5·%ÓÖb†ç&u7FG5·%ÒÆæ&ö÷7G5·%ÒÆR—ÖgVæ7F–öâr†RÆÇBÆ’—°¦6öç7B3×BçvVF†W'ÇÂ""Ç#×BçFW'&–ã¶ÆWBãÖb†ç&u7FG2ç7RÆæ&ö÷7G2ç7RÆR“¶6öç7BÃÕµÓ·&WGW&â’æ—5F–Çv–æBbfÂçW6‚ƒƒ“"’À¦æ†4&–Æ—G’‚%Væ'W&FVâ"’bfæ&–Æ—G”öçÇÆæ†4&–Æ—G’‚$6†Æ÷&÷‡–ÆÂ"’bg2æ–æ6ÇVFW2‚%7Vâ"—ÇÆæ†4&–Æ—G’‚%6æB'W6‚"’bb%6æB#ÓÓ×7ÇÆæ†4&–Æ—G’‚%7v–gB7v–Ò"’bg2æ–æ6ÇVFW2‚%&–â"—ÇÆæ†4&–Æ—G’‚%6ÇW6‚'W6‚"’be²$†–Â"Â%6æ÷r%Òæ–æ6ÇVFW2‡2—ÇÆæ†4&–Æ—G’‚%7W&vR7W&fW""’bb$VÆV7G&–2#ÓÓ×#öÂçW6‚ƒƒ“"“¦æ†4&–Æ—G’‚%V–6²fVWB"’bfç7FGW3öÂçW6‚ƒcCB“¦æ†4&–Æ—G’‚%6Æ÷r7F'B"’bfæ&–Æ—G”öãöÂçW6‚ƒ#C‚“¤R†ÇB’bb'7R#ÓÓ×‚†ÆR’bfÂçW6‚ƒcCB’À¦æ†4&–Æ—G’‚%Væ'W&FVâ"’bfæ&–Æ—G”öçÇÂ†æ†4—FVÒ‚$6†ö–6R66&b"“öÂçW6‚ƒcCB“¦æ†4—FVÒ‚$—&öâ&ÆÂ"Âââç“öÂçW6‚ƒ#C‚“¦æ†4—FVÒ‚%V–6²÷vFW""’bfææÖVB‚$F—GFò"’bfÂçW6‚ƒƒ“"’’À¦ãÕ…¢†â¤ò†ÂÃCÃ3s"’óC“b’’Ææ†57FGW2‚'""’bbæ†4&–Æ—G’‚%V–6²fVWB"’bb†ãÔÖF‚æfÆö÷"…†â¢†RæçVÓãÓwÇÃÓÓÖRæçVÓóS£#R’’ó’’ÆãÔÖF‚æÖ–â†RæçVÓÃÓ#ó“““£SBÆâ’ÄÖF‚æÖ‚ƒÆâ—Ð¦gVæ7F–öâB†RÆÇBÇ2Ç"Æâ—¶–b‡2bb$v†÷7B#ÓÓ×Bbfæ†5G—R‚$æ÷&ÖÂ"Â$f–v‡F–ær"’—&WGW&â¶–b‡"bb$fÇ––ær#ÓÓ×Bbfæ†5G—R‚$w&÷VæB"’—&WGW&â¶–b†ææÖVB‚$g&VW¦RÔG'’"’bb%vFW"#ÓÓ×B—&WGW&â £¶–b†ææÖVB‚$æ–†–ÂÆ–v‡B"’bb$f—'’#ÓÓ×B—&WGW&â·¶ÆWB3ÖRçG—W2ævWB†’†çG—R’’æVffV7F—fVæW75·EÓ·&WGW&âÓÓ×2bfâbb‡3Ó’ÆææÖVB‚$fÇ––ær&W72"’bb‡2£ÖRçG—W2ævWB‚&fÇ––ær"’æVffV7F—fVæW75·EÒ’Ç7×Ð¦gVæ7F–öâ²†RÆ—¶Ræ†4&–Æ—G’‚$—"Æö6²"Â$6Æ÷VBæ–æR"’bb†çvVF†W#×fö–B—ÖgVæ7F–öâ†RÆ—¶Ræ†4&–Æ—G’‚%FW&f÷&Ò¦W&ò"’bfRæ&–Æ—G”öâbb†çvVF†W#×fö–BÆçFW'&–ã×fö–B—ÖgVæ7F–öâ"†RÆ—°¦–b†Ræ†4&–Æ—G’‚$f÷&V67B"’bfRææÖVB‚$67Ff÷&Ò"’—7v—F6‚†—¶66R%7Vâ#¦66R$†'6‚7Vç6†–æR#¦RçG—W3Õ²$f—&R%Ó¶'&V³¶66R%&–â#¦66R$†Vg’&–â#¦RçG—W3Õ²%vFW"%Ó¶'&V³¶66R$†–Â#¦66R%6æ÷r# ¦RçG—W3Õ²$–6R%Ó¶'&V³¶FVfVÇC¦RçG—W3Õ²$æ÷&ÖÂ%××ÖgVæ7F–öâ"†RÆ—³CÓÓÖRævVâæçVÒbfRæ†4—FVÒ‚$—&öâ&ÆÂ"—ÇÂ†Ræ†4&–Æ—G’‚$¶ÇWG¢"’bbæ–æ6ÇVFW2†Ræ—FVÒ—ÇÆ’bb†RæF—6&ÆVD—FVÓÖRæ—FVÒÆRæ—FVÓÒ""—Ð¦gVæ7F–öâr†RÆÇB—¶bb…¶Rç&u7FG2æF²ÆRç&u7FG2æFVeÓÕ¶Rç&u7FG2æFVbÆRç&u7FG2æFµÒ’ÇBbb…¶Rç&u7FG2æFVbÆRç&u7FG2ç7EÓÕ¶Rç&u7FG2ç7BÆRç&u7FG2æFVeÒ—ÖgVæ7F–öâÒ†RÆÇB—°¦6öç7B“×Bæ†4&–Æ—G’‚$6ÆV"&öG’"Â%v†—FR6Öö¶R"Â$‡—W"7WGFW""Â$gVÆÂÖWFÂ&öG’"—ÇÂ†RæçVÓãÓ‡ÇÃÓÓÖRæçVÒ’bgBæ†4&–Æ—G’‚$–ææW"fö7W2"Â$÷vâFV×ò"Â$ö&Æ—f–÷W2"Â%67&’"—ÇÇBæ†4—FVÒ‚$6ÆV"×VÆWB"£¶æ†4&–Æ—G’‚$–çF–Ö–FFR"’bfæ&–Æ—G”öâbb’bb‡Bæ†4&–Æ—G’‚$6öçG&'’"Â$FVf–çB"Â$wV&BFör"“÷Bæ&ö÷7G2æF³ÔÖF‚æÖ–âƒbÇBæ&ö÷7G2æF²³“§Bæ†4&–Æ—G’‚%6–×ÆR"“÷Bæ&ö÷7G2æF³ÔÖF‚æÖ‚‚ÓbÇBæ&ö÷7G2æF²Ó"“§Bæ&ö÷7G2æF³ÔÖF‚æÖ‚‚ÓbÇBæ&ö÷7G2æF²Ó’À§Bæ†4&–Æ—G’‚$6ö×WF—F—fR"’bb‡Bæ&ö÷7G2ç7ÔÖF‚æÖ–âƒbÇBæ&ö÷7G2ç7³"’’—ÖgVæ7F–öâb†RÆÇB—¶–b†Ræ†4&–Æ—G’‚$F÷væÆöB"’—¶ÆWB“Öç7FG2æFVbÇ3Öç7FG2ç7C·Bbb…¶’Ç5ÓÕ·2Æ•Ò’À§3ÃÖ“öRæ&ö÷7G2ç7ÔÖF‚æÖ–âƒbÆRæ&ö÷7G2ç7³“¦Ræ&ö÷7G2æF³ÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æF²³—×ÖgVæ7F–öâb†RÆ—°¦Ræ†4&–Æ—G’‚$–çG&W–B7v÷&B"’bbƒƒÓÓÖæçV×ÇÆRæ&–Æ—G”öâ’bb†Ræ&ö÷7G2æF³ÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æF²³’—ÖgVæ7F–öâ’†RÆ—°¦Ræ†4&–Æ—G’‚$FVçFÆW726†–VÆB"’bbƒƒÓÓÖæçV×ÇÆRæ&–Æ—G”öâ’bb†Ræ&ö÷7G2æFVcÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æFVb³’—ÖgVæ7F–öâr†RÆ—°¦Ræ†4&–Æ—G’‚%v–æB&–FW""’bfæ—5F–Çv–æBbb†Ræ&ö÷7G2æF³ÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æF²³’—ÖgVæ7F–öâr†RÆ—¶–b‚†æçVÓÃ’’—7v—F6‚†Ræ&–Æ—G’—¶66R$VÖ&öG’7V7B„6÷&æW'7FöæR’# ¦Ræ&ö÷7G2æFVcÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æFVb³“¶'&V³¶66R$VÖ&öG’7V7B„†V'F†fÆÖR’#¦Ræ&ö÷7G2æF³ÔÖF‚æÖ–âƒbÆRæ&ö÷7G2æF²³“¶'&V³¶66R$VÖ&öG’7V7B…FVÂ’#¦Ræ&ö÷7G2ç7SÔÖF‚æÖ–âƒbÆRæ&ö÷7G2ç7R³“¶'&V°£¶66R$VÖ&öG’7V7B…vVÆÇ7&–ær’#¦Ræ&ö÷7G2ç7CÔÖF‚æÖ–âƒbÆRæ&ö÷7G2ç7B³—×ÖgVæ7F–öâB†RÆ—¶Ræ†4&–Æ—G’‚$–æf–ÇG&F÷""’bb†æ—5&VfÆV7CÒÆæ—4Æ–v‡E67&VVãÒÆæ—4W&÷&fV–ÃÒ—ÖgVæ7F–öâ‚†RÆ—°¦–b†Ræ—FVÒbfçFW'&–âbfRæ—FVÒæ–æ6ÇVFW2‚%6VVB"’—¶6öç7BCÖRæ—FVÒç7V'7G&–ærƒÆRæ—FVÒæ–æFW„öb‚""’£¶æ†5FW'&–â‡B’bb‚$w&77’#ÓÓ×GÇÂ$VÆV7G&–2#ÓÓ×CöRæ&ö÷7G2æFVcÖRæ†4&–Æ—G’‚$6öçG&'’"“ôÖF‚æÖ‚‚ÓbÆRæ&ö÷7G2æFVbÓ“¤ÖF‚æÖ–âƒbÆRæ&ö÷7G2æFVb³“¦Ræ&ö÷7G2ç7CÖRæ†4&–Æ—G’‚$6öçG&'’"“ôÖF‚æÖ‚‚ÓbÆRæ&ö÷7G2ç7BÓ“¤ÖF‚æÖ–âƒbÆRæ&ö÷7G2ç7B³’À¦Ræ—FVÓÒ""—×ÖgVæ7F–öâ2†RÆÇBÆ’Ç2Ç"ÆãÒÆÃÒ—¶’ææÖVB‚$w—&ò&ÆÂ"Â$VÆV7G&ò&ÆÂ"’bgBæ†4&–Æ—G’‚$vööW’"Â%FævÆ–ær†—""“öæ†4—FVÒ‚%v†—FR†W&""’bbãò‡"æGF6¶W$—FVÓÖæ—FVÒÀ¦ãÒ“¢†æ&ö÷7G2ç7SÔÖF‚æÖ‚†æ&ö÷7G2ç7RÓÂÓb’Æç7FG2ç7SÖr†RÆÇ2Ç2æGF6¶W%6–FR’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“¦’ææÖVB‚%÷vW"ÕWVæ6‚"’bb†æ&ö÷7G2æF³ÔÖF‚æÖ–â†æ&ö÷7G2æF²³Ãb’À¦ç7FG2æF³Öb†ç&u7FG2æF²Ææ&ö÷7G2æF²ÆR’“¶6öç7BóÖæ†4&–Æ—G’‚%6–×ÆR"“ó#£Æƒ×Bæ†4&–Æ—G’‚%6–×ÆR"“ó#££¶–b‚ÂbgBæ†4—FVÒ‚$ÇVÖ–æ÷W2Ö÷72"’bf’æ†5G—R‚%vFW""—ÇÇBæ†4—FVÒ‚$Ö&æv&W''’"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'—ÇÇBæ†4—FVÒ‚$¶VR&W''’"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’—¶6öç7B“×Bæ†4—FVÒ‚$¶VR&W''’"“ò&FVb#¢'7B £¶æ†4&–Æ—G’‚%Væv&R"“÷"æGF6¶W$&–Æ—G“Öæ&–Æ—G“¢‡Bæ†4&–Æ—G’‚$6öçG&'’"“ò‡"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’ÇBæ†4—FVÒ‚%v†—FR†W&""’bbÃò‡"æFVfVæFW$—FVÓ×Bæ—FVÒÀ¦ÃÒ“§Bæ&ö÷7G5¶•ÓÔÖF‚æÖ‚‚ÓbÇBæ&ö÷7G5¶•ÒÖ‚’“§Bæ&ö÷7G5¶•ÓÔÖF‚æÖ–âƒbÇBæ&ö÷7G5¶•Ò¶‚’Ã#ÓÓÖ‚bb‡"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’ÇBç7FG5¶•ÓÖb‡Bç&u7FG5¶•ÒÇBæ&ö÷7G5¶•ÒÆR’Ç"æFVfVæFW$—FVÓ×Bæ—FVÒÆÃÒ—Ð¦–b‡Bæ†4&–Æ—G’‚%6VVB6÷vW""’bb‡2çFW'&–ãÒ$w&77’"’ÇBæ†4&–Æ—G’‚%6æB7—B"’bb‡2çvVF†W#Ò%6æB"’À§Bæ†4&–Æ—G’‚%7FÖ–æ"“öæ†4&–Æ—G’‚%Væv&R"“÷"æGF6¶W$&–Æ—G“Öæ&–Æ—G“¢‡Bæ&ö÷7G2æFVcÔÖF‚æÖ–â‡Bæ&ö÷7G2æFVb³Ãb’ÇBç7FG2æFVcÖb‡Bç&u7FG2æFVbÇBæ&ö÷7G2æFVbÆR’À§"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“§Bæ†4&–Æ—G’‚%vFW"6ö×7F–öâ"’bf’æ†5G—R‚%vFW""“öæ†4&–Æ—G’‚%Væv&R"“÷"æGF6¶W$&–Æ—G“Öæ&–Æ—G“¢‡Bæ&ö÷7G2æFVcÔÖF‚æÖ–â‡Bæ&ö÷7G2æFVb³"Ãb’À§Bç7FG2æFVcÖb‡Bç&u7FG2æFVbÇBæ&ö÷7G2æFVbÆR’À§"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“§Bæ†4&–Æ—G’‚%vV²&Ö÷""’bb†æ†4&–Æ—G’‚%Væv&R"“÷"æGF6¶W$&–Æ—G“Öæ&–Æ—G“¢‡Bæ†4—FVÒ‚%v†—FR†W&""’bbÂbcÓÓ×Bæ&ö÷7G2æFVcò‡"æFVfVæFW$—FVÓ×Bæ—FVÒÀ¦ÃÒ“¢‡Bæ&ö÷7G2æFVcÔÖF‚æÖ‚‡Bæ&ö÷7G2æFVbÓÂÓb’ÇBç7FG2æFVcÖb‡Bç&u7FG2æFVbÇBæ&ö÷7G2æFVbÆR’’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’ÇBæ&ö÷7G2ç7SÔÖF‚æÖ–â‡Bæ&ö÷7G2ç7R³"Ãb’ÇBç7FG2ç7SÖr†RÇBÇ2Ç2æFVfVæFW%6–FR’’À¦’æG&÷57FG2––b†æ†4&–Æ—G’‚%Væv&R"’—"æGF6¶W$&–Æ—G“Öæ&–Æ—G“¶VÇ6W¶6öç7B3Ò%7V6–Â#ÓÓÖ’æ6FVv÷'“ò'7#¢&F²#¶ÆWBÃÖæ&ö÷7G5·5Ó¶æ†4&–Æ—G’‚$6öçG&'’"“ò†ÃÔÖF‚æÖ–âƒbÆÂ¶’æG&÷57FG2’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦ÃÔÖF‚æÖ‚‚ÓbÆÂÖ’æG&÷57FG2¦ò’Ã#ÓÓÖòbb‡"æGF6¶W$&–Æ—G“Öæ&–Æ—G’’Ææ†4—FVÒ‚%v†—FR†W&""’bfæ&ö÷7G5·5ÓÃbbâbb†Â³Ö’æG&÷57FG2¦òÇ"æGF6¶W$—FVÓÖæ—FVÒÆãÒ’À¦æ&ö÷7G5·5ÓÖÂÆç7FG5·5ÓÖb†ç&u7FG5·5ÒÇBæ&ö÷7G5·5ÒÆR—Ö–b‡Bæ†4&–Æ—G’‚$×VÖ×’"Â%væFW&–ær7—&—B"Â$Æ–ævW&–ær&öÖ"’bf’æfÆw2æ6öçF7B—¶6öç7BSÖæ&–Æ—G“¶æ&–Æ—G“×Bæ&–Æ—G’À§"æGF6¶W$&–Æ—G’bb‡"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’ÇBæ†4&–Æ—G’‚%væFW&–ær7—&—B"’bb‡Bæ&–Æ—G“ÖR—×&WGW&å¶âÆÅ×ÖgVæ7F–öâò†RÆÇB—¶ÆWB“ÓC“c¶f÷"†6öç7BöbR“C“bÓÖbb†“Ö’¦³#Cƒãã"£·&WGW&âÖF‚æÖ‚„ÖF‚æÖ–â†’ÇB’Æ—ÖgVæ7F–öâ‚†RÆ—¶–b†Ræ&ö÷7FVE7FBbb&WFò"ÓÖRæ&ö÷7FVE7FB—&WGW&âRæ&ö÷7FVE7FC¶ÆWBCÒ&F² £¶f÷"†6öç7B’öe²&FVb"Â'7"Â'7B"Â'7R%Ò–b†Rç&u7FG5¶•ÒÆRæ&ö÷7G5¶•ÒÆ“æb†Rç&u7FG5·EÒÆRæ&ö÷7G5·EÒÆ’bb‡CÖ’“·&WGW&âGÖgVæ7F–öâR†RÆ—¶–b‚Ræ&ö÷7FVE7FB—&WGW&â¶6öç7BCÖçvVF†W'ÇÂ""Æ“ÖçFW'&–à£·&WGW&âRæ†4&–Æ—G’‚%&÷F÷7–çF†W6—2"’bb‡Bæ–æ6ÇVFW2‚%7Vâ"—ÇÆRæ†4—FVÒ‚$&ö÷7FW"VæW&w’"’—ÇÆRæ†4&–Æ—G’‚%V&²G&—fR"’bb‚$VÆV7G&–2#ÓÓÖ—ÇÆRæ†4—FVÒ‚$&ö÷7FW"VæW&w’"’—ÇÂ&WFò"ÓÖRæ&ö÷7FVE7FGÐ¦gVæ7F–öâÂ†RÆÇBÆ’Ç2Ç"Æâ—¶ÆWBÃÔÖF‚æfÆö÷"…†R¢ƒƒR¶’’ó“·&WGW&âC“bÓ×2bb†ÃÕ†Â§2’óC“b’ÆÃÔÖF‚æfÆö÷"……¢†Â’§B’’Æ’bb†ÃÔÖF‚æfÆö÷"†Âó"’’Æâbb†ÃÕ¢…ƒ#B¦Â’óC“b’’Æ¢…¢„ÖF‚æÖ‚ƒÅ†Â§"’óC“b’’—Ð¦gVæ7F–öââ†RÆÇB—¶ÆWB“Ó¦RçvV–v‡F¶s¶6öç7B3ÖRæ†4&–Æ—G’‚$†Vg’ÖWFÂ"“ó#¦Ræ†4&–Æ—G’‚$Æ–v‡BÖWFÂ"“òãS£·&WGW&âÓ×2bb†“ÔÖF‚æÖ‚„ÖF‚çG'Væ2†’§2’Ã’Æ¶G·GÔ&–Æ—G–ÓÖRæ&–Æ—G’’À¦Ræ†4—FVÒ‚$fÆöB7FöæR"’bb†“ÔÖF‚æÖ‚„ÖF‚çG'Væ2‚ãR¦’’Ã’Æ¶G·GÔ—FVÖÓÖRæ—FVÒ’Æ’óÖgVæ7F–öâR†RÆÇB—¶ÆWB“ÓC“`£¶Ræ†4÷&–v–æÅG—R†çG—R“ö’³Ó#Cƒ¦Ræ†4&–Æ—G’‚%&÷FVâ"Â$Æ–&W&ò"’bbRçFW&G—Rbb†’³Ó#C‚ÇBæGF6¶W$&–Æ—G“ÖRæ&–Æ—G’“¶6öç7B3ÖRçFW&G—S·&WGW&â3ÓÓÖçG—Rbb%7FVÆÆ""Ó×2bb†’³Ó#C‚ÇBæGF6¶W%FW&×2’À¦Ræ†4&–Æ—G’‚$FF&–Æ—G’"’bfRæ†5G—R†çG—R’bb†’³×2bfRæ†4÷&–v–æÅG—R‡2“ó#C£#C‚ÇBæGF6¶W$&–Æ—G“ÖRæ&–Æ—G’’Æ—ÖgVæ7F–öâb†RÆÇCÓÆ“Ó—°§&WGW&â%7FVÆÆ"#ÓÓÖRçFW&G—Rbb†æ—57FVÆÆ$f—'7EW6RbcÓÓÖ—ÇÆRææÖVB‚%FW&v÷2Õ7FVÆÆ""’’bb†Ræ†4÷&–v–æÅG—R†çG—R“÷B³Ó#Cƒ§CÓC“R’ÇGÖgVæ7F–öâ¢†RÆ—¶ÆWBCÓ £¶6öç7B“ÓÓÓÖRæçVÓõ²&F²"Â&FVb"Â'7"Â'7R%Ó¥²&F²"Â&FVb"Â'7"Â'7B"Â'7R%Ó¶f÷"†6öç7BRöb’—¶6öç7B“Ö¶UÓ¶’bf“ãbb‡B³Ö’—×&WGW&âGÖgVæ7F–öâ²†RÆÇ2Ç"Æâ—¶6öç7BÃ×0£¶âbb‚&FVb#ÓÓ×3÷3Ò'7B#¢'7B#ÓÓ×2bb‡3Ò&FVb"’’Ç"bb‚&F²#ÓÓ×3÷3Ò&FVb#¢&FVb#ÓÓ×2bb‡3Ò&F²"’“¶6öç7BóÖRææGW&W2ævWB†’†ææGW&R’£¶ÆWBƒÖæWg5·5Ò²‚&‡#ÓÓ×7ÇÆòçÇW3ÓÓÖòæÖ–çW3ò"#¦òçÇW3ÓÓ×3ò"²#¦òæÖ–çW3ÓÓ×3ò"Ò#¢""’²""·BæF—7Æ•7FB†Â“·2ÓÖÂbb†‚³Ò"‚"·BæF—7Æ•7FB‡2’²"’"“¶6öç7B3Öæ—g5·5Ó·&WGW&â3ÓÖ2bb†‚³ÖG¶7Ò•g6’Æ‡Ð¦gVæ7F–öâ¢†R—·&WGW&âRSâãSôÖF‚æ6V–Â†R“¤ÖF‚æfÆö÷"†R—ÖgVæ7F–öâ¢†R—·&WGW&âSãcSS3SöRScSS3c¦WÖgVæ7F–öâ†R—·&WGW&âSãC#“C“cs#“SöRSC#“C“cs#“c¦WÖgVæ7F–öâB†RÆÇBÇ2ÇÆbÄÆsÓ—°¦6öç7B³Öç7FG2ç7SçBç7FG2ç7Sò&f—'7B#¢&Æ7B#¶ÆWB·7v—F6‚‡2ææÖR—¶66R%–&6²#¥×2æ'¢‚&Æ7B#ÓÓÖ³ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R$&öÇB&V²#¦66R$f—6†–÷W2&VæB#¥×2æ'¢‚&Æ7B"ÓÖ³ó#£’ÄæÖ÷fT%Õ¶'&V°£¶66R%W'7V—B#¦6öç7B“Ò&÷WB#ÓÓ×æFVfVæFW%6–FRæ—57v—F6†–æsµ×2æ'¢†“ó#£’Æ’bb„æ—57v—F6†–æsÒ&÷WB"’ÄæÖ÷fT%Õ¶'&V³¶66R$VÆV7G&ò&ÆÂ#¦6öç7B#ÔÖF‚æfÆö÷"†ç7FG2ç7R÷Bç7FG2ç7R£µ×#ãÓCóS§#ãÓ3ó#§#ãÓ#óƒ§#ãÓóc£CÃÓÓ×Bç7FG2ç7Rbb…ÓC’ÄæÖ÷fT%Õ¶'&V³¶66R$w—&ò&ÆÂ#¥ÔÖF‚æÖ–âƒSÄÖF‚æfÆö÷"ƒ#R§Bç7FG2ç7Röç7FG2ç7R’³’ÃÓÓÖç7FG2ç7Rbb…Ó’ÄæÖ÷fT%Õ¶'&V°£¶66R%Væ—6†ÖVçB#¥ÔÖF‚æÖ–âƒ#Ãc³#§¢†RÇBæ&ö÷7G2’’ÄæÖ÷fT%Õ¶'&V³¶66R$Æ÷r¶–6²#¦66R$w&72¶æ÷B#¦6öç7BcÔâ‡BÄÂ&FVfVæFW""“µÖcãÓ#ó#¦cãÓó¦cãÓSóƒ¦cãÓ#Sóc¦cãÓóC£#ÄæÖ÷fT%Õ¶'&V°£¶66R$†W‚#¦66R$–æfW&æÂ&FR#¥×2æ'¢‡Bç7FGW7ÇÇBæ†4&–Æ—G’‚$6öÖF÷6R"“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R$&&"&'&vR#¥×2æ'¢‡Bæ†57FGW2‚'6â"Â'F÷‚"“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R$†Vg’6ÆÒ# ¦66R$†VB7&6‚#¦6öç7BCÔâ†ÄÂ&GF6¶W""’ôâ‡BÄÂ&FVfVæFW""“µÕCãÓSó#¥CãÓCó¥CãÓ3óƒ¥CãÓ#óc£CÄæÖ÷fT%Õ¶'&V³¶66R%7F÷&VB÷vW"#¦66R%÷vW"G&—#¥Ó#³#§¢†RÆæ&ö÷7G2’ÄæÖ÷fT%Õ¶'&V°£¶66R$7&ö&F–72#¥×2æ'¢†æ†4—FVÒ‚$fÇ––ærvVÒ"—ÇÂæ—FV×ÇÄR†Ç’bfæ†4—FVÒ‚$&ö÷7FW"VæW&w’"“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R$77W&æ6R#¥×2æ'¢‡Bæ†4&–Æ—G’‚%&VçFÂ&öæB„6†–ÆB’"“ó#£“¶'&V°£¶66R%v¶RÕW6Æ#¥×2æ'¢‡Bæ†57FGW2‚'6Ç"—ÇÇBæ†4&–Æ—G’‚$6öÖF÷6R"“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R%6ÖVÆÆ–ær6ÇG2#¥×2æ'¢‡Bæ†57FGW2‚'""“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R%vVF†W"&ÆÂ# ¦6öç7B#×æ†5vVF†W"‚%7G&öærv–æG2"’Å#Öæ†4&–Æ—G’‚$ÖVv6öÂ"“µ×2æ'¢‡çvVF†W"bb'ÇÅ#ó#£’Çæ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"Â%&–â"Â$†Vg’&–â"’bfæ†4—FVÒ‚%WF–Æ—G’VÖ'&VÆÆ"’bb"bb…×2æ'’À¤æÖ÷fT%Õ¶'&V³¶66R%FW'&–âVÇ6R#¥×2æ'¢…2†Ç’bgçFW'&–ãó#£’ÄæÖ÷fT%Õ¶'&V³¶66R%&—6–ærföÇFvR#¥×2æ'¢…2‡BÇ’bgæ†5FW'&–â‚$VÆV7G&–2"“ó#£’ÄæÖ÷fT%Õ¶'&V³¶66R%7–&ÆFR# ¥×2æ'¢‡æ†5FW'&–â‚$VÆV7G&–2"“óãS£’Çæ†5FW'&–â‚$VÆV7G&–2"’bb„æÖ÷fT%ÕÄçFW'&–ã×çFW'&–â“¶'&V³¶66R$fÆ–ær#¥ÖgVæ7F–öâ†RÆÓ’—°§&WGW&âSò$&–rçVvvWB#ÓÓÖRbfÃÓsó3¥²$&–rçVvvWB"Â$—&öâ&ÆÂ"Â%E#C2"Â%E#s%Òæ–æ6ÇVFW2†R“ó3¦âæ†2†R“óƒS¥²%E#2"Â%E#b"Â%E#’"Â%E#R"Â%E#ƒ’%Òæ–æ6ÇVFW2†R“ó¦Âæ†2†R“ó¥²%E#3b"Â%E#s‚"Â%E#ƒ"Â%E#“B%Òæ–æ6ÇVFW2†R“ó“S¦Ræ–æ6ÇVFW2‚%ÆFR"—ÇÆòæ†2†R“ó“¦‚æ†2†R“óƒS¦2æ†2†R“óƒ§’æ†2†R“ós¦Bæ†2†R“óc¥²$V¦V7B6²"Â%6†'&V²"Â$GV&–÷W2F—62%Òæ–æ6ÇVFW2†R“óS¥²$–7’&ö6²"Â$Wf–öÆ—FR"Â$ÇV6·’Væ6‚%Òæ–æ6ÇVFW2†R“óC§Ræ†2†R“ó3¥²%E#ƒ""Â%&WGG’fVF†W"%Òæ–æ6ÇVFW2†R“ó#¦Ræ–æ6ÇVFW2‚$&W''’"—ÇÆÒæ†2†R“ó££ §Ò†æ—FVÒÆRæçVÒ’ÄæÖ÷fT%ÕÄæGF6¶W$—FVÓÖæ—FVÓ¶'&V³¶66R$G&vöâVæW&w’#¦66R$W'WF–öâ#¦66R%vFW"7÷WB#¥ÔÖF‚æÖ‚ƒÄÖF‚æfÆö÷"ƒS¦æ7W$…‚’öæÖ„…‚’’’ÄæÖ÷fT%Õ¶'&V³¶66R$fÆ–Â# ¦66R%&WfW'6Â#¦6öç7BsÔÖF‚æfÆö÷"ƒC‚¦æ7W$…‚’öæÖ„…‚’“µ×sÃÓó#§sÃÓCóS§sÃÓ“ó§sÃÓcóƒ§sÃÓ3#óC£#ÄæÖ÷fT%Õ¶'&V³¶66R$æGW&Âv–gB#¦æ—FVÓòæVæG5v—F‚‚$&W''’"“ò…Ö"†RÆæ—FVÒ’çÀ¤æGF6¶W$—FVÓÖæ—FVÒÄæÖ÷fT%×2æ'“¥×2æ'¶'&V³¶66R$æGW&R÷vW"#¦–b‡2æ6FVv÷'“Ò%7V6–Â"Ç2ç6V6öæF&–W3ÒÆæ†4&–Æ—G’‚%&æ·7FW""’bgBçG—W2æ–æ6ÇVFW2‚$F&²"’—µÓÄæÖ÷fTæÖSÒ$æGW&R÷vW""À¤æGF6¶W$&–Æ—G“Ò%&æ·7FW"#¶'&V·×7v—F6‚‡çFW'&–â—¶66R$VÆV7G&–2#¥Ó“ÄæÖ÷fTæÖSÒ%F‡VæFW&&öÇB#¶'&V³¶66R$w&77’#¥Ó“ÄæÖ÷fTæÖSÒ$VæW&w’&ÆÂ#¶'&V³¶66R$Ö—7G’#¥Ó“RÄæÖ÷fTæÖSÒ$Öööæ&Æ7B#¶'&V°£¶66R%7–6†–2#¦æ†4&–Æ—G’‚%&æ·7FW""’be2‡BÇ“ò…ÓÄæGF6¶W$&–Æ—G“Ò%&æ·7FW""“¢…Ó“ÄæÖ÷fTæÖSÒ%7–6†–2"“¶'&V³¶FVfVÇC¥ÓƒÄæÖ÷fTæÖSÒ%G&’GF6²'Ö'&V³¶66R%vFW"6‡W&–¶Vâ# ¥ÖææÖVB‚$w&Væ–æ¦Ô6‚"’bfæ†4&–Æ—G’‚$&GFÆR&öæB"“ó#£RÄæÖ÷fT%Õ¶'&V³¶66R%G&—ÆR†VÂ#¥Ó#¦rÄæÖ÷fT%Ó#ÓÓ×2æ†—G3óc£3ÓÓ×2æ†—G3ó#£#¶'&V³¶66R%G&—ÆR¶–6²#¥Ó¦rÀ¤æÖ÷fT%Ó#ÓÓ×2æ†—G3ó3£3ÓÓ×2æ†—G3óc£¶'&V³¶66R$7'W6‚w&—#¦66R%w&–ær÷WB#¥Ó¤ÖF‚æfÆö÷"ƒC“b§Bæ7W$…‚’÷BæÖ„…‚’’ÅÔÖF‚æfÆö÷"„ÖF‚æfÆö÷"‚ƒ#¥³#C‚Ó’óC“b’ó—ÇÃÄæÖ÷fT%Õ¶'&V°£¶66R$†&B&W72#¥Ó¤ÖF‚æfÆö÷"ƒC“b§Bæ7W$…‚’÷BæÖ„…‚’’ÅÔÖF‚æfÆö÷"„ÖF‚æfÆö÷"‚ƒ¥³#C‚Ó’óC“b’ó—ÇÃÄæÖ÷fT%Õ¶'&V³¶66R%FW&&Æ7B#¥Ò%7FVÆÆ"#ÓÓÖçFW&G—Só£ƒÄæÖ÷fT%Õ¶'&V°£¶FVfVÇC¥×2æ'Ö–bƒÓÓÕ—&WGW&â £²‡2ææÖVB‚$'&V¶æV6²&Æ—G¢"Â$&ÆööÒFööÒ"Â$–æfW&æò÷fW&G&—fR"Â$‡–G&òf÷'FW‚"Â$v–vföÇB†fö2"Â%7V'¦W&ò6ÆÖÖW""Â%7WW'6öæ–26·—7G&–¶R"Â%6fvR7–âÔ÷WB"Â$6–BF÷vç÷W""Â%FV7Föæ–2&vR"Â$6öçF–æVçFÂ7'W6‚"Â$ÆÂÔ÷WBVÖÖVÆ–ær"Â%6†GFW&VB7–6†R"Â$æWfW"ÔVæF–æræ–v‡FÖ&R"Â$FWf7FF–ærG&¶R"Â$&Æ6²†öÆRV6Æ—6R"Â$6÷&·67&Wr7&6‚"Â%Gv–æ¶ÆRF6¶ÆR"—ÇÇ2æ—4Ö‚’bb„æÖ÷fT%×2æ'£¶6öç7B#ÖgVæ7F–öâ†RÆÇBÇ2ÆâÆÂÆòÆ‚Æ2Ç’—¶6öç7BCÕµÒÇS×Bæ—FVÒbb""Ó×Bæ—FVÓ÷Bæ—FVÓ§BæF—6&ÆVD—FVÐ£¶ÆWBÓÒWÇÄR‡BÆâ’bb$&ö÷7FW"VæW&w’#ÓÓ×WÇÇBææÖVB‚$F–ÆvÔ÷&–v–â"’bb$FÖçB7'—7FÂ#ÓÓ×WÇÇBææÖVB‚%Æ¶–Ô÷&–v–â"’bb$ÇW7G&÷W2vÆö&R#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚$v—&F–æÔ÷&–v–â"’bgRæ–æ6ÇVFW2‚$w&—6V÷W2"—ÇÇBææÖRæ–æ6ÇVFW2‚$&6WW2"’bgRæ–æ6ÇVFW2‚%ÆFR"—ÇÇBææÖRæ–æ6ÇVFW2‚$vVæW6V7B"’bgRæ–æ6ÇVFW2‚$G&—fR"—ÇÇBææÖVB‚$w&÷VFöâ"Â$w&÷VFöâÕ&–ÖÂ"’bb%&VB÷&"#ÓÓ×WÇÇBææÖVB‚$·–öw&R"Â$·–öw&RÕ&–ÖÂ"’bb$&ÇVR÷&"#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚%6–ÇfÆÇ’"’bgRæ–æ6ÇVFW2‚$ÖVÖ÷'’"—ÇÇRæ–æ6ÇVFW2‚"¢"—ÇÇBææÖRæ–æ6ÇVFW2‚%¦6–â"’bb%'W7FVB7v÷&B#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚%¦Ö¦VçF"’bb%'W7FVB6†–VÆB#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚$övW'öâÔ6÷&æW'7FöæR"’bb$6÷&æW'7FöæRÖ6²#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚$övW'öâÔ†V'F†fÆÖR"’bb$†V'F†fÆÖRÖ6²#ÓÓ×WÇÇBææÖRæ–æ6ÇVFW2‚$övW'öâÕvVÆÇ7&–ær"’bb%vVÆÇ7&–ærÖ6²#ÓÓ×WÇÇBææÖVB‚%fVæöÖ–6öâÔW–ÆöwVR"’bb%f–ÆRf–Â#ÓÓ×P£¶–b‚ÒbgR—¶6öç7BÖRæ—FV×2ævWB†’‡R’“¶ÓÒ‚òæÖVv7FöæWÇÂæÖVv7FöæU·BææÖUÒbbö&¦V7BçfÇVW2†æÖVv7FöæR’æ–æ6ÇVFW2‡BææÖR’—Ö–b‚Òbg“ãbbBæ†4&–Æ—G’‚%7F–6·’†öÆB"’bb†ÓÒ’À§2ææÖVB‚$f6FR"’bfæ†57FGW2‚&'&â"Â'""Â'6â"Â'F÷‚"—ÇÇ2ææÖVB‚$'&–æR"’bgBæ7W$…‚“Ã×BæÖ„…‚’ó'ÇÇ2ææÖVB‚%fVæ÷6†ö6²"’bgBæ†57FGW2‚'6â"Â'F÷‚"—ÇÇ2ææÖVB‚$Æ6‚÷WB"’bg¢†RÆæ&ö÷7G2“Ã–BçW6‚ƒƒ“"’À¦ÂæÖ÷fT%Ó"¦ó¶VÇ6R–b‡2ææÖVB‚$W‡æF–ærf÷&6R"’be2†Æâ’bfâæ†5FW'&–â‚%7–6†–2"’—2çF&vWCÒ&ÆÄF¦6VçDföW2"ÆBçW6‚ƒcCB’À¦ÂæÖ÷fT%ÓãR¦ó¶VÇ6R–b‡2ææÖVB‚$¶æö6²öfb"’bb×ÇÇ2ææÖVB‚$Ö—7G’W‡Æ÷6–öâ"’be2†Æâ’bfâæ†5FW'&–â‚$Ö—7G’"—ÇÇ2ææÖVB‚$w&bÆR"’bfâæ—4w&f—G’–BçW6‚ƒcCB’À¦ÂæÖ÷fT%ÓãR¦ó¶VÇ6R–b‡2ææÖVB‚%6öÆ"&VÒ"Â%6öÆ"&ÆFR"’bfâæ†5vVF†W"‚%&–â"Â$†Vg’&–â"Â%6æB"Â$†–Â"Â%6æ÷r"’–BçW6‚ƒ#C‚’ÆÂæÖ÷fT%Öòó"À¦ÂçvVF†W#ÖâçvVF†W#¶VÇ6R–b‡2ææÖVB‚$6öÆÆ—6–öâ6÷W'6R"Â$VÆV7G&òG&–gB"’—°¦6öç7B“Öæ†4&–Æ—G’‚%67&’"—ÇÆæ†4&–Æ—G’‚$Ö–æBw2W–R"—ÇÆâæFVfVæFW%6–FRæ—4f÷&W6–v‡BÇ#×Bæ†4—FVÒ‚%&–ærF&vWB"’bbBæ†4&–Æ—G’‚$¶ÇWG¢"’Æƒ×BçFW&G—Rbb%7FVÆÆ""Ó×BçFW&G—Sõ·BçFW&G—UÓ§BçG—W0£µB†RÇ2Æ…³ÒÆ’Æâæ—4w&f—G’Ç"’¢†…³ÓõB†RÇ2Æ…³ÒÆ’Æâæ—4w&f—G’Ç"“£“ãÓ"bb†BçW6‚ƒSCc’ÆÂæÖ÷fT%Öò¢ƒSCcóC“b’—ÖâæGF6¶W%6–FRæ—4†VÇ–æt†æBbb†BçW6‚ƒcCB’ÆÂæ—4†VÇ–æt†æCÒ“¶6öç7B#ÖRæçVÓãsóS3#S£cC@£µ2†Æâ’bb†âæ†5FW'&–â‚$VÆV7G&–2"’bg2æ†5G—R‚$VÆV7G&–2"—ÇÆâæ†5FW'&–â‚$w&77’"’bg2æ†5G—R‚$w&72"—ÇÆâæ†5FW'&–â‚%7–6†–2"’bg2æ†5G—R‚%7–6†–2"’’bb†BçW6‚†"’ÆÂçFW'&–ãÖâçFW'&–â’À¥2‡BÆâ’bb†âæ†5FW'&–â‚$Ö—7G’"’bg2æ†5G—R‚$G&vöâ"—ÇÆâæ†5FW'&–â‚$w&77’"’bg2ææÖVB‚$'VÆÆF÷¦R"Â$V'F‡V¶R"’’bb†BçW6‚ƒ#C‚’ÆÂçFW'&–ãÖâçFW'&–â’À¢†æ†4&–Æ—G’‚%FV6†æ–6–â"’bfóÃÓcÇÆæ†4&–Æ—G’‚$fÆ&R&ö÷7B"’bfæ†57FGW2‚&'&â"’bb%7V6–Â#ÓÓ×2æ6FVv÷'—ÇÆæ†4&–Æ—G’‚%F÷†–2&ö÷7B"’bfæ†57FGW2‚'6â"Â'F÷‚"’bb%‡—6–6Â#ÓÓ×2æ6FVv÷'—ÇÆæ†4&–Æ—G’‚$ÖVvÆVæ6†W""’bg2æfÆw2çVÇ6WÇÆæ†4&–Æ—G’‚%7G&öær¦r"’bg2æfÆw2æ&—FWÇÆæ†4&–Æ—G’‚%7FVVÇ’7—&—B"’bg2æ†5G—R‚%7FVVÂ"—ÇÆæ†4&–Æ—G’‚%6†'æW72"’bg2æfÆw2ç6Æ–6–ær’bb†BçW6‚ƒcCB’À¦ÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’’ÆâæGF6¶W%6–FRæ—46†&vRbg2æ†5G—R‚$VÆV7G&–2"’bb†BçW6‚ƒƒ“"’ÆÂæ—46†&vSÒ£¶6öç7BÖG·2çG—WÒW&ÆcÖæ†4&–Æ—G’‡’Ä×Bæ†4&–Æ—G’‡’ÆsÖæ†4&–Æ—G’‚$W&'&V²"—ÇÇBæ†4&–Æ—G’‚$W&'&V²"’Æ³Öâæ—4W&'&V²ÅÖâæ—4f—'”W&bb$f—'’#ÓÓ×2çG—RÄ#Öâæ—4F&´W&bb$F&²#ÓÓ×2çG—P£¶–b‚†gÇÄÇÅÇÄ"’bb†·ÇÆsò†BçW6‚ƒ3s"’ÆÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’ÆÂæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“¢†BçW6‚ƒSCC‚’Æbbb†ÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’’Äbb†ÂæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’’’À¢†æ†4&–Æ—G’‚%6†VW"f÷&6R"’bb‡2ç6V6öæF&–W7ÇÇ2ææÖVB‚$VÆV7G&ò6†÷B"Â$÷&FW"W"’’bb2æ—4Ö‡ÇÆæ†4&–Æ—G’‚%6æBf÷&6R"’bfâæ†5vVF†W"‚%6æB"’bg2æ†5G—R‚%&ö6²"Â$w&÷VæB"Â%7FVVÂ"—ÇÆæ†4&–Æ—G’‚$æÇ—F–2"’bb‚&f—'7B"ÓÖ7ÇÂ&÷WB#ÓÓÖâæFVfVæFW%6–FRæ—57v—F6†–æwÇÆæ&–Æ—G”öâ—ÇÆæ†4&–Æ—G’‚%F÷Vv‚6Æw2"’bg2æfÆw2æ6öçF7GÇÆæ†4&–Æ—G’‚%Væ²&ö6²"’bg2æfÆw2ç6÷VæB’bb†BçW6‚ƒS3#R’À¦ÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’’ÆâæGF6¶W%6–FRæ—4&GFW'’bb%7V6–Â#ÓÓ×2æ6FVv÷'’bb†BçW6‚ƒS3#R’ÆÂæ—4&GFW'“Ò’ÆâæGF6¶W%6–FRæ—5÷vW%7÷Bbb†BçW6‚ƒS3#R’ÆÂæ—5÷vW%7÷CÒ’À¦æ†4&–Æ—G’‚%&—fÇ'’"’bb¶ævVæFW"ÇBævVæFW%Òæ–æ6ÇVFW2‚$â"’bb†ævVæFW#ÓÓ×BævVæFW#ò†BçW6‚ƒS#’ÆÂç&—fÇ'“Ò&'VffVB"“¢†BçW6‚ƒ3s"’ÆÂç&—fÇ'“Ò&æW&fVB"’ÆÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’’À¢2æ—4Ö‚bf‚bfBçW6‚ƒC“R’Â†æ†4&–Æ—G’‚%&V6¶ÆW72"’bb‡2ç&V6ö–ÇÇÇ2æ†47&6„FÖvR—ÇÆæ†4&–Æ—G’‚$—&öâf—7B"’bg2æfÆw2çVæ6‚’bb†BçW6‚ƒC“R’ÆÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’’À¦RæçVÓÃÓ‚bgBæ†4&–Æ—G’‚$†VG&ööb"’bg2æ†5G—R‚$f—&R"“ò†BçW6‚ƒ#C‚’ÆÂæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“§Bæ†4&–Æ—G’‚$G'’6¶–â"’bg2æ†5G—R‚$f—&R"’bb†BçW6‚ƒS#’ÆÂæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’À¦æ†4&–Æ—G’‚%7W&VÖR÷fW&Æ÷&B"’bfæÆÆ–W4f–çFVB—¶6öç7BSÕ³C“bÃCSbÃC“RÃS3#RÃSs3BÃcCEÓ¶BçW6‚†U´ÖF‚æÖ–âƒRÆæÆÆ–W4f–çFVB•Ò’ÆÂæGF6¶W$&–Æ—G“Öæ&–Æ—G’ÆÂæÆÆ–W4f–çFVCÖæÆÆ–W4f–çFVGÐ§&WGW&âæ†4—FVÒ†G·2çG—WÒvVÖ“ò†BçW6‚ƒS3#R’À¦ÂæGF6¶W$—FVÓÖæ—FVÒ“¢†æ†4—FVÒ‚$FÖçB7'—7FÂ"’bfææÖVB‚$F–ÆvÔ÷&–v–â"—ÇÆæ†4—FVÒ‚$FÖçB÷&""’bfææÖVB‚$F–Æv"’’bg2æ†5G—R‚%7FVVÂ"Â$G&vöâ"—ÇÂ†æ†4—FVÒ‚$ÇW7G&÷W2÷&""’bfææÖVB‚%Æ¶–"—ÇÆæ†4—FVÒ‚$ÇW7G&÷W2vÆö&R"’bfææÖVB‚%Æ¶–Ô÷&–v–â"’’bg2æ†5G—R‚%vFW""Â$G&vöâ"—ÇÂ†æ†4—FVÒ‚$w&—6V÷W2÷&""—ÇÆæ†4—FVÒ‚$w&—6V÷W26÷&R"’’bb†ææÖVB‚$v—&F–æÔ÷&–v–â"—ÇÆææÖVB‚$v—&F–æ"’’bg2æ†5G—R‚$v†÷7B"Â$G&vöâ"—ÇÆæ†4—FVÒ‚%f–ÆRf–Â"’bfææÖVB‚%fVæöÖ–6öâÔW–ÆöwVR"’bg2æ†5G—R‚%ö—6öâ"Â$fÇ––ær"—ÇÆæ†4—FVÒ‚%6÷VÂFWr"’bfææÖVB‚$ÆF–÷2"Â$ÆF–2"Â$ÆF–÷2ÔÖVv"Â$ÆF–2ÔÖVv"’bg2æ†5G—R‚%7–6†–2"Â$G&vöâ"—ÇÆæ—FVÒbg2æ†5G—R‡"†æ—FVÒ’—ÇÆææÖRæ–æ6ÇVFW2‚$övW'öâÔ6÷&æW'7FöæR"’bfæ†4—FVÒ‚$6÷&æW'7FöæRÖ6²"—ÇÆææÖRæ–æ6ÇVFW2‚$övW'öâÔ†V'F†fÆÖR"’bfæ†4—FVÒ‚$†V'F†fÆÖRÖ6²"—ÇÆææÖRæ–æ6ÇVFW2‚$övW'öâÕvVÆÇ7&–ær"’bfæ†4—FVÒ‚%vVÆÇ7&–ærÖ6²"“ò†BçW6‚ƒC“R’À¦ÂæGF6¶W$—FVÓÖæ—FVÒ“¦æ†4—FVÒ‚$×W66ÆR&æB"’bb%‡—6–6Â#ÓÓ×2æ6FVv÷'—ÇÆæ†4—FVÒ‚%v—6RvÆ76W2"’bb%7V6–Â#ÓÓ×2æ6FVv÷'“ò†BçW6‚ƒCSR’À¦ÂæGF6¶W$—FVÓÖæ—FVÒ“¦æ†4—FVÒ‚%Væ6†–ærvÆ÷fR"’bg2æfÆw2çVæ6‚bfBçW6‚ƒCSb’ÆGÒ†RÆÇBÇ2ÇÄÅÆbÆ²Ær“·&WGW&âÖ¢„ÖF‚æÖ‚ƒÅ¢…¤ò„"ÃCÃ#“sS"’óC“b’’’À¦çFW&G—Rbb‡2çG—SÓÓÖçFW&G—Rbfæ†5G—R†çFW&G—R—ÇÂ%7FVÆÆ"#ÓÓÖçFW&G—Rbg2æ—57FVÆÆ$f—'7EW6R’bcÓÓ×2æ†—G2bb2æ×VÇF–67W&7’bg2ç&–÷&—G“ÃÓbg2æ'ãbb2ææÖVB‚$G&vöâVæW&w’"Â$W'WF–öâ"Â%vFW"7÷WB"’beÃcbfRæçVÓãÓ’bb…ÓcÀ¤æÖ÷fT%Óc’ÅÖgVæ7F–öâ¢†RÆÇBÆ’Ç2Ç"ÆãÒ—¶ÆWBÃ¶6öç7BóÖ’ææÖVB‚$f÷VÂÆ’"“÷C¦ÆƒÖ’ææÖVB‚$&öG’&W72"“÷2æ—5vöæFW%&ööÓò'7B#¢&FVb#¢%7V6–Â#ÓÓÖ’æ6FVv÷'“ò'7#¢&F² £·"æGF6´Ug3Ö’ææÖVB‚$f÷VÂÆ’"“ô²†RÆòÆ‚Ç2æFVfVæFW%6–FRæ—5÷vW%G&–6²“¤²†RÆòÆ‚Ç2æGF6¶W%6–FRæ—5÷vW%G&–6²Ç2æ—5vöæFW%&ööÒ’À§2æGF6¶W%6–FRæ—5÷vW%G&–6²bb‚%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bb’ææÖVB‚$f÷VÂÆ’"—ÇÆ’ææÖVB‚$&öG’&W72"’’bb‡"æ—5÷vW%G&–6´GF6¶W#Ò“¶6öç7B3Öòæ&ö÷7G5¶…Ð£³ÓÓÖ7ÇÆâbf3ÃöÃÖòç&u7FG5¶…Ó§Bæ†4&–Æ—G’‚%Væv&R"“ò†ÃÖòç&u7FG5¶…ÒÇ"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“¢†ÃÖb†òç&u7FG5¶…ÒÆ2’Ç"æGF6´&ö÷7CÖ2’À¦æ†4&–Æ—G’‚$‡W7FÆR"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bb†ÃÕ¢ƒ2¦Âó"’Ç"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¶6öç7B“ÖgVæ7F–öâ†RÆÇBÆ’Ç2Ç"—¶6öç7BãÕµÐ£¶æ†4&–Æ—G’‚%6Æ÷r7F'B"’bfæ&–Æ—G”öâbb‚%‡—6–6Â#ÓÓÖ’æ6FVv÷'—ÇÂ%7V6–Â#ÓÓÖ’æ6FVv÷'’bf’æ—5¢—ÇÆæ†4&–Æ—G’‚$FVfVF—7B"’bfæ7W$…‚“ÃÖæÖ„…‚’ó#ò†âçW6‚ƒ#C‚’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦æ†4&–Æ—G’‚%6öÆ"÷vW""’bg2æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'—ÇÆææÖVB‚$6†W'&–Ò"’bfæ†4&–Æ—G’‚$fÆ÷vW"v–gB"’bg2æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'“ò†âçW6‚ƒcCB’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’À§"çvVF†W#×2çvVF†W"“¦æ†4&–Æ—G’‚$v÷&–ÆÆF7F–72"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bbæ—4G–æÖ†VGÇÆæ†4&–Æ—G’‚$wWG2"’bfç7FGW2bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'—ÇÆæ7W$…‚“ÃÖæÖ„…‚’ó2bb†æ†4&–Æ—G’‚$÷fW&w&÷r"’bf’æ†5G—R‚$w&72"—ÇÆæ†4&–Æ—G’‚$&Æ¦R"’bf’æ†5G—R‚$f—&R"—ÇÆæ†4&–Æ—G’‚%F÷'&VçB"’bf’æ†5G—R‚%vFW""—ÇÆæ†4&–Æ—G’‚%7v&Ò"’bf’æ†5G—R‚$'Vr"’—ÇÂ%7V6–Â#ÓÓÖ’æ6FVv÷'’bfæ&–Æ—G”öâbfæ†4&–Æ—G’‚%ÇW2"Â$Ö–çW2"“ò†âçW6‚ƒcCB’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦æ†4&–Æ—G’‚$fÆ6‚f—&R"’bfæ&–Æ—G”öâbf’æ†5G—R‚$f—&R"“ò†âçW6‚ƒcCB’À§"æGF6¶W$&–Æ—G“Ò$fÆ6‚f—&R"“¦æ†4&–Æ—G’‚%7FVVÇv÷&¶W""’bf’æ†5G—R‚%7FVVÂ"—ÇÆæ†4&–Æ—G’‚$G&vöâw2Ör"’bf’æ†5G—R‚$G&vöâ"—ÇÆæ†4&–Æ—G’‚%&ö6·’–ÆöB"’bf’æ†5G—R‚%&ö6²"—ÇÆæ†4&–Æ—G’‚$f—&RÖæR"’bf’æ†5G—R‚$f—&R"“ò†âçW6‚ƒcCB’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦æ†4&–Æ—G’‚%G&ç6—7F÷""’bf’æ†5G—R‚$VÆV7G&–2"“ò†âçW6‚†RæçVÓãÓ“óS3#S£cCB’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¢†æ†4&–Æ—G’‚%7F¶V÷WB"’bfæ&–Æ—G”öçÇÆæ†4&–Æ—G’‚%vFW"'V&&ÆR"’bf’æ†5G—R‚%vFW""—ÇÆæ†4&–Æ—G’‚$‡VvR÷vW""Â%W&R÷vW""’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’’bb†âçW6‚ƒƒ“"’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’’Ç2æGF6¶W%6–FRæ—4fÆ÷vW$v–gBbbæ†4&–Æ—G’‚$fÆ÷vW"v–gB"’bg2æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bb†âçW6‚ƒcCB’Ç"çvVF†W#×2çvVF†W"À§"æ—4fÆ÷vW$v–gDGF6¶W#Ò’Ç2æGF6¶W%6–FRæ—57FVVÇ•7—&—Bbf’æ†5G—R‚%7FVVÂ"’bb†âçW6‚ƒcCB’Ç"æ—57FVVÇ•7—&—DGF6¶W#Ò’À¢‡Bæ†4&–Æ—G’‚%F†–6²fB"’bf’æ†5G—R‚$f—&R"Â$–6R"—ÇÇBæ†4&–Æ—G’‚%vFW"'V&&ÆR"’bf’æ†5G—R‚$f—&R"—ÇÇBæ†4&–Æ—G’‚%W&–g––ær6ÇB"’bf’æ†5G—R‚$v†÷7B"’’bb†âçW6‚ƒ#C‚’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’À¦RæçVÓãÓ’bgBæ†4&–Æ—G’‚$†VG&ööb"’bf’æ†5G—R‚$f—&R"’bb†âçW6‚ƒ#C‚’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’£¶6öç7BÃÒ‡Bæ†4&–Æ—G’‚%F&ÆWG2öb'V–â"—ÇÇ2æ—5F&ÆWG4öe'V–â’bbæ†4&–Æ—G’‚%F&ÆWG2öb'V–â"’ÆóÒ‡Bæ†4&–Æ—G’‚%fW76VÂöb'V–â"—ÇÇ2æ—5fW76VÄöe'V–â’bbæ†4&–Æ—G’‚%fW76VÂöb'V–â"£·&WGW&â†Âbb%‡—6–6Â#ÓÓÖ’æ6FVv÷'—ÇÆòbb%7V6–Â#ÓÓÖ’æ6FVv÷'’’bb‡Bæ†4&–Æ—G’‚%F&ÆWG2öb'V–â"—ÇÇBæ†4&–Æ—G’‚%fW76VÂöb'V–â"“÷"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G“§%²%7V6–Â#ÓÓÖ’æ6FVv÷'“ò&—5fW76VÄöe'V–â#¢&—5F&ÆWG4öe'V–â%ÓÒÀ¦âçW6‚ƒ3s"’’ÄR†Ç2’bb‚%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bb&F²#ÓÓ×‚†—ÇÂ%7V6–Â#ÓÓÖ’æ6FVv÷'’bb'7#ÓÓ×‚†’’bb†âçW6‚ƒS3#R’Ç"æGF6¶W$&–Æ—G“Öæ&–Æ—G’’À¢†æ†4&–Æ—G’‚$†G&öâVæv–æR"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'’bg2æ†5FW'&–â‚$VÆV7G&–2"—ÇÆæ†4&–Æ—G’‚$÷&–6†Æ7VÒVÇ6R"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'’bg2æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bbæ†4—FVÒ‚%WF–Æ—G’VÖ'&VÆÆ"’’bb†âçW6‚ƒSCc’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’’À¦æ†4—FVÒ‚%F†–6²6ÇV""’bfææÖVB‚$7V&öæR"Â$Ö&÷v²"Â$Ö&÷v²ÔÆöÆ"Â$Ö&÷v²ÔÆöÆÕF÷FVÒ"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'—ÇÆæ†4—FVÒ‚$FVW6VFö÷F‚"’bfææÖVB‚$6Æ×W&Â"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'—ÇÆæ†4—FVÒ‚$Æ–v‡B&ÆÂ"’bfææÖRæ–æ6ÇVFW2‚%–¶6‡R"’bb’æ—5£ò†âçW6‚ƒƒ“"’À§"æGF6¶W$—FVÓÖæ—FVÒ“¦’æ—5§ÇÆ’æ—4Ö‡ÇÂ†æ†4—FVÒ‚$6†ö–6R&æB"’bb%‡—6–6Â#ÓÓÖ’æ6FVv÷'—ÇÆæ†4—FVÒ‚$6†ö–6R7V72"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'’—ÇÂ†âçW6‚ƒcCB’Ç"æGF6¶W$—FVÓÖæ—FVÒ’ÆçÒ†RÆÇBÆ’Ç2Ç"£·&WGW&âÃÖ¢„ÖF‚æÖ‚ƒÅ¢†Â¤ò‡’ÃCÃ3s"’óC“b’’’ÆÇÖgVæ7F–öâ†RÆÇBÇ2Ç"ÆâÆÃÒ—¶ÆWBó¶6öç7BƒÒ&FVb#ÓÓ×2æ÷fW'&–FTFVfVç6—fU7FGÇÂ%‡—6–6Â#ÓÓ×2æ6FVv÷'’Æ3Öƒò&FVb#¢'7B £¶âæFVfVç6TUg3Ô²†RÇBÆ2Ç"æFVfVæFW%6–FRæ—5÷vW%G&–6²Ç"æ—5vöæFW%&ööÒ’Ç"æFVfVæFW%6–FRæ—5÷vW%G&–6²bg"æ—5vöæFW%&ööÒÓÖ‚bb†âæ—5÷vW%G&–6´FVfVæFW#Ò“¶6öç7B“×Bæ&ö÷7G5¶5Ð£³ÓÓ×—ÇÆÂbg“ãÇÇ2æ–væ÷&TFVfVç6—fSöó×Bç&u7FG5¶5Ó¦æ†4&–Æ—G’‚%Væv&R"—ÇÂ$æ–†–ÂÆ–v‡B#ÓÓ×2ææÖSò†ó×Bç&u7FG5¶5ÒÆâæGF6¶W$&–Æ—G“Öæ&–Æ—G’“¢†óÖb‡Bç&u7FG5¶5ÒÇ’’ÆâæFVfVç6T&ö÷7C×’’À§"æ†5vVF†W"‚%6æB"’bgBæ†5G—R‚%&ö6²"’bb‚bb†óÕ¢ƒ2¦òó"’ÆâçvVF†W#×"çvVF†W"’Ç"æ†5vVF†W"‚%6æ÷r"’bgBæ†5G—R‚$–6R"’bf‚bb†óÕ¢ƒ2¦òó"’ÆâçvVF†W#×"çvVF†W"“¶6öç7BCÖgVæ7F–öâ†RÆÇBÇ2Ç"ÆâÆÃÒÆóÒ—°¦6öç7BƒÕµÓ·Bæ†4&–Æ—G’‚$Ö'fVÂ66ÆR"’bgBç7FGW2bfóò†‚çW6‚ƒcCB’ÆâæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“§BææÖVB‚$6†W'&–Ò"’bgBæ†4&–Æ—G’‚$fÆ÷vW"v–gB"’bg"æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bbóò†‚çW6‚ƒcCB’À¦âæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’ÆâçvVF†W#×"çvVF†W"“§"æFVfVæFW%6–FRæ—4fÆ÷vW$v–gBbg"æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bbóò†‚çW6‚ƒcCB’ÆâçvVF†W#×"çvVF†W"À¦âæ—4fÆ÷vW$v–gDFVfVæFW#Ò“§Bæ†4&–Æ—G’‚$w&72VÇB"’bg"æ†5FW'&–â‚$w&77’"’bfóò†‚çW6‚ƒcCB’ÆâæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’“§Bæ†4&–Æ—G’‚$gW"6öB"’bfòbb†‚çW6‚ƒƒ“"’ÆâæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’£¶6öç7B3Ò†æ†4&–Æ—G’‚%7v÷&Böb'V–â"—ÇÇ"æ—57v÷&Döe'V–â’bbBæ†4&–Æ—G’‚%7v÷&Böb'V–â"’Ç“Ò†æ†4&–Æ—G’‚$&VG2öb'V–â"—ÇÇ"æ—4&VG4öe'V–â’bbBæ†4&–Æ—G’‚$&VG2öb'V–â"£·&WGW&â†2bf÷ÇÇ’bbò’bb†æ†4&–Æ—G’‚%7v÷&Böb'V–â"—ÇÆæ†4&–Æ—G’‚$&VG2öb'V–â"“öâæGF6¶W$&–Æ—G“Öæ&–Æ—G“¦å¶óò&—57v÷&Döe'V–â#¢&—4&VG4öe'V–â%ÓÒÆ‚çW6‚ƒ3s"’’À¤R‡BÇ"’bb†òbb&FVb#ÓÓ×‚‡B—ÇÂòbb'7B#ÓÓ×‚‡B’’bb†âæFVfVæFW$&–Æ—G“×Bæ&–Æ—G’Æ‚çW6‚ƒS3#B’’À§Bæ†4—FVÒ‚$Wf–öÆ—FR"’bb‚$F—Æ–â#ÓÓ×BææÖWÇÆRç7V6–W2ævWB†’‡BææÖR’“òææfR—ÇÂòbgBæ†4—FVÒ‚$76VÇBfW7B"“ò†‚çW6‚ƒcCB’À¦âæFVfVæFW$—FVÓ×Bæ—FVÒ“¢‡Bæ†4—FVÒ‚$ÖWFÂ÷vFW""’bgBææÖVB‚$F—GFò"’bf÷ÇÇBæ†4—FVÒ‚$FVW6V66ÆR"’bgBææÖVB‚$6Æ×W&Â"’bbò’bb†‚çW6‚ƒƒ“"’ÆâæFVfVæFW$—FVÓ×Bæ—FVÒ’Æ‡Ò†RÆÇBÃÇ"ÆâÆÂÆ‚£·&WGW&â¢„ÖF‚æÖ‚ƒÓÓÖóó£Å¢†ò¤ò†BÃCÃ3s"’óC“b’’—ÖgVæ7F–öâ’†RÆÇBÆ’Ç2Ç"ÆâÆÂÆòÆƒÒ—¶ÆWB3ÖgVæ7F–öâ†RÆÇBÆ’—·&WGW&âÓÓÖ“ó#¤ÖF‚æfÆö÷"…„ÖF‚æfÆö÷"……„ÖF‚æfÆö÷"ƒ"¦RóR³"’¦’§B’ö’’óS³"’§Ò†æÆWfVÂÆ’Ç2Ç"“²%6–ævÆW2"ÓÖÂævÖUG—Rbe²&ÆÄF¦6VçB"Â&ÆÄF¦6VçDföW2%Òæ–æ6ÇVFW2†âçF&vWB’bb†3Õ¢…ƒ3s"¦2’óC“b’’Ææ†4&–Æ—G’‚%&VçFÂ&öæB„6†–ÆB’"’bb†3Õ¢…ƒ#B¦2’óC“b’£¶6öç7B“Öæ†4&–Æ—G’‚$ÖVv6öÂ"“·&WGW&â†Âæ†5vVF†W"‚%7Vâ"—ÇÇ’’bfâææÖVB‚$‡–G&ò7FVÒ"’bbæ†4—FVÒ‚%WF–Æ—G’VÖ'&VÆÆ"“ò†3Õ¢…ƒcCB¦2’óC“b’À§“öòæGF6¶W$&–Æ—G“Öæ&–Æ—G“¦òçvVF†W#ÖÂçvVF†W"“§Bæ†4—FVÒ‚%WF–Æ—G’VÖ'&VÆÆ"—ÇÂ‚†Âæ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"—ÇÇ’’bfâæ†5G—R‚$f—&R"—ÇÆÂæ†5vVF†W"‚%&–â"Â$†Vg’&–â"’bb’bfâæ†5G—R‚%vFW""“ò†3Õ¢…ƒcCB¦2’óC“b’À§“öòæGF6¶W$&–Æ—G“Öæ&–Æ—G“¦òçvVF†W#ÖÂçvVF†W"“¢‚†Âæ†5vVF†W"‚%7Vâ"—ÇÇ’’bfâæ†5G—R‚%vFW""—ÇÆÂæ†5vVF†W"‚%&–â"’bfâæ†5G—R‚$f—&R"’’bb†3Õ¢…ƒ#C‚¦2’óC“b’À§“öòæGF6¶W$&–Æ—G“Öæ&–Æ—G“¦òçvVF†W#ÖÂçvVF†W"’’Æ‚bb†3ÔÖF‚æfÆö÷"…ƒãR¦2’’Æòæ—47&—F–6ÃÖ‚’Æ7ÖgVæ7F–öâ‚†RÆÇBÆ’Ç2Ç"ÆãÒÆÂÆóÓ—¶6öç7BƒÕµÐ£¶–b‚2æFVfVæFW%6–FRæ—5&VfÆV7GÇÂ%‡—6–6Â"ÓÖ’æ6FVv÷'—ÇÆçÇÇ2æFVfVæFW%6–FRæ—4W&÷&fV–Ãò2æFVfVæFW%6–FRæ—4Æ–v‡E67&VVçÇÂ%7V6–Â"ÓÖ’æ6FVv÷'—ÇÆçÇÇ2æFVfVæFW%6–FRæ—4W&÷&fV–ÇÇÂ†‚çW6‚‚%6–ævÆW2"Ó×2ævÖUG—Só#s3#£#C‚’À§"æ—4Æ–v‡E67&VVãÒ“¢†‚çW6‚‚%6–ævÆW2"Ó×2ævÖUG—Só#s3#£#C‚’Ç"æ—5&VfÆV7CÒ’Ç2æFVfVæFW%6–FRæ—4W&÷&fV–Âbbâbb†‚çW6‚‚%6–ævÆW2"Ó×2ævÖUG—Só#s3#£#C‚’Ç"æ—4W&÷&fV–ÃÒ’À¦æ†4&–Æ—G’‚$æWW&öf÷&6R"’bfÃãò†‚çW6‚ƒS#’Ç"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦æ†4&–Æ—G’‚%6æ—W""’bfãò†‚çW6‚ƒcCB’Ç"æGF6¶W$&–Æ—G“Öæ&–Æ—G’“¦æ†4&–Æ—G’‚%F–çFVBÆVç2"’bfÃÃbb†‚çW6‚ƒƒ“"’À§"æGF6¶W$&–Æ—G“Öæ&–Æ—G’’ÇBæ—4G–æÖ†VBbf’ææÖVB‚$G–æÖ‚6ææöâ"Â$&V†VÖ÷F‚&ÆFR"Â$&V†VÖ÷F‚&6‚"’bf‚çW6‚ƒƒ“"’À¢Bæ†4&–Æ—G’‚$×VÇF—66ÆR"Â%6†F÷r6†–VÆB"—ÇÇBæ7W$…‚’Ó×BæÖ„…‚—ÇÃÓÖ÷ÇÂ‡2æFVfVæFW%6–FRæ—55'ÇÇ2æFVfVæFW%6–FRç7–¶W2bbBæ†5G—R‚$fÇ––ær"’’bbBæ†4—FVÒ‚$†Vg’ÔGWG’&ö÷G2"—ÇÆæ†4&–Æ—G’‚%&VçFÂ&öæB„6†–ÆB’"—ÇÂ†‚çW6‚ƒ#C‚’À§"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’À¢‚‡Bæ†4&–Æ—G’‚$fÇVfg’"—ÇÇBæ†4&–Æ—G’‚$W&wV&B"’’bf’æfÆw2æ6öçF7Bbbæ†4&–Æ—G’‚$Æöær&V6‚"—ÇÇBæ†4&–Æ—G’‚%Væ²&ö6²"’bf’æfÆw2ç6÷VæGÇÇBæ†4&–Æ—G’‚$–6R66ÆW2"’bb%7V6–Â#ÓÓÖ’æ6FVv÷'’’bb†‚çW6‚ƒ#C‚’À§"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’ÇBæ†4&–Æ—G’‚%6öÆ–B&ö6²"Â$f–ÇFW""Â%&—6Ò&Ö÷""’bfÃãbb†‚çW6‚ƒ3s"’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’Ç2æFVfVæFW%6–FRæ—4g&–VæDwV&Bbb†‚çW6‚ƒ3s"’Ç"æ—4g&–VæDwV&CÒ’À§Bæ†4&–Æ—G’‚$fÇVfg’"’bf’æ†5G—R‚$f—&R"’bb†‚çW6‚ƒƒ“"’Ç"æFVfVæFW$&–Æ—G“×Bæ&–Æ—G’’Ææ†4—FVÒ‚$W‡W'B&VÇB"’bfÃãbb’æ—5¢–‚çW6‚ƒC“R’À§"æGF6¶W$—FVÓÖæ—FVÓ¶VÇ6R–b†æ†4—FVÒ‚$Æ–fR÷&""’–‚çW6‚ƒS3#B’Ç"æGF6¶W$—FVÓÖæ—FVÓ¶VÇ6R–b†æ†4—FVÒ‚$ÖWG&öæöÖR"’bf’çF–ÖW5W6VEv—F„ÖWG&öæöÖSãÓ—¶6öç7BSÔÖF‚æfÆö÷"†’çF–ÖW5W6VEv—F„ÖWG&öæöÖR£¶SÃÓCö‚çW6‚ƒC“b³ƒ’¦R“¦‚çW6‚ƒƒ“"’Ç"æGF6¶W$—FVÓÖæ—FV××&WGW&â’æ†5G—R†gVæ7F–öâ†R—·7v—F6‚†R—¶66R$6†–Æâ&W''’#§&WGW&â$æ÷&ÖÂ#¶66R$ö66&W''’#§&WGW&â$f—&R#¶66R%76†ò&W''’#§&WGW&â%vFW" £¶66R%v6â&W''’#§&WGW&â$VÆV7G&–2#¶66R%&–æFò&W''’#§&WGW&â$w&72#¶66R%–6†R&W''’#§&WGW&â$–6R#¶66R$6†÷ÆR&W''’#§&WGW&â$f–v‡F–ær#¶66R$¶V&–&W''’#§&WGW&â%ö—6öâ#¶66R%6‡V6&W''’#§&WGW&â$w&÷VæB £¶66R$6ö&&W''’#§&WGW&â$fÇ––ær#¶66R%–&W''’#§&WGW&â%7–6†–2#¶66R%Fæv&W''’#§&WGW&â$'Vr#¶66R$6†'F’&W''’#§&WGW&â%&ö6²#¶66R$¶6–"&W''’#§&WGW&â$v†÷7B#¶66R$†&â&W''’#§&WGW&â$G&vöâ £¶66R$6öÆ'W"&W''’#§&WGW&â$F&²#¶66R$&&—&’&W''’#§&WGW&â%7FVVÂ#¶66R%&÷6VÆ’&W''’#§&WGW&â$f—'’#¶FVfVÇC§&WGW&çÐ§Ò‡Bæ—FVÒ’’bb†ÃãÇÆ’æ†5G—R‚$æ÷&ÖÂ"’’bcÓÓÖòbbæ†4&–Æ—G’‚%VææW'fR"Â$2öæR„vÆ7G&–W"’"Â$2öæR…7V7G&–W"’"’bb‡Bæ†4&–Æ—G’‚%&—Vâ"“ö‚çW6‚ƒ#B“¦‚çW6‚ƒ#C‚’Ç"æFVfVæFW$—FVÓ×Bæ—FVÒ’Æ‡Ð§&WGW&âgVæ7F–öâR‡BÆâÆÂÆòÆ‚—¶²†âÆ‚’Æ²†ÂÆ‚’Å†âÆ‚’Å†ÂÆ‚’Ä"†âÆ‚çvVF†W"’Ä"†ÂÆ‚çvVF†W"’Å"†âÆ‚æ—4Öv–5&ööÒ’Å"†ÂÆ‚æ—4Öv–5&ööÒ’Çr†âÆ‚æGF6¶W%6–FRæ—5÷vW%G&–6²Æ‚æ—5vöæFW%&ööÒ’À§r†ÂÆ‚æFVfVæFW%6–FRæ—5÷vW%G&–6²Æ‚æ—5vöæFW%&ööÒ’Ä‚†âÆ‚’Ä‚†ÂÆ‚’Ä’†âÇB’Ä’†ÂÇB’År†âÇB’År†ÂÇB’Ä‡BÆâÆÂÆ‚Â&FVb"Â'7B"Â'7R"’ÄÒ‡BÆâÆÂ’ÄÒ‡BÆÂÆâ’Äb†âÆÂÆ‚æ—5vöæFW%&ööÒ’Äb†ÂÆâÆ‚æ—5vöæFW%&ööÒ’Çb†âÇB’Çb†ÂÇB’À¤r†âÆ‚æGF6¶W%6–FR’Är†ÂÆ‚æFVfVæFW%6–FR’ÆòææÖVB‚$ÖWFV÷"&VÒ"Â$VÆV7G&ò6†÷B"’bb†âæ&ö÷7G2ç7³Öâæ†4&–Æ—G’‚%6–×ÆR"“ó#¦âæ†4&–Æ—G’‚$6öçG&'’"“òÓ£À¦âæ&ö÷7G2ç7ÔÖF‚æÖ–âƒbÄÖF‚æÖ‚‚ÓbÆâæ&ö÷7G2ç7’’’Ä‡BÆâÆÂÆ‚Â&F²"Â'7"’ÄB†âÆ‚æFVfVæFW%6–FR’ÄB†ÂÆ‚æGF6¶W%6–FR“¶6öç7B3×¶GF6¶W$æÖS¦âææÖRÆÖ÷fTæÖS¦òææÖRÆFVfVæFW$æÖS¦ÂææÖRÀ¦—4FVfVæFW$G–æÖ†VC¦Âæ—4G–æÖ†VBÆ—5vöæFW%&ööÓ¦‚æ—5vöæFW%&öö×Ð£²‚%7FVÆÆ""ÓÖâçFW&G—WÇÂ%FW&&Æ7B#ÓÓÖòææÖWÇÆòæ—57FVÆÆ$f—'7EW6R’bb†2æ—57FVÆÆ$f—'7EW6SÒ%FW&v÷2Õ7FVÆÆ""ÓÖâææÖRbb%FW&&Æ7B#ÓÓÖòææÖRbb%7FVÆÆ"#ÓÓÖâçFW&G—Rbfòæ—57FVÆÆ$f—'7EW6RÀ¦2æGF6¶W%FW&ÖâçFW&G—R’À¢%7FVÆÆ""ÓÖÂçFW&G—Rbb†2æFVfVæFW%FW&ÖÂçFW&G—R’Â†òææÖVB‚%†÷FöâvW—6W""Â$Æ–v‡BF†B'W&ç2F†R6·’"—ÇÆòææÖVB‚%FW&&Æ7B"’bfâçFW&G—WÇÆòææÖVB‚%FW&7F'7F÷&Ò"’bfâçFW&G—RbfâææÖVB‚%FW&v÷2Õ7FVÆÆ""’’bb†òæ6FVv÷'“Öâç7FG2æF³æâç7FG2ç7ò%‡—6–6Â#¢%7V6–Â"£¶6öç7B“ÖæWr‡BÆâÆÂÆòÆ‚ÃÆ2“¶–b‚%7FGW2#ÓÓÖòæ6FVv÷'’bbòææÖVB‚$æGW&R÷vW""’—&WGW&â“¶òæfÆw2çVæ6‚bfâæ†4—FVÒ‚%Væ6†–ærvÆ÷fR"’bb†2æGF6¶W$—FVÓÖâæ—FVÒÆòæfÆw2æ6öçF7CÓ’À¦òææÖVB‚%6†VÆÂ6–FR&Ò"’bb%‡—6–6Â#ÓÓÖgVæ7F–öâ†RÆÇB—¶ÆWB“ÖRç7FG2æF²öç7FG2æFVbÇ3ÖRç7FG2ç7öç7FG2ç7C·&WGW&âBbb†“ÖRç7FG2æF²öç7FG2ç7BÇ3ÖRç7FG2ç7öç7FG2æFVb’Æ“ç3ò%‡—6–6Â#¢%7V6–Â §Ò†âÆÂÆ‚æ—5vöæFW%&ööÒ’bb†òæ6FVv÷'“Ò%‡—6–6Â"ÆòæfÆw2æ6öçF7CÓ£¶6öç7BCÒÂæ—4G–æÖ†VBbb†òæ'&V·5&÷FV7GÇÆòæ—5§ÇÆâæ—4G–æÖ†VGÇÆâæ†4&–Æ—G’‚%Vç6VVâf—7B"Â%–W&6–ærG&–ÆÂ"’bfòæfÆw2æ6öçF7B—ÇÂ$rÔÖ‚öæR&Æ÷r#ÓÓÖòææÖWÇÂ$rÔÖ‚&–BfÆ÷r#ÓÓÖòææÖP£¶–b†‚æFVfVæFW%6–FRæ—5&÷FV7FVBbbB—&WGW&â2æ—5&÷FV7FVCÒÇ“¶–b‚%–â7Æ—B#ÓÓÖòææÖR—¶6öç7BSÔÖF‚æfÆö÷"‚†âæ7W$…‚’¶Âæ7W$…‚’’ó"’ÆÔÖF‚æÖ‚ƒÆÂæ7W$…‚’ÖR“·&WGW&â’æFÖvSÖÇ—Ð¦6öç7BSÖÂæ†4&–Æ—G’‚$&Ö÷"F–Â"Â$&öÖfV–Â"Â$W&'&V²"Â$&GFÆR&Ö÷""Â$&–rV6·2"Â$'VÆÆWG&ööb"Â$6ÆV"&öG’"Â$6öçG&'’"Â$F×"Â$F§¦Æ–ær"Â$F—6wV—6R"Â$G'’6¶–â"Â$V'F‚VFW""Â$VVÆWfFR"Â$f–ÇFW""Â$fÆ6‚f—&R"Â$fÆ÷vW"v–gB"Â$fÆ÷vW"fV–Â"Â$fÇVfg’"Â$g&–VæBwV&B"Â$gW"6öB"Â$vööB2vöÆB"Â$w&72VÇB"Â$wV&BFör"Â$†VG&ööb"Â$†Vg’ÖWFÂ"Â$‡—W"7WGFW""Â$–6Rf6R"Â$–6R66ÆW2"Â$–ÆÇVÖ–æFR"Â$–Ö×Væ—G’"Â$–ææW"fö7W2"Â$–ç6öÖæ–"Â$¶VVâW–R"Â$ÆVbwV&B"Â$ÆWf—FFR"Â$Æ–v‡BÖWFÂ"Â$Æ–v‡Fæ–ær&öB"Â$Æ–Ö&W""Â$Öv–2&÷Væ6R"Â$ÖvÖ&Ö÷""Â$Ö'fVÂ66ÆR"Â$Ö–æBw2W–R"Â$Ö—'&÷"&Ö÷""Â$Ö÷F÷"G&—fR"Â$×VÇF—66ÆR"Â$ö&Æ—f–÷W2"Â$÷fW&6öB"Â$÷vâFV×ò"Â%7FVÂfV–Â"Â%Væ²&ö6²"Â%W&–g––ær6ÇB"Â%VVVæÇ’Ö¦W7G’"Â%6æBfV–Â"Â%66—W""Â%6†VÆÂ&Ö÷""Â%6†–VÆBGW7B"Â%6–×ÆR"Â%6æ÷r6Æö²"Â%6öÆ–B&ö6²"Â%6÷VæG&ööb"Â%7F–6·’†öÆB"Â%7F÷&ÒG&–â"Â%7GW&G’"Â%7V7F–öâ7W2"Â%7vVWBfV–Â"Â%FævÆVBfVWB"Â%FVÆWF‡’"Â%FW&6†VÆÂ"Â%F†W&ÖÂW†6†ævR"Â%F†–6²fB"Â%Væv&R"Â%f—FÂ7—&—B"Â%föÇB'6÷&""Â%vFW"'6÷&""Â%vFW"'V&&ÆR"Â%vFW"fV–Â"Â%vVÆÂÔ&¶VB&öG’"Â%v†—FR6Öö¶R"Â%v–æB&–FW""Â%vöæFW"wV&B"Â%vöæFW"6¶–â"’ÆÓÖâæ†4&–Æ—G’‚$ÖöÆB'&V¶W""Â%FW&föÇB"Â%GW&&ö&Æ¦R"’ÇÖòææÖVB‚$rÔÖ‚G'VÒ6öÆò"Â$rÔÖ‚f—&R&ÆÂ"Â$rÔÖ‚‡–G&÷6æ—R"Â$Æ–v‡BF†B'W&ç2F†R6·’"Â$ÖVæ6–ærÖööç&¦RÖVÇ7G&öÒ"Â$ÖööævV—7B&VÒ"Â%†÷FöâvW—6W""Â%6V&–ær7Vç&¦R6Ö6‚"Â%7Vç7FVVÂ7G&–¶R"£·Rbb†×ÇÇ’bb†Òbb†2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’’ÆÂæ†4—FVÒ‚$&–Æ—G’6†–VÆB"“ö2æFVfVæFW$—FVÓÖÂæ—FVÓ¦Âæ&–Æ—G“Ò""£¶6öç7BsÕ²$2öæR„vÆ7G&–W"’"Â$2öæR…7V7G&–W"’"Â$&GFÆR&öæB"Â$6öÖF÷6R"Â$F—6wV—6R"Â$wVÇÖ—76–ÆR"Â$–6Rf6R"Â$×VÇF—G—R"Â$æWWG&Æ—¦–ærv2"Â%÷vW"6öç7G'V7B"Â%$µ27—7FVÒ"Â%66†ööÆ–ær"Â%6†–VÆG2F÷vâ"Â%7Fæ6R6†ævR"Â%FW&6†–gB"Â%¦VâÖöFR"Â%¦W&òFò†W&ò%Ð£¶âæ†4&–Æ—G’‚$æWWG&Æ—¦–ærv2"’bbræ–æ6ÇVFW2†Âæ&–Æ—G—ÇÂ""’bb†2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’ÆÂæ†4—FVÒ‚$&–Æ—G’6†–VÆB"“ö2æFVfVæFW$—FVÓÖÂæ—FVÓ¦Âæ&–Æ—G“Ò""’À¦Âæ†4&–Æ—G’‚$æWWG&Æ—¦–ærv2"’bbræ–æ6ÇVFW2†âæ&–Æ—G—ÇÂ""’bb†2æFVfVæFW$&–Æ—G“ÖÂæ&–Æ—G’Æâæ†4—FVÒ‚$&–Æ—G’6†–VÆB"“ö2æGF6¶W$—FVÓÖâæ—FVÓ¦âæ&–Æ—G“Ò""£¶6öç7BƒÒÂæ†4&–Æ—G’‚$&GFÆR&Ö÷""Â%6†VÆÂ&Ö÷""’bb†òæ—47&—GÇÆâæ†4&–Æ—G’‚$ÖW&6–ÆW72"’bfÂæ†57FGW2‚'6â"Â'F÷‚"’’bcÓÓÖòçF–ÖW5W6VC¶ÆWBãÖòçG—S¶–b‚%vVF†W"&ÆÂ#ÓÓÖòæ÷&–v–æÄæÖR—°¦6öç7BSÖâæ†4—FVÒ‚%WF–Æ—G’VÖ'&VÆÆ"’ÆÖâæ†4&–Æ—G’‚$ÖVv6öÂ"£´ãÒ‚æ†5vVF†W"‚%7Vâ"Â$†'6‚7Vç6†–æR"’bbÇÆSö‚æ†5vVF†W"‚%&–â"Â$†Vg’&–â"’bbSò%vFW"#¦‚æ†5vVF†W"‚%6æB"“ò%&ö6²#¦‚æ†5vVF†W"‚$†–Â"Â%6æ÷r"“ò$–6R#¢$æ÷&ÖÂ#¢$f—&R"À¦ö2æGF6¶W$&–Æ—G“Öâæ&–Æ—G“¦2çvVF†W#Ö‚çvVF†W"Æ2æÖ÷fUG—SÔà§ÖVÇ6RòææÖVB‚$§VFvÖVçB"’bfâæ—FVÒbfâæ—FVÒæ–æ6ÇVFW2‚%ÆFR"“ôã×"†âæ—FVÒ“¢%FV6†æò&Æ7B#ÓÓÖòæ÷&–v–æÄæÖRbfâæ—FVÒbfâæ—FVÒæ–æ6ÇVFW2‚$G&—fR"“ò„ãÖgVæ7F–öâ†R—·7v—F6‚†R—¶66R$'W&âG&—fR#§&WGW&â$f—&R £¶66R$6†–ÆÂG&—fR#§&WGW&â$–6R#¶66R$F÷W6RG&—fR#§&WGW&â%vFW"#¶66R%6†ö6²G&—fR#§&WGW&â$VÆV7G&–2#¶FVfVÇC§&WGW&ç×Ò†âæ—FVÒ’À¦2æÖ÷fUG—SÔâ“¢$×VÇF’ÔGF6²#ÓÓÖòæ÷&–v–æÄæÖRbfâæ—FVÒbfâæ—FVÒæ–æ6ÇVFW2‚$ÖVÖ÷'’"“ò„ãÖgVæ7F–öâ†R—¶–b†Ræ–æ6ÇVFW2‚$ÖVÖ÷'’"’—&WGW&âRç7V'7G&–ærƒÆRæ–æFW„öb‚""’—Ò†âæ—FVÒ’À¦2æÖ÷fUG—SÔâ“¦òææÖVB‚$æGW&Âv–gB"’bfâæ—FVÓòæVæG5v—F‚‚$&W''’"“ò„ãÖ"‡BÆâæ—FVÒ’çBÆ2æÖ÷fUG—SÔâÀ¦2æGF6¶W$—FVÓÖâæ—FVÒ“¦òææÖVB‚$æGW&R÷vW""—ÇÂ%FW'&–âVÇ6R#ÓÓÖòæ÷&–v–æÄæÖRbe2†âÆ‚“ò„ãÖ‚æ†5FW'&–â‚$VÆV7G&–2"“ò$VÆV7G&–2#¦‚æ†5FW'&–â‚$w&77’"“ò$w&72#¦‚æ†5FW'&–â‚$Ö—7G’"“ò$f—'’#¦‚æ†5FW'&–â‚%7–6†–2"“ò%7–6†–2#¢$æ÷&ÖÂ"À¦2çFW'&–ãÖ‚çFW'&–âÀ¦òæ—4Ö‚bb†2æÖ÷fUG—SÔâ’ÆòææÖVB‚$æGW&R÷vW""’bfâæ†4&–Æ—G’‚%&æ·7FW""—ÇÂ†ÂçG—W2æ–æ6ÇVFW2‚$F&²"—ÇÆ‚æ†5FW'&–â‚%7–6†–2"’be2†ÂÆ‚’—ÇÂ†2æÖ÷fUG—SÔâ’“¢%&WfVÆF–öâFæ6R#ÓÓÖòæ÷&–v–æÄæÖSôãÖâçFW&G—SöâçFW&G—S¢#óóò#ÓÓÖâçG—W5³ÒbfâçG—W5³ÓöâçG—W5³Ó¦âçG—W5³Ó¦òææÖVB‚$W&v†VVÂ"’bfâææÖVB‚$Ö÷'V¶òÔ†æw'’"“ôãÒ$F&²#¦òææÖVB‚%&v–ær'VÆÂ"“ò†âææÖVB‚%FW&÷2"“ôãÒ$æ÷&ÖÂ#¦âææÖVB‚%FW&÷2ÕÆFVÔV"“ôãÒ%vFW"#¦âææÖVB‚%FW&÷2ÕÆFVÔ&Æ¦R"“ôãÒ$f—&R#¦âææÖVB‚%FW&÷2ÕÆFVÔ6öÖ&B"’bb„ãÒ$f–v‡F–ær"’À¦‚æFVfVæFW%6–FRæ—5&VfÆV7CÒÀ¦‚æFVfVæFW%6–FRæ—4Æ–v‡E67&VVãÒÆ‚æFVfVæFW%6–FRæ—4W&÷&fV–ÃÒ“¦òææÖVB‚$—g’7VFvVÂ"“öâææÖVB‚$övW'öâ"—ÇÆâææÖRæ–æ6ÇVFW2‚$övW'öâÕFVÂ"“ôãÒ$w&72#¦âææÖRæ–æ6ÇVFW2‚$övW'öâÔ6÷&æW'7FöæR"“ôãÒ%&ö6²#¦âææÖRæ–æ6ÇVFW2‚$övW'öâÔ†V'F†fÆÖR"“ôãÒ$f—&R#¦âææÖRæ–æ6ÇVFW2‚$övW'öâÕvVÆÇ7&–ær"’bb„ãÒ%vFW""“¦òææÖVB‚%FW&7F'7F÷&Ò"’bb%FW&v÷2Õ7FVÆÆ"#ÓÓÖâææÖSò†òçF&vWCÒ&ÆÄF¦6VçDföW2"À¤ãÒ%7FVÆÆ""“¦òææÖVB‚$'&–6²'&V²"Â%7–6†–2fæw2"’bb†‚æFVfVæFW%6–FRæ—5&VfÆV7CÒÆ‚æFVfVæFW%6–FRæ—4Æ–v‡E67&VVãÒÆ‚æFVfVæFW%6–FRæ—4W&÷&fV–ÃÒ£¶âæ†4&–Æ—G’‚$VÆV7G&öÖ÷'†÷6—2"’bfâæ&–Æ—G”öâbb†‚æGF6¶W%6–FRæ—46†&vSÒ“¶ÆWB£ÒÅ£ÒÆ£ÒÅÒÅóÒÆVSÒÆSÒÇFSÒ£¶6öç7B–SÖòææÖVB‚%&WfVÆF–öâFæ6R"Â$§VFvÖVçB"Â$æGW&R÷vW""Â%FV6†æò&Æ7B"Â$×VÇF’ÔGF6²"Â$æGW&Âv–gB"Â%vVF†W"&ÆÂ"Â%FW'&–âVÇ6R"Â%7G'VvvÆR"—ÇÆòææÖVB‚%FW&&Æ7B"’bfâçFW&G—P£¶–b‚òæ—5¢bb–R—¶6öç7BSÒ$æ÷&ÖÂ#ÓÓÔà£²…£Öâæ†4&–Æ—G’‚$W&–ÆFR"’bfR“ôãÒ$fÇ––ær#¢…óÖâæ†4&–Æ—G’‚$vÇfæ—¦R"’bfR“ôãÒ$VÆV7G&–2#¢†VSÖâæ†4&–Æ—G’‚$Æ—V–Bfö–6R"’bbòæfÆw2ç6÷VæB“ôãÒ%vFW"#¢†£Öâæ†4&–Æ—G’‚%—†–ÆFR"’bfR“ôãÒ$f—'’#¢…Öâæ†4&–Æ—G’‚%&Vg&–vW&FR"’bfR“ôãÒ$–6R#¢†SÖâæ†4&–Æ—G’‚$æ÷&ÖÆ—¦R"’“ôãÒ$æ÷&ÖÂ#¢‡FSÖâæ†4&–Æ—G’‚$G&vöæ—¦R"’bfR’bb„ãÒ$G&vöâ"’À¥÷ÇÆ§ÇÅÇÅ§ÇÆWÇÇFSò†2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’Ç£Ò“¦VRbb†2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’—ÖòææÖVB‚%FW&&Æ7B"’bfâçFW&G—Rbb„ãÖâçFW&G—R’ÆòçG—SÔà£¶6öç7B6SÖâæ†4&–Æ—G’‚%67&’"—ÇÆâæ†4&–Æ—G’‚$Ö–æBw2W–R"—ÇÆ‚æFVfVæFW%6–FRæ—4f÷&W6–v‡BÇ&SÖÂæ†4—FVÒ‚%&–ærF&vWB"’bbÂæ†4&–Æ—G’‚$¶ÇWG¢"£¶ÆWBæSÕB‡BÆòÆÂçG—W5³ÒÇ6RÆ‚æ—4w&f—G’Ç&R’¢†ÂçG—W5³ÓõB‡BÆòÆÂçG—W5³ÒÇ6RÆ‚æ—4w&f—G’Ç&R“£“¶–b†ÂçFW&G—Rbb%7FVÆÆ""ÓÖÂçFW&G—Rbb†æSÕB‡BÆòÆÂçFW&G—RÇ6RÆ‚æ—4w&f—G’Ç&R’’À£ÓÓÖæRbfòæ†5G—R‚$w&÷VæB"’bfÂæ†4—FVÒ‚$—&öâ&ÆÂ"’bbÂæ†4&–Æ—G’‚$¶ÇWG¢"’bb†æSÓ’ÃÓÓÖæRbfòææÖVB‚%F†÷W6æB'&÷w2"’bb†æSÓ’ÃÓÓÖæR—&WGW&â£¶–b†òææÖVB‚%6·’G&÷"’bb†Âæ†5G—R‚$fÇ––ær"—ÇÆÂçvV–v‡F¶sãÓ#ÇÆ‚æ—4w&f—G’—ÇÆòææÖVB‚%7–æ6‡&öæö—6R"’bbÂæ†5G—R†âçG—W5³Ò’bb‚âçG—W5³×ÇÂÂæ†5G—R†âçG—W5³Ò’—ÇÆòææÖVB‚$G&VÒVFW""’bbÂæ†57FGW2‚'6Ç"’bbÂæ†4&–Æ—G’‚$6öÖF÷6R"—ÇÆòææÖVB‚%7FVVÂ&öÆÆW""’bb‚çFW'&–çÇÆòææÖVB‚%öÇFW&vV—7B"’bb‚Âæ—FV×ÇÄR†ÂÆ‚’bfÂæ†4—FVÒ‚$&ö÷7FW"VæW&w’"’’—&WGW&â£¶–b†‚æ†5vVF†W"‚$†'6‚7Vç6†–æR"’bfòæ†5G—R‚%vFW""—ÇÆ‚æ†5vVF†W"‚$†Vg’&–â"’bfòæ†5G—R‚$f—&R"’—&WGW&â2çvVF†W#Ö‚çvVF†W"Ç£¶‚æ†5vVF†W"‚%7G&öærv–æG2"’bfÂæ†5G—R‚$fÇ––ær"’bgBçG—W2ævWB†’†òçG—R’’æVffV7F—fVæW72äfÇ––æsãbb†æRóÓ"Æ2çvVF†W#Ö‚çvVF†W"’Â%7FVÆÆ"#ÓÓÖòçG—Rbb†2æFVfVæFW%FW&ÖÂçFW&G—RÆæSÖÂçFW&G—Só#££¶6öç7BÆSÖæS¶–b‚Âæ†4&–Æ—G’‚%FW&6†VÆÂ"—ÇÆÂæ7W$…‚’ÓÖÂæÖ„…‚—ÇÂ†‚æFVfVæFW%6–FRæ—55'ÇÆ‚æFVfVæFW%6–FRç7–¶W2bbÂæ†5G—R‚$fÇ––ær"’’bbÂæ†4—FVÒ‚$†Vg’ÔGWG’&ö÷G2"—ÇÂ†æSÒãRÀ¦2æFVfVæFW$&–Æ—G“ÖÂæ&–Æ—G’’À¦Âæ†4&–Æ—G’‚%vöæFW"wV&B"’bfæSÃÓÇÆòæ†5G—R‚$w&72"’bfÂæ†4&–Æ—G’‚%66—W""—ÇÆòæ†5G—R‚$f—&R"’bfÂæ†4&–Æ—G’‚$fÆ6‚f—&R"Â%vVÆÂÔ&¶VB&öG’"—ÇÆòæ†5G—R‚%vFW""’bfÂæ†4&–Æ—G’‚$G'’6¶–â"Â%7F÷&ÒG&–â"Â%vFW"'6÷&""—ÇÆòæ†5G—R‚$VÆV7G&–2"’bfÂæ†4&–Æ—G’‚$Æ–v‡Fæ–ær&öB"Â$Ö÷F÷"G&—fR"Â%föÇB'6÷&""—ÇÆòæ†5G—R‚$w&÷VæB"’bb‚æ—4w&f—G’bbòææÖVB‚%F†÷W6æB'&÷w2"’bbÂæ†4—FVÒ‚$—&öâ&ÆÂ"’bfÂæ†4&–Æ—G’‚$ÆWf—FFR"Â$VVÆWfFR"—ÇÆòæfÆw2æ'VÆÆWBbfÂæ†4&–Æ—G’‚$'VÆÆWG&ööb"—ÇÆòæfÆw2ç6÷VæBbbòææÖVB‚$6Ææv÷&÷W26÷VÂ"’bfÂæ†4&–Æ—G’‚%6÷VæG&ööb"—ÇÆòç&–÷&—G“ãbfÂæ†4&–Æ—G’‚%VVVæÇ’Ö¦W7G’"Â$F§¦Æ–ær"Â$&Ö÷"F–Â"—ÇÆòæ†5G—R‚$w&÷VæB"’bfÂæ†4&–Æ—G’‚$V'F‚VFW""—ÇÆòæfÆw2çv–æBbfÂæ†4&–Æ—G’‚%v–æB&–FW""’—&WGW&â2æFVfVæFW$&–Æ—G“ÖÂæ&–Æ—G’À§“¶–b†òæ†5G—R‚$w&÷VæB"’bbòææÖVB‚%F†÷W6æB'&÷w2"’bb‚æ—4w&f—G’bfÂæ†4—FVÒ‚$—"&ÆÆööâ"’—&WGW&â2æFVfVæFW$—FVÓÖÂæ—FVÒÇ£¶–b†òç&–÷&—G“ãbf‚æ†5FW'&–â‚%7–6†–2"’be2†ÂÆ‚’—&WGW&â2çFW'&–ãÖ‚çFW'&–âÇ“¶6öç7BöSÖòææÖVB‚$†VB7&6‚"Â$†Vg’6ÆÒ"Â$Æ÷r¶–6²"Â$w&72¶æ÷B"“¶–b†Âæ—4G–æÖ†VBbföR—&WGW&â“¶2ä…Ug3Ô²‡BÆÂÂ&‡"£¶6öç7B†SÖgVæ7F–öâ†RÆ—·&WGW&âææÖVB‚%6V—6Ö–2F÷72"Â$æ–v‡B6†FR"“öRæÆWfVÃ¦ææÖVB‚$G&vöâ&vR"“óC¦ææÖVB‚%6öæ–2&ööÒ"“ó#£Ò†âÆò“¶–b††R—&WGW&ââæ†4&–Æ—G’‚%&VçFÂ&öæB"“ò‡’æFÖvSÕ¶†RÆ†UÒÀ¦2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’“§’æFÖvSÖ†RÇ“¶–b†òææÖVB‚$f–æÂvÖ&—B"’—&WGW&â’æFÖvSÖâæ7W$…‚’Ç“¶–b†òææÖVB‚$wV&F–âöbÆöÆ"’—¶ÆWBSÔÖF‚æfÆö÷"ƒ2¦Âæ7W$…‚’óB£·&WGW&â‚æFVfVæFW%6–FRæ—5&÷FV7FVBbfâæ—FVÒbfâæ—FVÒæ–æ6ÇVFW2‚"¢"’bb†SÔÖF‚æ6V–Â†RóBÒãR’’Ç’æFÖvSÖRÇ—Ö–b†òææÖVB‚$æGW&Rw2ÖFæW72"’—¶6öç7BSÖ‚æFVfVæFW%6–FRæ—5&÷FV7FVCó¤ÖF‚æfÆö÷"†Âæ7W$…‚’ó"£·&WGW&â’æFÖvSÖRÇ—Ö–b†òææÖVB‚%7V7G&ÂF†–Vb"’—¶ÆWBS¶f÷"†R–âÂæ&ö÷7G2–Âæ&ö÷7G5¶UÓãbb†âæ&ö÷7G5¶UÒ³Öâæ†4&–Æ—G’‚$6öçG&'’"“òÖÂæ&ö÷7G5¶UÓ¦Âæ&ö÷7G5¶UÒÆâæ&ö÷7G5¶UÓãbbb†âæ&ö÷7G5¶UÓÓb’À¦âæ&ö÷7G5¶UÓÂÓbbb†âæ&ö÷7G5¶UÓÒÓb’Æâç7FG5¶UÓÖb†âç&u7FG5¶UÒÆâæ&ö÷7G5¶UÒ’ÆÂæ&ö÷7G5¶UÓÓÆÂç7FG5¶UÓÖÂç&u7FG5¶UÒ—Öòæ†—G3ãbb†2æ†—G3Öòæ†—G2’Æâç7FG2ç7RÆÂç7FG2ç7S¶6öç7B6SÒB‡BÆâÆÂÆòÆ‚Ç¢Æ2£¶–bƒÓÓÖ6R—&WGW&â“¶6öç7B–SÔ¢‡BÆâÆÂÆòÆ‚Æ2Ç‚’ÆFS×‡BÆâÆÂÆòÆ‚Æ2Ç‚’ÇVSÒ&FVb#ÓÓÖòæ÷fW'&–FTFVfVç6—fU7FGÇÂ%‡—6–6Â#ÓÓÖòæ6FVv÷'“ò&FVb#¢'7B"ÆÖSÕ’ƒÆâÆÂÆ6RÇ–RÆFRÆòÆ‚Æ2Ç‚£²†âæ†4&–Æ—G’‚%G&–vR"’bfòæG&–çÇÆâæ†4&–Æ—G’‚$vÆRv–æw2"’bfòæ†5G—R‚$fÇ––ær"’bfâæ7W$…‚“ÓÓÖâæÖ„…‚’’bb†òç&–÷&—G“ÓÆ2æGF6¶W$&–Æ—G“Öâæ&–Æ—G’’À¦Âæ†4—FVÒ‚$VÆV7G&–26VVB"Â$Ö—7G’6VVB"Â$w&77’6VVB"Â%7–6†–26VVB"’bf‚æ†5FW'&–â†Âæ—FVÒç7V'7G&–ærƒÆÂæ—FVÒæ–æFW„öb‚""’’’bg5¶Âæ—FVÕÓÓÓ×VRbb†2æFVfVæFW$—FVÓÖÂæ—FVÒ“¶ÆWB&SÕR†âÆòÆ2’ÇSÕb†âÆòÆ&R£¶6öç7B6SÖâæ†57FGW2‚&'&â"’bb%‡—6–6Â#ÓÓÖòæ6FVv÷'’bbâæ†4&–Æ—G’‚$wWG2"’bbòææÖVB‚$f6FR"“¶2æ—4'W&æVCÕ6S¶6öç7BfSÕ‚ƒÆâÆÂÆòÆ‚Æ2Ç‚ÆæR“¶ÆWBSÒ£¶‚æFVfVæFW%6–FRæ—5&÷FV7FVBbb†âæ—4G–æÖ†VBbb$rÔÖ‚öæR&Æ÷r"ÓÖòææÖRbb$rÔÖ‚&–BfÆ÷r"ÓÖòææÖWÇÂâæ—4G–æÖ†VBbb†âæ†4&–Æ—G’‚%Vç6VVâf—7B"Â%–W&6–ærG&–ÆÂ"—ÇÆòæ—5¢bfâæ—FVÒbfâæ—FVÒæ–æ6ÇVFW2‚"¢"’’’bb„SÒÀ¦2æ—5&÷FV7FVCÒ“¶6öç7BvSÔò†fRÃCÃ3s"’ÅFSÒ%6–ævÆW2"ÓÖ‚ævÖUG—Rbe²&ÆÄF¦6VçB"Â&ÆÄF¦6VçDföW2%Òæ–æ6ÇVFW2†òçF&vWB“¶ÆWB¶S¶–b†âæ†4&–Æ—G’‚%&VçFÂ&öæB"’bcÓÓÖòæ†—G2bbFR—¶6öç7BÖâæ6ÆöæR‚£¶æ&–Æ—G“Ò%&VçFÂ&öæB„6†–ÆB’"Ä2‡BÆÆÂÆòÆ‚Æ2’Æ¶SÖR‡BÆÆÂÆòÆ‚’æFÖvRÆ2æGF6¶W$&–Æ—G“Öâæ&–Æ—G—Ö6öç7BSÕµÓ¶f÷"†ÆWBSÓ¶SÃc¶R²²•U¶UÓÔÂ†ÖRÆRÆæRÅ6RÇRÆvRÄR“¶–b‡’æFÖvSÖ¶SõµRÆ¶UÓ¥RÀ¦òçF–ÖW5W6VCãÇÆòæ†—G3ã—¶6öç7BSÖ2æFVfVç6T&ö÷7BÆÖ2æGF6´&ö÷7C¶ÆWB“Ó¶òçF–ÖW5W6VCãò†2æÖ÷fUGW&ç3Ö÷fW"G¶òçF–ÖW5W6VGÒGW&ç6Æ“ÖòçF–ÖW5W6VB“¦“Öòæ†—G3¶ÆWB3Õ²ÂÓ¶6öç7B#ÕµUÓ¶f÷"†ÆWBSÓ¶SÆ“¶R²²—°§3Ô2‡BÆâÆÂÆòÆ‚Æ2Ç5³ÒÇ5³Ò“¶6öç7BÔ¢‡BÆâÆÂÆòÆ‚Æ2Ç‚’Æ“×‡BÆâÆÂÆòÆ‚Æ2Ç‚“·£×¢bfâæ†4&–Æ—G’‚$W&–ÆFR"Â$vÇfæ—¦R"Â%—†–ÆFR"Â%&Vg&–vW&FR"Â$æ÷&ÖÆ—¦R"Â$G&vöæ—¦R"’ÆòçF–ÖW5W6VCãbb†&SÕR†âÆòÆ2’ÆæSÖÆRÀ§SÕb†âÆòÆ&RÆR’“¶6öç7B“Õ’ƒÆâÆÂÂB‡BÆâÆÂÆòÆ‚Ç¢Æ2ÆR³’ÆÆ’ÆòÆ‚Æ2Ç‚’ÆCÔò…‚ƒÆâÆÂÆòÆ‚Æ2Ç‚ÆæRÆR’ÃCÃ3s"’ÇSÕµÓ¶f÷"†ÆWBSÓ¶SÃc¶R²²—¶6öç7BÔÂ‡’ÆRÆæRÅ6RÇRÆBÄR“·U¶UÓÖ×%¶UÓ×W×’æFÖvS×"À¦2æFVfVç6T&ö÷7CÖRÆ2æGF6´&ö÷7CÖ×&WGW&â—×Ð ¢òò¦W&òFVfVç6R—2ÆVv—F–ÖFRgFW"æGW&R×7FB÷fW&fÆ÷râ¶VWF†RæF—fP¢òò6Æ7VÆF÷"f÷"æ÷&ÖÂ7FG3²W6RF†R6ÖRW7G&VÒvVârÓ’ÖV6†æ–72v—F€¢òò¦W&ò&W6W'fVBæBF†R6–×VÆF÷"w2–çFVvW"ÖF—f—6–öâ&W7VÇBf÷"F†—266Rà¦gVæ7F–öâ6Æ4öÕv—F…¦W&ôFVfVç6R†ç2ÂæF—fT6Æ7VÆFR’°¢ÆWB6Æ7VÆFU¦W&ó°¢&WGW&âgVæ7F–öâ†vVâÂGF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆBÂââç&W7B’°¢6öç7BvVæW&F–öâÒG—VöbvVâÓÓÒvçVÖ&W"ròç2ävVæW&F–öç2ævWB†vVâ’¢vVã°¢6öç7B&rÒFVfVæFW#òç&u7FG3°¢–b†vVæW&F–öãòæçVÒãÒrbbvVæW&F–öâæçVÒÃÒ’bb&rb`¢‡&ræFVbÓÓÒÇÂ&rç7BÓÓÒÇÂ†f–VÆCòæFVfVæFW%6–FSòæ—5÷vW%G&–6²bb&ræF²ÓÓÒ’’’°¢6Æ7VÆFU¦W&òÇÃÒ6Æ4öÕ¦W&ôFVfVç6TVæv–æR†ç2“°¢&WGW&â6Æ7VÆFU¦W&ò†vVæW&F–öâÂGF6¶W"æ6ÆöæR‚’ÂFVfVæFW"æ6ÆöæR‚’ÂÖ÷fRæ6ÆöæR‚’À¢f–VÆBòf–VÆBæ6ÆöæR‚’¢æWrç2äf–VÆB‚’“°¢Ð¢&WGW&âæF—fT6Æ7VÆFRæ6ÆÂ†ç2ÂvVâÂGF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆBÂââç&W7B“°¢Ó°§Ð ¢6öç7B4Ä5ôôÕô$”Ä•E•ôÔôDU2ÒæWr6WB…²wö¶V&–Æ—F–W2rÂw6†&VG÷vW"uÒ“°¢6öç7B6Æ4öÔ&–Æ—G”ÖöFRÒ‚’Óâ4Ä5ôôÕô$”Ä•E•ôÔôDU2æ†2†6Æ4öÕ6VÆV7FVB‚’“° ¢6öç7B6Æ4öÕ7W÷'BÒ¶ö³¢fÇ6RÂ&V6öã¢væ÷B–ç7FÆÆVB–WBrÂ6ÆÇ3¢Â6ÆöæTÆ÷7C¢fÇ6RÂæWfW$6ÆÆVC¢fÇ6WÓ° ¢òòÆ–VBF‡&÷Vv‚F†R&r7FBâ†4&–Æ—G’‚’†–FW2F†W6Rg&öÒF†R6Æ26òF†W¢òò6âæWfW"F÷V&ÆR6÷VçBâF–ffW&VçB&–Æ—F–W27F6²…ö¼:–&–Æ—F–W2'Vç2V6€¢òò&–Æ—G’w2†æFÆW"’Â6ò‡VvR÷vW"²W&R÷vW"ÒƒBà¢6öç7B4Ä5ôôÕõ5DEô$”Ä•D”U2Ò°¢t‡VvR÷vW"s¢¶F³¢'ÒÀ¢uW&R÷vW"s¢¶F³¢'ÒÀ¢Ó°¢6öç7B4Ä5ôôÕõtTD„U%ô$”Ä•D”U2Ò°¢tG&÷Vv‡Bs¢u7VârÂt÷&–6†Æ7VÒVÇ6Rs¢u7VârÂtG&—§¦ÆRs¢u&–ârÂu6æB7G&VÒs¢u6æBrÀ¢u6æ÷rv&æ–ærs¢‚’Óâ†6Æ4öÔvVäçVÖ&W"‚’ãÒ’òu6æ÷rr¢t†–Âr’À¢tFW6öÆFRÆæBs¢t†'6‚7Vç6†–æRrÂu&–Ö÷&F–Â6Vs¢t†Vg’&–ârÂtFVÇF7G&VÒs¢u7G&öærv–æG2rÀ¢Ó°¢6öç7B4Ä5ôôÕõDU%$”åô$”Ä•D”U2Ò°¢tVÆV7G&–27W&vRs¢tVÆV7G&–2rÂt†G&öâVæv–æRs¢tVÆV7G&–2rÂtw&77’7W&vRs¢tw&77’rÀ¢u6VVB6÷vW"s¢tw&77’rÂu7–6†–27W&vRs¢u7–6†–2rÂtÖ—7G’7W&vRs¢tÖ—7G’rÀ¢Ó°¢òòf–VÆBfÆw3²wV&FVBv—F‚–æÂ6ò6Æ2'V–ÆBv—F†÷WBF†VÒ—2æòÖ÷à¢6öç7B4Ä5ôôÕõ%T”åôdÄu2Ò°¢t&VG2öb'V–âs¢v—4&VG4öe'V–ârÂu7v÷&Böb'V–âs¢v—57v÷&Döe'V–ârÀ¢uF&ÆWG2öb'V–âs¢v—5F&ÆWG4öe'V–ârÂufW76VÂöb'V–âs¢v—5fW76VÄöe'V–ârÀ¢Ó°  ¢òò&W6öÇfVB'’÷W"÷vâ&RÖ6Æ272–ç7FVBöbF†RVæv–æS²†4&–Æ—G’‚’†–FW2F†VÐ¢òòv†–ÆRööÂÖöFR—27F—fR6òF†RVæv–æRw26–ævÆRÖ&–Æ—G’6öFR6âwBF÷V&ÆR6÷VçBà¢6öç7B4Ä5ôôÕô„”DDTåôe$ôÕôTät”äRÒæWr6WB…°¢t–çF–Ö–FFRrÂtF÷væÆöBrÂt–çG&W–B7v÷&BrÂtFVçFÆW726†–VÆBrÀ¢tÖöÆB'&V¶W"rÂuFW&föÇBrÂuGW&&ö&Æ¦RrÂtæWWG&Æ—¦–ærv2rÀ¢Ò“° ¢6öç7B4Ä5ôôÕô”åD”Ô”DDUô$Äô4´U%2ÒæWr6WB…°¢t6ÆV"&öG’rÂuv†—FR6Öö¶RrÂt‡—W"7WGFW"rÂtgVÆÂÖWFÂ&öG’rÀ¢t–ææW"fö7W2rÂtö&Æ—f–÷W2rÂt÷vâFV×òrÂu67&’rÀ¢Ò“° ¢òòF†R&–Æ—F–W2F†RvRw26–ævÆR&&–Æ—G’öâ"6†V6¶&÷‚6÷fW'2‡6†&VEö6öçG&öÇ2æ§2DôttÄUô$”Ä•D”U2’à¢6öç7B4Ä5ôôÕõDôttÄUôôâÒæWr6WB…²t–çF–Ö–FFRrÂu6Æ÷r7F'BrÂuFW&f÷&Ò¦W&òrÂt–çG&W–B7v÷&BrÂtFVçFÆW726†–VÆBuÒ“°¢6öç7B4Ä5ôôÕõDôttÄUôôdbÒæWr6WB…²tfÆ6‚f—&RrÂtÖ–çW2rÂuÇW2rÂuVæ'W&FVârÂtæÇ—F–2rÂu7F¶V÷WBrÂtVÆV7G&öÖ÷'†÷6—2uÒ“° ¢òò6ÖRÆ—7B2FVfVæFW$&–Æ—G”–væ÷&VF–âvVãsƒ’çG2à¢6öç7B4Ä5ôôÕô%$T´$ÄRÒæWr6WB…°¢$&Ö÷"F–Â"À¢$&öÖfV–Â"À¢$W&'&V²"À¢$&GFÆR&Ö÷""À¢$&–rV6·2"À¢$'VÆÆWG&ööb"À¢$6ÆV"&öG’"À¢$6öçG&'’"À¢$F×"À¢$F§¦Æ–ær"À¢$F—6wV—6R"À¢$G'’6¶–â"À¢$V'F‚VFW""À¢$VVÆWfFR"À¢$f–ÇFW""À¢$fÆ6‚f—&R"À¢$fÆ÷vW"v–gB"À¢$fÆ÷vW"fV–Â"À¢$fÇVfg’"À¢$g&–VæBwV&B"À¢$gW"6öB"À¢$vööB2vöÆB"À¢$w&72VÇB"À¢$wV&BFör"À¢$†VG&ööb"À¢$†Vg’ÖWFÂ"À¢$‡—W"7WGFW""À¢$–6Rf6R"À¢$–6R66ÆW2"À¢$–ÆÇVÖ–æFR"À¢$–Ö×Væ—G’"À¢$–ææW"fö7W2"À¢$–ç6öÖæ–"À¢$¶VVâW–R"À¢$ÆVbwV&B"À¢$ÆWf—FFR"À¢$Æ–v‡BÖWFÂ"À¢$Æ–v‡Fæ–ær&öB"À¢$Æ–Ö&W""À¢$Öv–2&÷Væ6R"À¢$ÖvÖ&Ö÷""À¢$Ö'fVÂ66ÆR"À¢$Ö–æBw2W–R"À¢$Ö—'&÷"&Ö÷""À¢$Ö÷F÷"G&—fR"À¢$×VÇF—66ÆR"À¢$ö&Æ—f–÷W2"À¢$÷fW&6öB"À¢$÷vâFV×ò"À¢%7FVÂfV–Â"À¢%Væ²&ö6²"À¢%W&–g––ær6ÇB"À¢%VVVæÇ’Ö¦W7G’"À¢%6æBfV–Â"À¢%66—W""À¢%6†VÆÂ&Ö÷""À¢%6†–VÆBGW7B"À¢%6–×ÆR"À¢%6æ÷r6Æö²"À¢%6öÆ–B&ö6²"À¢%6÷VæG&ööb"À¢%7F–6·’†öÆB"À¢%7F÷&ÒG&–â"À¢%7GW&G’"À¢%7V7F–öâ7W2"À¢%7vVWBfV–Â"À¢%FævÆVBfVWB"À¢%FVÆWF‡’"À¢%FW&6†VÆÂ"À¢%F†W&ÖÂW†6†ævR"À¢%F†–6²fB"À¢%Væv&R"À¢%f—FÂ7—&—B"À¢%föÇB'6÷&""À¢%vFW"'6÷&""À¢%vFW"'V&&ÆR"À¢%vFW"fV–Â"À¢%vVÆÂÔ&¶VB&öG’"À¢%v†—FR6Öö¶R"À¢%v–æB&–FW""À¢%vöæFW"wV&B"À¢%vöæFW"6¶–â ¢Ò“°¢6öç7B4Ä5ôôÕôÔôÄEô%$T´U%2ÒæWr6WB…²tÖöÆB'&V¶W"rÂuFW&föÇBrÂuGW&&ö&Æ¦RuÒ“°¢6öç7B4Ä5ôôÕô”täõ$”äuôÔõdU2ÒæWr6WB…°¢trÔÖ‚G'VÒ6öÆòrÂtrÔÖ‚f—&R&ÆÂrÂtrÔÖ‚‡–G&÷6æ—RrÂtÆ–v‡BF†B'W&ç2F†R6·’rÀ¢tÖVæ6–ærÖööç&¦RÖVÇ7G&öÒrÂtÖööævV—7B&VÒrÂu†÷FöâvW—6W"rÂu6V&–ær7Vç&¦R6Ö6‚rÀ¢u7Vç7FVVÂ7G&–¶RrÀ¢Ò“°¢6öç7B4Ä5ôôÕôt5ô”ÔÕTäRÒæWr6WB…°¢t2öæR„vÆ7G&–W"’rÂt2öæR…7V7G&–W"’rÂt&GFÆR&öæBrÂt6öÖF÷6RrÂtF—6wV—6RrÀ¢twVÇÖ—76–ÆRrÂt–6Rf6RrÂt×VÇF—G—RrÂtæWWG&Æ—¦–ærv2rÂu÷vW"6öç7G'V7BrÂu$µ27—7FVÒrÀ¢u66†ööÆ–ærrÂu6†–VÆG2F÷vârÂu7Fæ6R6†ævRrÂuFW&6†–gBrÂu¦VâÖöFRrÂu¦W&òFò†W&òrÀ¢Ò“° ¢òò&–Æ—F–W2v†÷6R&W6Væ6R6â6†ævR&W7VÇBF‡&÷Vv‚÷W"÷vâ6öFR†ÆVfRÖöæRÖ÷WBGG&–'WF–öâ’à¢6öç7B4Ä5ôôÕõ$U$TEô$”Ä•D”U2ÒæWr6WB…°¢u6¶–ÆÂÆ–æ²rÂu7FVVÇ’7—&—BrÂtÆöær&V6‚rÂu&÷FVârÂtÆ–&W&òrÀ¢t6öçG&'’rÂu6–×ÆRrÂtFVf–çBrÂt6ö×WF—F—fRrÂu&GFÆVBrÂtwV&BFörrÂtÖ—'&÷"&Ö÷"rÀ¢ââä4Ä5ôôÕô”åD”Ô”DDUô$Äô4´U%2Âââä4Ä5ôôÕô„”DDTåôe$ôÕôTät”äRÀ¢ââäö&¦V7Bæ¶W—2„4Ä5ôôÕõ5DEô$”Ä•D”U2’Âââäö&¦V7Bæ¶W—2„4Ä5ôôÕõtTD„U%ô$”Ä•D”U2’À¢ââäö&¦V7Bæ¶W—2„4Ä5ôôÕõDU%$”åô$”Ä•D”U2’À¢Ò“° ¢6öç7B6Æ4öÔ6Æ×bÒ†â’ÓâÖF‚æÖ‚‚ÓbÂÖF‚æÖ–âƒbÂâ’“° ¢òòÆ–W27FB6†ævRF†Rv’F†RvÖRFöW3¢6–×ÆRF÷V&ÆW2—BÂ6öçG&'’fÆ—2—Bà¢òò&WGW&ç2F†R6†ævRF†B7GVÆÇ’†VæVBà¢gVæ7F–öâ6Æ4öÔ6†ævT&ö÷7B‡ö¶VÖöâÂ7FBÂFVÇF’°¢6öç7B&–Æ—F–W2Ò6Æ4öÔ7F—fT&–Æ—F–W2‡ö¶VÖöâ“°¢ÆWBÖ÷VçBÒFVÇF°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚u6–×ÆRr’’Ö÷VçB£Ò#°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚t6öçG&'’r’’Ö÷VçBÒÖÖ÷VçC°¢6öç7B&Vf÷&RÒö¶VÖöâæ&ö÷7G5·7FEÒÇÂ°¢ö¶VÖöâæ&ö÷7G5·7FEÒÒ6Æ4öÔ6Æ×b†&Vf÷&R²Ö÷VçB“°¢&WGW&âö¶VÖöâæ&ö÷7G5·7FEÒÒ&Vf÷&S°¢Ð ¢òòöæÇ’F†RôâÖ'’ÖFVfVÇB7v—F6‚Ö–â&–Æ—F–W2ö&W’F†RvRw2FövvÆRÂæBöæÇ’v†Và¢òòF†W’&RF†Rö¼:–Ööâw26VÆV7FVB&–Æ—G’âööÆVBöæW2&R6–×Ç’öâà¢gVæ7F–öâ6Æ4öÕ7v—F6„–äöâ‡ö¶VÖöâÂ&–Æ—G’’°¢–b‚4Ä5ôôÕõDôttÄUôôâæ†2†&–Æ—G’’’&WGW&âG'VS°¢&WGW&â&–Æ—G’ÓÓÒö¶VÖöâåõ÷öÄöÕ&VÂòö¶VÖöâåõ÷öÄöÕ&VÄöâ¢G'VS°¢Ð ¢gVæ7F–öâ6Æ4öÔ&ö÷7FVE7FB‡ö¶VÖöâÂ7FBÂvöæFW%&ööÒ’°¢6öç7B&t¶W’ÒvöæFW%&ööÒò‡7FBÓÓÒvFVbròw7Br¢7FBÓÓÒw7BròvFVbr¢7FB’¢7FC°¢6öç7B&rÒö¶VÖöâç&u7FG5·&t¶W•Ó°¢6öç7B"Òö¶VÖöâæ&ö÷7G5·7FEÒÇÂ°¢&WGW&âÖF‚æfÆö÷"†"ãÒò‡&r¢ƒ"²"’’ò"¢‡&r¢"’òƒ"Ò"’“°¢Ð ¢òò–çF–Ö–FFRÂ–æ6ÇVF–ærWfW'—F†–ærF†B&V7G2Fò—Bà¢gVæ7F–öâ6Æ4öÔ–çF–Ö–FFR‡6÷W&6RÂF&vWB’°¢–b‚6Æ4öÔ7F—fT&–Æ—F–W2‡6÷W&6R’æ–æ6ÇVFW2‚t–çF–Ö–FFRr’ÇÂ6Æ4öÕ7v—F6„–äöâ‡6÷W&6RÂt–çF–Ö–FFRr’’&WGW&ã° ¢6öç7B&–Æ—F–W2Ò6Æ4öÔ7F—fT&–Æ—F–W2‡F&vWB“°¢–b‡F&vWBæ—FVÒÓÓÒt6ÆV"×VÆWBr’&WGW&ã°¢–b†&–Æ—F–W2ç6öÖR‚†’Óâ4Ä5ôôÕô”åD”Ô”DDUô$Äô4´U%2æ†2†’’’&WGW&ã° ¢òòwV&BFörGW&ç2F†RG&÷–çFò³‡v†–6‚6öçG&'’F†VâfÆ—2&6²Â2–âvÖR’à¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚twV&BFörr’’°¢6Æ4öÔ6†ævT&ö÷7B‡F&vWBÂvF²rÂ“°¢&WGW&ã°¢Ð ¢òòÖ—'&÷"&Ö÷"&÷Væ6W2F†RG&÷FòF†RW6W"à¢6öç7Bf–7F–ÒÒ&–Æ—F–W2æ–æ6ÇVFW2‚tÖ—'&÷"&Ö÷"r’ò6÷W&6R¢F&vWC°¢6öç7Bf–7F–Ô&–Æ—F–W2Ò6Æ4öÔ7F—fT&–Æ—F–W2‡f–7F–Ò“° ¢6öç7B6†ævRÒ6Æ4öÔ6†ævT&ö÷7B‡f–7F–ÒÂvF²rÂÓ“°¢–b†6†ævRÂ’°¢–b‡f–7F–Ô&–Æ—F–W2æ–æ6ÇVFW2‚tFVf–çBr’’6Æ4öÔ6†ævT&ö÷7B‡f–7F–ÒÂvF²rÂ"“°¢–b‡f–7F–Ô&–Æ—F–W2æ–æ6ÇVFW2‚t6ö×WF—F—fRr’’6Æ4öÔ6†ævT&ö÷7B‡f–7F–ÒÂw7rÂ"“°¢Ð¢–b†6†ævRÓÒbbf–7F–Ô&–Æ—F–W2æ–æ6ÇVFW2‚u&GFÆVBr’’6Æ4öÔ6†ævT&ö÷7B‡f–7F–ÒÂw7RrÂ“°¢Ð ¢gVæ7F–öâ6Æ4öÔF÷væÆöB‡6÷W&6RÂF&vWBÂvöæFW%&ööÒ’°¢–b‚6Æ4öÔ7F—fT&–Æ—F–W2‡6÷W&6R’æ–æ6ÇVFW2‚tF÷væÆöBr’’&WGW&ã°¢6öç7BFVbÒ6Æ4öÔ&ö÷7FVE7FB‡F&vWBÂvFVbrÂvöæFW%&ööÒ“°¢6öç7B7BÒ6Æ4öÔ&ö÷7FVE7FB‡F&vWBÂw7BrÂvöæFW%&ööÒ“°¢6Æ4öÔ6†ævT&ö÷7B‡6÷W&6RÂFVbãÒ7Bòw7r¢vF²rÂ“°¢Ð ¢òò–çG&W–B7v÷&B‚³F²’òFVçFÆW726†–VÆB‚³FVb’â6öçG&'’Ö¶W2F†VÒG&÷2à¢gVæ7F–öâ6Æ4öÕ6VÆd&ö÷7B‡ö¶VÖöâÂ&–Æ—G’Â7FB’°¢–b‡ö¶VÖöâævVãòæçVÒÓÓÒ‚’&WGW&ã°¢–b‚6Æ4öÔ7F—fT&–Æ—F–W2‡ö¶VÖöâ’æ–æ6ÇVFW2†&–Æ—G’’ÇÂ6Æ4öÕ7v—F6„–äöâ‡ö¶VÖöâÂ&–Æ—G’’’&WGW&ã°¢6Æ4öÔ6†ævT&ö÷7B‡ö¶VÖöâÂ7FBÂ“°¢Ð ¢òòÖöÆB'&V¶W"b6òâöæÇ’&VÖ÷fR&–Æ—F–W2F†B6â7GVÆÇ’&R'&ö¶Vã²F†RVæv–æRw0¢òòFVfVæFW"æ&–Æ—G’Òrvv÷VÆBv—RF†Rv†öÆRööÂà¢gVæ7F–öâ6Æ4öÔ–væ÷&T&–Æ—F–W2‡6÷W&6RÂF&vWBÂÖ÷fR’°¢6öç7B'&V·2Ò6Æ4öÔ7F—fT&–Æ—F–W2‡6÷W&6R’ç6öÖR‚†’Óâ4Ä5ôôÕôÔôÄEô%$T´U%2æ†2†’’ÇÀ¢†Ö÷fRbb4Ä5ôôÕô”täõ$”äuôÔõdU2æ†2†Ö÷fRææÖR’“°¢–b‚'&V·2ÇÂF&vWBæ—FVÒÓÓÒt&–Æ—G’6†–VÆBr’&WGW&ã°¢F&vWBåõ÷öÄöÔ&–Æ—F–W2Ò‡F&vWBåõ÷öÄöÔ&–Æ—F–W2ÇÂµÒ’æf–ÇFW"‚†’Óâ4Ä5ôôÕô%$T´$ÄRæ†2†’“°¢Ð ¢òòæWWG&Æ—¦–ærv27W&W76W2WfW'—F†–ærW†6WB—G2–Ö×Væ—G’Æ—7Bà¢gVæ7F–öâ6Æ4öÔæWWG&Æ—¦R‡6÷W&6RÂF&vWB’°¢–b‚6Æ4öÔ7F—fT&–Æ—F–W2‡6÷W&6R’æ–æ6ÇVFW2‚tæWWG&Æ—¦–ærv2r’ÇÂF&vWBæ—FVÒÓÓÒt&–Æ—G’6†–VÆBr’&WGW&ã°¢F&vWBåõ÷öÄöÔ&–Æ—F–W2Ò‡F&vWBåõ÷öÄöÔ&–Æ—F–W2ÇÂµÒ’æf–ÇFW"‚†’Óâ4Ä5ôôÕôt5ô”ÔÕTäRæ†2†’“°¢Ð ¢òòF†RG—RÖ÷fRVæG2Wv—F‚gFW"W&–ÆFRbg&–VæG2‡6ÖR÷&FW"2vVãsƒ’çG2’à¢gVæ7F–öâ6Æ4öÔf–æÄÖ÷fUG—R†&–Æ—F–W2ÂÖ÷fR’°¢6öç7B¶VWÒ²u&WfVÆF–öâFæ6RrÂt§VFvÖVçBrÂtæGW&R÷vW"rÂuFV6†æò&Æ7BrÂt×VÇF’ÔGF6²rÀ¢tæGW&Âv–gBrÂuvVF†W"&ÆÂrÂuFW'&–âVÇ6RrÂu7G'VvvÆRuÓ°¢–b†Ö÷fRæ—5¢ÇÂ¶VWæ–æ6ÇVFW2†Ö÷fRææÖR’’&WGW&âÖ÷fRçG—S° ¢6öç7Bæ÷&ÖÂÒÖ÷fRçG—RÓÓÒtæ÷&ÖÂs°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚tW&–ÆFRr’bbæ÷&ÖÂ’&WGW&âtfÇ––ærs°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚tvÇfæ—¦Rr’bbæ÷&ÖÂ’&WGW&âtVÆV7G&–2s°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚tÆ—V–Bfö–6Rr’bbÖ÷fRæfÆw3òç6÷VæB’&WGW&âuvFW"s°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚u—†–ÆFRr’bbæ÷&ÖÂ’&WGW&âtf—'’s°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚u&Vg&–vW&FRr’bbæ÷&ÖÂ’&WGW&ât–6Rs°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚tæ÷&ÖÆ—¦Rr’’&WGW&âtæ÷&ÖÂs°¢–b†&–Æ—F–W2æ–æ6ÇVFW2‚tG&vöæ—¦Rr’bbæ÷&ÖÂ’&WGW&âtG&vöâs°¢&WGW&âÖ÷fRçG—S°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ&–Æ—G’ööÂW"ÖöFRÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ6Æ4öÔ&–Æ—G•ööÂ‡ö¶VÖöâÂÖöFR’°¢6öç7BööÂÒæWr6WB‚“°¢6öç7B6VÆV7FVBÒö¶VÖöâåõ÷öÄöÕG&6¶VBòö¶VÖöâåõ÷öÄöÕ&VÂ¢ö¶VÖöâæ&–Æ—G“°¢–b‡6VÆV7FVB’ööÂæFB‡6VÆV7FVB“° ¢–b†6Æ4öÔ†2‚wö¶V&–Æ—F–W2r’’°¢6Æ4öÕ7V6–W4&–Æ—G”Æ—7B‡ö¶VÖöâç7V6–W2’æf÷$V6‚‚†’ÓâööÂæFB†’“°¢Ð¢–b†6Æ4öÔ†2‚w6†&VG÷vW"r’’°¢‡ö¶VÖöâåõ÷öÄöÕ6†&VBÇÂµÒ’æf÷$V6‚‚†’ÓâööÂæFB†’“°¢Ð¢&WGW&â²ââçööÅÓ°¢Ð ¢òòv†BF†R6Æ2—2ÆÆ÷vVBFò6VR&–v‡Bæ÷r††öæ÷W'2ÖöÆB'&V¶W"6ÆV&–æræ@¢òòF†RÆVfRÖöæRÖ÷WBW†6ÇW6–öâ’à¢gVæ7F–öâ6Æ4öÔ7F—fT&–Æ—F–W2‡ö¶VÖöâ’°¢–b‚ö¶VÖöãòåõ÷öÄöÕG&6¶VBÇÂö¶VÖöâåõ÷öÄöÔ6ÆV&VB’&WGW&âµÓ°¢6öç7BW†6ÇVFVBÒö¶VÖöâåõ÷öÄöÔW†6ÇVFVC°¢&WGW&â‡ö¶VÖöâåõ÷öÄöÔ&–Æ—F–W2ÇÂµÒ’æf–ÇFW"‚†’ÓâÓÒW†6ÇVFVB“°¢Ð ¢gVæ7F–öâ6Æ4öÕ7FD×VÇF—Æ–W'2‡ö¶VÖöâ’°¢6öç7B×VÇBÒ·Ó°¢f÷"†6öç7B&–Æ—G’öb6Æ4öÔ7F—fT&–Æ—F–W2‡ö¶VÖöâ’’°¢f÷"†6öç7B·7FBÂÕÒöbö&¦V7BæVçG&–W2„4Ä5ôôÕõ5DEô$”Ä•D”U5¶&–Æ—G•ÒÇÂ·Ò’’°¢×VÇE·7FEÒÒ†×VÇE·7FEÒÇÂ’¢Ó°¢Ð¢Ð¢&WGW&â×VÇC°¢Ð ¢òòF†R6Æ26ÆöæW2–ç6–FR6Æ7VÆFR‚’æB&V6ö×WFW2&u7FG2g&öÒF†R7V6–W2À¢òò6òF†R×VÇF—Æ–W"†2Fò&R&RÖÆ–VBöâWfW'’6ÆöæR‡6VR&÷Fòæ6ÆöæR&VÆ÷r’à¢gVæ7F–öâ6Æ4öÔÇ•7FD×VÇB‡ö¶VÖöâ’°¢f÷"†6öç7B·7FBÂÕÒöbö&¦V7BæVçG&–W2‡ö¶VÖöâåõ÷öÄöÕ7FD×VÇBÇÂ·Ò’’°¢6öç7BfÇVRÒÖF‚æfÆö÷"‡ö¶VÖöâç&u7FG5·7FEÒ¢Ò“°¢ö¶VÖöâç&u7FG5·7FEÒÒfÇVS°¢–b‡ö¶VÖöâç7FG2’ö¶VÖöâç7FG5·7FEÒÒfÇVS°¢Ð¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒG&6¶–ærÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ6Æ4öÔ†4&–Æ—G’‚ââçVW&–W2’°¢–b‡F†—2åõ÷öÄöÔ6ÆV&VB’&WGW&âfÇ6S°¢6öç7B7F—fRÒ6Æ4öÔ7F—fT&–Æ—F–W2‡F†—2“°¢6öç7B†–FRÒ6Æ4öÔ&–Æ—G”ÖöFR‚“°¢f÷"†6öç7BVW'’öbVW&–W2’°¢–b„4Ä5ôôÕõ5DEô$”Ä•D”U5·VW'•Ò’6öçF–çVS²òòÆ–VBf–&u7FG2–ç7FV@¢–b††–FRbb4Ä5ôôÕô„”DDTåôe$ôÕôTät”äRæ†2‡VW'’’’6öçF–çVS²òò&W6öÇfVB–â6Æ4öÕ&W&T6Æ7VÆF–öà¢–b†7F—fRæ–æ6ÇVFW2‡VW'’’’°¢F†—2åõ÷öÄöÕVW&–VBæFB‡VW'’“°¢F†—2åõ÷öÄöÔÆ7BÒVW'“²òòÆWG2&–Æ—G”öâç7vW"f÷"F†R&–Æ—G’&V–ær6¶VB&÷W@¢&WGW&âG'VS°¢Ð¢Ð¢&WGW&âfÇ6S°¢Ð    ¢gVæ7F–öâ6Æ4öÔWFõ6WDf–VÆB‡6–FR’°¢–b‚6Æ4öÔ&–Æ—G”ÖöFR‚’ÇÂG—Vöbv–æF÷ræ7&VFUö¶VÖöâÓÒvgVæ7F–öâr’&WGW&ã°¢6öç7Bf÷&ÒÒv–æF÷râB†2G·6–FWÖ“°¢–b‚f÷&ÒæÆVæwF‚’&WGW&ã° ¢6öç7B–æFW‚Ò6–FRÓÓÒw"rò¢°¢6öç7B&–Æ—F–W2Ò6Æ4öÔ7F—fT&–Æ—F–W2‡v–æF÷ræ7&VFUö¶VÖöâ†f÷&Ò’“° ¢6öç7BvVF†W"Ò&–Æ—F–W2æf–æB‚†’Óâ4Ä5ôôÕõtTD„U%ô$”Ä•D”U5¶Ò“°¢6öç7BFW'&–âÒ&–Æ—F–W2æf–æB‚†’Óâ4Ä5ôôÕõDU%$”åô$”Ä•D”U5¶Ò“°¢–b‡vVF†W"bbG—Vöbv–æF÷ræWF÷6WEvVF†W"ÓÓÒvgVæ7F–öâr’v–æF÷ræWF÷6WEvVF†W"‡vVF†W"Â–æFW‚“°¢VÇ6R–b…²t†Vg’&–ârÂt†'6‚7Vç6†–æRrÂu7G&öærv–æG2uÒæ–æ6ÇVFW2‡v–æF÷ræÆ7DWFõvVF†W#òå¶–æFW…Ò’’v–æF÷ræWF÷6WEvVF†W#òâ‚rrÂ–æFW‚“°¢–b‡FW'&–âbbG—Vöbv–æF÷ræWF÷6WEFW'&–âÓÓÒvgVæ7F–öâr’v–æF÷ræWF÷6WEFW'&–â‡FW'&–âÂ–æFW‚“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ&W&S¢WfW'—F†–ærvRÇ’÷W'6VÇfW2ÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ6Æ4öÔf–VÆDg&öÔ&–Æ—F–W2†f–VÆBÂGF6¶W"ÂFVfVæFW"’°¢–b‚f–VÆBÇÂG—Vöbf–VÆBæ6ÆöæRÓÒvgVæ7F–öâr’&WGW&âf–VÆC° ¢6öç7B&–Æ—F–W2Ò²ââæ6Æ4öÔ7F—fT&–Æ—F–W2†GF6¶W"’Âââæ6Æ4öÔ7F—fT&–Æ—F–W2†FVfVæFW"•Ó°¢6öç7Bf—'7BÒ‡F&ÆR’Óâ°¢6öç7BæÖRÒ&–Æ—F–W2æf–æB‚†’ÓâF&ÆU¶Ò“°¢6öç7BfÇVRÒæÖRbbF&ÆU¶æÖUÓ°¢&WGW&âG—VöbfÇVRÓÓÒvgVæ7F–öâròfÇVR‚’¢fÇVRÇÂrs°¢Ó° ¢6öç7BæW‡BÒf–VÆBæ6ÆöæR‚“°¢ÆWB6†ævVBÒfÇ6S° ¢òòâW‡Æ–6—BvVF†W"÷FW'&–â6†÷6Vâ–âF†RT’Çv—2v–ç2à¢6öç7BvVF†W"Òf—'7B„4Ä5ôôÕõtTD„U%ô$”Ä•D”U2“°¢–b‡vVF†W"bbæW‡BçvVF†W"’²æW‡BçvVF†W"ÒvVF†W#²6†ævVBÒG'VS²Ð ¢6öç7BFW'&–âÒf—'7B„4Ä5ôôÕõDU%$”åô$”Ä•D”U2“°¢–b‡FW'&–âbbæW‡BçFW'&–â’²æW‡BçFW'&–âÒFW'&–ã²6†ævVBÒG'VS²Ð ¢òò'V–âfÆw2&Rf–VÆB×v–FS²F†R6Æ2W†V×G2F†R†öÆFW"à¢f÷"†6öç7B¶&–Æ—G’ÂfÆuÒöbö&¦V7BæVçG&–W2„4Ä5ôôÕõ%T”åôdÄu2’’°¢–b†&–Æ—F–W2æ–æ6ÇVFW2†&–Æ—G’’bbfÆr–âæW‡BbbæW‡E¶fÆuÒ’²æW‡E¶fÆuÒÒG'VS²6†ævVBÒG'VS²Ð¢Ð ¢6öç7B6–FRÒæW‡BæGF6¶W%6–FS°  ¢&WGW&â6†ævVBòæW‡B¢f–VÆC°¢Ð    ¢òò&W6W'fR6Æ7VÆFVBÖ÷fRVF—G2F‡&÷Vv‚F†R6Æ7VÆF÷"w2&V6öç7G'V7F–ær6ÆöæRà¦gVæ7F–öâ6Æ4öÕ&W&VDÖ÷fR†Ö÷fR—°¢–b†Ö÷fRåõ÷öÅ&W&VDÖ÷fR—&WGW&âÖ÷fS°¢6öç7B6ÆöæSÖÖ÷fRæ6ÆöæS°¢Ö÷fRæ6ÆöæSÖgVæ7F–öâ‚ââæ&w2—¶6öç7B6÷“Ö6ÆöæRæÇ’‡F†—2Æ&w2“¶6÷’æfÆw3×²ââçF†—2æfÆw7Ó¶6÷’æ†—G3×F†—2æ†—G3¶6÷’çG—S×F†—2çG—S¶6÷’æ'×F†—2æ'¶6÷’æ6FVv÷'“×F†—2æ6FVv÷'“·&WGW&â6Æ4öÕ&W&VDÖ÷fR†6÷’“·Ó°¢ö&¦V7BæFVf–æU&÷W'G’†Ö÷fRÂuõ÷öÅ&W&VDÖ÷fRrÇ·fÇVS§G'VWÒ“·&WGW&âÖ÷fS°§Ð ¦gVæ7F–öâ6Æ4öÕ&W6W'fTf÷&ÕfÇVW2†f÷&Ò—°¢6öç7BfÇVW3Öf÷&Òæf–æB‚v–çWBÇ6VÆV7BÇFW‡F&Vr’çFô'&’‚’æf–ÇFW"†VÃÓâVÂæÖF6†W2‚rç6WB×6VÆV7F÷"Âæf÷&ÖRÂçF÷FÂr’’æÖ†VÃÓâ‡¶VÂÇfÇVS§v–æF÷râB†VÂ’çfÂ‚’Æ6†V6¶VC¦VÂæ6†V6¶VGÒ’“°¢&WGW&â‚“Óç¶f÷"†6öç7BVçG'’öbfÇVW2—¶–b‚VçG'’æVÂæ—46öææV7FVB–6öçF–çVS·v–æF÷râB†VçG'’æVÂ’çfÂ†VçG'’çfÇVR“¶–b†VçG'’æVÂçG—SÓÓÒv6†V6¶&÷‚wÇÆVçG'’æVÂçG—SÓÓÒw&F–òr–VçG'’æVÂæ6†V6¶VCÖVçG'’æ6†V6¶VC·×Ó°§Ð ¢òò–ç7FÆÂ&Vf÷&RæF—fRDôÒ×&VG’–æ—F–Æ—¦F–öâÂæ÷BöâWfW'’6Æ7VÆF÷"F–6²à¦gVæ7F–öâ–ç7FÆÄ6Æ4ÆöDwV&G2‚—°¢–b‚v–æF÷râGÇÇG—Vöbv–æF÷rævWE6WD÷F–öç2ÓÒvgVæ7F–öâr—&WGW&ã°¢ÆWB66†SÖçVÆÃ°¢6öç7B÷&–v–æÃ×v–æF÷rævWE6WD÷F–öç3°¢v–æF÷rævWE6WD÷F–öç3ÖgVæ7F–öâ‡6WG2—¶6öç7B¶W“Õ·v–æF÷rçö¶VFW‚Çv–æF÷rç6WFFW‚Çv–æF÷rç&æFFW‚Ç6WG2Âv–æF÷râB‚r7&æFö×2r’ç&÷‚v6†V6¶VBr•Ó¶–b†66†Rbf¶W’æWfW'’‚†—FVÒÆ’“Óæ—FVÓÓÓÖ66†Ræ¶W•¶•Ò’—&WGW&â66†RçfÇVS¶6öç7BfÇVSÖ÷&–v–æÂæÇ’‡F†—2Æ&wVÖVçG2“¶66†S×¶¶W’ÇfÇVWÓ·&WGW&âfÇVS·Ó°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6†ævRrÆWfVçCÓç¶–b†WfVçBçF&vWBæÖF6†W2‚rævVâÂ6–×÷'FVE6WG2Â7&æFö×2r’–66†SÖçVÆÃ·ÒÇG'VR“°¢òò–×÷'FVB6WG26â×WFFRF†R7W'&VçBFFö&¦V7B–âÆ6Rà¢f÷"†6öç7BÖWF†öBöb²vFE6WG2rÂvÆöD7W7FöÔÆ—7BuÒ––b‡G—Vöbv–æF÷u¶ÖWF†öEÓÓÓÒvgVæ7F–öâr—¶6öç7Bfã×v–æF÷u¶ÖWF†öEÓ·v–æF÷u¶ÖWF†öEÓÖgVæ7F–öâ‚ââæ&w2—¶66†SÖçVÆÃ·&WGW&âfâæÇ’‡F†—2Æ&w2“·Ó·Ð§Ð ¢gVæ7F–öâ6Æ4öÕ&W&T6Æ7VÆF–öâ†GF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆB’°¢6öç7BÖöFRÒ6Æ4öÕ6VÆV7FVB‚“°¢6öç7B7F—fRÒ4Ä5ôôÕô$”Ä•E•ôÔôDU2æ†2†ÖöFR“° ¢f÷"†6öç7Bö¶VÖöâöb¶GF6¶W"ÂFVfVæFW%Ò’°¢–b‚ö¶VÖöãòç7V6–W2’6öçF–çVS°¢–b†7F—fR’°¢6Æ4öÕG&6´&–Æ—F–W2‡ö¶VÖöâÂ6Æ4öÔ&–Æ—G•ööÂ‡ö¶VÖöâÂÖöFR’“°¢ö¶VÖöâåõ÷öÄöÕ7FD×VÇBÒ6Æ4öÕ7FD×VÇF—Æ–W'2‡ö¶VÖöâ“°¢ÒVÇ6R–b‡ö¶VÖöâåõ÷öÄöÕG&6¶VB’°¢ö¶VÖöâåõ÷öÄöÔ&–Æ—F–W2Ò·ö¶VÖöâåõ÷öÄöÕ&VÅÒæf–ÇFW"„&ööÆVâ“²òòÖöFRöfc¢&VÂ&–Æ—G’öæÇ¢ö¶VÖöâåõ÷öÄöÕ7FD×VÇBÒçVÆÃ°¢ö¶VÖöâåõ÷öÄöÕ&÷FVåG—RÒçVÆÃ°¢Ð¢Ð¢–b‚7F—fRÇÂGF6¶W#òç7V6–W2ÇÂFVfVæFW#òç7V6–W2’&WGW&â¶GF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆGÓ° ¢òòv÷&²öâ&—fFR6÷–W3¢GG&–'WF–öâ&R×'Vç2F†—2Öç’F–ÖW2æB&ö÷7G2×W7Bæ÷B7F6°¢òòöâF†RvRw2ö&¦V7G2à¢6öç7BÒGF6¶W"æ6ÆöæR‚“°¢6öç7BBÒFVfVæFW"æ6ÆöæR‚“°¢6öç7BvöæFW%&ööÒÒf–VÆCòæ—5vöæFW%&ööÓ° ¢6Æ4öÔæWWG&Æ—¦R†ÆB“¶6Æ4öÔæWWG&Æ—¦R†BÆ“°¢òò6ÖR÷&FW"2F†RVæv–æS¢–çF–Ö–FFRÂF÷væÆöBÂ–çG&W–B7v÷&BòFVçFÆW726†–VÆBà¢6Æ4öÔ–çF–Ö–FFR†ÂB“°¢6Æ4öÔ–çF–Ö–FFR†BÂ“°¢6Æ4öÔF÷væÆöB†ÂBÂvöæFW%&ööÒ“°¢6Æ4öÔF÷væÆöB†BÂÂvöæFW%&ööÒ“°¢6Æ4öÕ6VÆd&ö÷7B†Ât–çG&W–B7v÷&BrÂvF²r“°¢6Æ4öÕ6VÆd&ö÷7B†BÂt–çG&W–B7v÷&BrÂvF²r“°¢6Æ4öÕ6VÆd&ö÷7B†ÂtFVçFÆW726†–VÆBrÂvFVbr“°¢6Æ4öÕ6VÆd&ö÷7B†BÂtFVçFÆW726†–VÆBrÂvFVbr“° ¢òò&–Æ—G’7W&W76–öâ†Vç2gFW"7v—F6‚Ö–âVffV7G2Â&Vf÷&RF†RFÖvRf÷&×VÆà¢6Æ4öÔ–væ÷&T&–Æ—F–W2†ÂBÂÖ÷fR“°¢6Æ4öÔæWWG&Æ—¦R†ÂB“°¢6Æ4öÔæWWG&Æ—¦R†BÂ“°¢f÷"†6öç7Böb¶ÂEÒ’åõ÷öÄöÕ7FD×VÇBÒ6Æ4öÕ7FD×VÇF—Æ–W'2‡“° ¢6öç7B&–Æ—F–W2Ò6Æ4öÔ7F—fT&–Æ—F–W2†“° ¢òò&÷FVâòÆ–&W&ó¢F†RW6W"&V6öÖW2F†RÖ÷fRw2G—RÂ6òFF&–Æ—G’‡v†–6‚6†V6·0¢òò†5G—R’×W7B6VR—Bâ6VRF†R†5G—Rw&W"–â6Æ4öÕG&6´&–Æ—F–W2à¢åõ÷öÄöÕ&÷FVåG—RÐ¢Ö÷fRbbçFW&G—Rbb†&–Æ—F–W2æ–æ6ÇVFW2‚u&÷FVâr’ÇÂ&–Æ—F–W2æ–æ6ÇVFW2‚tÆ–&W&òr’¢ò6Æ4öÔf–æÄÖ÷fUG—R†&–Æ—F–W2ÂÖ÷fR¢¢çVÆÃ°¢Båõ÷öÄöÕ&÷FVåG—RÒçVÆÃ° ¢òòÖ÷fRVF—G3¢6¶–ÆÂÆ–æ²†Ö‚†—G2’æBÆöær&V6‚†æò6öçF7BÓâæòF÷Vv‚6Æw2À¢òòfÇVfg’ÂVç6VVâf—7Bâââ’à¢ÆWB&W&VDÖ÷fRÒÖ÷fS°¢–b†Ö÷fR’°¢6öç7B&ævRÒ&–Æ—F–W2æ–æ6ÇVFW2‚u6¶–ÆÂÆ–æ²r¢òævVãòæÖ÷fW3òævWCòâ‡Fõ6V&6„–B†Ö÷fRææÖR’“òæ×VÇF–†—B¢çVÆÃ°¢6öç7B6¶–ÆÄÆ–æ²Ò'&’æ—4'&’‡&ævR’bbÖ÷fRæ†—G2ÓÒ&ævU³Ó°¢6öç7BÆöæu&V6‚Ò&–Æ—F–W2æ–æ6ÇVFW2‚tÆöær&V6‚r’bbÖ÷fRæfÆw3òæ6öçF7C° ¢–b‡6¶–ÆÄÆ–æ²ÇÂÆöæu&V6‚’°¢&W&VDÖ÷fRÒÖ÷fRæ6ÆöæR‚“°¢–b‡6¶–ÆÄÆ–æ²’&W&VDÖ÷fRæ†—G2Ò&ævU³Ó°¢–b†Æöæu&V6‚’°¢&W&VDÖ÷fRæfÆw2Òö&¦V7Bæ76–vâ‡·ÒÂ&W&VDÖ÷fRæfÆw2“°¢FVÆWFR&W&VDÖ÷fRæfÆw2æ6öçF7C°¢Ð¢Ð¢Ð ¢–b‡&W&VDÖ÷fRÓÖÖ÷fR–6Æ4öÕ&W&VDÖ÷fR‡&W&VDÖ÷fR“°¢&WGW&â¶GF6¶W#¢ÂFVfVæFW#¢BÂÖ÷fS¢&W&VDÖ÷fRÂf–VÆC¢6Æ4öÔf–VÆDg&öÔ&–Æ—F–W2†f–VÆBÂÂB—Ó°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒGG&–'WF–öã¢öæÇ’Æ—7B&–Æ—F–W2F†B6†ævRF†R&W7VÇBÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâ6Æ4öÕ&W7VÇE6–væGW&R‡&W7VÇB’°¢6öç7BFW62Òö&¦V7Bæ76–vâ‡·ÒÂ&W7VÇBç&tFW62“°¢FVÆWFRFW62æGF6¶W$&–Æ—G“°¢FVÆWFRFW62æFVfVæFW$&–Æ—G“°¢G'’°¢&WGW&â¥4ôâç7G&–æv–g’…·&W7VÇBæFÖvRÂFW65Ò“°¢Ò6F6‚†R’°¢&WGW&â7G&–ær‡&W7VÇBæFÖvR“°¢Ð¢Ð ¢6öç7B6Æ4öÔFV'VrÒ‚ââæ&w2’Óâ²–b‡v–æF÷råõ÷öÄöÔFV'Vr’6öç6öÆRæÆör„ÄôrÂââæ&w2“²Ó° ¢gVæ7F–öâ6Æ4öÔææ÷FFU&W7VÇB‡&W7VÇBÂGF6¶W"ÂFVfVæFW"Â'Vâ’°¢6öç7B&6RÒ6Æ4öÕ&W7VÇE6–væGW&R‡&W7VÇB“° ¢òò6öÆÆV7B6æF–FFW2f÷"$õD‚6–FW2&Vf÷&Rç’&R×'VâF÷V6†W2F†RVW'’6WG2à¢6öç7BF&vWG2Ò°¢¶GF6¶W"Â&W7VÇBæGF6¶W"ÂvGF6¶W$&–Æ—G’rÂvGF6¶W"uÒÀ¢¶FVfVæFW"Â&W7VÇBæFVfVæFW"ÂvFVfVæFW$&–Æ—G’rÂvFVfVæFW"uÒÀ¢ÒæÖ‚…¶–çWBÂW6VBÂ¶W’ÂÆ&VÅÒ’Óâ°¢–b‚–çWCòåõ÷öÄöÕG&6¶VB’°¢6Æ4öÔFV'Vr†Æ&VÂÂw6¶—VC¢–çWBæ÷BG&6¶VBr“°¢&WGW&âçVÆÃ°¢Ð¢–b‚W6VCòåõ÷öÄöÕG&6¶VB’°¢òòF†R6Æ2w26ÆöæRÆ÷7B÷W"G&6¶–æs¢W†6ÇW6–öç26âwBv÷&²Â6ò¶VWF†RæF—fRFW‡Bà¢6Æ4öÕ7W÷'Bæ6ÆöæTÆ÷7BÒG'VS°¢6Æ4öÔFV'Vr†Æ&VÂÂw6¶—VC¢&W7VÇB6ÆöæRæ÷BG&6¶VBr“°¢&WGW&âçVÆÃ°¢Ð ¢6öç7B7F—fRÒ6Æ4öÔ7F—fT&–Æ—F–W2†–çWB“°¢6öç7BVW&–VBÒ7F—fRæf–ÇFW"€¢†’Óâ–çWBåõ÷öÄöÕVW&–VBæ†2†’ÇÂ4Ä5ôôÕõ$U$TEô$”Ä•D”U2æ†2†¢“°¢òò–bæ÷F†–ærv2&V6÷&FVBÂFöâwBG'W7BF†R&Vf–ÇFW#¢FW7BWfW'—F†–ærà¢&WGW&â¶–çWBÂ¶W’ÂÆ&VÂÂ7F—fRÂ6æF–FFW3¢VW&–VBæÆVæwF‚òVW&–VB¢7F—fWÓ°¢Ò“° ¢f÷"†6öç7BBöbF&vWG2’°¢–b‚B’6öçF–çVS°¢G'’°¢6öç7BffV7F–ærÒµÓ°¢f÷"†6öç7B&–Æ—G’öbBæ6æF–FFW2’°¢Bæ–çWBåõ÷öÄöÔW†6ÇVFVBÒ&–Æ—G“°¢G'’°¢–b†6Æ4öÕ&W7VÇE6–væGW&R‡'Vâ‚’’ÓÒ&6R’ffV7F–ærçW6‚†&–Æ—G’“°¢Òf–æÆÇ’°¢Bæ–çWBåõ÷öÄöÔW†6ÇVFVBÒçVÆÃ°¢Bæ–çWBåõ÷öÄöÕ7FD×VÇBÒ6Æ4öÕ7FD×VÇF—Æ–W'2‡Bæ–çWB“°¢Ð¢Ð ¢6Æ4öÔFV'Vr‡BæÆ&VÂÂ¶7F—fS¢Bæ7F—fRÂ6æF–FFW3¢Bæ6æF–FFW2ÂffV7F–æwÒ“°¢–b†ffV7F–æræÆVæwF‚’&W7VÇBç&tFW65·Bæ¶W•ÒÒffV7F–æræ¦ö–â‚rr“°¢VÇ6RFVÆWFR&W7VÇBç&tFW65·Bæ¶W•Ó°¢Ò6F6‚†W'&÷"’°¢6öç6öÆRæW'&÷"„ÄôrÂGG&–'WF–öâf–ÆVBf÷"G·BæÆ&VÇÓ¦ÂW'&÷"“°¢Ð¢Ð¢Ð   ¢gVæ7F–öâ–ç7FÆÄ6Æ4öÔ&–Æ—G•7W÷'B‚’°¢–b†6Æ4öÕ7W÷'Bæö²’&WGW&âG'VS° ¢6öç7Bf–ÂÒ‡&V6öâ’Óâ²6Æ4öÕ7W÷'Bç&V6öâÒ&V6öã²&WGW&âfÇ6S²Ó°¢6öç7Bç2Òv–æF÷ræ6Æ3°¢6öç7B&÷FòÒç3òåö¶VÖöãòç&÷F÷G—S° ¢–b‚ç2’&WGW&âf–Â‚wv–æF÷ræ6Æ2—2æ÷BFVf–æVB–WBr“°¢–b‚&÷Fò’&WGW&âf–Â‚v6Æ2åö¶VÖöâç&÷F÷G—R—2Ö—76–ærr“°¢–b‡G—Vöb&÷Fòæ6ÆöæRÓÒvgVæ7F–öâr’&WGW&âf–Â‚uö¶VÖöâç&÷F÷G—Ræ6ÆöæR—2Ö—76–ærr“°¢–b‡G—Vöbç2æ6Æ7VÆFRÓÒvgVæ7F–öâr’&WGW&âf–Â‚v6Æ2æ6Æ7VÆFR—2Ö—76–ærr“° ¢6öç7B÷&–v–æÄ6Æ7VÆFRÒ6Æ4öÕv—F…¦W&ôFVfVç6R†ç2Âç2æ6Æ7VÆFR“°¢6öç7Bw&VBÒgVæ7F–öâ†vVâÂGF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆBÂââç&W7B’°¢–b†6Æ4öÔ÷&FW&VB‚’ç6öÖR†ÖöFSÓçöÄ6Æ4Gfæ6VBæ†2†ÖöFR’’ÇÂ†6Æ4öÔvVäçVÖ&W"‚“ÓÓÓ’be²w6†&VG÷vW"rÂwö¶V&–Æ—F–W2uÒç6öÖR†ÖöFSÓæ6Æ4öÔ†2†ÖöFR’’’’&WGW&â÷&–v–æÄ6Æ7VÆFRæ6ÆÂ†ç2ÆvVâÆGF6¶W"ÆFVfVæFW"ÆÖ÷fRÆf–VÆBÂââç&W7B“°¢6öç7B7F—fRÒ6Æ4öÔ&–Æ—G”ÖöFR‚“°¢–b‚7F—fRbbGF6¶W#òåõ÷öÄöÕG&6¶VBbbFVfVæFW#òåõ÷öÄöÕG&6¶VB’°¢&WGW&â÷&–v–æÄ6Æ7VÆFRæ6ÆÂ†ç2ÂvVâÂGF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆBÂââç&W7B“°¢Ð¢6Æ4öÕ7W÷'Bæ6ÆÇ2²³°¢6Æ4öÕ7W÷'Bæ6ÆöæTÆ÷7BÒfÇ6S°¢6Æ4öÔFV'Vr‚ww&W"6ÆÆVBÂÖöFRÒrÂ6Æ4öÕ6VÆV7FVB‚’ÇÂr†æöæR’r“°  ¢6öç7B'VâÒ‚’Óâ°¢ÆWB&W&VBÒ¶GF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆGÓ°¢G'’°¢&W&VBÒ6Æ4öÕ&W&T6Æ7VÆF–öâ†GF6¶W"ÂFVfVæFW"ÂÖ÷fRÂf–VÆB“°¢Ò6F6‚†W'&÷"’°¢6öç6öÆRæW'&÷"„ÄôrÂt&–Æ—G’&W&F–öâf–ÆVC¢rÂW'&÷"“°¢Ð¢&WGW&â÷&–v–æÄ6Æ7VÆFRæ6ÆÂ€¢ç2ÂvVâÂ&W&VBæGF6¶W"Â&W&VBæFVfVæFW"Â&W&VBæÖ÷fRÂ&W&VBæf–VÆBÂââç&W7@¢“°¢Ó° ¢–b‚7F—fR’&WGW&â'Vâ‚“° ¢f÷"†6öç7Böb¶GF6¶W"ÂFVfVæFW%Ò’òåõ÷öÄöÕVW&–VCòæ6ÆV"‚“°¢6öç7B&W7VÇBÒ'Vâ‚“°¢–b‡&W7VÇCòç&tFW62’°¢G'’°¢6Æ4öÔææ÷FFU&W7VÇB‡&W7VÇBÂGF6¶W"ÂFVfVæFW"Â'Vâ“°¢Ò6F6‚†W'&÷"’°¢6öç6öÆRæW'&÷"„ÄôrÂt&–Æ—G’GG&–'WF–öâf–ÆVC¢rÂW'&÷"“°¢Ð¢Ð¢&WGW&â&W7VÇC°¢Ó° ¢òòæÖW76Rö&¦V7G2'V–ÇB'’E2÷vV'6²&RögFVâvWGFW"ÖöæÇ’âG'’F†RÆ–à¢òò76–væÖVçBÂF†VâFVf–æU&÷W'G’ÂF†Vâ&÷‡’÷fW"v–æF÷ræ6Æ2à¢ÆWB–ç7FÆÆVBÒfÇ6S°¢G'’²ç2æ6Æ7VÆFRÒw&VC²–ç7FÆÆVBÒç2æ6Æ7VÆFRÓÓÒw&VC²Ò6F6‚†R’²ò¢&VBÖöæÇ’¢òÐ¢–b‚–ç7FÆÆVB’°¢G'’°¢ö&¦V7BæFVf–æU&÷W'G’†ç2Âv6Æ7VÆFRrÂ·fÇVS¢w&VBÂ6öæf–wW&&ÆS¢G'VRÂw&—F&ÆS¢G'VWÒ“°¢–ç7FÆÆVBÒç2æ6Æ7VÆFRÓÓÒw&VC°¢Ò6F6‚†R’²ò¢æöâÖ6öæf–wW&&ÆR¢òÐ¢Ð¢–b‚–ç7FÆÆVB’°¢G'’°¢v–æF÷ræ6Æ2ÒæWr&÷‡’†ç2Â°¢vWC¢‡F&vWBÂ¶W’Â&V6V—fW"’Óâ†¶W’ÓÓÒv6Æ7VÆFRròw&VB¢&VfÆV7BævWB‡F&vWBÂ¶W’Â&V6V—fW"’’À¢Ò“°¢–ç7FÆÆVBÒv–æF÷ræ6Æ2æ6Æ7VÆFRÓÓÒw&VC°¢Ò6F6‚†R’²ò¢v–æF÷ræ6Æ2æ÷Bw&—F&ÆR¢òÐ¢Ð¢–b‚–ç7FÆÆVB’&WGW&âf–Â‚v6Æ2æ6Æ7VÆFR6÷VÆBæ÷B&Rw&VB‡&VBÖöæÇ’æÖW76R’r“° ¢6Æ4öÕ7W÷'Bæö²ÒG'VS°¢6Æ4öÕ7W÷'Bç&V6öâÒrs°¢6öç6öÆRæ–æfò„ÄôrÂt&–Æ—G’ÖöFW2–ç7FÆÆVBr“°¢&WGW&âG'VS°¢Ð ¢gVæ7F–öâ6Æ4öÕ7FGW4ÖW76vR‚’°¢–b†6Æ4öÔ÷&FW&VB‚’ç6öÖR†ÖöFSÓçöÄ6Æ4Gfæ6VBæ†2†ÖöFR’’’&WGW&âöÄ6Æ4ÆöDW'&÷"òtôÒ6Æ7VÆF–öâVæf–Æ&ÆS¢r·öÄ6Æ4ÆöDW'&÷"¢rs°¢–b‚6Æ4öÔ&–Æ—G”ÖöFR‚’’&WGW&ârs°¢–b‚6Æ4öÕ7W÷'Bæö²’&WGW&â&–Æ—G’ÖöFW2&Ræ÷B7F—fS¢G¶6Æ4öÕ7W÷'Bç&V6öçÖ°¢–b†6Æ4öÕ7W÷'Bæ6ÆöæTÆ÷7B’&WGW&ât&–Æ—G’ÖöFW3¢F†R6Æ26ÆöæW2ö¼:–Ööâv—F†÷WB¶VW–ærF†V—"&–Æ—G’ööÂÂ6òöæÇ’F†R6VÆV7FVB&–Æ—G’Æ–W2âs°¢–b†6Æ4öÕ7W÷'BææWfW$6ÆÆVB’&WGW&ât&–Æ—G’ÖöFW3¢6Æ2æ6Æ7VÆFRv2w&VB'WBF†RvRæWfW"6ÆÆVBF†Rw&W"†—BW6W2F–ffW&VçB&VfW&Væ6R’âs°¢&WGW&ârs°¢Ð ¢gVæ7F–öâ6Æ4öÔÆÄ&–Æ—G”æÖW2‚’°¢6öç7BæÖW2ÒæWr6WB‚“°¢f÷"†6öç7Bâöbv–æF÷ræ6Æ3òä$”Ä•D”U3òå¶6Æ4öÔvVäçVÖ&W"‚•ÒÇÂµÒ’–b†â’æÖW2æFB†â“°¢G'’°¢f÷"†6öç7Böb6Æ4öÔvVæW&F–öâ‚“òæ&–Æ—F–W2ÇÂµÒ’–b†òææÖR’æÖW2æFB†ææÖR“°¢Ò6F6‚†R’²ò¢æ÷B—FW&&ÆR–âF†—2'V–ÆB¢òÐ¢&WGW&â²ââææÖW5Òç6÷'B‚†Â"’ÓâæÆö6ÆT6ö×&R†"’“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ6†&VB÷vW"T’ÒÒÒÒÒÒÒÒÒÐ ¢6öç7B6Æ4öÕ6†&VDÆ—7BÒ†w&÷W’Óâ°¢G'’²&WGW&â¥4ôâç'6R†w&÷WæFF6WBæ&–Æ—F–W2ÇÂuµÒr“²Ò6F6‚†R’²&WGW&âµÓ²Ð¢Ó° ¢gVæ7F–öâ6Æ4öÕ6†&VD&–Æ—F–W2‡6–FR’°¢6öç7Bw&÷WÒFö7VÖVçBçVW'•6VÆV7F÷"†çöÂÖöÒ×6†&VBÖw&÷W¶FF×6–FSÒ"G·6–FWÒ%Ö“°¢&WGW&âw&÷Wò6Æ4öÕ6†&VDÆ—7B†w&÷W’¢µÓ°¢Ð ¢gVæ7F–öâ6Æ4öÔf–ÆÄ&–Æ—G”FFÆ—7B‚’°¢ÆWBÆ—7BÒFö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂÖöÒÖ&–Æ—G’ÖÆ—7Br“°¢–b‚Æ—7B’°¢Æ—7BÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vFFÆ—7Br“°¢Æ—7Bæ–BÒwöÂÖöÒÖ&–Æ—G’ÖÆ—7Bs°¢Fö7VÖVçBæ&öG’æVæD6†–ÆB†Æ—7B“°¢Ð¢6öç7BæÖW2Ò6Æ4öÔÆÄ&–Æ—G”æÖW2‚“°¢6öç7B¶W’ÒG¶6Æ4öÔvVäçVÖ&W"‚—×ÂG¶æÖW2æÆVæwF‡Ö°¢–b†Æ—7BæFF6WBæ¶W’ÓÒ¶W’’°¢Æ—7Bç&WÆ6T6†–ÆG&Vâ†æWr÷F–öâ‚tWfW'—F†–ærrÂtWfW'—F†–ærr’ÆæWr÷F–öâ‚t6ÆV"ÆÂrÂt6ÆV"ÆÂr’ÂââææÖW2æÖ‚†æÖR’Óâ°¢6öç7B÷F–öâÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v÷F–öâr“°¢÷F–öâçfÇVRÒæÖS°¢&WGW&â÷F–öã°¢Ò’“°¢Æ—7BæFF6WBæ¶W’Ò¶W“°¢Ð¢&WGW&âæÖW2æÆVæwFƒ°¢Ð ¢gVæ7F–öâ6Æ4öÕ&VæFW%6†&VD6†—2†w&÷W’°¢w&÷WçVW'•6VÆV7F÷"‚rçöÂÖöÒÖ6†—2r’ç&WÆ6T6†–ÆG&Vâ€¢ââæ6Æ4öÕ6†&VDÆ—7B†w&÷W’æÖ‚†æÖR’Óâ°¢6öç7B6†—ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“°¢6†—çG—RÒv'WGFöâs°¢6†—æ6Æ74æÖRÒv'FâöÂÖöÒÖ6†—s°¢6†—æFF6WBæ&–Æ—G’ÒæÖS°¢6†—çF—FÆRÒt6Æ–6²Fò&VÖ÷fRs°¢6†—çFW‡D6öçFVçBÒG¶æÖWÒ9v°¢6†—ç7G–ÆRæ775FW‡BÒwv–GFƒ¦WFó·FF–æs£Ó'ƒ¶Ö&v–ã£7‚7‚¶föçB×6—¦S£ƒ¶Æ–æRÖ†V–v‡C£‡ƒ²s°¢&WGW&â6†—°¢Ò¢“°¢Ð ¢gVæ7F–öâ6Æ4öÔ'V–ÆE6†&VE&÷r‡6–FRÂf÷&ÒÂfÆÆ&6´æ6†÷"’°¢6öç7Bw&÷WÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢w&÷Wæ6Æ74æÖRÒw6VÆV7BöÂÖöÒ×6†&VBÖw&÷Ws°¢w&÷WæFF6WBç6–FRÒ6–FS°¢w&÷WæFF6WBæ&–Æ—F–W2ÒuµÒs°¢w&÷Wç7G–ÆRæF—7Æ’ÒvæöæRs° ¢6öç7BÆ&VÂÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“°¢Æ&VÂçFW‡D6öçFVçBÒuFVÒ&–Æ—F–W2s° ¢6öç7B–çWBÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“°¢–çWBçG—RÒwFW‡Bs°¢–çWBæ6Æ74æÖRÒw6VÆV7Bs°¢–çWBç6WDGG&–'WFR‚vÆ—7BrÂwöÂÖöÒÖ&–Æ—G’ÖÆ—7Br“°¢–çWBçÆ6V†öÆFW"Òrs°¢–çWBæWFö6ö×ÆWFRÒvöâs°¢–çWBç7G–ÆRçv–GF‚ÒsC‚s° ¢6öç7B6†—2ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢6†—2æ6Æ74æÖRÒwöÂÖöÒÖ6†—2s° ¢w&÷WæVæB†Æ&VÂÂrrÂ–çWBÂ6†—2“° ¢6öç7B6†ævVBÒ‚’ÓâFö7VÖVçBæF—7F6„WfVçB†æWr7W7FöÔWfVçB‚wöÂ×6†&VBÖ6†ævRrÂ¶FWF–Ã¢·6–FW×Ò’“° ¢6öç7BFBÒ‚’Óâ°¢6öç7BG—VBÒ–çWBçfÇVRçG&–Ò‚“°¢–b‚G—VB’&WGW&ã°¢–b‡Fõ6V&6„–B‡G—VB“ÓÓÒv6ÆV&ÆÂr—¶w&÷WæFF6WBæ&–Æ—F–W3ÒuµÒs¶–çWBçfÇVSÒrs¶6Æ4öÕ&VæFW%6†&VD6†—2†w&÷W“¶6†ævVB‚“·&WGW&ã·Ð¢–b‡Fõ6V&6„–B‡G—VB“ÓÓÒvWfW'—F†–ærr—°¢w&÷WæFF6WBæ&–Æ—F–W3Ô¥4ôâç7G&–æv–g’…²ââææWr6WB…²ââæ6Æ4öÕ6†&VDÆ—7B†w&÷W’ÂââçöÄ6Æ4WfW'—F†–ær‚v&–Æ—F–W2r•Ò•Ò“°¢–çWBçfÇVSÒrs¶6Æ4öÕ&VæFW%6†&VD6†—2†w&÷W“¶6†ævVB‚“·&WGW&ã°¢Ð¢6öç7BÖF6‚Ò6Æ4öÔÆÄ&–Æ—G”æÖW2‚’æf–æB‚†â’ÓâFõ6V&6„–B†â’ÓÓÒFõ6V&6„–B‡G—VB’“°¢–b‚ÖF6‚’²–çWBç7G–ÆRæ÷WFÆ–æRÒs7‚6öÆ–B633“&"s²&WGW&ã²Ð¢–çWBç7G–ÆRæ÷WFÆ–æRÒv7W'6÷#¢ö–çFW"s° ¢6öç7BÆ—7BÒ6Æ4öÕ6†&VDÆ—7B†w&÷W“°¢–b‚Æ—7Bæ–æ6ÇVFW2†ÖF6‚’’°¢Æ—7BçW6‚†ÖF6‚“°¢w&÷WæFF6WBæ&–Æ—F–W2Ò¥4ôâç7G&–æv–g’†Æ—7B“°¢6Æ4öÕ&VæFW%6†&VD6†—2†w&÷W“°¢6†ævVB‚“°¢Ð¢–çWBçfÇVRÒrs°¢Ó° ¢–çWBæFDWfVçDÆ—7FVæW"‚v6†ævRrÂFB“°¢–çWBæFDWfVçDÆ—7FVæW"‚v¶W–F÷vârÂ†WfVçB’Óâ°¢–b†WfVçBæ¶W’ÓÓÒtVçFW"r’²WfVçBç&WfVçDFVfVÇB‚“²FB‚“²Ð¢Ò“°¢–çWBæFDWfVçDÆ—7FVæW"‚v–çWBrÂ‚’Óâ²–çWBç7G–ÆRæ÷WFÆ–æRÒrs²Ò“° ¢w&÷WæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ†WfVçB’Óâ°¢6öç7B6†—ÒWfVçBçF&vWBæ6Æ÷6W7B‚rçöÂÖöÒÖ6†—r“°¢–b‚6†—’&WGW&ã°¢w&÷WæFF6WBæ&–Æ—F–W2Ò¥4ôâç7G&–æv–g’†6Æ4öÕ6†&VDÆ—7B†w&÷W’æf–ÇFW"‚†’ÓâÓÒ6†—æFF6WBæ&–Æ—G’’“°¢6Æ4öÕ&VæFW%6†&VD6†—2†w&÷W“°¢6†ævVB‚“°¢Ò“° ¢òò–æF–6FRF†B&–Æ—G’6†—2&R6Æ–6¶&ÆRà¢w&÷WæFDWfVçDÆ—7FVæW"‚vÖ÷W6V÷fW"rÂ†WfVçB’Óâ°¢6öç7B6†—ÒWfVçBçF&vWBæ6Æ÷6W7B‚rçöÂÖöÒÖ6†—r“°¢–b†6†—’6†—ç7G–ÆRæ7W'6÷"Òwö–çFW"s°¢Ò“° ¢6öç7B&–Æ—G•&÷rÒf÷&ÓòçVW'•6VÆV7F÷"‚ræ&–Æ—G’r“òæ6Æ÷6W7B‚ræ–æfòÖw&÷Wr“°¢†&–Æ—G•&÷rÇÂfÆÆ&6´æ6†÷"’æ–ç6W'DF¦6VçDVÆVÖVçB‚vgFW&VæBrÂw&÷W“°¢&WGW&âw&÷W°¢Ð ¢òò&–Æ—F–W2W"7V6–W2Âg&öÒF†R6Æ7VÆF÷"w2÷vâFFÅU26†÷vF÷vâw2ö¶VFW‚æ§6öà¢òò‡F†R6Æ7VÆF÷"w2FFÖ’öæÇ’Æ—7B7V6–W2rf—'7B&–Æ—G’’à¢ÆWB6Æ4öÕ4FW‚ÒçVÆÃ°¢ÆWB6Æ4öÕ4FW…&WVW7FVBÒfÇ6S° ¢gVæ7F–öâ6Æ4öÔÆöE4FW‚†öäÆöB’°¢–b†6Æ4öÕ4FW‚ÇÂ6Æ4öÕ4FW…&WVW7FVB’&WGW&ã°¢6Æ4öÕ4FW…&WVW7FVBÒG'VS°¢fWF6‚‚v‡GG3¢ò÷Æ’çö¶VÖöç6†÷vF÷vâæ6öÒöFF÷ö¶VFW‚æ§6öâr¢çF†Vâ‚‡&W7öç6R’Óâ&W7öç6Ræ§6öâ‚’¢çF†Vâ‚†FF’Óâ°¢6Æ4öÕ4FW‚ÒFF°¢öäÆöB‚“°¢Ò¢æ6F6‚‚†W'&÷"’Óâ°¢6Æ4öÕ4FW…&WVW7FVBÒfÇ6S°¢6öç6öÆRçv&â„ÄôrÂt6÷VÆBæ÷BÆöBö¼:–FW‚&–Æ—F–W3¢rÂW'&÷"“°¢Ò“°¢Ð ¢gVæ7F–öâ6Æ4öÕ7V6–W4&–Æ—G”Æ—7B‡7V6–W2’°¢6öç7BæÖW2ÒæWr6WB‚“°¢6öç7B÷vâÒ7V6–W3òæ&–Æ—F–W3°¢f÷"†6öç7BæÖRöb'&’æ—4'&’†÷vâ’ò÷vâ¢ö&¦V7BçfÇVW2†÷vâÇÂ·Ò’’°¢–b†æÖR’æÖW2æFB†æÖR“°¢Ð¢6öç7BW‡G&Ò6Æ4öÕ4FWƒòå·Fõ6V&6„–B‡7V6–W3òææÖR•Óòæ&–Æ—F–W3°¢f÷"†6öç7BæÖRöbö&¦V7BçfÇVW2†W‡G&ÇÂ·Ò’’°¢–b†æÖR’æÖW2æFB†æÖR“°¢Ð¢&WGW&â²ââææÖW5Ó°¢Ð ¢6öç7B6Æ4öÕ7V6–W4&–Æ—F–W2Ò‡ö¶VÖöâ’Óâ6Æ4öÕ7V6–W4&–Æ—G”Æ—7B‡ö¶VÖöãòç7V6–W2“° ¢òò6¶–ÆÂÆ–æ²—2F†RöæR&–Æ—G’F†RÖ÷fR6öç7G'V7F÷"&VG2Â6ò—BæVVG2ÖçVÂçVFvRà¢gVæ7F–öâ6Æ4öÔÇ•6¶–ÆÄÆ–æ²‡ö¶VÖöâ’°¢–b‚ö¶VÖöâåõ÷öÄöÔ&–Æ—F–W3òæ–æ6ÇVFW2‚u6¶–ÆÂÆ–æ²r’’&WGW&ã°¢f÷"†6öç7BÖ÷fRöbö¶VÖöâæÖ÷fW2ÇÂµÒ’°¢–b‚Ö÷fRÇÂG—VöbÖ÷fRÓÒvö&¦V7BrÇÂÖ÷fRææÖRÓÓÒr„æòÖ÷fR’r’6öçF–çVS°¢6öç7B&ævRÒö¶VÖöâævVãòæÖ÷fW3òævWCòâ‡Fõ6V&6„–B†Ö÷fRææÖR’“òæ×VÇF–†—C°¢–b„'&’æ—4'&’‡&ævR’’Ö÷fRæ†—G2Ò&ævU³Ó°¢Ð¢Ð ¢òòÖ¶W2ö¼:–Ööâ&†fR"6WfW&Â&–Æ—F–W2Böæ6Râv†VâF†R6Æ7VÆF÷"&VG0¢òòF†R&–Æ—G’–ÖÖVF–FVÇ’gFW"7V66W76gVÂ†4&–Æ—G’‚’6†V6²Fò'V–ÆB—G0¢òòFW67&—F–öâÂ&W÷'BF†R6ö×ÆWFR7F—fR6WB6ò6÷–VB6Æ726†÷rö¼:–&–Æ—F–W0¢òòf÷"&÷F‚6–FW2Âæ÷BöæÇ’F†R&–Æ—G’F†B†VæVBFò&R6†V6¶VBf—'7Bà ¢gVæ7F–öâ6Æ4öÔ6÷•G&6¶–ær†g&öÒÂFò’°¢6Æ4öÕG&6´&–Æ—F–W2‡FòÂg&öÒåõ÷öÄöÔ&–Æ—F–W2ÇÂµÒ“°¢Fòåõ÷öÄöÔ6ÆV&VBÒg&öÒåõ÷öÄöÔ6ÆV&VC°¢Fòåõ÷öÄöÔW†6ÇVFVBÒg&öÒåõ÷öÄöÔW†6ÇVFVC°¢Fòåõ÷öÄöÕ6†&VBÒg&öÒåõ÷öÄöÕ6†&VC°¢Fòåõ÷öÄöÕVW&–VBÒg&öÒåõ÷öÄöÕVW&–VC°¢Fòåõ÷öÄöÕ7FD×VÇBÒg&öÒåõ÷öÄöÕ7FD×VÇC°¢Fòåõ÷öÄöÕ&VÄöâÒg&öÒåõ÷öÄöÕ&VÄöã°¢Fòåõ÷öÄöÕ&÷FVåG—RÒg&öÒåõ÷öÄöÕ&÷FVåG—S°¢6Æ4öÔÇ•7FD×VÇB‡Fò“°¢Ð ¢gVæ7F–öâ6Æ4öÕG&6´&–Æ—F–W2‡ö¶VÖöâÂ&–Æ—F–W2’°¢ö¶VÖöâåõ÷öÄöÔ&–Æ—F–W2Ò&–Æ—F–W2ç6Æ–6R‚“°¢–b‡ö¶VÖöâåõ÷öÄöÕG&6¶VB’&WGW&ã° ¢ö¶VÖöâåõ÷öÄöÕG&6¶VBÒG'VS°¢ö¶VÖöâåõ÷öÄöÕ&VÂÒö¶VÖöâæ&–Æ—G“²òò&VB$Tdõ$R&VFVf–æ–æp¢ö¶VÖöâåõ÷öÄöÕ&VÄöâÒö¶VÖöâæ&–Æ—G”öã²òòF†RvRw26†V6¶&÷‚fÇVP¢ö¶VÖöâåõ÷öÄöÔ6ÆV&VBÒfÇ6S°¢ö¶VÖöâåõ÷öÄöÔW†6ÇVFVBÒçVÆÃ²òòÆVfRÖöæRÖ÷WB&ö&P¢ö¶VÖöâåõ÷öÄöÕVW&–VBÒæWr6WB‚“²òò6†&VBv—F‚6ÆöæW0¢ö¶VÖöâåõ÷öÄöÕ6†&VBÒö¶VÖöâåõ÷öÄöÕ6†&VBÇÂµÓ°¢ö¶VÖöâåõ÷öÄöÕ7FD×VÇBÒçVÆÃ°¢ö¶VÖöâåõ÷öÄöÔÆ7BÒçVÆÃ²òòÆ7B&–Æ—G’†4&–Æ—G’‚’6–B–W2Fð¢ö¶VÖöâåõ÷öÄöÕ&÷FVåG—RÒçVÆÃ° ¢ö&¦V7BæFVf–æU&÷W'G’‡ö¶VÖöâÂv†4&–Æ—G’rÂ¶6öæf–wW&&ÆS¢G'VRÂw&—F&ÆS¢G'VRÂfÇVS¢6Æ4öÔ†4&–Æ—G—Ò“° ¢òò&÷FVâòÆ–&W&ó¢&W÷'BF†RÖ÷fRw2G—R2öæRöbF†RW6W"w2G—W26ð¢òòFF&–Æ—G’w2†5G—R†Ö÷fRçG—R’6†V6²76W2âöæÇ’F†BW†7BG—RÂ6ð¢òòw&÷VæF–ær††5G—R‚tfÇ––ærr’’æBFW&6†V6·2&RVçF÷V6†VBà¢6öç7B&÷Fô†5G—RÒö&¦V7BævWE&÷F÷G—Töb‡ö¶VÖöâ’æ†5G—S°¢–b‡G—Vöb&÷Fô†5G—RÓÓÒvgVæ7F–öâr’°¢ö&¦V7BæFVf–æU&÷W'G’‡ö¶VÖöâÂv†5G—RrÂ°¢6öæf–wW&&ÆS¢G'VRÂw&—F&ÆS¢G'VRÀ¢fÇVS¢gVæ7F–öâ‚ââçG—W2’°¢–b‡&÷Fô†5G—RæÇ’‡F†—2ÂG—W2’’&WGW&âG'VS°¢6öç7BBÒF†—2åõ÷öÄöÕ&÷FVåG—S°¢&WGW&âBbbF†—2çFW&G—RbbG—W2æ–æ6ÇVFW2‡B“°¢ÒÀ¢Ò“°¢Ð ¢òòF†R6Æ7VÆF÷"6ÆöæW2–ç6–FR6Æ7VÆFR‚’†æBf÷"&VçFÂ&öæBw26†–ÆB’À¢òò6òWfW'’6ÆöæR×W7B6''’F†R&–Æ—G’ööÂFöòà¢6öç7B&÷Fô6ÆöæRÒö¶VÖöâæ6ÆöæS°¢–b‡G—Vöb&÷Fô6ÆöæRÓÓÒvgVæ7F–öârbb&÷Fô6ÆöæRåõ÷öÄ&–Æ—G”6ÆöæUw&VB’°¢6öç7BG&6¶VD6ÆöæRÒgVæ7F–öâ‚ââæ&w2’°¢6öç7B6ÆöæRÒ&÷Fô6ÆöæRæÇ’‡F†—2Â&w2“°¢–b†6ÆöæRbbF†—2åõ÷öÄöÕG&6¶VB’6Æ4öÔ6÷•G&6¶–ær‡F†—2Â6ÆöæR“°¢&WGW&â6ÆöæS°¢Ó°¢G&6¶VD6ÆöæRåõ÷öÄ&–Æ—G”6ÆöæUw&VBÒG'VS°¢ö&¦V7BæFVf–æU&÷W'G’‡ö¶VÖöâÂv6ÆöæRrÂ¶6öæf–wW&&ÆS¢G'VRÂw&—F&ÆS¢G'VRÂfÇVS¢G&6¶VD6ÆöæWÒ“°¢Ð ¢ö&¦V7BæFVf–æU&÷W'G’‡ö¶VÖöâÂv&–Æ—G’rÂ°¢6öæf–wW&&ÆS¢G'VRÀ¢VçVÖW&&ÆS¢G'VRÀ¢vWB‚’°¢–b‡v–æF÷råõ÷öÄöÕG&6R’°¢6öç6öÆRæFV'Vr„ÄôrÂvF—&V7Bæ&–Æ—G’&VC¢rÂæWrW'&÷"‚’ç7F6²ç7Æ—B‚uÆâr’ç6Æ–6Rƒ"ÂB’æ¦ö–â‚rÂr’“°¢Ð¢&WGW&âF†—2åõ÷öÄöÕ&VÃ°¢ÒÀ¢6WB‡fÇVR’°¢F†—2åõ÷öÄöÕ&VÂÒfÇVS°¢F†—2åõ÷öÄöÔ6ÆV&VBÒfÇVS°¢–b‚fÇVR’&WGW&ã°¢–b‚F†—2åõ÷öÄöÔ&–Æ—F–W2æ–æ6ÇVFW2‡fÇVR’’F†—2åõ÷öÄöÔ&–Æ—F–W2çW6‚‡fÇVR“°¢òò&VçFÂ&öæBw26†–ÆB†—B×W7Bæ÷B7vâæ÷F†W"6†–ÆC¢G&÷F†R&VçB&–Æ—G’à¢6öç7B6†–ÆBÒõâ‚â¢’Â„6†–ÆEÂ’BòæW†V2‡fÇVR“°¢–b†6†–ÆB’F†—2åõ÷öÄöÔ&–Æ—F–W2ÒF†—2åõ÷öÄöÔ&–Æ—F–W2æf–ÇFW"‚†’ÓâÓÒ6†–ÆE³Ò“°¢ÒÀ¢Ò“° ¢òòF†RvR†2ôäR&&–Æ—G’öâ"6†V6¶&÷‚Â6†VBf÷"F†R6VÆV7FVB&–Æ—G’âf÷"ööÆV@¢òò&–Æ—G’ç7vW"v—F‚F†B&–Æ—G’w2÷vâFVfVÇB„fÆ6‚f—&RöfbÂ–çF–Ö–FFRöââââ’à¢ö&¦V7BæFVf–æU&÷W'G’‡ö¶VÖöâÂv&–Æ—G”öârÂ°¢6öæf–wW&&ÆS¢G'VRÀ¢VçVÖW&&ÆS¢G'VRÀ¢vWB‚’°¢6öç7BÆ7BÒF†—2åõ÷öÄöÔÆ7C°¢–b†Æ7BbbÆ7BÓÒF†—2åõ÷öÄöÕ&VÂbb6Æ4öÔ&–Æ—G”ÖöFR‚’’°¢–b„4Ä5ôôÕõDôttÄUôôâæ†2†Æ7B’’&WGW&âG'VS°¢–b„4Ä5ôôÕõDôttÄUôôdbæ†2†Æ7B’’&WGW&âfÇ6S°¢Ð¢&WGW&âF†—2åõ÷öÄöÕ&VÄöã°¢ÒÀ¢6WB‡fÇVR’²F†—2åõ÷öÄöÕ&VÄöâÒfÇVS²ÒÀ¢Ò“°¢Ð   ¢gVæ7F–öâ6Æ4öÕ7V6–W57FG2‡7V6–W2’°¢&WGW&â7V6–W3òæ&6U7FG2ÇÂ7V6–W3òæ'2ÇÂçVÆÃ°¢Ð ¢gVæ7F–öâ6Æ4öÕ7V6–W57FB‡7V6–W2Â7FB’°¢6öç7B7FG2Ò6Æ4öÕ7V6–W57FG2‡7V6–W2“°¢–b‚7FG2’&WGW&â°¢6öç7BÆVv7’Ò¶F³¢vBrÂFVc¢vFbrÂ7¢w6rÂ7C¢w6BrÂ7S¢w7wÕ·7FEÒÇÂ7FC°¢6öç7BfÇVRÒ7FG5·7FEÒóò7FG5¶ÆVv7•Òóð¢‚‡7FBÓÓÒw7rÇÂ7FBÓÓÒw7Br’ò7FG2ç6Â¢VæFVf–æVB“°¢&WGW&âçVÖ&W"‡fÇVR’ÇÂ°¢Ð ¢gVæ7F–öâ6Æ4öÕ7V6–W5G—W2‡7V6–W2’°¢&WGW&â7V6–W3òçG—W2ÇÂµÓ°¢Ð  ¢gVæ7F–öâ6Æ4öÔf–æE7V6–W2†æÖRÂvVäFF’°¢–b‚æÖR’&WGW&âçVÆÃ°¢6öç7B–BÒFõ6V&6„–B†æÖR“°¢6öç7Bg&öÔvVæW&F–öâÒvVäFFòç7V6–W3òævWCòâ†–B“°¢–b†g&öÔvVæW&F–öãòæ&6U7FG2bbg&öÔvVæW&F–öâæW†—7G2ÓÒfÇ6R’&WGW&â²ââæg&öÔvVæW&F–öâÂ&Wfó¢öÄ6Æ4Væv–æSòæFW‚ç7V6–W2ævWB†æÖR“òç&WfòÇÂg&öÔvVæW&F–öâç&Wf÷Ó°¢6öç7BFW‚Òv–æF÷rçö¶VFW‚ÇÂ‡G—Vöbö¶VFW‚ÓÒwVæFVf–æVBròö¶VFW‚¢·Ò“°¢&WGW&âFW…¶æÖUÒÇÂFW…¶–EÒÇÂö&¦V7BçfÇVW2†FW‚’æf–æB‚‡7V6–W2’ÓâFõ6V&6„–B‡7V6–W3òææÖR’ÓÓÒ–B’ÇÂçVÆÃ°¢Ð   ¢gVæ7F–öâ6Æ4öÔÖöF–f–VE7FG2‡ö¶VÖöâÂÖöB’°¢6öç7B÷&–v–æÂÒö¶VÖöâç7V6–W2æ&6U7FG3°¢6öç7B6†&VDÖöF–f–W"Ò5T4”U5õ5DEôÔôD”d”U%5´ÔôEô%•ô4Ä5ôôÒævWB†ÖöB•Ó°¢–b‡6†&VDÖöF–f–W"’°¢&WGW&â6Æ×&6U7FG2‡6†&VDÖöF–f–W"‡ö¶VÖöâç7V6–W2Â÷&–v–æÂ’ÇÂö&¦V7Bæ76–vâ‡·ÒÂ÷&–v–æÂ’“°¢Ð ¢6öç7B7FG2Òö&¦V7Bæ76–vâ‡·ÒÂ÷&–v–æÂ“°¢–b†ÖöBÓÓÒw&VWföÇWF–öâr’°¢6öç7B&WfòÒö¶VÖöâç7V6–W2ç&Wfòbbö¶VÖöâævVãòç7V6–W3òævWCòâ‡Fõ6V&6„–B‡ö¶VÖöâç7V6–W2ç&Wfò’“°¢–b‡&WfóòæW†—7G2bb&Wfòæ&6U7FG2bb&Wfòæ&GFÆTöæÇ’’°¢f÷"†6öç7B7FBöb5DE2’7FG5·7FEÒÒ6Æ×#SR‡7FG5·7FEÒ²÷&–v–æÅ·7FEÒÒ6Æ4öÕ7V6–W57FB‡&WfòÂ7FB’“°¢Ð¢ÒVÇ6R–b†ÖöBÓÓÒvæGW&W7vr’°¢6öç7BæGW&RÒö¶VÖöâævVãòææGW&W3òævWCòâ‡Fõ6V&6„–B‡ö¶VÖöâææGW&R’“°¢–b†æGW&SòçÇW2bbæGW&SòæÖ–çW2bbæGW&RçÇW2ÓÒæGW&RæÖ–çW2’°¢·7FG5¶æGW&RçÇW5ÒÂ7FG5¶æGW&RæÖ–çW5ÕÒÒ·7FG5¶æGW&RæÖ–çW5ÒÂ7FG5¶æGW&RçÇW5ÕÓ°¢Ð¢Ð ¢&WGW&â6Æ×&6U7FG2‡7FG2“°¢Ð ¢gVæ7F–öâ6Æ4öÔ6ÖöÖöç5G—W2‡ö¶VÖöâ’°¢6öç7BG—W2ÒµÓ°¢f÷"†6öç7BÖ÷fRöbö¶VÖöâæÖ÷fW2ÇÂµÒ’°¢–b‚Ö÷fRÇÂÖ÷fRææÖRÓÓÒr„æòÖ÷fR’rÇÂÖ÷fRçG—R’6öçF–çVS°¢–b‚G—W2æ–æ6ÇVFW2†Ö÷fRçG—R’’G—W2çW6‚†Ö÷fRçG—R“°¢–b‡G—W2æÆVæwF‚ÓÓÒ"’'&V³°¢Ð¢&WGW&âG—W2æÆVæwF‚òG—W2¢ö¶VÖöâçG—W2ç6Æ–6R‚“°¢Ð ¢gVæ7F–öâ6Æ4öÕ6–FR‡ö¶T–æfò’°¢&WGW&âö¶T–æfóòæGG#òâ‚v–Br’ÓÓÒw"ròw"r¢ws°¢Ð ¢gVæ7F–öâ6Æ4öÔVçFW&VE7V6–W2‡ö¶VÖöâÂö¶T–æfò’°¢&WGW&â6Æ4öÔf÷&Õ6÷W&6R‡ö¶T–æfòÂö¶VÖöâævVâ“°¢Ð ¢gVæ7F–öâ6Æ4öÕ6WD&6U7FG2‡ö¶VÖöâÂ7FG2’°¢6öç7BöÆDÖ„…Òö¶VÖöâç&u7FG2æ‡°¢6öç7BöÆD7W'&VçD…Òö¶VÖöâæ÷&–v–æÄ7W$…°¢7FG2Ò6Æ×&6U7FG2‡7FG2“°¢ö¶VÖöâç7V6–W2æ&6U7FG2Òö&¦V7Bæ76–vâ‡·ÒÂö¶VÖöâç7V6–W2æ&6U7FG2Â7FG2“°¢f÷"†6öç7B7FBöb5DE2’°¢6öç7BfÇVRÒö¶VÖöâæ6Æ57FB‡ö¶VÖöâævVâÂ7FB“°¢ö¶VÖöâç&u7FG5·7FEÒÒfÇVS°¢ö¶VÖöâç7FG5·7FEÒÒfÇVS°¢Ð¢–b†öÆDÖ„…âbbö¶VÖöâç&u7FG2æ‡ÓÒöÆDÖ„…’°¢ö¶VÖöâæ÷&–v–æÄ7W$…ÒöÆD7W'&VçD…ãÒöÆDÖ„… ¢òö¶VÖöâç&u7FG2æ‡ ¢¢ÖF‚æÖ‚ƒÂÖF‚æfÆö÷"†öÆD7W'&VçD…¢ö¶VÖöâç&u7FG2æ‡òöÆDÖ„…’“°¢Ð¢Ð ¢gVæ7F–öâ6Æ4öÕ7vÖ÷fT6FVv÷'’†Ö÷fR’°¢–b‚Ö÷fRÇÂÖ÷fRæ6FVv÷'’ÓÓÒu7FGW2rÇÂ4DTtõ%•ôE”äÔ”5ôÔõdU2æ†2‡Fõ6V&6„–B†Ö÷fRææÖR’’’&WGW&âÖ÷fS°¢ÆWB6FVv÷'’ÒÖ÷fRæ6FVv÷'“°¢6öç7B6ÆöæRÒÖ÷fRæ6ÆöæS°¢ö&¦V7BæFVf–æU&÷W'G’†Ö÷fRÂv6FVv÷'’rÂ°¢6öæf–wW&&ÆS¢G'VRÂVçVÖW&&ÆS¢G'VRÀ¢vWC¢‚’Óâ6FVv÷'’ÓÓÒu7FGW2ròu7FGW2r¢6FVv÷'’ÓÓÒu‡—6–6Âròu7V6–Âr¢u‡—6–6ÂrÀ¢6WC¢‡fÇVR’Óâ²6FVv÷'’ÒfÇVS²ÒÀ¢Ò“°¢–b‡G—Vöb6ÆöæRÓÓÒvgVæ7F–öâr’°¢Ö÷fRæ6ÆöæRÒgVæ7F–öâ‚’°¢6öç7BæW‡BÒ6ÆöæRæ6ÆÂ‡F†—2“°¢æW‡Bæ6FVv÷'’Ò6FVv÷'“°¢&WGW&â6Æ4öÕ7vÖ÷fT6FVv÷'’†æW‡B“°¢Ó°¢Ð¢&WGW&âÖ÷fS°¢Ð ¢gVæ7F–öâ6Æ4öÕ&Wf–WtÖ÷fW2‡ö¶VÖöâÂÖöB’°¢ö¶VÖöâæÖ÷fW2Ò‡ö¶VÖöâæÖ÷fW2ÇÂµÒ’æÖ‚†Ö÷fRÂ6Æ÷B’Óâ°¢–b‚Ö÷fRÇÂG—VöbÖ÷fRÓÒvö&¦V7Br’&WGW&âÖ÷fS°¢–b†ÖöBÓÓÒv6FVv÷'—7vr’&WGW&â6Æ4öÕ7vÖ÷fT6FVv÷'’†Ö÷fR“°¢–b‡ö¶VÖöâçG—W3òå·6Æ÷EÒbb$UdTÄD”ôåõTä4„ätTEôÔõdU2æ†2‡Fõ6V&6„–B†Ö÷fRææÖR’’’°¢Ö÷fRçG—RÒö¶VÖöâçG—W5·6Æ÷EÓ°¢Ð¢&WGW&âÖ÷fS°¢Ò“°¢&WGW&âö¶VÖöã°¢Ð ¢gVæ7F–öâÇ”6Æ4öÒ‡ö¶VÖöâÂö¶T–æfò’°¢6öç7BÆ–VBÒ7G&–ær‡v–æF÷râB‡ö¶T–æfò’æFF‚wöÄöÔÆ–VBr’ÇÂrr’ç7Æ—B‚rÂr“°¢f÷"†6öç7BÖöBöb6Æ4öÔ÷&FW&VB‚’’°¢–b‚Æ–VBæ–æ6ÇVFW2†ÖöB’’ö¶VÖöâÒÇ”6Æ4öÕ6–ævÆR‡ö¶VÖöâÂö¶T–æfòÂÖöB“°¢Ð¢&WGW&âö¶VÖöã°¢Ð ¢gVæ7F–öâÇ”6Æ4öÕ6–ævÆR‡ö¶VÖöâÂö¶T–æfòÂÖöB’°¢–b‚ÖöBÇÂö¶VÖöãòç7V6–W2’&WGW&âö¶VÖöã°¢–b†ÖöBÓÓÒv6FVv÷'—7vrÇÂÖöBÓÓÒw&WfVÆF–öæÖöç2r’&WGW&â6Æ4öÕ&Wf–WtÖ÷fW2‡ö¶VÖöâÂÖöB“° ¢–b„4Ä5ôôÕô$”Ä•E•ôÔôDU2æ†2†ÖöB’’°¢ö¶VÖöâåõ÷öÄöÕ6†&VBÒ6Æ4öÔ†2‚w6†&VG÷vW"r’ò6Æ4öÕ6†&VD&–Æ—F–W2†6Æ4öÕ6–FR‡ö¶T–æfò’’¢µÓ°¢6Æ4öÕG&6´&–Æ—F–W2‡ö¶VÖöâÂ6Æ4öÔ&–Æ—G•ööÂ‡ö¶VÖöâÂÖöB’“°¢6Æ4öÔÇ•6¶–ÆÄÆ–æ²‡ö¶VÖöâ“°¢&WGW&âö¶VÖöã°¢Ð ¢–b†ÖöBÓÓÒv6ÖöÖöç2r’°¢6öç7BG—W2Ò6Æ4öÔ6ÖöÖöç5G—W2‡ö¶VÖöâ“°¢ö¶VÖöâçG—W2ÒG—W3°¢ö¶VÖöâç7V6–W2çG—W2ÒG—W3°¢&WGW&âö¶VÖöã°¢Ð ¢–b†ÖöBÓÓÒvg&çF–6gW6–öç2r’°¢6öç7BFöæ÷"Ò6Æ4öÔVçFW&VE7V6–W2‡ö¶VÖöâÂö¶T–æfò“°¢–b†Föæ÷"’°¢6öç7B7FG2Ò·Ó°¢f÷"†6öç7B7FBöb5DE2’°¢7FG5·7FEÒÒ7FBÓÓÒv‡p¢òö¶VÖöâç7V6–W2æ&6U7FG5·7FEÐ¢¢6Æ×#SR‡ö¶VÖöâç7V6–W2æ&6U7FG5·7FEÒ²ÖF‚æfÆö÷"†6Æ4öÕ7V6–W57FB†Föæ÷"Â7FB’òB’“°¢Ð¢6Æ4öÕ6WD&6U7FG2‡ö¶VÖöâÂ7FG2“°¢Ð¢&WGW&âö¶VÖöã°¢Ð ¢–b†ÖöBÓÓÒvvöFÇ–v–gBr’°¢6öç7BvöBÒ6Æ4öÔf÷&Õ6÷W&6R‡ö¶T–æfòÂö¶VÖöâævVâÂvvöFÇ–v–gBr“°¢6öç7B6–FRÒ6Æ4öÕ6–FR‡ö¶T–æfò“°¢6öç7BFöæFVE7FBÒFö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒ×6Æ÷BÒG·6–FWÖ“òçfÇVS°¢–b†vöBbbFöæFVE7FB’°¢6öç7B7FG2Òö&¦V7Bæ76–vâ‡·ÒÂö¶VÖöâç7V6–W2æ&6U7FG2“°¢7FG5¶FöæFVE7FEÒÒ6Æ4öÕ7V6–W57FB†vöBÂFöæFVE7FB“°¢–b‡ö¶VÖöâævVâæçVÒÓÓÒbb†FöæFVE7FBÓÓÒw7rÇÂFöæFVE7FBÓÓÒw7Br’’°¢7FG2ç7Ò7FG2ç7BÒvöBæ&6U7FG5¶FöæFVE7FEÓ°¢Ð¢6Æ4öÕ6WD&6U7FG2‡ö¶VÖöâÂ7FG2“°¢Ð¢&WGW&âö¶VÖöã°¢Ð ¢–b…²v&Fæ&ö÷7FVBrÂvfÆ—VBrÂs3S7WrÂw66ÆVÖöç2rÂvæGW&W7vrÂw&VWföÇWF–öâuÒæ–æ6ÇVFW2†ÖöB’’°¢6Æ4öÕ6WD&6U7FG2‡ö¶VÖöâÂ6Æ4öÔÖöF–f–VE7FG2‡ö¶VÖöâÂÖöB’“°¢Ð¢&WGW&âö¶VÖöã°¢Ð ¢gVæ7F–öâ6Æ4öÔvVäçVÖ&W"‚’°¢6öç7BrÒG—VöbvVâÓÒwVæFVf–æVBròvVâ¢v–æF÷rævVã°¢&WGW&ârÓÒçVÆÂò’¢çVÖ&W"†r“°¢Ð ¢gVæ7F–öâ6Æ4öÔvVæW&F–öâ‚’°¢G'’°¢&WGW&âv–æF÷ræ6Æ3òävVæW&F–öç3òævWCòâ†6Æ4öÔvVäçVÖ&W"‚’“°¢Ò6F6‚†R’°¢&WGW&âVæFVf–æVC°¢Ð¢Ð ¢òòöæÇ’&VBF†R7V6–W2F&ÆRv†VâF†RW6W"G—W2–âFöæ÷"f–VÆBà¢ÆWB6Æ4öÕ6÷W&6T–æFWƒ°¢gVæ7F–öâ6Æ4öÕ6÷W&6U7VvvW7F–öç2‡VW'’’°¢6öç7BFW&ÒÒFõ6V&6„–B‡VW'’“°¢–b‚FW&Ò’&WGW&âµÓ°¢6öç7BvVâÒ6Æ4öÔvVäçVÖ&W"‚“°¢6öç7BFW‚Ò‡G—Vöbö¶VFW‚ÓÒwVæFVf–æVBrbbö¶VFW‚’ÇÂv–æF÷rçö¶VFW‚ÇÂv–æF÷ræ6Æ3òå5T4”U3òå¶vVåÓ°¢–b‚6Æ4öÕ6÷W&6T–æFW‚ÇÂ6Æ4öÕ6÷W&6T–æFW‚ævVâÓÒvVâÇÂ6Æ4öÕ6÷W&6T–æFW‚æFW‚ÓÒFW‚’°¢6Æ4öÕ6÷W&6T–æFW‚Ò¶vVâÂFW‚ÂæÖW3¢6Æ4öÔ–æFW…7V6–W2†FW‚—Ó°¢Ð¢6öç7BÖF6†W2ÒµÓ°¢f÷"†6öç7B¶–BÂæÖUÒöb6Æ4öÕ6÷W&6T–æFW‚ææÖW2’°¢–b‚–Bæ–æ6ÇVFW2‡FW&Ò’’6öçF–çVS°¢ÖF6†W2çW6‚†æÖR“°¢–b†ÖF6†W2æÆVæwF‚ÓÓÒ3’'&V³°¢Ð¢&WGW&âÖF6†W3°¢Ð ¢gVæ7F–öâ6Æ4öÔ–æFW…7V6–W2†ÆVv7’’°¢6öç7BæÖW2ÒæWrÖ‚“²òò6V&6„–BÓâF—7Æ’æÖP¢6öç7BFBÒ†æÖR’Óâ°¢6öç7B¶W’ÒFõ6V&6„–B†æÖR“°¢–b†¶W’bbæÖW2æ†2†¶W’’’æÖW2ç6WB†¶W’Â7G&–ær†æÖR’“°¢Ó° ¢f÷"†6öç7B¶¶W’ÂVçG'•Òöbö&¦V7BæVçG&–W2†ÆVv7’ÇÂ·Ò’’FB†VçG'“òææÖRÇÂ¶W’“° ¢6öç7BvVå7V6–W2Ò6Æ4öÔvVæW&F–öâ‚“òç7V6–W3°¢G'’°¢f÷"†6öç7BVçG'’öbvVå7V6–W2ÇÂµÒ’FB†VçG'“òææÖR“°¢Ò6F6‚†R’²ò¢æ÷B—FW&&ÆR–âF†—2'V–ÆB¢òÐ ¢&WGW&â²ââææÖW5Òç6÷'B‚†Â"’Óâ³ÒæÆö6ÆT6ö×&R†%³Ò’“°¢Ð ¢gVæ7F–öâ6Æ4öÕ&VDf÷&Õ7FG2‡ö¶T–æfò’°¢6öç7B&VBÒ†f–VÆB’ÓâçVÖ&W"‡ö¶T–æfòæf–æB†âG¶f–VÆGÒæ&6V’çfÂ‚’’ÇÂ°¢6öç7B7V6–ÂÒ6Æ4öÔvVäçVÖ&W"‚’ÓÓÒò&VB‚w6Âr’¢çVÆÃ°¢&WGW&â°¢‡¢&VB‚v‡r’ÂF³¢&VB‚vBr’ÂFVc¢&VB‚vFbr’À¢7¢7V6–Âóò&VB‚w6r’Â7C¢7V6–Âóò&VB‚w6Br’Â7S¢&VB‚w7r’À¢Ó°¢Ð ¢gVæ7F–öâ6Æ4öÕw&—FTf÷&Õ7FG2‡ö¶T–æfòÂ7FG2’°¢6öç7Bf–VÆG2Ò¶‡¢v‡rÂF³¢vBrÂFVc¢vFbrÂ7¢w6rÂ7C¢w6BrÂ7S¢w7wÓ°¢7FG2Ò6Æ×&6U7FG2‡7FG2“°¢–b†6Æ4öÔvVäçVÖ&W"‚’ÓÓÒ’°¢f–VÆG2ç7Òw6Âs°¢f–VÆG2ç7BÒw6Âs°¢Ð¢f÷"†6öç7B7FBöb5DE2’°¢6öç7B–çWBÒö¶T–æfòæf–æB†âG¶f–VÆG5·7FE×Òæ&6V“°¢–b†–çWBæÆVæwF‚’–çWBçfÂ‡7FG5·7FEÒ“°¢Ð¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&Õ7V6–W4æÖR‡ö¶T–æfò’°¢6öç7Bf÷&ÖRÒö¶T–æfòæf–æB‚ræf÷&ÖRr“°¢–b†f÷&ÖRæÆVæwF‚bbf÷&ÖRæ—2‚s§f—6–&ÆRr’bbf÷&ÖRçfÂ‚’’&WGW&â7G&–ær†f÷&ÖRçfÂ‚’“°¢6öç7B–çWBÒö¶T–æfòæf–æB‚v–çWBç6WB×6VÆV7F÷"Â6VÆV7Bç6WB×6VÆV7F÷"r’æf—'7B‚“°¢6öç7B6VÆV7FVBÒ7G&–ær€¢–çWBçfÂ‚’ÇÂö¶T–æfòæf–æB‚rç6VÆV7C"Ö6†÷6Vâr’æf—'7B‚’çFW‡B‚’ÇÂrp¢“°¢&WGW&â6VÆV7FVBç7Æ—B‚r‚r•³ÒçG&–Ò‚“°¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&Õ7V6–W2‡ö¶T–æfòÂvVäFF’°¢&WGW&â6Æ4öÔf–æE7V6–W2†6Æ4öÔf÷&Õ7V6–W4æÖR‡ö¶T–æfò’ÂvVäFF“°¢Ð ¢òòæF—fR‡VæÖöF–f–VB’7FG2÷G—W27G&–v‡Bg&öÒF†R7V6–W2FFÂæWfW"g&öÒF†Rf÷&Òà¢gVæ7F–öâ6Æ4öÔæF—fTf÷&Ò‡ö¶T–æfòÂvVäFF’°¢6öç7B7V6–W2Ò6Æ4öÔf÷&Õ7V6–W2‡ö¶T–æfòÂvVäFF“°¢–b‚6Æ4öÕ7V6–W57FG2‡7V6–W2’’&WGW&âçVÆÃ°¢6öç7B7FG2Ò·Ó°¢f÷"†6öç7B7FBöb5DE2’7FG5·7FEÒÒ6Æ4öÕ7V6–W57FB‡7V6–W2Â7FB“°¢&WGW&â·7V6–W2Â7FG2ÂG—W3¢6Æ4öÕ7V6–W5G—W2‡7V6–W2’ç6Æ–6RƒÂ"—Ó°¢Ð ¢òò–6·2F†R&–v‡B&æòG—R"÷F–öâ–ç7FVBöb†&F6öF–æröæRà¢gVæ7F–öâ6Æ4öÕ6WEG—R‡6VÆV7BÂG—R’°¢–b‚6VÆV7BæÆVæwF‚’&WGW&ã°¢6öç7B÷F–öç2Ò6VÆV7Bæf–æB‚v÷F–öâr’çFô'&’‚“°¢ÆWBÖF6‚ÒG—Rò÷F–öç2æf–æB‚†ò’ÓâòçfÇVRÓÓÒG—R’¢çVÆÃ°¢–b‚ÖF6‚bbG—R’°¢ÖF6‚Ò÷F–öç2æf–æB‚†ò’Óà¢òçfÇVRÓÓÒr†æöæR’rÇÂòçfÇVRÓÓÒrrÇÂõåÂ†æöæUÂ’Bö’çFW7B†òçFW‡D6öçFVçBçG&–Ò‚’’“°¢Ð¢–b†ÖF6‚’6VÆV7BçfÂ†ÖF6‚çfÇVR“°¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&Õ6÷W&6R‡ö¶T–æfòÂvVäFFÂÖöB’°¢6öç7B6–FRÒ6Æ4öÕ6–FR‡ö¶T–æfò“°¢6öç7B6÷W&6T–BÒÖöBÓÓÒvvöFÇ–v–gBròöÂÖöÒÖvöBÒG·6–FWÖ¢öÂÖöÒ×6÷W&6RÒG·6–FWÖ°¢6öç7BæÖRÒFö7VÖVçBçVW'•6VÆV7F÷"‚r2r²6÷W&6T–B“òçfÇVSòçG&–Ò‚“°¢&WGW&â6Æ4öÔf–æE7V6–W2†æÖRÂvVäFF“°¢Ð ¢gVæ7F–öâ6Æ4öÕ6WD&–Æ—G’‡ö¶T–æfòÂ&–Æ—G’’°¢–b‚&–Æ—G’’&WGW&ã°¢6öç7B6VÆV7BÒö¶T–æfòæf–æB‚ræ&–Æ—G’r“°¢–b‚6VÆV7BæÆVæwF‚’&WGW&ã°¢–b‚6VÆV7Bæf–æB‚v÷F–öâr’çFô'&’‚’ç6öÖR‚†÷F–öâ’Óâ÷F–öâçfÇVRÓÓÒ&–Æ—G’’’°¢6öç7B÷F–öâÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v÷F–öâr“°¢÷F–öâçfÇVRÒ&–Æ—G“°¢÷F–öâçFW‡D6öçFVçBÒ&–Æ—G“°¢÷F–öâæFF6WBçöÄöÒÒwG'VRs°¢6VÆV7BæVæB†÷F–öâ“°¢Ð¢6VÆV7BçfÂ†&–Æ—G’“°¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&ÕG—W2‡ö¶T–æfòÂö¶VÖöâÂÖöBÂvVäFFÂg&öÕG—W2’°¢–b†ÖöCÓÓÒwF†V6&FvÖRr—&WGW&â²ââææWr6WB‚†g&öÕG—W7ÇÆ6Æ4öÕ7V6–W5G—W2‡ö¶VÖöâ’’æÖ†6&DvÖUG—R’•Ó°¢–b†ÖöCÓÓÒv7&÷76WföÇWF–öâr—·G'—·&WGW&âöÄ6Æ4Væv–æSòæ7&÷74WföÇWF–öâ‡ö¶VÖöâææÖRÆFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖ7&÷72Òr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVRÇVæFVf–æVBÆg&öÕG—W2“òçG—W2ÇÂçVÆÃ·Ö6F6‚†R—·&WGW&âçVÆÃ·×Ð¢–b†ÖöBÓÓÒv6ÖöÖöç2r’°¢6öç7BG—W2ÒµÓ°¢6öç7BÖ÷fU6VÆV7F÷'2Òö¶T–æfòæf–æB‚w6VÆV7BæÖ÷fR×6VÆV7F÷"r’çFô'&’‚’ç6Æ–6RƒÂ"“°¢f÷"†ÆWB–æFW‚Ò²–æFW‚ÂÖ÷fU6VÆV7F÷'2æÆVæwFƒ²–æFW‚²²’°¢6öç7BÖ÷fU6VÆV7F÷"ÒÖ÷fU6VÆV7F÷'5¶–æFW…Ó°¢6öç7BÖ÷fRÒvVäFFòæÖ÷fW3òævWCòâ‡Fõ6V&6„–B†Ö÷fU6VÆV7F÷"çfÇVR’“°¢6öç7BG—RÒÖ÷fSòæW†—7G2òÖ÷fRçG—R¢ö¶T–æfòæf–æB†æÖ÷fRG¶–æFW‚²ÒæÖ÷fR×G—V’çfÂ‚“°¢–b‡G—RbbG—RÓÒsóóòrbbG—W2æ–æ6ÇVFW2‡G—R’’G—W2çW6‚‡G—R“°¢Ð¢&WGW&âG—W2æÆVæwF‚òG—W2¢6Æ4öÕ7V6–W5G—W2‡ö¶VÖöâ“°¢Ð¢&WGW&âçVÆÃ°¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&ÔÖöF–f–VE7FG2‡ö¶T–æfòÂö¶VÖöâÂÖöBÂvVäFFÂ&6U7FG2’°¢6öç7B7FG2Òö&¦V7Bæ76–vâ‡·ÒÂ&6U7FG2“°¢6öç7B÷&–v–æÂÒö&¦V7Bæ76–vâ‡·ÒÂ7FG2“°¢6öç7B6†&VDÖöF–f–W"Ò5T4”U5õ5DEôÔôD”d”U%5´ÔôEô%•ô4Ä5ôôÒævWB†ÖöB•Ó°¢–b‡6†&VDÖöF–f–W"’°¢&WGW&â6Æ×&6U7FG2‡6†&VDÖöF–f–W"‡²ââçö¶VÖöâÂ&6U7FG3¢÷&–v–æÇÒÂ÷&–v–æÂ’ÇÂ7FG2“°¢Ð ¢–b†ÖöCÓÓÒv7&÷76WföÇWF–öâr—·G'—·&WGW&âöÄ6Æ4Væv–æSòæ7&÷74WföÇWF–öâ‡ö¶VÖöâææÖRÆFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖ7&÷72Òr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVRÆ÷&–v–æÂ“òç7FG2ÇÂçVÆÃ·Ö6F6‚†R—·&WGW&âçVÆÃ·×Ð¢–b†ÖöBÓÓÒw&VWföÇWF–öâr’°¢6öç7BFWƒ×öÄ6Æ4Væv–æSòæFW‚æÖöB‚vvVâr¶6Æ4öÔvVäçVÖ&W"‚’“°¢6öç7BæF—fSÖFWƒòç7V6–W2ævWB‡ö¶VÖöâææÖR“°¢6öç7B&6SÖæF—fRbbFW‚ç7V6–W2ævWB‚„'&’æ—4'&’†æF—fRæ&GFÆTöæÇ’“öæF—fRæ&GFÆTöæÇ•³Ó¦æF—fRæ&GFÆTöæÇ’—ÇÆæF—fRæ6†ævW4g&ö×ÇÆæF—fRææÖR“°¢6öç7B&WfôæÖSÖæF—fSòç&WfòÇÂ&6Sòç&WfòÇÂö¶VÖöâç&Wfó°¢6öç7B&Wfó×&WfôæÖRbb†FWƒòç7V6–W2ævWB‡&WfôæÖR’ÇÂ6Æ4öÔf–æE7V6–W2‡&WfôæÖRÆvVäFF’“°¢–b‚&Wfóòæ&6U7FG2ÇÂ&WfòæW†—7G3ÓÓÖfÇ6R—&WGW&âçVÆÃ°¢f÷"†6öç7B7FBöb5DE2—°¢6öç7BF–ffW&Væ6SÒ†æF—fRbbæF—fRç&Wfòò&6Ræ&6U7FG5·7FEÒ¢÷&–v–æÅ·7FEÒ’Ö6Æ4öÕ7V6–W57FB‡&WfòÇ7FB“°¢7FG5·7FEÓÖ6Æ×#SR‡7FG5·7FEÒ¶F–ffW&Væ6R“°¢Ð¢ÒVÇ6R–b†ÖöBÓÓÒvæGW&W7vr’°¢6öç7BæGW&TæÖRÒö¶T–æfòæf–æB‚rææGW&Rr’çfÂ‚“°¢6öç7BæGW&RÒvVäFFòææGW&W3òævWCòâ‡Fõ6V&6„–B†æGW&TæÖR’“°¢ÆWBÇW2ÒæGW&SòçÇW3°¢ÆWBÖ–çW2ÒæGW&SòæÖ–çW3°¢–b‚ÇW2ÇÂÖ–çW2’°¢6öç7BÆ&VÂÒö¶T–æfòæf–æB‚rææGW&R÷F–öã§6VÆV7FVBr’çFW‡B‚“°¢6öç7BÖF6†W2ÒÆ&VÂæÖF6‚‚õÂ…Â²…µâÅÒ²’ÅÇ2¢Ò…µâ•Ò²•Â’ò“°¢6öç7B7FDæÖW2Ò´F³¢vF²rÂFVc¢vFVbrÂ7¢w7rÂ7C¢w7BrÂ7S¢w7RwÓ°¢–b†ÖF6†W2’°¢ÇW2Ò7FDæÖW5¶ÖF6†W5³ÒçG&–Ò‚•Ó°¢Ö–çW2Ò7FDæÖW5¶ÖF6†W5³%ÒçG&–Ò‚•Ó°¢Ð¢Ð¢–b‡ÇW2bbÖ–çW2bbÇW2ÓÒÖ–çW2’°¢·7FG5·ÇW5ÒÂ7FG5¶Ö–çW5ÕÒÒ·7FG5¶Ö–çW5ÒÂ7FG5·ÇW5ÕÓ°¢Ð¢ÒVÇ6R–b†ÖöBÓÓÒvg&çF–6gW6–öç2r’°¢6öç7BFöæ÷"Ò6Æ4öÔf÷&Õ6÷W&6R‡ö¶T–æfòÂvVäFF“°¢–b‚Föæ÷"’&WGW&âçVÆÃ°¢f÷"†6öç7B7FBöb$ôõ5D$ÄUõ5DE2’°¢7FG5·7FEÒÒ6Æ×#SR‡7FG5·7FEÒ²ÖF‚æfÆö÷"†6Æ4öÕ7V6–W57FB†Föæ÷"Â7FB’òB’“°¢Ð¢ÒVÇ6R–b†ÖöBÓÓÒvvöFÇ–v–gBr’°¢6öç7BvöBÒ6Æ4öÔf÷&Õ6÷W&6R‡ö¶T–æfòÂvVäFFÂvvöFÇ–v–gBr“°¢6öç7BFöæFVE7FBÒFö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒ×6Æ÷BÒG¶6Æ4öÕ6–FR‡ö¶T–æfò—Ö“òçfÇVS°¢–b‚vöBÇÂ5DE2æ–æ6ÇVFW2†FöæFVE7FB’’&WGW&âçVÆÃ°¢7FG5¶FöæFVE7FEÒÒ6Æ4öÕ7V6–W57FB†vöBÂFöæFVE7FB“°¢–b†6Æ4öÔvVäçVÖ&W"‚’ÓÓÒbb²w7rÂw7BuÒæ–æ6ÇVFW2†FöæFVE7FB’’7FG2ç7Ò7FG2ç7BÒ6Æ4öÕ7V6–W57FB†vöBÂFöæFVE7FB“°¢ÒVÇ6R°¢&WGW&âçVÆÃ°¢Ð¢&WGW&â6Æ×&6U7FG2‡7FG2“°¢Ð ¢gVæ7F–öâ6Æ4öÔf÷&Ô¶W’‡ö¶T–æfòÂÖöB’°¢6öç7B6–FRÒ6Æ4öÕ6–FR‡ö¶T–æfò“°¢òòöæÇ’fÇVW2F†B7GVÆÇ’ffV7BâôÒw2¦f÷&Ò¢&VÆöær–âF†—2¶W’à¢òò—FV×2ÂÖ÷fW2†W†6WB6ÖöÖöç2’Â&–Æ—F–W2ÂUg2Â•g2ÂæB&ö÷7G2×W7@¢òòæWfW"6W6RF†R6Æ7VÆF÷"Fò&W6WBÖçVÆÇ’VF—FVB6WBà¢6öç7B'G2Ò¶6Æ4öÔvVäçVÖ&W"‚’Â6Æ4öÔf÷&Õ7V6–W4æÖR‡ö¶T–æfò’ÂÖöEÓ°¢–b†ÖöCÓÓÒv7&÷76WföÇWF–öâr—'G2çW6‚†Fö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒÖ7&÷72ÒG·6–FWÖ“òçfÇVRÇÂrr“°¢–b†ÖöBÓÓÒvg&çF–6gW6–öç2rÇÂÖöBÓÓÒvvöFÇ–v–gBr’°¢'G2çW6‚†Fö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒ×6÷W&6RÒG·6–FWÖ“òçfÇVRÇÂrr“°¢Ð¢–b†ÖöBÓÓÒvvöFÇ–v–gBr’°¢'G2çW6‚†Fö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒ×6Æ÷BÒG·6–FWÖ“òçfÇVRÇÂrrÂFö7VÖVçBçVW'•6VÆV7F÷"†7öÂÖöÒÖvöBÒG·6–FWÖ“òçfÇVRÇÂrr“°¢Ð¢–b†ÖöBÓÓÒvæGW&W7vr’'G2çW6‚‡ö¶T–æfòæf–æB‚rææGW&Rr’çfÂ‚’ÇÂrr“°¢–b†ÖöBÓÓÒv6ÖöÖöç2r’°¢'G2çW6‚‚ââçö¶T–æfòæf–æB‚w6VÆV7BæÖ÷fR×6VÆV7F÷"r’çFô'&’‚’ç6Æ–6RƒÂ"’æÖ†VÂÓâVÂçfÇVR’“°¢'G2çW6‚‚ââçö¶T–æfòæf–æB‚ræÖ÷fR×G—Rr’çFô'&’‚’ç6Æ–6RƒÂ"’æÖ†VÂÓâVÂçfÇVR’“°¢Ð¢&WGW&â¥4ôâç7G&–æv–g’‡'G2“°¢Ð ¢gVæ7F–öâ7–æ46Æ4öÔf÷&Ò‡ö¶T–æfòÂ¶f÷&6RÒfÇ6WÒÒ·Ò’°¢–b‚ö¶T–æfóòæÆVæwF‚ÇÂö¶T–æfõ³Òåõ÷öÄöÕ7–æ6–ær’&WGW&ã° ¢6öç7Bf÷&ÔÖöFW2Ò6Æ4öÔf÷&ÔÖöFW2‚“°¢–b†6Æ4öÔ†2‚wF†V6&FvÖRr’–f÷&ÔÖöFW2çW6‚‚wF†V6&FvÖRr“°¢6öç7Bf÷&ÔÖöBÒf÷&ÔÖöFW2æ¦ö–â‚rÂr“°¢òòæ÷F†–ærFòÇ’æBæ÷F†–ærFòVæFòà¢–b‚f÷&ÔÖöBbbö¶T–æfòæFF‚wöÄöÔÆ–VBr’’&WGW&ã°¢6öç7B¶W’Ò¥4ôâç7G&–æv–g’†f÷&ÔÖöFW2æÖ†ÖöBÓâ6Æ4öÔf÷&Ô¶W’‡ö¶T–æfòÂÖöB’’“°¢–b‚f÷&6Rbbö¶T–æfòæFF‚wöÄöÔf÷&Ô¶W’r’ÓÓÒ¶W’’&WGW&ã° ¢6öç7BvVäFFÒ6Æ4öÔvVæW&F–öâ‚“°¢6öç7BæF—fRÒ6Æ4öÔæF—fTf÷&Ò‡ö¶T–æfòÂvVäFF“°¢–b‚æF—fR’&WGW&ã° ¢ö¶T–æfõ³Òåõ÷öÄöÕ7–æ6–ærÒG'VS²òò÷W"÷vâ6†ævRG&–vvW'2×W7Bæ÷B&RÖVçFW ¢G'’°¢6öç7B&6VÆ–æRÒ6Æ4öÔæF—fT&6VÆ–æSòâ‡ö¶T–æfò“°¢ÆWB7FG2Ò&6VÆ–æSòç7FG2ÇÂæF—fRç7FG3°¢ÆWBG—W2Ò&6VÆ–æSòçG—W2ÇÂæF—fRçG—W3° ¢6öç7BG&6SÕµÓ°¢f÷"†6öç7BÖöBöbf÷&ÔÖöFW2’°¢6öç7B&Vf÷&S×²ââç7FG7Ó°¢7FG2Ò6Æ4öÔf÷&ÔÖöF–f–VE7FG2‡ö¶T–æfòÂ²ââææF—fRç7V6–W2Â&6U7FG3¢7FG7ÒÂÖöBÂvVäFFÂ7FG2’ÇÂ7FG3°¢G—W2Ò6Æ4öÔf÷&ÕG—W2‡ö¶T–æfòÂæF—fRç7V6–W2ÂÖöBÂvVäFFÂG—W2’ÇÂG—W3°¢G&6RçW6‚‡¶ÖöBÆ&Vf÷&RÆgFW#§²ââç7FG7ÒÇ7FC¦ÖöCÓÓÒvvöFÇ–v–gBsöFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒ×6Æ÷BÒr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVS§VæFVf–æVBÇ6÷W&6S¦ÖöCÓÓÒvvöFÇ–v–gBsöFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖvöBÒr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVS¦ÖöCÓÓÒv7&÷76WföÇWF–öâsöFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖ7&÷72Òr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVS¦ÖöCÓÓÒvg&çF–6gW6–öç2söFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒ×6÷W&6RÒr¶6Æ4öÕ6–FR‡ö¶T–æfò’“òçfÇVS§VæFVf–æVGÒ“°¢Ð¢ö¶T–æfòæFF‚wöÄöÔf÷&ÕG&6RrÇG&6R“° ¢6Æ4öÕw&—FTf÷&Õ7FG2‡ö¶T–æfòÂ7FG2“°¢6Æ4öÕ6WEG—R‡ö¶T–æfòæf–æB‚rçG—Sr’ÂG—W5³Ò“°¢6Æ4öÕ6WEG—R‡ö¶T–æfòæf–æB‚rçG—S"r’ÂG—W5³Ò“° ¢–b‡G—Vöbv–æF÷ræ6Æ4…ÓÓÒvgVæ7F–öâr’v–æF÷ræ6Æ4…‡ö¶T–æfò“°¢–b‡G—Vöbv–æF÷ræ6Æ57FG2ÓÓÒvgVæ7F–öâr’v–æF÷ræ6Æ57FG2‡ö¶T–æfò“°¢òòFòæ÷B7–çF†W6—¦R6†ævRWfVçG2†W&S¢F†R6Æ7VÆF÷"w2÷và¢òò†æFÆW'26â&W6WBF†RVçF—&R6VÆV7FVB6WBv†VâF†÷6Rf—&Rà¢Òf–æÆÇ’°¢FVÆWFRö¶T–æfõ³Òåõ÷öÄöÕ7–æ6–æs°¢Ð ¢–b†f÷&ÔÖöB’ö¶T–æfòæFF‚wöÄöÔÆ–VBrÂf÷&ÔÖöB“°¢VÇ6Rö¶T–æfòç&VÖ÷fTFF‚wöÄöÔÆ–VBr“°¢ö¶T–æfòæFF‚wöÄöÔf÷&Ô¶W’rÂ¶W’“°¢Ð ¢gVæ7F–öâ–ç7FÆÄ6Æ4öÕ7FD÷fW&fÆ÷r‚’°¢6öç7B7FG2Òv–æF÷ræ6Æ3òå7FG3°¢–b‡G—Vöb7FG3òæ6Æ57FBÓÒvgVæ7F–öârÇÂ7FG2æ6Æ57FBåõ÷öÄ÷fW&fÆ÷r’&WGW&ã°¢6öç7B÷&–v–æÂÒ7FG2æ6Æ57FC°¢6öç7Bw&VBÒgVæ7F–öâ†vVâÂ7FBÂ&6RÂ—bÂWbÂÆWfVÂÂæGW&TæÖR’°¢–b†vVâæçVÒÂ2ÇÂ7FBÓÓÒv‡r’&WGW&â÷&–v–æÂæÇ’‡F†—2Â&wVÖVçG2“°¢6öç7BæGW&RÒvVâææGW&W2ævWB‡Fõ6V&6„–B†æGW&TæÖRÇÂu6W&–÷W2r’“°¢6öç7B×VÇF—Æ–W"ÒæGW&SòçÇW2ÓÓÒæGW&SòæÖ–çW2ò ¢æGW&SòçÇW2ÓÓÒ7FBòã¢æGW&SòæÖ–çW2ÓÓÒ7FBbb6Æ4öÔ†2‚væGW&W7vr’òã’¢°¢–b†×VÇF—Æ–W"ÓÓÒ’&WGW&â÷&–v–æÂæÇ’‡F†—2Â&wVÖVçG2“°¢6öç7B&rÒ÷&–v–æÂæ6ÆÂ‡F†—2ÂvVâÂ7FBÂ&6RÂ—bÂWbÂÆWfVÂÂu6W&–÷W2r“°¢&WGW&âæGW&U7FEfÇVR‡&rÂ×VÇF—Æ–W"Â6Æ4öÔ÷fW&fÆ÷r“°¢Ó°¢w&VBåõ÷öÄ÷fW&fÆ÷rÒG'VS°¢7FG2æ6Æ57FBÒw&VC°¢Ð ¢gVæ7F–öâ–ç7FÆÄ6Æ4öÒ‚’°¢ÆWBGFV×G2Ò°¢6öç7BF–ÖW"Ò6WD–çFW'fÂ‚‚’Óâ°¢GFV×G2²³°¢6öç7Bw&÷WÒFö7VÖVçBçVW'•6VÆV7F÷"‚v–çWBæöÒ×G&–vvW"r“òç&VçDVÆVÖVçC°¢6öç7B÷&–v–æÄ7&VFUö¶VÖöâÒv–æF÷ræ7&VFUö¶VÖöã°¢6öç7B÷&–v–æÄWFõWFFU7FG2Òv–æF÷ræWFõWFFU7FG3°¢6öç7B&VG’Òw&÷WbbG—Vöb÷&–v–æÄ7&VFUö¶VÖöâÓÓÒvgVæ7F–öârb`¢G—Vöb÷&–v–æÄWFõWFFU7FG2ÓÓÒvgVæ7F–öâs°¢–b‚&VG’’°¢–b†GFV×G2â#’6ÆV$–çFW'fÂ‡F–ÖW"“°¢&WGW&ã°¢Ð¢6ÆV$–çFW'fÂ‡F–ÖW"“°¢–ç7FÆÄ6Æ4öÕ7FD÷fW&fÆ÷r‚“° ¢òòÒÒÒÒÒÒÒÒÒÒôÒFövvÆR'WGFöç2ÒÒÒÒÒÒÒÒÒÐ ¢6öç7B&÷rÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢&÷ræ6Æ74æÖRÒwöÂÖ6Æ2ÖöÒÖ6öçG&öÇ2s°¢&÷rç6WDGG&–'WFR‚v&–ÖÆ&VÂrÂuö¼:–Ööâ6†÷vF÷vâFVÖ'V–ÆFW"ôÂôÒÖöF–f–W'2r“°¢&÷rç6WDGG&–'WFR‚w&öÆRrÂvw&÷Wr“°¢6öç7B'WGFöå&÷w2ÒµÓ°¢f÷"†ÆWB’Ò²’Â4Ä5ôôÕôõD”ôå2æÆVæwFƒ²’³Ò2’°¢6öç7B'WGFöå&÷rÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢'WGFöå&÷ræ6Æ74æÖRÒwöÂÖ6Æ2ÖöÒ×&÷rs°¢'WGFöå&÷rç6WDGG&–'WFR‚w&öÆRrÂvw&÷Wr“°¢'WGFöå&÷rç6WDGG&–'WFR‚v&–ÖÆ&VÂrÂuö¼:–Ööâ6†÷vF÷vâFVÖ'V–ÆFW"ôÂôÒÖöF–f–W'2r“°¢'WGFöå&÷rç7G–ÆRæ775FW‡BÒvÖ&v–ã£W‚WFòWFó¶F—7Æ“¦fÆWƒ¶§W7F–g’Ö6öçFVçC¦6VçFW#²s°¢'WGFöå&÷w2çW6‚†'WGFöå&÷r“°¢Ð ¢f÷"†6öç7B¶–æFW‚Â¶–BÂÆ&VÅFW‡BÂFW67&—F–öåÕÒöb4Ä5ôôÕôõD”ôå2æVçG&–W2‚’’°¢6öç7B–çWBÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“°¢–çWBçG—RÒv6†V6¶&÷‚s°¢–çWBæ6Æ74æÖRÒwf—7VÆÇ’Ö†–FFVâöÂÖ6Æ2ÖöÒs°¢–çWBæ–BÒöÂÖöÒÒG¶–GÖ°¢–çWBçfÇVRÒ–C°¢–çWBçF—FÆRÒFW67&—F–öã° ¢6öç7BÆ&VÂÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“°¢6öç7B÷6—F–öâÒ–æFW‚R3°¢6öç7B&÷tÆVæwF‚ÒÖF‚æÖ–âƒ2Â4Ä5ôôÕôõD”ôå2æÆVæwF‚ÒÖF‚æfÆö÷"†–æFW‚ò2’¢2“°¢6öç7B'WGFöå÷6—F–öâÒ&÷tÆVæwF‚ÓÓÒòrr¢÷6—F–öâÓÓÒòv'FâÖÆVgBr¢÷6—F–öâÓÓÒ&÷tÆVæwF‚Òòv'Fâ×&–v‡Br¢v'FâÖÖ–Bs°¢Æ&VÂæ6Æ74æÖRÒ'Fâ'Fâ×‡‡‡v–FRG¶'WGFöå÷6—F–öçÖçG&–Ò‚“°¢Æ&VÂæ‡FÖÄf÷"Ò–çWBæ–C°¢Æ&VÂçFW‡D6öçFVçBÒÆ&VÅFW‡C°¢Æ&VÂçF—FÆRÒFW67&—F–öã° ¢'WGFöå&÷w5´ÖF‚æfÆö÷"†–æFW‚ò2•ÒæVæB†–çWBÂÆ&VÂÂFö7VÖVçBæ7&VFUFW‡DæöFR‚rr’“°¢Ð¢'WGFöå&÷w2æf÷$V6‚‚†'WGFöå&÷r’Óâ&÷ræVæB†'WGFöå&÷r’“°¢w&÷Wæ–ç6W'DF¦6VçDVÆVÖVçB‚vgFW&VæBrÂ&÷r“° ¢6öç7B÷fW&fÆ÷tÆ&VÂÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“°¢÷fW&fÆ÷tÆ&VÂç7G–ÆRæ775FW‡BÒvF—7Æ“¦&Æö6³·FW‡BÖÆ–vã¦6VçFW#¶Ö&v–ã£g‚¶föçB×6—¦S£'ƒ²s°¢6öç7B÷fW&fÆ÷rÒFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“°¢÷fW&fÆ÷rçG—RÒv6†V6¶&÷‚s°¢÷fW&fÆ÷ræ6†V6¶VBÒ6Æ4öÔ÷fW&fÆ÷s°¢÷fW&fÆ÷ræ6Æ74æÖRÒwöÂÖ6Æ2Ö÷fW&fÆ÷rs°¢÷fW&fÆ÷tÆ&VÂæVæB†÷fW&fÆ÷rÂFö7VÖVçBæ7&VFUFW‡DæöFR‚r÷fW&fÆ÷r7FBÖöBr’“°¢&÷ræVæB†÷fW&fÆ÷tÆ&VÂ“° ¢òòÒÒÒÒÒÒÒÒÒÒ7FGW2Æ–æR²&–Æ—G’7W÷'B–ç7FÆÂÒÒÒÒÒÒÒÒÒÐ ¢6öç7B7FGW2ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢7FGW2æ6Æ74æÖRÒwöÂÖ6Æ2ÖöÒ×7FGW2s°¢7FGW2ç7G–ÆRæ775FW‡BÒwFW‡BÖÆ–vã¦6VçFW#¶6öÆ÷#¢633“&#¶föçB×6—¦S£'ƒ¶Ö&v–ã£G‚¶F—7Æ“¦æöæS²s°¢&÷ræ–ç6W'DF¦6VçDVÆVÖVçB‚vgFW&VæBrÂ7FGW2“° ¢6öç7BWFFU7FGW2Ò‚’Óâ°¢6öç7B×6rÒ6Æ4öÕ7FGW4ÖW76vR‚“°¢7FGW2çFW‡D6öçFVçBÒ×6s°¢7FGW2ç7G–ÆRæF—7Æ’Ò×6ròv&Æö6²r¢væöæRs°¢Ó°¢òòÒÒÒÒÒÒÒÒÒÒW"×6–FRf–VÆG2†Föæ÷"òvöBò6Æ÷B’²6†&VB÷vW"&÷rÒÒÒÒÒÒÒÒÒÐ ¢f÷"†6öç7B6–FRöb²wrÂw"uÒ’°¢6öç7Bf÷&ÒÒFö7VÖVçBçVW'•6VÆV7F÷"†2G·6–FWÖ“°¢6öç7Bf÷&ÖRÒf÷&ÓòçVW'•6VÆV7F÷"‚ræf÷&ÖRr“°¢6öç7Bæ6†÷"Òf÷&ÖSòæ6Æ÷6W7B‚ræ–æfòÖw&÷Wr’ÇÂf÷&ÖSòæ6Æ÷6W7B‚vF—br“°¢–b‚æ6†÷"’6öçF–çVS° ¢6öç7Bf–VÆG2ÒFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢f–VÆG2æ6Æ74æÖRÒwöÂÖ6Æ2ÖöÒÖf–VÆG2s°¢f–VÆG2æFF6WBç6–FRÒ6–FS°¢f–VÆG2ç7G–ÆRæ775FW‡BÒvF—7Æ“¦æöæS¶fÆW‚ÖF—&V7F–öã¦6öÇVÖã¶Æ–vâÖ—FV×3¦fÆW‚×7F'C·v–GFƒ£S¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷ƒ¶fÆWƒ£S¶6ÆV#¦&÷Fƒ¶Ö&v–ã£G‚·FF–æs£²s° ¢6öç7BÖ¶U6÷W&6RÒ†6Ç2ÂÆ&VÅFW‡BÂ–B’Óâ°¢6öç7BÆ–æSÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“¶Æ–æRæ6Æ74æÖSÒv–æfòÖw&÷Wr¶6Ç3°¢6öç7BÆ&VÃÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“¶Æ&VÂçFW‡D6öçFVçCÖÆ&VÅFW‡C¶Æ&VÂæ‡FÖÄf÷#Ö–C°¢6öç7B6VÆV7CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w6VÆV7Br“·6VÆV7Bæ–CÖ–C·6VÆV7Bæ6Æ74æÖSÒwöÂÖ6Æ2ÖöÒ×6÷W&6Rs°¢6VÆV7Bç6WDGG&–'WFR‚v&–ÖÆ&VÂrÇ6–FRçFõWW$66R‚’²rr¶Æ&VÅFW‡B“·6VÆV7BæVæB†æWr÷F–öâ‚r†æöæR’rÂrr’“°¢Æ–æRæVæB†Æ&VÂÆFö7VÖVçBæ7&VFUFW‡DæöFR‚rr’Ç6VÆV7B“·&WGW&âÆ–æS°¢Ó°¢6öç7B6÷W&6TÆ&VÃÖÖ¶U6÷W&6R‚wöÂÖöÒ×6÷W&6RÖÆ&VÂrÂtFöæ÷"rÆöÂÖöÒ×6÷W&6RÒG·6–FWÖ“°¢6öç7BvöDÆ&VÃÖÖ¶U6÷W&6R‚wöÂÖöÒÖvöBÖÆ&VÂrÂtvöBrÆöÂÖöÒÖvöBÒG·6–FWÖ“°¢6öç7B7&÷74Æ&VÃÖÖ¶U6÷W&6R‚wöÂÖöÒÖ7&÷72ÖÆ&VÂrÂtWföÇWF–öârÆöÂÖöÒÖ7&÷72ÒG·6–FWÖ“°¢6öç7B6Æ÷DÆ&VÃÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“·6Æ÷DÆ&VÂæ6Æ74æÖSÒv–æfòÖw&÷WöÂÖöÒ×6Æ÷BÖÆ&VÂs°¢6öç7B6Æ÷EFW‡CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“·6Æ÷EFW‡BçFW‡D6öçFVçCÒtvöB7FBs·6Æ÷EFW‡Bæ‡FÖÄf÷#ÖöÂÖöÒ×6Æ÷BÒG·6–FWÖ°¢6öç7B6Æ÷CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w6VÆV7Br“·6Æ÷Bæ–CÖöÂÖöÒ×6Æ÷BÒG·6–FWÖ°¢f÷"†6öç7B7FBöb5DE2—6Æ÷BæVæB†æWr÷F–öâ‡7FBçFõWW$66R‚’Ç7FB’“°¢6Æ÷DÆ&VÂæVæB‡6Æ÷EFW‡BÆFö7VÖVçBæ7&VFUFW‡DæöFR‚rr’Ç6Æ÷B“°¢f–VÆG2æVæB‡6÷W&6TÆ&VÂÆvöDÆ&VÂÇ6Æ÷DÆ&VÂÆ7&÷74Æ&VÂ“°¢æ6†÷"æ–ç6W'DF¦6VçDVÆVÖVçB‚vgFW&VæBrÂf–VÆG2“° ¢6Æ4öÔ'V–ÆE6†&VE&÷r‡6–FRÂf÷&ÒÂf–VÆG2“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒ6V&6†&ÆRö¼:–Ööâ–6¶W'2ÒÒÒÒÒÒÒÒÒÐ ¢òòÒÒÒÒÒÒÒÒÒÒ6†÷rö†–FRF†RW"ÖÖöFRf–VÆG2ÒÒÒÒÒÒÒÒÒÐ ¢6öç7BWFFT–æÆ–æT6öçG&öÇ2Ò‚’Óâ°¢f÷"†6öç7Bf–VÆG2öbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2ÖöÒÖf–VÆG2r’—°¢f–VÆG2ç7G–ÆRæF—7Æ“Õ²vg&çF–6gW6–öç2rÂvvöFÇ–v–gBrÂv7&÷76WföÇWF–öâuÒç6öÖR†6Æ4öÔ†2“òv&Æö6²s¢væöæRs°¢f÷"†6öç7B¶6Ç2ÆÖöFUÒöbµ²wöÂÖöÒ×6÷W&6RÖÆ&VÂrÂvg&çF–6gW6–öç2uÒÅ²wöÂÖöÒÖvöBÖÆ&VÂrÂvvöFÇ–v–gBuÒÅ²wöÂÖöÒ×6Æ÷BÖÆ&VÂrÂvvöFÇ–v–gBuÒÅ²wöÂÖöÒÖ7&÷72ÖÆ&VÂrÂv7&÷76WföÇWF–öâuÕÒ–f–VÆG2çVW'•6VÆV7F÷"‚râr¶6Ç2’æ†–FFVãÒ6Æ4öÔ†2†ÖöFR“°¢Ð¢6öç7B6†&VDÖöFSÖ6Æ4öÔ†2‚w6†&VG÷vW"r“°¢f÷"†6öç7B6†&VDw&÷WöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖöÒ×6†&VBÖw&÷Wr’’°¢6†&VDw&÷Wç7G–ÆRæF—7Æ’Ò6†&VDÖöFRòrr¢væöæRs°¢Ð¢–b‡6†&VDÖöFR’6Æ4öÔf–ÆÄ&–Æ—G”FFÆ—7B‚“°¢WFFU7FGW2‚“°¢Ó° ¢òòÒÒÒÒÒÒÒÒÒÒw&F†R6Æ7VÆF÷"w2÷vâgVæ7F–öç2ÒÒÒÒÒÒÒÒÒÐ ¢v–æF÷ræ7&VFUö¶VÖöâÒgVæ7F–öâ‡ö¶T–æfòÂââæ&w2’°¢6öç7Bö¶VÖöâÒ÷&–v–æÄ7&VFUö¶VÖöâæ6ÆÂ‡F†—2Âö¶T–æfòÂââæ&w2“°¢òòF†RæF—fR6öç7G'V7F÷"G&VG2âV×G’&–Æ—G’2'W6RF†P¢òò7V6–W2FVfVÇB"âF†RT’w2†÷F†W"’÷F–öâÖVç2æò&–Æ—G’à¢òòæ÷&ÖÆ—¦R&Vf÷&RôÒG&6¶–ær6ò6ÆöæW26ææ÷B&W7F÷&R—Bà¢–b‡G—Vöbö¶T–æfòÓÒw7G&–ærrbbv–æF÷râB‡ö¶T–æfò’æf–æB‚w6VÆV7Bæ&–Æ—G’r’çfÂ‚’ÓÓÒrr’ö¶VÖöâæ&–Æ—G’Òtæò&–Æ—G’s°¢–b‚6Æ4öÔÖöFW2ç6—¦RÇÂG—Vöbö¶T–æfòÓÓÒw7G&–ærr’&WGW&âö¶VÖöã°¢&WGW&âÇ”6Æ4öÒ‡ö¶VÖöâÂö¶T–æfò“°¢Ó° ¢6Æ4öÔæF—fT&6VÆ–æRÒ†f÷&Ò’Óâ°¢–b‚v–æF÷rç6†÷VÆEW6UE2bbv–æF÷rç6†÷VÆEW6U66ÆRbbv–æF÷rç6†÷VÆEW6TÖäÒ’&WGW&âçVÆÃ°¢6öç7B&W7F÷&SÖ6Æ4öÕ&W6W'fTf÷&ÕfÇVW2†f÷&Ò“°¢òòF†—2—2â–çFW&æÂ7FBÖöæÇ’&WÆ’Âæ÷Bö¶VÖöâ7v—F6‚à¢6öç7Bf–VÆG3Õ²ââæFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚v–çWE¶æÖS×vVF†W%ÒÆ–çWE¶æÖS×FW'&–åÒr•ÒæÖ†VÃÓå¶VÂÆVÂæ6†V6¶VEÒ“°¢6öç7BvVF†W#×v–æF÷ræÆ7DWFõvVF†W#òç6Æ–6R‚’ÇFW'&–ã×v–æF÷ræÆ7DWFõFW'&–ãòç6Æ–6R‚’ÆÖçVÃ×v–æF÷ræÆ7DÖçVÅvVF†W#°¢G'’°¢÷&–v–æÄWFõWFFU7FG2æ6ÆÂ‡v–æF÷rÂr2r²f÷&ÒæGG"‚v–Br’“°¢&WGW&â·7FG3¢6Æ4öÕ&VDf÷&Õ7FG2†f÷&Ò’ÂG—W3¢¶f÷&Òæf–æB‚rçG—Sr’çfÂ‚’Âf÷&Òæf–æB‚rçG—S"r’çfÂ‚•Òæf–ÇFW"‡G—RÓâG—RbbG—RÓÒsóóòr—Ó°¢Òf–æÆÇ’°¢&W7F÷&R‚“¶f÷"†6öç7B¶VÂÆ6†V6¶VEÖöbf–VÆG2–VÂæ6†V6¶VCÖ6†V6¶VC°¢–b‡vVF†W"—v–æF÷ræÆ7DWFõvVF†W#×vVF†W#¶–b‡FW'&–â—v–æF÷ræÆ7DWFõFW'&–ã×FW'&–ã·v–æF÷ræÆ7DÖçVÅvVF†W#ÖÖçVÃ°¢Ð¢Ó° ¢v–æF÷ræWFõWFFU7FG2ÒgVæ7F–öâ‡6–FRÂââæ&w2’°¢6öç7Bö¶T–æfòÒv–æF÷râB‡6–FR“°¢6öç7B&–Æ—G’Òö¶T–æfòæf–æB‚w6VÆV7Bæ&–Æ—G’r“°¢6öç7B&W7F÷&UW6W%fÇVW3Ö6Æ4öÕ&W6W'fTf÷&ÕfÇVW2‡ö¶T–æfò“¶6öç7BfÆw3Õ²v–æF÷rç6†÷VÆEW6TÖäÒÂv–æF÷rç6†÷VÆEW6UE2Âv–æF÷rç6†÷VÆEW6U66ÆRÆ6Æ4öÔ÷&FW&VB‚’æ¦ö–â‚rÂr•Òæ¦ö–â‚wÂr“¶6öç7B&Wf–÷W4fÆw3×ö¶T–æfòæFF‚wöÄöÔÆ7DæF—fTfÆw2r“°¢6öç7B&Wf–÷W4&–Æ—G’Ò&–Æ—G’çfÂ‚“°¢6öç7B&Wf–÷W4÷F–öâÒ&–Æ—G’æf–æB‚v÷F–öã§6VÆV7FVBr’æf—'7B‚“°¢6öç7B&Wf–÷W4Æ&VÂÒ&Wf–÷W4÷F–öâçFW‡B‚“°¢6öç7B&Wf–÷W57V6–W2Ò7G&–ær‡ö¶T–æfòæf–æB‚v–çWBç6WB×6VÆV7F÷"Ç6VÆV7Bç6WB×6VÆV7F÷"r’æf—'7B‚’çfÂ‚’ÇÂrr“°¢6öç7B&Wf–÷W4f÷&ÖRÒ7G&–ær‡ö¶T–æfòæf–æB‚ræf÷&ÖRr’çfÂ‚’ÇÂrr“°¢6öç7BÆ7DÆöFVBÒö¶T–æfòæFF‚wöÄöÔÆ7DÆöFVE7V6–W2r“°¢òò¶VWæF—fR6WBÆöF–ærv†VâF†R7GVÂö¼:–Ööâ6†ævW2Â'W@¢òò&W6W'fRÖçVÆÇ’6†÷6Vâ&–Æ—F–W2öâ&÷WF–æR6Æ7VÆF÷"WFFW2à¢ö¶T–æfòæf–æB‚ræ&–Æ—G’÷F–öå¶FF×öÂÖöÓÒ'G'VR%Òr’ç&VÖ÷fR‚“°¢6öç7B&W7VÇBÒ÷&–v–æÄWFõWFFU7FG2æ6ÆÂ‡F†—2Â6–FRÂââæ&w2“°¢6öç7B7W'&VçE7V6–W2Ò7G&–ær‡ö¶T–æfòæf–æB‚v–çWBç6WB×6VÆV7F÷"Ç6VÆV7Bç6WB×6VÆV7F÷"r’æf—'7B‚’çfÂ‚’ÇÂrr“°¢6öç7B7W'&VçDf÷&ÖRÒ7G&–ær‡ö¶T–æfòæf–æB‚ræf÷&ÖRr’çfÂ‚’ÇÂrr“°¢6öç7B6ÖU7V6–W2Ò&Wf–÷W57V6–W2ÓÓÒ7W'&VçE7V6–W2b`¢&Wf–÷W4f÷&ÖRÓÓÒ7W'&VçDf÷&ÖRb`¢Æ7DÆöFVBÓÓÒ7W'&VçE7V6–W2²wÂr²7W'&VçDf÷&ÖS°¢6öç7B&W6W'fVEfÇVW3×6ÖU7V6–W2bbv–æF÷rç6†÷VÆEW6TÖäÒbb‡&Wf–÷W4fÆw3ÓÓÖfÆw7ÇÂ‡&Wf–÷W4fÆw3ÓÓ×VæFVf–æVBbbv–æF÷rç6†÷VÆEW6UE2bbv–æF÷rç6†÷VÆEW6U66ÆR’“°¢–b‡&W6W'fVEfÇVW2—&W7F÷&UW6W%fÇVW2‚“·ö¶T–æfòæFF‚wöÄöÔÆ7DæF—fTfÆw2rÆfÆw2“°¢6öç7BWFFVD&–Æ—G’Òö¶T–æfòæf–æB‚w6VÆV7Bæ&–Æ—G’r“°¢–b‡6ÖU7V6–W2bbv–æF÷rç6†÷VÆEW6TÖäÒbb&Wf–÷W4&–Æ—G’bbWFFVD&–Æ—G’æÆVæwF‚b`¢WFFVD&–Æ—G’çfÂ‚’ÓÒ&Wf–÷W4&–Æ—G’’°¢òò7W7FöÒôÒ&–Æ—F–W2Ö’æ÷B&R–âF†RæF—fRG&÷F÷vâà¢òò&W7F÷&RF†R÷F–öâv—F†÷WBf—&–ærF†R6Æ7VÆF÷"w2æF—fP¢òò6†ævR†æFÆW"Âv†–6‚v÷VÆBÆöBF†R6WBv–âà¢–b‚WFFVD&–Æ—G’æf–æB‚v÷F–öâr’çFô'&’‚’ç6öÖR‚†÷B’Óâ÷BçfÇVRÓÓÒ&Wf–÷W4&–Æ—G’’’°¢WFFVD&–Æ—G’æVæB†æWr÷F–öâ‡&Wf–÷W4Æ&VÂÇÂ&Wf–÷W4&–Æ—G’Â&Wf–÷W4&–Æ—G’’“°¢Ð¢WFFVD&–Æ—G’çfÂ‡&Wf–÷W4&–Æ—G’“°¢WFFVD&–Æ—G’çG&–vvW"‚v6†ævRç6VÆV7C"r“°¢Ð¢–b‡6ÖU7V6–W2bbv–æF÷rç6†÷VÆEW6TÖäÒ—·v–æF÷ræ6Æ4…òâ‡ö¶T–æfò“·v–æF÷ræ6Æ57FG3òâ‡ö¶T–æfò“·Ð¢ö¶T–æfòæFF‚wöÄöÔÆ7DÆöFVE7V6–W2rÂ7W'&VçE7V6–W2²wÂr²7W'&VçDf÷&ÖR“°¢òòæF—fRôÒ6†ævW2÷fW'w&—FRF†R&6R7FG3²&VÇ’÷W"f÷&ÒÖöF–f–W'2à¢–b‡ö¶T–æfòæÆVæwF‚’7–æ46Æ4öÔf÷&Ò‡ö¶T–æfòÂ¶f÷&6S¢&W6W'fVEfÇVW7Ò“°¢&WGW&â&W7VÇC°¢Ó° ¢6öç7B7–æ4f÷&×2Ò‚’Óâ°¢f÷"†6öç7B6–FRöb²r7rÂr7"uÒ’°¢6öç7Bf÷&ÒÒv–æF÷râB‡6–FR“°¢–b†f÷&ÒæÆVæwF‚’7–æ46Æ4öÔf÷&Ò†f÷&Ò“°¢Ð¢Ó°¢ÆWB&Vg&W6…VæF–ærÒfÇ6S°¢6öç7B7v—F6„–ç2ÒæWr6WB‚“°¢6öç7B&Vg&W6„f÷&×2Ò†WFõ6–FR’Óâ°¢–b†WFõ6–FRÓÓÒwrÇÂWFõ6–FRÓÓÒw"r’7v—F6„–ç2æFB†WFõ6–FR“°¢–b‡&Vg&W6…VæF–ær’&WGW&ã°¢&Vg&W6…VæF–ærÒG'VS°¢v–æF÷rç6WEF–ÖV÷WB‚‚’Óâ°¢&Vg&W6…VæF–ærÒfÇ6S°¢òòF†RæF—fR6WBÆöFW"v÷VÆB&W6WBÖçVÆÇ’VF—FVBÖ÷fW2Â—FV×2æB&–Æ—F–W2à¢7–æ4f÷&×2‚“°¢òòÇ’7v—F6‚Ö–âvVF†W"÷FW'&–âöæÇ’f÷"6–FW2F†B6†ævVBà¢–b†6Æ4öÔ&–Æ—G”ÖöFR‚’’7v—F6„–ç2æf÷$V6‚†6Æ4öÔWFõ6WDf–VÆB“°¢7v—F6„–ç2æ6ÆV"‚“°¢6öç7B6ÆÇ4&Vf÷&RÒ6Æ4öÕ7W÷'Bæ6ÆÇ3°¢öÄ6Æ5&V6Æ7VÆFR‚“°¢6Æ4öÕ7W÷'BææWfW$6ÆÆVBÐ¢6Æ4öÔ&–Æ—G”ÖöFR‚’bb6Æ4öÔ÷&FW&VB‚’ç6öÖR†ÖöFSÓçöÄ6Æ4Gfæ6VBæ†2†ÖöFR’’bb6Æ4öÕ7W÷'Bæö²bb6Æ4öÕ7W÷'Bæ6ÆÇ2ÓÓÒ6ÆÇ4&Vf÷&S°¢WFFU7FGW2‚“°¢ÒÂ“°¢Ó° ¢òòÒÒÒÒÒÒÒÒÒÒ¥VW'’†æFÆW'2…6VÆV7C"öæÇ’f—&W2¥VW'’WfVçG2’ÒÒÒÒÒÒÒÒÒÐ ¢f÷"†6öç7B6–FRöb²wrÂw"uÒ’°¢6öç7Bf÷&ÒÒv–æF÷râB†2G·6–FWÖ“°¢òò&V6÷&BF†R7W'&VçFÇ’ÆöFVBö¼:–Ööâöf÷&Ò&Vf÷&RæF—fP¢òòWFFW3²æWfW"&W7F÷&Ræ÷F†W"6WBw2&–Æ—G’'’Ö—7F¶Rà¢f÷&ÒæFF‚wöÄöÔÆ7DÆöFVE7V6–W2rÀ¢7G&–ær†f÷&Òæf–æB‚v–çWBç6WB×6VÆV7F÷"Ç6VÆV7Bç6WB×6VÆV7F÷"r’æf—'7B‚’çfÂ‚’ÇÂrr’²wÂr°¢7G&–ær†f÷&Òæf–æB‚ræf÷&ÖRr’çfÂ‚’ÇÂrr’“° ¢òòF†RæF—fR†æFÆW"‡&Vv—7FW&VBV&Æ–W"’†2§W7B÷fW'w&—GFVâF†P¢òòf÷&Òv—F‚F†RæWrö¼:–Ööâw2FFÂ6ò÷W"&Æ–VB"fÆr—2æð¢òòÆöævW"G'VRâæWrö¼:–Ööâ7v—F6†–ær–âÇ6ò6WG2vVF†W"÷FW'&–âà¢f÷&Òæf–æB‚v–çWBç6WB×6VÆV7F÷"Â6VÆV7Bç6WB×6VÆV7F÷"Âæf÷&ÖRr¢æöfb‚v6†ævRçöÄ6Æ4öÒr¢æöâ‚v6†ævRçöÄ6Æ4öÒrÂ‚’Óâ°¢–b‚6Æ4öÔÖöFW2ç6—¦R’&WGW&ã°¢f÷&Òç&VÖ÷fTFF‚wöÄöÔÆ–VBr“°¢f÷&Òç&VÖ÷fTFF‚wöÄöÔf÷&Ô¶W’r“²òòæF—fR6WB&VÆöBÇ6ò&W6WG2F†R&6R7FG2à¢&Vg&W6„f÷&×2‡6–FR“°¢Ò“° ¢òò6†æv–ærF†R6VÆV7FVB&–Æ—G’—2Ç6ò7v—F6‚Ö–â7FFR6†ævP¢òòf÷"VçG'’&–Æ—F–W2ÂWfVâv†Vâ7V6–W2æB6WB7F’F†R6ÖRà¢f÷&Òæf–æB‚ræ&–Æ—G’r’æöfb‚v6†ævRçöÄ6Æ4öÕvVF†W"r’æöâ‚v6†ævRçöÄ6Æ4öÕvVF†W"rÂ‚’Óâ°¢–b‚6Æ4öÔ&–Æ—G”ÖöFR‚’’&WGW&ã°¢&Vg&W6„f÷&×2‡6–FR“°¢Ò“° ¢f÷&Òæf–æB‚w6VÆV7BæÖ÷fR×6VÆV7F÷"ÂæÖ÷fR×G—Rr¢æöfb‚v6†ævRçöÄ6Æ4öÒr¢æöâ‚v6†ævRçöÄ6Æ4öÒrÂ‚’Óâ°¢–b‚6Æ4öÔ†2‚v6ÖöÖöç2r’’&WGW&ã°¢&Vg&W6„f÷&×2‚“°¢Ò“°¢Ð ¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚wöÂ×6†&VBÖ6†ævRrÂ†WfVçB’Óâ&Vg&W6„f÷&×2†WfVçBæFWF–Ãòç6–FR’“°¢÷fW&fÆ÷ræFDWfVçDÆ—7FVæW"‚v6†ævRrÂ‚’Óâ°¢6Æ4öÔ÷fW&fÆ÷rÒ÷fW&fÆ÷ræ6†V6¶VC°¢f÷"†6öç7B6–FRöb²r7rÂr7"uÒ’v–æF÷ræ6Æ57FG3òâ‡v–æF÷râB‡6–FR’“°¢&Vg&W6„f÷&×2‚“°¢Ò“° ¢òòÒÒÒÒÒÒÒÒÒÒæF—fRDôÒÆ—7FVæW'2ÒÒÒÒÒÒÒÒÒÐ ¢&÷ræFDWfVçDÆ—7FVæW"‚v6†ævRrÂ†WfVçB’Óâ°¢6öç7B–çWBÒWfVçBçF&vWBæ6Æ÷6W7B‚rçöÂÖ6Æ2ÖöÒr“°¢–b‚–çWB’&WGW&ã°¢–b†–çWBæ6†V6¶VB’6Æ4öÔÖöFW2æFB†–çWBçfÇVR“°¢VÇ6R6Æ4öÔÖöFW2æFVÆWFR†–çWBçfÇVR“°¢–b†6Æ4öÔ&–Æ—G”ÖöFR‚’’°¢–ç7FÆÄ6Æ4öÔ&–Æ—G•7W÷'B‚“°¢&Vg&W6„f÷&×2‚wr“°¢&Vg&W6„f÷&×2‚w"r“°¢–b†6Æ4öÔ†2‚wö¶V&–Æ—F–W2r’’°¢6Æ4öÔÆöE4FW‚‚‚’Óâ°¢–b‚6Æ4öÔ†2‚wö¶V&–Æ—F–W2r’’&WGW&ã°¢&Vg&W6„f÷&×2‚“°¢Ò“°¢Ð¢ÒVÇ6R°¢&Vg&W6„f÷&×2‚“°¢Ð¢WFFT–æÆ–æT6öçG&öÇ2‚“°¢Ò“° ¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6†ævRrÂ†WfVçB’Óâ°¢–b‚6Æ4öÔÖöFW2ç6—¦R’&WGW&ã°¢–b†WfVçBçF&vWBæÖF6†W2‚ræöÒ×G&–vvW"r’’°¢&Vg&W6„f÷&×2‚“°¢ÒVÇ6R–b†WfVçBçF&vWBæÖF6†W2‚r7ææGW&RÂ7"ææGW&Rr’’°¢–b†6Æ4öÔ†2‚væGW&W7vr’’&Vg&W6„f÷&×2‚“°¢ÒVÇ6R–b†WfVçBçF&vWBæ6Æ÷6W7B‚rçöÂÖ6Æ2ÖöÒÖf–VÆG2r’’°¢&Vg&W6„f÷&×2‚“°¢Ð¢ÒÂG'VR“° ¢6öç6öÆRæ–æfò„ÄôrÂtFÖvR6Æ7VÆF÷"ôÒ6öçG&öÇ2&VG’r“°¢ÒÂ#S“°¢Ð ¢ò¢ôÅô4Ä5ôU…DTå4”ôå5õ5D%B¢ð¢ò¢6Æ7VÆF÷"FFW"f÷"F†R'VæFÆVBÂVæÖöF–f–VB6†÷vF÷vâ6–×VÆF÷"à¢¢–çWG2&R6æ6†÷G3²&GFÆW2æBFW‚ö&¦V7G2æWfW"&V6V—fR6fVBFV×2à¢¢ð¦gVæ7F–öâ7&VFUöÄ6Æ56–×VÆF÷"‡´FW‚Â&GFÆWÒ’°¢6öç7B–BÒ‚Óâ7G&–ær‡‚ÇÂrr’çFôÆ÷vW$66R‚’ç&WÆ6R‚õµæ×£Ó•ÒörÂrr“°¢6öç7B6&EG—S×G—SÓâ‡´'Vs¢tw&72rÄ–6S¢uvFW"rÄv†÷7C¢u7–6†–2rÄf—'“¢u7–6†–2rÅö—6öã¢tF&²rÄw&÷VæC¢tf–v‡F–ærrÅ&ö6³¢tf–v‡F–ærrÄfÇ––æs¢tæ÷&ÖÂwÒ•·G—U×ÇÇG—S°¢ÆWBF6u&VG“ÖfÇ6S°¢6öç7Bf÷&ÖG2Ò·F†V6&FvÖS¢vvVã—F†V6&FvÖRrÇö¶V&–Æ—F–W3¢vvVã—ö¶V&–Æ—F–W2rÇ6†&VG÷vW#¢vvVã—6†&VG÷vW"rÆgVÆÇ÷FVçF–Ã¢vvVã–gVÆÇ÷FVçF–ÂrÇ6†&–æv—66&–æs¢vvVã—6†&–æv—66&–ærrÇ76—fVvw&W76—fS¢vvVã—76—fVvw&W76—fRrÇFW&÷fW'&–FS¢vvVã—FW&÷fW'&–FRwÓ°¢6öç7B'VÆW2Ò¶7&÷76WföÇWF–öã¢vvVã–7&÷76WföÇWF–öârÆ–çfW'6S¢t–çfW'6RÖöBrÆ&öçW7G—S¢t&öçW2G—RÖöBrÇ&WfVÆF–öæÖöç3¢u&WfVÆF–öæÖöç2ÖöBrÆf÷'FVÖöç3¢vvVã–f÷'FVÖöç2rÆ6FVv÷'—7v¢t6FVv÷'’7vÖöBwÓ°¢gVæ7F–öâ6öæfÆ–7B‡6VÆV7FVBÂ6æF–FFR’°¢6öç7BÆÂÒæWr6WB…²ââç6VÆV7FVBÂ6æF–FFUÒ“°¢6öç7BÖöG2Ò²ââæÆÅÒæf–ÇFW"‡‚Óâf÷&ÖG5·…Ò“°¢–b†ÖöG2æÆVæwF‚â’&WGW&âG¶ÖöG2æÖ†ÖöFSÓäFW‚æf÷&ÖG2ævWB†f÷&ÖG5¶ÖöFUÒ’ææÖRç&WÆ6R‚õåÅ´vVâ•ÅÒòÂrr’’æ¦ö–â‚ræBr—ÒW6RF–ffW&VçB6†÷vF÷vâ&6RÖöG3²6†ÆÆVævR'VÆW26ææ÷B6öÖ&–æRF†V—"67&—G2æ°¢–b†ÆÂæ†2‚v7&÷76WföÇWF–öâr’bfÆÂæ†2‚vg&çF–6gW6–öç2r’—&WGW&ât7&÷72WföÇWF–öâæBg&çF–2gW6–öç2W6R–æ6ö×F–&ÆRFöæ÷"G&ç6f÷&ÖF–öç2âs°¢–b†ÆÂæ†2‚væö†öÆG6&'&VBr’bbÆÂæ†2‚vgVÆÇ÷FVçF–Âr’’&WGW&âtæò†öÆG2&'&VBæBgVÆÂ÷FVçF–Â&WÆ6RF†R6ÖRFÖvRf÷&×VÆâs°¢&WGW&ârs°¢Ð¢òò&—fFRÂ66†VB6ö×÷6—F–öã¢&WF–âF†R6†÷6VâôÒw267&—G2æBgVÆÀ¢òò&÷7FW"ÂF†VâÇ’öæÇ’6†×–öç2rÖV6†æ–72F–ffW&Væ6W2g&öÒvVâ’à¢òòæòvÆö&ÂFW‚F&ÆW2&R×WFFVBæBæòf–Æ&–Æ—G’öÆ–7’—26÷–VBà¢6öç7B6†×–öç4FW†W2ÒæWrÖ‚“°¢gVæ7F–öâ6†×–öç46Æ4FW‚†ÖöB’°¢–b†6†×–öç4FW†W2æ†2†ÖöB’’&WGW&â6†×–öç4FW†W2ævWB†ÖöB“°¢6öç7B&VçCÔFW‚æÖöB†ÖöB’Ææ÷&ÖÃÔFW‚æÖöB‚vvVã’r’Æ6†×–öç3ÔFW‚æÖöB‚v6†×–öç2r“°¢6öç7BæÖSÒv6†×–öç7öÆ6Æ2r¶–B†ÖöB’ÆFWƒÖæWrFW‚æ6öç7G'V7F÷"†æÖR“°¢6öç7B–væ÷&VCÖæWr6WB…²v–æ†W&—BrÂv—4æöç7FæF&BrÂwF–W"rÂvF÷V&ÆW5F–W"rÂvæDFW…F–W"rÂwVç&VÆV6VD†–FFVâuÒ“°¢6öç7B÷fW&Æ“Ò†&6RÆ6†ævVBÆöçFò“Óç°¢6öç7B÷WC×²ââæöçF÷Ó°¢f÷"†6öç7B¶¶W’ÇfÇVUÖöbö&¦V7BæVçG&–W2†6†ævVGÇÇ·Ò’—°¢–b†–væ÷&VBæ†2†¶W’—ÇÇfÇVSÓÓÖ&6Sòå¶¶W•Ò–6öçF–çVS°¢÷WE¶¶W•Ó×fÇVRbgG—VöbfÇVSÓÓÒvö&¦V7Brbb'&’æ—4'&’‡fÇVR¢ö÷fW&Æ’†&6Sòå¶¶W•ÒÇfÇVRÆöçFóòå¶¶W•Ò“§fÇVS°¢Ð¢&WGW&â÷WC°¢Ó°¢6öç7BFF×²ââç&VçBæFFÓ°¢f÷"†6öç7BF&ÆRöb²t&–Æ—F–W2rÂtÖ÷fW2rÂt—FV×2rÂt6öæF—F–öç2rÂuö¶VFW‚rÂuG—T6†'BuÒ—°¢FF·F&ÆUÓ×²ââç&VçBæFF·F&ÆU×Ó°¢f÷"†6öç7B¶¶W’ÇfÇVUÖöbö&¦V7BæVçG&–W2†6†×–öç2æFF·F&ÆU×ÇÇ·Ò’—°¢–b‡fÇVRÓÖæ÷&ÖÂæFF·F&ÆUÓòå¶¶W•Ò–FF·F&ÆUÕ¶¶W•ÓÖ÷fW&Æ’†æ÷&ÖÂæFF·F&ÆUÓòå¶¶W•ÒÇfÇVRÇ&VçBæFF·F&ÆUÓòå¶¶W•Ò“°¢Ð¢Ð¢FFå67&—G3Ö÷fW&Æ’†æ÷&ÖÂæFFå67&—G2Æ6†×–öç2æFFå67&—G2Ç&VçBæFFå67&—G2“°¢FW‚æFF66†SÖFF¶FW‚ævVã×&VçBævVã¶FW‚ç&VçDÖöC×&VçBæ7W'&VçDÖöC°¢FW‚æFW†W5¶æÖUÓÖFWƒ¶6†×–öç4FW†W2ç6WB†ÖöBÆFW‚“·&WGW&âFWƒ°¢Ð¢gVæ7F–öâf÷&ÖDf÷"‡6VÆV7FVBÂvVãÓ’ÂF÷V&ÆW3ÖfÇ6RÂ6†×–öç3ÖfÇ6R’°¢–b†F÷V&ÆW2bg6VÆV7FVBæ–æ6ÇVFW2‚w6†&–æv—66&–ærr’—F‡&÷rW'&÷"‚u6†÷vF÷vâ6†&–ær—26&–ær7W'&VçFÇ’7W÷'G26–ævÆW2öæÇ’âr“°¢6öç7B7V6–ÂÒ6VÆV7FVBæf–æB‡‚Óâf÷&ÖG5·…Ò“°¢6öç7B&6RÒFW‚æf÷&ÖG2ævWB‡7V6–Âòf÷&ÖG5·7V6–ÅÒ¢vvVâr¶vVâ²v7W7FöÖvÖRr“°¢6öç7B'VÆTÆ—7BÒ6VÆV7FVBæf–ÇFW"‡ƒÓç'VÆW5·…Ò’æÖ‡ƒÓç'VÆW5·…Ò“°¢6öç7BW‡G&Ò6VÆV7FVBæ–æ6ÇVFW2‚væö†öÆG6&'&VBr’òFW‚æf÷&ÖG2ævWB‚vvVã–æö†öÆG6&'&VBr’æ7F–öç2¢&6Ræ7F–öç3°¢6öç7B†öö·3Ôö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†&6R’æf–ÇFW"‚…¶¶W•Ò“Óâ†¶W’ç7F'G5v—F‚‚vöâr’bb¶W’ç7F'G5v—F‚‚vöåfÆ–FFRr’—ÇÆ¶W’ç7F'G5v—F‚‚vvWE6†&VBr’’“°¢òòöæÇ’ÖV6†æ–72Âæ÷Bf÷&ÖBw2&ç2÷"ö'F–æ&–Æ—G’öÆ–7’ÂÇ’Fò6Æ72à¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚wG—W7Æ—Br’—°¢6öç7B7Æ—CÔFW‚æf÷&ÖG2ævWB‚vvVã—G—W7Æ—Br’Ç&Wf–÷W3Ö†öö·2æöäÖöF–g”Ö÷fS°¢†öö·2æöäÖöF–g”Ö÷fU&–÷&—G“×7Æ—BæöäÖöF–g”Ö÷fU&–÷&—G“°¢†öö·2æöäÖöF–g”Ö÷fSÖgVæ7F–öâ‚ââæ&w2—·&Wf–÷W3òæÇ’‡F†—2Æ&w2“·&WGW&â7Æ—BæöäÖöF–g”Ö÷fRæÇ’‡F†—2Æ&w2“·Ó°¢Ð¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚wF†V6&FvÖRr’bbF6u&VG’—¶6öç7BF6sÔFW‚æÖöB‚wF†V6&FvÖRr“·fö–BF6ræFF·F6rç7V6–W2ç7V6–W466†Ræ6ÆV"‚“·F6rç7V6–W2æÆÄ66†SÖçVÆÃ·F6u&VG“×G'VS·Ð¢6öç7Bf÷&ÖBÒæWrFW‚äf÷&ÖB‡²ââæ†öö·2ÆæÖS¦&6RææÖRÆÖöC¦6†×–öç3ö6†×–öç46Æ4FW‚†&6RæÖöB’æ7W'&VçDÖöC¦&6RæÖöBÆvÖUG—S¦F÷V&ÆW3òvF÷V&ÆW2s¢w6–ævÆW2rÇ'VÆW6WC§'VÆTÆ—7BÆ7F–öç3¦W‡G&Ò“°¢FW‚æf÷$f÷&ÖB†f÷&ÖB’æf÷&ÖG2ævWE'VÆUF&ÆR†f÷&ÖB“°¢&WGW&âf÷&ÖC°¢Ð¢gVæ7F–öâ7&÷74WföÇWF–öâ†&6TæÖRÆFöæ÷$æÖRÆg&öÕ7FG2Æg&öÕG—W2—°¢–b‚Föæ÷$æÖR—&WGW&âçVÆÃ°¢6öç7B&6SÔFW‚ç7V6–W2ævWB†&6TæÖR’ÆFöæ÷#ÔFW‚ç7V6–W2ævWB†Föæ÷$æÖR’Ç&WfóÔFW‚ç7V6–W2ævWB†Föæ÷"ç&Wfò“°¢–b‚&6RæW†—7G7ÇÂ&6RææfWÇÆ&6Ræ&GFÆTöæÇ’—F‡&÷rW'&÷"†&6TæÖR²r6ææ÷B7&÷72WföÇfRâr“°¢–b‚Föæ÷"æW†—7G7ÇÆFöæ÷"æ&GFÆTöæÇ—ÇÂFöæ÷"ç&Wf÷ÇÂ&WfòæW†—7G7ÇÂ‚&Wfòç&WfòÓÒ&6Rç&Wfò’—F‡&÷rW'&÷"‚t6†ö÷6RâWföÇWF–öâF&vWBöbF†RæW‡BWföÇWF–öâ7FvRâr“°¢6öç7B7FG3×·Ó¶f÷"†6öç7B7FBöb²v‡rÂvF²rÂvFVbrÂw7rÂw7BrÂw7RuÒ—7FG5·7FEÓÔÖF‚æÖ‚ƒÄÖF‚æÖ–âƒ#SRÂ†g&öÕ7FG7ÇÆ&6Ræ&6U7FG2•·7FEÒ¶Föæ÷"æ&6U7FG5·7FEÒ×&Wfòæ&6U7FG5·7FEÒ’“°¢6öç7BG—W3Ò†g&öÕG—W7ÇÆ&6RçG—W2’ç6Æ–6R‚“°¢–b†Föæ÷"çG—W5³ÒÓ×&WfòçG—W5³Ò—G—W5³ÓÖFöæ÷"çG—W5³Ó°¢–b†Föæ÷"çG—W5³ÒÓ×&WfòçG—W5³Ò—G—W5³ÓÖFöæ÷"çG—W5³×ÇÆFöæ÷"çG—W5³Ó°¢&WGW&â·7FG2ÇG—W3¥²ââææWr6WB‡G—W2æf–ÇFW"„&ööÆVâ’•ÒÆ&–Æ—F–W3¤ö&¦V7BçfÇVW2†Föæ÷"æ&–Æ—F–W2’ÇvV–v‡F¶s¤ÖF‚æÖ‚‚ãÄÖF‚ç&÷VæB‚†&6RçvV–v‡F¶r¶Föæ÷"çvV–v‡F¶r×&WfòçvV–v‡F¶r’£’ó—Ó°¢Ð¢gVæ7F–öâ6WDöb‡ÂÖ÷fW2’°¢&WGW&â·7V6–W3§ææÖRÆæÖS§çöÄ7&÷72ÇÂææÖRÆ&–Æ—G“¢‚æ&–Æ—G”öâbe²t–çF–Ö–FFRrÂtF÷væÆöBrÂt–çG&W–B7v÷&BrÂtFVçFÆW726†–VÆBrÂu6Æ÷r7F'BuÒæ–æ6ÇVFW2‡æ&–Æ—G’’“òtæò&–Æ—G’s§æ&–Æ—G’ÇÂtæò&–Æ—G’rÆ—FVÓ§æ—FVÒÇÂrrÆÆWfVÃ§æÆWfVÂÇÂÆæGW&S§ææGW&RÇÂu6W&–÷W2rÆWg3§¶‡£ÆF³£ÆFVc£Ç7£Ç7C£Ç7S£ÂââçæWg7ÒÆ—g3§¶‡£3ÆF³£3ÆFVc£3Ç7£3Ç7C£3Ç7S£3Âââçæ—g7ÒÆvVæFW#§ævVæFW"ÇFW&G—S§çFW&G—RÇÂçöÅFW&G—RÇÂçG—W3òå³ÒÇÂtæ÷&ÖÂrÆÖ÷fW3¦Ö÷fW2æÖ†ÓÓçG—VöbÓÓÓÒw7G&–ærsöÓ¦ÒææÖR—Ó°¢Ð¢gVæ7F–öâ6Æ7VÆFR†ÆBÆÖ÷fRÆf–VÆC×·ÒÆ÷F–öç3×·Ò’°¢6öç7B6VÆV7FVCÖ÷F–öç2æÖöFW2ÇÂµÒÂvVãÖ÷F–öç2ævVâÇÂ“°¢6öç7BöÖ—GFVCÖ÷F–öç2æöÖ—DVffV7C°¢–b†öÖ—GFVCòæ¶–æCÓÓÒt—FVÒr—°¢6öç7B7G&—Ö–çWCÓâ‡²ââæ–çWBÆ—FVÓ¦–B†–çWBæ—FVÒ“ÓÓÖ–B†öÖ—GFVBææÖR“òrs¦–çWBæ—FVÒÇöÅ6†&VD—FV×3¢†–çWBçöÅ6†&VD—FV×7ÇÅµÒ’æf–ÇFW"†æÖSÓæ–B†æÖR’ÓÖ–B†öÖ—GFVBææÖR’—Ò“°¢–b†öÖ—GFVBç6–FSÓÓÒwr–×7G&—†“¶VÇ6RC×7G&—†B“°¢Ð¢6öç7B—4öÖ—GFVCÒ†VffV7BÆ÷væW"“Óâ†öÖ—GFVBbf÷væW#òç6–FSòæ–CÓÓÖöÖ—GFVBç6–FRbf–B†VffV7Còæ–Còç&WÆ6R‚õâ†&–Æ—G—Æ—FVÒ“¢òÂrr’“ÓÓÖ–B†öÖ—GFVBææÖR’b`¢†VffV7CòæVffV7EG—SÓÓÖöÖ—GFVBæ¶–æGÇÆVffV7Còæ–Còç7F'G5v—F‚†öÖ—GFVBæ¶–æBçFôÆ÷vW$66R‚’²s¢r’’“°¢f÷"†6öç7BÖöFRöb6VÆV7FVB—¶6öç7Bv‡“Ö6öæfÆ–7B‡6VÆV7FVBæf–ÇFW"‡ƒÓç‚ÓÖÖöFR’ÆÖöFR“¶–b‡v‡’—F‡&÷rW'&÷"‡v‡’“·Ð¢6öç7Bf÷&ÖCÖf÷&ÖDf÷"‡6VÆV7FVBÆvVâÆf–VÆBævÖUG—SÓÓÒtF÷V&ÆW2rÂ÷F–öç2æ6†×–öç2“°¢6öç7BÖ÷fW3ÖæÖ÷fW3òæÆVæwFƒöæÖ÷fW2æÖ†ÓÓçG—VöbÓÓÓÒw7G&–ærsöÓ¦ÒææÖR“¥¶Ö÷fRææÖUÒÂDÖ÷fW3ÖBæÖ÷fW3òæÆVæwFƒöBæÖ÷fW2æÖ†ÓÓçG—VöbÓÓÓÒw7G&–ærsöÓ¦ÒææÖR“¥²u7Æ6‚uÓ°¢6öç7BFVÓÕ·6WDöb†ÆÖ÷fW2•ÒÆEFVÓÕ·6WDöb†BÆDÖ÷fW2•Ó°¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚w6†&–æv—66&–ærr’–f÷"†6öç7B·FVÒÇÒöbµ¶FVÒÆÒÅ¶EFVÒÆEÕÒ–f÷"†6öç7B—FVÒöbçöÅ6†&VD—FV×2ÇÂµÒ—¶–b‚FW‚æ—FV×2ævWB†—FVÒ’æW†—7G2—F‡&÷rW'&÷"‚uVæ¶æ÷vâ6†&VB—FVÓ¢r¶—FVÒ“·FVÒçW6‚‡·7V6–W3¢tÖWrrÆ&–Æ—G“¢u7–æ6‡&öæ—¦RrÆ—FVÒÆÖ÷fW3¥²u7Æ6‚u×Ò“·Ð¢–b†f–VÆBævÖUG—SÓÓÒtF÷V&ÆW2r–f÷"†6öç7BFVÒöb¶FVÒÆEFVÕÒ––b‡FVÒæÆVæwFƒÃ"—FVÒçW6‚‡·7V6–W3¢tÖWrrÆ&–Æ—G“¢tæò&–Æ—G’rÆÖ÷fW3¥²u7Æ6‚u×Ò“°¢6öç7B#ÖæWr&GFÆR‡¶f÷&ÖBÇ6VVC¥³Ã"Ã2ÃE×Ò“°¢ÆWBÆG°¢6öç7BVffV7G3ÕµÒÇ6VVäVffV7G3ÖæWr6WB‚’Ç&V6÷&F–ætVffV7G3ÖæWr6WB‚“¶ÆWBG&6U†6SÒrrÇVW&–VDVffV7G3ÖçVÆÃ°¢6öç7Bf–VÆE6÷W&6W3×·Ó°¢6öç7BÖV6†æ–4–G3ÖæWr6WB…¶f÷&ÖBæ–BÂââç6VÆV7FVBæÖ†ÖöFSÓæ–B†f÷&ÖG5¶ÖöFU×ÇÇ'VÆW5¶ÖöFU×ÇÂ‚vvVâr¶vVâ¶ÖöFR’’•Ò“°¢gVæ7F–öâ&V6÷&DVffV7B†VffV7BÇF&vWBÇ7FBÆ7F–öâÆffV7FVEF&vWC×F&vWB—°¢–b†öÖ—GFVGÇÂG&6U†6WÇÂVffV7B—&WGW&ã°¢òòf÷&ÖB÷'VÆR†öö·2–×ÆVÖVçBÖV6†æ–73²F†W’&Ræ÷Bf–VÆ@¢òò6öæF—F–öç2÷"&–çF&ÆRVffV7G2Â&Vv&FÆW72öbw&W"G—Rà¢–b†ÖV6†æ–4–G2æ†2†VffV7Bæ–B—ÇÅ²tf÷&ÖBrÂu'VÆRrÂufÆ–FF÷%'VÆRuÒæ–æ6ÇVFW2†VffV7BæVffV7EG—R’—&WGW&ã°¢ÆWB¶–æCÖVffV7BæVffV7EG—S°¢–b†VffV7Bæ–Còç7F'G5v—F‚‚v&–Æ—G“¢r’—¶VffV7CÖ"æFW‚æ&–Æ—F–W2ævWB†VffV7Bæ–Bç6Æ–6Rƒ‚’“¶¶–æCÒt&–Æ—G’s·Ð¢VÇ6R–b†VffV7Bæ–Còç7F'G5v—F‚‚v—FVÓ¢r’—¶VffV7CÖ"æFW‚æ—FV×2ævWB†VffV7Bæ–Bç6Æ–6RƒR’“¶¶–æCÒt—FVÒs·Ð¢VÇ6R–b‚²t&–Æ—G’rÂt—FVÒuÒæ–æ6ÇVFW2†¶–æB’bfVffV7Bæ–BbfVffV7Bæ–CÓÓÖ"æf–VÆBçvVF†W"–¶–æCÒuvVF†W"s°¢VÇ6R–b‚²t&–Æ—G’rÂt—FVÒuÒæ–æ6ÇVFW2†¶–æB’bfVffV7Bæ–BbfVffV7Bæ–CÓÓÖ"æf–VÆBçFW'&–â–¶–æCÒuFW'&–âs°¢VÇ6R–b…²v'&ârÂw6ârÂwF÷‚rÂw6ÇrÂvg'¢rÂw"uÒæ–æ6ÇVFW2†VffV7Bæ–B’–¶–æCÒu7FGW2s°¢–b…²t6öæF—F–öârÂuföÆF–ÆU7FGW2rÂu6–FT6öæF—F–öâuÒæ–æ6ÇVFW2†¶–æB’—¶6öç7B&–Æ—G“Ö"æFW‚æ&–Æ—F–W2ævWB†VffV7Bæ–B“¶–b†&–Æ—G’æW†—7G2bgF&vWCòæ†4&–Æ—G“òâ†&–Æ—G’ææÖR’—¶VffV7CÖ&–Æ—G“¶¶–æCÒt&–Æ—G’s·ÖVÇ6R¶–æCÒtVffV7Bs·Ð¢–b‚²t&–Æ—G’rÂt—FVÒrÂuvVF†W"rÂuFW'&–ârÂu7FGW2rÂtVffV7BuÒæ–æ6ÇVFW2†¶–æB’—&WGW&ã°¢6öç7B6–FSÒ‡F&vWCòç6–FSòæ–GÇÇF&vWCòæ–B“ÓÓÒwsòvGF6¶W"s¢‡F&vWCòç6–FSòæ–GÇÇF&vWCòæ–B“ÓÓÒw"sòvFVfVæFW"s¦çVÆÃ°¢6öç7BffV7FVE6–FSÒ†ffV7FVEF&vWCòç6–FSòæ–GÇÆffV7FVEF&vWCòæ–B“ÓÓÒwsòvGF6¶W"s¢†ffV7FVEF&vWCòç6–FSòæ–GÇÆffV7FVEF&vWCòæ–B“ÓÓÒw"sòvFVfVæFW"s§6–FS°¢6öç7BæÖSÖ¶–æCÓÓÒu7FGW2söVffV7Bæ–C¥7G&–ær†VffV7BææÖWÇÆVffV7Bæ–GÇÂrr’ç&WÆ6R‚õæ&–Æ—G“¢òÂrr“¶6öç7B¶W“Õ·G&6U†6RÇ6–FRÆ¶–æBÆæÖRÇ7FBÆ7F–öâÆffV7FVE6–FUÒæ¦ö–â‚wÂr“°¢–b‚6VVäVffV7G2æ†2†¶W’’—·6VVäVffV7G2æFB†¶W’“¶VffV7G2çW6‚‡·†6S§G&6U†6RÇ6–FRÆ¶–æBÆæÖRÇ7FBÆ7F–öâÆffV7FVE6–FWÒ“·Ð¢–b‡&V6÷&F–ætVffV7G2æ†2†¶W’’—&WGW&ã°¢&V6÷&F–ætVffV7G2æFB†¶W’“°¢G'’°¢6öç7B7F—fF–öãÖ¶–æCÓÓÒtVffV7BrbgF&vWCòçföÆF–ÆW3òå¶VffV7Bæ–EÓòç6÷W&6TVffV7C°¢–b†7F—fF–öãòæVffV7EG—SÓÓÒt&–Æ—G’r—&V6÷&DVffV7B†7F—fF–öâÇF&vWB“°¢6öç7Bf–VÆD¶W“Ö¶–æCÓÓÒuvVF†W"sòwvVF†W"s¦¶–æCÓÓÒuFW'&–âsòwFW'&–âs¦çVÆÂÆ÷&–v–ãÖf–VÆD¶W’bff–VÆE6÷W&6W5¶f–VÆD¶W•Ó°¢–b†÷&–v–âbf÷&–v–âæ–CÓÓÖ"æf–VÆE¶f–VÆD¶W•Òbb†÷&–v–âæVffV7CòæVffV7EG—SÓÓÒt&–Æ—G’wÇÆ÷&–v–âæVffV7CòæVffV7EG—SÓÓÒt—FVÒwÇÂõâ†&–Æ—G—Æ—FVÒ“¢òçFW7B†÷&–v–âæVffV7Còæ–GÇÂrr’’—&V6÷&DVffV7B†÷&–v–âæVffV7BÆ÷&–v–âæ÷væW"“°¢Òf–æÆÇ’·&V6÷&F–ætVffV7G2æFVÆWFR†¶W’“·Ð¢Ð¢6öç7B6†–ãÖ"æ6†–äÖöF–g“°¢"æ6†–äÖöF–g“ÖgVæ7F–öâ†âÆCÓ—¶6öç7Bg&7F–öãÔ'&’æ—4'&’†â“öå³Òöå³Ó¦âöC¶–b†g&7F–öâÓÓbgG&6U†6SÓÓÒvFÖvRr—&V6÷&DVffV7B‡F†—2æVffV7BÇF†—2æVffV7E7FFSòçF&vWB“·&WGW&â6†–âæ6ÆÂ‡F†—2ÆâÆB“·Ó°¢òòö'6W'fR7GVÂ†æFÆW"&WGW&ç22vVÆÂ26†–äÖöF–g“¢5D"æ@¢òò6WfW&Â÷F†W"VffV7G2&WÆ6R&VÆ’fÇVRF—&V7FÇ’„FF&–Æ—G’’à¢6öç7Bf–æD†æFÆW'3Ö"æf–æDWfVçD†æFÆW'3°¢6öç7BG&6VDWfVçG3ÖæWr6WB…²u&W&T†—BrÂtFÖv–æt†—BrÂu6WD&–Æ—G’rÂuG'”FEföÆF–ÆRrÂt6†ævT&ö÷7BrÂuG'”&ö÷7BrÂuG'”VD—FVÒrÂt–Ö×Væ—G’rÂtæVvFT–Ö×Væ—G’rÂuvVF†W$ÖöF–g”FÖvRrÂtFÖvRrÂt7&—F–6Ä†—BrÂtÖöF–g•5D"rÂtÖöF–g”&ö÷7BrÂtÖöF–g•vV–v‡BrÂt&6U÷vW"rÂtÖöF–g”F²rÂtÖöF–g•7rÂtÖöF–g”FVbrÂtÖöF–g•7BrÂtÖöF–g”FÖvRrÂtVffV7F—fVæW72rÂuG'”†—BrÂuG'•&–Ö'”†—BrÂtÖöF–g•G—RrÂtÖöF–g”Ö÷fRrÂtÖöF–g•&–÷&—G’uÒ“°¢6öç7BÖ÷fUf–Ws×ƒÓç°¢–b‚‡ÇÇG—Vöb‚ÓÒvö&¦V7BwÇÇ‚ç6–FR—&WGW&âçVÆÃ°¢&WGW&â¥4ôâç7G&–æv–g’„ö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2‡‚’æf–ÇFW"‚…¶¶W’ÇfÇVUÒ“ÓçfÇVSÓÓÖçVÆÇÇÅ²vçVÖ&W"rÂw7G&–ærrÂv&ööÆVâuÒæ–æ6ÇVFW2‡G—VöbfÇVR—ÇÆ¶W“ÓÓÒvfÆw2wÇÄ'&’æ—4'&’‡fÇVR’bgfÇVRæWfW'’‡cÓå²vçVÖ&W"rÂw7G&–ærrÂv&ööÆVâuÒæ–æ6ÇVFW2‡G—Vöbb’’’ç6÷'B‚…¶ÒÅ¶%Ò“ÓææÆö6ÆT6ö×&R†"’’’“°¢Ó°¢6öç7B&wVÖVçG5f–WsÖ&w3Óä¥4ôâç7G&–æv–g’†&w2æÖ†Ö÷fUf–Wr’“°¢6öç7B×WFF–ætWfVçG3ÖæWr6WB…²u&W&T†—BrÂtÖöF–g”Ö÷fRrÂtÖöF–g•G—RrÂuG'”†—BrÂuG'•&–Ö'”†—BrÂuG'”&ö÷7BrÂt6†ævT&ö÷7BrÂtÖöF–g”&ö÷7BuÒ“°¢"æf–æDWfVçD†æFÆW'3ÖgVæ7F–öâ‡F&vWBÆWfVçBÂââç&W7B—°¢6öç7B†æFÆW'3Öf–æD†æFÆW'2æ6ÆÂ‡F†—2ÇF&vWBÆWfVçBÂââç&W7B’æf–ÇFW"††æFÆW#Óâ—4öÖ—GFVB††æFÆW"æVffV7BÆ†æFÆW"ç7FFSòçF&vWGÇÆ†æFÆW"æVffV7D†öÆFW"’“°¢–b†öÖ—GFVGÇÂG&6VDWfVçG2æ†2†WfVçB’—&WGW&â†æFÆW'3°¢&WGW&â†æFÆW'2æÖ††æFÆW#Óç°¢–b‡G—Vöb†æFÆW"æ6ÆÆ&6²ÓÒvgVæ7F–öâr—&WGW&â†æFÆW#°¢6öç7B†öÆFW#Ö†æFÆW"ç7FFSòçF&vWGÇÆ†æFÆW"æVffV7D†öÆFW#°¢–b‡G&6U†6SÓÓÒvFÖvRrbb††æFÆW"æVffV7BæVffV7EG—SÓÓÒt—FVÒwÇÆ†æFÆW"æVffV7Bæ–Còç7F'G5v—F‚‚v—FVÓ¢r’’bf†öÆFW#òæ–væ÷&–æt—FVÓòâ‚’—°¢–b†"æf–VÆBç6WVFõvVF†W"æÖv–7&ööÒ—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚vÖv–7&ööÒr’Æ†öÆFW"“°¢VÇ6R–b††öÆFW"æ†4&–Æ—G’‚t¶ÇWG¢r’—&V6÷&DVffV7B†"æFW‚æ&–Æ—F–W2ævWB‚t¶ÇWG¢r’Æ†öÆFW"“°¢VÇ6R–b††öÆFW"çföÆF–ÆW2æVÖ&&vò—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚vVÖ&&vòr’Æ†öÆFW"“°¢Ð ¢–b‡G&6U†6SÓÓÒvFÖvRrbb††æFÆW"æVffV7BæVffV7EG—SÓÓÒt&–Æ—G’wÇÆ†æFÆW"æVffV7Bæ–Còç7F'G5v—F‚‚v&–Æ—G“¢r’’bf†öÆFW#òæ–væ÷&–æt&–Æ—G“òâ‚’—°¢f÷"†6öç7Bö¶VÖöâöb"ævWDÆÄ7F—fR‚’––b‚‡ö¶VÖöâæ&–Æ—G“ÓÓÒvæWWG&Æ—¦–ævv2wÇÇö¶VÖöâçföÆF–ÆW5²v&–Æ—G“¦æWWG&Æ—¦–ævv2uÒ’bbö¶VÖöâçföÆF–ÆW2æv7G&ö6–B—&V6÷&DVffV7B†"æFW‚æ&–Æ—F–W2ævWB‚tæWWG&Æ—¦–ærv2r’Çö¶VÖöâ“°¢Ð ¢6öç7B6ÆÆ&6³Ö†æFÆW"æ6ÆÆ&6³°¢&WGW&â²ââæ†æFÆW"Æ6ÆÆ&6³¦gVæ7F–öâ‚ââæ&w2—°¢6öç7B&Wf–÷W5VW&–W3×VW&–VDVffV7G2ÇVW&–W3ÖæWrÖ‚“·VW&–VDVffV7G3×VW&–W3°¢6öç7B&Vf÷&SÖ×WFF–ætWfVçG2æ†2†WfVçB“ö&wVÖVçG5f–Wr†&w2“¦çVÆÂÆ&Vf÷&T&ö÷7G3×G&6U†6SÓÓÒvVçG'’rbe²t6†ævT&ö÷7BrÂuG'”&ö÷7BuÒæ–æ6ÇVFW2†WfVçB“÷²ââæ&w5³×Ó¦çVÆÃ¶ÆWBfÇVS·G'—·fÇVSÖ6ÆÆ&6²æÇ’‡F†—2Æ&w2“·Öf–æÆÇ—·VW&–VDVffV7G3×&Wf–÷W5VW&–W3·Ð¢–b‡G&6U†6SÓÓÒvFÖvRr–f÷"†6öç7B¶VffV7BÆ÷væW'ÒöbVW&–W2çfÇVW2‚’—&V6÷&DVffV7B†VffV7BÆ÷væW"“°¢–b‡G&6U†6Rbb‚‡G—VöbfÇVSÓÓÒvçVÖ&W"rbgfÇVRÓÖ&w5³Ò—ÇÇfÇVSÓÓÖfÇ6WÇÂ†&Vf÷&RÓÖçVÆÂbf&wVÖVçG5f–Wr†&w2’ÓÖ&Vf÷&R’’—°¢–b‡G&6U†6SÓÓÒvVçG'’rbe²t6†ævT&ö÷7BrÂuG'”&ö÷7BuÒæ–æ6ÇVFW2†WfVçB’—¶f÷"†6öç7B7FBöb²vF²rÂvFVbrÂw7rÂw7BrÂw7RuÒ––b†&Vf÷&T&ö÷7G3òå·7FEÒÓÖ&w5³Óòå·7FEÒ—&V6÷&DVffV7B††æFÆW"æVffV7BÆ†æFÆW"ç7FFSòçF&vWGÇÆ†æFÆW"æVffV7D†öÆFW"Ç7FBÂ&w5³Óòå·7FEÓòw&WfVçFVBs¢vÖöF–f–VBr“·Ð¢VÇ6R–b‡G&6U†6RÓÒvVçG'’r—&V6÷&DVffV7B††æFÆW"æVffV7BÆ†æFÆW"ç7FFSòçF&vWGÇÆ†æFÆW"æVffV7D†öÆFW"“°¢Ð¢&WGW&âfÇVS°¢×Ó°¢Ò“°¢Ó°¢6öç7B6–ævÆSÖ"ç6–ævÆTWfVçC°¢"ç6–ævÆTWfVçCÖgVæ7F–öâ†WfVçBÆVffV7BÇ7FFRÇF&vWBÇ6÷W&6RÇ6÷W&6TVffV7BÇ&VÆ’Âââç&W7B—°¢òò7v—F6‚Ö–âG&–vvW"—2÷F–öæÂ–â6Æ7VÆF÷"6æ6†÷Bâ6¶——G0¢òòæF—fR7F'B6ÆÆ&6²Â&WF–æ–ærF†R&–Æ—G’æB—G2÷F†W"†æFÆW'2à¢–b†WfVçCÓÓÒu7F'BwÇÆWfVçCÓÓÒu7v—F6„–âr—°¢6öç7B÷væW#×7FFSòçF&vWGÇÇF&vWBÆ&–Æ—G”–CÖ–B†VffV7Còæ–B’ç&WÆ6R‚õæ&–Æ—G’òÂrr“°¢6öç7B–çWCÖ÷væW#òç6–FSòæ–CÓÓÒwsö¦÷væW#òç6–FSòæ–CÓÓÒw"söC¦çVÆÃ°¢–b†–çWBbe²v–çF–Ö–FFRrÂvF÷væÆöBrÂv–çG&W–G7v÷&BrÂvFVçFÆW776†–VÆBrÂw6Æ÷w7F'BrÂwFW&f÷&×¦W&òuÒæ–æ6ÇVFW2†&–Æ—G”–B’—°¢6öç7BW‡Æ–6—CÔö&¦V7BæVçG&–W2†–çWBçöÄVçG'”&–Æ—F–W7ÇÇ·Ò’æf–æB‚…¶æÖUÒ“Óæ–B†æÖR“ÓÓÖ&–Æ—G”–B“òå³Ó°¢–b†W‡Æ–6—CÓÓÖfÇ6WÇÆW‡Æ–6—CÓÓ×VæFVf–æVBbf–B†–çWBæ&–Æ—G’“ÓÓÖ&–Æ—G”–Bbf–çWBæ&–Æ—G”öãÓÓÖfÇ6R—&WGW&â&VÆ“ÓÓ×VæFVf–æVC÷G'VS§&VÆ“°¢Ð¢Ð¢–b†—4öÖ—GFVB†VffV7BÇ7FFSòçF&vWGÇÇF&vWB’—&WGW&â&VÆ“ÓÓ×VæFVf–æVC÷G'VS§&VÆ“°¢–b†öÖ—GFVB—&WGW&â6–ævÆRæ6ÆÂ‡F†—2ÆWfVçBÆVffV7BÇ7FFRÇF&vWBÇ6÷W&6RÇ6÷W&6TVffV7BÇ&VÆ’Âââç&W7B“°¢6öç7B&Vf÷&SÖÖ÷fUf–Wr‡&VÆ’’ÆVçG'”&ö÷7G3×G&6U†6SÓÓÒvVçG'’rbgF&vWCòæ&ö÷7G3÷²ââçF&vWBæ&ö÷7G7Ó¦çVÆÂÇfÇVS×6–ævÆRæ6ÆÂ‡F†—2ÆWfVçBÆVffV7BÇ7FFRÇF&vWBÇ6÷W&6RÇ6÷W&6TVffV7BÇ&VÆ’Âââç&W7B“°¢–b†VçG'”&ö÷7G2–f÷"†6öç7B7FBöb²vF²rÂvFVbrÂw7rÂw7BrÂw7RuÒ––b†VçG'”&ö÷7G5·7FEÒÓ×F&vWBæ&ö÷7G5·7FEÒ—&V6÷&DVffV7B†VffV7BÇ7FFSòçF&vWGÇÇF&vWBÇ7FBÇF&vWBæ&ö÷7G5·7FEÓÓÓÓòw&W7F÷&VBs§VæFVf–æVBÇF&vWB“°¢–b‡G&6VDWfVçG2æ†2†WfVçB’bgG&6U†6Rbb‚‡G—Vöb&VÆ“ÓÓÒvçVÖ&W"rbgfÇVRÓ×&VÆ’—ÇÇfÇVSÓÓÖfÇ6WÇÆÖ÷fUf–Wr‡&VÆ’’ÓÖ&Vf÷&R’—&V6÷&DVffV7B†VffV7BÇ7FFSòçF&vWGÇÇF&vWB“°¢&WGW&âfÇVS°¢Ó°¢6öç7BFCÖ"æFC°¢"æFCÖgVæ7F–öâ‚ââæ&w2—°¢–b‚†&w5³ÒÓÒr×7F'BwÇÆ&w5³%ÓÓÓÒwG—V6†ævRr’bb‡G&6U†6RÓÒvVçG'’wÇÅ²rÖ&ö÷7BrÂr×Væ&ö÷7BuÒæ–æ6ÇVFW2†&w5³Ò’’bb‡G&6U†6SÓÓÒw&W6–GVÂsõ²rÖ–Ö×VæRrÂrÖ†VÂrÂrÖFÖvRuÓ¥²r×7F'BrÂrÖ–Ö×VæRrÂrÖ†VÂrÂrÖFÖvRrÂrÖ&ö÷7BrÂr×Væ&ö÷7BrÂrÖ7F—fFRrÂrÖVæF—FVÒuÒ’æ–æ6ÇVFW2†&w5³Ò’—°¢6öç7B&ö÷7CÕ²rÖ&ö÷7BrÂr×Væ&ö÷7BuÒæ–æ6ÇVFW2†&w5³Ò’Æ÷væW#Ö&ö÷7BbgF†—2æVffV7E7FFSòçF&vWCòç6–FS÷F†—2æVffV7E7FFRçF&vWC¦&w5³Ó°¢&V6÷&DVffV7B‡F†—2æVffV7BÆ÷væW"Å²rÖ&ö÷7BrÂr×Væ&ö÷7BuÒæ–æ6ÇVFW2†&w5³Ò“ö&w5³%Ó§VæFVf–æVBÆ&w5³ÓÓÓÒrÖ†VÂsòw&V6÷fW'’s¦&w5³ÓÓÓÒrÖFÖvRsòvFÖvRs§VæFVf–æVBÆ&w5³Ò“°¢f÷"†6öç7B&röb&w2––b‡G—Vöb&sÓÓÒw7G&–ærr—°¢6öç7BÖF6ƒÒõÅ¶g&öÕÅÒ†&–Æ—G—Æ—FVÒ“¢‚â²’ö’æW†V2†&r“°¢–b†ÖF6‚—&V6÷&DVffV7B†ÖF6…³ÒçFôÆ÷vW$66R‚“ÓÓÒv&–Æ—G’s÷F†—2æFW‚æ&–Æ—F–W2ævWB†ÖF6…³%Ò“§F†—2æFW‚æ—FV×2ævWB†ÖF6…³%Ò’Æ÷væW"ÇVæFVf–æVBÆ&w5³ÓÓÓÒrÖ†VÂsòw&V6÷fW'’s¦&w5³ÓÓÓÒrÖFÖvRsòvFÖvRs§VæFVf–æVBÆ&w5³Ò“°¢Ð¢Ð¢&WGW&âFBæÇ’‡F†—2Æ&w2“°¢Ó°¢6öç7B7W&W73Ö"ç7W&W76–æt&–Æ—G“°¢"ç7W&W76–æt&–Æ—G“ÖgVæ7F–öâ‡F&vWB—°¢6öç7B–W3×7W&W72æ6ÆÂ‡F†—2ÇF&vWB“°¢–b‡–W2bgG&6U†6SÓÓÒvFÖvRrbgF†—2æ7F—fTÖ÷fSòæ–væ÷&T&–Æ—G’—°¢f÷"†6öç7BæÖRöb²tÖöÆB'&V¶W"rÂuFW&föÇBrÂuGW&&ö&Æ¦RuÒ––b†æ†4&–Æ—G’†æÖR’—&V6÷&DVffV7B‡F†—2æFW‚æ&–Æ—F–W2ævWB†æÖR’Æ“°¢Ð¢–b‚–W2bgG&6U†6SÓÓÒvFÖvRrbgF†—2æ7F—fTÖ÷fSòæ–væ÷&T&–Æ—G’bgF&vWCòæ†4—FVÒ‚t&–Æ—G’6†–VÆBr’—&V6÷&DVffV7B‡F†—2æFW‚æ—FV×2ævWB‚t&–Æ—G’6†–VÆBr’ÇF&vWB“°¢&WGW&â–W3°¢Ó°¢G&6U†6SÒvVçG'’s°¢6öç7B7W&W75vVF†W#Ö"æf–VÆBç7W&W76–æuvVF†W#°¢"æf–VÆBç7W&W76–æuvVF†W#ÖgVæ7F–öâ‚ââæ&w2—°¢6öç7B–W3×7W&W75vVF†W"æÇ’‡F†—2Æ&w2“°¢–b‡–W2bgG&6U†6SÓÓÒvFÖvRrbb†"æWfVçCòæ–CÓÓÒuvVF†W$ÖöF–g”FÖvRwÇÇVW&–VDVffV7G2’–f÷"†6öç7Bö¶VÖöâöb"ævWDÆÄ7F—fR‚’––b‚ö¶VÖöâæ–væ÷&–æt&–Æ—G’‚’—°¢f÷"†6öç7B–Böb·ö¶VÖöâæ&–Æ—G’Âââäö&¦V7Bæ¶W—2‡ö¶VÖöâçföÆF–ÆW2’æf–ÇFW"‡ƒÓç‚ç7F'G5v—F‚‚v&–Æ—G“¢r’’æÖ‡ƒÓç‚ç6Æ–6Rƒ‚’•Ò—¶6öç7BVffV7CÖ"æFW‚æ&–Æ—F–W2ævWB†–B“¶–b†VffV7Bç7W&W75vVF†W"—&V6÷&DVffV7B†VffV7BÇö¶VÖöâ“·Ð¢Ð¢&WGW&â–W3°¢Ó°¢f÷"†6öç7B¶ÖWF†öBÆ¶W•Ööbµ²w6WEvVF†W"rÂwvVF†W"uÒÅ²w6WEFW'&–ârÂwFW'&–âuÕÒ—°¢6öç7B6WGFW#Ö"æf–VÆE¶ÖWF†öEÓ°¢"æf–VÆE¶ÖWF†öEÓÖgVæ7F–öâ‡7FGW2Ç6÷W&6RÇ6÷W&6TVffV7BÂââæ&w2—°¢6öç7B÷&–v–ã×6÷W&6TVffV7GÇÆ"æVffV7BÇfÇVS×6WGFW"æ6ÆÂ‡F†—2Ç7FGW2Ç6÷W&6RÇ6÷W&6TVffV7BÂââæ&w2“°¢–b‡fÇVR–f–VÆE6÷W&6W5¶¶W•Ó×¶–C§F†—5¶¶W•ÒÆVffV7C¦÷&–v–âÆ÷væW#§F†—5¶¶W’²u7FFRuÓòç6÷W&6WÇÇ6÷W&6WÇÆ"æWfVçCòçF&vWGÓ°¢&WGW&âfÇVS°¢Ó°¢Ð¢6öç7B6÷W&6Tf÷"Ò‡G—RÂ÷&–v–æÃÖ’Óâ¶6öç7B6÷W&6SÔö&¦V7Bæ7&VFR†÷&–v–æÂ“·6÷W&6RçFW&G—S×G—RÇÂ÷&–v–æÂçFW&G—S·6÷W&6RævWEG—W3Ò‚“Óå·G—RÇÂ÷&–v–æÂævWEG—W2‚•³ÕÓ·&WGW&â6÷W&6S·Ó°¢gVæ7F–öâ6WGW‡Æ–çWB’°¢f÷"†6öç7B7FBöb²v‡rÂvF²rÂvFVbrÂw7rÂw7BrÂw7RuÒ––b†–çWBç&u7FG3òå·7FEÓã—°¢–b‡7FCÓÓÒv‡r—æÖ†‡×æ&6TÖ†‡Ö–çWBç&u7FG2æ‡°¢VÇ6Rç7F÷&VE7FG5·7FEÓ×æ&6U7F÷&VE7FG5·7FEÓÖ–çWBç&u7FG5·7FEÓ°¢Ð¢æ‡ÔÖF‚æÖ–â‡æÖ†‡Æ–çWBæ÷&–v–æÄ7W$…óò–çWBæ7W$…óòæÖ†‡“°¢f÷"†6öç7B·7FBÇfÇVUÒöbö&¦V7BæVçG&–W2†–çWBæ&ö÷7G7ÇÇ·Ò’—æ&ö÷7G5·7FEÓÔÖF‚æÖ‚‚ÓbÄÖF‚æÖ–âƒbÇfÇVR²‡æ&ö÷7G5·7FE×ÇÃ’’“°¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚v7&÷76WföÇWF–öâr’bf–çWBçöÄ7&÷72—¶6öç7B7&÷73Ö7&÷74WföÇWF–öâ†–çWBææÖRÆ–çWBçöÄ7&÷72“·ç7V6–W3×²ââçç7V6–W2ÆæfS¦fÇ6RÆWf÷3¥µÒÇvV–v‡F¶s¦7&÷72çvV–v‡F¶rÇvV–v‡F†s¤ÖF‚ç&÷VæB†7&÷72çvV–v‡F¶r£—Ó·æ&6U7V6–W3×ç7V6–W3·çvV–v‡F†s×ç7V6–W2çvV–v‡F†s·Ð¢–b†–çWBæ&–Æ—G’—·æ&–Æ—G“Ö–B†–çWBæ&–Æ—G’“·æ&–Æ—G•7FFRæ–C×æ&–Æ—G“·Ð¢–b†–çWBçvV–v‡F¶sã—·çvV–v‡F†sÔÖF‚æÖ‚ƒÄÖF‚ç&÷VæB†–çWBçvV–v‡F¶r£’“·ç7V6–W3×²ââçç7V6–W2ÇvV–v‡F†s§çvV–v‡F†rÇvV–v‡F¶s§çvV–v‡F†róÓ·Ð¢çG—W3×6VÆV7FVBæ–æ6ÇVFW2‚wF†V6&FvÖRr“õ²ââææWr6WB‚†–çWBçG—W7ÇÇçG—W2’æÖ†6&EG—R’•Ó¢†–çWBçG—W2ÇÂçG—W2’ç6Æ–6R‚“°¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚wF†V6&FvÖRr’—·çFW&G—SÖ6&EG—R‡çFW&G—R“¶–b†–çWBçFW&G—R—çFW&7FÆÆ—¦VCÖ6&EG—R†–çWBçFW&G—R“·Ð¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚v&öçW7G—Rr’bbçG—W2æ–æ6ÇVFW2‡çFW&G—R’—çG—W2çW6‚‡çFW&G—R“°¢ç7FGW3Ö–çWBç7FGW2ÇÂrs·ç7FGW57FFS×¶–C§ç7FGW2ÇF&vWC§Ç6÷W&6S§6÷W&6Tf÷"†÷F–öç2çG—W3òå¶–çWBçöÅ6–FR²r×7FGW2uÒ’Ç6÷W&6U6Æ÷C¦ævWE6Æ÷B‚’Ç7FvS¦–çWBç7FGW3ÓÓÒwF÷‚sôÖF‚æÖ‚ƒÂ†–çWBçF÷†–46÷VçFW'ÇÃ’Ó“£Ó°¢ç7FGW57FFRçG—SÖ÷F–öç2çG—W3òå¶–çWBçöÅ6–FR²r×7FGW2uÒÇÂçG—W5³Ó°¢–b†–çWBçFW&G—R—çFW&7FÆÆ—¦VCÖ–çWBçFW&G—S°¢–b†–çWBæ—4G–æÖ†VB—·æFEföÆF–ÆR‚vG–æÖ‚r“·æ‡ÔÖF‚æÖ–â‡æÖ†‡Â†–çWBæ÷&–v–æÄ7W$…óö–çWBç&u7FG2æ‡’£"“·Ð¢6öç7B7F—fFVCÖ–çWBæ&–Æ—G”öâbgæ†4&–Æ—G’†–çWBæ&–Æ—G’“°¢–b†7F—fFVBbb–çWBæ&–Æ—G“ÓÓÒtfÆ6‚f—&Rr—æFEföÆF–ÆR‚vfÆ6†f—&Rr“°¢–b†7F—fFVBbb–çWBæ&–Æ—G“ÓÓÒuVæ'W&FVâr—æFEföÆF–ÆR‚wVæ'W&FVâr“°¢–b†7F—fFVBbb–çWBæ&–Æ—G“ÓÓÒtVÆV7G&öÖ÷'†÷6—2r—·æFEföÆF–ÆR‚v6†&vRrÇ“¶–b‡çföÆF–ÆW2æ6†&vR—çföÆF–ÆW2æ6†&vRç6÷W&6TVffV7CÖ"æFW‚æ&–Æ—F–W2ævWB†–çWBæ&–Æ—G’“·Ð¢–b†7F—fFVBbb–çWBæ&–Æ—G“ÓÓÒu6Æ÷r7F'Br—æFEföÆF–ÆR‚w6Æ÷w7F'Br“°¢–b†–çWBæÆÆ–W4f–çFVB—ç6–FRçF÷FÄf–çFVCÖ–çWBæÆÆ–W4f–çFVC°¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚w6†&VG÷vW"r’’f÷"†6öç7B&–Æ—G’öb–çWBçöÅ6†&VD&–Æ—F–W2ÇÂµÒ—æFEföÆF–ÆR‚v&–Æ—G“¢r¶–B†&–Æ—G’’Ç“°¢Ð¢òò6÷VçFW&f7GVÂ'Vç2F—6&ÆRöæR6÷W&6Rv—F†÷WBFVÆWF–ær÷&V÷&FW&–ærF†P¢òò6†&VBööÂâF†—2&W6W'fW2WfVçBF–R÷&FW"æBF†R÷F†W"6÷W&6W2à¢–b†öÖ—GFVB—°¢6öç7B7F'CÖ"ç7F'C°¢"ç7F'CÖgVæ7F–öâ‚ââæ&w2—°¢f÷"†6öç7B6–FRöbF†—2ç6–FW2–f÷"†6öç7Bö¶VÖöâöb6–FSòçö¶VÖöçÇÅµÒ—°¢–b‡ö¶VÖöâç6–FRæ–BÓÖöÖ—GFVBç6–FWÇÇö¶VÖöâåõöGG&–'WF–öåw&VB–6öçF–çVS°¢ö¶VÖöâåõöGG&–'WF–öåw&VC×G'VS°¢–b†öÖ—GFVBæ¶–æCÓÓÒt—FVÒrbf–B‡ö¶VÖöâæ—FVÒ“ÓÓÖ–B†öÖ—GFVBææÖR’—ö¶VÖöâæ—FVÓÒrs°¢–b†öÖ—GFVBæ¶–æCÓÓÒt&–Æ—G’rbf–B‡ö¶VÖöâæ&–Æ—G’“ÓÓÖ–B†öÖ—GFVBææÖR’—ö¶VÖöâæ&–Æ—G“Òvæö&–Æ—G’s°¢6öç7B¶–æCÖöÖ—GFVBæ¶–æCÓÓÒt&–Æ—G’sòt&–Æ—G’s¢t—FVÒs°¢6öç7B†3×ö¶VÖöå²v†2r¶¶–æEÒÆvWC×ö¶VÖöå²vvWBr¶¶–æEÓ°¢ö¶VÖöå²v†2r¶¶–æEÓÖgVæ7F–öâ†æÖW2Âââç&W7B—°¢6öç7BÆÆ÷vVCÒ„'&’æ—4'&’†æÖW2“öæÖW3¥¶æÖW5Ò’æf–ÇFW"†æÖSÓæ–B†æÖR’ÓÖ–B†öÖ—GFVBææÖR’“°¢&WGW&âÆÆ÷vVBæÆVæwFƒö†2æ6ÆÂ‡F†—2Ä'&’æ—4'&’†æÖW2“öÆÆ÷vVC¦ÆÆ÷vVE³ÒÂââç&W7B“¦fÇ6S°¢Ó°¢ö¶VÖöå²vvWBr¶¶–æEÓÖgVæ7F–öâ‚ââç&W7B—¶6öç7BVffV7CÖvWBæÇ’‡F†—2Ç&W7B“·&WGW&â—4öÖ—GFVB†VffV7BÇF†—2“ö"æFW…¶¶–æCÓÓÒt&–Æ—G’sòv&–Æ—F–W2s¢v—FV×2uÒævWB‚rr“¦VffV7C·Ó°¢Ð¢&WGW&â7F'BæÇ’‡F†—2Æ&w2“°¢Ó°¢Ð¢"ç6WEÆ–W"‚wrÇ¶æÖS¢tGF6¶W"rÇFVÓ¦FV×Ò“°¢"ç6WEÆ–W"‚w"rÇ¶æÖS¢tFVfVæFW"rÇFVÓ¦EFV×Ò“°¢–b‚"ç7F'FVB–"ç7F'B‚“°¢–b†"ç&WVW7E7FFSÓÓÒwFV×&Wf–Wrr—¶"æ6†ö÷6R‚wrÂwFVÒr“¶"æ6†ö÷6R‚w"rÂwFVÒr“·Ð¢Ö"ççö¶VÖöå³Ó¶GÖ"ç"çö¶VÖöå³Ó°¢–b‚æ—47F—fR—¶"çæ7F—fU³ÓÖ¶æ—47F—fS×G'VS·Ð¢–b‚Gæ—47F—fR—¶"ç"æ7F—fU³ÓÖG¶Gæ—47F—fS×G'VS·Ð¢6WGW†Æ“·6WGW†GÆB“°¢–b†öÖ—GFVB–f÷"†6öç7Bö¶VÖöâöb¶ÆGÒ––b‡ö¶VÖöâç6–FRæ–CÓÓÖöÖ—GFVBç6–FR—°¢–b†öÖ—GFVBæ¶–æCÓÓÒt—FVÒrbf–B‡ö¶VÖöâæ—FVÒ“ÓÓÖ–B†öÖ—GFVBææÖR’—ö¶VÖöâæ—FVÓÒrs°¢–b†öÖ—GFVBæ¶–æCÓÓÒt&–Æ—G’rbf–B‡ö¶VÖöâæ&–Æ—G’“ÓÓÖ–B†öÖ—GFVBææÖR’—ö¶VÖöâæ&–Æ—G“Òvæö&–Æ—G’s°¢FVÆWFRö¶VÖöâçföÆF–ÆW5¶öÖ—GFVBæ¶–æBçFôÆ÷vW$66R‚’²s¢r¶–B†öÖ—GFVBææÖR•Ó°¢Ð¢f÷"†6öç7Bö¶VÖöâöb¶ÆGÒ—°¢f÷"†6öç7B¶ÖWF†öBÆ¶–æEÖöbµ²v†4&–Æ—G’rÂv&–Æ—F–W2uÒÅ²v†4—FVÒrÂv—FV×2uÕÒ—°¢6öç7B÷&–v–æÃ×ö¶VÖöå¶ÖWF†öEÓ°¢ö¶VÖöå¶ÖWF†öEÓÖgVæ7F–öâ†æÖW2Âââæ&w2—°¢6öç7BfÇVSÖ÷&–v–æÂæ6ÆÂ‡F†—2ÆæÖW2Âââæ&w2“°¢–b‚öÖ—GFVBbgfÇVRbgVW&–VDVffV7G2bgG&6U†6SÓÓÒvFÖvRr–f÷"†6öç7BæÖRöb'&’æ—4'&’†æÖW2“öæÖW3¥¶æÖW5Ò––b†÷&–v–æÂæ6ÆÂ‡F†—2ÆæÖRÂââæ&w2’—°¢6öç7BVffV7CÖ"æFW…¶¶–æEÒævWB…7G&–ær†æÖR’ç&WÆ6R‚õâ†&–Æ—G—Æ—FVÒ“¢òÂrr’“°¢–b†VffV7BæW†—7G2—VW&–VDVffV7G2ç6WB‡F†—2ç6–FRæ–B²wÂr¶¶–æB²wÂr¶VffV7Bæ–BÇ¶VffV7BÆ÷væW#§F†—7Ò“°¢Ð¢&WGW&âfÇVS°¢Ó°¢Ð¢6öç7B–Ö×Væ—G“×ö¶VÖöâç'Vä–Ö×Væ—G“°¢ö¶VÖöâç'Vä–Ö×Væ—G“ÖgVæ7F–öâ‡6÷W&6RÂââæ&w2—°¢6öç7B–W3Ö–Ö×Væ—G’æ6ÆÂ‡F†—2Ç6÷W&6RÂââæ&w2’ÇG—S×G—Vöb6÷W&6SÓÓÒw7G&–ærs÷6÷W&6S§6÷W&6SòçG—S°¢–b‡G&6U†6SÓÓÒvFÖvRrbgG—SÓÓÒtw&÷VæBr—°¢6öç7Bw&÷VæFVC×F†—2æ—4w&÷VæFVB‚“°¢–b‚–W2bfw&÷VæFVCÓÓÖçVÆÂ—¶f÷"†6öç7BæÖRöb²tÆWf—FFRrÂtVVÆWfFRuÒ––b‡F†—2æ†4&–Æ—G’†æÖR’—&V6÷&DVffV7B†"æFW‚æ&–Æ—F–W2ævWB†æÖR’ÇF†—2“·Ð¢VÇ6R–b‚–W2bbF†—2æ†5G—R‚tfÇ––ærr’—°¢–b‡F†—2çföÆF–ÆW2æÖvæWG&—6R—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚vÖvæWG&—6Rr’ÇF†—2“°¢VÇ6R–b‡F†—2çföÆF–ÆW2çFVÆV¶–æW6—2—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚wFVÆV¶–æW6—2r’ÇF†—2“°¢VÇ6R–b‡F†—2æ†4—FVÒ‚t—"&ÆÆööâr’—&V6÷&DVffV7B†"æFW‚æ—FV×2ævWB‚t—"&ÆÆööâr’ÇF†—2“°¢Ð¢–b‡–W2bf"æf–VÆBç6WVFõvVF†W"æw&f—G’bb‡F†—2æ†5G—R‚tfÇ––ærr—ÇÇF†—2æ†4&–Æ—G’‚tÆWf—FFRr—ÇÇF†—2æ†4—FVÒ‚t—"&ÆÆööâr’’—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚vw&f—G’r’ÇF†—2“°¢VÇ6R–b‡–W2bgF†—2æ†4—FVÒ‚t—&öâ&ÆÂr’bb‡F†—2æ†5G—R‚tfÇ––ærr—ÇÇF†—2æ†4&–Æ—G’‚tÆWf—FFRr’’—&V6÷&DVffV7B†"æFW‚æ—FV×2ævWB‚t—&öâ&ÆÂr’ÇF†—2“°¢Ð¢&WGW&â–W3°¢Ó°¢Ð ¢6öç7BvVF†W#×µ7Vã¢w7Væç–F’rÅ&–ã¢w&–æFæ6RrÅ6æC¢w6æG7F÷&ÒrÅ6æ÷s¢w6æ÷w66RrÄ†–Ã¢v†–ÂrÂt†'6‚7Vç6†–æRs¢vFW6öÆFVÆæBrÂt†Vg’&–âs¢w&–Ö÷&F–Ç6VrÂu7G&öærv–æG2s¢vFVÇF7G&VÒwÓ°¢6öç7BFW'&–ã×´VÆV7G&–3¢vVÆV7G&–7FW'&–ârÄw&77“¢vw&77—FW'&–ârÄÖ—7G“¢vÖ—7G—FW'&–ârÅ7–6†–3¢w7–6†–7FW'&–âwÓ°¢–b†f–VÆBçvVF†W"—°¢6öç7B&WVW7FVC×vVF†W%¶f–VÆBçvVF†W%Ó°¢–b†"æf–VÆBç6WEvVF†W"‡&WVW7FVBÆ—ÇÆ"æf–VÆBçvVF†W#ÓÓ×&WVW7FVB–"æf–VÆBçvVF†W%7FFRç6÷W&6S×6÷W&6Tf÷"†÷F–öç2çG—W3òçvVF†W"ÇÂ‡6VÆV7FVBæ–æ6ÇVFW2‚w76—fVvw&W76—fRr“öçG—W5³Ó¦çFW&G—R’“°¢ÒVÇ6R–b‚²vFW6öÆFVÆæBrÂw&–Ö÷&F–Ç6VrÂvFVÇF7G&VÒuÒæ–æ6ÇVFW2†"æf–VÆBçvVF†W"’—¶"æf–VÆBçvVF†W#Òrs¶"æf–VÆBçvVF†W%7FFS×¶–C¢rwÓ·Ð¢–b†f–VÆBçFW'&–â—¶"æf–VÆBç6WEFW'&–â‡FW'&–å¶f–VÆBçFW'&–åÒÆ“¶"æf–VÆBçFW'&–å7FFRç6÷W&6S×6÷W&6Tf÷"†÷F–öç2çG—W3òçFW'&–âÇÂçFW&G—R“·Ð¢f÷"†6öç7B¶fÆrÆ6öæF—F–öåÒöbµ²v—4w&f—G’rÂvw&f—G’uÒÅ²v—5vöæFW%&ööÒrÂwvöæFW'&ööÒuÒÅ²v—4Öv–5&ööÒrÂvÖv–7&ööÒuÕÒ––b†f–VÆE¶fÆuÒ–"æf–VÆBæFE6WVFõvVF†W"†6öæF—F–öâÆ“°¢gVæ7F–öâ6–FR‡Æ–çWB’°¢f÷"†6öç7B¶fÆrÆVffV7EÒöbµ²v—5&VfÆV7BrÂw&VfÆV7BuÒÅ²v—4Æ–v‡E67&VVârÂvÆ–v‡G67&VVâuÒÅ²v—4W&÷&fV–ÂrÂvW&÷&fV–ÂuÒÅ²v—5F–Çv–æBrÂwF–Çv–æBuÒÅ²v—55"rÂw7FVÇF‡&ö6²uÒÅ²v—56VVFVBrÂvÆVV6‡6VVBuÒÅ²v—56ÇD7W&VBrÂw6ÇF7W&RuÒÅ²v—4æ–v‡FÖ&VBrÂvæ–v‡FÖ&RuÒÅ²w7FVVÇ7W&vRrÂvvÖ‡7FVVÇ7W&vRuÒÅ²wf–æVÆ6‚rÂvvÖ‡f–æVÆ6‚uÒÅ²wv–ÆFf—&RrÂvvÖ‡v–ÆFf—&RuÒÅ²v6ææöæFRrÂvvÖ†6ææöæFRuÒÅ²wföÆ6Æ—F‚rÂvvÖ‡föÆ6Æ—F‚uÕÒ––b†–çWCòå¶fÆuÒ—°¢–b…²vÆVV6‡6VVBrÂw6ÇF7W&RrÂvæ–v‡FÖ&RuÒæ–æ6ÇVFW2†VffV7B’—·æFEföÆF–ÆR†VffV7BÇÓÓÖöG¦“¶–b‡çföÆF–ÆW5¶VffV7EÒ—çföÆF–ÆW5¶VffV7EÒç6÷W&6S×6÷W&6Tf÷"†÷F–öç2çG—W3òå²‡ÓÓÖöçöÅ6–FS¦BçöÅ6–FR’²rÒr¶VffV7EÒ“·Ð¢VÇ6R·ç6–FRæFE6–FT6öæF—F–öâ†VffV7BÇÓÓÖöG¦“·ç6–FRç6–FT6öæF—F–öç5¶VffV7EÒç6÷W&6S×6÷W&6Tf÷"†÷F–öç2çG—W3òå²‡ÓÓÖöçöÅ6–FS¦BçöÅ6–FR’²rÒr¶VffV7EÒ“·Ð¢Ð¢–b†–çWCòç7–¶W2—·ç6–FRæFE6–FT6öæF—F–öâ‚w7–¶W2rÇÓÓÖöG¦“·ç6–FRç6–FT6öæF—F–öç2ç7–¶W2æÆ–W'3Ö–çWBç7–¶W3·ç6–FRç6–FT6öæF—F–öç2ç7–¶W2ç6÷W&6S×6÷W&6Tf÷"†÷F–öç2çG—W3òå²‡ÓÓÖöçöÅ6–FS¦BçöÅ6–FR’²r×7–¶W2uÒ“·Ð¢f÷"†6öç7B¶fÆrÆVffV7EÒöbµ²v—4†VÇ–æt†æBrÂv†VÇ–æv†æBuÒÅ²v—46†&vRrÂv6†&vRuÒÅ²v—5&÷FV7FVBrÂw&÷FV7BuÕÒ––b†–çWCòå¶fÆuÒ—æFEföÆF–ÆR†VffV7BÇ“°¢Ð¢6–FR†Æf–VÆBæGF6¶W%6–FR“·6–FR†GÆf–VÆBæFVfVæFW%6–FR“°¢gVæ7F–öâÆÇ’‡6–FRÆ&–Æ—G’—°¢6öç7BÖæWræ6öç7G'V7F÷"‡·7V6–W3¦&–Æ—G“ÓÓÒtfÆ÷vW"v–gBsòt6†W'&–Òs¢tÖWrrÆ&–Æ—G’ÆÖ÷fW3¥²u7Æ6‚u×ÒÇ6–FR“°¢ç÷6—F–öã×6–FRçö¶VÖöâæÆVæwFƒ·æ—47F—fS×G'VS·æ—57F'FVC×G'VS·6–FRçö¶VÖöâçW6‚‡“·6–FRæ7F—fRçW6‚‡“°¢Ð¢f÷"†6öç7B·6–FRÆ–çWEÒöbµ¶ç6–FRÆf–VÆBæGF6¶W%6–FUÒÅ¶Gç6–FRÆf–VÆBæFVfVæFW%6–FUÕÒ–f÷"†6öç7B¶fÆrÆ&–Æ—G•Òöbµ²v—4g&–VæDwV&BrÂtg&–VæBwV&BuÒÅ²v—4&GFW'’rÂt&GFW'’uÒÅ²v—5÷vW%7÷BrÂu÷vW"7÷BuÒÅ²v—57FVVÇ•7—&—BrÂu7FVVÇ’7—&—BuÒÅ²v—4fÆ÷vW$v–gBrÂtfÆ÷vW"v–gBuÕÒ––b†–çWCòå¶fÆuÒ–ÆÇ’‡6–FRÆ&–Æ—G’“°¢f÷"†6öç7B¶fÆrÆ&–Æ—G•Òöbµ²v—4&VG4öe'V–ârÂt&VG2öb'V–âuÒÅ²v—57v÷&Döe'V–ârÂu7v÷&Böb'V–âuÒÅ²v—5F&ÆWG4öe'V–ârÂuF&ÆWG2öb'V–âuÒÅ²v—5fW76VÄöe'V–ârÂufW76VÂöb'V–âuÒÅ²v—4f—'”W&rÂtf—'’W&uÒÅ²v—4F&´W&rÂtF&²W&uÒÅ²v—4W&'&V²rÂtW&'&V²uÕÒ––b†f–VÆE¶fÆuÒ–ÆÇ’†ç6–FRÆ&–Æ—G’“°¢f÷"†6öç7B·Æ–çWEÒöbµ¶ÆÒÅ¶GÆEÕÒ––b†–çWBæ&–Æ—G”öâbe²uÇW2rÂtÖ–çW2uÒæ–æ6ÇVFW2†–çWBæ&–Æ—G’’–ÆÇ’‡ç6–FRÆ–çWBæ&–Æ—G“ÓÓÒuÇW2sòtÖ–çW2s¢uÇW2r“°¢f÷"†6öç7B·Æ–çWBÆ÷öæVçBÇ6–FUÖöbµ¶ÆÆBÆf–VÆBæGF6¶W%6–FUÒÅ¶GÆBÆÆf–VÆBæFVfVæFW%6–FUÕÒ—°¢ææWvÇ•7v—F6†VC×6–FSòæ—57v—F6†–æsÓÓÒv÷WBs°¢æ&V–æt6ÆÆVD&6³×ææWvÇ•7v—F6†VC°¢æ7F—fUGW&ç3×ææWvÇ•7v—F6†VGÇÆ÷öæVçBæ&–Æ—G“ÓÓÒu7F¶V÷WBrbf÷öæVçBæ&–Æ—G”öãó£°¢Ð¢f÷"†6öç7B·Æ–çWEÒöbµ¶ÆÒÅ¶GÆEÕÒ––b†–çWBæ&ö÷7FVE7FBbe²w&÷F÷7–çF†W6—2rÂwV&¶G&—fRuÒæ–æ6ÇVFW2‡æ&–Æ—G’’—·æFEföÆF–ÆR‡æ&–Æ—G’Ç“¶–b‡çföÆF–ÆW5·æ&–Æ—G•Ò—çföÆF–ÆW5·æ&–Æ—G•Òæ&W7E7FCÖ–çWBæ&ö÷7FVE7FC·Ð¢ÆWBÓÖ"æFW‚ævWD7F—fTÖ÷fR†Ö÷fRææÖR“°¢Òç7&VD†—CÖf–VÆBævÖUG—SÓÓÒtF÷V&ÆW2rbe²vÆÄF¦6VçBrÂvÆÄF¦6VçDföW2uÒæ–æ6ÇVFW2†ÒçF&vWB“°¢òòF†R7GVÂ6Æ26öç7G'V7G2Ö÷fW2÷WG6–FR7&VFUö¶VÖöã²W6RF†R6VÆV7FVB6Æ÷Bà¢6öç7B6Æ÷CÖ÷F–öç2ç6Æ÷BóòÖ÷fW2æf–æD–æFW‚‡ƒÓæ–B‡‚“ÓÓÖÒæ–B“°¢ÒçöÅ6Æ÷C×6Æ÷C°¢"æ7F—fTÖ÷fSÖÓ¶"æ7F—fUö¶VÖöãÖ¶"æ7F—fUF&vWCÖG°¢G&6U†6SÒvFÖvRs°¢–b†Òæ–CÓÓÒvæGW&W÷vW"r—°¢6öç7B6ÆÆW#ÖÒÇ&–÷&—G“Ö"ç'VäWfVçB‚tÖöF–g•&–÷&—G’rÆÆGÆ6ÆÆW"Æ6ÆÆW"ç&–÷&—G’“°¢ÆWB6ÆÆVC¶6öç7BW6TÖ÷fSÖ"æ7F–öç2çW6TÖ÷fS°¢"æ7F–öç2çW6TÖ÷fSÖgVæ7F–öâ†æÖR—¶6ÆÆVCÖ"æFW‚ævWD7F—fTÖ÷fR†æÖR“·Ó°¢G'—¶"ç6–ævÆTWfVçB‚uG'”†—BrÆ6ÆÆW"Ç·ÒÆGÆÆ6ÆÆW"“·Öf–æÆÇ—¶"æ7F–öç2çW6TÖ÷fS×W6TÖ÷fS·Ð¢–b†6ÆÆVB—¶ÓÖ6ÆÆVC¶ÒçöÄ6ÆÆVDg&öÓÖ6ÆÆW"ææÖS¶Òç&–÷&—G“×&–÷&—G“¶Òç&æ·7FW$&ö÷7FVCÖ6ÆÆW"ç&æ·7FW$&ö÷7FVC¶"æ7F—fTÖ÷fSÖÓ·Ð¢Ð¢òò7F'Bv—F‚F†RVF—F&ÆR&6R÷vW"ÂF†VâÆWBæF—fRÖ÷fRö&–Æ—G¢òò6ÆÆ&6·2ÖöF–g’—BâÇ––ærF†RT’fÇVRgFW'v&G2W&6V@¢òòvVF†W"&ÆÂõFW'&–âVÇ6RF÷V&Æ–æræB÷F†W"ÖöF–g”Ö÷fRVffV7G2à¢–b‚ÒçöÄ6ÆÆVDg&öÒbdçVÖ&W"æ—4f–æ—FR†Ö÷fRæ÷fW'&–FW3òæ&6U÷vW"’—¶Òæ&6U÷vW#ÖÖ÷fRæ÷fW'&–FW2æ&6U÷vW#¶–b†Òæ–CÓÓÒw&vVf—7Br–Òæ&6U÷vW$6ÆÆ&6³Ò‚“ÓæÖ÷fRæ÷fW'&–FW2æ&6U÷vW#·Ð¢–b†Ö÷fRæ'bbÒæ&6U÷vW$6ÆÆ&6²bb6VÆV7FVBæ–æ6ÇVFW2‚vf÷'FVÖöç2r’–Òæ&6U÷vW#ÖÖ÷fRæ'°¢G&6U†6SÒvFÖvRs°¢6öç7B÷&–v–æÅG—SÖÒçG—S°¢"ç6–ævÆTWfVçB‚tÖöF–g•G—RrÆÒÆçVÆÂÆÆGÆÒÆÒ“¶"ç'VäWfVçB‚tÖöF–g•G—RrÆÆGÆÒÆÒ“°¢–b†ÒçG—RÓÖ÷&–v–æÅG—RbfævWD&–Æ—G’‚’æöäÖöF–g•G—R—&V6÷&DVffV7B†ævWD&–Æ—G’‚’Æ“°¢"ç6–ævÆTWfVçB‚tÖöF–g”Ö÷fRrÆÒÆçVÆÂÆÆGÆÒÆÒ“¶"ç'VäWfVçB‚tÖöF–g”Ö÷fRrÆÆGÆÒÆÒ“°¢–b‡6VÆV7FVBæ–æ6ÇVFW2‚w&WfVÆF–öæÖöç2r’bbÒçöÄ6ÆÆVDg&öÒbb6Æ÷CãÓbbçG—W5·6Æ÷EÒbb²v§VFvÖVçBrÂv×VÇF–GF6²rÂvæGW&Æv–gBrÂw&WfVÆF–öæFæ6RrÂwFV6†æö&Æ7BrÂwFW'&–çVÇ6RrÂwvVF†W&&ÆÂuÒæ–æ6ÇVFW2†Òæ–B’–ÒçG—SÖçG—W5·6Æ÷EÓ° ¢Òçv–ÆÄ7&—CÒÖ÷fRæ—47&—C¶Òæ7&—E&F–óÓ°¢–b‚6VÆV7FVBæ–æ6ÇVFW2‚w&WfVÆF–öæÖöç2r’bb6VÆV7FVBæ–æ6ÇVFW2‚vf÷'FVÖöç2r’bbÖ÷fRçG—RbbÒçG—SÓÓÖ"æFW‚æÖ÷fW2ævWB†Ö÷fRææÖR’çG—R–ÒçG—S×6VÆV7FVBæ–æ6ÇVFW2‚wF†V6&FvÖRr“ö6&EG—R†Ö÷fRçG—R“¦Ö÷fRçG—S°¢6öç7BG–æÖ–46FVv÷'“Õ²w†÷FöævW—6W"rÂvÆ–v‡GF†F'W&ç7F†W6·’rÂw6†VÆÇ6–FV&ÒrÂwFW&&Æ7BuÓ°¢–b‚ÒçöÄ6ÆÆVDg&öÒbb6VÆV7FVBæ–æ6ÇVFW2‚wG—W7Æ—Br’bfÒæ6FVv÷'’ÓÒu7FGW2rbfÖ÷fRæ÷fW'&–FW3òæ6FVv÷'’bb‚G–æÖ–46FVv÷'’æ–æ6ÇVFW2†Òæ–B—ÇÆÖ÷fRæ6FVv÷'’ÓÖ"æFW‚æÖ÷fW2ævWB†Ö÷fRææÖR’æ6FVv÷'’’–Òæ6FVv÷'“ÖÖ÷fRæ6FVv÷'“°¢òò6Æ7VÆFRF†RWfVçGVÂ7G&–¶Röb6†&v–ærÖ÷fRÂ–æ6ÇVF–ær—G0¢òòæF—fR6†&v–ærVffV7G2„ÖWFV÷"&VÒôVÆV7G&ò6†÷B7Â6·VÆÂ&6‚FVbÀ¢òò6öçG&'’õ6–×ÆRæB÷vW"†W&"’âFòæ÷B6–×VÆFRâ–çFW'fVæ–ærGW&âà¢–b†Òæ6FVv÷'’ÓÒu7FGW2rbfÒæfÆw2æ6†&vRbfÒæöåG'”Ö÷fR—°¢"ç6–ævÆTWfVçB‚uG'”Ö÷fRrÆÒÇ·ÒÆÆGÆÒ“°¢ç&VÖ÷fUföÆF–ÆR‚wGv÷GW&æÖ÷fRr“¶ç&VÖ÷fUföÆF–ÆR†Òæ–B“°¢Ð¢–b†Ö÷fRçW6VEF–ÖW2–çföÆF–ÆW2æÖWG&öæöÖS×¶–C¢vÖWG&öæöÖRrÆçVÔ6öç6V7WF—fS¦Ö÷fRçW6VEF–ÖW2ÓÓ°¢–b†Ö÷fRçF–ÖW5W6VB–çföÆF–ÆW2ç&öÆÆ÷WC×¶–C¢w&öÆÆ÷WBrÆ†—D6÷VçC¦Ö÷fRçF–ÖW5W6VBÓÓ°¢–b†Ö÷fRæ—5¢–Òæ—5£×G'VS°¢G&6U†6SÒvFÖvRs°¢òòFÖvR6Æ7VÆF–öâ†2æò&VÂGW&âVWVRâ&W6W'fRF†RæF—fP¢òò6Æ7VÆF÷"w27VVBÖ÷&FW"6öçfVçF–öâ‡F–W26÷VçB2Ö÷f–ærÆ7B’À¢òò&F†W"F†âÖ¶–ærWfW'’F&vWBÆöö²2–b—B†2Ç&VG’Ö÷fVBà¢òòF†R7W'&övFR—2VW&–VB'’æÇ—F–2æB÷&FW"ÖFWVæFVçBÖ÷fW2à¢6öç7BGF6¶W$f—'7CÖævWD7F–öå7VVB‚“æGævWD7F–öå7VVB‚“°¢6öç7Bv–ÆÄÖ÷fSÖ"çVWVRçv–ÆÄÖ÷fS°¢"çVWVRçv–ÆÄÖ÷fSÖgVæ7F–öâ‡ö¶VÖöâ—°¢–b‡ö¶VÖöãÓÓÖG—°¢6öç7Bf÷&6TæÇ—F–3Òõâ†&–Æ—G“¢“öæÇ—F–2BòçFW7B†"æVffV7Còæ–GÇÂrr’bfæ&–Æ—G“ÓÓÒtæÇ—F–2rbfæ&–Æ—G”öã°¢&WGW&âGF6¶W$f—'7BbbGææWvÇ•7v—F6†VBbbf÷&6TæÇ—F–3÷¶6†ö–6S¢vÖ÷fRrÇö¶VÖöã¦GÓ¦çVÆÃ°¢Ð¢&WGW&âv–ÆÄÖ÷fRæ6ÆÂ‡F†—2Çö¶VÖöâ“°¢Ó°¢6öç7B&–÷&—G“ÖÒç&–÷&—G“¶Òç&–÷&—G“Ö"ç'VäWfVçB‚tÖöF–g•&–÷&—G’rÆÆGÆÒÆÒç&–÷&—G’“°¢–b†Òç&–÷&—G’Ó×&–÷&—G’bfævWD&–Æ—G’‚’æöäÖöF–g•&–÷&—G’—&V6÷&DVffV7B†ævWD&–Æ—G’‚’Æ“°¢6öç7B&W&VCÖ"ç6–ævÆTWfVçB‚u&W&T†—BrÆÒÇ·ÒÆGÆÆÒ’bf"ç'VäWfVçB‚u&W&T†—BrÆÆGÆÒ“°¢ÆWBvVF†W$ÆÆ÷w4Ö÷fS×G'VS°¢–b†"æf–VÆBæVffV7F—fUvVF†W"‚’—°¢6öç7BVffV7CÖ"æf–VÆBævWEvVF†W"‚“°¢vVF†W$ÆÆ÷w4Ö÷fSÖ"ç6–ævÆTWfVçB‚uG'”Ö÷fRrÆVffV7BÆ"æf–VÆBçvVF†W%7FFRÆÆGÆÒ“°¢–b‚vVF†W$ÆÆ÷w4Ö÷fR—&V6÷&DVffV7B†VffV7BÆ"æf–VÆBçvVF†W%7FFRç6÷W&6R“°¢Ð¢6öç7B6ä†—C×&W&VBbgvVF†W$ÆÆ÷w4Ö÷fRbb†vVããÓrbfÒç&æ·7FW$&ö÷7FVBbb"æFW‚ævWD–Ö×Væ—G’‚w&æ·7FW"rÆG’’bf"ç'VäWfVçB‚uG'”†—BrÆGÆÆÒ’bb"ç'VäWfVçB‚uG'•&–Ö'”†—BrÆGÆÆÒ“°¢6öç7B÷&–v–æÄVD—FVÓÖGæVD—FVÓ°¢òòæF—fR—FVÒW6R—2WfÇVFVB–âg&W6‚7FFRf÷"V6‚&æFöÒ&öÆÂà¢òòF†—2&WF–ç2VææW'fRÂ&—VâæB&W''’6ÆÆ&6·2&F†W"F†âf¶–ær7V66W76gVÂVBà¢6öç7B†—G3ÖÒæ×VÇF–†—EG—SÓÓÒw&VçFÆ&öæBsó#¦Òæ×VÇF–†—Cò†Ö÷fRæ†—G2ÇÂ„'&’æ—4'&’†Òæ×VÇF–†—B“öÒæ×VÇF–†—E³Ó¦Òæ×VÇF–†—B’“£°¢6öç7B&öÆÇ3ÕµÓ°¢òòf÷'FR6âFBwV&çFVVB6VÆb&ö÷7G2ÂFVfVç6RG&÷2Â÷"—FVÒ&VÖ÷fÀ¢òò&WGvVVâ†—G2âWfÇVFRF†÷6RæF—fR†—B†æFÆW'2Â&W7F÷&–ær&÷F‚6–FW0¢òò&Vf÷&RWfW'’&öÆÂ6ò&ö÷7G2æB6öç7VÖVB—FV×26ææ÷BÆV²7&÷72&öÆÇ2à¢6öç7B7FFVgVÃÖ†—G3ã°¢6öç7B6÷”VffV7G3×7FFW3Óäö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2‡7FFW2’æÖ‚…¶¶W’ÇfÇVUÒ“Óå¶¶W’Ç²ââçfÇVWÕÒ’“°¢6öç7B–æ—F–ÃÕ¶ÆGÒæÖ‡Óâ‡·fÇVW3§²ââçÒÇ7F÷&VE7FG3§²ââçç7F÷&VE7FG7ÒÆ&6U7F÷&VE7FG3§²ââçæ&6U7F÷&VE7FG7ÒÆ‡§æ‡Æ—FVÓ§æ—FVÒÆ&–Æ—G“§æ&–Æ—G’Æ&ö÷7G3§²ââçæ&ö÷7G7ÒÇG—W3§çG—W2ç6Æ–6R‚’Ç7FGW3§ç7FGW2Ç7FGW57FFS§²ââçç7FGW57FFWÒÆ—FVÕ7FFS§²ââçæ—FVÕ7FFWÒÆ&–Æ—G•7FFS§²ââçæ&–Æ—G•7FFWÒÇföÆF–ÆW3¦6÷”VffV7G2‡çföÆF–ÆW2’ÆÓ§²ââçæÒÇ6†&VD—FV×5W6VC¥²âââ‡æÒç6†&VD—FV×5W6VGÇÅµÒ•×ÒÆf–çEVWVVC§æf–çEVWVVGÒ’“°¢6öç7B&W7F÷&SÒ‚“Óç¶f÷"†6öç7B¶–æFW‚ÇÒöb¶ÆGÒæVçG&–W2‚’—¶6öç7B6fVCÖ–æ—F–Å¶–æFW…Ó¶f÷"†6öç7B¶W’öbö&¦V7Bæ¶W—2‡’––b‚†¶W’–â6fVBçfÇVW2’–FVÆWFR¶¶W•Ó´ö&¦V7Bæ76–vâ‡Ç6fVBçfÇVW2Ç·7F÷&VE7FG3§²ââç6fVBç7F÷&VE7FG7ÒÆ&6U7F÷&VE7FG3§²ââç6fVBæ&6U7F÷&VE7FG7ÒÆ&ö÷7G3§²ââç6fVBæ&ö÷7G7ÒÇG—W3§6fVBçG—W2ç6Æ–6R‚’Ç7FGW57FFS§²ââç6fVBç7FGW57FFWÒÆ—FVÕ7FFS§²ââç6fVBæ—FVÕ7FFWÒÆ&–Æ—G•7FFS§²ââç6fVBæ&–Æ—G•7FFWÒÇföÆF–ÆW3¦6÷”VffV7G2‡6fVBçföÆF–ÆW2’ÆÓ§²ââç6fVBæÒÇ6†&VD—FV×5W6VC¥²âââ‡6fVBæÒç6†&VD—FV×5W6VGÇÅµÒ•×ÒÆf–çEVWVVC§6fVBæf–çEVWVVBÆf–çFVC¦fÇ6WÒ“·Ö"æf–çEVWVSÕµÓ¶Òç6VÆdG&÷VCÖfÇ6S¶ÒçF÷FÄFÖvSÓ·Ó°¢6öç7B6†æ6SÖ"ç&æFöÔ6†æ6S°¢–b‡7FFVgVÂ—¶"ç&æFöÔ6†æ6SÒ†âÆB“ÓæããÖC¶GæVD—FVÓÖ÷&–v–æÄVD—FVÓ·Ð¢6öç7BÖ÷fTÆÆ–W3Ô'&’æ—4'&’†ÒæÆÆ–W2“öÒæÆÆ–W2ç6Æ–6R‚“¦çVÆÃ°¢6öç7B&öÆÄÆötÆVæwFƒÖ"æÆöræÆVæwF‚Ç&öÆÅ6VçDÆöu÷3Ö"ç6VçDÆöu÷3°¢f÷"†ÆWB&öÆÃÓƒS·&öÆÃÃÓ·&öÆÂ²²—°¢&W7F÷&R‚“¶–b†Ö÷fTÆÆ–W2–ÒæÆÆ–W3ÖÖ÷fTÆÆ–W2ç6Æ–6R‚“¶"æÆöræÆVæwFƒ×&öÆÄÆötÆVæwFƒ¶"ç6VçDÆöu÷3×&öÆÅ6VçDÆöu÷3°¢ÆWBF÷FÃÓ°¢"ç&æFöÖ—¦W#ÖãÓäÖF‚æfÆö÷"†â§&öÆÂó“°¢f÷"†ÆWB†—CÓ¶†—CÃÖ†—G3¶†—B²²—°¢Òæ†—CÖ†—C¶6öç7BFÖvSÖ6ä†—Cò„çVÖ&W"†"æ7F–öç2ævWDFÖvR†ÆGÆÒÇG'VR’—ÇÃ“£·F÷FÂ³ÖFÖvS¶ÒçF÷FÄFÖvS×F÷FÃ°¢–b‡7FFVgVÂbf†—CÆ†—G2bfFÖvSã—°¢òòFÖvR6Æ2&W÷'G2F†R6†÷6VâgVÆÂ†—B6÷VçBÂ–æ6ÇVF–ær÷fW&¶–ÆÂà¢òò¶VW‡—÷F†WF–6ÂF&vWBÆ—fRf÷"&WGvVVâÖ†—BÖöF–f–W'2à¢"æFÖvR„ÖF‚æÖ–â†FÖvRÄÖF‚æÖ‚ƒÆGæ‡Ó’’ÆGÆÆÒ“°¢"ç'VäWfVçB‚t†—BrÆGÆÆÒ“°¢"ç'VäWfVçB‚tFÖv–æt†—BrÆGÆÆÒÆFÖvR“°¢–b†Òç6VÆb–"æ7F–öç2ç6VÆdG&÷2…¶GÒÆÆÒÆÒ“°¢6öç7BwV&çFVVCÒ†Òç6V6öæF&–W7ÇÅµÒ’æf–ÇFW"‡6V6öæF'“Óç6V6öæF'’æ6†æ6SÓÓÓ“°¢–b†wV&çFVVBæÆVæwF‚–"æ7F–öç2ç6V6öæF&–W2…¶GÒÆÆÒÇ²ââæÒÇ6V6öæF&–W3¦wV&çFVVGÒ“°¢"ç6–ævÆTWfVçB‚tgFW$†—BrÆÒÇ·ÒÆGÆÆÒ“°¢Ð¢Ð¢&öÆÇ2çW6‚‡F÷FÂ“°¢Ð¢&W7F÷&R‚“¶"æÆöræÆVæwFƒ×&öÆÄÆötÆVæwFƒ¶"ç6VçDÆöu÷3×&öÆÅ6VçDÆöu÷3°¢–b‡7FFVgVÂ–"ç&æFöÔ6†æ6SÖ6†æ6S°¢òò÷fW&fÆ÷r6âw&ÆFW"$är&öÆÇ2&VÆ÷rV&Æ–W"öæW2â&W6W'fRÆÀ¢òò6—‡FVVâ÷WF6öÖW2Â÷&FW&VBf÷"F†R6Æ7VÆF÷"w2VæGö–çBÖ&6VB&ævRà¢&öÆÇ2ç6÷'B‚†Æ"“ÓæÖ"“°¢GæVD—FVÓÖ÷&–v–æÄVD—FVÓ°¢–b‡&öÆÇ2ç6öÖR‡ƒÓçƒã’bfÒæ6FVv÷'“ÓÓÒu‡—6–6Ârbfç7FGW3ÓÓÒv'&ârbbæ†4&–Æ—G’‚twWG2r’bb†vVãÃgÇÆÒæ–BÓÒvf6FRr’—&V6÷&DVffV7B†"æFW‚æ6öæF—F–öç2ævWB‚v'&âr’Æ“°¢G&6U†6SÒrs°¢òòä„"6öÖ&–æW2&ö÷7FVB7FG2&Vf÷&RÖ÷fR×7V6–f–2&–Æ—G’ÖöF–f–W'2à¢òòvWE7FBw2ÖöF–f–VBF‚6VæG2çVÆÂ2F†RÖ÷fRÂv†–6‚'V–â&–Æ—F–W26ææ÷BW6Rà¢6öç7B7FG3×¶öffVç6S¦ævWE7FB‚vF²rÆfÇ6RÇG'VR’¶ævWE7FB‚w7rÆfÇ6RÇG'VR’Ç&W6–Æ–Væ6S¦GævWE7FB‚vFVbrÆfÇ6RÇG'VR’¶GævWE7FB‚w7BrÆfÇ6RÇG'VR—Ó°¢6öç7B6öçFW‡GVÅ7FC×7FCÓæ"ç'VäWfVçB‚tÖöF–g’r²‡¶F³¢tF²rÆFVc¢tFVbrÇ7¢u7rÇ7C¢u7BrÇ7S¢u7RwÒ•·7FEÒÆÆGÆÒÆæ6Æ7VÆFU7FB‡7FBÆæ&ö÷7G5·7FEÒÃÆ’“°¢6öç7BöffVç6U7FC×6VÆV7FVBæ–æ6ÇVFW2‚vgVÆÇ÷FVçF–Âr“õ²vF²rÂvFVbrÂw7rÂw7BrÂw7RuÒç6÷'B‚‡‚Ç’“Óæ6öçFW‡GVÅ7FB‡’’Ö6öçFW‡GVÅ7FB‡‚’•³Ó¦Òæ÷fW'&–FTöffVç6—fU7FBÇÂ†Òæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvF²s¢w7r“°¢"æ7F—fTÖ÷fSÖçVÆÃ¶"æ7F—fUö¶VÖöãÖçVÆÃ¶"æ7F—fUF&vWCÖçVÆÃ°¢òò6²F†Rf÷&ÖBw2÷vâ6öæF—F–öç2ö—FV×2f÷"VçG'’æBVæBÖöb×GW&â…6†ævW2à¢6öç7B6fVD…ÖGæ‡°¢G&6U†6SÒv†¦&Bs°¢–b‚†f–VÆBæFVfVæFW%6–FSòæ—55'ÇÆf–VÆBæFVfVæFW%6–FSòç7–¶W7ÇÆf–VÆBæFVfVæFW%6–FSòç7FVVÇ7W&vR’bfGæ†4—FVÒ‚t†Vg’ÔGWG’&ö÷G2r’—&V6÷&DVffV7B†"æFW‚æ—FV×2ævWB‚t†Vg’ÔGWG’&ö÷G2r’ÆG“°¢f÷"†6öç7BVffV7Böb²w7FVÇF‡&ö6²rÂw7–¶W2rÂvvÖ‡7FVVÇ7W&vRuÒ––b†Gç6–FRç6–FT6öæF—F–öç5¶VffV7EÒ–"ç6–ævÆTWfVçB‚u7v—F6„–ârÆ"æFW‚æ6öæF—F–öç2ævWB†VffV7B’ÆGç6–FRç6–FT6öæF—F–öç5¶VffV7EÒÆG“°¢6öç7B†¦&G3ÔÖF‚æÖ‚ƒÇ6fVD…ÖGæ‡“¶Gæ‡×6fVD…·G&6U†6SÒrs°¢6öç7B&V6ö–ÄÖ÷VçG3Ò‚“ÓæÒç&V6ö–Ã÷&öÆÇ2æÖ†ãÓç¶æ‡ÖæÖ†‡¶6öç7B&Vf÷&SÖæ‡¶"æ7F–öç2æÇ•&V6ö–ÄFÖvR„ÖF‚æÖ–â†âÇ6fVD…’ÆÒÆ“·&WGW&â&Vf÷&RÖæ‡·Ò“§&öÆÇ2æÖ‚‚“Óã“°¢òòFÖvRÖöæÇ’GG&–'WF–öâæVVG2æò‡—÷F†WF–6Â&W6–GVÂ'&æ6†W2À¢òò6æ6†÷G2öbWfW'’VffV7BÂ÷"æ÷F†W"&÷VæBöb6öçG&–'WF÷"G&6–ærà¢–b†÷F–öç2æGG&–'WF–öå†6SÓÓÒvFÖvRr—&WGW&â·&öÆÇ2ÆÖ÷fS¦ÒÆGF6¶W#¦ÆFVfVæFW#¦GÆ†¦&G2Ç&V6ö–Ã§&V6ö–ÄÖ÷VçG2‚—Ó°¢6öç7B6÷•7FFW3×7FFW3Óäö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2‡7FFW2’æÖ‚…¶²ÇeÒ“Óå¶²Ç²ââçgÕÒ’“°¢6öç7B6fVCÕ¶ÆGÒæÖ‡Óâ‡·fÇVW3§²ââçÒÇ7F÷&VE7FG3§²ââçç7F÷&VE7FG7ÒÆ&6U7F÷&VE7FG3§²ââçæ&6U7F÷&VE7FG7ÒÇG—W3§çG—W2ç6Æ–6R‚’ÆÖ÷fU6Æ÷G3§æÖ÷fU6Æ÷G2æÖ‡6Æ÷CÓâ‡²ââç6Æ÷GÒ’’Æ‡§æ‡Æ—FVÓ§æ—FVÒÆÆ7D—FVÓ§æÆ7D—FVÒÇW6VD—FVÕF†—5GW&ã§çW6VD—FVÕF†—5GW&âÇ7FGW3§ç7FGW2Ç7FGW57FFS§²ââçç7FGW57FFWÒÆ—FVÕ7FFS§²ââçæ—FVÕ7FFWÒÆ&–Æ—G•7FFS§²ââçæ&–Æ—G•7FFWÒÆ&ö÷7G3§²ââçæ&ö÷7G7ÒÇföÆF–ÆW3¦6÷•7FFW2‡çföÆF–ÆW2’ÆÓ§²ââçæÒÇ6†&VD—FV×5W6VC¥²âââ‡æÒç6†&VD—FV×5W6VGÇÅµÒ•×ÒÆf–çFVC§æf–çFVBÆf–çEVWVVC§æf–çEVWVVBÆ—47F—fS§æ—47F—fWÒ’“°¢6öç7B6–FU7FFW3Õ¶ÆGÒæÖ‡Óâ‡·6–FT6öæF—F–öç3¦6÷•7FFW2‡ç6–FRç6–FT6öæF—F–öç2’Çö¶VÖöäÆVgC§ç6–FRçö¶VÖöäÆVgBÇF÷FÄf–çFVC§ç6–FRçF÷FÄf–çFVBÆf–çFVEF†—5GW&ã§ç6–FRæf–çFVEF†—5GW&âÆf–çFVDÆ7EGW&ã§ç6–FRæf–çFVDÆ7EGW&çÒ’“°¢6öç7BvVF†W%7FFS×²ââæ"æf–VÆBçvVF†W%7FFWÒÇFW'&–å7FFS×²ââæ"æf–VÆBçFW'&–å7FFWÒÇ6WVFõvVF†W#Ö6÷•7FFW2†"æf–VÆBç6WVFõvVF†W"’ÇvVF†W$–CÖ"æf–VÆBçvVF†W"ÇFW'&–ä–CÖ"æf–VÆBçFW'&–ã°¢òòF†W6R&R–æFWVæFVçB‡—÷F†WF–6ÂVæBÖöb×GW&â'&æ6†W2Âæ÷BÆ—fP¢òò&GFÆRâF—66&BV6‚'&æ6‚w2&÷Fö6öÂ÷WGWBæBWfVçB&öö¶¶VW–ærà¢òò¶VW–ær—G2ÆörWfVçGVÆÇ’G&—26†÷vF÷vâw2×Vç6VçBÖÆ–æRwV&Bà¢6öç7B&öö¶¶VW–æs×¶VæFVC¦"æVæFVBÇv–ææW#¦"çv–ææW"ÆWfVçDFWFƒ¦"æWfVçDFWF‚ÆWfVçC¦"æWfVçBÆVffV7C¦"æVffV7BÆVffV7E7FFS¦"æVffV7E7FFRÇ6VçDÆöu÷3¦"ç6VçDÆöu÷7Ó°¢6öç7BÆötÆVæwFƒÖ"æÆöræÆVæwF‚Æ–çWDÆötÆVæwFƒÖ"æ–çWDÆöræÆVæwF‚Ç6VVCÖ"ç&ærævWE6VVB‚“°¢6öç7B&W6–GVÄ66†SÖæWrÖ‚“°¢gVæ7F–öâ&W7F÷&U&W6–GVÂ‚—°¢f÷"†6öç7B¶–æFW‚ÇÒöb¶ÆGÒæVçG&–W2‚’—°¢6öç7B7FFS×6fVE¶–æFW…Ó´ö&¦V7Bæ76–vâ‡Ç7FFRçfÇVW2Ç¶‡§7FFRæ‡Æ—FVÓ§7FFRæ—FVÒÆÆ7D—FVÓ§7FFRæÆ7D—FVÒÇW6VD—FVÕF†—5GW&ã§7FFRçW6VD—FVÕF†—5GW&âÇ7FGW3§7FFRç7FGW2Ç7F÷&VE7FG3§²ââç7FFRç7F÷&VE7FG7ÒÆ&6U7F÷&VE7FG3§²ââç7FFRæ&6U7F÷&VE7FG7ÒÇG—W3§7FFRçG—W2ç6Æ–6R‚’ÆÖ÷fU6Æ÷G3§7FFRæÖ÷fU6Æ÷G2æÖ‡6Æ÷CÓâ‡²ââç6Æ÷GÒ’’Ç7FGW57FFS§²ââç7FFRç7FGW57FFWÒÆ—FVÕ7FFS§²ââç7FFRæ—FVÕ7FFWÒÆ&–Æ—G•7FFS§²ââç7FFRæ&–Æ—G•7FFWÒÆ&ö÷7G3§²ââç7FFRæ&ö÷7G7ÒÇföÆF–ÆW3¦6÷•7FFW2‡7FFRçföÆF–ÆW2’ÆÓ§²ââç7FFRæÒÇ6†&VD—FV×5W6VC¥²ââç7FFRæÒç6†&VD—FV×5W6VE××Ò“°¢ö&¦V7Bæ76–vâ‡ç6–FRÇ²ââç6–FU7FFW5¶–æFW…ÒÇ6–FT6öæF—F–öç3¦6÷•7FFW2‡6–FU7FFW5¶–æFW…Òç6–FT6öæF—F–öç2—Ò“°¢Ð¢"æf–VÆBçvVF†W#×vVF†W$–C¶"æf–VÆBçFW'&–ã×FW'&–ä–C¶"æf–VÆBçvVF†W%7FFS×²ââçvVF†W%7FFWÓ¶"æf–VÆBçFW'&–å7FFS×²ââçFW'&–å7FFWÓ¶"æf–VÆBç6WVFõvVF†W#Ö6÷•7FFW2‡6WVFõvVF†W"“°¢ö&¦V7Bæ76–vâ†"Æ&öö¶¶VW–ær“¶"æf–çEVWVSÕµÓ¶"æÆöræÆVæwFƒÖÆötÆVæwFƒ¶"æ–çWDÆöræÆVæwFƒÖ–çWDÆötÆVæwFƒ¶"ç&ærç6WE6VVB‡6VVB“°¢Ð¢gVæ7F–öâ&W6–GVÄB†‡ÇGW&ãÓ—°¢6öç7B¶W“Ö‡²wÂr·GW&ã°¢–b‡&W6–GVÄ66†Ræ†2†¶W’’—&WGW&â&W6–GVÄ66†RævWB†¶W’“°¢&W7F÷&U&W6–GVÂ‚“°¢Gæ‡Ö‡¶–b†Gç7FGW3ÓÓÒwF÷‚r–Gç7FGW57FFRç7FvSÔÖF‚æÖ–âƒBÂ‡6fVE³Òç7FGW57FFRç7FvWÇÃ’·GW&âÓ“°¢G'’°¢G&6U†6SÒw&W6–GVÂs¶"æf–VÆDWfVçB‚u&W6–GVÂr“°¢6öç7BFVÇFÖGæ‡Ö‡°¢–b‡&W6–GVÄ66†Rç6—¦SÃC“b—&W6–GVÄ66†Rç6WB†¶W’ÆFVÇF“°¢&WGW&âFVÇF°¢Òf–æÆÇ’²G&6U†6SÒrs·&W7F÷&U&W6–GVÂ‚“²Ð¢Ð¢6öç7B&W6–GVÃ×&W6–GVÄB‡6fVD…“°¢6öç7B&V6ö–Ã×&V6ö–ÄÖ÷VçG2‚“° ¢6öç7B&W7VÇC×·&öÆÇ2ÆÖ÷fS¦ÒÆ&GFÆS¦"ÆGF6¶W#¦ÆFVfVæFW#¦GÇ7FG2ÆöffVç6U7FBÆ†¦&G2Ç&W6–GVÂÇ&W6–GVÄBÇ&V6ö–ÂÆVffV7G7Ó°¢òò†æFÆW"W†V7WF–öâæB7V66W76gVÂ†4&–Æ—G’ö†4—FVÒVW&–W2&RöæÇ¢òò6æF–FFW2â6öæf—&ÒGG&–'WF–öâÆ¦–Ç’f÷"F†R6VÆV7FVBFW67&—F–öâÀ¢òòæWfW"f÷"WfW'’Ö÷fR–âF†R&6¶w&÷VæB÷"f÷"&ö&Rw2÷vâG&6Rà¢6öç7BGG&–'WF–öãÖæWrÖ‚“°¢&W7VÇBæ6öçG&–'WFW3ÖgVæ7F–öâ†VffV7B—°¢–b‚²t&–Æ—G’rÂt—FVÒuÒæ–æ6ÇVFW2†VffV7Bæ¶–æB—ÇÂVffV7Bç6–FR—&WGW&âG'VS°¢6öç7B¶W“ÖVffV7Bç6–FR²wÂr¶VffV7Bæ¶–æB²wÂr¶VffV7BææÖS°¢6öç7B†6SÖVffV7Bç†6SÓÓÒw&W6–GVÂsòw&W6–GVÂs¢vFÖvRs°¢6öç7BVçG'“ÖGG&–'WF–öâævWB†¶W’—ÇÇ·Ó°¢–b†VçG'•·†6UÓÓÓ×VæFVf–æVB—°¢6öç7Bv—F†÷WCÖ6Æ7VÆFR†ÆBÆÖ÷fRÆf–VÆBÇ²ââæ÷F–öç2ÆGG&–'WF–öå†6S§†6RÆöÖ—DVffV7C§·6–FS¦VffV7Bç6–FSÓÓÒvGF6¶W"sòws¢w"rÆ¶–æC¦VffV7Bæ¶–æBÆæÖS¦VffV7BææÖW×Ò“°¢6öç7B6–væGW&S×#Óä¥4ôâç7G&–æv–g’…·"ç&öÆÇ2Ç"æÖ÷fRçG—RÇ"æ†¦&G2Ç"ç&V6ö–ÂÇ"æGF6¶W"æÖ†‡Ç"æFVfVæFW"æÖ†‡Ò“°¢VçG'’æFÖvS×6–væGW&R‡&W7VÇB’Ó×6–væGW&R‡v—F†÷WB“°¢–b‡†6SÓÓÒw&W6–GVÂr—°¢6öç7B‡ÔÖF‚æÖ‚ƒÄÖF‚æfÆö÷"†GæÖ†‡ó"’“°¢VçG'’ç&W6–GVÃ×&W7VÇBç&W6–GVÄB†‡Ã’Ó×v—F†÷WBç&W6–GVÄB†‡Ã—ÇÇ&W7VÇBç&W6–GVÄB†‡Ã"’Ó×v—F†÷WBç&W6–GVÄB†‡Ã"“°¢Ð¢GG&–'WF–öâç6WB†¶W’ÆVçG'’“°¢Ð¢&WGW&âVçG'•·†6UÓ°¢Ó°¢&WGW&â&W7VÇC°¢Ð¢&WGW&â¶6Æ7VÆFRÆ6öæfÆ–7BÆf÷&ÖDf÷"Æ7&÷74WföÇWF–öçÓ°§Ð¦–b‡G—VöbÖöGVÆRÓÒwVæFVf–æVBrbfÖöGVÆRæW‡÷'G2–ÖöGVÆRæW‡÷'G3Ö7&VFUöÄ6Æ56–×VÆF÷#° ¢ò¢f÷&ÖBæF—fR6Æ7VÆF÷"FW67&—F–öç2v—F‚&VÆWfçBôÒW‡ÆæF–öç2à¢¢FW67&—F–öç2&WW6R66†VB6–×VÆF÷"GG&–'WF–öâf÷"–Ö×WF&ÆR6æ6†÷G2à¢¢ð¦gVæ7F–öâ7&VFUöÄ6Æ4FW67&–&W"‡¶vWDFW‚Ç6–×VÆFRÆ—4ÖæÔ—FV×Ò’°¢6öç7B&'&Wf–F–öç3×¶6†×–öç3¢t6†×rÆÖæÓ¢tÖäÒrÇF–W'6†–gC¢uE2rÇ66ÆVÖöç3¢u66ÆRrÇF†V6&FvÖS¢uD4rrÇG—W7Æ—C¢uE7Æ—BrÆ7&÷76WföÇWF–öã¢t4RrÆ–çfW'6S¢t–çfW'6RrÆ&öçW7G—S¢t%BrÆgVÆÇ÷FVçF–Ã¢terÆæö†öÆG6&'&VC¢tä„"rÇ76—fVvw&W76—fS¢urÆf÷'FVÖöç3¢tf÷'FRrÇ6†&–æv—66&–æs¢u6”2rÇFW&÷fW'&–FS¢uDòrÇö¶V&–Æ—F–W3¢uö¶RrÆ&Fæ&ö÷7FVC¢t&ä"rÆ6ÖöÖöç3¢t6ÖòrÇ&WfVÆF–öæÖöç3¢u&WbrÆ6FVv÷'—7v¢t52rÆfÆ—VC¢tfÆ—rÇ&VWföÇWF–öã¢u&VWfòrÂs3S7Ws¢s3SrÆæGW&W7v¢tå2rÆg&çF–6gW6–öç3¢tdbrÆvöFÇ–v–gC¢ttrrÇ6†&VG÷vW#¢u5wÓ°¢6öç7B7FDæÖW3×¶F³¢tF²rÆFVc¢tFVbrÇ7¢u7rÇ7C¢u7BrÇ7S¢u7RrÆ‡¢t…wÓ°¢6öç7BVæ—VS×‡3Óå²ââææWr6WB‡‡2æf–ÇFW"„&ööÆVâ’•Ó°¢6öç7B6ÖSÒ†Æ"“Óä¥4ôâç7G&–æv–g’†“ÓÓÔ¥4ôâç7G&–æv–g’†"“°¢gVæ7F–öâFV6÷&FR‡&W7VÇBÆFWF–Ç2Æ6öçFW‡B’°¢–b‡&W7VÇBåõ÷öÄFW67&—F–öâ—&WGW&â&W7VÇC°¢&W7VÇBåõ÷öÄFW67&—F–öã×G'VS°¢6öç7B÷&–v–æÃ×&W7VÇBægVÆÄFW62æ&–æB‡&W7VÇB’ÆFWƒÖvWDFWƒòâ‚“°¢6öç7B7F—fSÖ6öçFW‡Bæ7F—fTÖöG7ÇÆ6öçFW‡BæÖöFW7ÇÅµÓ°¢ÆWB&6RÆ÷fW'&–FT6ö×&—6öã°¢6öç7BFW67&—F–öç3ÖæWrÖ‚“°¢gVæ7F–öâFW&F–ffW&Væ6R‚—°¢–b†÷fW'&–FT6ö×&—6öâÓ×VæFVf–æVB—&WGW&â÷fW'&–FT6ö×&—6öã°¢–b‚FWF–Ç7ÇÂ6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚wFW&÷fW'&–FRr’—&WGW&â÷fW'&–FT6ö×&—6öãÖfÇ6S°¢6öç7Bæ÷&ÖÃ×6–×VÆFR†6öçFW‡BæÆ6öçFW‡BæBÆ6öçFW‡BæÖ÷fRÆ6öçFW‡Bæf–VÆBÇ¶6†×–öç3¦6öçFW‡Bæ6†×–öç2ÆvVã¦6öçFW‡BævVâÆÖöFW3¦6öçFW‡BæÖöFW2æf–ÇFW"†ÓÓæÒÓÒwFW&÷fW'&–FRr’ÇG—W3¦6öçFW‡BçG—W7Ò“°¢&WGW&â÷fW'&–FT6ö×&—6öãÒ6ÖR†æ÷&ÖÂç&öÆÇ2ÆFWF–Ç2ç&öÆÇ2—ÇÆæ÷&ÖÂæ†¦&G2ÓÖFWF–Ç2æ†¦&G7ÇÆæ÷&ÖÂç&W6–GVÂÓÖFWF–Ç2ç&W6–GVÃ°¢Ð¢6öç7BÖöF–f–VD6ÆÆ&6³Ò†7GVÂÆæ÷&ÖÂ“Óäö&¦V7Bæ¶W—2†7GVÂ’ç6öÖR†¶W“Óæ¶W’ç7F'G5v—F‚‚vöâr’bgG—Vöb7GVÅ¶¶W•ÓÓÓÒvgVæ7F–öârbe7G&–ær†7GVÅ¶¶W•Ò’ÓÕ7G&–ær†æ÷&ÖÅ¶¶W•Ò’“°¢&W7VÇBægVÆÄFW63×&W7VÇBæFW63ÖgVæ7F–öâ‚ââæ&w2—°¢6öç7BFW67&—F–öä¶W“Ô¥4ôâç7G&–æv–g’†&w2“°¢–b†FW67&—F–öç2æ†2†FW67&—F–öä¶W’’—&WGW&âFW67&—F–öç2ævWB†FW67&—F–öä¶W’“°¢–b‚&6R–&6S×²ââç&W7VÇBç&tFW67Ó°¢ö&¦V7Bæ76–vâ‡&W7VÇBç&tFW62Æ&6R“°¢6öç7B¶óÖFWF–Ç3÷&W7VÇBæ¶ö6†æ6R‚“¦çVÆÃ°¢6öç7B&s×&W7VÇBç&tFW62Æ7GVÃÖFWF–Ç3òæÖ÷fWÇÇ&W7VÇBæÖ÷fRÆÖ÷fTæ÷FW3ÕµÒÆgFW$æ÷FW3ÕµÓ°¢6öç7BæF—fTÖ÷fSÖFWƒòæÖ÷fW2ævWB†7GVÂçöÄ6ÆÆVDg&öÓö7GVÂææÖS¦6öçFW‡BæÖ÷fRææÖR’ÆÖ÷fT–CÕ7G&–ær†7GVÂæ–GÇÆ7GVÂææÖR’çFôÆ÷vW$66R‚’ç&WÆ6R‚õµæ×£Ó•ÒörÂrr“°¢6öç7BFÖvTVffV7G3ÖFWF–Ç3òæVffV7G2æf–ÇFW"†SÓç°¢–b†RææÖSÓÓÒtW&'&V²rbbFWF–Ç2æVffV7G2ç6öÖR†÷F†W#Óæ÷F†W"ç†6SÓÓÒvFÖvRrbe²tF&²W&rÂtf—'’W&uÒæ–æ6ÇVFW2†÷F†W"ææÖR’’—&WGW&âfÇ6S°¢–b†Rç†6SÓÓÒvFÖvRwÇÆRç†6SÓÓÒv†¦&Br—&WGW&âG'VS°¢–b†Rç†6RÓÒvVçG'’wÇÂRç7FGÇÂRç6–FR—&WGW&âfÇ6S°¢6öç7BffV7FVCÖRæffV7FVE6–FWÇÆRç6–FRÆ–çWCÖffV7FVCÓÓÒvGF6¶W"sö6öçFW‡Bæ¦6öçFW‡BæBÇö¶VÖöãÖffV7FVCÓÓÒvGF6¶W"söFWF–Ç2æGF6¶W#¦FWF–Ç2æFVfVæFW#°¢6öç7B7FG3Ö6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚væö†öÆG6&'&VBr“ò†ffV7FVCÓÓÒvGF6¶W"sõ²vF²rÂw7uÓ¥²vFVbrÂw7BuÒ“¦ffV7FVCÓÓÒvGF6¶W"sõ¶FWF–Ç2æöffVç6U7FEÓ¥¶7GVÂæ÷fW'&–FTFVfVç6—fU7FGÇÂ†7GVÂæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvFVbs¢w7Br•Ó°¢&WGW&â7FG2æ–æ6ÇVFW2†Rç7FB’bb…²w&WfVçFVBrÂw&W7F÷&VBrÂvÖöF–f–VBuÒæ–æ6ÇVFW2†Ræ7F–öâ—ÇÇö¶VÖöâæ&ö÷7G5¶Rç7FEÒÓÒ†–çWBæ&ö÷7G3òå¶Rç7FE×ÇÃ’“°¢Ò’æf–ÇFW"†SÓâFWF–Ç2æ6öçG&–'WFW7ÇÆFWF–Ç2æ6öçG&–'WFW2†R’—ÇÅµÓ°¢–b†FÖvTVffV7G2ç6öÖR†SÓæRæ¶–æCÓÓÒuvVF†W"r’—&rçvVF†W#Ò‡·7Væç–F“¢u7VârÇ&–æFæ6S¢u&–ârÇ6æ÷s¢u6æ÷rrÇ6æ÷w66S¢u6æ÷rrÇ6æG7F÷&Ó¢u6æBrÆ†–Ã¢t†–ÂrÆFW6öÆFVÆæC¢t†'6‚7Vç6†–æRrÇ&–Ö÷&F–Ç6V¢t†Vg’&–ârÆFVÇF7G&VÓ¢u7G&öærv–æG2wÒ•¶FWF–Ç2æ&GFÆRæf–VÆBçvVF†W%×ÇÇVæFVf–æVC°¢–b†FÖvTVffV7G2ç6öÖR†SÓæRæ¶–æCÓÓÒuFW'&–âr’—&rçFW'&–ãÖ6öçFW‡Bæf–VÆBçFW'&–çÇÆFWF–Ç2æ&GFÆRæf–VÆBçFW'&–âç&WÆ6R‚÷FW'&–âBòÂrr’ç&WÆ6R‚õââòÇƒÓç‚çFõWW$66R‚’“°¢–b†FWF–Ç2—&ræ—47&—F–6ÃÒFWF–Ç2æFVfVæFW"ævWDÖ÷fT†—DFF†7GVÂ’æ7&—C°¢–b†FWF–Ç2—&ræ—4'W&æVCÖFÖvTVffV7G2ç6öÖR†SÓæRæ¶–æCÓÓÒu7FGW2rbfRç6–FSÓÓÒvGF6¶W"rbfRææÖSÓÓÒv'&âr“°¢–b†FWF–Ç2—°¢f÷"†6öç7B¶¶W’ÆæÖUÖöbµ²v—5&VfÆV7BrÂu&VfÆV7BuÒÅ²v—4Æ–v‡E67&VVârÂtÆ–v‡B67&VVâuÒÅ²v—4W&÷&fV–ÂrÂtW&÷&fV–ÂuÒÅ²v—4†VÇ–æt†æBrÂt†VÇ–ær†æBuÒÅ²v—46†&vRrÂt6†&vRuÕÒ—&u¶¶W•ÓÖFÖvTVffV7G2ç6öÖR†SÓæRæ¶–æCÓÓÒtVffV7BrbfRææÖRçFôÆ÷vW$66R‚’ç&WÆ6R‚òörÂrr“ÓÓÖæÖRçFôÆ÷vW$66R‚’ç&WÆ6R‚òörÂrr’“°¢–b†FÖvTVffV7G2ç6öÖR†SÓå²t—"Æö6²rÂt6Æ÷VBæ–æRuÒæ–æ6ÇVFW2†RææÖR’’–FVÆWFR&rçvVF†W#°¢Ð¢–b†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚væGW&W7vr’–f÷"†6öç7B¶W’öb²vGF6´Ug2rÂvFVfVç6TUg2uÒ––b‡&u¶¶W•Ò—&u¶¶W•Ó×&u¶¶W•Òç&WÆ6R‚òÒƒóÒ´Õ¥Ò’òÂrr“°¢6öç7BÖ÷fUG—T6†ævVCÖæF—fTÖ÷fSòæW†—7G2bf7GVÂçG—RÓÖæF—fTÖ÷fRçG—S°¢–b†Ö÷fUG—T6†ævVGÇÆ6öçFW‡BæÖöFW2ç6öÖR†ÓÓå²wF†V6&FvÖRrÂw&WfVÆF–öæÖöç2uÒæ–æ6ÇVFW2†Ò’’bfæF—fTÖ÷fSòæW†—7G2bf7GVÂæ6FVv÷'’ÓÒu7FGW2r—°¢Ö÷fTæ÷FW2çW6‚†7GVÂçG—R“°¢Ð¢òòG—Rö6FVv÷'’'VÆW2&VÖ–âW‡Æ–6—BWfVâv†VâF†W’ÖF6‚7FæF&BÖV6†æ–72à¢–b†æF—fTÖ÷fSòæW†—7G2bfæF—fTÖ÷fRæ6FVv÷'’ÓÒu7FGW2rbf6öçFW‡BæÖöFW2ç6öÖR†ÓÓå²wG—W7Æ—BrÂv6FVv÷'—7vuÒæ–æ6ÇVFW2†Ò’’bf7GVÂæ6FVv÷'’ÓÒu7FGW2r—°¢Ö÷fTæ÷FW2çVç6†–gB†7GVÂæ6FVv÷'’“°¢Ð¢–b†FWF–Ç2bf6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚wFW&÷fW'&–FRr’bgFW&F–ffW&Væ6R‚’—°¢6öç7B÷fW'&–FUG—SÖ6öçFW‡BæçöÅFW&G—WÇÆ6öçFW‡BæçFW&G—S°¢òòg&VW¦RÔG'’w2÷vâG—R–çFW&7F–öâ6â7F’Væ6†ævVBWfVà¢òòv†–ÆRFW&÷fW'&–FR6†ævW26W&FR&–Æ—G’–âF†—26Æ2à¢6öç7Bg&VW¦TG'”6†ævVCÖÖ÷fT–BÓÒvg&VW¦VG'’wÇÆFWF–Ç2æFVfVæFW"ævWEG—W2‚’ç&VGV6R‚‡7VÒÇG—R“Óç7VÒ²‡G—SÓÓÒuvFW"só¦FWF–Ç2æ&GFÆRæFW‚ævWDVffV7F—fVæW72†7GVÂçG—RÇG—R’’Ã’ÓÖFWF–Ç2æFVfVæFW"ævWEG—W2‚’ç&VGV6R‚‡7VÒÇG—R“Óç7VÒ²‡G—SÓÓÖ÷fW'&–FUG—Só¦FWF–Ç2æ&GFÆRæFW‚ævWDVffV7F—fVæW72†7GVÂçG—RÇG—R’’Ã“°¢–b†æF—fTÖ÷fSòæW†—7G2bfg&VW¦TG'”6†ævVBbfÖöF–f–VD6ÆÆ&6²†FWF–Ç2æ&GFÆRæFW‚æÖ÷fW2ævWB†7GVÂæ–B’ÆæF—fTÖ÷fR’–Ö÷fTæ÷FW2çW6‚‚uFW&÷fW'&–FS¢r¶÷fW'&–FUG—R“°¢f÷"†6öç7B¶W’öb²wvVF†W"rÂwFW'&–âuÒ––b†6öçFW‡Bæf–VÆE¶¶W•Òbf6öçFW‡BçG—W3òå¶¶W•ÒbfFWF–Ç2æVffV7G2ç6öÖR†SÓæRæ¶–æCÓÓÒ†¶W“ÓÓÒwvVF†W"sòuvVF†W"s¢uFW'&–âr’bb†Rç†6SÓÓÒvFÖvRwÇÆ¶òæâÓÓbfRç6–FSÓÓÒvFVfVæFW"r’’–gFW$æ÷FW2çW6‚‚uFW&÷fW'&–FRr¶¶W’²s¢r¶6öçFW‡BçG—W5¶¶W•Ò“°¢Ð¢f÷"†6öç7B·6–FRÇÆ–çWEÖöbµ²vGF6¶W"rÇ&W7VÇBæGF6¶W"Æ6öçFW‡BæÒÅ²vFVfVæFW"rÇ&W7VÇBæFVfVæFW"Æ6öçFW‡BæEÕÒ—°¢6öç7Bö'6W'fVCÖFÖvTVffV7G2æf–ÇFW"†SÓæRç6–FSÓÓ×6–FRbfRæ¶–æCÓÓÒt&–Æ—G’r’æÖ†SÓç°¢–b†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚wFW&÷fW'&–FRr’bgFW&F–ffW&Væ6R‚’bfÖöF–f–VD6ÆÆ&6²†FWF–Ç2æ&GFÆRæFW‚æ&–Æ—F–W2ævWB†RææÖR’ÆFW‚æ&–Æ—F–W2ævWB†RææÖR’’—&WGW&âRææÖR²r…FW&÷fW'&–FS¢r²†–çWBçöÅFW&G—WÇÆ–çWBçFW&G—R’²r’s°¢&WGW&âRææÖS°¢Ò“°¢6öç7B¶W“×6–FR²t&–Æ—G’rÆæF—fS×&u¶¶W•Ó°¢–b†FWF–Ç2—&u¶¶W•Ó×Væ—VR†ö'6W'fVB’ç6÷'B‚†Æ"“ÓææÆö6ÆT6ö×&R†"’’æ¦ö–â‚rr—ÇÇVæFVf–æVC°¢VÇ6R–b†ö'6W'fVBæÆVæwF‚—&u¶¶W•Ó×Væ—VR…²âââ†æF—fWÇÂrr’ç7Æ—B‚r²r’Âââæö'6W'fVEÒ’æ¦ö–â‚rr“°¢6öç7BæGW&ÃÖFWƒòç7V6–W2ævWB‡ææÖR“°¢6öç7BG—VCÒ†FWF–Ç3ò‡6–FSÓÓÒvGF6¶W"söFWF–Ç2æGF6¶W#¦FWF–Ç2æFVfVæFW"’ævWEG—W2‚“¦–çWBçG—W2’æf–ÇFW"‡CÓçBbgBÓÒsóóòrbgBÓÒr†æöæR’r“°¢6öç7BÆ&VÇ3ÕµÓ°¢–b†æGW&ÃòæW†—7G2bgG—VBæÆVæwF‚bb‚6ÖR‡G—VBÆæGW&ÂçG—W2—ÇÆ7F—fRç6öÖR†ÓÓå²wF†V6&FvÖRrÂv7&÷76WföÇWF–öârÂv&öçW7G—RrÂv6ÖöÖöç2rÂvg&çF–6gW6–öç2uÒæ–æ6ÇVFW2†Ò’’’bbçFW&G—R–Æ&VÇ2çW6‚‡G—VBæ¦ö–â‚ròr’“°¢6öç7B&VÆWfçC×6–FSÓÓÒvGF6¶W"sò†FWF–Ç3òæöffVç6U7FGÇÂ†7GVÂæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvF²s¢w7r’“¢†7GVÂæ÷fW'&–FTFVfVç6—fU7FGÇÂ†7GVÂæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvFVbs¢w7Br’“°¢6öç7Bæ÷FW3ÕµÓ°¢–b†–çWBçöÄ7&÷72–æ÷FW2çW6‚‚t4S¢r¶–çWBçöÄ7&÷72“°¢6öç7BgW6–öãÒ†–çWBçöÄf÷&ÕG&6WÇÅµÒ’æf–æB‡CÓçBæÖöCÓÓÒvg&çF–6gW6–öç2rbgBç6÷W&6R“°¢–b†gW6–öâ–æ÷FW2çW6‚‚tgW6–öã¢r¶gW6–öâç6÷W&6R“°¢6öç7B6†&VC×Væ—VR†FÖvTVffV7G2æf–ÇFW"†SÓæRç6–FSÓÓ×6–FRbfRæ¶–æCÓÓÒt—FVÒr’æÖ†SÓæRææÖR’“°¢–b†FWF–Ç2bf6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚vf÷'FVÖöç2r’bfFWƒòæÖ÷fW2ævWB†–çWBæ—FVÒ’æW†—7G2bfFWF–Ç2æ6öçG&–'WFW2‡¶¶–æC¢t—FVÒrÆæÖS¦–çWBæ—FVÒÇ6–FRÇ†6S¢vFÖvRwÒ’—6†&VBçW6‚†–çWBæ—FVÒ“°¢6öç7B†VÆCÖFWƒòæ—FV×2ævWB†–çWBæ—FVÒ“°¢6öç7BG&ç6f÷&ÖVCÖ7F—fRæ–æ6ÇVFW2‚vÖæÒr’bf†VÆCòæW†—7G2b`¢†—4ÖæÔ—FVÓö—4ÖæÔ—FVÒ†FW‚Æ†VÆB“¢††VÆBæÖVv7FöæWÇÆ†VÆBæöå&–ÖÇÇÆ†VÆBæf÷&6VDf÷&ÖR’“°¢–b‡G&ç6f÷&ÖVB—6†&VBçW6‚††VÆBææÖR“°¢–b†FWF–Ç7ÇÇG&ç6f÷&ÖVB—&u·6–FR²t—FVÒuÓ×Væ—VR…²âââ†FWF–Ç3õµÓ¥·&u·6–FR²t—FVÒuÕÒ’Âââç6†&VEÒ’ç6÷'B‚†Æ"“ÓææÆö6ÆT6ö×&R†"’’æ¦ö–â‚rr—ÇÇVæFVf–æVC°¢–b…²vÆ÷v¶–6²rÂvw&76¶æ÷BrÂv†Vg—6ÆÒrÂv†VF7&6‚rÂw6·–G&÷uÒæ–æ6ÇVFW2†Ö÷fT–B’—°¢–b‡6–FSÓÓÒvFVfVæFW"wÇÅ²v†Vg—6ÆÒrÂv†VF7&6‚uÒæ–æ6ÇVFW2†Ö÷fT–B’—°¢6öç7Bö¶VÖöãÖFWF–Ç3ò‡6–FSÓÓÒvGF6¶W"söFWF–Ç2æGF6¶W#¦FWF–Ç2æFVfVæFW"“¦çVÆÃ°¢æ÷FW2çW6‚‚‡ö¶VÖöã÷ö¶VÖöâævWEvV–v‡B‚’ó¦–çWBçvV–v‡F¶r’²r¶rr“°¢Ð¢Ð¢&u·6–FR²tæÖRuÓÕ²ââæÆ&VÇ2Æ&6U·6–FR²tæÖRu×ÇÇææÖUÒæ¦ö–â‚rr’²†æ÷FW2æÆVæwFƒòr‚r·Væ—VR†æ÷FW2’æ¦ö–â‚s²r’²r’s¢rr“°¢Ð¢–b†FWF–Ç2bf6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚væö†öÆG6&'&VBr’—°¢&ræGF6´Ug3ÖFWF–Ç2ç7FG2æöffVç6R²röffVç6Rs·&ræFVfVç6TUg3ÖFWF–Ç2ç7FG2ç&W6–Æ–Væ6R²r&W6–Æ–Væ6Rs°¢Ð¢òòÆ6RvöFÇ’v–gBw27GVÂ&6RfÇVR&W6–FRF†RUb÷7FB—B7WÆ–W2à¢òòÖ÷fR÷fW'&–FW2„&öG’&W72Â7—6†ö6²Âf÷VÂÆ’’FWFW&Ö–æRv†÷6P¢òò7FB—2&VC²gVÆÂ÷FVçF–ÂW6W2F†R6–×VÆF÷"×6VÆV7FVB7FBà¢–b†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚vvöFÇ–v–gBr’bf7GVÂæ6FVv÷'’ÓÒu7FGW2r—°¢6öç7BöffVç6SÖFWF–Ç3òæöffVç6U7FGÇÆ7GVÂæ÷fW'&–FTöffVç6—fU7FGÇÂ†7GVÂæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvF²s¢w7r“°¢6öç7BFVfVç6SÖ7GVÂæ÷fW'&–FTFVfVç6—fU7FGÇÂ‚†7GVÂæFVfVç6—fT6FVv÷'—ÇÆ7GVÂæ6FVv÷'’“ÓÓÒu‡—6–6ÂsòvFVbs¢w7Br“°¢6öç7BöffVç6—fU6–FSÖ7GVÂæ÷fW'&–FTöffVç6—fUö¶VÖöãÓÓÒwF&vWBsòvFVfVæFW"s¢vGF6¶W"s°¢6öç7BFVfVç6—fU6–FSÖ7GVÂæ÷fW'&–FTFVfVç6—fUö¶VÖöãÓÓÒw6÷W&6RsòvGF6¶W"s¢vFVfVæFW"s°¢6öç7Bv–gCÒ‡6–FRÇ7FG2“Óç°¢6öç7B–çWC×6–FSÓÓÒvGF6¶W"sö6öçFW‡Bæ¦6öçFW‡BæC°¢6öç7BG&6SÒ†–çWBçöÄf÷&ÕG&6WÇÅµÒ’æf–æB‡CÓçBæÖöCÓÓÒvvöFÇ–v–gBrbgBç6÷W&6R“°¢–b‚G&6R—&WGW&ârs°¢6öç7B7WÆ–VC×G&6Rç7FCõ·G&6Rç7FEÓ¤ö&¦V7Bæ¶W—2‡G&6RægFW"’æf–ÇFW"‡7FCÓçG&6Ræ&Vf÷&U·7FEÒÓ×G&6RægFW%·7FEÒ“°¢&WGW&â7WÆ–VBæf–ÇFW"‡7FCÓç7FG2æ–æ6ÇVFW2‡7FB’bgG&6Ræ&Vf÷&U·7FEÒÓ×G&6RægFW%·7FEÒ’æÖ‡7FCÓç°¢6öç7BfÇVSÖ–çWBçöÄ&6U7FG3òå·7FEÓóö–çWBçöÄf÷&ÕG&6RæB‚Ó“òægFW#òå·7FEÓó÷G&6RægFW%·7FEÓ°¢&WGW&âr²r·fÇVR²r&6Rr·7FDæÖW5·7FEÒ²uÒs°¢Ò’æ¦ö–â‚rr“°¢Ó°¢&ræGF6´Ug3Ò‡&ræGF6´Ug7ÇÂrr’¶v–gB†öffVç6—fU6–FRÆ6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚væö†öÆG6&'&VBr“õ²vF²rÂw7uÓ¥¶öffVç6UÒ“°¢&ræFVfVç6TUg3Ò‡&ræFVfVç6TUg7ÇÂrr’¶v–gB†FVfVç6—fU6–FRÆ6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚væö†öÆG6&'&VBr“õ²vFVbrÂw7BuÓ¥¶FVfVç6UÒ“°¢&rä…Ug3Ò‡&rä…Ug7ÇÂs…r’¶v–gB‚vFVfVæFW"rÅ²v‡uÒ“°¢Ð¢–b†7GVÂçöÄ6ÆÆVDg&öÒ—&ræÖ÷fTæÖSÖ7GVÂçöÄ6ÆÆVDg&öÒ²r‚r¶7GVÂææÖR²r’s°¢–b†Ö÷fTæ÷FW2æÆVæwF‚—·&ræÖ÷fTæÖSÒ†7GVÂçöÄ6ÆÆVDg&öÓ÷&ræÖ÷fTæÖS¦&6RæÖ÷fTæÖWÇÇ&W7VÇBæÖ÷fRææÖR’²r‚r¶Ö÷fTæ÷FW2æ¦ö–â‚r’‚r’²r’s¶FVÆWFR&ræÖ÷fUG—S·Ð¢VÇ6R–b†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚w&WfVÆF–öæÖöç2r’–FVÆWFR&ræÖ÷fUG—S°¢ÆWBFW‡C°¢–b‡&W7VÇBç&ævR‚•³ÓÓÓÓ—°¢òòæF—fRf÷&ÖGFW"w2´ò†VÇW"&V¦V7G2¦W&òÖFÖvRGF6·2à¢òò6¶—F†B†VÇW"v†–ÆR¶VW–ær—G2÷&F–æ'’FW67&—F–öâ'V–ÆFW"à¢6öç7B6FVv÷'“×&W7VÇBæÖ÷fRæ6FVv÷'“·G'—·&W7VÇBæÖ÷fRæ6FVv÷'“Òu7FGW2s·FW‡CÖ÷&–v–æÂ‚ââæ&w2“·Öf–æÆÇ—·&W7VÇBæÖ÷fRæ6FVv÷'“Ö6FVv÷'“·Ð¢ÖVÇ6RFW‡CÖ÷&–v–æÂ‚ââæ&w2“°¢–b†¶ò—°¢ÆWB6W6SÖ¶òçFW‡Bç&WÆ6R‚ògFW"†¦&G2ÂòVæBÖöb×GW&âVffV7G2BòÂrr“°¢6öç7B6÷W&6W3ÕµÓ°¢–b†FWF–Ç2æ†¦&G2—¶f÷"†6öç7B¶fÆrÆæÖUÖöbµ²v—55"rÂu7FVÇF‚&ö6²uÒÅ²w7–¶W2rÂu7–¶W2uÒÅ²w7FVVÇ7W&vRrÂu7FVVÇ7W&vRuÕÒ––b†6öçFW‡Bæf–VÆBæFVfVæFW%6–FSòå¶fÆuÒ—6÷W&6W2çW6‚‚†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚w76—fVvw&W76—fRr’bf6öçFW‡BçG—W3òå¶6öçFW‡BæBçöÅ6–FR²rÒr²†fÆsÓÓÒv—55"sòw7FVÇF‡&ö6²s¦fÆr•Óö6öçFW‡BçG—W5¶6öçFW‡BæBçöÅ6–FR²rÒr²†fÆsÓÓÒv—55"sòw7FVÇF‡&ö6²s¦fÆr•Ò²rs¢rr’¶æÖR²rFÖvRr“·Ð¢6öç7B&W6–GVÄVffV7G3Ö¶òæãÓÓÓõµÓ¦FWF–Ç2æVffV7G2æf–ÇFW"†SÓæRç†6SÓÓÒw&W6–GVÂrbfRç6–FSÓÓÒvFVfVæFW"rbb‚FWF–Ç2æ6öçG&–'WFW7ÇÆFWF–Ç2æ6öçG&–'WFW2†R’’“°¢–b†¶òæâÓÓ–f÷"†6öç7BRöb&W6–GVÄVffV7G2—°¢–b‚Ræ7F–öâbg&W6–GVÄVffV7G2ç6öÖR†÷F†W#Óæ÷F†W"æ¶–æCÓÓÖRæ¶–æBbf÷F†W"ææÖSÓÓÖRææÖRbf÷F†W"æ7F–öâ’–6öçF–çVS°¢–b†Ræ7F–öâbfRæ¶–æBÓÒu7FGW2r—6÷W&6W2çW6‚†RææÖR²rr¶Ræ7F–öâ“°¢VÇ6R–b†Ræ¶–æCÓÓÒt—FVÒr—6÷W&6W2çW6‚†RææÖR²†RææÖSÓÓÒtÆVgF÷fW'2wÇÆRææÖSÓÓÒt&Æ6²6ÇVFvRrbfFWF–Ç2æFVfVæFW"æ†5G—R‚uö—6öâr“òr&V6÷fW'’s¢rFÖvRr’“°¢VÇ6R–b†Ræ¶–æCÓÓÒt&–Æ—G’r—6÷W&6W2çW6‚†RææÖR“°¢VÇ6R–b†Ræ¶–æCÓÓÒu7FGW2r—6÷W&6W2çW6‚‚†6öçFW‡BæÖöFW2æ–æ6ÇVFW2‚w76—fVvw&W76—fRr’bf6öçFW‡BçG—W3òå¶6öçFW‡BæBçöÅ6–FR²r×7FGW2uÓö6öçFW‡BçG—W5¶6öçFW‡BæBçöÅ6–FR²r×7FGW2uÒ²rs¢rr’²‚‡¶'&ã¢v'W&âFÖvRrÇ6ã¢wö—6öâFÖvRrÇF÷ƒ¢wF÷†–2FÖvRwÒ•¶RææÖU×ÇÆRææÖR’“°¢VÇ6R–b†Ræ¶–æCÓÓÒuvVF†W"wÇÆRæ¶–æCÓÓÒtVffV7BwÇÆRæ¶–æCÓÓÒuFW'&–âr—6÷W&6W2çW6‚†RææÖR²rFÖvRr“°¢Ð¢–b‡6÷W&6W2æÆVæwF‚–6W6R³ÒrgFW"r·Væ—VR‡6÷W&6W2’æ¦ö–â‚r²r“°¢FW‡C×FW‡Bç7Æ—B‚rÒÒr•³Ò²rÒÒr¶6W6S°¢Ð¢òò6öæF—F–öç2&Rf—'7BÖ6Æ726öçG&–'WF÷'2Föó¢67&VVç2Â&öö×2À¢òò†VÇ–ær†æBÂ6†&vRæB÷F†W"æF—fR†æFÆW'2×W7Bæ÷BF—6V"à¢6öç7BæÖVCÖFÖvTVffV7G2æf–ÇFW"†SÓæRæ¶–æCÓÓÒtVffV7Br’æÖ†SÓæRææÖR“°¢f÷"†6öç7BæÖRöbVæ—VR†æÖVB’––b†æÖRbbFW‡BçFôÆ÷vW$66R‚’æ–æ6ÇVFW2†æÖRçFôÆ÷vW$66R‚’’–gFW$æ÷FW2çW6‚†æÖR“°¢–b†7F—fRæÆVæwF‚bbFW‡Bæ–æ6ÇVFW2‚rÒÒr’—FW‡B³ÒrÒÒr²‡&W7VÇBç&ævR‚•³ÓÓÓÓòvFöW2æ÷BFVÂFÖvRs¢væ÷B”„´òr“°¢–b†gFW$æ÷FW2æÆVæwF‚—FW‡B³Òr²r·Væ—VR†gFW$æ÷FW2’æ¦ö–â‚s²r’²uÒs° ¢FW67&—F–öç2ç6WB†FW67&—F–öä¶W’ÇFW‡B“°¢&WGW&âFW‡C°¢Ó°¢6öç7BFw3×Væ—VR†7F—fRæÖ†ÓÓæ&'&Wf–F–öç5¶ÕÒ’“°¢&W7VÇBçöÄÖöE7Vff—ƒ×Fw2æÆVæwFƒòr²r·Fw2æ¦ö–â‚r²r’²uÒs¢rs°¢&W7VÇBçöÄ6÷”FW63Ò‚ââæ&w2“Óç&W7VÇBægVÆÄFW62‚ââæ&w2’²‡G—VöböÄ6Æ46÷”f÷&ÖDÆ—7CÓÓÒvgVæ7F–öârbböÄ6Æ46÷”f÷&ÖDÆ—7B‚“òrs§&W7VÇBçöÄÖöE7Vff—‚“°¢&WGW&â&W7VÇC°¢Ð¢&WGW&â¶FV6÷&FRÆ&'&Wf–F–öç7Ó°§Ð¦–b‡G—VöbÖöGVÆRÓÒwVæFVf–æVBrbfÖöGVÆRæW‡÷'G2–ÖöGVÆRæW‡÷'G3Ö7&VFUöÄ6Æ4FW67&–&W#° ¢6öç7BöÄWfW'—F†–ætW†6ÇVFVD&–Æ—F–W3ÖæWr6WB…²væWWG&Æ—¦–ævv2rÂvæö&–Æ—G’rÂwG'VçBrÂw6Æ÷w7F'BrÂvFVfVF—7BrÂw7FÆÂrÂv¶ÇWG¢rÂvæ÷&ÖÆ—¦RrÂv6öÆ÷&6†ævRrÂwv–×÷WBrÂvVÖW&vVæ7–W†—BuÒ“°¢6öç7BöÄWfW'—F†–ætW†6ÇVFVD—FV×3ÖæWr6WB…²vfÆÖV÷&"rÂwF÷†–6÷&"rÂw7F–6·–&&"rÂv&Æ6·6ÇVFvRrÂv—&öæ&ÆÂrÂvÆvv–æwF–ÂrÂvgVÆÆ–æ6Vç6RrÂw&–æwF&vWBrÂvÖ6†ö'&6RrÂw÷vW&æ¶ÆWBrÂw÷vW&&æBrÂw÷vW&&VÇBrÂw÷vW&'&6W"rÂw÷vW&ÆVç2rÂw÷vW'vV–v‡BuÒ“°¢gVæ7F–öâöÄ6Æ4WfW'—F†–ær†¶–æB—°¢–b‚öÄ6Æ4Væv–æR—&WGW&âµÓ°¢6öç7BFWƒ×öÄ6Æ4Væv–æRæFWƒ°¢&WGW&â†¶–æCÓÓÒv&–Æ—F–W2söFW‚æ&–Æ—F–W2æÆÂ‚“¦FW‚æ—FV×2æÆÂ‚’’æf–ÇFW"‡ƒÓç‚æW†—7G2bg‚ævVãÃÖ6Æ4öÔvVäçVÖ&W"‚’bg‚æ—4æöç7FæF&BÓÒt4rbg‚æ—4æöç7FæF&BÓÒtgWGW&Rrbb†¶–æCÓÓÒv&–Æ—F–W2s÷‚ç&F–æsãÓbböÄWfW'—F†–ætW†6ÇVFVD&–Æ—F–W2æ†2‡‚æ–B“¢öÄWfW'—F†–ætW†6ÇVFVD—FV×2æ†2‡‚æ–B’’’æÖ‡ƒÓç‚ææÖR’ç6÷'B‚†Æ"“ÓææÆö6ÆT6ö×&R†"’“°¢Ð¢òòF†R6–×VÆF÷"—2WfÇVFVB–ââW‡Æ–6—B&—fFRvÆö&Â66÷RâæWfW"&WÆ6P¢òòv–æF÷rç&ö6W72övÆö&ÂÂæBæWfW"6VæB6Æ7VÆF÷"–çWG2Fò6W'fW"à¢6öç7BöÄ6Æ46†×–öç3Ò‚“Óæ6Æ4öÔvVäçVÖ&W"‚“ÓÓÓ’bfFö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂÖ6Æ2Ö6†×–öç2r“òæ6†V6¶VCÓÓ×G'VS°¢6öç7BöÄWeFõ7ÒfÇVRÓâÖF‚æÖ–âƒ3"ÂÖF‚æÖ‚ƒÂÖF‚æfÆö÷"‚„ÖF‚æfÆö÷"„çVÖ&W"‡fÇVRÇÂ’òB’²’ò"’’“°¢6öç7BöÅ7FôWbÒfÇVRÓâfÇVRâòÖF‚æÖ–âƒ#S"Â‚¢fÇVRÒB’¢°¢gVæ7F–öâöÄ6Æ57–æ57‚’°¢6öç7B7F—fS×öÄ6Æ46†×–öç2‚“°¢–b†6Æ4öÔvVäçVÖ&W"‚“ÓÓÓ—¶f÷"†6öç7B7öbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2×72r’––b‚7æ†–FFVâ—7æ†–FFVã×G'VS·&WGW&ã·Ð¢f÷"†6öç7BæVÂöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚r7Â7"r’—°¢f÷"†6öç7BF‚öbæVÂçVW'•6VÆV7F÷$ÆÂ‚wF‚r’––b‚õâ„Ug7Å52’BòçFW7B‡F‚çFW‡D6öçFVçBçG&–Ò‚’’bgF‚çFW‡D6öçFVçBÓÒ†7F—fSòu52s¢tUg2r’—F‚çFW‡D6öçFVçCÖ7F—fSòu52s¢tUg2s°¢ÆWBF÷FÃÓ°¢f÷"†6öç7BWböbæVÂçVW'•6VÆV7F÷$ÆÂ‚v–çWBæWg2r’—°¢ÆWB7ÖWbç&VçDVÆVÖVçBçVW'•6VÆV7F÷"‚rçöÂÖ6Æ2×72r“°¢–b‚7—°¢7ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“·7çG—SÒvçVÖ&W"s·7æ6Æ74æÖSÒwöÂÖ6Æ2×72s·7æÖ–ãÒss·7æÖƒÒs3"s·7ç7FWÒss·7ç6WDGG&–'WFR‚v&–ÖÆ&VÂrÂu6¶–ÆÂö–çG2r“¶WbægFW"‡7“°¢6öç7B6†ævSÖWfVçCÓç°¢WfVçBç7F÷&÷vF–öâ‚“°¢6öç7BfÇVSÔÖF‚æÖ‚ƒÄÖF‚æÖ–âƒ3"ÄÖF‚æfÆö÷"„çVÖ&W"‡7çfÇVR—ÇÃ’’“·7çfÇVSÕ7G&–ær‡fÇVR“°¢WbçfÇVSÕ7G&–ær‡öÅ7FôWb‡fÇVR’“·7æFF6WBæWcÖWbçfÇVS°¢WbæF—7F6„WfVçB†æWrWfVçB‚v6†ævRrÇ¶'V&&ÆW3§G'VWÒ’“°¢Ó°¢7æFDWfVçDÆ—7FVæW"‚v–çWBrÆ6†ævR“·7æFDWfVçDÆ—7FVæW"‚v6†ævRrÆ6†ævR“°¢Ð¢–b‡7æFF6WBæWbÓÖWbçfÇVR—·7çfÇVSÕ7G&–ær‡öÄWeFõ7†WbçfÇVR’“·7æFF6WBæWcÖWbçfÇVS·Ð¢–b‡7æ†–FFVãÓÓÖ7F—fR—7æ†–FFVãÒ7F—fS¶–b†Wbæ†–FFVâÓÖ7F—fR–Wbæ†–FFVãÖ7F—fS°¢7ç7G–ÆRæF—7Æ“Ö7F—fSòv–æÆ–æRÖ&Æö6²s¢væöæRs°¢–b†7F—fR—¶–b†Wbç7G–ÆRæF—7Æ’ÓÒvæöæRr–Wbç7G–ÆRæF—7Æ“ÒvæöæRs¶6öç7Bv–GFƒÖvWD6ö×WFVE7G–ÆR†Wb’çv–GFƒ¶–b‡7ç7G–ÆRçv–GF‚Ó×v–GF‚—7ç7G–ÆRçv–GFƒ×v–GFƒ·F÷FÂ³ÔçVÖ&W"‡7çfÇVR—ÇÃ·Ð¢VÇ6R–b†Wbç7G–ÆRæF—7Æ’–Wbç7G–ÆRç&VÖ÷fU&÷W'G’‚vF—7Æ’r“°¢Ð¢–b†7F—fR—¶6öç7BF÷FÄVÃ×æVÂçVW'•6VÆV7F÷"‚rçF÷FÆWg2æWg2r“¶–b‡F÷FÄVÂbgF÷FÄVÂçFW‡D6öçFVçBÓÕ7G&–ær‡F÷FÂ’—F÷FÄVÂçFW‡D6öçFVçCÕ7G&–ær‡F÷FÂ“·Ð¢Ð¢Ð¢gVæ7F–öâöÄ6Æ4–ç7FÆÅ7‚’°¢–b‡v–æF÷rçF÷FÄUg2bbv–æF÷rçF÷FÄUg2åõ÷öÅ7—°¢6öç7B÷&–v–æÃ×v–æF÷rçF÷FÄUg3°¢6öç7Bw&VCÖgVæ7F–öâ‚ââæ&w2—¶–b‡öÄ6Æ46†×–öç2‚’—·öÄ6Æ57–æ57‚“·&WGW&ã·×&WGW&â÷&–v–æÂæÇ’‡F†—2Æ&w2“·Ó°¢w&VBåõ÷öÅ7×G'VS·v–æF÷rçF÷FÄUg3×w&VC°¢Ð¢–b‡v–æF÷ræ6Æ57FBbbv–æF÷ræ6Æ57FBåõ÷öÅ7—°¢6öç7B÷&–v–æÃ×v–æF÷ræ6Æ57FC°¢6öç7Bw&VCÖgVæ7F–öâ‡æVÂÆÆVv7’Âââæ&w2—°¢–b‚öÄ6Æ46†×–öç2‚’—&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2ÇæVÂÆÆVv7’Âââæ&w2“°¢öÄ6Æ57–æ57‚“¶6öç7B&÷s×æVÂæf–æB‚râr¶ÆVv7’“°¢6öç7BfÇVS×v–æF÷ræ6Æ2æ6Æ57FBƒ’Çv–æF÷ræÆVv7•7FEFõ7FB†ÆVv7’’ÄçVÖ&W"‡&÷ræf–æB‚ræ&6Rr’çfÂ‚’’Ã3ÇöÅ7FôWb„çVÖ&W"‡&÷ræf–æB‚rçöÂÖ6Æ2×72r’çfÂ‚’—ÇÃ’ÄçVÖ&W"‡æVÂæf–æB‚ræÆWfVÂr’çfÂ‚’—ÇÃÇæVÂæf–æB‚rææGW&Rr’çfÂ‚’“°¢&÷ræf–æB‚rçF÷FÂr’çFW‡B‡fÇVR“·&WGW&âfÇVS°¢Ó·w&VBåõ÷öÅ7×G'VS·v–æF÷ræ6Æ57FC×w&VC°¢Ð¢–b‡v–æF÷ræ7&VFUö¶VÖöâbbv–æF÷ræ7&VFUö¶VÖöâåõ÷öÅ7—°¢6öç7B÷&–v–æÃ×v–æF÷ræ7&VFUö¶VÖöã°¢6öç7Bw&VCÖgVæ7F–öâ‡æVÂÂââæ&w2—°¢öÄ6Æ57–æ57‚“¶6öç7BÖ÷&–v–æÂæ6ÆÂ‡F†—2ÇæVÂÂââæ&w2“°¢–b‚öÄ6Æ46†×–öç2‚’—&WGW&â°¢6öç7Bf÷&Ó×G—VöbæVÃÓÓÒw7G&–ærsöçVÆÃ§v–æF÷râB‡æVÂ“°¢f÷"†6öç7B¶ÆVv7’Æ¶W•Ööbö&¦V7BæVçG&–W2‡¶‡¢v‡rÆC¢vF²rÆFc¢vFVbrÇ6¢w7rÇ6C¢w7BrÇ7¢w7RwÒ’—°¢6öç7B&÷sÖf÷&Óòæf–æB‚râr¶ÆVv7’’Çö–çG3×&÷sò„çVÖ&W"‡&÷ræf–æB‚rçöÂÖ6Æ2×72r’çfÂ‚’—ÇÃ“§öÄWeFõ7‡æWg5¶¶W•Ò“°¢æWg5¶¶W•Ó×ö–çG3·æ—g5¶¶W•ÓÓ3°¢6öç7B7FC×v–æF÷ræ6Æ2æ6Æ57FBƒ’Æ¶W’Ç&÷sôçVÖ&W"‡&÷ræf–æB‚ræ&6Rr’çfÂ‚’“§ç7V6–W2æ&6U7FG5¶¶W•ÒÃ3ÇöÅ7FôWb‡ö–çG2’ÇæÆWfVÂÇææGW&R“°¢ç&u7FG5¶¶W•Ó×7FC°¢6öç7B7FvS×æ&ö÷7G3òå¶¶W•×ÇÃ·ç7FG5¶¶W•ÓÔÖF‚æfÆö÷"‡7FB¢‡7FvSãÓó"·7FvS£"’ò‡7FvSãÓó#£"×7FvR’“°¢Ð¢6öç7B‡Öf÷&ÓôçVÖ&W"†f÷&Òæf–æB‚ræ7W'&VçBÖ‡r’çfÂ‚’“§æ÷&–v–æÄ7W$…·æ÷&–v–æÄ7W$…ÔçVÖ&W"æ—4f–æ—FR†‡“ôÖF‚æÖ‚ƒÄÖF‚æÖ–â‡ç&u7FG2æ‡Æ‡’“§ç&u7FG2æ‡°¢&WGW&â°¢Ó·w&VBåõ÷öÅ7×G'VS·v–æF÷ræ7&VFUö¶VÖöã×w&VC°¢Ð¢öÄ6Æ57–æ57‚“°¢Ð¢ÆWBöÄ6Æ4Væv–æSÖçVÆÂÂöÄ6Æ4ÆöDW'&÷#ÒrrÂöÄ6Æ466†SÖæWrÖ‚“°¢7–æ2gVæ7F–öâÆöEöÄ6Æ4Væv–æR‚’°¢G'’°¢6öç7B'—FW3ÕV–çC„'&’æg&öÒ†Fö"†v—BÆö6Å6–×VÆF÷%–ÆöB‚’’Æ3Óæ2æ6†$6öFTBƒ’“°¢ÆWB6÷W&6SÖv—BæWr&W7öç6R†æWr&Æö"…¶'—FW5Ò’ç7G&VÒ‚’ç—UF‡&÷Vv‚†æWrFV6ö×&W76–öå7G&VÒ‚vw¦—r’’’çFW‡B‚“°¢6÷W&6S×6÷W&6Rç&WÆ6R‚&æWrgVæ7F–öâ‚vÖöGVÆRrÂvW‡÷'G2rÂw&WV—&RrÂuõöf–ÆVæÖRrÂuõöF—&æÖRrÅ4”Õôd”ÄU5¶¶W•Ò’†ÖöGVÆRÆÖöGVÆRæW‡÷'G2ÆãÓæÆöB†âÆ¶W’’Æ¶W’ÆF—&æÖR†¶W’’’"Â&æWrgVæ7F–öâ‚vÖöGVÆRrÂvW‡÷'G2rÂw&WV—&RrÂuõöf–ÆVæÖRrÂuõöF—&æÖRrÂvvÆö&ÅF†—2rÂw&ö6W72rÂvvÆö&ÂrÂw6WD–ÖÖVF–FRrÂv6ÆV$–ÖÖVF–FRrÅ4”Õôd”ÄU5¶¶W•Ò’†ÖöGVÆRÆÖöGVÆRæW‡÷'G2ÆãÓæÆöB†âÆ¶W’’Æ¶W’ÆF—&æÖR†¶W’’ÆvÆö&ÅF†—2ÆvÆö&ÅF†—2ç&ö6W72ÆvÆö&ÅF†—2ÆvÆö&ÅF†—2ç6WD–ÖÖVF–FRÆvÆö&ÅF†—2æ6ÆV$–ÖÖVF–FR’"“°¢6öç7B66÷S×¶7'—Fó§v–æF÷ræ7'—F÷Ó°¢6öç7BVæv–æSÖæWrgVæ7F–öâ‚vvÆö&ÅF†—2rÂw6VÆbrÇ6÷W&6R²uÆç&WGW&â´FW‚Ä&GFÆS¦ÆöB‚"÷2÷6–Òö&GFÆR"’ä&GFÆWÓ²r’‡66÷RÇ·÷7DÖW76vR‚—·×Ò“°¢öÄ6Æ4Væv–æSÖ7&VFUöÄ6Æ56–×VÆF÷"†Væv–æR“°¢öÄ6Æ4Væv–æRæFWƒÖVæv–æRäFWƒ°¢Fö7VÖVçBæF—7F6„WfVçB†æWrWfVçB‚wöÂÖ6Æ2ÖVæv–æR×&VG’r’“°¢Ò6F6‚†W'&÷"—·öÄ6Æ4ÆöDW'&÷#Õ7G&–ær†W'&÷"æÖW76vRÇÂW'&÷"“¶6öç6öÆRæW'&÷"„ÄôrÂt6Æ7VÆF÷"6–×VÆF÷"–æ—F–Æ—¦F–öâf–ÆVBrÆW'&÷"“·Ð¢Ð¢6öç7BöÄ6Æ4Gfæ6VCÖæWr6WB…²wF†V6&FvÖRrÂwG—W7Æ—BrÂv7&÷76WföÇWF–öârÂv–çfW'6RrÂv&öçW7G—RrÂvgVÆÇ÷FVçF–ÂrÂvæö†öÆG6&'&VBrÂw76—fVvw&W76—fRrÂvf÷'FVÖöç2rÂw6†&–æv—66&–ærrÂwFW&÷fW'&–FRrÂw&WfVÆF–öæÖöç2uÒ“°¢6öç7BöÄ6Æ5G—W3Õ²tæ÷&ÖÂrÂtf—&RrÂuvFW"rÂtVÆV7G&–2rÂtw&72rÂt–6RrÂtf–v‡F–ærrÂuö—6öârÂtw&÷VæBrÂtfÇ––ærrÂu7–6†–2rÂt'VrrÂu&ö6²rÂtv†÷7BrÂtG&vöârÂtF&²rÂu7FVVÂrÂtf—'’rÂu7FVÆÆ"uÓ°¢gVæ7F–öâöÄ6Æ5G—T–çWG2‚—°¢6öç7BG—W3Ôö&¦V7Bæg&öÔVçG&–W2…²ââæFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖVffV7B×G—S¦æ÷B…¶†–FFVåÒ’¶FF×öÂÖVffV7B×G—UÒr•ÒæÖ†VÃÓå¶VÂæFF6WBçöÄVffV7EG—RÆVÂçfÇVUÒ’æf–ÇFW"‚…²ÇfÇVUÒ“ÓçfÇVR’“°¢–b†6Æ4öÔ†2‚wFW&÷fW'&–FRr—ÇÆ6Æ4öÔ†2‚w76—fVvw&W76—fRr’—°¢f÷"†6öç7B¶VffV7BÆWFõÒöbµ²wvVF†W"rÇv–æF÷ræÆ7DWFõvVF†W%ÒÅ²wFW'&–ârÇv–æF÷ræÆ7DWFõFW'&–åÕÒ––b‚G—W5¶VffV7EÒ—°¢6öç7B7W'&VçCÖFö7VÖVçBçVW'•6VÆV7F÷"†–çWE¶æÖSÒ"G¶VffV7GÒ%Ó¦6†V6¶VF“òçfÇVS°¢–b‚7W'&VçB–6öçF–çVS°¢6öç7B–æFWƒÔÖF‚æÖ‚ƒÂ†WF÷ÇÅµÒ’æ–æFW„öb†7W'&VçB’“°¢G—W5¶VffV7EÓÖFö7VÖVçBçVW'•6VÆV7F÷"†7G¶–æFW‚³ÒâG¶6Æ4öÔ†2‚wFW&÷fW'&–FRr“òwFW&G—Rs¢wG—SwÖ“òçfÇVS°¢Ð¢Ð¢&WGW&âG—W3°¢Ð¢gVæ7F–öâöÄ6Æ56†&VD—FV×2‡6–FR—°¢–b‚6Æ4öÔ†2‚w6†&–æv—66&–ærr’—&WGW&âµÓ°¢6öç7Bw&÷WÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖ—FV×2Òr·6–FR“°¢&WGW&â²ââææWr6WB…²ââä¥4ôâç'6R†w&÷WòæFF6WBæ—FV×2ÇÂuµÒr’Âââå7G&–ær†w&÷WòçVW'•6VÆV7F÷"‚w6VÆV7Br“òçfÇVRÇÂrr’ç7Æ—B‚rÂr’æÖ‡ƒÓç‚çG&–Ò‚’’æf–ÇFW"„&ööÆVâ•Ò•Ó°¢Ð¢gVæ7F–öâöÄ6Æ5&W6W'fU&W7VÇE6VÆV7F–öâ‚—°¢ÆWB6†÷6VãÖçVÆÃ°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÆWfVçCÓç°¢–b†WfVçBçF&vWBæÖF6†W3òâ‚rç&W7VÇBÖÖ÷fRr’–6†÷6VãÖWfVçBçF&vWBæ–C°¢ÒÇG'VR“°¢òòæWr–çWBVF—BÖ’6†ö÷6RæWr&W7B&W7VÇBâVWVVB6Æ7VÆF–öà¢òòg&öÒâV&Æ–W"VF—BÖ’æ÷BVæFòÖ÷&R&V6VçB&W7VÇBÖ'WGFöâ6Æ–6²à¢v–æF÷râB†Fö7VÖVçB’æöâ‚v6†ævRçöÄ6Æ56VÆV7F–öârÂr7–çWBÂ76VÆV7BÂ7"–çWBÂ7"6VÆV7BÂæf–VÆBÖ–æfò–çWBÂæf–VÆBÖ–æfò6VÆV7BÂævVârÂ‚“Óç¶6†÷6VãÖçVÆÃ·Ò“°¢6öç7B6Æ7VÆFS×v–æF÷rçW&f÷&Ô6Æ7VÆF–öç4ôÓ°¢v–æF÷rçW&f÷&Ô6Æ7VÆF–öç4ôÓÖgVæ7F–öâ‚ââæ&w2—°¢6öç7B6VÆV7FVCÖ6†÷6VâÇ&W7VÇCÖ6Æ7VÆFRæÇ’‡F†—2Æ&w2“°¢6öç7B–çWC×6VÆV7FVBbg6VÆV7FVCÓÓÖ6†÷6VãöFö7VÖVçBævWDVÆVÖVçD'”–B‡6VÆV7FVB“¦çVÆÃ°¢–b†–çWBbb–çWBæ6†V6¶VB—°¢–çWBæ6†V6¶VC×G'VS°¢v–æF÷rç7F–6·”Ö÷fW3òç6WE6VÆV7FVDÖ÷fR‡6VÆV7FVB“°¢v–æF÷râB†–çWB’çG&–vvW"‚v6†ævRr“°¢Ð¢&WGW&â&W7VÇC°¢Ó°¢Ð¢gVæ7F–öâöÄ6Æ5&V6Æ7VÆFR‚—°¢6öç7B6VÆV7FVCÖFö7VÖVçBçVW'•6VÆV7F÷"‚rç&W7VÇBÖÖ÷fS¦6†V6¶VBr“°¢6öç7B&W7VÇC×v–æF÷rçW&f÷&Ô6Æ7VÆF–öç4ôÓòâ‚“°¢òòæF—fR6Æ7VÆF–öç2–6²F†R7G&öævW7BÖ÷fRâFVÆ–VBôÒ&Vg&W6€¢òò×W7Bæ÷BVæFòÖ÷fRF†RW6W"§W7B6VÆV7FVBv†–ÆRFFv2ÆöF–ærà¢–b‡6VÆV7FVCòæ—46öææV7FVBbb6VÆV7FVBæ6†V6¶VB—°¢6VÆV7FVBæ6†V6¶VC×G'VS°¢v–æF÷rç7F–6·”Ö÷fW3òç6WE6VÆV7FVDÖ÷fR‡6VÆV7FVBæ–B“°¢v–æF÷râB‡6VÆV7FVB’çG&–vvW"‚v6†ævRr“°¢Ð¢&WGW&â&W7VÇC°¢Ð¢ÆWBöÄ6Æ5&Vg&W6…VWVVCÖfÇ6S°¢gVæ7F–öâöÄ6Æ5&Vg&W6‚‚—°¢òòF†R¶W’Ç&VG’6öçF–ç2WfW'’–çWB6æ6†÷Bâ&WF–âVæ6†ævV@¢òòÖ÷fW2æBGG&–'WF–öâÂæB6öÆW66RGWÆ–6FR6†ævR†æFÆW'2à¢–b‡öÄ6Æ5&Vg&W6…VWVVB—&WGW&ã°¢öÄ6Æ5&Vg&W6…VWVVC×G'VS°¢v–æF÷rç6WEF–ÖV÷WB‚‚“Óç·öÄ6Æ5&Vg&W6…VWVVCÖfÇ6S·öÄ6Æ5&V6Æ7VÆFR‚“·ÒÃ“°¢Ð¢gVæ7F–öâöÄ6Æ46ö×F–&–Æ—G’‚’°¢f÷"†6öç7B–çWBöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2ÖöÒr’—°¢6öç7BgW6–öä6öæfÆ–7CÒ†–çWBçfÇVSÓÓÒv7&÷76WföÇWF–öârbf6Æ4öÔ†2‚vg&çF–6gW6–öç2r’—ÇÂ†–çWBçfÇVSÓÓÒvg&çF–6gW6–öç2rbf6Æ4öÔ†2‚v7&÷76WföÇWF–öâr’“°¢6öç7Bv‡“Ò–çWBæ6†V6¶VBbb†gW6–öä6öæfÆ–7Còt7&÷72WföÇWF–öâæBg&çF–2gW6–öç26ææ÷B&R6öÖ&–æVBâs¢†–çWBçfÇVSÓÓÒw6†&–æv—66&–ærrbfFö7VÖVçBçVW'•6VÆV7F÷"‚r6F÷V&ÆW2Öf÷&ÖBr“òæ6†V6¶VB“òu6†÷vF÷vâ6†&–ær—26&–ær7W'&VçFÇ’7W÷'G26–ævÆW2öæÇ’âs¢‡öÄ6Æ4Gfæ6VBæ†2†–çWBçfÇVR’bf6Æ4öÔvVäçVÖ&W"‚’ÓÓ’“òuF†—2ôÒ–×ÆVÖVçFF–öâW6W2F†RvVâ’6–×VÆF÷"âs§öÄ6Æ4Væv–æSòæ6öæfÆ–7B†6Æ4öÔ÷&FW&VB‚’Æ–çWBçfÇVR’“°¢–çWBæF—6&ÆVCÒv‡“°¢6öç7BÆ&VÃÖFö7VÖVçBçVW'•6VÆV7F÷"†Æ&VÅ¶f÷#Ò"G¶–çWBæ–GÒ%Ö“°¢–b†Æ&VÂ—¶Æ&VÂçF—FÆS×v‡’ÇÂ–çWBçF—FÆS¶Æ&VÂæ6Æ74Æ—7BçFövvÆR‚wöÂÖöÒÖF—6&ÆVBrÂv‡’“·Ð¢Ð¢Ð¢gVæ7F–öâöÄ6Æ5÷6—F–öä÷F–öç2‚—°¢6öç7B6Æ÷CÖFö7VÖVçBçVW'•6VÆV7F÷"‚rçöÂÖ6Æ2Ö÷F–öç2×6Æ÷Br’Æ÷F–öç3×6Æ÷Còæf—'7DVÆVÖVçD6†–ÆC°¢–b‚÷F–öç2—&WGW&ã°¢–b‡v–æF÷ræÖF6„ÖVF–‚r†Ö‚×v–GFƒ£ƒ‚’Â‡ö–çFW#¦6ö'6R’r’æÖF6†W2—°¢6Æ÷Bç7G–ÆRæ†V–v‡CÒvWFòs°¢6öç7Bf–Ww÷'C×v–æF÷rçf—7VÅf–Ww÷'C°¢÷F–öç2ç7G–ÆRæÖ…v–GFƒÔÖF‚æÖ‚ƒÄÖF‚æÖ–â‡v–æF÷ræ–ææW%v–GF‚Çv–æF÷rç67&VVâçv–GF‡ÇÇv–æF÷ræ–ææW%v–GF‚’Ób’²w‚s°¢òòF†RW7G&VÒ6Æ7VÆF÷"6â6VçFW"—G2v–FRFW6·F÷6öçF–æW ¢òò&W–öæBF†R†öæRf–Ww÷'Bâæ6†÷"öæÇ’÷W"6öçG&öÇ2–âf–Wrà¢6öç7B&–÷$Ö&v–ã×'6TfÆöB‡6Æ÷Bç7G–ÆRæÖ&v–äÆVgB—ÇÃ°¢6Æ÷Bç7G–ÆRæÖ&v–äÆVgCÒ‚‡f–Ww÷'Còæöfg6WDÆVgGÇÃ’³‚×6Æ÷BævWD&÷VæF–æt6Æ–VçE&V7B‚’æÆVgB·&–÷$Ö&v–â’²w‚s°¢&WGW&ã°¢Ð¢6Æ÷Bç7G–ÆRæÖ&v–äÆVgCÒrs¶÷F–öç2ç7G–ÆRæÖ…v–GFƒÒrs¶÷F–öç2ç7G–ÆRç&VÖ÷fU&÷W'G’‚rÒ×öÂ×F÷V6‚×66ÆRr“°¢6Æ÷Bç7G–ÆRæ†V–v‡CÒs‚s°¢6öç7BÆ&VÇ3Õ²ââæ÷F–öç2çVW'•6VÆV7F÷$ÆÂ‚vÆ&VÂr•ÒæÖ†Æ&VÃÓæÆ&VÂævWD&÷VæF–æt6Æ–VçE&V7B‚’“°¢òò¶VWF†RFW6·F÷v†—FW76RW6&ÆRv—F†÷WBÖ÷f–ærF†RÖ÷fR&W7VÇG2à¢òòöæÇ’&W6W'fR6ö×7B&÷rÖ†V–v‡Bv†VâF†RæF—fRæ'&÷rÆ–÷W@¢òòv÷VÆB÷F†W'v—6RWB†VFW"÷"Ö÷fRVæFW&æVF‚6†V6¶&÷‚Æ&VÂà¢6öç7B6öçFVçCÕ²ââæFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚ræÖ÷fR×&W7VÇB×7V&w&÷WâF—br•Ó°¢6öç7B÷fW&Æ3Ö6öçFVçBç6öÖR†VÆVÖVçCÓç°¢6öç7B&ævSÖFö7VÖVçBæ7&VFU&ævR‚“·&ævRç6VÆV7DæöFT6öçFVçG2†VÆVÖVçB“°¢&WGW&â²ââç&ævRævWD6Æ–VçE&V7G2‚•Òç6öÖR‡#Óç"çv–GF‚bg"æ†V–v‡BbfÆ&VÇ2ç6öÖR†ÓææÆVgCÇ"ç&–v‡Bbfç&–v‡Cç"æÆVgBbfçF÷Ç"æ&÷GFöÒbfæ&÷GFöÓç"çF÷’“°¢Ò“°¢–b†÷fW&Æ2—6Æ÷Bç7G–ÆRæ†V–v‡CÒ†÷F–öç2æöfg6WD†V–v‡B³B’²w‚s°¢Ð¢gVæ7F–öâöÄ6Æ4f—D'WGFöç2‚—°¢öÄ6Æ5÷6—F–öä÷F–öç2‚“°¢6öç7BæF—fSÖFö7VÖVçBçVW'•6VÆV7F÷"‚vÆ&VÅ¶f÷#Ò'G2%Òr“¶–b‚æF—fR—&WGW&ã°¢6öç7Bf—D¶W“Õ·v–æF÷ræ–ææW%v–GF‚ÆæF—fRæ6Æ74æÖRÆ6Æ4öÔ÷&FW&VB‚’æ¦ö–â‚rÂr•Òæ¦ö–â‚wÂr“°¢–b‡öÄ6Æ4f—D'WGFöç2æ¶W“ÓÓÖf—D¶W’—&WGW&ã°¢öÄ6Æ4f—D'WGFöç2æ¶W“Öf—D¶W“°¢6öç7B7G–ÆSÖvWD6ö×WFVE7G–ÆR†æF—fR’Æ&6S×'6TfÆöB‡7G–ÆRæföçE6—¦R’Çv–GFƒ×'6TfÆöB‡7G–ÆRçv–GF‚“°¢6öç7BæF—fTÆ&VÃÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7çF÷Æ&VÂr’ÆæF—fU6VÆV7CÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7æ&–Æ—G’r“°¢–b†æF—fTÆ&VÂ–Fö7VÖVçBæFö7VÖVçDVÆVÖVçBç7G–ÆRç6WE&÷W'G’‚rÒ×öÂÖÆ&VÂ×v–GF‚rÆvWD6ö×WFVE7G–ÆR†æF—fTÆ&VÂ’çv–GF‚“°¢–b†æF—fU6VÆV7B–Fö7VÖVçBæFö7VÖVçDVÆVÖVçBç7G–ÆRç6WE&÷W'G’‚rÒ×öÂ×6VÆV7B×v–GF‚rÆvWD6ö×WFVE7G–ÆR†æF—fU6VÆV7B’çv–GF‚“°¢6öç7B6çf3ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v6çf2r’Æ6öçFW‡CÖ6çf2ævWD6öçFW‡B‚s&Br“°¢f÷"†6öç7B&÷röbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2ÖöÒ×&÷rr’–f÷"†6öç7BÆ&VÂöb&÷rçVW'•6VÆV7F÷$ÆÂ‚vÆ&VÂæ'Fâr’—°¢Æ&VÂç7G–ÆRçv–GFƒ×v–GF‚²w‚s¶Æ&VÂç7G–ÆRæföçE6—¦SÖ&6R²w‚s¶Æ&VÂç7G–ÆRæ†V–v‡C×7G–ÆRæ†V–v‡C¶Æ&VÂç7G–ÆRæÆ–æT†V–v‡C×7G–ÆRæ†V–v‡C°¢6öçFW‡BæföçCÖvWD6ö×WFVE7G–ÆR†Æ&VÂ’æföçEvV–v‡B²rr¶&6R²w‚r·7G–ÆRæföçDfÖ–Ç“°¢6öç7BÖV7W&VCÖ6öçFW‡BæÖV7W&UFW‡B†Æ&VÂçFW‡D6öçFVçB’çv–GFƒ°¢–b†ÖV7W&VCçv–GF‚–Æ&VÂç7G–ÆRæföçE6—¦SÒ†&6R§v–GF‚öÖV7W&VBÒã’²w‚s°¢Ð¢Ð¢gVæ7F–öâöÄ6Æ47&÷746öçG&öÇ2‡6–FRÆf÷&Ò—°¢6öç7B6VÆV7CÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖ7&÷72Òr·6–FR“¶–b‚6VÆV7GÇÂöÄ6Æ4Væv–æR—&WGW&ã°¢6öç7B&6SÖ6Æ4öÔf÷&Õ7V6–W4æÖR†f÷&Ò’Æ7F—fSÖ6Æ4öÔ†2‚v7&÷76WföÇWF–öâr“°¢–b†f÷&ÒæFF‚wöÄ7&÷74÷&–v–æÅ7V6–W2r’ÓÖ&6R—¶f÷&Òç&VÖ÷fTFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’r“¶f÷&ÒæFF‚wöÄ7&÷74÷&–v–æÅ7V6–W2rÆ&6R“·Ð¢–b‡6VÆV7BæFF6WBçöÄ&6RÓÖ&6R—·6VÆV7BæFF6WBçöÄ&6SÖ&6S¶f÷"†6öç7B÷F–öâöb6VÆV7Bæ÷F–öç2—¶–b‚÷F–öâçfÇVR–6öçF–çVS·G'—·öÄ6Æ4Væv–æRæ7&÷74WföÇWF–öâ†&6RÆ÷F–öâçfÇVR“¶÷F–öâæF—6&ÆVCÖfÇ6S·Ö6F6‚†R—¶÷F–öâæF—6&ÆVC×G'VS·××Ð¢–b‡6VÆV7Bç6VÆV7FVD÷F–öç5³ÓòæF—6&ÆVB—·6VÆV7BçfÇVSÒrs¶f÷&Òç&VÖ÷fTFF‚wöÄöÔf÷&Ô¶W’r“·7–æ46Æ4öÔf÷&Ò†f÷&ÒÇ¶f÷&6S§G'VWÒ“·Ð¢6öç7B&–Æ—G“Öf÷&Òæf–æB‚ræ&–Æ—G’r“°¢–b†7F—fRbg6VÆV7BçfÇVR—¶6öç7B7&÷73×öÄ6Æ4Væv–æRæ7&÷74WföÇWF–öâ†&6RÇ6VÆV7BçfÇVR“°¢–b†f÷&ÒæFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’r“ÓÓ×VæFVf–æVB–f÷&ÒæFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’rÆ&–Æ—G’çfÂ‚’“°¢–b‚7&÷72æ&–Æ—F–W2æ–æ6ÇVFW2†&–Æ—G’çfÂ‚’’—¶6Æ4öÕ6WD&–Æ—G’†f÷&ÒÆ7&÷72æ&–Æ—F–W5³Ò“¶&–Æ—G’çG&–vvW"‚v6†ævRr“·Ð¢ÖVÇ6R–b†f÷&ÒæFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’r’Ó×VæFVf–æVB—¶6Æ4öÕ6WD&–Æ—G’†f÷&ÒÆf÷&ÒæFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’r’“¶f÷&Òç&VÖ÷fTFF‚wöÄ7&÷74÷&–v–æÄ&–Æ—G’r“¶&–Æ—G’çG&–vvW"‚v6†ævRr“·Ð¢Ð¢6öç7BöÄ6Æ4VçG'”&–Æ—F–W3Õ²t–çF–Ö–FFRrÂtF÷væÆöBrÂt–çG&W–B7v÷&BrÂtFVçFÆW726†–VÆBrÂu6Æ÷r7F'BrÂuFW&f÷&Ò¦W&òuÓ°¢gVæ7F–öâöÄ6Æ4VçG'”6öçG&öÇ2‡6–FRÆf÷&Ò—°¢ÆWB&÷sÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖVçG'’Òr·6–FR“°¢–b‚&÷r—·&÷sÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“·&÷ræ–CÒwöÂÖVçG'’Òr·6–FS·&÷ræ6Æ74æÖSÒwöÂÖVçG'’Ö&–Æ—F–W2s·&÷rç7G–ÆRæ775FW‡CÒv6ÆV#¦&÷Fƒ¶Ö&v–ã£G‚¶F—7Æ“¦fÆWƒ¶Æ–vâÖ—FV×3¦&6VÆ–æS¶v£G‚s¶f÷&Òæf–æB‚ræ&–Æ—G’r’æ6Æ÷6W7B‚ræ–æfòÖw&÷Wr•³ÓòægFW"‡&÷r“·Ð¢6öç7Bö¶VÖöã×v–æF÷ræ7&VFUö¶VÖöâ†f÷&Ò’Ç&–Ö'“×ö¶VÖöâåõ÷öÄöÕ&VÃó÷ö¶VÖöâæ&–Æ—G“°¢6öç7BööÃÖ6Æ4öÔvVäçVÖ&W"‚“ÓÓÓ’bb†6Æ4öÔ†2‚wö¶V&–Æ—F–W2r—ÇÆ6Æ4öÔ†2‚w6†&VG÷vW"r’“ö6Æ4öÔ&–Æ—G•ööÂ‡ö¶VÖöâ“¥µÓ°¢6öç7BæÖW3×öÄ6Æ4VçG'”&–Æ—F–W2æf–ÇFW"†æÖSÓææÖRÓ×&–Ö'’bgööÂæ–æ6ÇVFW2†æÖR’“°¢6öç7B7V6–W3×ö¶VÖöâææÖS°¢–b‡&÷ræFF6WBç7V6–W2Ó×7V6–W2—·&÷ræFF6WBç7V6–W3×7V6–W3·&÷råõ÷7FFW3×·Ó¶FVÆWFR&÷ræFF6WBæ¶W“·Ð¢6öç7B¶W“Ô¥4ôâç7G&–æv–g’†æÖW2“°¢–b‡&÷ræFF6WBæ¶W’ÓÖ¶W’—·&÷ræFF6WBæ¶W“Ö¶W“·&÷rç&WÆ6T6†–ÆG&Vâ‚“¶6öç7BF—FÆSÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7âr“·F—FÆRçFW‡D6öçFVçCÒu7v—F6‚Ö–âs·F—FÆRç7G–ÆRæ775FW‡CÒvfÆWƒ£f"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ’s¶6öç7B6†ö–6W3ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7âr“¶6†ö–6W2ç7G–ÆRæ775FW‡CÒvF—7Æ“¦fÆWƒ¶fÆW‚×w&§w&¶v£G‚ƒ¶Æ–vâÖ—FV×3¦6VçFW"s·&÷ræVæB‡F—FÆRÆ6†ö–6W2“°¢f÷"†6öç7BæÖRöbæÖW2—¶6öç7BÆ&VÃÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr’Æ–çWCÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“¶–çWBçG—SÒv6†V6¶&÷‚s¶–çWBæFF6WBçöÄVçG'”&–Æ—G“ÖæÖS¶–çWBæ6†V6¶VC×&÷råõ÷7FFW3òå¶æÖUÒÓÖfÇ6S¶Æ&VÂç7G–ÆRæ775FW‡CÒvF—7Æ“¦–æÆ–æRÖfÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶v£Gƒ¶fÆöC¦æöæS·v–GFƒ¦WFó¶Ö‚×v–GFƒ¦æöæS¶Ö&v–ã£·v†—FR×76S¦æ÷w&¶föçB×6—¦S¦–æ†W&—C¶föçB×vV–v‡C¦æ÷&ÖÂs¶–çWBç7G–ÆRæÖ&v–ãÒss¶–çWBæFDWfVçDÆ—7FVæW"‚v6†ævRrÂ‚“Óç²‡&÷råõ÷7FFW7ÇÃ×·Ò•¶æÖUÓÖ–çWBæ6†V6¶VC·Ò“¶Æ&VÂæVæB†–çWBÆFö7VÖVçBæ7&VFUFW‡DæöFR†æÖR’“¶Æ&VÂçF—FÆSÒtÇ’r¶æÖR²röâ7v—F6‚Ö–âf÷"F†—26Æ7VÆF–öâs¶6†ö–6W2æVæB†Æ&VÂ“·Ð¢Ð¢&÷ræ†–FFVãÒæÖW2æÆVæwFƒ·&÷rç7G–ÆRæF—7Æ“ÖæÖW2æÆVæwFƒòvfÆW‚s¢væöæRs°¢Ð¢gVæ7F–öâöÄ6Æ4FV6÷&FR‚’°¢öÄ6Æ4–ç7FÆÅ7‚“°¢öÄ6Æ46ö×F–&–Æ—G’‚“°¢6öç7BG—VCÖ6Æ4öÔ†2‚w76—fVvw&W76—fRr—ÇÆ6Æ4öÔ†2‚wFW&÷fW'&–FRr“°¢6öç7BÖ6Æ4öÔ†2‚w76—fVvw&W76—fRr’ÇFW&Ö6Æ4öÔ†2‚wFW&÷fW'&–FRr“°¢f÷"†6öç7BVÆVÖVçBöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖVffV7B×G—Rr’—°¢6öç7B¶W“ÖVÆVÖVçBçVW'•6VÆV7F÷"‚w6VÆV7Br’æFF6WBçöÄVffV7EG—S°¢ÆWB&VÆWfçCÖfÇ6S°¢–b†¶W“ÓÓÒwvVF†W"r—¶6öç7BvVF†W#ÖFö7VÖVçBçVW'•6VÆV7F÷"‚v–çWE¶æÖSÒ'vVF†W"%Ó¦6†V6¶VBr“òçfÇVS·&VÆWfçCÒvVF†W"bb‡FW&ÇÂ‡bgvVF†W#ÓÓÒu6æBr’“·Ð¢VÇ6R–b†¶W“ÓÓÒwFW'&–âr—&VÆWfçC×FW&bbFö7VÖVçBçVW'•6VÆV7F÷"‚v–çWE¶æÖSÒ'FW'&–â%Ó¦6†V6¶VBr“°¢VÇ6R–b†¶W’æVæG5v—F‚‚r×7FGW2r’—¶6öç7B7FGW3ÖFö7VÖVçBçVW'•6VÆV7F÷"‚r2r¶¶W’ç7Æ—B‚rÒr•³Ò²rç7FGW2r“òçfÇVS·&VÆWfçC×be²t'W&æVBrÂuö—6öæVBrÂt&FÇ’ö—6öæVBuÒæ–æ6ÇVFW2‡7FGW2“·Ð¢VÇ6R¶6öç7B6öçG&öÃÖFö7VÖVçBçVW'•6VÆV7F÷"†VÆVÖVçBæFF6WBæ6öçG&öÂ“·&VÆWfçCÒ‡ÇÇFW&’bb6öçG&öÂbb†6öçG&öÂçG—SÓÓÒw&F–òsôçVÖ&W"†Fö7VÖVçBçVW'•6VÆV7F÷"†–çWE¶æÖSÒ"G¶6öçG&öÂææÖWÒ%Ó¦6†V6¶VF“òçfÇVR“ã¦6öçG&öÂæ6†V6¶VB“·Ð¢–b†¶W’æ–æ6ÇVFW2‚rÒr’bb¶W’æVæG5v—F‚‚r×7FGW2r’—°¢6öç7B·6–FRÆVffV7EÓÖ¶W’ç7Æ—B‚rÒr“°¢–b‚bgFW&bb²w7FVÇF‡&ö6²rÂw6ÇF7W&RuÒæ–æ6ÇVFW2†VffV7B’—&VÆWfçCÖfÇ6S°¢–b†VffV7CÓÓÒvæ–v‡FÖ&RrbfFö7VÖVçBçVW'•6VÆV7F÷"‚r2r·6–FR²rç7FGW2r“òçfÇVRÓÒt6ÆVWr—&VÆWfçCÖfÇ6S°¢Ð¢VÆVÖVçBæ†–FFVãÒ&VÆWfçC°¢Ð¢öÄ6Æ4f—D'WGFöç2‚“°¢f÷"†6öç7B6–FRöb²wrÂw"uÒ—°¢6öç7Bf÷&Ó×v–æF÷râB‚r2r·6–FR“°¢öÄ6Æ47&÷746öçG&öÇ2‡6–FRÆf÷&Ò“°¢öÄ6Æ4VçG'”6öçG&öÇ2‡6–FRÆf÷&Ò“°¢6öç7B7VÖÖ'“ÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖ6öÖ&–æVBÒr·6–FR“°¢–b‡7VÖÖ'’—·7VÖÖ'’æ†–FFVãÒ6Æ4öÔ†2‚væö†öÆG6&'&VBr“¶6öç7B7FG3×v–æF÷ræ7&VFUö¶VÖöâ†f÷&Ò’ç&u7FG3¶6öç7B7FCÖãÓç¶6öç7B&ö÷7CÔçVÖ&W"†f÷&Òæf–æB‚râr²‡¶F³¢vBrÆFVc¢vFbrÇ7¢w6rÇ7C¢w6BwÕ¶åÒ’²ræ&ö÷7Br’çfÂ‚’—ÇÃ·&WGW&âÖF‚æfÆö÷"‡7FG5¶åÒ¢†&ö÷7CãÓòƒ"¶&ö÷7B’ó#£"òƒ"Ö&ö÷7B’’“·Ó·7VÖÖ'’çFW‡D6öçFVçCÖöffVç6S¢G·7FB‚vF²r’·7FB‚w7r—ÕÆå&W6–Æ–Væ6S¢G·7FB‚vFVbr’·7FB‚w7Br—Ö·Ð¢6öç7B6†&VCÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖ—FV×2Òr·6–FR“¶–b‡6†&VB—6†&VBæ†–FFVãÒ6Æ4öÔ†2‚w6†&–æv—66&–ærr“°¢6öç7B&WeG—W3Õ²ââææWr6WB…¶f÷&Òæf–æB‚rçG—Sr’çfÂ‚’Æf÷&Òæf–æB‚rçG—S"r’çfÂ‚•Òæf–ÇFW"‡G—SÓçG—RbgG—RÓÒsóóòr’•Ó°¢6öç7B&öçW3Öf÷&Òæf–æB‚rçFW&G—Rr’çfÂ‚“¶–b†6Æ4öÔ†2‚v&öçW7G—Rr’bf&öçW2bb&WeG—W2æ–æ6ÇVFW2†&öçW2’—&WeG—W2çW6‚†&öçW2“°¢f÷"†ÆWB–æFWƒÓ¶–æFWƒÃÓC¶–æFW‚²²—°¢6öç7B&÷sÖf÷&Òæf–æB‚ræÖ÷fRr¶–æFW‚’ÇG—S×&÷ræf–æB‚ræÖ÷fR×G—Rr’ÆæÖS×&÷ræf–æB‚w6VÆV7BæÖ÷fR×6VÆV7F÷"r’çfÂ‚’Ç&s×öÄ6Æ4Væv–æSòæFW‚æÖ÷fW2ævWB†æÖR“°¢–b†6Æ4öÔ†2‚wF†V6&FvÖRr’—°¢–b‡G—RæFF‚wöÅF6tÖ÷fRr’ÓÖæÖR—·G—RæFF‚wöÅF6t÷&–v–æÂrÇG—RçfÂ‚’“·G—RæFF‚wöÅF6tÖ÷fRrÆæÖR“·Ð¢G—RçfÂ†6&DvÖUG—R‡G—RçfÂ‚’’“°¢ÖVÇ6R–b‡G—RæFF‚wöÅF6tÖ÷fRr’—¶–b‡G—RæFF‚wöÅF6tÖ÷fRr“ÓÓÖæÖR—G—RçfÂ‡G—RæFF‚wöÅF6t÷&–v–æÂr’“·G—Rç&VÖ÷fTFF‚wöÅF6tÖ÷fRr“·G—Rç&VÖ÷fTFF‚wöÅF6t÷&–v–æÂr“·Ð¢6öç7B6FVv÷'“×&÷ræf–æB‚ræÖ÷fRÖ6Br“°¢–b†6Æ4öÔ†2‚wG—W7Æ—Br’bg&sòæ6FVv÷'’ÓÒu7FGW2r—°¢–b†6FVv÷'’æFF‚wöÅ7Æ—DÖ÷fRr’ÓÖæÖR—¶6FVv÷'’æFF‚wöÅ7Æ—D÷&–v–æÂrÆ6FVv÷'’çfÂ‚’“¶6FVv÷'’æFF‚wöÅ7Æ—DÖ÷fRrÆæÖR“·Ð¢6FVv÷'’çfÂ…²tF&²rÂtG&vöârÂtVÆV7G&–2rÂtf—'’rÂtf—&RrÂtw&72rÂt–6RrÂu7–6†–2rÂuvFW"uÒæ–æ6ÇVFW2‡G—RçfÂ‚’“òu7V6–Âs¢u‡—6–6Âr“°¢ÖVÇ6R–b†6FVv÷'’æFF‚wöÅ7Æ—DÖ÷fRr’—¶–b†6FVv÷'’æFF‚wöÅ7Æ—DÖ÷fRr“ÓÓÖæÖR–6FVv÷'’çfÂ†6FVv÷'’æFF‚wöÅ7Æ—D÷&–v–æÂr’“¶6FVv÷'’ç&VÖ÷fTFF‚wöÅ7Æ—DÖ÷fRr“¶6FVv÷'’ç&VÖ÷fTFF‚wöÅ7Æ—D÷&–v–æÂr“·Ð¢–b†6Æ4öÔ†2‚w&WfVÆF–öæÖöç2r’bg&WeG—W5¶–æFW‚ÓÒbg&sòæW†—7G2bb$UdTÄD”ôåõTä4„ätTEôÔõdU2æ†2‡&ræ–B’—°¢–b‡G—RæFF‚wöÅ&WdÖ÷fRr’ÓÖæÖR—·G—RæFF‚wöÅ&Wd÷&–v–æÂrÇG—RçfÂ‚’“·G—RæFF‚wöÅ&WdÖ÷fRrÆæÖR“·Ð¢G—RçfÂ‡&WeG—W5¶–æFW‚ÓÒ“°¢ÖVÇ6R–b‡G—RæFF‚wöÅ&WdÖ÷fRr’—¶–b‡G—RæFF‚wöÅ&WdÖ÷fRr“ÓÓÖæÖR—G—RçfÂ‡G—RæFF‚wöÅ&Wd÷&–v–æÂr’“·G—Rç&VÖ÷fTFF‚wöÅ&WdÖ÷fRr“·G—Rç&VÖ÷fTFF‚wöÅ&Wd÷&–v–æÂr“·Ð¢Ð¢6öç7B—FVÓÖf÷&Òæf–æB‚ræ—FVÒr“°¢–b†6Æ4öÔ†2‚vf÷'FVÖöç2r’bböÄ6Æ4Væv–æRbb—FVÒæf–æB‚v÷F–öå¶FF×öÂÖf÷'FUÒr’æÆVæwF‚—°¢6öç7Bg&vÖVçCÖFö7VÖVçBæ7&VFTFö7VÖVçDg&vÖVçB‚“°¢f÷"†6öç7BÖ÷fRöbö&¦V7BçfÇVW2‡öÄ6Æ4Væv–æRæFW‚æÖ÷fW2æÆÂ‚’’æf–ÇFW"†ÓÓæÒæW†—7G2bfÒæ6FVv÷'’ÓÒu7FGW2r’—°¢6öç7B÷F–öãÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v÷F–öâr“¶÷F–öâçfÇVSÖÖ÷fRææÖS¶÷F–öâçFW‡D6öçFVçCÖÖ÷fRææÖR²r„f÷'FR’s¶÷F–öâæFF6WBçöÄf÷'FSÒwG'VRs¶g&vÖVçBæVæB†÷F–öâ“°¢Ð¢—FVÒæVæB†g&vÖVçB“¶—FVÒçG&–vvW"‚v6†ævRç6VÆV7C"r“°¢ÒVÇ6R–b‚6Æ4öÔ†2‚vf÷'FVÖöç2r’—°¢6öç7B6VÆV7FVCÖ—FVÒæf–æB‚v÷F–öã§6VÆV7FVBr•³Ó¶–b‡6VÆV7FVCòæFF6WBçöÄf÷'FR–—FVÒçfÂ‚rr“°¢—FVÒæf–æB‚v÷F–öå¶FF×öÂÖf÷'FUÒr’ç&VÖ÷fR‚“°¢Ð¢Ð¢Ð¢gVæ7F–öâöÄ6Æ4´ò‡&W7VÇBÂFWF–Ç2’°¢6öç7B‡×&W7VÇBæFVfVæFW"æ7W$…‚’ÖFWF–Ç2æ†¦&G2Â&öÆÇ3ÖFWF–Ç2ç&öÆÇ3°¢–b‡&öÆÇ2æWfW'’‡ƒÓâ‚’—&WGW&â¶6†æ6S£Æã£ÇFW‡C¢vFöW2æ÷BFVÂFÖvRwÓ°¢ÆWBÆ—fSÖæWrÖ…µ¶‡ÃÕÒ’Â¶æö6¶VCÓ°¢f÷"†ÆWBGW&ãÓ·GW&ãÃÓ“·GW&â²²—°¢6öç7BæW‡CÖæWrÖ‚“°¢f÷"†6öç7B·&VÖ–æ–ærÇ&ö&&–Æ—G•ÒöbÆ—fR–f÷"†6öç7BFÖvRöb&öÆÇ2—°¢ÆWBgFW#×&VÖ–æ–ærÖFÖvS¶6öç7BvV–v‡C×&ö&&–Æ—G’÷&öÆÇ2æÆVæwFƒ°¢–b†gFW#ÃÓ—¶¶æö6¶VB³×vV–v‡C¶6öçF–çVS·Ð¢gFW#ÔÖF‚æÖ–â‡&W7VÇBæFVfVæFW"æÖ„…‚’ÆgFW"¶FWF–Ç2ç&W6–GVÄB†gFW"ÇGW&â’“°¢–b†gFW#ÃÓ—¶¶æö6¶VB³×vV–v‡C¶6öçF–çVS·Ð¢æW‡Bç6WB†gFW"Â†æW‡BævWB†gFW"—ÇÃ’·vV–v‡B“°¢Ð¢–b†¶æö6¶VCãã—¶6öç7B6†æ6SÔÖF‚æÖ–âƒÆ¶æö6¶VB“·&WGW&â¶6†æ6RÆã§GW&âÇFW‡C¢†6†æ6Sãã““““““òvwV&çFVVBs¦G´ÖF‚ç&÷VæB†6†æ6R£’óÇÂsÃãwÒR6†æ6RFö’¶G·GW&ãÓÓÓòtô„´òs§GW&â²t„´òwÖ²†FWF–Ç2æ†¦&G7ÇÆFWF–Ç2ç&W6–GVÃòrgFW"†¦&G2òVæBÖöb×GW&âVffV7G2s¢rr—Ó·Ð¢Æ—fSÖæW‡C°¢Ð¢&WGW&â¶6†æ6S£Æã£ÇFW‡C¢væ÷B”„´òwÓ°¢Ð¢gVæ7F–öâöÄ6Æ5w&†ç2’°¢6öç7BFW67&–&W#Ö7&VFUöÄ6Æ4FW67&–&W"‡¶vWDFWƒ¢‚“ÓçöÄ6Æ4Væv–æSòæFW‚Æ—4ÖæÔ—FVÓ¢†FW‚Æ—FVÒ“Óæ—4ÖæÕ7FöæT—FVÒ†FW‚Æ—FVÒ’Ç6–×VÆFS¢‚ââæ&w2“ÓçöÄ6Æ4Væv–æRæ6Æ7VÆFR‚ââæ&w2—Ò“°¢6öç7B÷&–v–æÃÖç2æ6Æ7VÆFS¶–b†÷&–v–æÂåõ÷öÅ6–×VÆF÷"—&WGW&ã°¢6öç7Bw&VCÖgVæ7F–öâ†vVâÆGF6¶W"ÆFVfVæFW"ÆÖ÷fRÆf–VÆBÂââç&W7B—°¢6öç7B7F—fS×öÄ6Æ46†×–öç2‚—ÇÆ6Æ4öÔ÷&FW&VB‚’ç6öÖR‡ƒÓçöÄ6Æ4Gfæ6VBæ†2‡‚’—ÇÂ…²w6†&VG÷vW"rÂwö¶V&–Æ—F–W2uÒç6öÖR†ÖöFSÓæ6Æ4öÔ†2†ÖöFR’’bf6Æ4öÔvVäçVÖ&W"‚“ÓÓÓ’“°¢6öç7B&W7VÇCÖ÷&–v–æÂæ6ÆÂ‡F†—2ÆvVâÆGF6¶W"ÆFVfVæFW"ÆÖ÷fRÆf–VÆBÂââç&W7B“° ¢–b†6Æ4öÔ&–Æ—G”ÖöFR‚’–6Æ4öÕ7W÷'Bæ6ÆÇ2²³°¢–b†7F—fRbböÄ6Æ4Væv–æR—·&W7VÇBæFÖvSÓ·&W7VÇBægVÆÄFW63×&W7VÇBæFW63Ò‚“ÓçöÄ6Æ4ÆöDW'&÷#òtôÒ6Æ7VÆF–öâVæf–Æ&ÆS¢r·öÄ6Æ4ÆöDW'&÷#¢tÆöF–ær6†÷vF÷vâôÒÖV6†æ–7>(
bs·&WGW&â&W7VÇC·Ð¢6öç7B6æ6†÷C×Óâ‡¶æÖS§ææÖRÇvV–v‡F¶s§çvV–v‡F¶rÇöÄf÷&ÕG&6S§åõ÷öÄf÷&ÕG&6WÇÅµÒÇöÄ&6U7FG3§åõ÷öÄ&6U7FG2ÇG—W3§çG—W2Æ&–Æ—G“§åõ÷öÄöÕ&VÂÇÂæ&–Æ—G’Æ—FVÓ§æ—FVÒÆÆWfVÃ§æÆWfVÂÆvVæFW#§ævVæFW"ÆæGW&S§ææGW&RÆWg3§æWg2Æ—g3§æ—g2Æ&ö÷7G3§æ&ö÷7G2Ç&u7FG3§ç&u7FG2Æ÷&–v–æÄ7W$…§æ÷&–v–æÄ7W$…Ç7FGW3§ç7FGW2ÇF÷†–46÷VçFW#§çF÷†–46÷VçFW"ÇFW&G—S§çFW&G—RÇöÅFW&G—S§åõ÷öÅFW&G—RÇöÅ6–FS§åõ÷öÅ6–FRÆÖ÷fW3§æÖ÷fW2Æ&–Æ—G”öã§åõ÷öÄöÕ&VÄöãó÷æ&–Æ—G”öâÇöÄVçG'”&–Æ—F–W3§åõ÷öÄVçG'”&–Æ—F–W2ÆÆÆ–W4f–çFVC§æÆÆ–W4f–çFVBÆ&ö÷7FVE7FC§æ&ö÷7FVE7FBÇöÅ6†&VD—FV×3§åõ÷öÄ—FV×2ÇÂµÒÇöÅ6†&VD&–Æ—F–W3§åõ÷öÄöÕ6†&VBÇÂµÒÇöÄ7&÷73§åõ÷öÄ7&÷72ÇÂrwÒ“°¢6öç7B×6æ6†÷B†GF6¶W"’ÆC×6æ6†÷B†FVfVæFW"’ÇG—W3×öÄ6Æ5G—T–çWG2‚“°¢6öç7B7F—fTÖöG3Õ²âââ‡öÄ6Æ46†×–öç2‚“õ²v6†×–öç2uÓ¥µÒ’Ââââ‡v–æF÷rç6†÷VÆEW6TÖäÓõ²vÖæÒuÓ¥µÒ’Ââââ‡v–æF÷rç6†÷VÆEW6UE3õ²wF–W'6†–gBuÓ¥µÒ’Ââââ‡v–æF÷rç6†÷VÆEW6U66ÆSõ²w66ÆVÖöç2uÓ¥µÒ’Âââæ6Æ4öÔ÷&FW&VB‚•Ó°¢6öç7B6öçFW‡C×¶6†×–öç3§öÄ6Æ46†×–öç2‚’ÆvVã§G—VöbvVãÓÓÒvçVÖ&W"sövVã¦vVâæçVÒÆÖöFW3¦6Æ4öÔ÷&FW&VB‚’Æ7F—fTÖöG2ÆÆBÆÖ÷fRÆf–VÆBÇG—W7Ó°¢–b‚7F—fR—&WGW&âFW67&–&W"æFV6÷&FR‡&W7VÇBÆçVÆÂÆ6öçFW‡B“°¢6öç7B¶W“Ô¥4ôâç7G&–æv–g’…¶vVâæçVÒÇöÄ6Æ46†×–öç2‚’Æ6Æ4öÔ÷&FW&VB‚’ÆÆBÆÖ÷fRÆf–VÆBÇG—W5Ò“°¢ÆWBFWF–Ç3×öÄ6Æ466†RævWB†¶W’“°¢–b‚FWF–Ç2—·G'—¶FWF–Ç3×öÄ6Æ4Væv–æRæ6Æ7VÆFR†ÆBÆÖ÷fRÆf–VÆBÇ¶6†×–öç3§öÄ6Æ46†×–öç2‚’ÆvVã§G—VöbvVãÓÓÒvçVÖ&W"sövVã¦vVâæçVÒÆÖöFW3¦6Æ4öÔ÷&FW&VB‚’ÇG—W7Ò“·Ö6F6‚†W'&÷"—°¢6öç6öÆRæW'&÷"„ÄôrÂtôÒ6Æ7VÆF–öâf–ÆVBrÆW'&÷"“·&W7VÇBæFÖvSÓ·&W7VÇBægVÆÄFW63×&W7VÇBæFW63Ò‚“ÓæôÒ6Æ7VÆF–öâVæf–Æ&ÆS¢G¶W'&÷"æÖW76vWÖ·&WGW&â&W7VÇC°¢Ö–b‡öÄ6Æ466†Rç6—¦SãÓcB—öÄ6Æ466†RæFVÆWFR‡öÄ6Æ466†Ræ¶W—2‚’ææW‡B‚’çfÇVR“·öÄ6Æ466†Rç6WB†¶W’ÆFWF–Ç2“·Ð¢òòæF—fRWFò×vVF†W"WFFW2'Vâ–æFWVæFVçFÇ’f÷"V6‚6–FRæ@¢òò6âÆVfR6æ÷r6VÆV7FVBgFW"&–Ö÷&F–Â6VW6W"—2ÆöFVBà¢òò&VfÆV7BF†R6–×VÆF÷"w2&W6öÇfVB7G&öærvVF†W"Âv—F†÷WBæ÷F†W ¢òò6–×VÆF–öâ÷"7–çF†WF–26†ævR÷&V6Æ7VÆF–öâWfVçBà¢6öç7B7G&öæuvVF†W#×·&–Ö÷&F–Ç6V¥²u&–Ö÷&F–Â6VrÂt†Vg’&–âuÒÆFW6öÆFVÆæC¥²tFW6öÆFRÆæBrÂt†'6‚7Vç6†–æRuÒÆFVÇF7G&VÓ¥²tFVÇF7G&VÒrÂu7G&öærv–æG2u×Õ¶FWF–Ç2æ&GFÆRæf–VÆBçvVF†W%Ó°¢–b‡7G&öæuvVF†W"bfFö7VÖVçBçVW'•6VÆV7F÷"‚v–çWE¶æÖSÒ'vVF†W"%Ó¦6†V6¶VBr“òçfÇVRÓ×7G&öæuvVF†W%³Ò—°¢6öç7B÷væW#ÖFWF–Ç2æ&GFÆRæf–VÆBçvVF†W%7FFRç6÷W&6Sòç6–FSòæ–C°¢v–æF÷ræWF÷6WEvVF†W#òâ‡7G&öæuvVF†W%³ÒÆ÷væW#ÓÓÒw"só£“°¢Ð¢&W7VÇBæFÖvSÖFWF–Ç2ç&öÆÇ2ç6öÖR‡fÇVSÓçfÇVSã“öFWF–Ç2ç&öÆÇ3£°¢&W7VÇBæÖ÷fRçG—SÖFWF–Ç2æÖ÷fRçG—S·&W7VÇBæÖ÷fRæ6FVv÷'“ÖFWF–Ç2æÖ÷fRæ6FVv÷'“°¢f÷"†6öç7B¶W’öb²vG&–ârÂw&V6ö–ÂrÂvfÆw2rÂw&–÷&—G’rÂv–væ÷&TFVfVç6—fRrÂv÷fW'&–FTöffVç6—fU7FBrÂv÷fW'&–FTFVfVç6—fU7FBrÂv÷fW'&–FTöffVç6—fUö¶VÖöârÂv÷fW'&–FTFVfVç6—fUö¶VÖöâuÒ—&W7VÇBæÖ÷fU¶¶W•ÓÖFWF–Ç2æÖ÷fU¶¶W•Ó°¢–b†6Æ4öÔ†2‚vf÷'FVÖöç2r’bgöÄ6Æ4Væv–æRæFW‚æÖ÷fW2ævWB†æ—FVÒ’æW†—7G2—&W7VÇBç&tFW62æGF6¶W$—FVÓÖæ—FVÓ°¢–b†6Æ4öÔ†2‚w&WfVÆF–öæÖöç2r’bfFWF–Ç2æÖ÷fRçG—RÓ×öÄ6Æ4Væv–æRæFW‚æÖ÷fW2ævWB†Ö÷fRææÖR’çG—R—&W7VÇBç&tFW62æÖ÷fUG—SÖFWF–Ç2æÖ÷fRçG—S°¢–b†FWF–Ç2æÖ÷fRæ6FVv÷'’ÓÒu7FGW2r—°¢6öç7B7FCÖFWF–Ç2æöffVç6U7FBÆÆ&VÃ×¶F³¢tF²rÆFVc¢tFVbrÇ7¢u7rÇ7C¢u7BrÇ7S¢u7RwÕ·7FEÓ°¢6öç7BæGW&S×öÄ6Æ4Væv–æRæFW‚ææGW&W2ævWB†GF6¶W"ææGW&R“°¢&W7VÇBç&tFW62æGF6´Ug3ÖG¶GF6¶W"æWg5·7FEÒÇÂÒG¶æGW&SòçÇW2ÓÖæGW&SòæÖ–çW2bfæGW&SòçÇW3ÓÓ×7FCòr²s¦æGW&SòçÇW2ÓÖæGW&SòæÖ–çW2bfæGW&SòæÖ–çW3ÓÓ×7FCòrÒs¢rwÒG¶Æ&VÇÖ°¢&W7VÇBç&tFW62æGF6´&ö÷7CÖFWF–Ç2æGF6¶W"æ&ö÷7G5·7FEÒÇÂ°¢6öç7BFVfVç6—fSÖFWF–Ç2æÖ÷fRæ÷fW'&–FTFVfVç6—fU7FGÇÂ†FWF–Ç2æÖ÷fRæFVfVç6—fT6FVv÷'“ÓÓÒu‡—6–6ÂsòvFVbs¦FWF–Ç2æÖ÷fRæ6FVv÷'“ÓÓÒu‡—6–6ÂsòvFVbs¢w7Br“°¢6öç7BFã×öÄ6Æ4Væv–æRæFW‚ææGW&W2ævWB†FVfVæFW"ææGW&R“°¢&W7VÇBç&tFW62æFVfVç6TUg3ÖG¶FVfVæFW"æWg5¶FVfVç6—fU×ÇÃÒG¶FãòçÇW2ÓÖFãòæÖ–çW2bfFãòçÇW3ÓÓÖFVfVç6—fSòr²s¦FãòçÇW2ÓÖFãòæÖ–çW2bfFãòæÖ–çW3ÓÓÖFVfVç6—fSòrÒs¢rwÒG·¶FVc¢tFVbrÇ7C¢u7BwÕ¶FVfVç6—fU×ÇÆFVfVç6—fWÖ°¢&W7VÇBç&tFW62æFVfVç6T&ö÷7CÖFWF–Ç2æFVfVæFW"æ&ö÷7G5¶FVfVç6—fU×ÇÃ°¢Ð¢ÆWB¶ô6†æ6S°¢&W7VÇBæ¶ö6†æ6SÒ‚“Óæ¶ô6†æ6RÇÂ†¶ô6†æ6S×öÄ6Æ4´ò‡&W7VÇBÆFWF–Ç2’“° ¢&W7VÇBç&V6ö–ÃÒ‚“Óâ‡·&V6ö–Ã¥¶FWF–Ç2ç&V6ö–Å³ÒÆFWF–Ç2ç&V6ö–Å³UÕÒÇFW‡C¦FWF–Ç2ç&V6ö–Å³UÓö‚G¶FWF–Ç2ç&V6ö–Å³×ÒÒG¶FWF–Ç2ç&V6ö–Å³U×Ò…&V6ö–Â–¢rwÒ“°¢&WGW&âFW67&–&W"æFV6÷&FR‡&W7VÇBÆFWF–Ç2Æ6öçFW‡B“°¢Ó°¢w&VBåõ÷öÅ6–×VÆF÷#×G'VS°¢G'—¶ç2æ6Æ7VÆFS×w&VC·Ö6F6‚†R—·Ð¢–b†ç2æ6Æ7VÆFRÓ×w&VB—·G'—´ö&¦V7BæFVf–æU&÷W'G’†ç2Âv6Æ7VÆFRrÇ·fÇVS§w&VBÆ6öæf–wW&&ÆS§G'VRÇw&—F&ÆS§G'VWÒ“·Ö6F6‚†R—·v–æF÷ræ6Æ3ÖæWr&÷‡’†ç2Ç¶vWC¢‡F&vWBÆ¶W’“Óæ¶W“ÓÓÒv6Æ7VÆFRs÷w&VC§F&vWE¶¶W•×Ò“·×Ð¢Ð¢gVæ7F–öâöÄ6Æ46÷”f÷&ÖDÆ—7B‚—°¢6öç7B6†V6¶&÷ƒÖFö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂÖ6Æ2Öf÷&ÖBÖÆ—7Br“¶–b†6†V6¶&÷‚—&WGW&â6†V6¶&÷‚æ6†V6¶VC°¢G'—·&WGW&âÆö6Å7F÷&vRævWD—FVÒ‚wöÂÖ6Æ2Öf÷&ÖBÖÆ—7Br’ÓÒvfÇ6Rs·Ö6F6‡·&WGW&âG'VS·Ð¢Ð¢gVæ7F–öâöÄ6Æ46÷'&V7Df–VÆE6–FR‚—°¢f÷"†6öç7BÖWF†öBöb²vWF÷6WEvVF†W"rÂvWF÷6WEFW'&–âuÒ—°¢6öç7B÷&–v–æÃ×v–æF÷u¶ÖWF†öEÓ¶–b‡G—Vöb÷&–v–æÂÓÒvgVæ7F–öâwÇÆ÷&–v–æÂåõ÷öÄf–VÆE6–FR–6öçF–çVS°¢6öç7Bw&VCÖgVæ7F–öâ†&–Æ—G’Æ–æFW‚Âââæ&w2—°¢òòæF—fRÖ—'&÷&VB6öçG&öÇ26â&WÆ’6–FRÓ†æFÆW"f÷"6–FRà¢òò6÷'&V7BöæÇ’âVæÖ&–wV÷W2&–Ö'’Ö&–Æ—G’÷6–FRÖ—6ÖF6‚à¢6öç7B÷vãÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7r²†–æFW‚³’²ræ&–Æ—G’r“òçfÇVS°¢6öç7B÷F†W#ÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7r²ƒ"Ö–æFW‚’²ræ&–Æ—G’r“òçfÇVS°¢–b‚6Æ4öÔ&–Æ—G”ÖöFR‚’bf÷vâÓÖ&–Æ—G’bf÷F†W#ÓÓÖ&–Æ—G’––æFWƒÓÖ–æFWƒ°¢&WGW&â÷&–v–æÂæ6ÆÂ‡F†—2Æ&–Æ—G’Æ–æFW‚Âââæ&w2“°¢Ó°¢w&VBåõ÷öÄf–VÆE6–FS×G'VS·v–æF÷u¶ÖWF†öEÓ×w&VC°¢Ð¢Ð¢gVæ7F–öâ–ç7FÆÅöÄ6Æ4W‡FVç6–öç2‚’°¢v–æF÷råõ÷öÄ6Æ4F–væ÷7F–73Ò‚“Óâ‡·&VG“¢öÄ6Æ4Væv–æRÆW'&÷#§öÄ6Æ4ÆöDW'&÷"ÆÖöFW3¦6Æ4öÔ÷&FW&VB‚—Ò“°¢ÆöEöÄ6Æ4Væv–æR‚“°¢ÆWBGFV×G3Ó°¢6öç7BF–ÖW#×6WD–çFW'fÂ‚‚“Óç°¢–b‚Fö7VÖVçBçVW'•6VÆV7F÷"‚rçöÂÖ6Æ2ÖöÒÖ6öçG&öÇ2r—ÇÂv–æF÷ræ6Æ3òæ6Æ7VÆFR—¶–b‚²¶GFV×G3ã#–6ÆV$–çFW'fÂ‡F–ÖW"“·&WGW&ã·Ð¢6ÆV$–çFW'fÂ‡F–ÖW"“°¢öÄ6Æ46÷'&V7Df–VÆE6–FR‚“°¢6öç7B7G–ÆSÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7G–ÆRr“·7G–ÆRçFW‡D6öçFVçCÖ ¤ÖVF–†Ö‚×v–GFƒ£ƒ‚—²æ7&VF—G7·FF–ær×F÷£Gƒ·FF–ærÖ&÷GFöÓ£‡ƒ·×Ð¢ò¢†–FFVâ–ç7G'V7F–öâ7ç2×W7Bæ÷Bv–FVâF†RFö7VÖVçBöâÖö&–ÆRâ¢ð§7âçf—7VÆÇ’Ö†–FFVç¶ÆVgC£·v–GFƒ£‡Ð¤ÖVF–†Ö‚×v–GFƒ£ƒ‚’Â‡ö–çFW#¦6ö'6R—°¢çöÂÖ6Æ2Ö÷F–öç2×6Æ÷G¶†V–v‡C¦WFò–×÷'FçC·Ð¢çöÂÖ6Æ2Ö÷F–öç7·÷6—F–öã§7FF–2–×÷'FçC¶F—7Æ“¦fÆW‚–×÷'FçC¶fÆW‚×w&§w&¶v£‡‚–×÷'FçC¶Ö‚×v–GFƒ£S·Ð¢çöÂÖ6Æ2Ö÷F–öç3æÆ&VÇ¶Ö–âÖ†V–v‡C£#Gƒ·FF–æs£'ƒ¶v£G‚–×÷'FçC¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷ƒ¶föçB×6—¦S£'ƒ·F÷V6‚Ö7F–öã¦Öæ—VÆF–öã¶7W'6÷#§ö–çFW#·Ð¢çöÂÖ6Æ2Ö÷F–öç2–çWE·G—SÖ6†V6¶&÷…×·v–GFƒ£7ƒ¶†V–v‡C£7ƒ¶fÆWƒ£7ƒ·Ð§Ð¢çöÂ×7FG2ÖÆ–÷WG¶F—7Æ“¦fÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶fÆW‚×w&§w&¶v£‡‡ÒçöÂ×7FG2ÖÆ–÷WBF&ÆW¶fÆWƒ£WF÷ÒçöÂ×7FG2ÖÆ–÷WBçöÂÖ6öÖ&–æVG¶fÆWƒ£“ƒ·v–GFƒ£“ƒ·v†—FR×76S§&RÖÆ–æWÐ¢çöÂÖ6Æ2ÖöÒÖ6öçG&öÇ7¶F—7Æ“¦&Æö6³¶Ö‚×v–GFƒ£S¶6ÆV#¦&÷Fƒ·FW‡BÖÆ–vã¦6VçFW'ÒçöÂÖ6Æ2ÖöÒ×&÷w¶F—7Æ“¦&Æö6²–×÷'FçC·v†—FR×76S¦æ÷w&·FW‡BÖÆ–vã¦6VçFW#¶Ö&v–ã£W‚WFò–×÷'FçGÒçöÂÖ6Æ2ÖöÒ×&÷rÆ&VÂæ'Fç·v†—FR×76S¦æ÷w&·fW'F–6ÂÖÆ–vã¦Ö–FFÆS¶Æ–æRÖ†V–v‡C¦æ÷&ÖÃ¶&÷‚×6—¦–æs¦6öçFVçBÖ&÷‡ÒçöÂÖöÒÖF—6&ÆVG¶÷6—G“¢ã3S¶7W'6÷#¦æ÷BÖÆÆ÷vVB–×÷'FçGÐ¢æf–VÆBÖ–æfòF&ÆRæf–VÆBFG·fW'F–6ÂÖÆ–vã§F÷ÒçöÂÖVffV7B×G—W¶F—7Æ“¦&Æö6³·v–GFƒ¦WFò–×÷'FçC¶Ö–â×v–GFƒ£–×÷'FçC¶Ö‚×v–GFƒ£S¶Ö&v–ã£7‚·FW‡BÖÆ–vã¦–æ†W&—C¶6ÆV#¦&÷F‡ÒçöÂÖVffV7B×G—RçöÂÖ–æÆ–æR×G—W¶F—7Æ“¦–æÆ–æRÖ&Æö6³¶6ÆV#¦æöæS¶Ö&v–ã£Gƒ·fW'F–6ÂÖÆ–vã¦Ö–FFÆWÒçöÂÖVffV7B×G—R6VÆV7G·v–GFƒ£bã&VÒ–×÷'FçC¶Ö‚×v–GFƒ£bã&VÒ–×÷'FçC¶†V–v‡C¦WFò–×÷'FçC¶föçB×6—¦S£‚–×÷'FçC¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‡Ð¢çöÂÖVffV7B×G—U¶†–FFVåÒÂçöÂÖ6öÖ&–æVE¶†–FFVåÒÂçöÂ×6†&VBÖ—FV×5¶†–FFVåÒÂçöÂÖ6Æ2ÖöÒÖf–VÆG2¶†–FFVå×¶F—7Æ“¦æöæR–×÷'FçGÒçöÂÖ6öÖ&–æVG¶F—7Æ“¦&Æö6³¶Ö‚×v–GFƒ£S¶föçB×6—¦S£'ƒ·FF–æs£G‚Ð¢çöÂ×6†&VBÖ—FV×7¶F—7Æ“¦&Æö6²–×÷'FçC¶6ÆV#¦&÷Fƒ·v–GFƒ£R–×÷'FçC¶Ö‚×v–GFƒ£S¶Ö&v–ã£G‚¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‡ÒçöÂ×6†&VBÖ—FV×3æÆ&VÂÂçöÂÖ6Æ2ÖöÒÖf–VÆG2æ–æfòÖw&÷WæÆ&VÇ¶F—7Æ“¦–æÆ–æRÖ&Æö6³¶fÆöC¦æöæS·v–GFƒ§f"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ’–×÷'FçC¶Ö‚×v–GFƒ§f"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ“·fW'F–6ÂÖÆ–vã¦Ö–FFÆWÒçöÂ×6†&VBÖ—FV×3ç6VÆV7BÂçöÂÖ6Æ2ÖöÒÖf–VÆG26VÆV7G·v–GFƒ§f"‚Ò×öÂ×6VÆV7B×v–GF‚ÃSG‚’–×÷'FçC¶Ö‚×v–GFƒ¦6Æ2ƒRÒf"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ’ÒW‚’–×÷'FçC¶Ö–â×v–GFƒ£‚–×÷'FçC¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷ƒ¶föçB×6—¦S£ƒ¶†V–v‡C¦WF÷ÒçöÂ×6†&VBÖ—FV×2çöÂÖöÒÖ6†—7·v–GFƒ¦WFò–×÷'FçC¶Ö‚×v–GFƒ¦6Æ2ƒRÒf"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ’ÒG‚“¶F—7Æ“¦fÆWƒ¶fÆW‚×w&§w&¶v£Gƒ¶Ö&v–ã£G‚6Æ2‡f"‚Ò×öÂÖÆ&VÂ×v–GF‚ÃVVÒ’²G‚—ÒçöÂÖöÒÖ6†—2æ'Fç·v–GFƒ¦WFó¶Ö&v–ã£·v†—FR×76S¦æ÷w&¶föçB×6—¦S£‡Ð¢çöÂÖ6Æ2ÖöÒÖf–VÆG7¶Ö‚×v–GFƒ£S¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‡ÒçöÂÖ6Æ2ÖöÒÖf–VÆG2æ–æfòÖw&÷W¶F—7Æ“¦&Æö6³·v–GFƒ£S¶Ö&v–ã£'‚·FW‡BÖÆ–vã¦ÆVgGÒçöÂÖ6Æ2ÖöÒÖf–VÆG2çöÂÖöÒ×6Æ÷BÖÆ&VÂ6VÆV7G¶Ö–â×v–GFƒ£–×÷'FçC·v–GFƒ£s‚–×÷'FçGÒçöÂÖöÒ×6†&VBÖw&÷W¶Ö‚×v–GFƒ£S¶&÷‚×6—¦–æs¦&÷&FW"Ö&÷‡Ð¦¶Fö7VÖVçBæ†VBæVæB‡7G–ÆR“°¢gVæ7F–öâG—T6öçG&öÂ†æ6†÷"Æ¶W’ÆÆ&VÂÆ6öçG&öÃÒrr—°¢–b‚æ6†÷"—&WGW&ã¶6öç7Bw&ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7âr“·w&æ6Æ74æÖSÒwöÂÖVffV7B×G—Rr²†¶W’æVæG5v—F‚‚r×7FGW2r“òröÂÖ–æÆ–æR×G—Rs¢rr“·w&æFF6WBæ6öçG&öÃÖ6öçG&öÃ·w&ç7G–ÆRçFW‡DÆ–vãÖæ6†÷"æ6Æ74Æ—7Bæ6öçF–ç2‚w&–v‡Br“òw&–v‡Bs¦æ6†÷"æ6Æ74Æ—7Bæ6öçF–ç2‚vÆVgBr“òvÆVgBs¢v6VçFW"s°¢6öç7B6VÆV7CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w6VÆV7Br“·6VÆV7BæFF6WBçöÄVffV7EG—SÖ¶W“·6VÆV7Bç6WDGG&–'WFR‚v&–ÖÆ&VÂrÆÆ&VÂ²r6÷W&6RG—Rr“·6VÆV7BçF—FÆSÖÆ&VÂ²r6÷W&6RG—Rs·6VÆV7BæVæB†æWr÷F–öâ‚tWFòrÂrr’“¶f÷"†6öç7BG—RöböÄ6Æ5G—W2—6VÆV7BæVæB†æWr÷F–öâ‡G—RÇG—R’“·w&æVæB‡6VÆV7B“¶æ6†÷"ægFW"‡w&“°¢Ð¢f÷"†6öç7B6–FRöb²wrÂw"uÒ—°¢6öç7Bf÷&ÓÖFö7VÖVçBçVW'•6VÆV7F÷"‚r2r·6–FR’Ç7Vff—ƒ×6–FSÓÓÒwsòtÂs¢u"s¶–b‚f÷&Ò–6öçF–çVS°¢6öç7B7FG3Öf÷&ÒçVW'•6VÆV7F÷"‚wF&ÆRr“¶6öç7B7VÖÖ'“ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v÷WGWBr“·7VÖÖ'’æ–CÒwöÂÖ6öÖ&–æVBÒr·6–FS·7VÖÖ'’æ6Æ74æÖSÒwöÂÖ6öÖ&–æVBs·7VÖÖ'’çF—FÆSÒu7V×2öb6Æ7VÆFVB7FG2æB7FvW2â6FVv÷'’×7V6–f–2ÖöF–f–W'2Ç’GW&–ærFÖvR6Æ7VÆF–öââs¶–b‡7FG2—¶6öç7BÆ–÷WCÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“¶Æ–÷WBæ6Æ74æÖSÒwöÂ×7FG2ÖÆ–÷WBs·7FG2æ&Vf÷&R†Æ–÷WB“¶Æ–÷WBæVæB‡7FG2Ç7VÖÖ'’“·Ð¢G—T6öçG&öÂ†f÷&ÒçVW'•6VÆV7F÷"‚rç7FGW2r’Ç6–FR²r×7FGW2rÂu7FGW2r“° ¢6öç7B—FV×3ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“¶—FV×2æ–CÒwöÂÖ—FV×2Òr·6–FS¶—FV×2æ6Æ74æÖSÒwöÂ×6†&VBÖ—FV×2s¶6öç7B6F–öãÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“¶6F–öâçFW‡D6öçFVçCÒu6†&VBs¶6F–öâçF—FÆSÒu6†&VBFVÒ—FV×2s¶6F–öâæ‡FÖÄf÷#ÒwöÂÖ—FVÒÖ6†ö–6RÒr·6–FS¶—FV×2æVæB†6F–öâÆFö7VÖVçBæ7&VFUFW‡DæöFR‚rr’“¶6öç7B–çWCÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w6VÆV7Br“¶–çWBæ–CÒwöÂÖ—FVÒÖ6†ö–6RÒr·6–FS¶–çWBæVæB†æWr÷F–öâ‚r†FB—FVÒ’rÂrr’ÆæWr÷F–öâ‚tWfW'—F†–ærrÂtWfW'—F†–ærr’ÆæWr÷F–öâ‚t6ÆV"ÆÂrÂt6ÆV"ÆÂr’“¶–çWBç6WDGG&–'WFR‚v&–ÖÆ&VÂrÇ6–FR²r6†&VB—FV×2r“¶—FV×2æVæB†–çWB“°¢6öç7B6†—3ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7âr“¶6†—2æ6Æ74æÖSÒwöÂÖöÒÖ6†—2s¶—FV×2æVæB†6†—2“¶—FV×2æFF6WBæ—FV×3ÒuµÒs°¢6öç7B&VæFW$—FV×3Ò‚“Óç¶6†—2ç&WÆ6T6†–ÆG&Vâ‚“¶f÷"†6öç7BæÖRöb¥4ôâç'6R†—FV×2æFF6WBæ—FV×2’—¶6öç7B'WGFöãÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“¶'WGFöâçG—SÒv'WGFöâs¶'WGFöâæ6Æ74æÖSÒv'Fâs¶'WGFöâçFW‡D6öçFVçCÖæÖR²r9rs¶'WGFöâçF—FÆSÒu&VÖ÷fRr¶æÖS¶'WGFöâæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÂ‚“Óç¶—FV×2æFF6WBæ—FV×3Ô¥4ôâç7G&–æv–g’„¥4ôâç'6R†—FV×2æFF6WBæ—FV×2’æf–ÇFW"‡ƒÓç‚ÓÖæÖR’“·&VæFW$—FV×2‚“·öÄ6Æ5&Vg&W6‚‚“·Ò“¶6†—2æVæB†'WGFöâ“·×Ó°¢–çWBæFDWfVçDÆ—7FVæW"‚v6†ævRrÂ‚“Óç¶–b†–çWBçfÇVSÓÓÒt6ÆV"ÆÂr—¶—FV×2æFF6WBæ—FV×3ÒuµÒs¶–çWBçfÇVSÒrs·&VæFW$—FV×2‚“·öÄ6Æ5&Vg&W6‚‚“·&WGW&ã·Ö6öç7BG—VCÖ–çWBçfÇVSÓÓÒtWfW'—F†–ærs÷öÄ6Æ4WfW'—F†–ær‚v—FV×2r“¦–çWBçfÇVRç7Æ—B‚rÂr’æÖ‡ƒÓç‚çG&–Ò‚’’æf–ÇFW"„&ööÆVâ“¶–b‚öÄ6Æ4Væv–æRÇÂG—VBç6öÖR‡ƒÓâöÄ6Æ4Væv–æRæFW‚æ—FV×2ævWB‡‚’æW†—7G2’—¶–çWBç6WD7W7FöÕfÆ–F—G’‚t6†ö÷6RfÆ–B—FVÒæÖW2âr“·&WGW&ã·Ö–çWBç6WD7W7FöÕfÆ–F—G’‚rr“¶—FV×2æFF6WBæ—FV×3Ô¥4ôâç7G&–æv–g’…²ââææWr6WB…²ââä¥4ôâç'6R†—FV×2æFF6WBæ—FV×2’ÂââçG—VBæÖ‡ƒÓçöÄ6Æ4Væv–æRæFW‚æ—FV×2ævWB‡‚’ææÖR•Ò•Ò“¶–çWBçfÇVSÒrs·&VæFW$—FV×2‚“·Ò“°¢f÷&ÒçVW'•6VÆV7F÷"‚ræ—FVÒr“òæ6Æ÷6W7B‚ræ–æfòÖw&÷Wr“òægFW"†—FV×2“°¢f÷"†6öç7B·6VÆV7F÷"Æ¶W•Òöbµ²w7"rÂw7FVÇF‡&ö6²uÒÅ²w7–¶W2rÂw7–¶W2uÒÅ²vÆVV6…6VVBrÂvÆVV6‡6VVBuÒÅ²w6ÇD7W&RrÂw6ÇF7W&RuÒÅ²væ–v‡FÖ&RrÂvæ–v‡FÖ&RuÒÅ²w7FVVÇ7W&vRrÂvvÖ‡7FVVÇ7W&vRuÒÅ²wf–æVÆ6‚rÂvvÖ‡f–æVÆ6‚uÒÅ²wv–ÆFf—&RrÂvvÖ‡v–ÆFf—&RuÒÅ²v6ææöæFRrÂvvÖ†6ææöæFRuÒÅ²wföÆ6Æ—F‚rÂvvÖ‡föÆ6Æ—F‚uÕÒ—°¢6öç7BæF—fSÖFö7VÖVçBçVW'•6VÆV7F÷"‚r2r·6VÆV7F÷"·7Vff—‚²‡6VÆV7F÷#ÓÓÒw7–¶W2sòss¢rr’“·G—T6öçG&öÂ†æF—fSòç&VçDVÆVÖVçBÇ6–FR²rÒr¶¶W’Â‡·7FVÇF‡&ö6³¢u&ö6·2rÇ7–¶W3¢u7–¶W2rÆÆVV6‡6VVC¢u6VVBrÇ6ÇF7W&S¢u6ÇB7W&RrÆæ–v‡FÖ&S¢tæ–v‡FÖ&RwÒ•¶¶W•ÒÇÂ¶W’ÆæF—fSòr2r¶æF—fRæ–C¢rr“°¢Ð¢Ð¢G—T6öçG&öÂ†Fö7VÖVçBçVW'•6VÆV7F÷"‚u¶&–ÖÆ&VÆÆVF'“Ò'6VÆV7EvVF†W$–ç7G'V7F–öâ%Òr’ÂwvVF†W"rÂuvVF†W"r“°¢G—T6öçG&öÂ†Fö7VÖVçBçVW'•6VÆV7F÷"‚u¶&–ÖÆ&VÆÆVF'“Ò'6VÆV7EFW'&–ä–ç7G'V7F–öâ%Òr’ÂwFW'&–ârÂuFW'&–âr“° ¢6öç7B7&VFS×v–æF÷ræ7&VFUö¶VÖöã·v–æF÷ræ7&VFUö¶VÖöãÖgVæ7F–öâ†–æfòÂââæ&w2—°¢6öç7BÖ7&VFRæ6ÆÂ‡F†—2Æ–æfòÂââæ&w2“¶–b‡G—Vöb–æfóÓÓÒw7G&–ærr—&WGW&â°¢6öç7Bf÷&Ó×v–æF÷râB†–æfò’Ç6–FSÖf÷&ÒæGG"‚v–Br“·åõ÷öÅ6–FS×6–FS·åõ÷öÄVçG'”&–Æ—F–W3Ôö&¦V7Bæg&öÔVçG&–W2…²ââæFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚r7öÂÖVçG'’Òr·6–FR²r–çWE¶FF×öÂÖVçG'’Ö&–Æ—G•Òr•ÒæÖ†VÃÓå¶VÂæFF6WBçöÄVçG'”&–Æ—G’ÆVÂæ6†V6¶VEÒ’“°¢åõ÷öÅFW&G—SÖf÷&Òæf–æB‚rçFW&×G—Rr’çfÂ‚—ÇÆf÷&Òæf–æB‚rçFW&G—Rr’çfÂ‚—ÇÆf÷&Òæf–æB‚rçFW&×G—R×6VÆV7F÷"r’çfÂ‚“·åõ÷öÄ—FV×3×öÄ6Æ56†&VD—FV×2‡6–FR“·åõ÷öÄf÷&ÕG&6SÖf÷&ÒæFF‚wöÄöÔf÷&ÕG&6Rr—ÇÅµÓ·åõ÷öÄ&6U7FG3Ôö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2‡¶‡¢v‡rÆF³¢vBrÆFVc¢vFbrÇ7¢w6rÇ7C¢w6BrÇ7S¢w7wÒ’æÖ‚…·7FBÆ6Ç5Ò“Óå·7FBÄçVÖ&W"†f÷&Òæf–æB‚râr¶6Ç2²ræ&6Rr’çfÂ‚’•Ò’“°¢åõ÷öÄ7&÷73Ö6Æ4öÔ†2‚v7&÷76WföÇWF–öâr“öFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒÖ7&÷72Òr·6–FR“òçfÇVS¢rs°¢–b‡öÄ6Æ4Væv–æR—°¢6öç7BF–ÖVç6–öç3ÖÖöF–f–VDF–ÖVç6–öç2‡v–æF÷rç6†÷VÆEW6TÖäÓõ´ÔôBäÔ•…ôäEôÔTtÓ¥µÒÇöÄ6Æ4Væv–æRæFW‚Ç·7V6–W3§ææÖRÆ—FVÓ§æ—FV×Ò“°¢–b‡åõ÷öÄ7&÷72—·G'—°¢6öç7B7&÷73×öÄ6Æ4Væv–æRæ7&÷74WföÇWF–öâ‡ææÖRÇåõ÷öÄ7&÷72“°¢F–ÖVç6–öç2çvV–v‡F¶sÔÖF‚æÖ‚‚ãÆF–ÖVç6–öç2çvV–v‡F¶r¶7&÷72çvV–v‡F¶r×öÄ6Æ4Væv–æRæFW‚ç7V6–W2ævWB‡ææÖR’çvV–v‡F¶r“¶F–ÖVç6–öç2çvV–v‡F†sÔÖF‚ç&÷VæB†F–ÖVç6–öç2çvV–v‡F¶r£“¶F–ÖVç6–öç2çvV–v‡F¶sÖF–ÖVç6–öç2çvV–v‡F†ró°¢ç7V6–W3×²ââçç7V6–W2ÆæfS¦fÇ6RÆWf÷3¥µ×Ó°¢Ö6F6‚†R—·åõ÷öÄ7&÷73Òrs·×Ð¢ç7V6–W3×²ââçç7V6–W2ÂââæF–ÖVç6–öç7Ó·çvV–v‡F¶sÖF–ÖVç6–öç2çvV–v‡F¶s°¢Ð¢&WGW&â°¢Ó° ¢6öç7B7FGW3ÖFö7VÖVçBçVW'•6VÆV7F÷"‚rçöÂÖ6Æ2ÖöÒ×7FGW2r“°¢6öç7BgFW#ÕµÓ¶f÷"†ÆWBS×7FGW3òææW‡DVÆVÖVçE6–&Æ–æs¶S¶SÖRææW‡DVÆVÖVçE6–&Æ–ær—¶–b†RçFtæÖSÓÓÒt…"r–gFW"çW6‚†R“¶VÇ6R–b†RçVW'•6VÆV7F÷"‚v–çWE¶æÖSÒ'vVF†W"%Òr’–'&V³·Ð¢f÷"†6öç7BW‡G&öbgFW"ç6Æ–6Rƒ’–W‡G&ç&VÖ÷fR‚“°¢öÄ6Æ5w&‡v–æF÷ræ6Æ2“°¢öÄ6Æ5&W6W'fU&W7VÇE6VÆV7F–öâ‚“°¢ÆWBVWVVCÖfÇ6S°¢6öç7BWFFSÒ‚“Óç¶–b‡VWVVB—&WGW&ã·VWVVC×G'VS·v–æF÷rç6WEF–ÖV÷WB‚‚“Óç·VWVVCÖfÇ6S·öÄ6Æ4FV6÷&FR‚“·öÄ6Æ5&Vg&W6‚‚“·&WVW7Dæ–ÖF–öäg&ÖR‡öÄ6Æ5÷6—F–öä÷F–öç2“·ÒÃ“·Ó°¢òò&W7VÇB&F–÷2VÖ—B6†ævRgFW"V6‚6Æ7VÆF–öââö'6W'fRVF—F&ÆR–çWG0¢òòöæÇ’Â÷"÷W"&V6Æ7VÆF–öâ66†VGVÆW2—G6VÆbf÷&WfW"F‡&÷Vv‚F†÷6R&F–÷2à¢v–æF÷râB†Fö7VÖVçB’æöâ‚v6†ævRçöÄ6Æ4Æ–÷WBrÂr7–çWBÂ76VÆV7BÂ7"–çWBÂ7"6VÆV7BÂæf–VÆBÖ–æfò–çWBÂæf–VÆBÖ–æfò6VÆV7BÂævVârÇWFFR“°¢v–æF÷ræFDWfVçDÆ—7FVæW"‚w&W6—¦RrÇöÄ6Æ4f—D'WGFöç2“°¢v–æF÷rçf—7VÅf–Ww÷'CòæFDWfVçDÆ—7FVæW"‚w&W6—¦RrÇöÄ6Æ5÷6—F–öä÷F–öç2“°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6†ævRrÆWfVçCÓç¶–b†WfVçBçF&vWBæÖF6†W2‚r6F÷V&ÆW2Öf÷&ÖBÂ76–ævÆW2Öf÷&ÖBr’—¶–b†Fö7VÖVçBçVW'•6VÆV7F÷"‚r6F÷V&ÆW2Öf÷&ÖBr“òæ6†V6¶VB—¶6Æ4öÔÖöFW2æFVÆWFR‚w6†&–æv—66&–ærr“¶6öç7B6†&VCÖFö7VÖVçBçVW'•6VÆV7F÷"‚r7öÂÖöÒ×6†&–æv—66&–ærr“¶–b‡6†&VB—6†&VBæ6†V6¶VCÖfÇ6S·×WFFR‚“·Ö–b†WfVçBçF&vWBæÖF6†W2‚rævVâr’—¶f÷"†6öç7BÖöFRöb²ââæ6Æ4öÔÖöFW5Ò––b‡öÄ6Æ4Gfæ6VBæ†2†ÖöFR’–6Æ4öÔÖöFW2æFVÆWFR†ÖöFR“¶f÷"†6öç7B–çWBöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2ÖöÒr’––çWBæ6†V6¶VCÖ6Æ4öÔÖöFW2æ†2†–çWBçfÇVR“·WFFR‚“·Ö–b†WfVçBçF&vWBæ6Æ÷6W7B‚rçöÂ×6†&VBÖ—FV×2ÂçöÂÖVffV7B×G—RÂçöÂÖ6Æ2ÖöÒÖ6öçG&öÇ2r—ÇÆWfVçBçF&vWBæ6Æ÷6W7B‚r7Â7"r’—v–æF÷rç6WEF–ÖV÷WB‡WFFRÃ“·Ò“°¢6öç7Bf÷&ÖDÆ—7CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“°¢f÷&ÖDÆ—7Bæ6Æ74æÖSÒwöÂÖf÷&ÖBÖÆ—7Bs°¢f÷&ÖDÆ—7Bç7G–ÆRæ775FW‡CÒvF—7Æ“¦–æÆ–æRÖfÆWƒ¶Æ–vâÖ—FV×3¦6VçFW#¶§W7F–g’×6VÆc§7F'C¶v£Wƒ·v–GFƒ¦Ö‚Ö6öçFVçC¶Ö&v–ã£¶föçB×vV–v‡C¦æ÷&ÖÃ·v†—FR×76S¦æ÷w&·ö–çFW"ÖWfVçG3¦WFòs°¢6öç7Bf÷&ÖD6†V6¶&÷ƒÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“¶f÷&ÖD6†V6¶&÷‚çG—SÒv6†V6¶&÷‚s¶f÷&ÖD6†V6¶&÷‚æ–CÒwöÂÖ6Æ2Öf÷&ÖBÖÆ—7Bs¶f÷&ÖD6†V6¶&÷‚æ6†V6¶VC×öÄ6Æ46÷”f÷&ÖDÆ—7B‚“¶f÷&ÖD6†V6¶&÷‚ç7G–ÆRæÖ&v–ãÒss°¢f÷&ÖD6†V6¶&÷‚æFDWfVçDÆ—7FVæW"‚v6†ævRrÂ‚“Óç·G'—¶Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ6Æ2Öf÷&ÖBÖÆ—7BrÅ7G&–ær†f÷&ÖD6†V6¶&÷‚æ6†V6¶VB’“·Ö6F6‡·×Ò“°¢f÷&ÖDÆ—7BæVæB†f÷&ÖD6†V6¶&÷‚ÆFö7VÖVçBæ7&VFUFW‡DæöFR‚r6†÷rf÷&ÖBr’“°¢6öç7B&W7VÇG3ÖFö7VÖVçBçVW'•6VÆV7F÷"‚ræÖ÷fR×&W7VÇBÖw&÷Wr“°¢6öç7B÷F–öç56Æ÷CÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br’Æ÷F–öç3ÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vF—br“°¢÷F–öç56Æ÷Bæ6Æ74æÖSÒwöÂÖ6Æ2Ö÷F–öç2×6Æ÷Bs°¢÷F–öç56Æ÷Bç7G–ÆRæ775FW‡CÒw÷6—F–öã§&VÆF—fS¶†V–v‡C£·v–GFƒ¦Ö–âƒRÆ6Æ2ƒgrÒ3'‚’“·ö–çFW"ÖWfVçG3¦æöæRs°¢÷F–öç2æ6Æ74æÖSÒwöÂÖ6Æ2Ö÷F–öç2s°¢÷F–öç2ç7G–ÆRæ775FW‡CÒw÷6—F–öã¦'6öÇWFS·&–v‡C£·F÷£¶F—7Æ“¦w&–C¶v£'ƒ·v–GFƒ¦Ö‚Ö6öçFVçC·ö–çFW"ÖWfVçG3¦æöæRs°¢÷F–öç56Æ÷BæVæB†÷F–öç2“¶÷F–öç2æVæB†f÷&ÖDÆ—7B“°¢–b‡&W7VÇG2—&W7VÇG2æ&Vf÷&R†÷F–öç56Æ÷B“°¢VÇ6RFö7VÖVçBçVW'•6VÆV7F÷"‚r6Ö–å&W7VÇBr“òæ&Vf÷&R†÷F–öç56Æ÷B“°¢6öç7B6†×–öç4Æ&VÃÖFö7VÖVçBæ7&VFTVÆVÖVçB‚vÆ&VÂr“°¢6†×–öç4Æ&VÂæ6Æ74æÖSÒwöÂÖ6†×–öç2ÖÖöFRs°¢6†×–öç4Æ&VÂç7G–ÆRæ775FW‡CÖf÷&ÖDÆ—7Bç7G–ÆRæ775FW‡C°¢6öç7B6†×–öç46†V6¶&÷ƒÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v–çWBr“°¢6†×–öç46†V6¶&÷‚çG—SÒv6†V6¶&÷‚s¶6†×–öç46†V6¶&÷‚æ–CÒwöÂÖ6Æ2Ö6†×–öç2s¶6†×–öç46†V6¶&÷‚ç7G–ÆRæÖ&v–ãÒss°¢G'—¶6†×–öç46†V6¶&÷‚æ6†V6¶VCÖÆö6Å7F÷&vRævWD—FVÒ‚wöÂÖ6Æ2Ö6†×–öç2r“ÓÓÒwG'VRs·Ö6F6‡·Ð¢6†×–öç46†V6¶&÷‚æFDWfVçDÆ—7FVæW"‚v6†ævRrÂ‚“Óç°¢G'—¶Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ6Æ2Ö6†×–öç2rÅ7G&–ær†6†×–öç46†V6¶&÷‚æ6†V6¶VB’“·Ö6F6‡·Ð¢öÄ6Æ4–ç7FÆÅ7‚“°¢6öç7BÆWfVÃÖFö7VÖVçBçVW'•6VÆV7F÷"‚v–çWE¶æÖSÖFVfVÇDÆWfVÅÕ·fÇVSÒ"r²†6†×–öç46†V6¶&÷‚æ6†V6¶VCóS£’²r%Òr“¶–b†ÆWfVÂ—¶ÆWfVÂæ6†V6¶VC×G'VS·v–æF÷râB†ÆWfVÂ’çG&–vvW"‚v6†ævRr“·Ð¢f÷"†6öç7B6–FRöb²r7rÂr7"uÒ—·v–æF÷ræ6Æ4…òâ‡v–æF÷râB‡6–FR’“·v–æF÷ræ6Æ57FG3òâ‡v–æF÷râB‡6–FR’“·v–æF÷rçF÷FÄUg3òâ‡v–æF÷râB‡6–FR’“·Ð¢öÄ6Æ57–æ57‚“·öÄ6Æ466†Ræ6ÆV"‚“·WFFR‚“°¢Ò“°¢6†×–öç4Æ&VÂæVæB†6†×–öç46†V6¶&÷‚ÆFö7VÖVçBæ7&VFUFW‡DæöFR‚r6†×–öç2r’“°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6†ævRrÆWfVçCÓç¶–b†WfVçBçF&vWBæÖF6†W2‚rævVâr’—¶6†×–öç46†V6¶&÷‚æF—6&ÆVCÖ6Æ4öÔvVäçVÖ&W"‚’ÓÓ“·×Ò“°¢6†×–öç46†V6¶&÷‚æF—6&ÆVCÖ6Æ4öÔvVäçVÖ&W"‚’ÓÓ“°¢÷F–öç2æVæB†6†×–öç4Æ&VÂ“°¢–b†6†×–öç46†V6¶&÷‚æ6†V6¶VB–6†×–öç46†V6¶&÷‚æF—7F6„WfVçB†æWrWfVçB‚v6†ævRr’“°¢òò¶VWF†Röâ×vR&W7VÇBVæ6ÇWGFW&VC²FB7F—fRÖöG2öæÇ’FòW‡÷'G2à¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÆWfVçCÓç°¢–b‚WfVçBçF&vWBæ6Æ÷6W7B‚r6Ö–å&W7VÇBr’—&WGW&ã°¢6öç7B–CÖFö7VÖVçBçVW'•6VÆV7F÷"‚rç&W7VÇBÖÖ÷fS¦6†V6¶VBr“òæ–C°¢–b‚–B—&WGW&ã°¢6öç7B&W7VÇC×v–æF÷ræFÖvU&W7VÇG3òå¶–Bæ–æ6ÇVFW2‚tÂr“ó£Óòå´çVÖ&W"†–BæB‚Ó’’ÓÓ°¢–b‚&W7VÇCòçöÄ6÷”FW62—&WGW&ã°¢WfVçBç&WfVçDFVfVÇB‚“¶WfVçBç7F÷–ÖÖVF–FU&÷vF–öâ‚“°¢6öç7BFW‡CÖFö7VÖVçBævWDVÆVÖVçD'”–B‚vÖ–å&W7VÇBr’çFW‡D6öçFVçC°¢6öç7B7Vff—ƒ×öÄ6Æ46÷”f÷&ÖDÆ—7B‚“ò‡&W7VÇBçöÄÖöE7Vff—‡ÇÂrr“¢rs°¢æf–vF÷"æ6Æ—&ö&Bçw&—FUFW‡B‡FW‡B·7Vff—‚’çF†Vâ‚‚“Óç°¢6öç7BF—ÖFö7VÖVçBævWDVÆVÖVçD'”–B‚wFööÇF—FW‡Br“¶–b‡F——·F—ç7G–ÆRçf—6–&–Æ—G“Òwf—6–&ÆRs·6WEF–ÖV÷WB‚‚“ÓçF—ç7G–ÆRçf—6–&–Æ—G“Òv†–FFVârÃS“·Ð¢Ò’æ6F6‚‚‚“Óç·Ò“°¢ÒÇG'VR“°¢6öç7BVæv–æU&VG“Ò‚“Óç°¢f÷"†6öç7B6VÆV7BöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂ×6†&VBÖ—FV×26VÆV7Br’–f÷"†6öç7B—FVÒöb²ââçöÄ6Æ4Væv–æRæFW‚æ—FV×2æÆÂ‚•Òç6÷'B‚†Æ"“ÓæææÖRæÆö6ÆT6ö×&R†"ææÖR’’—6VÆV7BæVæB†æWr÷F–öâ†—FVÒææÖRÆ—FVÒææÖR’“°¢6öç7B7V6–W3×öÄ6Æ4Væv–æRæFW‚ç7V6–W2æÆÂ‚’æf–ÇFW"‡7Óç7æW†—7G2bg7ævVãÃÓ’bg7æ—4æöç7FæF&BÓÒtgWGW&Rr’ç6÷'B‚†Æ"“ÓæææÖRæÆö6ÆT6ö×&R†"ææÖR’“°¢f÷"†6öç7B6VÆV7BöbFö7VÖVçBçVW'•6VÆV7F÷$ÆÂ‚rçöÂÖ6Æ2ÖöÒ×6÷W&6Rr’—¶6öç7BfÇVS×6VÆV7BçfÇVS·6VÆV7Bç&WÆ6T6†–ÆG&Vâ†æWr÷F–öâ‚r†æöæR’rÂrr’“¶f÷"†6öç7B7öb7V6–W2––b‚7æ&GFÆTöæÇ—ÇÇ6VÆV7Bæ–Bç7F'G5v—F‚‚wöÂÖöÒÖvöBÒr’—6VÆV7BæVæB†æWr÷F–öâ‡7ææÖRÇ7ææÖR’“·6VÆV7BçfÇVS×fÇVS¶FVÆWFR6VÆV7BæFF6WBçöÄ&6S·Ð ¢òò&Vg&W6‚7V6–W2Æöö·W2æB&W7F÷&Rg&W6†Ç’7W÷'FVB&RÔWföÇWF–öâf÷&×2à¢f÷"†6öç7B6–FRöb²r7rÂr7"uÒ—¶6öç7Bc×v–æF÷râB‡6–FR“¶bç&VÖ÷fTFF‚wöÄöÔf÷&Ô¶W’r“·7–æ46Æ4öÔf÷&Ò†bÇ¶f÷&6S§G'VWÒ“·Ð¢WFFR‚“°¢Ó°¢Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚wöÂÖ6Æ2ÖVæv–æR×&VG’rÆVæv–æU&VG’“°¢–b‡öÄ6Æ4Væv–æR–Væv–æU&VG’‚“¶VÇ6RWFFR‚“°¢ÒÃ#S“°¢Ð ¢ò¢ôÅô4Ä5ôU…DTå4”ôå5ôTäB¢ð¢òòVF—F÷"6öç6WVVæ6W2öb6†ÆÆVævR'VÆW2â¶VWF†RgVÆÂ'VÆR7G&–ærf÷ ¢òòfÆ–FF–öã²öæÇ’6–×Æ–g’6öçG&öÇ2v†VâF†RW&Ö—GFVB6†ö–6R—26W'F–âà¢gVæ7F–öâ6FVv÷'”&ææVB†&ç2Æ¶–æBÆ–B—°¢6öç7BVæ&ç3Ö&ç3òå·¶—FV×3¢wVæ&ææVD—FV×2rÆ&–Æ—F–W3¢wVæ&ææVD&–Æ—F–W2rÆÖ÷fW3¢wVæ&ææVDÖ÷fW2rÇ7V6–W3¢wVæ&ææVBwÕ¶¶–æEÕÓ°¢–b‡Væ&ç3òæ†2†–B’—&WGW&âfÇ6S°¢&WGW&â&ç3òå¶¶–æEÓòæ†2†–B—ÇÂ&ç3òçFw3òæ†2‚vÆÂr²‡·7V6–W3¢wö¶VÖöâwÕ¶¶–æE×ÇÆ¶–æB’“°¢Ð¢6öç7B6†ÆÆVævTVF—F÷%&öf–ÆW3ÖæWrÖ‚“°¢gVæ7F–öâVF—F÷%'VÆU&öf–ÆR†f÷&ÖBÆ&ç2—°¢6öç7B–×Æ–6—CÖ&wVÖVçG2æÆVæwFƒÃ"Æ¶W“Õ7G&–ær†f÷&ÖGÇÂrr’Ææ÷sÔFFRææ÷r‚“°¢òòW‡Æ–6—B&öf–ÆW2&R&WVW7FVB'’Öç’&÷w2–âF†R6ÖR&VæFW"à¢òò&WW6RöæÇ’v—F†–âF†B7–æ6‡&öæ÷W272æBf÷"F†R6ÖR&âö&¦V7Bà¢6öç7B72Ò6V&6…746öçFW‡Bbb‡6V&6…746öçFW‡BæVF—F÷%&öf–ÆW2ÇÃÒæWrÖ‚’“°¢6öç7B–çWD&ç2Ò&ç3°¢6öç7B†—BÒ–×Æ–6—Bbb73òævWB†¶W’“°¢–b††—Bbb†—Bæ–çWD&ç2ÓÓÒ–çWD&ç2’&WGW&â†—Bç&öf–ÆS°¢–b†–×Æ–6—B—¶6öç7B†—CÖ6†ÆÆVævTVF—F÷%&öf–ÆW2ævWB†¶W’“¶–b††—Bbfæ÷rÖ†—BçF–ÖSÃ#S—&WGW&â†—Bç&öf–ÆS¶&ç3ÖvWDÖW&vVD&ç4f÷$f÷&ÖB†f÷&ÖB“·Ð¢&ç3Ö&ç7ÇÆFDW‡Æ–6—D6ÆW6T&ç2†Ç”7W7FöÕ'VÆUFö¶Vç2†V×G”&å6V7F–öç2‚’Æf÷&ÖE'VÆUFö¶Vç2†f÷&ÖB’æÖ†÷Óæ÷ç&r’’Æf÷&ÖB“°¢6öç7B6ÆW6W3×&W6öÇfT6ÆW6U'VÆW2†&ç2Æf÷&ÖB’Æ÷3Õ²âââ†&ç2ç'VÆW6WGÇÅµÒ’Âââæf÷&ÖE'VÆUFö¶Vç2†f÷&ÖB’æÖ†÷Óæ÷ç&r•Ó°¢6öç7BfÇVW3Ö6†ÆÆVævTVF—F÷%fÇVW2†f÷&ÖBÆ÷2“°¢6öç7B&ævW3×·Ó°¢f÷"†6öç7BVçG'’öb7G&–ær‡fÇVW2ævWB‚vWfÆ–Ö—G2r—ÇÂrr’ç7Æ—B‚ròr’—°¢6öç7BÓÒõåÇ2¢†‡ÆF·ÆFVgÇ7Ç7GÇ7R•Ç2²…ÆG³ÃGÒ•Ç2¢ÕÇ2¢…ÆG³ÃGÒ•Ç2¢Bö’æW†V2†VçG'’“°¢–b‚Ò–6öçF–çVS¶6öç7BÖ–ãÔçVÖ&W"†Õ³%Ò’ÆÖƒÔçVÖ&W"†Õ³5Ò“°¢òò–çfÆ–B÷Vç&W&W6VçF&ÆR&ævW2&VÖ–âfÆ–FF÷"W'&÷"Âæ÷B¢òò&V6öâFò6–ÆVçFÇ’f'&–6FRF–ffW&VçB'VÆW2÷"7FBÖV6†æ–72à¢–b†Ö–ãÃÖÖ‚bfÖƒÃÓ#S"—&ævW5¶Õ³ÒçFôÆ÷vW$66R‚•Ó×¶Ö–âÆÖ‡Ó°¢Ð¢6öç7Bæô—FV×3Ò&ç2çFw3òæ†2‚vÆÆ—FV×2r’bb²âââ†&ç2çVæ&ææVD—FV×7ÇÅµÒ•Òç6öÖR†–CÓæ–Bbf–BÓÒvæö—FVÒr“°¢6öç7Bæô&–Æ—G“Ò&ç2çFw3òæ†2‚vÆÆ&–Æ—F–W2r’bf&ç2çVæ&ææVD&–Æ—F–W3òæ†2‚væö&–Æ—G’r’b`¢²ââæ&ç2çVæ&ææVD&–Æ—F–W5Òç6öÖR†–CÓæ–BÓÒvæö&–Æ—G’r’bb6ÆW6W2æ†2‚vö'F–æ&ÆV&–Æ—F–W2r“°¢6öç7B&öf–ÆS×¶6†×–öç3¦—46†×–öç4'V–ÆFW$f÷&ÖB†f÷&ÖB’Æ&ç2Æ6ÆW6W2ÇfÇVW2Ç&ævW2Ææô—FV×2Ææô&–Æ—G’ÆæõFW&¦6ÆW6W2æ†2‚wFW&7FÆ6ÆW6Rr—Ó°¢–b‚–×Æ–6—B’73òç6WB†¶W’Ç¶–çWD&ç2Ç&öf–ÆWÒ“°¢–b†–×Æ–6—B—¶–b†6†ÆÆVævTVF—F÷%&öf–ÆW2ç6—¦SãÓcB–6†ÆÆVævTVF—F÷%&öf–ÆW2æFVÆWFR†6†ÆÆVævTVF—F÷%&öf–ÆW2æ¶W—2‚’ææW‡B‚’çfÇVR“¶6†ÆÆVævTVF—F÷%&öf–ÆW2ç6WB†¶W’Ç·F–ÖS¦æ÷rÇ&öf–ÆWÒ“·Ð¢&WGW&â&öf–ÆS°¢Ð¢gVæ7F–öâ6öç7G&–ä6†ÆÆVævU6WB‡6WBÇ&öf–ÆR—°¢–b‚6WCòç7V6–W2—&WGW&âfÇ6S¶ÆWB6†ævVCÖfÇ6S°¢6öç7B76–vãÒ†ö&¦V7BÆ¶W’ÇfÇVR“Óç¶–b†ö&¦V7E¶¶W•ÒÓ×fÇVR—¶ö&¦V7E¶¶W•Ó×fÇVS¶6†ævVC×G'VS·×Ó°¢–b‡&öf–ÆRææô—FV×2–76–vâ‡6WBÂv—FVÒrÂrr“°¢–b‡&öf–ÆRææô&–Æ—G’–76–vâ‡6WBÂv&–Æ—G’rÂtæò&–Æ—G’r“°¢6öç7BÆWfVÅ'VÆSÒ†¶W’“ÓâõåÆB²BòçFW7B‡&öf–ÆRçfÇVW2ævWB†¶W’—ÇÂrr“ôçVÖ&W"‡&öf–ÆRçfÇVW2ævWB†¶W’’“¦çVÆÃ°¢6öç7BÆ÷sÖÆWfVÅ'VÆR‚vÖ–æÆWfVÂr’Æ†–vƒÖÆWfVÅ'VÆR‚vÖ†ÆWfVÂr’Æ–æ—F–ÃÖÆWfVÅ'VÆR‚vFVfVÇFÆWfVÂr“°¢–b‡&öf–ÆRæ6†×–öç2bfÆWfVÅ'VÆR‚vF§W7FÆWfVÂr’–76–vâ‡6WBÂvÆWfVÂrÆÆWfVÅ'VÆR‚vF§W7FÆWfVÂr’“°¢–b‚†Æ÷wÇÆ†–v‡ÇÆ–æ—F–Â’bb‚†Æ÷wÇÃ“ÃÒ††–v‡ÇÃ’’—°¢6öç7BÆWfVÃÔÖF‚æÖ‚†Æ÷wÇÃÄÖF‚æÖ–â††–v‡ÇÃÇ6WBæÆWfVÃóö–æ—F–Ãóó’“°¢–b†ÆWfVÂÓÓÇÇ6WBæÆWfVÂÓ×VæFVf–æVB–76–vâ‡6WBÂvÆWfVÂrÆÆWfVÂ“°¢Ð¢&WGW&â6†ævVC°¢Ð¢gVæ7F–öâ–æ—F–Æ—¦T6†ÆÆVævU&ævW2‡6WBÆæW‡BÇ&Wf–÷W2—°¢–b‚6WCòç7V6–W2—&WGW&âfÇ6S¶ÆWB6†ævVCÖfÇ6S°¢f÷"†6öç7B·7FBÇ&ævUÖöbö&¦V7BæVçG&–W2†æW‡Bç&ævW2’—°¢6öç7BöÆC×&Wf–÷W3òç&ævW5·7FEÓ°¢–b†öÆCòæÖ–ãÓÓ×&ævRæÖ–âbföÆCòæÖƒÓÓ×&ævRæÖ‚–6öçF–çVS°¢–b‚6WBæWg2—6WBæWg3×·Ó°¢–b‡6WBæWg5·7FEÒÓ×&ævRæÖ–â—·6WBæWg5·7FEÓ×&ævRæÖ–ã¶6†ævVC×G'VS·Ð¢Ð¢&WGW&â6†ævVC°¢Ð¢gVæ7F–öâ6öç7G&–ä6†ÆÆVævU&ööÒ‡&ööÒ—°¢–b‚&ööÓòæ7W%FVÓòæf÷&ÖBÇÂ‚&ööÒæ7W%FVÒæf÷&ÖBæ–æ6ÇVFW2‚tr’bb—46†×–öç4'V–ÆFW$f÷&ÖB‡&ööÒæ7W%FVÒæf÷&ÖB’’—&WGW&âfÇ6S°¢6öç7B&öf–ÆSÖVF—F÷%'VÆU&öf–ÆR‡&ööÒæ7W%FVÒæf÷&ÖB“¶ÆWB6†ævVCÖfÇ6S°¢f÷"†6öç7B6WBöb&ööÒæ7W%6WDÆ—7GÇÅµÒ–6†ævVCÖ6öç7G&–ä6†ÆÆVævU6WB‡6WBÇ&öf–ÆR—ÇÆ6†ævVC°¢–b‡&öf–ÆRçfÇVW2æ†2‚vWfÆ–Ö—Br’—°¢6öç7B&s×&öf–ÆRçfÇVW2ævWB‚vWfÆ–Ö—Br“°¢6öç7BÆ–Ö—C×&öf–ÆRæ6†×–öç2bbõåÆB²BòçFW7B‡&wÇÂrr“ôçVÖ&W"‡&r“¦W‡Æ–6—E7VvvW7F–öäUdÆ–Ö—B‡&ööÒæ7W%FVÒæf÷&ÖBÇ&ööÒæ7W%FVÒævVâ“°¢–b†Æ–Ö—BÓ×VæFVf–æVB—&ööÒæ–væ÷&TUdÆ–Ö—G3ÖÆ–Ö—CÓÓÖçVÆÇÇÂ‡&öf–ÆRæ6†×–öç2bfÆ–Ö—CãÓ“"“°¢ÖVÇ6R–b†f÷&ÖE'VÆUFö¶Vç2‡&ööÒæ7W%FVÒæf÷&ÖB’ç6öÖR†÷Óæ÷æ–CÓÓÒvWfÆ–Ö—Brbf÷æ¶–æCÓÓÒw&VÖ÷fRr’—&ööÒæ–væ÷&TUdÆ–Ö—G3×G'VS°¢&WGW&â6†ævVC°¢Ð¢6öç7Bdõ$ÔUõ$UT•$TEô$”Ä•D”U3×²&67Ff÷&×7Væç’#¢$f÷&V67B"Â&67Ff÷&×&–ç’#¢$f÷&V67B"Â&67Ff÷&×6æ÷w’#¢$f÷&V67B"Â&6†W'&–×7Vç6†–æR#¢$fÆ÷vW"v–gB"Â&F&Öæ—Fç¦Vâ#¢%¦VâÖöFR"Â&F&Öæ—FævÆ'¦Vâ#¢%¦VâÖöFR"Â&w&Væ–æ¦6‚#¢$&GFÆR&öæB"Â&Vv—6Æ6†&ÆFR#¢%7Fæ6R6†ævR"Â'§–v&FV6ö×ÆWFR#¢%÷vW"6öç7G'V7B"Â'v—6†—v6†—66†ööÂ#¢%66†ööÆ–ær"Â&Ö–æ–÷&ÖWFV÷"#¢%6†–VÆG2F÷vâ"Â&Ö–Ö–·—V'W7FVB#¢$F—6wV—6R"Â&Ö–Ö–·—V'W7FVGF÷FVÒ#¢$F—6wV—6R"Â&7&Ö÷&çFwVÇ–ær#¢$wVÇÖ—76–ÆR"Â&7&Ö÷&çFv÷&v–ær#¢$wVÇÖ—76–ÆR"Â&V—67VVæö–6R#¢$–6Rf6R"Â&Ö÷'V¶ö†æw'’#¢$‡VævW"7v—F6‚"Â'Æf–æ†W&ò#¢%¦W&òFò†W&ò"Â'FW&v÷7FW&7FÂ#¢%FW&6†–gB"Â'FW&v÷77FVÆÆ"#¢%FW&6†–gB'Ó°¢gVæ7F–öâ6†ÆÆVævUFV6†æ–6Å&V6öâ‡7Æf÷&ÖBÆ&ç2ÆFW‚Ç&öf–ÆSÖVF—F÷%'VÆU&öf–ÆR†f÷&ÖBÆ&ç2’ÇF–W$f÷%7V6–W2Çf—6—FVCÖæWr6WB‚’—°¢–b‚7òæW†—7G7ÇÇf—6—FVBæ†2‡7æ–B’—&WGW&âçVÆÃ°¢6öç7BFƒÖæWr6WB‡f—6—FVB“·F‚æFB‡7æ–B“°¢–b‡&öf–ÆRæ6ÆW6W2æ†2‚vö'F–æ&ÆVf÷&ÖW2r’—°¢òò&GFÆRÖöæÇ’f÷&ÖRæVVG2BÆV7BöæRÆVvÂ7F'F–ærf÷&ÖRà¢òò'&’VçG&–W2&RÇFW&æF—fW2…VÇG&æV7&÷¦Ö’Âæ÷B¦ö–ç@¢òò&WV—&VÖVçG2â6÷6ÖWF–26†ævW4g&öÒFFÆöæR—2æ÷BvFRà¢6öç7B6÷W&6W3×7æ&GFÆTöæÇ—ÇÂ‚‡7æ—4ÖVvÇÇ7æ—5&–ÖÂ“÷7æ6†ævW4g&ö×ÇÇ7æ&6U7V6–W3¦çVÆÂ“°¢6öç7B7F'F–æsÔ'&’æ—4'&’‡6÷W&6W2“÷6÷W&6W3§6÷W&6W3õ·6÷W&6W5Ó¥µÓ°¢–b‡7F'F–æræÆVæwF‚bg7F'F–æræWfW'’†æÖSÓç°¢6öç7B6÷W&6SÖFW‚ç7V6–W2ævWB†æÖR“°¢–b‚6÷W&6SòæW†—7G7ÇÇ6÷W&6Ræ–CÓÓ×7æ–B—&WGW&âfÇ6S°¢6öç7BF–W#×F–W$f÷%7V6–W3òâ‡6÷W&6R“óò†—4æF–öæÄFW„f÷&ÖB†f÷&ÖB“÷Fô”B‡6÷W&6RææDFW…F–W'ÇÇ6÷W&6RçF–W"“§VæFVf–æVB“°¢&WGW&â—4&ææVD'”Æ—7B†&ç2Ç6÷W&6RÆfÇ6RÇF–W"—ÇÂ6†ÆÆVævUFV6†æ–6Å&V6öâ‡6÷W&6RÆf÷&ÖBÆ&ç2ÆFW‚Ç&öf–ÆRÇF–W$f÷%7V6–W2ÇF‚“°¢Ò’—&WGW&âtæòÆVvÂ7F'F–ærf÷&ÖS¢r·7F'F–æræ¦ö–â‚ròr“°¢–b‡7æ–CÓÓÒwFW&v÷77FVÆÆ"rbg&öf–ÆRææõFW&—&WGW&âuFW&7FÂ6ÆW6R&WfVçG2F†R7FVÆÆ"G&ç6f÷&ÖF–öâs°¢6öç7B&–Æ—G“×7ç&WV—&VD&–Æ—G—ÇÄdõ$ÔUõ$UT•$TEô$”Ä•D”U5·7æ–EÓ°¢–b†&–Æ—G’bf6FVv÷'”&ææVB†&ç2Âv&–Æ—F–W2rÇFô”B†&–Æ—G’’’—&WGW&âu&WV—&VBG&ç6f÷&ÖF–öâ&–Æ—G“¢r¶&–Æ—G“°¢6öç7B&WV—&VC×7ç&WV—&VD—FV×7ÇÂ‡7ç&WV—&VD—FVÓõ·7ç&WV—&VD—FVÕÓ¥µÒ“°¢–b‡&WV—&VBæÆVæwF‚bg&WV—&VBæWfW'’†—FVÓÓæ6FVv÷'”&ææVB†&ç2Âv—FV×2rÇFô”B†—FVÒ’’’—&WGW&âu&WV—&VB—FVÓ¢r·&WV—&VBæ¦ö–â‚r÷"r“°¢–b‡7ç&WV—&VDÖ÷fRbf6FVv÷'”&ææVB†&ç2ÂvÖ÷fW2rÇFô”B‡7ç&WV—&VDÖ÷fR’’—&WGW&âu&WV—&VBÖ÷fS¢r·7ç&WV—&VDÖ÷fS°¢Ð¢–b†—5ö¶V&–Æ—F–W4f÷&ÖB†f÷&ÖB’bb7æ&GFÆTöæÇ’bb7æ—4ÖVvbb7æ—5&–ÖÂ—°¢6öç7B&–Æ—G“ÖæF—fT&ææVD&–Æ—G’†&ç2Ç7“¶–b†&–Æ—G’—&WGW&âtæF—fR&–Æ—G“¢r¶&–Æ—G“°¢6öç7B6öÖ&óÖæF—fT&ææVD6öÖ&ò†&ç2Ç7“¶–b†6öÖ&ò—&WGW&âtæF—fR&–Æ—G’6öÖ&–æF–öã¢r¶6öÖ&ó°¢Ð¢òòv—F‚÷&F–æ'’ö'F–æ&ÆR&–Æ—F–W2Â7V6–W2æVVG2BÆV7BöæP¢òòÆVvÂæF—fR6Æ÷Bâ×7G–ÆRf÷&ÖG2FVÆ–&W&FVÇ’&VÖ÷fRF†B'VÆRà¢–b‡&öf–ÆRæ6ÆW6W2æ†2‚vö'F–æ&ÆV&–Æ—F–W2r’bb7æ&GFÆTöæÇ’bb7æ—4ÖVvbb7æ—5&–ÖÂ—°¢6öç7B&–Æ—F–W3Ôö&¦V7BæVçG&–W2‡7æ&–Æ—F–W7ÇÇ·Ò’æf–ÇFW"‚…·6Æ÷EÒ“Óç6Æ÷BÓÒu2r’æÖ‚…²ÆæÖUÒ“ÓææÖR“°¢–b†&–Æ—F–W2æÆVæwF‚bf&–Æ—F–W2æWfW'’†æÖSÓæ6FVv÷'”&ææVB†&ç2Âv&–Æ—F–W2rÇFô”B†æÖR’’’—&WGW&âtæòW&Ö—GFVBæF—fR&–Æ—G’s°¢Ð¢&WGW&âçVÆÃ°¢Ð¢gVæ7F–öâ–çD6†ÆÆVævTVF—F÷"‡&ööÒ—°¢6öç7B&ö÷C×&ööÓòæVÃ¶–b‚&ö÷B—&WGW&ã°¢6öç7B&öf–ÆS×&ööÒæ7W%FVÓòæf÷&ÖBbb‡&ööÒæ7W%FVÒæf÷&ÖBæ–æ6ÇVFW2‚tr—ÇÆ—46†×–öç4'V–ÆFW$f÷&ÖB‡&ööÒæ7W%FVÒæf÷&ÖB’“öVF—F÷%'VÆU&öf–ÆR‡&ööÒæ7W%FVÒæf÷&ÖB“¦çVÆÃ°¢&ö÷Bæ6Æ74Æ—7BçFövvÆR‚wöÂÖæòÖ—FV×2rÂ&öf–ÆSòææô—FV×2“°¢&ö÷Bæ6Æ74Æ—7BçFövvÆR‚wöÂÖæòÖ&–Æ—F–W2rÂ&öf–ÆSòææô&–Æ—G’“°¢&ö÷Bæ6Æ74Æ—7BçFövvÆR‚wöÂÖæò×FW&rÂ&öf–ÆSòææõFW&“°¢–b‚&öf–ÆR—&WGW&ã°¢–çD6öFVDvVæFW$6†ö–6W2‡&ööÒ“°¢–b‡&öf–ÆRæ6†×–öç2bg&ööÒæ7W$6†'EG—SÓÓÒw7FG2r—°¢6öç7B&s×&öf–ÆRçfÇVW2ævWB‚vWfÆ–Ö—Br’ÆÆ–Ö—CÒõåÆB²BòçFW7B‡&wÇÂrr“ôçVÖ&W"‡&r“£cc°¢6öç7B&VÖ–æ–æsÖÆ–Ö—BÕ5DE2ç&VGV6R‚‡F÷FÂÇ7FB“ÓçF÷FÂ²„çVÖ&W"‡&ööÒæ7W%6WCòæWg3òå·7FEÒ—ÇÃ’Ã“°¢f÷"†6öç7B6VÆÂöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚rç7FFf÷&ÒçF÷FÆWbr’—¶6öç7BFs×&VÖ–æ–æsÃòv"s¢vVÒs¶6VÆÂæ–ææW$…DÔÃÒsÂr·Fr²sâr·&VÖ–æ–ær²sÂòr·Fr²sâs·Ò ¢f÷"†6öç7B†VF–æröb&ööÒâF6†'Còæf–æB‚rç&W7VÇF†VFW"ƒ2r’çFô'&’‚—ÇÅµÒ––b††VF–ærçFW‡D6öçFVçCÓÓÒtUg2r–†VF–ærçFW‡D6öçFVçCÒu52s°¢6öç7Bf÷&Ó×&ööÒâF6†'Còæf–æB‚rç7FFf÷&Òr•³Ó¶–b†f÷&Ò—¶6öç7BvÆ¶W#ÖFö7VÖVçBæ7&VFUG&VUvÆ¶W"†f÷&ÒÄæöFTf–ÇFW"å4„õuõDU…B“¶f÷"†ÆWBæöFS×vÆ¶W"ææW‡DæöFR‚“¶æöFS¶æöFS×vÆ¶W"ææW‡DæöFR‚’––b‚õÆ$Ug5Æ"òçFW7B†æöFRçFW‡D6öçFVçB’–æöFRçFW‡D6öçFVçCÖæöFRçFW‡D6öçFVçBç&WÆ6R‚õÆ$Ug5Æ"örÂu52r“·Ð¢Ð¢f÷"†6öç7B·7FBÇ¶Ö–âÆÖ‡ÕÖöbö&¦V7BæVçG&–W2‡&öf–ÆRç&ævW2’–f÷"†6öç7B–çWBöb&ö÷BçVW'•6VÆV7F÷$ÆÂ†–çWE¶æÖSÒ'7FBÒG·7FGÒ%ÒÆ–çWE¶æÖSÒ&Wg6Æ–FW"ÒG·7FGÒ%Ö’—°¢–çWBæÖ–ãÒss¶–çWBæÖƒ×&öf–ÆRæ6†×–öç3òs3"s¢s#S"s°¢–b†–çWBææÖRç7F'G5v—F‚‚vWg6Æ–FW"r’—¶–çWBç7FWÒss¶–çWBæF—6&ÆVCÖÖ–ãÓÓÖÖƒ·Ð¢VÇ6R–çWBç&VDöæÇ“ÖfÇ6S°¢–çWBçF—FÆSÖÖ–ãÓÓÖÖƒö&WV—&VB'’UbÆ–Ö—G3¢G¶Ö–çÖ¦UbÆ–Ö—G3¢G¶Ö–çÞ(	2G¶Ö‡Ö°¢–b‡&ööÒæ7W%6WB––çWBçfÇVSÕ7G&–ær‡&ööÒæ7W%6WBæWg3òå·7FEÓóöÖ–â’²†–çWBææÖRç7F'G5v—F‚‚w7FBÒr’bg&ööÒçÇW3ÓÓ×7FCòr²s¦–çWBææÖRç7F'G5v—F‚‚w7FBÒr’bg&ööÒæÖ–çW3ÓÓ×7FCòrÒs¢rr“°¢Ð¢f÷"†6öç7BÆ&VÂöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚ræFWF–Æ6VÆÂÆ&VÂr’––b†Æ&VÂçFW‡D6öçFVçCÓÓÒuFW&G—Rr–Æ&VÂç&VçDVÆVÖVçBæ6Æ74Æ—7BæFB‚wöÂ×FW&ÖFWF–Âr“°¢f÷"†6öç7B–çWBöb&ö÷BçVW'•6VÆV7F÷$ÆÂ‚w6VÆV7E¶æÖS×FW&G—UÒr’––çWBæ6Æ÷6W7B‚ræf÷&×&÷rr“òæ6Æ74Æ—7BæFB‚wöÂ×FW&ÖFWF–Âr“° ¢Ð¢gVæ7F–öâ7G&—6†ÆÆVævT&–Æ—G”6öÇVÖç2†‡FÖÂ—°¢6öç7Bf÷&ÖCÖvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓòæf÷&ÖGÇÂrs°¢–b‚7G&–ær†f÷&ÖB’æ–æ6ÇVFW2‚tr—ÇÂVF—F÷%'VÆU&öf–ÆR†f÷&ÖB’ææô&–Æ—G’—&WGW&â‡FÖÃ°¢&WGW&â‡FÖÂç&WÆ6R‚òƒÇ7â6Æ73Ò&6öÂƒó§Gvò“ö&–Æ—G–6öÅµåÂ%Ò¢#â•µÇ5Å5Ò£óÅÂ÷7ãâörÂrCÂ÷7ãâr“°¢Ð¢gVæ7F–öâ&VæFW$–×÷'FVDf÷&ÖE6V&6‚‡÷WÇ&VæFW"—°¢6öç7BVW'“×Fõ6V&6„–B‡÷Wç6V&6‡ÇÂrr“¶–b‚VW'’—&WGW&â&VæFW"‚“°¢6öç7B6V&6ƒ×÷Wç6V&6‚Æ÷Vã×÷Wæ÷VâÆF—7Æ“×÷Wç6†÷VÆDF—7Æ”f÷&ÖBÆ÷vãÔö&¦V7Bæ†4÷vâ‡÷WÂw6†÷VÆDF—7Æ”f÷&ÖBr“°¢÷Wç6V&6ƒÒrs·÷Wæ÷Vã×²ââæ÷VçÓ°¢f÷"†6öç7Bf÷&ÖBöbö&¦V7BçfÇVW2‡v–æF÷rä&GFÆTf÷&ÖG7ÇÇ·Ò’––b†f÷&ÖCòç6V7F–öâ—÷Wæ÷Vå¶f÷&ÖBç6V7F–öåÓ×G'VS°¢÷Wç6†÷VÆDF—7Æ”f÷&ÖCÖgVæ7F–öâ†f÷&ÖBÂââæ&w2—°¢6öç7BæÖSÖf÷&ÖCòåõ÷öÅ6fVDf÷&ÖCöF—7Æ”f÷&ÖDæÖR†f÷&ÖBæ–B“¦f÷&ÖCòææÖWÇÂrs°¢&WGW&â‡Fõ6V&6„–B†f÷&ÖCòæ–GÇÂrr’æ–æ6ÇVFW2‡VW'’—ÇÇFõ6V&6„–B†æÖR’æ–æ6ÇVFW2‡VW'’’’bfF—7Æ’æ6ÆÂ‡F†—2Æf÷&ÖBÂââæ&w2“°¢Ó°¢G'—·&WGW&â&VæFW"‚“·Öf–æÆÇ—·÷Wç6V&6ƒ×6V&6ƒ·÷Wæ÷VãÖ÷Vã¶–b†÷vâ—÷Wç6†÷VÆDF—7Æ”f÷&ÖCÖF—7Æ“¶VÇ6RFVÆWFR÷Wç6†÷VÆDF—7Æ”f÷&ÖC·Ð¢Ð¢gVæ7F–öâ7W7FöÔf÷&ÖEWÆöD–æfò‡FVÒ—°¢6öç7Bf÷&ÖCÕ7G&–ær‡FVÓòæf÷&ÖGÇÂrr“¶–b‚f÷&ÖBæ–æ6ÇVFW2‚tr’—&WGW&âçVÆÃ°¢6öç7B&6SÖf×D–B†f÷&ÖBç7Æ—B‚tr•³Ò“°¢6öç7B6ÆVã×fÇVSÓå7G&–ær‡fÇVWÇÂrr’ç&WÆ6R‚õ²ÅÇ%ÆçÅÇƒÒörÂrr’ç&WÆ6R‚õÇ2²örÂrr’çG&–Ò‚“°¢6öç7BÆ&VÃÖ6ÆVâ†vWD7W7FöÔf÷&ÖDÆ&VÂ†f÷&ÖB—ÇÆF—7Æ”f÷&ÖDæÖR†f÷&ÖB’’ç6Æ–6RƒÃc—ÇÂt7W7FöÒs°¢6öç7BæÖSÒ†6ÆVâ‡FVÒææÖR—ÇÂuVçF—FÆVBFVÒr’ç6Æ–6RƒÃÖÆ&VÂæÆVæwF‚Ó2’²r‚r¶Æ&VÂ²r’s°¢&WGW&â¶f÷&ÖC¦&6RÆæÖWÓ°¢Ð¢gVæ7F–öâF6„6†ÆÆVævU'VÆTVF—F÷"‚—°¢6öç7B&÷Fó×v–æF÷råFVÖ'V–ÆFW%&ööÓòç&÷F÷G—S¶–b‚&÷Fò—&WGW&âfÇ6S°¢–b‚Fö7VÖVçBævWDVÆVÖVçD'”–B‚wöÂÖ6†ÆÆVævRÖVF—F÷"×7G–ÆRr’—°¢6öç7B7G–ÆSÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7G–ÆRr“·7G–ÆRæ–CÒwöÂÖ6†ÆÆVævRÖVF—F÷"×7G–ÆRs°¢7G–ÆRçFW‡D6öçFVçCÒrçöÂÖæòÖ—FV×2ç6WF6VÆÂÖ—FVÒÂçöÂÖæòÖ—FV×2æ—FVÖ–6öâÂçöÂÖæòÖ&–Æ—F–W2ç6WF6VÆÂÖ&–Æ—G’ÂçöÂÖæò×FW&çöÂ×FW&ÖFWF–Ç¶F—7Æ“¦æöæR–×÷'FçGÒçöÂÖæòÖ—FV×2ç6WF6VÆÂ×G—V–6öç7¶Ö&v–âÖÆVgC£Òs¶Fö7VÖVçBæ†VBæVæD6†–ÆB‡7G–ÆR“°¢Ð¢F6„ÖWF†öB‡&÷FòÂw4W‡÷'BrÂuõ÷öÄ7W7FöÔf÷&ÖDFF&6UWÆöBrÆ÷&–v–æÃÓægVæ7F–öâ‚ââæ&w2—°¢6öç7BFVÓ×F†—2æ7W%FVÒÆ–æfóÖ7W7FöÔf÷&ÖEWÆöD–æfò‡FVÒ“¶–b‚–æfò—&WGW&â÷&–v–æÂæÇ’‡F†—2Æ&w2“°¢–b‡v–æF÷rä&GFÆTf÷&ÖG3òå¶–æfòæf÷&ÖEÓòçFVÒ—¶æFE÷WÖW76vR‚uF†R6†÷vF÷vâFF&6R&WV—&W2&6Rf÷&ÖBF†BW6W2Æ–W"Ö'V–ÇBFV×2âr“·&WGW&ã·Ð¢F†—2æ7W%FVÓ×²ââçFVÒÂââæ–æf÷Ó°¢G'—·&WGW&â÷&–v–æÂæÇ’‡F†—2Æ&w2“·Öf–æÆÇ—·F†—2æ7W%FVÓ×FVÓ·Ð¢Ò“°¢f÷"†6öç7BÖWF†öBöb²wWFFRrÂwWFFUFVÕf–WrrÂwWFFU6WEf–WrrÂwWFFTFWF–Ç4f÷&ÒrÂwWFFU7FDf÷&ÒrÂwWFFU7FDw&‚rÂw6fRrÂv6†'E6WBrÂw6WEö¶VÖöâuÒ—°¢–b‡G—Vöb&÷Fõ¶ÖWF†öEÒÓÒvgVæ7F–öâr–6öçF–çVS°¢F6„ÖWF†öB‡&÷FòÆÖWF†öBÂuõ÷öÄ6†ÆÆVævU'VÆW5òr¶ÖWF†öBÆ÷&–v–æÃÓægVæ7F–öâ‚ââæ&w2—°¢òò&V6öæ6–ÆR&Vf÷&RæF—fR&VæFW&–ær÷6f–ærÂæBv–âgFW ¢òò7V6–W26VÆV7F–öâ÷"wVW76VBUg2†fR–æ—F–Æ—¦VB6WBà¢6öç7B&–÷%7V6–W3×F†—2æ7W%6WCòç7V6–W3°¢6öç7B&Vf÷&SÖ6öç7G&–ä6†ÆÆVævU&ööÒ‡F†—2“°¢6öç7B&W7VÇCÖ÷&–v–æÂæÇ’‡F†—2Æ&w2“°¢6öç7B–æ—F–Æ—¦VCÖÖWF†öCÓÓÒw6WEö¶VÖöârbgF†—2æ7W%6WCòç7V6–W2Ó×&–÷%7V6–W2bgF†—2æ7W%FVÓòæf÷&ÖCòæ–æ6ÇVFW2‚tr“ö–æ—F–Æ—¦T6†ÆÆVævU&ævW2‡F†—2æ7W%6WBÆVF—F÷%'VÆU&öf–ÆR‡F†—2æ7W%FVÒæf÷&ÖB’ÆçVÆÂ“¦fÇ6S°¢6öç7B6†ævVCÖ6öç7G&–ä6†ÆÆVævU&ööÒ‡F†—2—ÇÆ&Vf÷&WÇÆ–æ—F–Æ—¦VC°¢–b†–æ—F–Æ—¦VB—F†—2çWFFU7FDw&ƒòâ‚“°¢–b†6†ævVBbfÖWF†öBÓÒw6fRrbbF†—2åõ÷öÅ'VÆU6f–ær—·F†—2åõ÷öÅ'VÆU6f–æs×G'VS·G'—·F†—2ç6fSòâ‚“·Öf–æÆÇ—·F†—2åõ÷öÅ'VÆU6f–æsÖfÇ6S·×Ð¢–çD6†ÆÆVævTVF—F÷"‡F†—2“°¢–b†ÖWF†öCÓÓÒw6WEö¶VÖöârbf&w5³ÒbgF†—2æ7W%FVÓòæf÷&ÖCòæ–æ6ÇVFW2‚tr’bfVF—F÷%'VÆU&öf–ÆR‡F†—2æ7W%FVÒæf÷&ÖB’ææô—FV×2—F†—2âB‚v–çWE¶æÖSÖÖ÷fSÒr’ç6VÆV7B‚“°¢&WGW&â&W7VÇC°¢Ò“°¢Ð¢f÷"†6öç7BÖWF†öBöb²w7FE6Æ–FRrÂw7FD6†ævRuÒ—F6„ÖWF†öB‡&÷FòÆÖWF†öBÂuõ÷öÄ6†ÆÆVævU&ævUòr¶ÖWF†öBÆ÷&–v–æÃÓægVæ7F–öâ†WfVçBÂââæ&w2—°¢6öç7B&öf–ÆS×F†—2æ7W%FVÓòæf÷&ÖCòæ–æ6ÇVFW2‚tr“öVF—F÷%'VÆU&öf–ÆR‡F†—2æ7W%FVÒæf÷&ÖB“¦çVÆÃ°¢6öç7B–çWCÖWfVçCòæ7W'&VçEF&vWBÇ7FCÖ–çWCòææÖSòç&WÆ6R‚õâƒó§7FB×ÆWg6Æ–FW"Ò’òÂrr“°¢6öç7B&ævS×&öf–ÆSòç&ævW5·7FEÓ°¢–b‡&ævRbfÖWF†öCÓÓÒw7FE6Æ–FRr—¶6öç7Bã×'6T–çB†–çWBçfÇVRÃ“¶–çWBçfÇVSÕ7G&–ær„ÖF‚æÖ‚‡&ævRæÖ–âÄÖF‚æÖ–â‡&ævRæÖ‚ÄçVÖ&W"æ—4f–æ—FR†â“öã§&ævRæÖ–â’’’²‚õ²²ÕÒBòçFW7B†–çWBçfÇVR“ö–çWBçfÇVRç6Æ–6R‚Ó“¢rr“·Ð¢6öç7G&–ä6†ÆÆVævU&ööÒ‡F†—2“¶6öç7B&W7VÇCÖ÷&–v–æÂæ6ÆÂ‡F†—2ÆWfVçBÂââæ&w2“°¢–b‡&ævRbfÖWF†öCÓÓÒw7FE6Æ–FRrbgF†—2æ7W%6WCòæWg2—·F†—2æ7W%6WBæWg5·7FEÓÔÖF‚æÖ‚‡&ævRæÖ–âÄÖF‚æÖ–â‡&ævRæÖ‚ÇF†—2æ7W%6WBæWg5·7FEÓó÷&ævRæÖ–â’“·F†—2ç6fSòâ‚“·F†—2çWFFU7FDw&ƒòâ‚“·Ð¢–çD6†ÆÆVævTVF—F÷"‡F†—2“·&WGW&â&W7VÇC°¢Ò“°¢f÷"†6öç7BÖWF†öBöb²w&VæFW%ö¶VÖöå&÷rrÂw&VæFW%ö¶VÖöå6÷'E&÷ruÒ—F6„ÖWF†öB‡v–æF÷rä&GFÆU6V&6ƒòç&÷F÷G—RÆÖWF†öBÂuõ÷öÄ6†ÆÆVævT&–Æ—G”6öÇVÖârÆ÷&–v–æÃÓægVæ7F–öâ‚ââæ&w2—·&WGW&â7G&—6†ÆÆVævT&–Æ—G”6öÇVÖç2†÷&–v–æÂæÇ’‡F†—2Æ&w2’“·Ò“°¢òòF†W6RGvòæF—fR6öç7VÖW'2–çFVçF–öæÆÇ’&VGV6R7W7FöÒf÷&ÖG2Fð¢òòF†V—"&6R”Bâ7WÇ’F†RgVÆÂ6öFR2F†RFVÒ×6VÆV7F–öâf÷&Ö@¢òòf÷"F†B7–æ6‡&öæ÷W2&VæFW"ÂF†Vâ&W7F÷&RF†R6†&VB&Vv—7G'’à¢6öç7Bv—F…FVÔf÷&ÖCÒ†f÷&ÖBÆfâ“Óç°¢6öç7B&6SÕ7G&–ær†f÷&ÖGÇÂrr’ç7Æ—B‚tr•³ÒÆ÷&–v–æÃ×v–æF÷rä&GFÆTf÷&ÖG3òå¶&6UÓ°¢–b‚7G&–ær†f÷&ÖGÇÂrr’æ–æ6ÇVFW2‚tr—ÇÂ÷&–v–æÂ—&WGW&âfâ‚“°¢v–æF÷rä&GFÆTf÷&ÖG5¶&6UÓ×²ââæ÷&–v–æÂÇFVÖ'V–ÆFW$f÷&ÖC¦f÷&ÖBÆ—5FVÖ'V–ÆFW$f÷&ÖC§G'VWÓ°¢G'—·&WGW&âfâ‚“·Öf–æÆÇ—·v–æF÷rä&GFÆTf÷&ÖG5¶&6UÓÖ÷&–v–æÃ·Ð¢Ó°¢F6„ÖWF†öB‡v–æF÷räÖ–äÖVçU&ööÓòç&÷F÷G—RÂw&VæFW%FV×2rÂuõ÷öÄ7W7FöÕFVÔf÷&ÖBrÆ÷&–v–æÃÓægVæ7F–öâ†f÷&ÖBÂââæ&w2—·&WGW&âv—F…FVÔf÷&ÖB†f÷&ÖGÇÇF†—2æ7W$f÷&ÖBÂ‚“Óæ÷&–v–æÂæ6ÆÂ‡F†—2Æf÷&ÖBÂââæ&w2’“·Ò“°¢F6„ÖWF†öB‡v–æF÷råFVÕ÷Wòç&÷F÷G—RÂv–æ—F–Æ—¦RrÂuõ÷öÄ7W7FöÕFVÔf÷&ÖBrÆ÷&–v–æÃÓægVæ7F–öâ†FFÂââæ&w2—·&WGW&âv—F…FVÔf÷&ÖB†FFòæf÷&ÖBÂ‚“Óæ÷&–v–æÂæ6ÆÂ‡F†—2ÆFFÂââæ&w2’“·Ò“°¢F6„ÖWF†öB‡v–æF÷räÖ–äÖVçU&ööÓòç&÷F÷G—RÂw&VæFW$f÷&ÖG2rÂuõ÷öÄW66T7W7FöÔf÷&ÖBrÆ÷&–v–æÃÓægVæ7F–öâ†f÷&ÖBÂââæ&w2—¶6öç7B‡FÖÃÖ÷&–v–æÂæ6ÆÂ‡F†—2Æf÷&ÖBÂââæ&w2“¶6öç7B6öFSÖf÷&ÖGÇÇF†—2æ7W$f÷&ÖC·&WGW&âG—Vöb‡FÖÃÓÓÒw7G&–ærrbe7G&–ær†6öFR’æ–æ6ÇVFW2‚tr“ö‡FÖÂç7Æ—B‚wfÇVSÒ"r¶6öFR²r"r’æ¦ö–â‚wfÇVSÒ"r´&GFÆTÆöræW66T…DÔÂ†6öFR’²r"r“¦‡FÖÃ·Ò“°¢&WGW&âG'VS°¢Ð ¢òò6æöæ–6Æ—¦R7VÆÆ–æræB76–ærÂ&W6W'f–ær'VÆR÷&FW"æB÷W&F÷'2à¢òòF–ffW&VçBæÖW2&VÖ–âF—7F–æ7C²FV×2F†V×6VÇfW2&RæWfW"FVGWÆ–6FVBà¢gVæ7F–öâ6†ÆÆVævTf÷&ÖD–FVçF—G’†f÷&ÖB—°¢6öç7B¶&6RÂââç&W7EÓÕ7G&–ær†f÷&ÖGÇÂrr’ç7Æ—B‚tr“°¢&WGW&âFõ6V&6„–B†&6R’²‡&W7BæÆVæwFƒòtr·&W7Bæ¦ö–â‚tr’ç7Æ—B‚rÂr’æÖ‡'VÆSÓç'VÆRçG&–Ò‚’çFôÆ÷vW$66R‚’ç&WÆ6R‚õÇ2²örÂrr’ç&WÆ6R‚õÇ2¢…³£ÒòµÒ•Ç2¢örÂrCr’ç&WÆ6R‚õâ…²²¥ÂÕÒ²•Ç2²òÂrCr’’æ¦ö–â‚rÂr“¢rr“°¢Ð¢gVæ7F–öâ6öÖ&–æT–×÷'FVDf÷&ÖDw&÷W2‚—°¢6öç7Bw&÷W3ÖæWrÖ‚’ÆÆ&VÇ3ÖvWD7W7FöÔf÷&ÖDÆ&VÇ2‚“¶ÆWB6†ævVCÖfÇ6S°¢f÷"†6öç7BFVÒöbv–æF÷rå7F÷&vSòçFV×7ÇÅµÒ—°¢–b‚FVÓòæf÷&ÖCòæ–æ6ÇVFW2‚tr’–6öçF–çVS°¢6öç7BöÆC×FVÒæf÷&ÖBÆÆ&VÃÖvWD7W7FöÔf÷&ÖDÆ&VÂ†öÆB’Æ¶W“Ô¥4ôâç7G&–æv–g’…¶6†ÆÆVævTf÷&ÖD–FVçF—G’†öÆB’ÆÆ&VÅÒ“°¢6öç7B6æöæ–6ÃÖw&÷W2ævWB†¶W’“°¢–b‚6æöæ–6Â—¶w&÷W2ç6WB†¶W’ÆöÆB“¶6öçF–çVS·Ð¢–b†öÆBÓÖ6æöæ–6Â—·FVÒæf÷&ÖCÖ6æöæ–6Ã¶FVÆWFRÆ&VÇ5¶öÆEÓ¶Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ7F—fRÖ–×÷'FVBÖf÷&ÖG2×crÄ¥4ôâç7G&–æv–g’…²ââææWr6WB†7F—fT–×÷'FVDf÷&ÖD6öFW2‚’æÖ†cÓæcÓÓÖöÆCö6æöæ–6Ã¦b’•Ò’“¶6öç7B&ööÓÖvWEFVÖ'V–ÆFW%&ööÒ‚“¶–b‡&ööÓòæ7W$föÆFW#ÓÓÖöÆB—&ööÒæ7W$föÆFW#Ö6æöæ–6Ã¶–b‡&ööÓòæ7W$föÆFW$¶VWÓÓÖöÆB—&ööÒæ7W$föÆFW$¶VWÖ6æöæ–6Ã¶6†ævVC×G'VS·Ð¢Ð¢–b†6†ævVB—¶Æö6Å7F÷&vRç6WD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’Ä¥4ôâç7G&–æv–g’†Æ&VÇ2’“·v–æF÷rå7F÷&vRç6fUFV×3òâ‚“·Ð¢&WGW&â6†ævVC°¢Ð¢gVæ7F–öâ'VÆ´f÷&ÖE66÷R‡&ööÒ—°¢–b‚&öö×ÇÇ&ööÒæ7W%FV×ÇÂ&ööÒæ7W$föÆFW#òæ–æ6ÇVFW2‚tr—ÇÇ&ööÒæ7W$föÆFW"æVæG5v—F‚‚ròr’—&WGW&âçVÆÃ°¢6öç7BFV×3Ò‡v–æF÷rå7F÷&vSòçFV×7ÇÅµÒ’æf–ÇFW"‡FVÓÓçFVÓòæf÷&ÖCÓÓ×&ööÒæ7W$föÆFW"“°¢&WGW&âFV×2æÆVæwFƒ÷¶f÷&ÖC§&ööÒæ7W$föÆFW"ÇFV×7Ó¦çVÆÃ°¢Ð¢gVæ7F–öâÇ”'VÆ´6†ÆÆVævTf÷&ÖB‡&ööÒÇ66÷RÇFW‡BÆæÖR—°¢6öç7B'6VC×'6Tf÷&ÖD–×÷'B‡FW‡BÇ¶7W'&VçDf÷&ÖC§66÷Ræf÷&ÖGÒ“¶–b‡'6VBæW'&÷"—&WGW&â'6VC°¢6öç7BæÖTW'&÷#Ö7W7FöÔf÷&ÖDæÖTW'&÷"‡'6VBæf÷&ÖBÆæÖRÇ66÷Ræf÷&ÖB“¶–b†æÖTW'&÷"—&WGW&â¶W'&÷#¦æÖTW'&÷'Ó°¢6öç7B7W'&VçCÖæWr6WB‡v–æF÷rå7F÷&vSòçFV×7ÇÅµÒ’ÇF&vWG3×66÷RçFV×2æf–ÇFW"‡FVÓÓæ7W'&VçBæ†2‡FVÒ’bgFVÒæf÷&ÖCÓÓ×66÷Ræf÷&ÖB“°¢–b‚F&vWG2æÆVæwF‚—&WGW&â¶W'&÷#¢uF†W6RFV×26†ævVBv†–ÆRF†RVF—F÷"v2÷Vââ&V÷VâF†Rf÷&ÖBföÆFW"æBG'’v–ââwÓ°¢òò'6RWfW'—F†–ær&Vf÷&RÖöF–g––ær7F÷&vRâ&W6W'fRV6‚FVÒw2æÖRÀ¢òòföÆFW"æB&÷7FW"âöæÇ’F†R6VÆV7FVBf÷&ÖBw&÷Ww2FV×2&RWFFVBà¢6öç7B6†ævW3ÕµÓ°¢f÷"†6öç7BFVÒöbF&vWG2—°¢6öç7B6WG3×v–æF÷rå7F÷&vRçVç6µFVÒ‡FVÒçFV×ÇÂrr—ÇÅµÓ°¢6öç7B&öf–ÆSÖVF—F÷%'VÆU&öf–ÆR‡'6VBæf÷&ÖB“°¢6öç7B&Wf–÷W3ÖVF—F÷%'VÆU&öf–ÆR‡FVÒæf÷&ÖB“°¢ÆWB6†ævVCÖfÇ6S¶f÷"†6öç7B6WBöb6WG2–6†ævVCÖ6öç7G&–ä6†ÆÆVævU6WB‡6WBÇ&öf–ÆR—ÇÆ6†ævVC°¢6†ævW2çW6‚‡·FVÒÇ6¶VC¦6†ævVC÷v–æF÷rå7F÷&vRç6µFVÒ‡6WG2“§FVÒçFV×Ò“°¢Ð¢–b‡'6VBç'VÆW2æÆVæwF‚—6fT7W7FöÔf÷&ÖDÆ&VÂ‡'6VBæf÷&ÖBÇ7V6‚†æÖR’Ç66÷Ræf÷&ÖB“°¢f÷"†6öç7B·FVÒÇ6¶VGÖöb6†ævW2—·FVÒæf÷&ÖC×'6VBæf÷&ÖC·FVÒævVãÖf÷&ÖDvVæW&F–öâ‡'6VBæf÷&ÖBÇFVÒævVâ“·FVÒçFVÓ×6¶VC·Ð¢6öç7BÆ&VÇ3ÖvWD7W7FöÔf÷&ÖDÆ&VÇ2‚“°¢–b‡66÷Ræf÷&ÖBÓ×'6VBæf÷&ÖBbb‡v–æF÷rå7F÷&vRçFV×7ÇÅµÒ’ç6öÖR‡FVÓÓçFVÒæf÷&ÖCÓÓ×66÷Ræf÷&ÖB’—¶FVÆWFRÆ&VÇ5·66÷Ræf÷&ÖEÓ¶Æö6Å7F÷&vRç6WD—FVÒ„5U5DôÕôdõ$ÔEôÄ$TÅ5ô´U’Ä¥4ôâç7G&–æv–g’†Æ&VÇ2’“¶Æö6Å7F÷&vRç6WD—FVÒ‚wöÂÖ7F—fRÖ–×÷'FVBÖf÷&ÖG2×crÄ¥4ôâç7G&–æv–g’†7F—fT–×÷'FVDf÷&ÖD6öFW2‚’æf–ÇFW"†cÓæbÓ×66÷Ræf÷&ÖB’’“·Ð¢6öÖ&–æT–×÷'FVDf÷&ÖDw&÷W2‚“·&ööÒæ7W$föÆFW#×F&vWG5³Òæf÷&ÖC·&ööÒæ7W$föÆFW$¶VW×&ööÒæ7W$föÆFW#°¢v–æF÷rå7F÷&vRç6fUFV×3òâ‚“·&ööÒçWFFSòâ‚“°¢&WGW&â¶ö³§G'VRÆf÷&ÖC§F&vWG5³Òæf÷&ÖBÆ6÷VçC§F&vWG2æÆVæwF‡Ó°¢Ð¢gVæ7F–öâ–ç7FÆÄ'VÆ´f÷&ÖD'WGFöâ‡&ööÒ—°¢–b†6öÖ&–æT–×÷'FVDf÷&ÖDw&÷W2‚’—·&ööÓòçWFFSòâ‚“·&WGW&ã·Ð¢6öç7B66÷SÖ'VÆ´f÷&ÖE66÷R‡&ööÒ’Æ†VF–æs×&ööÓòæVÃòçVW'•6VÆV7F÷"‚rçFV×æRƒ"r“°¢–b‚66÷WÇÂ†VF–ær—&WGW&ã°¢–b††VF–ærç&VçDVÆVÖVçBçVW'•6VÆV7F÷"‚rçöÂÖf÷&ÖBÖ'VÆ²r’—&WGW&ã°¢6öç7B'WGFöãÖFö7VÖVçBæ7&VFTVÆVÖVçB‚v'WGFöâr“¶'WGFöâçG—SÒv'WGFöâs¶'WGFöâæ6Æ74æÖSÒv'WGFöâöÂÖf÷&ÖBÖ'VÆ²s¶'WGFöâçFW‡D6öçFVçCÒtVF—Bf÷&ÖBf÷"ÆÂr·66÷RçFV×2æÆVæwF‚²rFV×2s°¢'WGFöâæFDWfVçDÆ—7FVæW"‚v6Æ–6²rÆWfVçCÓç¶WfVçBç&WfVçDFVfVÇB‚“¶WfVçBç7F÷&÷vF–öâ‚“¶6öç7Bg&W6ƒÖ'VÆ´f÷&ÖE66÷R‡&ööÒ“¶–b†g&W6‚–æFE÷W†vWD–×÷'E÷W6Æ72‚’Ç·66÷S¦g&W6‡Ò“·Ò“¶†VF–ærægFW"†'WGFöâ“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒF6‚WfW'—F†–ærÒÒÒÒÒÒÒÒÒÐ ¢gVæ7F–öâF6„WfW'—F†–ær‚’°¢6öç7B&W7VÇG2Ò°¢òò6W'fW"ÖW76vW2²&æÆ—7G0¢F6„6†×–öç4'V–ÆFW$FVfVÇG2‚’À¢F6„6öFVDf÷&ÖU6VÆV7F–öâ‚’À¢F6…6W'fW%&V6V—fR‚’À¢F6…G66V&6„ÆVvÆ—G’‚’À¢F6…W6vU&ööÕG&ff–2‚’À¢F6…6ÖövöåvT6öÖÖæB‚’À¢F6„&GFÆT6öÖÖæG2‚’À¢F6„ÖöD†VÇ6öÖÖæG2‚’À¢F6„f¶T6†ÆÆVævW2‚’À¢F6„FF&Wf–Wr‚’À¢F6„Æö6Ä&GFÆU&÷WF–ær‚’À ¢òò6V&6ƒ¢&W7VÇG2†ÆVvÆ—G’Â&æÆ—7G2ÂæFFW‚Âf–ÇFW'2¢F6…ö¶VÖöå6V&6…&W7VÇG2‚’À¢F6…ö¶VÖöäf–ÇFW"‚’À¢F6„Ö÷fU6V&6„f–ÇFW'2‚’À¢F6„Ö÷fU&÷u&Wf–Wr‚’À¢F6…6V&6„66†T–çfÆ–FF–öâ‚’À¢F6„—FVÕ&÷u7FöæU7FG2‚’À¢F6„—FVÕ6V&6…7FöæT†VFW"‚’À¢F6„—FVÕ6V&6…6÷'B‚’À¢F6„—FVÕ6V&6…6÷'E&÷r‚’À¢F6„—FVÕ6V&6„f÷'FVÖöç2‚’À¢F6„—FVÕ6V&6„&ç2‚’À ¢òò6V&6ƒ¢&–Æ—G’²Ö÷fRööÇ2W"f÷&Ö@¢F6„&–Æ—G•6V&6…&W7VÇG2‚’À¢F6„Ö÷fU6V&6…&W7VÇG2‚’À ¢òò6V&6ƒ¢VW'’†æFÆ–ærÂ&÷w2Â6†—2Â6÷'F–æp¢F6…6V&6„Væv–æR‚’À¢F6…6V&6…&÷uFW‡B‚’À¢F6„6TgVÆÅv–æF÷u–çFW"‚’À¢F6„6TgVÆÄÆ—7Ef—'GVÅ67&öÆÂ‚’À¢F6„f–ÇFW$6†—FW‡B‚’À¢F6…6V&6…6÷'B‚’À¢F6…6V&6…&VæFW&W"‚’À¢F6„æô†öÆG4&'&VE6÷'E&÷r‚’À ¢òòFVÖ'V–ÆFW#¢7FG2Â–6öç2Â6†ö÷6W ¢F6„Ööæö6öÆ÷$FEö¶VÖöâ‚’À¢F6„æF—fTf÷&ÖE&Vg&W6‚‚’À¢F6„vWE7FB‚’À¢F6„&GFÆU7FD÷F–Ö—¦W$6öç7G'V7F÷"‚’À¢F6…7FDf÷&Ò‚’À¢F6„æô†öÆG4&'&VDÖ÷fT•g2‚’À¢F6„7W7FöÕFVÔvVæW&F–öå&VæFW&–ær‚’À¢F6„6†ÆÆVævU'VÆTVF—F÷"‚’À¢F6…&VæFW%6WEG—T–6öç2‚’À¢F6„6†'E6WB‚’À¢F6„Ö÷fU6V&6…6÷'B‚’À¢F6„Ö÷fU6÷'E&÷uV’‚’À ¢òò&GFÆP¢F6„&GFÆU7FDwVW76W$6öç7G'V7F÷"‚’À¢F6„&GFÆU7FDwVW76W$vWE7FB‚’À¢F6„&GFÆU7FDwVW76W$wVW72‚’À¢F6…FööÇF—7VVE&ævR‚’À¢F6…&W7G&–7FVD&–Æ—G•&VæFW&W"‚’À¢F6…6V&6…7466†R‚’À¢Ó° ¢òò¶–6²öfbç’æVVFVB&æÆ—7BfWF6†W2f÷"F†R7W'&VçBf÷&ÖBà¢—4vöFÇ”v–gDf÷&ÖB‡v–æF÷rç&ööÒ“°¢—5F–W%6†–gDf÷&ÖB‡v–æF÷rç&ööÒ“°¢—46öçfW&vVæ6Tf÷&ÖB‡v–æF÷rç&ööÒ“° ¢&WGW&â&W7VÇG2æWfW'’„&ööÆVâ“°¢Ð ¢òò&ööÒ÷6V&6‚ö&¦V7G2vWB&V'V–ÇB†RærâgFW"&GFÆR’Â6ò¶VW&RÖÇ––ærà¢òòf7Bv†–ÆRÆöF–ærÂ6Æ÷rvF6†FörgFW'v&G2à¢ÆWBF6†VBÒfÇ6S°¢6öç7BF6„Æö÷7F'FVDBÒFFRææ÷r‚“°¢gVæ7F–öâF6…&WG'”FVÆ’†ö²’°¢–b†Fö7VÖVçBæ†–FFVâ’&WGW&âS°¢–b†ö²’&WGW&â°¢6öç7BVÆ6VBÒFFRææ÷r‚’ÒF6„Æö÷7F'FVDC°¢&WGW&âVÆ6VBÂSò¢VÆ6VBÂ3òS¢S°¢Ð ¢gVæ7F–öâF6„Æö÷‚’°¢ÆWBö²ÒfÇ6S°¢G'’°¢F6„7W7FöÔf÷&ÖE7F÷&vR‚“°¢ö²ÒF6„WfW'—F†–ær‚“°¢Ò6F6‚†R’°¢6öç6öÆRæW'&÷"„ÄôrÂwF6„WfW'—F†–ærF‡&Ws¢rÂR“°¢Ð ¢–b†ö²bbF6†VB’°¢F6†VBÒG'VS°¢6öç6öÆRæÆör„ÄôrÂtÆÂF6†W2Æ–VBr“°¢Ð ¢6WEF–ÖV÷WB‡F6„Æö÷ÂF6…&WG'”FVÆ’†ö²’“°¢Ð ¢òòÒÒÒÒÒÒÒÒÒÒFV'Vrò6öç6öÆR’ÒÒÒÒÒÒÒÒÒÐ ¢6öç7BÖöE7FG4f÷"Ò†ÖöB’Óâ‡6WBÂ&ööÒ’Óà¢6ö×WFTÖöD&6U7FG2†ÖöBÂ¶FWƒ¢‡&ööÒÇÂv–æF÷rç&ööÒ“òæ7W%FVÓòæFW‚Â6WBÂ&ööÓ¢&ööÒÇÂv–æF÷rç&öö×Ò“° ¢òò6öç6öÆS¢öÄf÷&ÖBæ–×÷'B‚rö6†ÆÆVævRvVã–÷RfÆ—VFÖöBr’ÂöÄf÷&ÖBæ7F—fR‚’ÂöÄf÷&ÖBç&VÖ÷fR‚¢v–æF÷ræg&–VæG56æF&÷‚Ò¶÷Vã¦÷Vå6VÆd6†ÆÆVævU÷WÆGF6…6W'fW$†6²‡&ööÒÇ2—°¢6öç7BFööÇ3Ö7&VFTÆö6Ä&GFÆUFööÇ2‡2Ç&ööÒÇ2ç'2’ÆVF—F÷#Ö7&VFU6æF&÷„VF—F÷'2‡2Ç&ööÒ“°¢6öç7B7G–ÆSÖFö7VÖVçBæ7&VFTVÆVÖVçB‚w7G–ÆRr“·7G–ÆRçFW‡D6öçFVçCÒrçöÂ×6W'fW"Ö†6²çöÂÖÆö6Â×&Wv–æG¶F—7Æ“¦æöæR–×÷'FçGÒs¶Fö7VÖVçBæ†VBæVæB‡7G–ÆR“·&ööÒæVÂæ6Æ74Æ—7BæFB‚wöÂ×6W'fW"Ö†6²r“°¢6öç7B–ç7FçCÖ–ç7FçDÆö6Å6WDVF—G2‡&ööÒæ&GFÆR“°¢&WGW&â·WFFR‡6æ6†÷B—·FööÇ2çWFFR‡6æ6†÷B“¶VF—F÷"æÆ–÷WB‚“·ÒÆFW7G&÷’‚—·FööÇ2æFW7G&÷’‚“¶VF—F÷"æFW7G&÷’‚“¶–ç7FçCòæFW7G&÷’‚“·7G–ÆRç&VÖ÷fR‚“·&ööÒæVÂæ6Æ74Æ—7Bç&VÖ÷fR‚wöÂ×6W'fW"Ö†6²r“·×Ó°¢×Ó°¢v–æF÷rçöÄf÷&ÖBÒ°¢–×÷'C¢‡FW‡BÂ&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ–×÷'Df÷&ÖEFW‡B‡&ööÒÂFW‡B’À¢&ç3¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’ÓâvWDÖW&vVD&ç2‡&ööÒ’À¢òòW6VgVÂv†VâF†RÖ÷fR6V&6‚æB6†÷vF÷vâw2öf÷&ÖF†VÇF—6w&VRà¢òòW‡Æ–6—B&ç2æB&W7G&–7FVBÖ÷fW2&R6W&FR6FVv÷&–W2à¢6†V6´Ö÷fS¢†Ö÷fTæÖRÂ&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ°¢6öç7Bf÷&ÖBÒ&ööÓòæ7W%FVÓòæf÷&ÖBÇÂrs°¢6öç7BFW‚Ò&ööÓòæ7W%FVÓòæFW‚ÇÂFWƒ°¢6öç7BÖ÷fRÒFW‚æÖ÷fW2ævWB†Ö÷fTæÖR“°¢–b‚Ö÷fSòæW†—7G2’&WGW&â¶f÷&ÖBÂW'&÷#¢Væ¶æ÷vâÖ÷fS¢G¶Ö÷fTæÖWÖÓ°¢6öç7B&ç2ÒvWDÖW&vVD&ç4f÷$f÷&ÖB†f÷&ÖB“°¢6öç7BVçG'’ÒvVæW&–4&æÆ—7G2ævWB†vVæW&–4&äf÷&ÖD–B†f÷&ÖB’“°¢&WGW&â¶f÷&ÖBÂÖ÷fS¢Ö÷fRææÖRÂvVæW&F–öã¢FW‚ævVâÀ¢6W'fW$&æÆ—7EfW&–f–VC¢VçG'“òçfW&–f–VBÀ¢vVæW&F–öäÆÆ÷vVC¢Ö÷fTÆÆ÷vVD'”vVæW&F–öâ†FW‚ÂÖ÷fRÂf÷&ÖB’À¢&ææVC¢6FVv÷'”&ææVB†&ç2ÂvÖ÷fW2rÆÖ÷fRæ–B’À¢&W7G&–7FVC¢&ç3òç&W7G&–7FVDÖ÷fW3òæ†2†Ö÷fRæ–B’À¢7F—fU'VÆW3¢&ç2ò²ââç&W6öÇfT6ÆW6U'VÆW2†&ç2Âf÷&ÖB•Ò¢µÒÀ¢Ó°¢ÒÀ¢òò6†÷w2&6–27W7FöÒ6ÆW6R–×Æ–6F–öç2Â'WB6–×VÆF÷"fÆ–FF–öâ—2WF†÷&—FF—fRà¢6ÆW6T&ç3¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ°¢6öç7B&ç2ÒvWDÖW&vVD&ç2‡&ööÒ“°¢–b‚&ç2’&WGW&âçVÆÃ°¢&WGW&â¶Ö÷fW3¢²ââæ&ç2æÖ÷fW5ÒÂ&–Æ—F–W3¢²ââæ&ç2æ&–Æ—F–W5ÒÂ—FV×3¢²ââæ&ç2æ—FV×5ÒÀ¢G—W3¢²ââæ&ç2çG—W5ÒÂFW&G—W3¢²ââæ&ç2çFW&G—W5×Ó°¢ÒÀ¢òòöÄf÷&ÖBæW‡Æ–â‚tG&vVÇBr“¢v†–6‚'VÆR&ç2ò&W7G&–7G2—BÂæBv†WF†W"F†R&6RÆ—7BÆöFVBà¢W‡Æ–ã¢†æÖRÂ&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ°¢6öç7Bf÷&ÖBÒ&ööÓòæ7W%FVÓòæf÷&ÖC°¢6öç7B–BÒvVæW&–4&äf÷&ÖD–B†f÷&ÖB“°¢6öç7BVçG'’Ò–BòvVæW&–4&æÆ—7G2ævWB†–B’¢çVÆÃ°¢6öç7B7ÒFW‚ç7V6–W2ævWB†æÖR“°¢–b‚7òæW†—7G2’&WGW&â¶W'&÷#¢Væ¶æ÷vâ7V6–W2"G¶æÖWÒ&Ó° ¢6öç7B6V&6‚Ò&ööÓòç6V&6ƒòæVæv–æSòçG—VE6V&6ƒ°¢6öç7BæFFW‚Ò—4æF–öæÄFW„f÷&ÖB†f÷&ÖB“°¢6öç7BF–W"ÒæFFW‚ò‡6V&6‚bbæFFW…F–W$Ö‡6V&6‚“òævWB‡7æ–B’’ÇÂr‡Væ¶æ÷vâ’r ¢f÷&ÖE7V6–W5F–W"‡6V&6‚Â7“°¢6öç7B&ç2ÒvWDÖW&vVD&ç2‡&ööÒ“°¢6öç7B&6T–BÒFô”B‡7æ&6U7V6–W2ÇÂ7ææÖR“°¢6öç7B&öf–ÆSÖVF—F÷%'VÆU&öf–ÆR†f÷&ÖBÆ&ç7ÇÆV×G”&å6V7F–öç2‚’“°¢6öç7Bf–Æ&–Æ—G“×6V&6ƒ÷ö¶VÖöäf÷&ÖTf–Æ&–Æ—G’‡6V&6‚Ç7Æf÷&ÖBÇ&öf–ÆRÆæFFWƒöæFFW…F–W$Ö‡6V&6‚“¦çVÆÂ“¦çVÆÃ°¢&WGW&â°¢f÷&ÖBÂ&6TÆ—7D–C¢–BÂ&6TÆ—7DÆöFVC¢VçG'“òæÆöFVBÂF–W"À¢f–Æ&–Æ—G“¦f–Æ&–Æ—G—ÇÂvf–Æ&ÆRrÆ–ÆÆVvÃ¦f–Æ&–Æ—G“ÓÓÒv–ÆÆVvÂrÀ¢F–W$&ææVC¢&ç2bb&ç2çF–W'2æ†2‡F–W"’À¢7V6–W4&ææVC¢&ç2bb†&ç2ç7V6–W2æ†2‡7æ–B’ÇÂ&ç2æ&6U7V6–W2æ†2†&6T–B’’À¢Væ&ææVC¢&ç2bb†&ç2çVæ&ææVBæ†2‡7æ–B’ÇÂ&ç2çVæ&ææVD&6Ræ†2†&6T–B’’À¢&W7G&–7FVC¢&ç2bb†&ç2ç&W7G&–7FVBæ†2‡7æ–B’ÇÂ&ç2ç&W7G&–7FVD&6Ræ†2†&6T–B’’À¢&ææVC¢&ç2bbf–Æ&–Æ—G’bb†—4&ææVD'”Æ—7B†&ç2Ç7ÆfÇ6RÆæFFWƒò‡F–W#ÓÓÒr‡Væ¶æ÷vâ’sòrs§F–W"“§VæFVf–æVB—ÇÂ‡6V&6‚bf6†ÆÆVævUFV6†æ–6Å&V6öâ‡7Æf÷&ÖBÆ&ç2Ç6V&6‚æFW‚Ç&öf–ÆRÆÖöãÓææFFWƒöæFFW…F–W$Ö‡6V&6‚“òævWB†Ööâæ–B“¦f÷&ÖE7V6–W5F–W"‡6V&6‚ÆÖöâ’’’’À¢&ææVEF–W'3¢&ç2ò²ââæ&ç2çF–W'5Ò¢µÒÀ¢Ó°¢ÒÀ¢'6S¢'6Tf÷&ÖD–×÷'BÀ¢'VÆS¢'6T6†ÆÆVævU'VÆRÀ¢'VÆW3¢†f÷&ÖBÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓòæf÷&ÖB’Óâf÷&ÖE'VÆUFö¶Vç2†f÷&ÖB’æÖ†÷Óâ‡²ââæ÷Æ6ö×öæVçG3¦÷æ6ö×öæVçG3òç6Æ–6R‚—ÇÆçVÆÂÇ&VF–6FS¦÷ç&VF–6FS÷²ââæ÷ç&VF–6FWÓ¦çVÆÇÒ’’À¢F–væ÷6TÖVvÖöç3¢†f÷&ÖBÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓòæf÷&ÖB’Óâ°¢6öç7B&ç2ÒvWDÖW&vVD&ç4f÷$f÷&ÖB†f÷&ÖB“°¢6öç7BVæ&ç2ÒæWr6WB†W‡Æ–6—FÇ•Væ&ææVDf÷&×2†f÷&ÖB’“°¢–b†&ç2’f÷"†6öç7B–Böb&ç2çVæ&ææVB’Væ&ç2æFB†–B“°¢6öç7BÖVv–G2Ò²ââçVæ&ç5Òæf–ÇFW"‚†–B’ÓâöÖVvòçFW7B†–B’“°¢6öç7BVæ¶æ÷vâÒÖVv–G2æf–ÇFW"‚†–B’ÓâFW‚ç7V6–W2ævWB†–B“òæW†—7G2“°¢6öç7BVçG'’ÒvVæW&–4&æÆ—7G2ævWB†vVæW&–4&äf÷&ÖD–B†f÷&ÖB’“°¢6öç7BÆVvÂÒÖVvÖöç4ÆVvÄÖVv–G2†f÷&ÖBÂvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓòæFW‚ÇÂFW‚“°¢&WGW&â¶f÷&ÖBÂ7F—fS¢—46öçfW&vVæ6TÖVvÖöç2†f÷&ÖB’ÂvVæW&F–öã¢f÷&ÖDvVæW&F–öâ†f÷&ÖB’À¢6W'fW$&æÆ—7EfW&–f–VC¢VçG'“òçfW&–f–VBÀ¢ÖVvVæ&ç3¢ÖVv–G2æÆVæwF‚Â&V6övæ—¦VDÖVv3¢ÖVv–G2æÆVæwF‚ÒVæ¶æ÷vâæÆVæwF‚À¢f—6–&ÆTÆVvÄÖVv3¢ÆVvÂç6—¦RÂÖ—76–ætg&öÔ6Æ–VçDFWƒ¢Væ¶æ÷vâÂÖöG3¢ÖöG4g&öÔf÷&ÖE7G&–ær†f÷&ÖB—Ó°¢ÒÀ¢VffV7F—fU'VÆW3¢†f÷&ÖBÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚“òæ7W%FVÓòæf÷&ÖB’Óâ°¢6öç7B7FFRÒW‡Æ–6—E'VÆU7FFR†f÷&ÖB“°¢6öç7B&ç2ÒvWDÖW&vVD&ç4f÷$f÷&ÖB†f÷&ÖB“°¢6öç7BVçG'’ÒvVæW&–4&æÆ—7G2ævWB†vVæW&–4&äf÷&ÖD–B†f÷&ÖB’“°¢&WGW&â¶7F—fS¢²ââç7FFRæ7F—fRçfÇVW2‚•ÒÂ&VÖ÷fVC¢²ââç7FFRç&VÖ÷fVEÒÀ¢&W6öÇfVC¢&ç2ò²ââç&W6öÇfT6ÆW6U'VÆW2†&ç2Âf÷&ÖB•Ò¢µÒÀ¢6W'fW$&æÆ—7EfW&–f–VC¢VçG'“òçfW&–f–VBÂvVæW&F–öã¢f÷&ÖDvVæW&F–öâ†f÷&ÖB—Ó°¢ÒÀ¢6FÆös¢‚’Óâ²ââå%TÄUô4DÄôrçfÇVW2‚•ÒæÖ‚‡'VÆR’Óâ‡²ââç'VÆWÒ’’À¢òòF†W6R&R6Æ–VçB×6–FR&Wf–Wr&÷f–FW'2Âæ÷B6ö×ÆWFR6–×VÆF÷"à¢6Æ–VçE7W÷'FVC¢‚’ÓâÔôEôDTd”ä•D”ôå2æÖ‚‡¶–BÂÆ&VÂÂ6†ÆÆVævU'VÆWÒ’Óâ‡¶–BÂÆ&VÂÂ6†ÆÆVævU'VÆWÒ’’À¢gVÆÄÆ—7E7FGW3¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ°¢6öç7B6V&6‚Ò&ööÓòç6V&6ƒòæVæv–æSòçG—VE6V&6ƒ°¢–b‚6V&6ƒòæFW‚’&WGW&â¶7F—fS¢fÇ6RÂW'&÷#¢uFVÖ'V–ÆFW"6V&6‚Væf–Æ&ÆRwÓ°¢6öç7B7F—fRÒ&ööÒç6V&6‚æVæv–æSòæf–ÇFW'3òç6öÖR‚…¶¶–æEÒ’Óâ¶–æBÓÓÒvgVÆÆÆ—7Br“°¢&WGW&â¶7F—fRÂ6öÖ&–æF–öç3¢6TgVÆÄFF‡6V&6‚’ç—'2æÆVæwF‚À¢f÷&ÖC¢&ööÒæ7W%FVÓòæf÷&ÖBÂ66†VDÖ÷fUööÇ3¢6TgVÆÄFF‡6V&6‚’ææF—fTÖ÷fW2ç6—¦WÓ°¢ÒÀ¢7F—fS¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’ÓâvWD7F—fTÖöG2‡&ööÒ’À¢G—VÖöç3¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’ÓâG—VÖöç5G—R‡&ööÒ’À¢&VÖ÷fS¢‡&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óâ&VÖ÷fT7W7FöÕ'VÆW2‡&ööÒ’À¢7FG3¢‡6WBÂ&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’Óà¢6ö×WFTÖöG4&6U7FG2†vWD7F—fTÖöG2‡&ööÒ’Â¶FWƒ¢&ööÓòæ7W%FVÓòæFW‚Â6WBÂ&öö×Ò’À¢G—W3¢‡6WBÂ&ööÒÒvWD7F—fUFVÖ'V–ÆFW%&ööÒ‚’’ÓâÖöF–f–VEG—W2†vWD7F—fTÖöG2‡&ööÒ’Â&ööÓòæ7W%FVÓòæFW‚Â6WB’À¢Ó° ¢v–æF÷råF–W%6†–gEFVÖ'V–ÆFW"Ò°¢vWEF–W%6†–gD&ö÷7BÀ¢vWE6†–gFVE7FC¢‡7V6–W2Â7FB’Óâ‡F–W%6†–gDÖöF–f–VE7FG2‡7V6–W2’ÇÂ7V6–W3òæ&6U7FG2“òå·7FEÒÀ¢vWE6†–gFVD%5C¢‡7V6–W2’Óâ°¢6öç7B7FG2ÒF–W%6†–gDÖöF–f–VE7FG2‡7V6–W2’ÇÂ7V6–W3òæ&6U7FG3°¢&WGW&â7FG2ò7VÕ7FG2‡7FG2’¢°¢ÒÀ¢vWDÖ—„æDÖVv&6U7FG3¢ÖöE7FG4f÷"„ÔôBäÔ•…ôäEôÔTt’À¢vWDÖ—„æDÖVvG—W3¢‡6WB’ÓâÖ—„æDÖVvÖöF–f–VEG—W2‡v–æF÷rç&ööÓòæ7W%FVÓòæFW‚Â6WB’À¢vWDÖ—„æDÖVvgWGW&T&–Æ—G“¢‡6WB’ÓâÖ—„æDÖVvgWGW&T&–Æ—G’‡v–æF÷rç&ööÓòæ7W%FVÓòæFW‚Â6WB’À¢vWD7&÷74WföÇWF–öä&6U7FG3¢ÖöE7FG4f÷"„ÔôBä5$õ55ôUdôÅUD”ôâ’À¢vWD7&÷74WföÇWF–öåG—W3¢‡6WB’Óâ7&÷74WföÇWF–öåG—W2‡v–æF÷rç&ööÓòæ7W%FVÓòæFW‚Â6WB’À¢vWDg&çF–4gW6–öç4&6U7FG3¢ÖöE7FG4f÷"„ÔôBäe$åD”5ôeU4”ôå2’À¢vWD&Dä&ö÷7FVD&6U7FG3¢ÖöE7FG4f÷"„ÔôBä$Eôåô$ôõ5DTB’À¢vWE66ÆVÖöç4&6U7FG3¢ÖöE7FG4f÷"„ÔôBå44ÄTÔôå2’À¢vWDvöFÇ”v–gD&6U7FG3¢vöFÇ”v–gDFöæF–öâÀ¢vWDvöFÇ”v–gD–ÆÆVvÄ6†V6¶W"À¢'6TvöFÇ”v–gE&W7G&–7FVBÀ¢—5F–W%6†–gDf÷&ÖC¢‡&ööÒ’ÓâvWD7F—fTÖöG2‡&ööÒ’æ–æ6ÇVFW2„ÔôBåD”U%õ4„”eB’À¢—4Ö—„æDÖVvf÷&ÖC¢‡&ööÒ’ÓâvWD7F—fTÖöG2‡&ööÒ’æ–æ6ÇVFW2„ÔôBäÔ•…ôäEôÔTt’À¢—4&Dä&ö÷7FVDf÷&ÖC¢‡&ööÒ’ÓâvWD7F—fTÖöG2‡&ööÒ’æ–æ6ÇVFW2„ÔôBä$Eôåô$ôõ5DTB’À¢—566ÆVÖöç4f÷&ÖC¢‡&ööÒ’ÓâvWD7F—fTÖöG2‡&ööÒ’æ–æ6ÇVFW2„ÔôBå44ÄTÔôå2’À¢—4vöFÇ”v–gDf÷&ÖBÀ¢—5F–W%6†–gDf÷&ÖBÀ¢&WVW7EE4&æÆ—7C¢‚’Óâ&WVW7D&æÆ—7B‚wG6r’À¢&WVW7Dtt&æÆ—7C¢‚’Óâ&WVW7D&æÆ—7B‚vvrr’À¢&WVW7D6öçfW&vVæ6T&æÆ—7C¢‚’Óâ&WVW7D&æÆ—7B‚v6öçbr’À¢F6„&GFÆU7FDwVW76W#¢F6„&GFÆU7FDwVW76W$vWE7FBÀ¢ö¶VÖöäÖF6†W4VffV7F—fVæW72À¢—4gVÆÇ”WföÇfVBÀ¢vWD7W7FöÕFövvÆTÖ÷fT–G3¢†¶–æBÂFW‚’ÓâvWD7W7FöÕFövvÆTÖ÷fT–G2†FW‚ÇÂv–æF÷rç&ööÓòæ7W%FVÓòæFW‚Â¶–æB’À¢vVæW&–4&æÆ—7G2À¢F6ƒ¢F6„WfW'—F†–ærÀ¢Ó° ¢òòÒÒÒÒÒÒÒÒÒÒ&ö÷BÒÒÒÒÒÒÒÒÒÐ ¢–b„•5ôDÔtUô4Ä2’°¢–b†Fö7VÖVçBç&VG•7FFSÓÓÒvÆöF–ærr–Fö7VÖVçBæFDWfVçDÆ—7FVæW"‚tDôÔ6öçFVçDÆöFVBrÆ–ç7FÆÄ6Æ4ÆöDwV&G2Ç¶öæ6S§G'VWÒ“¶VÇ6R–ç7FÆÄ6Æ4ÆöDwV&G2‚“°¢–ç7FÆÄ6Æ4öÒ‚“°¢–ç7FÆÅöÄ6Æ4W‡FVç6–öç2‚“°¢&WGW&ã°¢Ð ¢F6„Æö÷‚“°¢W6vT6ÆVåW&Â‚“°¢v–æF÷ræFDWfVçDÆ—7FVæW"‚v&Vf÷&WVæÆöBrÂW6vT6ÆVåW&Â“°¢v–æF÷ræFDWfVçDÆ—7FVæW"‚wvV†–FRrÂW6vT6ÆVåW&Â“°¢–ç7FÆÄæGW&U7v6ÖöÖöç4Æ—7FVæW"‚“°¢–ç7FÆÄgW6–öäæ–6¶æÖTÆ—7FVæW"‚“°¢–ç7FÆÅ7FöæU6÷'DÆ—7FVæW"‚“°¢–ç7FÆÄÖæÕ7VVDæ÷FTÆ—7FVæW"‚“°¢–ç7FÆÄFöÔFV6÷&F÷'2‚“°¢–ç7FÆÄ6÷fW&vU6W&F÷$f—‚‚“°¢–ç7FÆÄ6ÆV$f–ÇFW'4Æ—7FVæW"‚“°¢–ç7FÆÅfÆ–FFTÆ—7FVæW"‚“°¢&W7VÖU6VÆd6†ÆÆVævR‚“°¢–ç7FÆÄ7W7FöÔf÷&ÖDG&÷F÷väÆ—7FVæW"‚“°  §Ò’‚“° ¢Ð§Ò’‡G—VöbVç6fUv–æF÷rÓÒwVæFVf–æVBròVç6fUv–æF÷r¢v–æF÷rÀ¢G—VöbtÕövWE&W6÷W&6UFW‡BÓÓÒvgVæ7F–öâròtÕövWE&W6÷W&6UFW‡B¢çVÆÂ“° ¢ò¢W'6öæÂVF—F÷"T’f÷"æF—fR6W'fW"&GFÆRâF†R6W'fW"6†V6·2ö†6²66W72â¢ð¢†gVæ7F–öâ‚—°¢gVæ7F–öâ–ç7FÆÂ‚—°¢–b‚v–æF÷ræÇÂv–æF÷ræg&–VæG56æF&÷ƒòæGF6…6W'fW$†6²—·6WEF–ÖV÷WB†–ç7FÆÂÃ“·&WGW&ã·Ð¢6öç7B×v–æF÷ræ¶–b†åõ÷6W'fW$†6´6Æ–VçB—&WGW&ã¶åõ÷6W'fW$†6´6Æ–VçC×G'VS°¢6öç7B6W76–öç3ÖæWrÖ‚’ÇVæF–æsÖæWrÖ‚“¶ÆWB6WVVæ6SÓ°¢gVæ7F–öâ'2‡&ööÔ–BÆÖWF†öBÂââæ&w2—°¢–b‚6W76–öç2æ†2‡&ööÔ–B’—&WGW&â&öÖ—6Rç&V¦V7B„W'&÷"‚uG—Rö†6²FòVæ&ÆRF†R&GFÆR6öçG&öÇ2âr’“°¢6öç7B–CÒ²·6WVVæ6S°¢&WGW&âæWr&öÖ—6R‚‡&W6öÇfRÇ&V¦V7B“Óç°¢6öç7BF–ÖW#×6WEF–ÖV÷WB‚‚“Óç·VæF–æræFVÆWFR†–B“·&V¦V7B„W'&÷"‚uF†R&GFÆRVF—F÷"F–Bæ÷B&W7öæBâr’“·ÒÃS“°¢VæF–ærç6WB†–BÇ·&ööÔ–BÇ&W6öÇfRÇ&V¦V7BÇF–ÖW'Ò“¶ç6VæB‚r÷öÆ†6²r´¥4ôâç7G&–æv–g’‡¶–BÆÖWF†öBÆ&w7Ò’Ç&ööÔ–B“°¢Ò“°¢Ð¢gVæ7F–öâF—6&ÆR‡&ööÔ–B—°¢6öç7B3×6W76–öç2ævWB‡&ööÔ–B“¶–b‡2—·2çV“òæFW7G&÷’‚“·6W76–öç2æFVÆWFR‡&ööÔ–B“·Ð¢f÷"†6öç7B¶–BÇÖöbVæF–ær––b‡ç&ööÔ–CÓÓ×&ööÔ–B—¶6ÆV%F–ÖV÷WB‡çF–ÖW"“·ç&V¦V7B„W'&÷"‚t&GFÆRVF—F–ærF—6&ÆVBâr’“·VæF–æræFVÆWFR†–B“·Ð¢Ð¢gVæ7F–öâ6öç7VÖR‡&ööÔ–BÇ6¶WB—°¢–b‡6¶WBæVæ&ÆVCÓÓÖfÇ6R—¶F—6&ÆR‡&ööÔ–B“·&WGW&ã·Ð¢–b‡6¶WBæVæ&ÆVCÓÓ×G'VR—°¢F—6&ÆR‡&ööÔ–B“¶6öç7B&ööÓÖç&öö×5·&ööÔ–EÓ¶–b‚&ööÓòæ&GFÆR—&WGW&ã°¢6öç7B3×·&ööÖ–G3¥·&ööÔ–EÒÆ7F—fU6–FS§6¶WBç6–FRÆÆö6ÅÆ–W%6–FS§6¶WBç6–FRÆ—56†&VC§G'VRÆ†6´Væ&ÆVC§G'VRÇGW&ã£ÇGW&ç3¥µÒÆVæFVC¦fÇ6RÆ6fs§·ÒÇ6æF&÷ƒ¦çVÆÇÓ°¢2ç'3Ò†ÖWF†öBÂââæ&w2“Óç'2‡&ööÔ–BÆÖWF†öBÂââæ&w2“·6W76–öç2ç6WB‡&ööÔ–BÇ2“°¢&WGW&ã°¢Ð¢6öç7B3×6W76–öç2ævWB‡&ööÔ–B“°¢–b‡6¶WBæ–B—¶6öç7B×VæF–ærævWB‡6¶WBæ–B“¶–b‡bgç&ööÔ–CÓÓ×&ööÔ–B—·VæF–æræFVÆWFR‡6¶WBæ–B“¶6ÆV%F–ÖV÷WB‡çF–ÖW"“·6¶WBæW'&÷#÷ç&V¦V7B„W'&÷"‡6¶WBæW'&÷"’“§ç&W6öÇfR‡6¶WBç&W7VÇB“·×Ð¢6öç7B7FFS×6¶WBç7FFWÇÇ6¶WBç&W7VÇCòç6æF&÷‚bg6¶WBç&W7VÇC°¢–b‚7ÇÂ7FFR—&WGW&ã°¢2ç6æF&÷ƒ×7FFRç6æF&÷ƒ·2çGW&ã×7FFRçGW&ã·2æVæFVC×7FFRæVæFVC·2ç'VÆW3×7FFRç'VÆW7ÇÅµÓ°¢2æ6frææÖS×7FFRç6æF&÷‚ç6–FW5³ÓòææÖS·2æ6frææÖT#×7FFRç6æF&÷‚ç6–FW5³ÓòææÖS°¢6öç7B&ööÓÖç&öö×5·&ööÔ–EÓ¶–b‚&ööÓòæ&GFÆR—¶F—6&ÆR‡&ööÔ–B“·&WGW&ã·Ð¢2çV“óó×v–æF÷ræg&–VæG56æF&÷‚æGF6…6W'fW$†6²‡&ööÒÇ2“°¢2çV’çWFFR‡7FFRç6æF&÷‚“°¢Ð¢6öç7B&V6V—fSÖç&V6V—fS°¢ç&V6V—fSÖgVæ7F–öâ†FFÂââæ&w2—°¢–b‡G—VöbFFÓÒw7G&–ærr—&WGW&â&V6V—fRæ6ÆÂ‡F†—2ÆFFÂââæ&w2“°¢6öç7B6¶WG3ÕµÒÆÆ–æW3ÕµÓ¶ÆWB&ööÔ–CÒrs°¢f÷"†6öç7BÆ–æRöbFFç7Æ—B‚uÆâr’—°¢–b†Æ–æRç7F'G5v—F‚‚sâr’—&ööÔ–CÖÆ–æRç6Æ–6Rƒ“°¢–b†Æ–æRç7F'G5v—F‚‚wÆ7W7Fö×6æF&÷‡Âr’—·G'—·6¶WG2çW6‚…·&ööÔ–BÄ¥4ôâç'6R†Æ–æRç6Æ–6RƒR’•Ò“·Ö6F6‡·Ö6öçF–çVS·Ð¢Æ–æW2çW6‚†Æ–æR“°¢Ð¢6öç7B&W7VÇC×&V6V—fRæ6ÆÂ‡F†—2ÆÆ–æW2æ¦ö–â‚uÆâr’Âââæ&w2“°¢f÷"†6öç7B¶–BÇÖöb6¶WG2–6öç7VÖR†–BÇ“°¢&WGW&â&W7VÇC°¢Ó°¢ç&V6V—fRåõö÷&–v–æÃ×&V6V—fS°¢6öç7B&VÖ÷fSÖç&VÖ÷fU&ööÓ°¢ç&VÖ÷fU&ööÓÖgVæ7F–öâ†–BÂââæ&w2—¶F—6&ÆR†–B“·&WGW&â&VÖ÷fRæ6ÆÂ‡F†—2Æ–BÂââæ&w2“·Ó¶ç&VÖ÷fU&ööÒåõö÷&–v–æÃ×&VÖ÷fS°¢v–æF÷råõ÷6W'fW$†6µT“×¶Væ&ÆVC¦–CÓç6W76–öç2æ†2†–B—Ó°¢Ð¢–ç7FÆÂ‚“°§Ò’‚“°