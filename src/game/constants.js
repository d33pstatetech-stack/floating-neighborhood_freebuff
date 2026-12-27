export const PALETTE = {
  amber: 0xd9a05b,
  amberBright: 0xf2c17d,
  sage: 0x6a7f54,
  iron: 0x3c3332,
  rock: 0x825c43,
  canvas: 0xbfafa0,
  haze: 0x9bb0bc,
  sky: 0x7f9db2,
  horizon: 0xefd4ae,
  sun: 0xffd9a1,
  fog: 0xd4bfa4,
  cream: 0xefe6d4,
  rust: 0xb85f3d,
  steel: 0x4a5254,
  wood: 0x6f5139,
  darkWood: 0x4a3527,
  rope: 0x2e2823,
};

export const CSS = {
  amber: "#d9a05b",
  sage: "#8ea273",
  cream: "#efe6d4",
  rust: "#d36f4a",
  haze: "#9bb0bc",
};

export const RIVALS = [
  {
    id: "bramble",
    numeral: "I",
    name: "Bramble Row",
    family: "The Kettle clan",
    flavor: "Green shutters, long memories. They kept their gardens — and their cannons.",
    scale: 0.93,
    hull: 112,
    militia: 16,
    volley: 2,
    fireCooldown: 3.1,
    shellDamage: 5.2,
    speed: 0.075,
    orbitRadius: 29,
    altOffset: 0.6,
    accent: "#d9a05b",
    flagAccent: "#d9a05b",
    flagField: "#3d4b46",
    envelope: { base: "#b5ad9d", panel: "#c6bdab", stripe: "#6e8358", trim: "#dccfb6", seam: "#6b5b4c" },
    walls: ["#b7b29f", "#c7bca4", "#9ca391", "#d2c5aa", "#a9a38f"],
    roofs: ["#4d4340", "#5a4a3e", "#3f4741", "#66503f"],
    flags: ["#6e8358", "#d9a05b"],
    tactic: { kind: "barrage", name: "Kettle barrage", short: "Kettle barrage — keep moving", every: 2, telegraph: 1.2 },
    loot: { scrap: 60, supplies: 36, fuel: 14 },
    seed: 11,
  },
  {
    id: "cinder",
    numeral: "II",
    name: "Cinder Heights",
    family: "The Ashby works",
    flavor: "A boiler on every porch. They burn what they find and shoot at what moves.",
    scale: 1.01,
    hull: 168,
    militia: 23,
    volley: 3,
    fireCooldown: 2.85,
    shellDamage: 5.6,
    speed: 0.085,
    orbitRadius: 30,
    altOffset: 1.4,
    accent: "#d36f4a",
    flagAccent: "#d36f4a",
    flagField: "#3c2d2a",
    envelope: { base: "#a08d7c", panel: "#b29d8a", stripe: "#b85f3d", trim: "#d6c1a6", seam: "#5d4a3d" },
    walls: ["#b4a38f", "#9c9082", "#c1b198", "#8e8a80", "#b79a80"],
    roofs: ["#5b4138", "#6e4c3a", "#473c37", "#7b573e"],
    flags: ["#b85f3d", "#e2cba7"],
    tactic: { kind: "incendiary", name: "Fire pots", short: "Fire pots burn ground — move clear", every: 3, telegraph: 1.05 },
    loot: { scrap: 82, supplies: 48, fuel: 20 },
    seed: 27,
  },
  {
    id: "gilded",
    numeral: "III",
    name: "Gilded Oaks",
    family: "Mayor Pryce's set",
    flavor: "The oldest and proudest block in the sky. Their lawns are immaculate. Their garrison is not.",
    scale: 1.1,
    hull: 236,
    militia: 34,
    volley: 3,
    fireCooldown: 2.55,
    shellDamage: 6.1,
    speed: 0.09,
    orbitRadius: 31,
    altOffset: 1.0,
    accent: "#d9b36a",
    flagAccent: "#d9b36a",
    flagField: "#2f4d52",
    envelope: { base: "#c9b99f", panel: "#d9c9ad", stripe: "#3f686d", trim: "#e8dcc2", seam: "#6c5a48" },
    walls: ["#d2c9b6", "#bfc5ad", "#ddd0b5", "#aebcb6", "#c9b497"],
    roofs: ["#3f5256", "#4a4541", "#6a5641", "#3c4a45"],
    flags: ["#3f686d", "#d9b36a"],
    tactic: { kind: "cut", name: "Marine boarders", short: "Marines cut hooks — board fast", every: 0, telegraph: 1.3 },
    loot: { scrap: 112, supplies: 66, fuel: 28 },
    seed: 43,
  },
];

// One-time fittings chosen after each win. Each one lasts for the rest of the voyage.
export const FITTINGS = [
  { id: "grapeshot", name: "Brass grapeshot", desc: "Grapeshot kills +1 in every volley." },
  { id: "powder", name: "Powder monkey", desc: "Grapeshot reloads 28% faster." },
  { id: "winch", name: "Greased winch", desc: "Grappling hooks haul 45% faster." },
  { id: "balloon", name: "Extra burner", desc: "One more fire balloon can stay aloft." },
  { id: "board", name: "Boatswain's call", desc: "Boarding costs 2 supplies fewer." },
  { id: "braces", name: "Timber braces", desc: "Hull ceiling +20, patched in now." },
  { id: "zeppelin", name: "Bomb racks", desc: "War zeppelins carry one more bomb." },
  { id: "flak", name: "Flak skirts", desc: "Flak and fire chip 28% less ground." },
];

