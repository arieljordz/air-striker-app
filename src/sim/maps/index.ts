import type { MapName } from '../../shared/protocol';
import { coralIslands } from './coral-islands';
import { frostPeaks } from './frost-peaks';
import { neonHarbor } from './neon-harbor';
import { redCanyon } from './red-canyon';
import type { MapData } from './types';

/** Every place. A new one needs its own file, a line here and its name in shared/protocol.ts. */
export const PLACES: Record<MapName, MapData> = {
  'coral-islands': coralIslands,
  'red-canyon': redCanyon,
  'frost-peaks': frostPeaks,
  'neon-harbor': neonHarbor,
};
