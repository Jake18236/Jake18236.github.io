import { Scripts as Champions } from '../champions/scripts';
import { Scripts as SharedPower } from '../sharedpower/scripts';
export const Scripts: ModdedBattleScriptsData = {
 ...Champions, ...SharedPower, inherit: 'champions',
 field: {...Champions.field, ...SharedPower.field},
 pokemon: {...Champions.pokemon, ...SharedPower.pokemon},
};
