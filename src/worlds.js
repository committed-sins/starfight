// World presets: each one changes the terrain seed, light, sky, fog, ground textures, vegetation and water.
// Optional: layout ('city' = own map instead of the hill map), unlock (locked until earned), zoneName,
// hiddenFlag (the zone moves every match and must be found), zoneRadius, night (moon sky, fires, flashlight),
// viewMul (how far enemies can be spotted).
export const WORLDS = {
  green: {
    id: 'green', name: 'Grünland', seed: 7,
    sun: { elev: 24, az: 215, color: 0xffe2b8, intensity: 2.6 },
    sky: { turbidity: 2.5, rayleigh: 2.2 },
    fog: { color: 0xa9bccb, density: 0.0055 },
    hemi: [0xbfd4ff, 0x5a4a32, 0.35],
    exposure: 0.72,
    water: 'water',
    tree: 'pine', leaf: 0x2c4a26, snowyLeaves: false,
    grass: 1, grassColor: [0.32, 0.45, 0.17], grassVar: [0.12, 0.15, 0.06],
    ground: {
      grass: { base: [58, 82, 34], n: [50, 55, 20], fine: [25, 30, 0], blades: true },
      dirt: { base: [92, 74, 52], n: [70, 55, 38] },
      sand: { base: [170, 150, 110], n: [50, 45, 35] },
      rock: [1.05, 0.99, 0.9],
    },
    map: [[52, 66, 44], [140, 120, 80]], mapWater: [38, 84, 110],
    step: 'grass', ambience: 'meadow', particles: null,
  },
  desert: {
    id: 'desert', name: 'Wüste', seed: 12,
    sun: { elev: 42, az: 200, color: 0xfff0d0, intensity: 3.0 },
    sky: { turbidity: 6, rayleigh: 1.1 },
    fog: { color: 0xd9c7a6, density: 0.0062 },
    hemi: [0xe8dcc0, 0x8a6a40, 0.45],
    exposure: 0.66,
    water: 'none',                    // the river bed is dry
    tree: 'cactus', leaf: 0x4a6a34, snowyLeaves: false,
    grass: 0.12, grassColor: [0.55, 0.47, 0.26], grassVar: [0.12, 0.1, 0.06],
    ground: {
      grass: { base: [196, 160, 108], n: [40, 36, 30], fine: [14, 12, 8], ripples: true },
      dirt: { base: [150, 104, 70], n: [60, 44, 30], cracks: true },
      sand: { base: [178, 140, 98], n: [40, 34, 26] },
      rock: [1.25, 0.95, 0.72],
    },
    map: [[150, 116, 74], [96, 70, 40]], mapWater: [120, 92, 60],
    step: 'sand', ambience: 'desert', particles: 'dust',
  },
  winter: {
    id: 'winter', name: 'Winter', seed: 3,
    sun: { elev: 14, az: 225, color: 0xfff4ec, intensity: 2.1 },
    sky: { turbidity: 9, rayleigh: 3.2 },
    fog: { color: 0xc4ced8, density: 0.0085 },
    hemi: [0xd8e6ff, 0x8a96a8, 0.55],
    exposure: 0.62,
    water: 'ice',                     // frozen river: walkable, slippery look
    tree: 'pine', leaf: 0x2a4436, snowyLeaves: true,
    grass: 0, grassColor: [0.4, 0.45, 0.35], grassVar: [0.1, 0.1, 0.1],
    ground: {
      grass: { base: [222, 228, 236], n: [26, 24, 18], fine: [10, 10, 10], sparkle: true },
      dirt: { base: [176, 182, 194], n: [40, 40, 42], snowy: true },
      sand: { base: [170, 186, 200], n: [30, 30, 30] },
      rock: [0.86, 0.9, 0.98],
    },
    map: [[190, 196, 206], [235, 240, 246]], mapWater: [150, 190, 215],
    step: 'snow', ambience: 'winter', particles: 'snow',
  },
  // A completely different map, not just new weather: an abandoned city (see city.js). The flag is hidden and
  // has to be found first. Locked until the player has won enough matches (see Profile.progress).
  city: {
    id: 'city', name: 'Geisterstadt', seed: 21, layout: 'city',
    unlock: { wins: 3, text: 'Gewinne 3 Matches (Normal, Schwer oder Mehrspieler)' },
    zoneName: 'Flagge', hiddenFlag: true, zoneRadius: 4.5,
    sun: { elev: 28, az: 235, color: 0xf0e2d0, intensity: 2.1 },
    sky: { turbidity: 10, rayleigh: 0.8 },
    fog: { color: 0xa3a7a3, density: 0.0078 },
    hemi: [0xc6ccd2, 0x4a4640, 0.6],
    exposure: 0.66,
    water: 'none',
    tree: 'none', leaf: 0x3a4a2a, snowyLeaves: false,
    grass: 0.4, grassColor: [0.34, 0.38, 0.2], grassVar: [0.1, 0.12, 0.06],
    ground: {
      grass: { base: [70, 76, 46], n: [40, 40, 24], fine: [20, 20, 10], blades: true },   // weeds
      dirt: { base: [108, 102, 92], n: [50, 46, 40] },                                    // dust and rubble
      sand: { base: [66, 67, 68], n: [34, 34, 34], asphalt: true },                       // streets and paving
      rock: [0.9, 0.9, 0.9],
    },
    map: [[78, 80, 80], [40, 40, 38]], mapWater: [0, 0, 0],
    step: 'concrete', ambience: 'city', particles: 'dust',
  },  // Same streets by night: moonlight, fire barrels, a flashlight. Enemies are only seen up close, near a fire
  // or when they shoot.
  citynight: {
    id: 'citynight', name: 'Geisternacht', seed: 21, layout: 'city', night: true, viewMul: 0.5,
    unlock: { wins: 6, text: 'Gewinne 6 Matches (Normal, Schwer oder Mehrspieler)' },
    zoneName: 'Flagge', hiddenFlag: true, zoneRadius: 4.5,
    sun: { elev: 38, az: 120, color: 0x9fb2ff, intensity: 0.6 },   // the moon
    sky: { night: true },
    fog: { color: 0x0b0f18, density: 0.011 },
    hemi: [0x40507a, 0x16120e, 0.55],
    exposure: 1.05,
    water: 'none',
    tree: 'none', leaf: 0x3a4a2a, snowyLeaves: false,
    grass: 0.4, grassColor: [0.34, 0.38, 0.2], grassVar: [0.1, 0.12, 0.06],
    ground: {
      grass: { base: [70, 76, 46], n: [40, 40, 24], fine: [20, 20, 10], blades: true },   // weeds
      dirt: { base: [108, 102, 92], n: [50, 46, 40] },                                    // dust and rubble
      sand: { base: [66, 67, 68], n: [34, 34, 34], asphalt: true },                       // streets and paving
      rock: [0.9, 0.9, 0.9],
    },
    map: [[44, 48, 58], [30, 30, 34]], mapWater: [0, 0, 0],
    step: 'concrete', ambience: 'citynight', particles: null,
  },
};

export const WORLD_IDS = Object.keys(WORLDS);