export const PLAYER_LOOK = {
  accent: "#d9a05b",
  flagAccent: "#d9a05b",
  flagField: "#3a4644",
  envelope: { base: "#bfae9c", panel: "#cfc0ad", stripe: "#d9a05b", trim: "#e5d6be", seam: "#6e5a49" },
  walls: ["#c8bda5", "#aab3a0", "#cabd9f", "#9ba6a4", "#d3c6ad"],
  roofs: ["#4d3c35", "#5d4739", "#3e4642", "#6d4c38"],
  flags: ["#d9a05b", "#e8d7b5"],
  seed: 5,
};

export const GAME = {
  ALT_BASE: 16,
  ALT_PER_DIFF: 0.3,
  ALT_MIN: 10,
  ALT_MAX: 38,
  GROUND_FIRE_ALT: 21.3,
  CANNON_RANGE: 48,
  GRAPPLE_RANGE: 34,
  PULL_TETHER: 14.6,
  BOARD_DIST: 16.5,
  ARENA_X: 27,
  ARENA_Z: 23,
  START_RESOURCES: { scrap: 42, supplies: 38, fuel: 26, crew: 24 },
  COSTS: {
    repairHull: { scrap: 16 },
    rebuildGround: { scrap: 20, supplies: 8 },
    recruitCrew: { supplies: 6 },
    board: { supplies: 4 },
    balloon: { fuel: 1 },
    zeppelin: { fuel: 2, scrap: 6 },
  },
  HARD: { hull: 1.25, militia: 1.25, damage: 1.2, cooldown: 0.88, loot: 1.25 },
};

// Weather: wind pushes both blocks, and drifting cloud banks block line of sight.
export const WEATHER = {
  WIND_DRIFT: 1.5, // m/s push on the player at full strength
  RIVAL_DRIFT: 0.75, // m/s push on the rival block
  CLOUD_RADIUS: 6.2,
  CLOUD_Y: 20.6,
  CLOUD_REACH: 5.6, // how far above and below a bank still hides a block
  CLOUD_VIS: 0.78, // share of the bank radius that hides a block
};

// Rival boarding raids: their marines swing across and land on Harrow Lane.
export const DEFENSE = {
  WARN: 1.8, // seconds of warning before the raiders land
  GUARD_SHARE: 0.35, // share of crew that stands to defend the deck
  GUARD_MIN: 2,
  GUARD_MAX: 8,
  RAIDER_SHARE: 0.22, // share of rival militia in the raiding party
  RAIDER_MIN: 3,
  RAIDER_MAX: 8,
  ROUND_TIME: 0.62,
  GUARD_KILL_RATE: 0.05, // raiders killed per guard per round
  RAIDER_KILL_RATE: 0.06, // guard lost per raider per round
  GRAPESHOT_BASE: 3,
  GRAPESHOT_FLIGHT: 0.3,
  GRAPESHOT_COOLDOWN: 0.95,
  FIRST_RAID: 13, // seconds in the fight before the first raid
  RAID_COOLDOWN: 19, // seconds between raids
};

// Boarding: crew land on a chosen part of the rival deck, then trade blows in rounds.
export const BOARDING = {
  ROUND_TIME: 0.62,
  PARTY_KILL_RATE: 0.07, // militia killed per boarder per clash
  MILITIA_KILL_RATE: 0.05, // crew lost per militia per clash
  GRAPESHOT_BASE: 3,
  GRAPESHOT_COOLDOWN: 0.95,
  GRAPESHOT_FLIGHT: 0.3, // seconds from the guns firing to the shot landing on deck
  SWIVEL_WINDOW: 2.5, // seconds a swivel gun crew needs to fire
  SWIVEL_CREW_KILL: 2, // crew lost when the swivel gun fires
  WAVER_SHARE: 1 / 3, // militia waver once they fall below this share
  WAVER_MUL: 0.75, // their hit rate once they waver
  CREW_PER_FIGURE: 2.4,
  MILITIA_PER_FIGURE: 2.6,
  MAX_OURS_FIGURES: 10,
  MAX_FOE_FIGURES: 12,
  // Clash camera: frame the chosen landing zone from the rival's front (player side).
  CAMERA: {
    lookY: 0.78, // local height on the deck that the clash camera looks at
    lookZ: -0.18,
    weight: 0.9, // how far the look-at slides from the midpoint to the chosen zone
    side: 0.74, // angle off the rival's front normal (radians) for a three-quarter view
    el: 0.1, // extra elevation during the clash
    desktopBase: 10.4,
    desktopSlope: 0.08,
    portraitBase: 15.5,
    portraitSlope: 0.24,
    narrowAspect: 1.2,
    minR: 9.2,
  },
  ZONES: [
    { key: "rig", label: "Zeppelin lines", short: "militia hit softer, guns silent", effect: "Cut their rigging — militia hit softer and their cannons fall silent", partyMul: 1, militiaMul: 0.68, grapBonus: 0, firstStrike: 0, cx: -2.0 },
    { key: "street", label: "High street", short: "boarders hit 30% harder", effect: "Head-on push — your boarders hit 30% harder", partyMul: 1.3, militiaMul: 1, grapBonus: 0, firstStrike: 0, cx: 0 },
    { key: "guns", label: "Gun deck", short: "grapeshot kills +2, landing volley −2", effect: "Spike their guns — the landing volley drops 2 militia and grapeshot kills 2 more", partyMul: 1, militiaMul: 1, grapBonus: 2, firstStrike: 2, cx: 2.0 },
  ],
};

export const DEPTH = {
  player: 10,
  rival: 20,
  rope: 30,
  fx: 40,
};
