/** Outer-zone shoreline sites traced from the detailed painted map.
 * Dock coordinates remain on open land; the quay offset places the enlarged sprite at the water's edge. */
export interface DockShoreSite {
  zone: number; oldX: number; oldY: number; x: number; y: number;
  quayX: number; quayY: number; back: boolean; mirror: boolean; water: number;
}
export const DOCK_SHORE_SITES: readonly DockShoreSite[] = [
  { zone:0, oldX:7704, oldY:408, x:7720, y:368, quayX:0, quayY:0, back:true, mirror:false, water:40 },
  { zone:0, oldX:8920, oldY:504, x:8944, y:480, quayX:0, quayY:0, back:true, mirror:false, water:41 },
  { zone:0, oldX:8568, oldY:472, x:8548, y:440, quayX:12, quayY:-8, back:true, mirror:false, water:51 },
  { zone:0, oldX:8152, oldY:440, x:8156, y:400, quayX:4, quayY:-16, back:true, mirror:false, water:56 },
  { zone:0, oldX:9496, oldY:632, x:9512, y:592, quayX:0, quayY:0, back:true, mirror:false, water:36 },
  { zone:0, oldX:9848, oldY:728, x:9864, y:696, quayX:0, quayY:0, back:true, mirror:false, water:45 },
  { zone:0, oldX:10296, oldY:920, x:10312, y:880, quayX:0, quayY:0, back:true, mirror:false, water:49 },
  { zone:0, oldX:11480, oldY:1432, x:11504, y:1400, quayX:0, quayY:-8, back:true, mirror:false, water:54 },
  { zone:1, oldX:13720, oldY:4856, x:13748, y:4816, quayX:4, quayY:-8, back:true, mirror:false, water:47 },
  { zone:1, oldX:13592, oldY:4344, x:13628, y:4352, quayX:28, quayY:-8, back:true, mirror:false, water:62 },
  { zone:1, oldX:13272, oldY:3384, x:13316, y:3408, quayX:20, quayY:-8, back:true, mirror:false, water:66 },
  { zone:1, oldX:13080, oldY:3032, x:13124, y:3040, quayX:20, quayY:-16, back:true, mirror:false, water:65 },
  { zone:2, oldX:12312, oldY:8856, x:13871, y:5725, quayX:16, quayY:4, back:false, mirror:false, water:53 },
  { zone:2, oldX:13816, oldY:5720, x:13871, y:5725, quayX:16, quayY:4, back:false, mirror:false, water:53 },
  { zone:3, oldX:8216, oldY:10456, x:8175, y:10493, quayX:8, quayY:36, back:false, mirror:false, water:64 },
  { zone:3, oldX:7704, oldY:10488, x:7679, y:10525, quayX:0, quayY:52, back:false, mirror:false, water:77 },
  { zone:4, oldX:2872, oldY:9272, x:2873, y:9309, quayX:-16, quayY:44, back:false, mirror:true, water:76 },
  { zone:4, oldX:3896, oldY:9816, x:3849, y:9837, quayX:-16, quayY:52, back:false, mirror:true, water:81 },
  { zone:4, oldX:5528, oldY:10328, x:5489, y:10349, quayX:0, quayY:36, back:false, mirror:true, water:64 },
  { zone:4, oldX:5912, oldY:10392, x:5873, y:10413, quayX:0, quayY:44, back:false, mirror:true, water:67 },
  { zone:4, oldX:6936, oldY:10552, x:6937, y:10589, quayX:-16, quayY:36, back:false, mirror:true, water:68 },
  { zone:5, oldX:2264, oldY:8664, x:2217, y:8653, quayX:-16, quayY:20, back:false, mirror:true, water:68 },
  { zone:5, oldX:1336, oldY:7416, x:1305, y:7453, quayX:-16, quayY:12, back:false, mirror:true, water:57 },
  { zone:5, oldX:856, oldY:5848, x:825, y:5833, quayX:-32, quayY:0, back:false, mirror:true, water:67 },
  { zone:5, oldX:824, oldY:5496, x:793, y:5481, quayX:-24, quayY:0, back:false, mirror:true, water:65 },
  { zone:6, oldX:920, oldY:4760, x:864, y:4816, quayX:-32, quayY:-8, back:true, mirror:true, water:67 },
  { zone:6, oldX:1720, oldY:2712, x:1672, y:2696, quayX:0, quayY:-8, back:true, mirror:true, water:51 },
  { zone:6, oldX:2424, oldY:2008, x:2400, y:1976, quayX:-8, quayY:-16, back:true, mirror:true, water:59 },
  { zone:7, oldX:4184, oldY:920, x:4144, y:904, quayX:0, quayY:-16, back:true, mirror:true, water:54 },
  { zone:7, oldX:3128, oldY:1496, x:3104, y:1448, quayX:0, quayY:-16, back:true, mirror:true, water:53 },
  { zone:7, oldX:3832, oldY:1080, x:3816, y:1048, quayX:-16, quayY:-16, back:true, mirror:true, water:57 },
  { zone:7, oldX:3448, oldY:1304, x:3376, y:1296, quayX:0, quayY:0, back:true, mirror:true, water:57 },
  { zone:7, oldX:5496, oldY:568, x:5480, y:536, quayX:0, quayY:0, back:true, mirror:true, water:47 },
  { zone:7, oldX:6008, oldY:472, x:6008, y:440, quayX:0, quayY:-16, back:true, mirror:true, water:52 },
  { zone:7, oldX:6680, oldY:408, x:6656, y:376, quayX:0, quayY:0, back:true, mirror:true, water:44 },
  { zone:7, oldX:7032, oldY:376, x:7016, y:320, quayX:0, quayY:0, back:true, mirror:true, water:36 },
];

const byOld = new Map<string, DockShoreSite>();
const byNew = new Map<string, DockShoreSite>();
for (const s of DOCK_SHORE_SITES) {
  byOld.set(s.zone + ':' + s.oldX + ',' + s.oldY, s);
  byNew.set(s.zone + ':' + s.x + ',' + s.y, s);
}
export function migratedDockShore(d: { zoneId: number; x: number; y: number }): DockShoreSite | undefined {
  return byOld.get(d.zoneId + ':' + d.x + ',' + d.y);
}
export function dockShoreSite(d: { zoneId: number; x: number; y: number }): DockShoreSite | undefined {
  return byNew.get(d.zoneId + ':' + d.x + ',' + d.y);
}
