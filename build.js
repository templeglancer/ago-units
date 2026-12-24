#!/usr/bin/env node
// AGO Unit Compendium builder.
// Parses ../data/text/export_units.txt (names/descriptions, UTF-16LE) and
// ../data/export_descr_unit.txt (stats) and writes a self-contained index.html.
// Re-run after any mod update:  node build.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { readPublished, dataProblems, questCount } = require('./guard');

// The mod's folder: AGO_MOD_ROOT, or the folder this repo sits in.
const MOD_ROOT = process.env.AGO_MOD_ROOT ? path.resolve(process.env.AGO_MOD_ROOT) : path.join(__dirname, '..');
for (const f of ['data/export_descr_unit.txt', 'eopData/config/uiCfg.json', 'AGO.cfg']) {
  if (!fs.existsSync(path.join(MOD_ROOT, f))) {
    console.error(`${MOD_ROOT} is not an AGO mod folder: ${f} is missing. Set AGO_MOD_ROOT to the mod's folder.`);
    process.exit(1);
  }
}
const UNITS_TXT = path.join(MOD_ROOT, 'data', 'text', 'export_units.txt');
const EDU_TXT = path.join(MOD_ROOT, 'data', 'export_descr_unit.txt');
const EOP_SCRIPTS = path.join(MOD_ROOT, 'eopData', 'eopScripts');
const PROJ_TXT = path.join(MOD_ROOT, 'data', 'descr_projectile.txt');
const MOUNT_TXT = path.join(MOD_ROOT, 'data', 'descr_mount.txt');
const EDB_TXT = path.join(MOD_ROOT, 'data', 'export_descr_buildings.txt');
const BUILDINGS_TXT = path.join(MOD_ROOT, 'data', 'text', 'export_buildings.txt');
const SM_FACTIONS_TXT = path.join(MOD_ROOT, 'data', 'descr_sm_factions.txt');
const MERC_TXT = path.join(MOD_ROOT, 'data', 'world', 'maps', 'campaign', 'imperial_campaign', 'descr_mercenaries.txt');
const GUILDS_TXT = path.join(MOD_ROOT, 'data', 'export_descr_guilds.txt');
const CAMPAIGN_DESCR_TXT = path.join(MOD_ROOT, 'data', 'text', 'campaign_descriptions.txt');
const FACTION_SYMBOL_DIR = path.join(MOD_ROOT, 'data', 'ui', 'faction_symbols');
const OUT_FHTML = path.join(__dirname, 'factions.html');
const OUT_FPICS = path.join(__dirname, 'factionpics');
const CARD_DIR = path.join(MOD_ROOT, 'data', 'ui', 'units', 'mercs');
const PORTRAIT_DIR = path.join(MOD_ROOT, 'data', 'ui', 'unit_info', 'merc');
const OUT_HTML = path.join(__dirname, 'units.html');
const OUT_BHTML = path.join(__dirname, 'buildings.html');
const OUT_PORTRAITS = path.join(__dirname, 'portraits');
const OUT_CARDS = path.join(__dirname, 'cards');
const OUT_BPICS = path.join(__dirname, 'buildingpics');
const REGIONS_TXT = path.join(MOD_ROOT, 'data', 'world', 'maps', 'base', 'descr_regions.txt');
const STRAT_TXT = path.join(MOD_ROOT, 'data', 'world', 'maps', 'campaign', 'imperial_campaign', 'descr_strat.txt');
const REGION_NAMES_TXT = path.join(MOD_ROOT, 'data', 'text', 'imperial_campaign_regions_and_settlement_names.txt');
const RELIGIONS_TXT = path.join(MOD_ROOT, 'data', 'text', 'religions.txt');
const REBELS_TXT = path.join(MOD_ROOT, 'data', 'descr_rebel_factions.txt');
const REBELS_TEXT_TXT = path.join(MOD_ROOT, 'data', 'text', 'rebel_faction_descr.txt');
const OUT_RHTML = path.join(__dirname, 'regions.html');
const HISTEV_TXT = path.join(MOD_ROOT, 'data', 'text', 'historic_events.txt');
const OUT_AHTML = path.join(__dirname, 'annals.html');
// EDU type names (lowercased) to omit — the author's own custom units, which
// don't belong in a compendium of the game's original data. Content ported
// from the EUR mod is excluded too, via the manifest kept next to this file
// (eur-port-exclude.json); register every EUR-ported unit there.
const EXCLUDE_UNITS = new Set(['guards of the fountain']);
try {
  const eurPort = JSON.parse(fs.readFileSync(path.join(__dirname, 'eur-port-exclude.json'), 'utf8'));
  for (const t of eurPort.units || []) EXCLUDE_UNITS.add(t.trim().toLowerCase());
} catch (e) {
  console.warn('warning: eur-port-exclude.json not readable, EUR-ported units would appear on the site:', e.message);
}
// Hidden resources that describe terrain rather than territory. A pool gated on
// one of these is still home recruitment — a coastal faction builds ships in its
// own ports from turn one — unlike a pool gated on a named province, which means
// "once you have taken somebody else's land".
const TERRAIN_HR = new Set(['coast', 'boats', 'mountains', 'forest', 'grassland', 'barren', 'frozenlands']);

const TRAITS_TXT = path.join(MOD_ROOT, 'data', 'export_descr_character_traits.txt');
const ANCS_TXT = path.join(MOD_ROOT, 'data', 'export_descr_ancillaries.txt');
const VNVS_TXT = path.join(MOD_ROOT, 'data', 'text', 'export_VnVs.txt');
const ANC_TEXT_TXT = path.join(MOD_ROOT, 'data', 'text', 'export_ancillaries.txt');
const ANC_IMG_DIR = path.join(MOD_ROOT, 'data', 'ui', 'ancillaries');
const OUT_CHTML = path.join(__dirname, 'characters.html');
const OUT_APICS = path.join(__dirname, 'ancpics');

// ------------------------------------------------------------- TGA -> PNG

function decodeTga(buf) {
  const idLen = buf[0];
  const type = buf[2];
  const w = buf.readUInt16LE(12);
  const h = buf.readUInt16LE(14);
  const bpp = buf[16];
  const topDown = (buf[17] & 0x20) !== 0;
  if ((type !== 2 && type !== 10) || (bpp !== 24 && bpp !== 32)) return null;
  const bytes = bpp / 8;
  const out = Buffer.alloc(w * h * 4);
  let off = 18 + idLen;
  let p = 0;
  const putPixel = () => {
    out[p * 4] = buf[off + 2];     // R (TGA stores BGR[A])
    out[p * 4 + 1] = buf[off + 1]; // G
    out[p * 4 + 2] = buf[off];     // B
    out[p * 4 + 3] = bytes === 4 ? buf[off + 3] : 255;
    p += 1;
  };
  const total = w * h;
  if (type === 2) {
    while (p < total) { putPixel(); off += bytes; }
  } else {
    while (p < total) {
      const head = buf[off];
      off += 1;
      const count = (head & 0x7f) + 1;
      if (head & 0x80) {
        for (let i = 0; i < count; i++) putPixel();
        off += bytes;
      } else {
        for (let i = 0; i < count; i++) { putPixel(); off += bytes; }
      }
    }
  }
  if (!topDown) {
    const flipped = Buffer.alloc(out.length);
    for (let y = 0; y < h; y++) out.copy(flipped, y * w * 4, (h - 1 - y) * w * 4, (h - y) * w * 4);
    return { w, h, rgba: flipped };
  }
  return { w, h, rgba: out };
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(typeStr, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(typeStr, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng({ w, h, rgba }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildCardIndex() {
  const index = {};
  if (!fs.existsSync(CARD_DIR)) return index;
  for (const f of fs.readdirSync(CARD_DIR)) {
    const m = f.match(/^#(.+)\.tga$/i);
    if (m) index[m[1].toLowerCase()] = path.join(CARD_DIR, f);
  }
  return index;
}

function buildPortraitIndex() {
  const index = {};
  if (!fs.existsSync(PORTRAIT_DIR)) return index;
  for (const f of fs.readdirSync(PORTRAIT_DIR)) {
    const m = f.match(/^(.+)_info\.tga$/i);
    if (m) index[m[1].toLowerCase()] = path.join(PORTRAIT_DIR, f);
  }
  return index;
}

// Converts a TGA to <outDir>/<dict>.png (skipped when up to date).
// Returns the relative href, or '' on failure. The PNG is only queued here:
// nothing may reach the disk before the data guard has passed.
const pendingImages = new Map(); // outFile -> PNG buffer
function exportImage(tgaFile, dict, outDir, hrefBase) {
  const safe = dict.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const outFile = path.join(outDir, safe + '.png');
  const href = hrefBase + '/' + safe + '.png';
  if (pendingImages.has(outFile)) return href;
  try {
    if (fs.existsSync(outFile) && fs.statSync(outFile).mtimeMs >= fs.statSync(tgaFile).mtimeMs) {
      return href;
    }
    const tga = decodeTga(fs.readFileSync(tgaFile));
    if (!tga) return '';
    pendingImages.set(outFile, encodePng(tga));
    return href;
  } catch {
    return '';
  }
}

const exportPortrait = (tgaFile, dict) => exportImage(tgaFile, dict, OUT_PORTRAITS, 'portraits');
const exportCard = (tgaFile, dict) => exportImage(tgaFile, dict, OUT_CARDS, 'cards');

// ---------------------------------------------------------------- names file

function parseExportUnits(file) {
  let text = fs.readFileSync(file, 'utf16le');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const entries = {};
  let tag = null;
  let buf = [];
  const flush = () => {
    if (tag !== null) entries[tag.toLowerCase()] = buf.join('\n').trim();
    tag = null;
    buf = [];
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^﻿/, '');
    if (line.startsWith('¬')) { flush(); continue; } // ¬ separators / faction banners
    const m = line.match(/^\{([^}]+)\}(.*)$/);
    if (m) {
      flush();
      tag = m[1].trim();
      if (m[2].trim()) buf.push(m[2].trim());
    } else if (tag !== null && line.trim()) {
      buf.push(line.trim());
    }
  }
  flush();
  return entries;
}

// ------------------------------------------------------------------ EDU file

const SECTION_NAMES = {
  'rebel bg': 'Rebel Bodyguards',
  'gondor': 'Gondor',
  'dol amroth': 'Dol Amroth',
  'rohan': 'Rohan',
  'breeland and the shire': 'Bree-land & the Shire',
  'dale': 'Dale',
  'anduin': 'Vale of Anduin',
  'khazad dum': 'Khazad-dûm',
  'erebor': 'Erebor',
  'ered-luin': 'Ered Luin',
  'high elves': 'High Elves',
  'thranduil': 'Woodland Realm',
  'lorien': 'Lórien',
  'dorwinion': 'Dorwinion',
  'enedwaith': 'Enedwaith',
  'dunland': 'Dunland',
  'mordor': 'Mordor',
  'dol guldur': 'Dol Guldur',
  'isengard': 'Isengard',
  'gundabad': 'Gundabad',
  'moria': 'Moria',
  'angmar': 'Angmar',
  'umbar': 'Umbar',
  'harad': 'Harad',
  'easterlings': 'Easterlings (Rhûn)',
  'khand': 'Khand',
  'creatures': 'Creatures',
  'rebels': 'Rebels',
  'mercenaries': 'Mercenaries',
  'siege units': 'Siege Units',
  'ships': 'Ships',
  'miscellaneous': 'Miscellaneous',
};

function sectionDisplayName(raw) {
  let key = raw
    .trim()
    .toLowerCase()
    .replace(/d[^a-z]*nedain/i, 'dunedain'); // mojibake-proof Dúnedain
  if (key === 'northern dunedain') return 'Northern Dúnedain';
  if (SECTION_NAMES[key]) return SECTION_NAMES[key];
  return raw
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function splitCsv(value) {
  return value.split(',').map((s) => s.trim());
}

function parseWeapon(value) {
  // attack, charge, missile, range, ammo, weapon_type, tech, damage, sound, [fx,] delay, skel
  const p = splitCsv(value);
  return {
    attack: Number(p[0]),
    charge: Number(p[1]),
    missile: p[2],
    range: Number(p[3]),
    ammo: Number(p[4]),
    type: p[5],
  };
}

function parseEdu(file) {
  return parseEduText(fs.readFileSync(file, 'latin1'), 'Miscellaneous');
}

function parseEduText(text, startSection) {
  const units = [];
  let section = startSection;
  let u = null;
  const push = () => {
    if (u) units.push(u);
    u = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const header = line.match(/^;#{10,}\s*([^#]+?)\s*#+\s*$/);
    if (header && /[a-zA-Z]/.test(header[1])) {
      section = sectionDisplayName(header[1]);
      continue;
    }
    if (line.startsWith(';') || !line.trim()) continue;
    const kv = line.match(/^([a-z_][a-z_ 0-9]*?)\s{2,}(.*)$/i) || line.match(/^(\S+)\s+(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim().toLowerCase();
    const value = kv[2].split(';')[0].trim(); // strip inline comments
    if (key === 'type') {
      push();
      u = { type: value, section, attributes: [], officers: 0 };
      continue;
    }
    if (!u) continue;
    switch (key) {
      case 'dictionary': u.dict = value; break;
      case 'category': u.category = value; break;
      case 'class': u.class = value; break;
      case 'soldier': {
        const p = splitCsv(value);
        u.men = Number(p[1]);
        u.extras = Number(p[2]);
        break;
      }
      case 'officer': u.officers += 1; break;
      case 'mount': u.mount = value; break;
      case 'engine': u.engine = value; break;
      case 'ship': u.ship = value; break;
      case 'attributes': u.attributes = splitCsv(value); break;
      case 'formation': u.formations = splitCsv(value).slice(5).filter((f) => f && f !== 'square'); break;
      case 'mount_effect': u.mountEffect = value; break;
      case 'move_speed_mod': u.moveSpeed = Number(value); break;
      case 'ownership': u.ownership = splitCsv(value); break;
      case 'era 0': u.era0 = splitCsv(value)[0]; break;
      case 'armour_ug_levels': u.armourUg = splitCsv(value).map(Number); break;
      case 'stat_health': {
        const p = splitCsv(value);
        u.hp = Number(p[0]);
        u.hpMount = Number(p[1] || 0);
        break;
      }
      case 'stat_pri': u.pri = parseWeapon(value); break;
      case 'stat_sec': u.sec = parseWeapon(value); break;
      case 'stat_pri_attr': u.priAttr = value === 'no' ? [] : splitCsv(value); break;
      case 'stat_sec_attr': u.secAttr = value === 'no' ? [] : splitCsv(value); break;
      case 'stat_pri_armour': {
        const p = splitCsv(value);
        u.armour = Number(p[0]);
        u.skill = Number(p[1]);
        u.shield = Number(p[2]);
        u.armourMat = p[3];
        break;
      }
      case 'stat_mental': {
        const p = splitCsv(value);
        u.morale = Number(p[0]);
        u.discipline = p[1];
        u.training = p[2];
        u.lockMorale = p.includes('lock_morale');
        break;
      }
      case 'stat_ground': u.ground = splitCsv(value).map(Number); break;
      case 'stat_heat': u.heat = Number(value); break;
      case 'stat_charge_dist': u.chargeDist = Number(value); break;
      case 'stat_cost': {
        const p = splitCsv(value).map(Number);
        u.turns = p[0];
        u.cost = p[1];
        u.upkeep = p[2];
        break;
      }
      default: break;
    }
  }
  push();
  return units;
}

// ------------------------------------------------------ reference data

// descr_projectile.txt: the ammunition fired by every missile weapon.
function parseProjectiles(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let p = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const line = raw.split(';')[0].trimEnd();
    if (!line.trim()) continue;
    const head = line.match(/^projectile\s+(\S+)/);
    if (head) { p = out[head[1].toLowerCase()] = { name: head[1], flags: [] }; continue; }
    if (!p) continue;
    const kv = line.trim().match(/^(\S+)\s*(.*)$/);
    if (!kv) continue;
    const v = kv[2].trim();
    switch (kv[1].toLowerCase()) {
      case 'damage': p.damage = Number(v); break;
      case 'mass': p.mass = Number(v); break;
      case 'accuracy_vs_units': p.accuracy = Number(v); break;
      case 'velocity': p.velocity = v.split(/\s+/).map(Number); break;
      case 'fiery': p.flags.push('fire'); break;
      case 'body_piercing': p.flags.push('body-piercing'); break;
      case 'area_effect': p.flags.push('area effect'); break;
      default: break;
    }
  }
  // name-derived specials (matches the in-game tooltips driven by EOP)
  for (const p2 of Object.values(out)) {
    const n = p2.name.toLowerCase();
    if (n.includes('poison')) p2.flags.push('poison');
    if (n.includes('silverthorn')) p2.flags.push('silverthorn');
    if (n.includes('multi')) p2.flags.push('splitshot');
  }
  return out;
}

// descr_mount.txt: every horse/warg/beast design ridden in the mod.
function parseMounts(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let m = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const line = raw.split(';')[0].trimEnd();
    if (!line.trim()) continue;
    const head = line.match(/^type\s+(.+)$/);
    if (head) { m = out[head[1].trim().toLowerCase()] = { name: head[1].trim(), riders: 1 }; continue; }
    if (!m) continue;
    const kv = line.trim().match(/^(\S+)\s+(.*)$/);
    if (!kv) continue;
    const v = kv[2].trim();
    switch (kv[1].toLowerCase()) {
      case 'class': m.class = v; break;
      case 'mass': m.mass = Number(v); break;
      case 'radius': m.radius = Number(v); break;
      case 'height': m.height = Number(v); break;
      case 'riders': m.riders = Number(v); break;
      default: break;
    }
  }
  return out;
}

// ------------------------------------------------------------- recruitment

// Curated building effects (key -> display label). Anything not listed is a
// structural or remap-artifact line we deliberately skip.
const EFFECT_LABELS = {
  wall_level: 'Walls', tower_level: 'Towers',
  gate_strength: 'Gate strength', gate_defences: 'Gate defences',
  law_bonus: 'Law', happiness_bonus: 'Happiness',
  population_growth_bonus: 'Growth', population_health_bonus: 'Health',
  population_loyalty_bonus: 'Loyalty',
  trade_base_income_bonus: 'Trade', taxable_income_bonus: 'Tax',
  income_bonus: 'Income', mine_resource: 'Mining',
  farming_level: 'Farming', road_level: 'Roads',
  free_upkeep: 'Free upkeep', recruits_morale_bonus: 'Recruit morale',
  recruits_exp_bonus: 'Recruit exp', recruitment_slots: 'Recruit slots',
  retrain_cost_bonus: 'Retrain cost',
  armour: 'Armour upgrades',
  weapon_melee_simple: 'Weapon upgrades (simple)',
  weapon_melee_blade: 'Weapon upgrades (bladed)',
  weapon_missile_mechanical: 'Weapon upgrades (missile)',
  weapon_missile_gunpowder: 'Weapon upgrades (engines)',
  weapon_artillery_mechanical: 'Weapon upgrades (artillery)',
  religion_level: 'Influence', amplify_religion_level: 'Influence spread',
  construction_cost_bonus_wooden: 'Wooden build cost',
  construction_cost_bonus_stone: 'Stone build cost',
  construction_time_bonus_military: 'Military build time',
  construction_time_bonus_religious: 'Religious build time',
  construction_time_bonus_defensive: 'Defensive build time',
  construction_time_bonus_other: 'Civil build time',
  stage_games: 'Stages games', stage_races: 'Stages races',
  archer_bonus: 'Archer exp', cavalry_bonus: 'Cavalry exp',
  heavy_cavalry_bonus: 'Heavy cavalry exp',
  trade_fleet: 'Trade fleet', recruitment_cost_bonus_naval: 'Ship cost',
  fire_risk: 'Fire risk',
};
// keys whose value is a tier ("level 2"), a percent discount, or a plain flag
const LEVEL_KEYS = new Set(['wall_level', 'tower_level', 'farming_level', 'road_level',
  'armour', 'weapon_melee_simple', 'weapon_melee_blade', 'weapon_missile_mechanical',
  'weapon_missile_gunpowder', 'weapon_artillery_mechanical', 'mine_resource']);
const PCT_KEYS = new Set(['construction_cost_bonus_wooden', 'construction_cost_bonus_stone',
  'construction_time_bonus_military', 'construction_time_bonus_religious',
  'construction_time_bonus_defensive', 'construction_time_bonus_other',
  'recruitment_cost_bonus_naval', 'retrain_cost_bonus']);
const FLAG_KEYS = new Set(['stage_games', 'stage_races']);

// export_descr_buildings.txt: every building chain with its levels, tiers,
// construction cost/time, curated effects and recruit pools. Returns both the
// full chain model (buildings page) and a per-unit pool index (unit page).
function parseEdb(file) {
  const byUnit = {};
  const chains = [];
  if (!fs.existsSync(file)) return { byUnit, chains };
  let chain = null;
  let levels = [];
  let cur = null;
  const condInfo = (conds) => {
    const facs = ((conds.match(/factions\s*\{([^}]*)\}/) || [])[1] || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const hr = [...conds.matchAll(/(not\s+)?hidden_resource\s+(\S+)/g)]
      .filter((x) => !x[1]).map((x) => x[2]);
    const evAll = [...conds.matchAll(/(not\s+)?event_counter\s+(\S+)/g)];
    const aiOnly = evAll.some((x) => !x[1] && x[2] === 'is_the_ai');
    const ev = evAll.filter((x) => !x[1] && x[2] !== 'is_the_ai').map((x) => x[2]);
    return { facs, hr, ev, aiOnly };
  };
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^building\s+(\S+)/))) {
      chain = { name: m[1], levels: [] };
      chains.push(chain);
      levels = [];
      cur = null;
      continue;
    }
    if (chain && (m = t.match(/^levels\s+(.+)$/))) { levels = m[1].trim().split(/\s+/); continue; }
    const first = t.split(/\s+/)[0];
    if (chain && levels.includes(first) && /\brequires\b/.test(t)) {
      const second = t.split(/\s+/)[1];
      const ci = condInfo(t.slice(t.indexOf('requires')));
      cur = {
        level: first,
        kind: second === 'castle' ? 'castle' : second === 'city' ? 'city' : '',
        tier: levels.indexOf(first) + 1,
        of: levels.length,
        facs: ci.facs, hr: ci.hr, ev: ci.ev,
        cost: 0, time: 0, min: '',
        effects: [], recruits: [],
      };
      chain.levels.push(cur);
      continue;
    }
    if (!cur) continue;
    if ((m = t.match(/^recruit_pool\s+"([^"]+)"\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+requires\s+(.*)$/))) {
      const ci = condInfo(m[6]);
      if (ci.aiOnly) continue; // AI-only pool
      const rec = { rate: Number(m[3]), max: Number(m[4]), exp: Number(m[5]), facs: ci.facs, hr: ci.hr, ev: ci.ev };
      const unit = m[1].toLowerCase();
      (byUnit[unit] = byUnit[unit] || []).push({
        chain: chain.name, level: cur.level, tier: cur.tier, of: cur.of, kind: cur.kind, ...rec,
      });
      cur.recruits.push({ unit: m[1], ...rec });
      continue;
    }
    if ((m = t.match(/^construction\s+(\d+)/))) { cur.time = Number(m[1]); continue; }
    if ((m = t.match(/^cost\s+(\d+)/))) { cur.cost = Number(m[1]); continue; }
    if ((m = t.match(/^settlement_min\s+(\w+)/))) { cur.min = m[1]; continue; }
    if ((m = t.match(/^([a-z_]+)\s+(?:bonus\s+)?(-?\d+)(?:\s+requires\s+(.*))?$/)) && EFFECT_LABELS[m[1]]) {
      const ci = m[3] ? condInfo('requires ' + m[3]) : { facs: [], hr: [], ev: [], aiOnly: false };
      if (ci.aiOnly) continue;
      cur.effects.push({ key: m[1], val: Number(m[2]), cond: (m[3] || '').trim() });
    }
  }
  return { byUnit, chains };
}

// The eopData scripts refer to factions through F_* constants; factionData.lua
// resolves them to the vanilla tags the mod is built on (F_HIGHELVES -> saxons).
function parseFactionConsts() {
  const facFile = path.join(EOP_SCRIPTS, 'Campaign', 'factionData.lua');
  const map = {};
  if (!fs.existsSync(facFile)) return map;
  const facLua = fs.readFileSync(facFile, 'utf8');
  const keyToTag = {}; // f_highelves -> "saxons"
  for (const m of facLua.matchAll(/(f_\w+)\s*=\s*factionData:new\s*\{[\s\S]*?name\s*=\s*"(\w+)"/g)) {
    keyToTag[m[1]] = m[2];
  }
  // F_HIGHELVES -> f_highelves -> saxons
  for (const m of facLua.matchAll(/(F_\w+)\s*=\s*FACTION\.data\.(f_\w+)/g)) {
    if (keyToTag[m[2]]) map[m[1]] = keyToTag[m[2]];
  }
  return map;
}

// eopData guild scripts: how guild points are earned. guildData.lua holds
// modder-written "influenceActions" descriptions plus faction ownership via
// F_* constants.
function parseGuildTriggers() {
  const guildFile = path.join(EOP_SCRIPTS, 'Campaign', 'Guilds', 'guildData.lua');
  const byChain = {};
  if (!fs.existsSync(guildFile)) return byChain;
  const consts = parseFactionConsts();
  const lua = fs.readFileSync(guildFile, 'utf8');
  const starts = [...lua.matchAll(/\w+\s*=\s*guildData:new\s*\{/g)];
  for (let i = 0; i < starts.length; i++) {
    const seg = lua.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    const chain = (seg.match(/buildingName\s*=\s*"([^"]+)"/) || [])[1];
    if (!chain) continue;
    const how = [...((seg.match(/influenceActions\s*=\s*\{([\s\S]*?)\}/) || [])[1] || '').matchAll(/"([^"]*)"/g)]
      .map((m) => m[1].replace(/^\s*-\s*/, '').trim()).filter(Boolean);
    const facTags = [...((seg.match(/factionOwnership\s*=\s*\{([\s\S]*?)\}/) || [])[1] || '').matchAll(/(F_\w+)\.name/g)]
      .map((m) => consts[m[1]]).filter(Boolean);
    byChain[chain] = {
      gname: (seg.match(/displayName\s*=\s*"([^"]+)"/) || [])[1] || '',
      how,
      facTags,
    };
  }
  return byChain;
}

// Campaign/factionOverviews.lua: the in-game per-faction overview of
// questlines and campaign scripts — uniform { title, descr } entries keyed by
// F_* constants. descr is either a quoted string or a [[long string]].
function parseFactionOverviews() {
  const file = path.join(EOP_SCRIPTS, 'Campaign', 'factionOverviews.lua');
  const byTag = {};
  if (!fs.existsSync(file)) return byTag;
  const consts = parseFactionConsts();
  const lua = fs.readFileSync(file, 'utf8');
  const starts = [...lua.matchAll(/\[(F_\w+)\.name\]\s*=\s*\{/g)];
  for (let i = 0; i < starts.length; i++) {
    const tag = consts[starts[i][1]];
    const end = i + 1 < starts.length ? starts[i + 1].index : lua.search(/\n\}/);
    const seg = lua.slice(starts[i].index, end);
    if (!tag) continue;
    const quests = [];
    const re = /title\s*=\s*"((?:[^"\\]|\\.)*)"\s*,\s*descr\s*=\s*(?:"((?:[^"\\]|\\.)*)"|\[\[([\s\S]*?)\]\])/g;
    for (const m of seg.matchAll(re)) {
      const title = m[1].trim();
      if (/^this faction has no important/i.test(title)) continue;
      const descr = (m[2] !== undefined ? m[2] : m[3] || '')
        .replace(/\r/g, '').replace(/\\n/g, '\n').replace(/\\"/g, '"').trim();
      quests.push({ t: title, d: descr });
    }
    if (quests.length) byTag[tag] = quests;
  }
  return byTag;
}

// eopData factionData.lua: per-faction side (good/evil), curated unit tiers
// and historic capitals, keyed by the vanilla faction tag.
function parseFactionLua() {
  const file = path.join(EOP_SCRIPTS, 'Campaign', 'factionData.lua');
  const out = {};
  if (!fs.existsSync(file)) return out;
  const lua = fs.readFileSync(file, 'utf8');
  const starts = [...lua.matchAll(/f_\w+\s*=\s*factionData:new\s*\{/g)];
  for (let i = 0; i < starts.length; i++) {
    const seg = lua.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    const tag = (seg.match(/name\s*=\s*"(\w+)"/) || [])[1];
    if (!tag) continue;
    const list = (key) => [...((seg.match(new RegExp(key + '\\s*=\\s*\\{([^}]*)\\}')) || [])[1] || '')
      .matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((n) => !/\.\w{3}$/.test(n)); // skip stray asset filenames
    out[tag] = {
      side: /side\s*=\s*factionSides\.good/.test(seg) ? 'good'
        : /side\s*=\s*factionSides\.(sauron|saruman|evil)/.test(seg) ? 'evil'
        : /side\s*=\s*factionSides\.neutral/.test(seg) ? 'neutral' : '',
      low: list('lowTierUnits'), mid: list('midTierUnits'), high: list('highTierUnits'),
      capitals: list('historicCapitals'),
    };
  }
  return out;
}

// Each faction's reachable armour-upgrade tier, scanned across every chain's
// `armour` capability lines (factions differ widely: the smith chain caps some
// at level 3 and others at 5, with event-unlocked levels beyond). Levels gated
// by region, event or guild membership count as conditional extras.
function smithingSummary(chains, ownerMap, guilds, cultures) {
  const all = Object.keys(ownerMap);
  // factions clauses sometimes name a culture instead of a faction tag
  const expand = (facs) => all.filter((t) => facs.includes(t) || facs.includes(cultures[t]));
  const out = {};
  for (const t of all) out[t] = { base: 0, cond: 0, chain: '', tier: 0 };
  for (const chain of chains) {
    // script-placed unique chains (every level free) aren't normally buildable
    const scripted = chain.levels.every((l) => !l.cost);
    const guild = !!guilds[chain.name];
    for (const l of chain.levels) {
      const gated = guild || scripted || l.hr.some((h) => h !== 'unlocked') || l.ev.length > 0;
      // a level restricted to some factions can only grant effects to those
      const ltags = l.facs.length ? new Set(expand(l.facs)) : null;
      for (const e of l.effects) {
        if (e.key !== 'armour') continue;
        const efacs = effectFacs(e.cond);
        let tags = efacs.length ? expand(efacs) : ltags ? [...ltags] : all;
        if (ltags) tags = tags.filter((t) => ltags.has(t));
        const condEff = /event_counter|hidden_resource/.test(e.cond);
        for (const t of tags) {
          const s = out[t];
          if (gated || condEff) { if (e.val > s.cond) s.cond = e.val; }
          else if (e.val > s.base) { s.base = e.val; s.chain = chain.name; s.tier = l.tier; }
        }
      }
    }
  }
  return out;
}

// Faction_Scripts lore: the questline scrolls (F_STRING long texts with title
// and quote) and historic-event popups each faction's campaign scripts show
// in game — the announcements of quest triggers and rewards. Only the files
// agoV3.lua actually requires are read (the tree holds dead older copies).
function parseFactionLore() {
  const loaderFile = path.join(EOP_SCRIPTS, 'agoV3.lua');
  const byTag = {};
  if (!fs.existsSync(loaderFile)) return byTag;
  const consts = parseFactionConsts();
  // first path segment under Faction_Scripts -> owning faction constant(s);
  // the Elves scripts serve all three elven factions
  const OWNERS = {
    dunland: ['F_DUNLAND'], dorwinion: ['F_DORWINION'], anduin: ['F_ANDUIN'],
    goblins: ['F_GOBLINS'], rohan: ['F_ROHAN'], harad: ['F_HARAD'],
    dunedain: ['F_RANGERS'], rhun: ['F_RHUN'], mordor: ['F_MORDOR'],
    gondor: ['F_GONDOR'], bree: ['F_BREE'], isengard: ['F_ISENGARD'],
    elves: ['F_HIGHELVES', 'F_LORIEN', 'F_WOODLAND'],
    highelves: ['F_HIGHELVES'], adunaim: ['F_ADUNAIM'], lorien: ['F_LORIEN'],
    woodland: ['F_WOODLAND'], angmar: ['F_ANGMAR'], dale: ['F_DALE'],
    khazad: ['F_KHAZAD'],
  };
  const seenByTag = {};
  const loader = fs.readFileSync(loaderFile, 'utf8');
  for (const r of loader.matchAll(/require\("(Faction_Scripts\/[^"]+)"\)/g)) {
    const key = r[1].split('/')[1].replace(/\.lua$/i, '').toLowerCase();
    const owners = OWNERS[key];
    const file = path.join(EOP_SCRIPTS, r[1] + '.lua');
    if (!owners || !fs.existsSync(file)) continue;
    const lua = fs.readFileSync(file, 'utf8');
    const entries = [];
    // scroll tables come in several field orders (title/text, text/title with
    // a chance field between, title/message stage pairs), so scan all such
    // fields in sequence and pair a title with the text adjacent to it
    const fieldRe = /\b(title|text|message|quote|quoteAuthor)\s*=\s*(?:F_STRING\(\[\[([\s\S]*?)\]\]\)|\s*"((?:[^"\\]|\\.)*)")/g;
    let pend = null;
    let lastE = null;
    for (const m of lua.matchAll(fieldRe)) {
      const field = m[1];
      const val = (m[2] !== undefined ? m[2] : m[3] || '').replace(/\\n/g, '\n').trim();
      const start = m.index;
      const end = m.index + m[0].length;
      const near = (p) => p && start - p.end < 260;
      if (field === 'title') {
        if (near(pend) && pend.f === 'd') { entries.push(lastE = { t: val, d: pend.v, q: '', a: '', end }); pend = null; }
        else pend = { f: 't', v: val, end };
      } else if (field === 'text' || field === 'message') {
        if (near(pend) && pend.f === 't') { entries.push(lastE = { t: pend.v, d: val, q: '', a: '', end }); pend = null; }
        else pend = { f: 'd', v: val, end };
      } else if (field === 'quote' && near(lastE)) { lastE.q = val; lastE.end = end; }
      else if (field === 'quoteAuthor' && near(lastE)) { lastE.a = val.replace(/^-\s*/, ''); lastE.end = end; }
    }
    // popup calls: the key may be a variable and the body may be wrapped in
    // stringFormat(...) with {1}-style placeholders (a character's name)
    const evRe = /historicEvent\(\s*[^,()]+,\s*"((?:[^"\\]|\\.)*)"\s*,\s*(?:stringFormat\(\s*)?"((?:[^"\\]|\\.)*)"/g;
    for (const m of lua.matchAll(evRe)) {
      const lineStart = lua.lastIndexOf('\n', m.index) + 1;
      if (lua.slice(lineStart, m.index).includes('--')) continue; // commented out
      entries.push({
        t: m[1].trim(),
        d: m[2].replace(/\\n/g, '\n').replace(/\{\d+\}/g, '…'),
        q: '', a: '',
      });
    }
    for (const e of entries) {
      e.d = e.d.replace(/\r/g, '').trim();
      if (!e.t || !e.d) continue;
      for (const fc of owners) {
        const tag = consts[fc];
        if (!tag) continue;
        const seen = (seenByTag[tag] = seenByTag[tag] || new Map());
        const prev = seen.get(e.t); // player/AI variants repeat titles: keep the fullest
        if (!prev || prev.d.length < e.d.length) seen.set(e.t, e);
      }
    }
  }
  for (const [tag, m] of Object.entries(seenByTag)) byTag[tag] = [...m.values()];
  return byTag;
}

// descr_win_conditions.txt: per faction, the long- and short-campaign goals
// (hold these provinces, take N regions, outlive these factions).
function parseWinConditions(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let cur = null;
  let mode = 'long';
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if (/^[a-z_]+$/.test(t) && !/^(hold_regions|take_regions|outlive|short_campaign|scripts)$/.test(t)) {
      cur = { long: { hold: [], take: 0, outlive: [] }, short: { hold: [], take: 0, outlive: [] } };
      out[t] = cur;
      mode = 'long';
      continue;
    }
    if (!cur) continue;
    let line = t;
    if (/^short_campaign\b/.test(line)) { mode = 'short'; line = line.replace(/^short_campaign\s*/, ''); }
    if ((m = line.match(/^hold_regions\s+(.*)$/))) cur[mode].hold = m[1].trim().split(/\s+/);
    else if ((m = line.match(/^take_regions\s+(\d+)/))) cur[mode].take = Number(m[1]);
    else if ((m = line.match(/^outlive\s+(.*)$/))) cur[mode].outlive = m[1].trim().split(/\s+/);
  }
  return out;
}

// descr_strat.txt named characters: each faction's starting heroes with role,
// age and whether they carry a scripted battle ability.
function parseStratHeroes(file) {
  const byFac = {};
  if (!fs.existsSync(file)) return byFac;
  let fac = '';
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^faction\s+([a-z_]+)/))) { fac = m[1]; continue; }
    if ((m = t.match(/^character\s+([^,]+),\s*named character\s*,\s*\w+\s*,\s*(?:(leader|heir)\s*,\s*)?age\s+(\d+)/))) {
      (byFac[fac] = byFac[fac] || []).push({
        n: m[1].trim(),
        r: m[2] || '',
        age: Number(m[3]),
        h: /hero_ability/.test(t),
      });
    }
  }
  return byFac;
}

// Faction overview model: campaign_descriptions.txt blurbs + factionData.lua
// tiers + roster counts from the unit model.
function buildFactionsModel(units, ownerMap, unitsByType, chains, buildings, guilds, cultures) {
  const smithing = smithingSummary(chains, ownerMap, guilds, cultures);
  const chainBySlug = new Map(buildings.map((b) => [b.slug, b]));
  const overviews = parseFactionOverviews();
  const loreByTag = parseFactionLore();
  const winCond = parseWinConditions(path.join(path.dirname(STRAT_TXT), 'descr_win_conditions.txt'));
  const heroesByFac = parseStratHeroes(STRAT_TXT);
  const provNames = parseExportUnits(REGION_NAMES_TXT);
  const provName = (p) => cleanText(provNames[p.toLowerCase()] || '') || p.replace(/_Province$/i, '').replace(/_/g, ' ');
  const wcTxt = (c) => {
    if (!c) return '';
    const parts = [];
    if (c.hold.length) parts.push('hold ' + c.hold.map(provName).join(', '));
    if (c.take) parts.push('control ' + c.take + ' regions');
    if (c.outlive.length) parts.push('outlive ' + c.outlive.map((t) => ownerMap[t] || t).join(', '));
    return parts.join(' · ');
  };
  const cdesc = parseExportUnits(CAMPAIGN_DESCR_TXT);
  const facLua = parseFactionLua();
  const sectionOrder = [...new Set(units.map((u) => u.faction))];
  const byName = {};
  for (const u of units) if (!byName[u.name.toLowerCase()]) byName[u.name.toLowerCase()] = u;
  // Lua lists mix EDU type names ("Dunedain Rangers") and display names
  // ("Dúnedain Rangers"), sometimes with a parenthetical note appended.
  const linkify = (names) => names.map((n) => {
    const bare = n.replace(/\s*\(.*\)$/, '').trim().toLowerCase();
    const u = byName[n.toLowerCase()] || byName[bare] || unitsByType[n.toLowerCase()] || unitsByType[bare];
    return { n: u && u.name ? u.name : n, s: u ? u.slug : '' };
  });
  const out = [];
  for (const key of Object.keys(cdesc)) {
    const m = key.match(/^imperial_campaign_(\w+)_descr$/);
    if (!m) continue;
    const tag = m[1];
    const section = ownerMap[tag];
    if (!section) continue;
    const title = (cdesc[`imperial_campaign_${tag}_title`] || section).trim();
    const descr = cleanText(cdesc[key]);
    // the units this faction can recruit with no province or event gate — NOT
    // `u.faction`, which is only the EDU comment banner the unit was listed
    // under (that read Gondor 39 where the real home roster is 33, and Umbar 21
    // where it is 21 free of 118 reachable)
    const roster = units.filter((u) => u.avail.free.includes(section));
    if (!roster.length) continue;
    const lua = facLua[tag] || { side: '', low: [], mid: [], high: [], capitals: [] };
    const counts = { total: roster.length, infantry: 0, cavalry: 0, ranged: 0, siege: 0, ships: 0 };
    for (const u of roster) {
      if (u.category === 'ship' || u.shipType) counts.ships += 1;
      else if (u.category === 'siege') counts.siege += 1;
      else if (u.msl !== null && u.category === 'infantry') counts.ranged += 1;
      else if (u.category === 'cavalry') counts.cavalry += 1;
      else counts.infantry += 1;
    }
    const symTga = path.join(FACTION_SYMBOL_DIR, tag + '.tga');
    const sm = smithing[tag] || { base: 0, cond: 0, chain: '', tier: 0 };
    const smSlug = sm.chain ? chainSlug(sm.chain) : '';
    const smChain = chainBySlug.get(smSlug);
    // name the tier that actually grants the level, resolved for this faction
    const smLvl = smChain && smChain.levels[sm.tier - 1];
    out.push({
      slug: chainSlug(title),
      section,
      name: title,
      side: lua.side,
      sym: fs.existsSync(symTga) ? exportImage(symTga, tag, OUT_FPICS, 'factionpics') : '',
      leader: ((descr.match(/Leader:\s*([^\n]+)/) || [])[1] || '').trim(),
      heir: ((descr.match(/Heir:\s*([^\n]+)/) || [])[1] || '').trim(),
      capital: ((descr.match(/Capital:\s*([^\n]+)/) || [])[1] || '').trim(),
      counts,
      smith: {
        base: sm.base,
        cond: sm.cond > sm.base ? sm.cond : 0,
        slug: smChain ? smSlug : '',
        cname: smLvl ? (smLvl.names[section] || smLvl.name) : '',
      },
      // the mod authors' own curated picks, straight from the faction Lua —
      // not derivable from price bands, which is why the rosters page does not
      // replace them
      low: linkify(lua.low), mid: linkify(lua.mid), high: linkify(lua.high),
      quests: overviews[tag] || [],
      lore: loreByTag[tag] || [],
      wc: winCond[tag] ? { l: wcTxt(winCond[tag].long), s: wcTxt(winCond[tag].short) } : { l: '', s: '' },
      heroes: heroesByFac[tag] || [],
      descr,
    });
  }
  out.sort((a, b) => sectionOrder.indexOf(a.section) - sectionOrder.indexOf(b.section));
  return out;
}

// export_descr_guilds.txt: guild -> its building chain and the guild-point
// thresholds at which each level is offered.
function parseGuilds(file) {
  const byChain = {};
  if (!fs.existsSync(file)) return byChain;
  let guild = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    let m;
    if ((m = t.match(/^Guild\s+(\S+)/i))) guild = { name: m[1], points: [] };
    else if (guild && (m = t.match(/^building\s+(\S+)/))) byChain[m[1]] = guild;
    else if (guild && (m = t.match(/^levels\s+(.+)$/))) guild.points = m[1].trim().split(/\s+/).map(Number);
  }
  return byChain;
}

// descr_sm_factions.txt: vanilla faction tag -> culture (building names are
// culture-suffixed in export_buildings.txt) and religion (mercenary pools are
// gated by religion).
function parseFactionCultures(file) {
  const map = { culture: {}, religion: {} };
  if (!fs.existsSync(file)) return map;
  let faction = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    let m;
    if ((m = t.match(/^faction\s+(\S+?),?\s*$/))) faction = m[1];
    else if (faction && (m = t.match(/^culture\s+(\S+)/))) map.culture[faction] = m[1];
    else if (faction && (m = t.match(/^religion\s+(\S+)/))) map.religion[faction] = m[1];
  }
  return map;
}

// descr_mercenaries.txt: region-based pools of mercenaries hired in the field
// by an army's captain. Availability is gated by the hiring faction's religion
// tag and sometimes by an event counter.
function parseMercs(file, knownReligions) {
  const entries = {};
  if (!fs.existsSync(file)) return entries;
  let regions = [];
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if (/^pool\s+/.test(t)) { regions = []; continue; }
    if ((m = t.match(/^regions\s+(.+)$/))) { regions = m[1].trim().split(/\s+/); continue; }
    if ((m = t.match(/^unit\s+(.+?),?\s+exp\s+(\d+)\s+cost\s+(\d+)\s+replenish\s+([\d.]+)\s*-\s*([\d.]+)\s+max\s+(\d+)\s+initial\s+(\d+)(.*)$/))) {
      const unit = m[1].trim().toLowerCase();
      const rest = m[8];
      let religions = ((rest.match(/religions\s*\{([^}]*)\}/) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
      let events = ((rest.match(/events\s*\{([^}]*)\}/) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
      // mod typo guard: religion tags written inside an events block
      if (events.length && events.every((e) => knownReligions.has(e))) { religions = events; events = []; }
      const rates = [Number(m[4]), Number(m[5])].sort((a, b) => a - b);
      (entries[unit] = entries[unit] || []).push({
        regions, exp: Number(m[2]), cost: Number(m[3]),
        repMin: rates[0], repMax: rates[1],
        max: Number(m[6]), initial: Number(m[7]),
        religions, events,
      });
    }
  }
  return entries;
}

const bnameCache = {};
function buildingDisplayName(bnames, level, culture, owner) {
  const lk = level.toLowerCase();
  const cacheKey = `${lk}|${culture}|${owner}`;
  if (bnameCache[cacheKey]) return bnameCache[cacheKey];
  // A real display name; raw key-like values ("isengard_barracks_lvl3") are
  // placeholders, not names.
  const ok = (v) => v && !/^[a-z0-9_]+$/.test(v.trim()) && !/do not translate/i.test(v) && !/^\{/.test(v);
  // Some text tags drop the level key's first token (tower_ecthelion -> {ecthelion_*});
  // suffixes may be a faction tag (_france) or a culture (_northern_european).
  const candidates = [lk];
  if (lk.includes('_')) candidates.push(lk.split('_').slice(1).join('_'));
  let name = null;
  outer:
  for (const cand of candidates) {
    for (const suffix of [owner, culture]) {
      if (!suffix) continue;
      const v = bnames[`${cand}_${suffix}`.toLowerCase()];
      if (ok(v)) { name = v; break outer; }
    }
    if (ok(bnames[cand])) { name = bnames[cand]; break; }
    // any suffix variant the mod defines (skip _desc/_desc_short entries)
    const prefix = `${cand}_`;
    for (const key of Object.keys(bnames)) {
      if (key.startsWith(prefix) && !key.includes('desc') && ok(bnames[key])) { name = bnames[key]; break outer; }
    }
  }
  if (!name) name = level.replace(/_lvl\d+$/i, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  bnameCache[cacheKey] = name;
  return name;
}

// Building description: tags are {level}_desc or {level}_<culture/faction>_desc
// (the suffix sits before _desc), optionally with the level's first token
// dropped, mirroring the name-tag conventions.
function buildingDesc(bnames, level, culture, owner) {
  const ok = (v) => v && v.length > 40 && !/do not translate/i.test(v) && !/^\{/.test(v);
  const lk = level.toLowerCase();
  const candidates = [lk];
  if (lk.includes('_')) candidates.push(lk.split('_').slice(1).join('_'));
  for (const cand of candidates) {
    for (const suffix of [owner, culture]) {
      if (suffix && ok(bnames[`${cand}_${suffix}_desc`.toLowerCase()])) return bnames[`${cand}_${suffix}_desc`.toLowerCase()];
    }
    if (ok(bnames[`${cand}_desc`])) return bnames[`${cand}_desc`];
    for (const key of Object.keys(bnames)) {
      if (key.startsWith(cand + '_') && key.endsWith('_desc') && ok(bnames[key])) return bnames[key];
    }
  }
  return '';
}

// Building pictures live per culture: data/ui/<culture>/buildings/#<culture>_<level>.tga
function buildBuildingPicIndex() {
  const index = {}; // level -> { culture -> tga path }
  const uiDir = path.join(MOD_ROOT, 'data', 'ui');
  if (!fs.existsSync(uiDir)) return index;
  for (const culture of fs.readdirSync(uiDir)) {
    const dir = path.join(uiDir, culture, 'buildings');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(new RegExp(`^#${culture}_(.+)\\.tga$`, 'i'));
      if (!m || /_constructed$/i.test(m[1])) continue;
      const level = m[1].toLowerCase();
      (index[level] = index[level] || {})[culture.toLowerCase()] = path.join(dir, f);
    }
  }
  return index;
}

const ECON_KEYS = new Set(['trade_base_income_bonus', 'taxable_income_bonus', 'income_bonus',
  'mine_resource', 'farming_level', 'road_level', 'trade_fleet',
  'construction_cost_bonus_wooden', 'construction_cost_bonus_stone']);

// Regional = chains locked to a rare hidden resource (Meduseld, the Tower of
// Ecthelion, the Mûmakil network…). Broadly shared hidden resources
// (culture/area gating) don't count.
const CIVIC_KEYS = new Set(['religion_level', 'amplify_religion_level', 'law_bonus',
  'happiness_bonus', 'population_growth_bonus', 'population_health_bonus',
  'population_loyalty_bonus']);
function chainCategory(chain, rareHr) {
  if (chain.name.toLowerCase().includes('guild')) return 'Guilds';
  const ls = chain.levels;
  if (!ls.length) return 'Other';
  if (ls.every((l) => l.hr.some((h) => rareHr.has(h)))) return 'Regional';
  if (ls.some((l) => l.effects.some((e) => ['wall_level', 'tower_level', 'gate_strength', 'gate_defences'].includes(e.key)))) return 'Defence';
  if (ls.some((l) => l.recruits.length)) return 'Military';
  if (ls.some((l) => l.effects.some((e) => ECON_KEYS.has(e.key)))) return 'Economy';
  if (ls.some((l) => l.effects.some((e) => CIVIC_KEYS.has(e.key)))) return 'Civic';
  return 'Other';
}

// Many EDB effect lines repeat per faction with the same or near-same value
// ("law_bonus 2 requires factions { saxons }" × 10). Group by key: plain
// factions-only variants collapse into one value or a range; event/region
// conditions keep a * marker with the requirement in a tooltip.
function effectText(key, vals) {
  const label = EFFECT_LABELS[key];
  const lo = vals[0];
  const hi = vals[vals.length - 1];
  if (FLAG_KEYS.has(key)) return label;
  if (LEVEL_KEYS.has(key)) return label + ' level ' + (lo === hi ? lo : lo + '–' + hi);
  if (PCT_KEYS.has(key)) return label + ' −' + (lo === hi ? lo : lo + '–' + hi) + '%';
  if (lo < 0 && hi > 0) return label + ' ' + lo + '–+' + hi;
  if (hi <= 0) return label + ' −' + (lo === hi ? -hi : -hi + '–' + -lo);
  return label + ' +' + (lo === hi ? hi : lo + '–' + hi);
}

function renderEffectGroups(groups, prettyCond) {
  return groups.map((g) => {
    const vals = [...new Set(g.vals)].sort((a, b) => a - b);
    const txt = effectText(g.key, vals);
    if (g.cond) {
      const shown = prettyCond ? prettyCond(g.cond) : g.cond;
      const safe = shown.replace(/"/g, '&quot;').replace(/</g, '&lt;');
      return `<span class="cond" title="requires: ${safe}">${txt}*</span>`;
    }
    return txt;
  });
}

function aggregateEffects(effects, prettyCond) {
  const byKey = new Map();
  for (const e of effects) {
    const conditional = /event_counter|hidden_resource/.test(e.cond);
    const k = e.key + (conditional ? '|' + e.cond : '');
    if (!byKey.has(k)) byKey.set(k, { key: e.key, vals: [], cond: conditional ? e.cond : '' });
    byKey.get(k).vals.push(e.val);
  }
  return renderEffectGroups([...byKey.values()], prettyCond);
}

const effectFacs = (cond) => ((cond.match(/factions\s*\{([^}]*)\}/) || [])[1] || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

// Readers should only ever see the game's faction names, never the vanilla
// tags the mod is built on ("sicily" is Gondor). Translates tags (and culture
// tokens, which expand to their factions) inside raw EDB condition strings and
// event-counter names.
function makePretty(ownerMap, cultures) {
  const cultureFacs = {};
  for (const [t, c] of Object.entries(cultures)) {
    if (ownerMap[t]) (cultureFacs[c] = cultureFacs[c] || []).push(ownerMap[t]);
  }
  const tag = (t) => ownerMap[t] || (cultureFacs[t] ? cultureFacs[t].join(', ') : t);
  const event = (e) => {
    const m = e.match(/^([a-z]+)_allied_([a-z]+)$/);
    if (m && ownerMap[m[1]] && ownerMap[m[2]]) return 'alliance: ' + ownerMap[m[1]] + ' & ' + ownerMap[m[2]];
    return e.split('_').map((w) => ownerMap[w] || camelWords(w)).join(' ');
  };
  const cond = (c) => c
    .replace(/factions\s*\{([^}]*)\}/g, (m, inner) =>
      inner.split(',').map((s) => s.trim()).filter(Boolean).map(tag).join(', '))
    .replace(/event_counter\s+(\S+)(\s+1\b)?/g, (m, e) => 'event ' + event(e))
    .replace(/hidden_resource\s+(\S+)/g, (m, h) => 'region ' + h.replace(/_/g, ' '));
  return { tag, event, cond };
}

// Resolve the effect list from one faction's point of view: variants gated to
// other factions drop out, and the factions clause itself disappears from the
// condition tooltip (only the real event/region requirement remains). Where a
// faction has several unconditional values for a key, the highest applies.
// EDB factions clauses sometimes name a culture instead of a faction tag, so
// the faction's culture also counts as a match.
function effectsForFaction(effects, facTag, culture, prettyCond) {
  const byKey = new Map();
  for (const e of effects) {
    const facs = effectFacs(e.cond);
    if (facs.length && !facs.includes(facTag) && !(culture && facs.includes(culture))) continue;
    let cond = e.cond.replace(/factions\s*\{[^}]*\}\s*(and\s+)?/, '').trim();
    if (!/event_counter|hidden_resource/.test(cond)) cond = '';
    const k = e.key + (cond ? '|' + cond : '');
    if (!byKey.has(k)) byKey.set(k, { key: e.key, vals: [], cond });
    byKey.get(k).vals.push(e.val);
  }
  return renderEffectGroups([...byKey.values()].map((g) => (
    g.cond ? g : { ...g, vals: [Math.max(...g.vals)] }
  )), prettyCond);
}

// Chain slugs must be reproducible from both pages (unit-page links point at
// buildings.html#<slug>), so no dedupe counter — chain names are unique.
const chainSlug = (n) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Assembles the buildings-page model from the parsed EDB chains.
// M2TWEOP can also create buildings entirely from script. The only one in AGO
// is the Dorwinion Kantor (Faction_Scripts/Dorwinion/dorwinionEncircleSea.lua):
// after Dorwinion completes "Encircle the Sea of Rhûn", trade outposts are
// built in partner capitals (and Dorwinion's own), each opening a small
// exchange of recruits between the two nations. Its effects, description,
// picture and the required settlements are read from the script.
function parseEopKantor() {
  const file = path.join(EOP_SCRIPTS, 'Faction_Scripts', 'Dorwinion', 'dorwinionEncircleSea.lua');
  if (!fs.existsSync(file)) return null;
  const lua = fs.readFileSync(file, 'utf8');
  const desc = (lua.match(/kantorDescripton\s*=\s*"([^"]+)"/) || [])[1] || '';
  const setts = [...((lua.match(/requiredSettlements\s*=\s*\{([\s\S]*?)\}/) || [])[1] || '')
    .matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const ev = (lua.match(/eventCounter\s*=\s*"([^"]+)"/) || [])[1] || '';
  const seen = new Set();
  const effects = [...lua.matchAll(/addCapability\(buildingCapability\.(\w+),\s*(\d+)/g)]
    .filter((m) => EFFECT_LABELS[m[1]] && !seen.has(m[1]) && seen.add(m[1]))
    .map((m) => effectText(m[1], [Number(m[2])]));
  const tgaRel = (lua.match(/"([^"]*buildings\/[^"]*constructed[^"]*\.tga)"/) || [])[1] || '';
  const tga = tgaRel ? path.join(MOD_ROOT, tgaRel.replace(/^\//, '')) : '';
  const pic = tga && fs.existsSync(tga) ? exportImage(tga, 'eop_dorwinion_kantor', OUT_BPICS, 'buildingpics') : '';
  return { desc, setts, ev, effects, pic };
}

// Default pictures (no faction selected) come from one culture's series per
// chain, preferring the human and elven art sets; without this the pick falls
// to whichever culture folder sorts first (eastern_european — the orc set),
// and tiers of one chain can even mix series.
const PIC_PREF = ['gondor', 'greek', 'northern_european', 'mesoamerican',
  'southern_european', 'middle_eastern', 'eastern_european'];

function buildBuildings(chains, bnames, ownerMap, cultures, guilds, unitsByType, picIndex) {
  const triggers = parseGuildTriggers();
  const pretty = makePretty(ownerMap, cultures);
  const facNames = (facs) => [...new Set(facs.map((f) => ownerMap[f]).filter(Boolean))];
  // hidden resources used by at most 2 chains are unique-landmark locks
  const hrChains = new Map();
  for (const chain of chains) {
    for (const l of chain.levels) {
      for (const h of l.hr) (hrChains.get(h) || hrChains.set(h, new Set()).get(h)).add(chain.name);
    }
  }
  const rareHr = new Set([...hrChains].filter(([, set]) => set.size <= 2).map(([h]) => h));
  const out = [];
  for (const chain of chains) {
    if (!chain.levels.length) continue;
    // script-marker chains (quest flags etc.): nothing buildable or shown
    if (chain.levels.every((l) => !l.cost && !l.effects.length && !l.recruits.length)) continue;
    // owner faction tag for name/desc/picture resolution: only when the whole
    // chain is restricted to a single mappable faction
    const tagSets = chain.levels.map((l) => l.facs.filter((f) => ownerMap[f]));
    const uniqueTags = [...new Set(tagSets.flat())];
    const owner = uniqueTags.length === 1 ? uniqueTags[0] : '';
    const culture = (owner && cultures[owner]) || '';
    const guild = guilds[chain.name];
    const allTags = Object.keys(ownerMap);
    // one picture series for the whole chain: the owner's culture, else the
    // preferred culture covering the most levels
    let picCulture = culture;
    if (!picCulture) {
      const counts = new Map();
      for (const l of chain.levels) {
        for (const c of Object.keys(picIndex[l.level.toLowerCase()] || {})) {
          counts.set(c, (counts.get(c) || 0) + 1);
        }
      }
      let bestScore = -1;
      for (let i = 0; i < PIC_PREF.length; i++) {
        const n = counts.get(PIC_PREF[i]) || 0;
        const score = n * 100 + (PIC_PREF.length - i);
        if (n && score > bestScore) { bestScore = score; picCulture = PIC_PREF[i]; }
      }
    }
    const levels = chain.levels.map((l) => {
      const picByCulture = picIndex[l.level.toLowerCase()] || {};
      const tgaCulture = picByCulture[picCulture] ? picCulture
        : PIC_PREF.find((c) => picByCulture[c]) || Object.keys(picByCulture)[0] || '';
      const tga = tgaCulture ? picByCulture[tgaCulture] : '';
      const defName = buildingDisplayName(bnames, l.level, culture, owner);
      const defPic = tga ? exportImage(tga, `${l.level}_${tgaCulture}`, OUT_BPICS, 'buildingpics') : '';
      // Shared chains carry per-culture names and pictures (Isengard's version
      // of a chain isn't called what Gondor's is); store only the variants
      // that differ from the default, keyed by faction display name.
      const names = {};
      const pics = {};
      const candTags = l.facs.filter((t) => ownerMap[t]);
      for (const t of (candTags.length ? candTags : allTags)) {
        const c = cultures[t] || '';
        const disp = ownerMap[t];
        const vName = buildingDisplayName(bnames, l.level, c, t);
        if (vName !== defName) names[disp] = vName;
        const vTga = picByCulture[c];
        if (vTga && vTga !== tga) {
          const vPic = exportImage(vTga, `${l.level}_${c}`, OUT_BPICS, 'buildingpics');
          if (vPic && vPic !== defPic) pics[disp] = vPic;
        }
      }
      // merge recruit pools by unit, tracking which factions get it
      // (f = null means every owner of the building can recruit it)
      const rec = new Map();
      for (const r of l.recruits) {
        if (EXCLUDE_UNITS.has(r.unit.trim().toLowerCase())) continue; // author's custom units
        const u = unitsByType[r.unit.trim().toLowerCase()];
        const key = u ? u.name : r.unit;
        const rf = r.facs.map((t) => ownerMap[t]).filter(Boolean);
        const e = rec.get(key);
        if (!e) rec.set(key, { n: key, s: u ? u.slug : '', exp: r.exp, f: r.facs.length ? new Set(rf) : null });
        else if (e.f) {
          if (!r.facs.length) e.f = null;
          else for (const f of rf) e.f.add(f);
        }
      }
      // per-faction resolved effects (armour tiers, law, …), stored only where
      // they differ from the merged all-factions view
      const ffx = {};
      if (l.effects.some((e) => /factions\s*\{/.test(e.cond))) {
        const def = aggregateEffects(l.effects, pretty.cond).join('');
        for (const t of (candTags.length ? candTags : allTags)) {
          const fx = effectsForFaction(l.effects, t, cultures[t], pretty.cond);
          if (fx.join('') !== def) ffx[ownerMap[t]] = fx;
        }
      }
      return {
        name: defName, names, pics, ffx,
        kind: l.kind, tier: l.tier, of: l.of,
        cost: l.cost, time: l.time,
        min: l.min.replace(/_/g, ' '),
        hr: l.hr.filter((h) => h !== 'unlocked').map((h) => h.replace(/_/g, ' ')), // 'unlocked' is a script flag, not a region
        ev: l.ev.map(pretty.event),
        facs: facNames(l.facs),
        effects: aggregateEffects(l.effects, pretty.cond),
        recruits: [...rec.values()].map((r) => ({ ...r, f: r.f ? [...r.f].sort() : [] })),
        points: guild ? guild.points[l.tier - 1] : null,
        pic: defPic,
      };
    });
    const first = levels[0];
    // placeholder "names" (script-quest helpers like green_book_*) keep their
    // raw underscores — real localized names never do
    if (/_/.test(first.name)) continue;
    out.push({
      slug: chainSlug(chain.name),
      chain: chain.name,
      name: first.name,
      cat: chainCategory(chain, rareHr),
      tiers: levels.length,
      facs: [...new Set(levels.flatMap((l) => l.facs))],
      desc: cleanText(buildingDesc(bnames, chain.levels[0].level, culture, owner)),
      guild: guild ? guild.name.replace(/_/g, ' ') : '',
      gname: (triggers[chain.name] || {}).gname || '',
      how: (triggers[chain.name] || {}).how || [],
      gfacs: facNames((triggers[chain.name] || {}).facTags || []),
      pic: first.pic,
      levels,
    });
  }
  // the one script-created (M2TWEOP) building
  const kantor = parseEopKantor();
  if (kantor) {
    out.push({
      slug: 'dorwinion-kantor',
      chain: 'dorwinion_kantor_line',
      name: 'Dorwinion Kantor',
      cat: 'Economy',
      tiers: 1,
      facs: [],
      desc: kantor.desc + ' Created by campaign script: once Dorwinion holds the Sea of Rhûn'
        + (kantor.setts.length ? ' (' + kantor.setts.join(', ') + ')' : '')
        + ', kantors appear over time in the capitals of its trade partners and in Dorwinion\'s own capital.'
        + ' Each grants its host the listed bonuses and lets the partner capital train a few Dorwinion'
        + ' units — and Dorwinion\'s capital a few of the partner\'s — drawn from each nation\'s'
        + ' early, mid and elite tiers.',
      guild: '', gname: '', how: [], gfacs: [],
      pic: kantor.pic,
      eop: true,
      levels: [{
        name: 'Dorwinion Kantor', names: {}, pics: {}, ffx: {},
        kind: '', tier: 1, of: 1, cost: 0, time: 0, min: '',
        hr: [], ev: kantor.ev ? [pretty.event(kantor.ev)] : [],
        facs: [], effects: kantor.effects, recruits: [],
        points: null, pic: kantor.pic,
      }],
    });
  }
  return out;
}

// ------------------------------------------------------------ world: regions
// descr_regions.txt: one block per province — settlement, rebel type, the
// resource/hidden-resource token list, and the religion mix.
function parseRegions(file) {
  const blocks = [];
  if (!fs.existsSync(file)) return [];
  let cur = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0];
    if (!t.trim()) continue;
    if (!/^\s/.test(t)) { cur = { tag: t.trim(), lines: [] }; blocks.push(cur); continue; }
    if (cur) cur.lines.push(t.trim());
  }
  return blocks.map((r) => {
    const lines = r.lines.filter((l) => !/^legion:/.test(l));
    const relLine = lines.find((l) => /^religions/.test(l)) || '';
    const religions = {};
    const relm = relLine.match(/\{([^}]*)\}/);
    if (relm) {
      const toks = relm[1].trim().split(/\s+/);
      for (let i = 0; i + 1 < toks.length; i += 2) religions[toks[i]] = Number(toks[i + 1]);
    }
    return {
      tag: r.tag,
      settlement: lines[0] || '',
      rebel: lines[2] || '',
      traits: (lines[4] || '').split(',').map((s) => s.trim()).filter(Boolean),
      religions,
    };
  }).filter((r) => r.settlement);
}

// descr_strat.txt: settlement blocks appear under the owning faction's
// section — start owner, level, city/castle and starting population.
function parseStrat(file) {
  const byRegion = {};
  if (!fs.existsSync(file)) return byRegion;
  let fac = '';
  let cur = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^faction\s+([a-z_]+)/))) { fac = m[1]; cur = null; continue; }
    if (/^settlement\b/.test(t)) { cur = { owner: fac, castle: /castle/.test(t), level: '', pop: 0, region: '' }; continue; }
    if (!cur) continue;
    if ((m = t.match(/^level\s+(\w+)/))) cur.level = m[1];
    else if ((m = t.match(/^region\s+(\w+)/))) cur.region = m[1];
    else if ((m = t.match(/^population\s+(\d+)/))) cur.pop = Number(m[1]);
    else if (t === '}') { if (cur.region) byRegion[cur.region] = cur; cur = null; }
  }
  return byRegion;
}

// descr_rebel_factions.txt: the insurgent type each region can spawn, with
// its unit roster; display names in text/rebel_faction_descr.txt.
function parseRebels(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let cur = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const t = raw.split(';')[0].trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^rebel_type\s+(\S+)/))) { cur = { id: m[1], descTag: '', units: [] }; out[m[1]] = cur; }
    else if (cur && (m = t.match(/^description\s+(\S+)/))) cur.descTag = m[1];
    else if (cur && (m = t.match(/^unit\s+(.+?)$/))) cur.units.push(m[1].trim());
  }
  return out;
}

// eopData garrisons.lua: the scripted defenders of 77 major settlements.
function parseGarrisons() {
  const file = path.join(EOP_SCRIPTS, 'Campaign', 'garrisons.lua');
  const bySett = {};
  if (!fs.existsSync(file)) return bySett;
  const lua = fs.readFileSync(file, 'utf8');
  for (const seg of lua.split(/garrisonedSettlement:new\s*\{/).slice(1)) {
    const name = (seg.match(/name\s*=\s*"([^"]+)"/) || [])[1];
    if (!name) continue;
    const units = seg.slice(seg.indexOf('units')).split(/garrisonedUnit:new\s*\{/).slice(1)
      .map((u) => ({
        n: (u.match(/name\s*=\s*"([^"]+)"/) || [])[1] || '',
        c: Number((u.match(/amount\s*=\s*(\d+)/) || [])[1] || 1),
        e: Number((u.match(/experience\s*=\s*(\d+)/) || [])[1] || 0),
      })).filter((u) => u.n);
    if (units.length) bySett[name] = units;
  }
  return bySett;
}

// eopData minorSettlements.lua: the small scripted settlements the campaign
// places outside the regular province list.
function parseMinorSetts() {
  const file = path.join(EOP_SCRIPTS, 'Campaign', 'minorSettlements.lua');
  const out = [];
  if (!fs.existsSync(file)) return out;
  const consts = parseFactionConsts();
  const lua = fs.readFileSync(file, 'utf8');
  for (const seg of lua.split(/minorSettlements:new\s*\{/).slice(1)) {
    const g = (re) => (seg.match(re) || [])[1];
    const name = g(/localizedName\s*=\s*"([^"]+)"/) || g(/name\s*=\s*"([^"]+)"/);
    if (!name) continue;
    out.push({
      name,
      pop: Number(g(/startingPop\s*=\s*(\d+)/) || 0),
      castle: /isCastle\s*=\s*true/.test(seg),
      fac: consts[g(/sourceFaction\s*=\s*(F_\w+)\.name/) || ''] || '',
      buildings: [...(g(/buildings\s*=\s*\{([\s\S]*?)\}/) || '').matchAll(/"([^"]+)"/g)].map((m) => m[1]),
    });
  }
  return out;
}

// eopData customLocations.lua: scripted landmarks; the tooltip carries the
// in-game name and description ("The Forsaken Inn: ...").
function parseLandmarks() {
  const file = path.join(EOP_SCRIPTS, 'Custom_Locations', 'customLocations.lua');
  const out = [];
  if (!fs.existsSync(file)) return out;
  const lua = fs.readFileSync(file, 'utf8');
  for (const m of lua.matchAll(/tooltip\s*=\s*"((?:[^"\\]|\\.)*)"/g)) {
    const txt = m[1].replace(/\\n/g, '\n').trim();
    const i = txt.indexOf(':');
    if (i < 2) continue;
    out.push({ name: txt.slice(0, i).trim(), desc: txt.slice(i + 1).trim() });
  }
  return out;
}

// region resource tokens that are routing/engine flags, not lore
const TRAIT_NOISE = new Set(['unlocked', 'roads', 'no_pirates', 'no_brigands', 'pirates',
  'brigands', 'boats', 'no_boats', 'watercourse', 'coast', 'landbridge']);
const TERRAINS = new Set(['forest', 'grassland', 'hills', 'mountains', 'desert',
  'swamp', 'snow', 'tundra', 'fertile', 'wilderness']);
const LEVEL_LABELS = { village: 'Village', town: 'Town', large_town: 'Large Town',
  city: 'City', large_city: 'Large City', huge_city: 'Huge City' };

function buildWorld(ownerMap, unitsByType) {
  const rnames = parseExportUnits(REGION_NAMES_TXT);
  const relNames = parseExportUnits(RELIGIONS_TXT);
  const rebTexts = fs.existsSync(REBELS_TEXT_TXT) ? parseExportUnits(REBELS_TEXT_TXT) : {};
  const regions = parseRegions(REGIONS_TXT);
  const strat = parseStrat(STRAT_TXT);
  const rebels = parseRebels(REBELS_TXT);
  const garrisons = parseGarrisons();
  const seen = new Set();
  const slug = (base) => {
    let s = base.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const root = s;
    let n = 2;
    while (seen.has(s)) s = root + '-' + n++;
    seen.add(s);
    return s;
  };
  const linkU = (n) => {
    const u = unitsByType[n.trim().toLowerCase()];
    return { n: u ? u.name : n, s: u ? u.slug : '' };
  };
  const out = [];
  for (const r of regions) {
    const st = strat[r.tag];
    if (!st) continue; // off-map helper regions
    const name = cleanText(rnames[r.settlement.toLowerCase()] || '') || r.settlement.replace(/_/g, ' ');
    const reb = rebels[r.rebel];
    const rels = Object.entries(r.religions).filter(([, p]) => p > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([k, p]) => ({ r: cleanText(relNames[k] || '') || k, p }));
    out.push({
      slug: slug(name),
      name,
      prov: cleanText(rnames[r.tag.toLowerCase()] || '') || r.tag.replace(/_Province$/i, '').replace(/_/g, ' '),
      owner: st.owner === 'slave' ? 'Rebels' : st.owner === 'papal_states' ? 'Dark Lord of Mordor' : (ownerMap[st.owner] || st.owner),
      castle: st.castle,
      level: LEVEL_LABELS[st.level] || st.level,
      pop: st.pop,
      rels,
      terrain: r.traits.filter((t) => TERRAINS.has(t)).join(', '),
      traits: r.traits.filter((t) => !TERRAINS.has(t) && !TRAIT_NOISE.has(t) && !/^Res[A-Z]/.test(t))
        .map((t) => t.replace(/_/g, ' ')),
      rebel: reb ? {
        n: cleanText(rebTexts[(reb.descTag || '').toLowerCase()] || '') || reb.id.replace(/_/g, ' '),
        units: reb.units.map(linkU),
      } : null,
      garrison: (garrisons[r.settlement] || []).map((u) => ({ ...linkU(u.n), c: u.c, e: u.e })),
    });
  }
  out.sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
  const minors = parseMinorSetts().map((s) => ({
    name: s.name, pop: s.pop, castle: s.castle,
    owner: s.fac ? (ownerMap[s.fac] || s.fac) : 'Rebels',
  })).sort((a, b) => a.name.localeCompare(b.name));
  return { regions: out, minors, landmarks: parseLandmarks() };
}

// --------------------------------------------------------------- mechanics
// Curated game-system constants read from the eopData scripts, plus the
// player-facing AGO.cfg toggles. The combat primer on the page is authored
// text, not parsed data.
function buildMechanics() {
  const rd = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const num = (src, re, dflt) => Number((src.match(re) || [])[1] || dflt);
  const ring = rd(path.join(EOP_SCRIPTS, 'Campaign', 'oneRing.lua'));
  const spy = rd(path.join(EOP_SCRIPTS, 'Campaign', 'spyNetworks.lua'));
  const raid = rd(path.join(EOP_SCRIPTS, 'Campaign', 'raiding.lua'));
  const pal = rd(path.join(EOP_SCRIPTS, 'Campaign', 'palantir.lua'));
  const rnames = parseExportUnits(REGION_NAMES_TXT);
  const arr = (src, key) => ((src.match(new RegExp(key + '\\s*=\\s*\\{([^}]*)\\}')) || [])[1] || '')
    .split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  const stones = [...pal.matchAll(/\["(\w+)"\]\s*=\s*\{\s*name\s*=\s*"([^"]+)"/g)].map((m) => ({
    place: cleanText(rnames[m[1].toLowerCase()] || '') || m[1].replace(/_/g, ' '),
    stone: m[2],
  }));
  return {
    ring: {
      start: num(ring, /START_TURN\s*=\s*(\d+)/, 50),
      failChance: num(ring, /DESTROY_FAIL_CHANCE\s*=\s*(\d+)/, 20),
      stages: [...(ring.match(/RING_STAGE_STRINGS\s*=\s*\{([\s\S]*?)\}/) || ['', ''])[1]
        .matchAll(/"([^"]+)"/g)].map((m) => m[1]),
    },
    spy: {
      cost: arr(spy, 'upgradeCosts'),
      upkeep: arr(spy, 'upkeepCosts'),
      reveal: arr(spy, 'settlementRevealChance'),
    },
    raid: {
      cooldown: num(raid, /RAID_COOLDOWN\s*=\s*(\d+)/, 0),
      loot: num(raid, /LOOT_MULTIPLIER\s*=\s*([\d.]+)/, 0),
      lootRes: num(raid, /LOOT_RESOURCE_MULTIPLIER\s*=\s*([\d.]+)/, 0),
      lootPassive: num(raid, /LOOT_PASSIVE_MULTIPLIER\s*=\s*([\d.]+)/, 0),
      slave: num(raid, /SLAVE_MULTIPLIER\s*=\s*([\d.]+)/, 0),
      seasons: {
        Spring: num(raid, /Spring\]\s*=\s*([\d.]+)/, 1),
        Summer: num(raid, /Summer\]\s*=\s*([\d.]+)/, 1),
        Fall: num(raid, /Fall\]\s*=\s*([\d.]+)/, 1),
        Winter: num(raid, /Winter\]\s*=\s*([\d.]+)/, 1),
      },
    },
    palantir: {
      stones,
      power: num(pal, /\bpower\s*=\s*(\d+)/, 7),
      boosted: num(pal, /boostedPower\s*=\s*(\d+)/, 15),
      cooldown: num(pal, /cooldown\s*=\s*(\d+)/, 5),
    },
    cfg: (() => {
      const file = path.join(MOD_ROOT, 'AGO.cfg');
      const out = [];
      let sec = '';
      if (!fs.existsSync(file)) return out;
      for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
        const t = raw.split(/[;#]/)[0].trim();
        let m;
        if ((m = t.match(/^\[(\w+)\]/))) sec = m[1];
        else if ((m = t.match(/^(\w+)\s*=\s*(\S+)/))) out.push({ sec, k: m[1], v: m[2] });
      }
      return out;
    })(),
  };
}

// ------------------------------------------------------------ annals: events
// text/historic_events.txt: the 560 event scrolls the campaign can show,
// as {TAG_TITLE}/{TAG_BODY} pairs. The owning faction is recoverable from
// the vanilla-tag tokens inside the tag name (RING_FOUND_SICILY -> Gondor).
function buildAnnals(ownerMap) {
  const ev = fs.existsSync(HISTEV_TXT) ? parseExportUnits(HISTEV_TXT) : {};
  // many tag names use lore tokens rather than vanilla tags (MORDOR_..., not
  // england_...): map unambiguous words of the display names back to factions
  const dispTok = {};
  const tokCount = {};
  for (const disp of new Set(Object.values(ownerMap))) {
    for (const w of disp.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/)) {
      if (w.length < 4) continue;
      tokCount[w] = (tokCount[w] || 0) + 1;
      dispTok[w] = disp;
    }
  }
  for (const w of Object.keys(tokCount)) if (tokCount[w] > 1) delete dispTok[w];
  const events = [];
  for (const key of Object.keys(ev)) {
    if (!key.endsWith('_title')) continue;
    const base = key.slice(0, -6);
    const t = cleanText(ev[key] || '');
    const d = cleanText(ev[base + '_body'] || '');
    if (!t || !d || !/[a-zA-Z]/.test(t)) continue; // placeholder titles
    const toks = base.split('_');
    let fac = '';
    for (let i = 0; i < toks.length && !fac; i++) {
      fac = ownerMap[toks[i]] || ownerMap[toks[i] + '_' + (toks[i + 1] || '')] || dispTok[toks[i]] || '';
    }
    events.push({ t, d, f: fac });
  }
  events.sort((a, b) => (a.f || '').localeCompare(b.f || '') || a.t.localeCompare(b.t));
  // eopData disasters.lua: the natural-calamity scrolls with their quotes
  const disasters = [];
  const dFile = path.join(EOP_SCRIPTS, 'Campaign', 'disasters.lua');
  if (fs.existsSync(dFile)) {
    const lua = fs.readFileSync(dFile, 'utf8');
    for (const seg of lua.split(/\[WORLD\.disasters\.(\w+)\]\s*=\s*\{/g).slice(1).reduce((acc, cur, i, arr) => {
      if (i % 2 === 0) acc.push([cur, arr[i + 1] || '']);
      return acc;
    }, [])) {
      const [name, body] = seg;
      const g = (re) => (body.match(re) || [])[1] || '';
      const title = g(/title\s*=\s*"([^"]*)"/);
      if (!title) continue;
      disasters.push({
        n: name,
        t: title,
        d: g(/text\s*=\s*"((?:[^"\\]|\\.)*)"/).replace(/\\n/g, '\n'),
        q: g(/quote\s*=\s*"((?:[^"\\]|\\.)*)"/),
        a: g(/quoteAuthor\s*=\s*"((?:[^"\\]|\\.)*)"/).replace(/^-\s*/, ''),
      });
    }
  }
  return { events, disasters };
}

// ------------------------------------------------ characters: traits & retinue
// export_descr_character_traits.txt: traits (levels with point thresholds and
// effects) plus the triggers that award the points. Display names and
// descriptions are in text/export_VnVs.txt; levels whose localized name is
// "Hidden"/"Biography" (and traits flagged Hidden) are engine plumbing.

function parseTraits(file) {
  const traits = [];
  const triggers = [];
  if (!fs.existsSync(file)) return { traits, triggers };
  let cur = null;
  let lvl = null;
  let trg = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const s = raw.split(';')[0].trim();
    if (!s) continue;
    let m;
    if ((m = s.match(/^Trait\s+(\S+)/))) {
      cur = { name: m[1], who: '', anti: [], hidden: false, levels: [] };
      traits.push(cur); lvl = null; trg = null; continue;
    }
    if (/^Trigger\s+\S+/.test(s)) {
      trg = { when: '', conds: [], affects: [] };
      triggers.push(trg); cur = null; lvl = null; continue;
    }
    if (trg) {
      if ((m = s.match(/^WhenToTest\s+(\S+)/))) trg.when = m[1];
      else if ((m = s.match(/^Condition\s+(.*)$/))) trg.conds.push(m[1].trim());
      else if ((m = s.match(/^and\s+(.*)$/))) trg.conds.push(m[1].trim());
      else if ((m = s.match(/^Affects\s+(\S+)\s+(\d+)\s+Chance\s+(\d+)/i))) {
        trg.affects.push({ trait: m[1], pts: Number(m[2]), chance: Number(m[3]) });
      }
      continue;
    }
    if (!cur) continue;
    if ((m = s.match(/^Characters\s+(.*)$/))) cur.who = m[1].trim();
    else if (s === 'Hidden') cur.hidden = true;
    else if ((m = s.match(/^AntiTraits\s+(.*)$/))) cur.anti = m[1].split(',').map((x) => x.trim()).filter(Boolean);
    else if ((m = s.match(/^Level\s+(\S+)/))) { lvl = { name: m[1], thr: 0, fx: [] }; cur.levels.push(lvl); }
    else if (lvl && (m = s.match(/^Description\s+(\S+)/))) lvl.desc = m[1];
    else if (lvl && (m = s.match(/^EffectsDescription\s+(\S+)/))) lvl.fxdesc = m[1];
    else if (lvl && (m = s.match(/^Threshold\s+(\d+)/))) lvl.thr = Number(m[1]);
    else if (lvl && (m = s.match(/^Effect\s+(\S+)\s+(-?\d+)/))) lvl.fx.push({ k: m[1], v: Number(m[2]) });
  }
  return { traits, triggers };
}

// export_descr_ancillaries.txt: retinue members and items, plus their
// AcquireAncillary triggers. Localized text in text/export_ancillaries.txt.
function parseAncillaries(file) {
  const ancs = [];
  const triggers = [];
  if (!fs.existsSync(file)) return { ancs, triggers };
  let cur = null;
  let trg = null;
  for (const raw of fs.readFileSync(file, 'latin1').split(/\r?\n/)) {
    const s = raw.split(';')[0].trim();
    if (!s) continue;
    let m;
    if ((m = s.match(/^Ancillary\s+(\S+)/))) {
      cur = { name: m[1], type: '', image: '', excluded: [], fx: [] };
      ancs.push(cur); trg = null; continue;
    }
    if (/^Trigger\s+\S+/.test(s)) {
      trg = { when: '', conds: [], affects: [] };
      triggers.push(trg); cur = null; continue;
    }
    if (trg) {
      if ((m = s.match(/^WhenToTest\s+(\S+)/))) trg.when = m[1];
      else if ((m = s.match(/^Condition\s+(.*)$/))) trg.conds.push(m[1].trim());
      else if ((m = s.match(/^and\s+(.*)$/))) trg.conds.push(m[1].trim());
      else if ((m = s.match(/^AcquireAncillary\s+(\S+)\s+chance\s+(\d+)/i))) {
        trg.affects.push({ anc: m[1], chance: Number(m[2]) });
      }
      continue;
    }
    if (!cur) continue;
    if ((m = s.match(/^Type\s+(\S+)/))) cur.type = m[1];
    else if ((m = s.match(/^Image\s+(\S+)/))) cur.image = m[1];
    else if ((m = s.match(/^ExcludedAncillaries\s+(.*)$/))) cur.excluded = m[1].split(',').map((x) => x.trim()).filter(Boolean);
    else if ((m = s.match(/^Effect\s+(\S+)\s+(-?\d+)/))) cur.fx.push({ k: m[1], v: Number(m[2]) });
  }
  return { ancs, triggers };
}

// eopData nazgul.lua: the Nine — names, dread, traits, relics, bodyguard
// unit, battle ability and the shared respawn rule.
function parseNazgul(ownerMap) {
  const file = path.join(EOP_SCRIPTS, 'Campaign', 'nazgul.lua');
  const out = [];
  if (!fs.existsSync(file)) return out;
  const lua = fs.readFileSync(file, 'utf8');
  const respawn = Number((lua.match(/RESPAWN_TIME\s*=\s*(\d+)/) || [])[1] || 0);
  for (const seg of lua.split(/nazgulData:new\s*\{/).slice(1)) {
    const g = (re) => (seg.match(re) || [])[1];
    const localName = g(/localName\s*=\s*"([^"]+)"/);
    if (!localName) continue;
    let traits = [...(g(/traits\s*=\s*\{([\s\S]*?)\}/) || '').matchAll(/(\w+)\s*=\s*(\d+)/g)]
      .map((m) => ({ n: m[1], v: Number(m[2]) }));
    // entries without an explicit list use the class defaults
    if (!traits.length) {
      traits = [{ n: 'BattleFear', v: 2 }, { n: 'GoodCommander', v: 2 }, { n: 'GoodAttacker', v: 1 }];
    }
    out.push({
      n: localName,
      idx: Number(g(/index\s*=\s*(\d+)/) || 0),
      dread: Number(g(/dread\s*=\s*(-?\d+)/) || 0),
      owner: ownerMap[g(/ownerFaction\s*=\s*"(\w+)"/) || 'england'] || 'Mordor',
      ability: (g(/ability\s*=\s*"([^"]+)"/) || '').replace(/_/g, ' '),
      unit: g(/unit\s*=\s*"([^"]+)"/) || '',
      traits,
      ancs: [...(g(/ancillaries\s*=\s*\{([\s\S]*?)\}/) || '').matchAll(/"([^"]+)"/g)].map((m) => m[1]),
      respawn,
    });
  }
  return out.sort((a, b) => a.idx - b.idx);
}

// Scripted battle abilities: descr_hero_abilities.xml holds the battlefield
// effect (duration, uses, what it does to whom); heroAbilities.lua holds who
// can earn it (trait, buildings, cultures, chance).
function parseHeroAbilities(ownerMap, cultures) {
  const xmlFile = path.join(MOD_ROOT, 'data', 'descr_hero_abilities.xml');
  const luaFile = path.join(EOP_SCRIPTS, 'Campaign', 'heroAbilities.lua');
  const cultureFacs = {};
  for (const [t, c] of Object.entries(cultures)) {
    if (ownerMap[t]) (cultureFacs[c] = cultureFacs[c] || []).push(ownerMap[t]);
  }
  const xmlBy = {};
  if (fs.existsSync(xmlFile)) {
    for (const seg of fs.readFileSync(xmlFile, 'latin1').split(/<hero_ability>/).slice(1)) {
      const g = (re) => (seg.match(re) || [])[1];
      const name = g(/<name>([^<]+)<\/name>/);
      if (!name || name === 'Sample_Ability') continue;
      const effects = [...seg.matchAll(/<hero_ability_effect>([\s\S]*?)<\/hero_ability_effect>/g)].map((m) => {
        const e = (re) => (m[1].match(re) || [])[1] || '';
        return {
          n: e(/<name>([^<]+)/).replace(/_/g, ' '),
          t: e(/<target>([^<]+)/).replace(/_/g, ' '),
          v: e(/<value>(-?[\d.]+)/) || e(/<factor>([\d.]+)/) || e(/<morale_level>([^<]+)/),
        };
      });
      xmlBy[name] = {
        dur: Number(g(/<duration>(\d+)/) || 0),
        act: Number(g(/<activations>(\d+)/) || 1),
        cd: Number(g(/<cooldown>(\d+)/) || 0),
        effects,
      };
    }
  }
  const out = [];
  const seenKeys = new Set();
  if (fs.existsSync(luaFile)) {
    for (const seg of fs.readFileSync(luaFile, 'utf8').split(/heroAbilityTrigger:new\s*\{/).slice(1)) {
      const g = (re) => (seg.match(re) || [])[1];
      const name = g(/name\s*=\s*"([^"]+)"/);
      if (!name) continue;
      seenKeys.add(name);
      out.push({
        n: g(/localizedName\s*=\s*"([^"]+)"/) || camelWords(name),
        chance: Number(g(/chance\s*=\s*(\d+)/) || 5), // lua class default
        reqTrait: g(/requiredTrait\s*=\s*"(\w+)"/) || '',
        reqBld: [...(g(/requiredBuildings\s*=\s*\{([\s\S]*?)\}/) || '').matchAll(/"([^"]+)"/g)]
          .map((m) => m[1].replace(/_/g, ' ')),
        facs: [...new Set([...(g(/requiredCultures\s*=\s*\{([\s\S]*?)\}/) || '').matchAll(/"([^"]+)"/g)]
          .flatMap((m) => cultureFacs[m[1]] || []))],
        xml: xmlBy[name] || null,
      });
    }
  }
  // abilities defined only in the XML are granted directly to named heroes
  for (const [name, x] of Object.entries(xmlBy)) {
    if (!seenKeys.has(name)) {
      out.push({ n: camelWords(name).replace(/_/g, ' '), chance: 0, reqTrait: '', reqBld: [], facs: [], xml: x, fixed: true });
    }
  }
  return out.sort((a, b) => a.n.localeCompare(b.n));
}

const WHEN_LABELS = {
  PostBattle: 'after a battle',
  CharacterTurnEnd: 'at turn end',
  CharacterTurnStart: 'at turn start',
  CharacterTurnEndInSettlement: 'at turn end, in a settlement',
  GeneralCaptureSettlement: 'on capturing a settlement',
  CharacterComesOfAge: 'on coming of age',
  OfferedForMarriage: 'when offered for marriage',
  OfferedForAdoption: 'when offered for adoption',
  LesserGeneralOfferedForAdoption: 'when a captain is offered adoption',
  AgentCreated: 'when the agent is recruited',
  GovernorBuildingCompleted: 'when a building completes',
  CharacterMarries: 'on marriage',
  GovernorUnitTrained: 'when a unit is trained',
};
const camelWords = (x) => x.replace(/([a-z0-9])([A-Z])/g, '$1 $2');

function buildCharacters(ownerMap, cultures, unitsByType) {
  const vnv = parseExportUnits(VNVS_TXT);
  const atxt = parseExportUnits(ANC_TEXT_TXT);
  const td = parseTraits(TRAITS_TXT);
  const ad = parseAncillaries(ANCS_TXT);
  // engine condition lines, lightly humanized; faction tags become game names
  const condTxt = (c) => c
    .replace(/\bI_EventCounter\b/g, 'event')
    .replace(/\bFactionType\b|\bFactionIsLocal\b/g, 'faction')
    .split(/\s+/).map((w) => ownerMap[w] || camelWords(w)).join(' ')
    .replace(/_/g, ' ');
  const whenTxt = (w) => WHEN_LABELS[w] || camelWords(w).toLowerCase();
  const earnLine = (t) => ({
    w: whenTxt(t.when),
    c: t.conds.map(condTxt).join(' · '),
    p: t.pts || 0,
    ch: t.chance,
  });
  // triggers grouped by the trait/ancillary they award
  const trgByTrait = {};
  for (const tg of td.triggers) {
    for (const a of tg.affects) {
      (trgByTrait[a.trait] = trgByTrait[a.trait] || []).push(earnLine({ ...tg, pts: a.pts, chance: a.chance }));
    }
  }
  const trgByAnc = {};
  for (const tg of ad.triggers) {
    for (const a of tg.affects) {
      (trgByAnc[a.anc] = trgByAnc[a.anc] || []).push(earnLine({ ...tg, chance: a.chance }));
    }
  }
  const seen = new Set();
  const slug = (base) => {
    let s = base.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let n = 2;
    const root = s;
    while (seen.has(s)) s = root + '-' + n++;
    seen.add(s);
    return s;
  };
  const rawFx = (fx) => fx.map((e) => camelWords(e.k) + ' ' + (e.v > 0 ? '+' : '') + e.v).join(', ');
  // the text files often hold the literal placeholder "Auto-generated ..." —
  // the game composes those lines from the Effect entries, and so do we
  const fxText = (loc, fx) => (loc && !/auto.?generated/i.test(loc)) ? loc : rawFx(fx);
  // first pass: resolve display levels so anti-trait names can cross-reference
  const resolved = td.traits.map((tr) => ({
    tr,
    levels: tr.levels.map((l) => ({
      name: cleanText(vnv[l.name.toLowerCase()] || ''),
      thr: l.thr,
      desc: cleanText(vnv[(l.desc || '').toLowerCase()] || ''),
      fx: fxText(cleanText(vnv[(l.fxdesc || '').toLowerCase()] || ''), l.fx),
    })).filter((l) => l.name && !/^(hidden|biography)$/i.test(l.name)),
  }));
  const displayOf = {};
  for (const r of resolved) if (r.levels.length) displayOf[r.tr.name] = r.levels[0].name;
  const traitSlug = {}; // internal trait name -> page slug, for cross-links
  const traits = [];
  for (const r of resolved) {
    const tr = r.tr;
    if (tr.hidden || !r.levels.length || tr.name === 'Test') continue;
    const who = /family/.test(tr.who) ? 'Generals'
      : tr.who.trim() === 'all' ? 'All characters'
      : tr.who.split(',').map((x) => x.trim()).map((x) => x[0].toUpperCase() + x.slice(1)).join(', ');
    traits.push({
      slug: (traitSlug[tr.name] = slug('t-' + tr.name)),
      name: r.levels[0].name,
      who,
      agent: !/family/.test(tr.who),
      anti: tr.anti.map((a) => displayOf[a]).filter(Boolean),
      levels: r.levels,
      earn: trgByTrait[tr.name] || [],
    });
  }
  // ancillary images: the Image field's case rarely matches the files on disk
  const imgIndex = {};
  if (fs.existsSync(ANC_IMG_DIR)) {
    for (const f of fs.readdirSync(ANC_IMG_DIR)) imgIndex[f.toLowerCase()] = path.join(ANC_IMG_DIR, f);
  }
  const TYPE_LABELS = {
    follower: 'Follower', item: 'Item', weapon_primary: 'Weapon', armour: 'Armour',
    king: 'King', court: 'Court', spy_network: 'Spy network', NextHeir: 'Heirloom',
  };
  const ancRef = {}; // internal ancillary name -> { name, slug }
  const ancs = [];
  for (const a of ad.ancs) {
    const name = cleanText(atxt[a.name.toLowerCase()] || '');
    if (!name || /^(hidden|biography)$/i.test(name)) continue;
    const tga = a.image && imgIndex[a.image.toLowerCase()];
    const s = slug('a-' + a.name);
    ancRef[a.name] = { name, slug: s };
    ancs.push({
      slug: s,
      name,
      type: TYPE_LABELS[a.type] || camelWords((a.type || '').replace(/^./, (c) => c.toUpperCase())),
      img: tga ? exportImage(tga, 'anc_' + a.name, OUT_APICS, 'ancpics') : '',
      desc: cleanText(atxt[a.name.toLowerCase() + '_desc'] || ''),
      fx: fxText(cleanText(atxt[a.name.toLowerCase() + '_effects_desc'] || ''), a.fx),
      earn: trgByAnc[a.name] || [],
    });
  }
  traits.sort((a, b) => a.name.localeCompare(b.name));
  ancs.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  // the Nine and the scripted battle abilities, cross-linked to the traits
  // and relics above and to the unit page
  const nazgul = parseNazgul(ownerMap).map((nz) => ({
    slug: slug('h-' + nz.n),
    kind: 'n',
    ...nz,
    traits: nz.traits.map((t) => ({ n: displayOf[t.n] || camelWords(t.n), s: traitSlug[t.n] || '', v: t.v })),
    ancs: nz.ancs.map((a) => ancRef[a] || { name: camelWords(a).replace(/_/g, ' '), slug: '' }),
    unitRef: nz.unit ? (unitsByType[nz.unit.toLowerCase()] || { name: nz.unit, slug: '' }) : null,
  }));
  const abilities = parseHeroAbilities(ownerMap, cultures).map((ab) => ({
    slug: slug('h-' + ab.n),
    kind: 'b',
    ...ab,
    reqTraitRef: ab.reqTrait ? { n: displayOf[ab.reqTrait] || camelWords(ab.reqTrait), s: traitSlug[ab.reqTrait] || '' } : null,
  }));
  return { traits, ancs, nazgul, abilities };
}

// --------------------------------------------------------------- EOP units
// M2TWEOP (eopData/eopScripts) injects extra units at runtime. Active entries
// in Units/EOPDU.lua either point at an EDU-format file under
// Resources/Unit_Types (new units, parsed here) or clone an existing unit via
// rootUnit (stat-identical bodyguard copies, skipped to avoid duplicate rows).

function parseEopUnits() {
  const luaFile = path.join(EOP_SCRIPTS, 'Units', 'EOPDU.lua');
  if (!fs.existsSync(luaFile)) return [];
  const lua = fs.readFileSync(luaFile, 'utf8');
  const out = [];
  for (const m of lua.matchAll(/^[ \t]{8}(\w+) = eopUnit:new \{([\s\S]*?)^[ \t]{8}\}/gm)) {
    const body = m[2];
    const filePath = (body.match(/filePath\s*=\s*"([^"]*)"/) || [])[1];
    if (!filePath) continue;
    let file = path.join(EOP_SCRIPTS, 'Resources', filePath.replace(/^\//, ''));
    if (!fs.existsSync(file)) continue;
    // The author's temporary Dol Amroth buff edits a few of these files in
    // place; the site shows the mod's own values, so prefer the parked original.
    const orig = path.join(MOD_ROOT, '_dol_amroth_buff_backup', 'eop', path.basename(file));
    if (fs.existsSync(orig)) file = orig;
    const parsed = parseEduText(fs.readFileSync(file, 'latin1'), 'EOP Additions');
    if (!parsed.length) continue;
    const u = parsed[0];
    u.eop = true;
    if (/freeUpkeep\s*=\s*true/.test(body) && !u.attributes.includes('free_upkeep_unit')) {
      u.attributes.push('free_upkeep_unit');
    }
    out.push(u);
  }
  return out;
}

// Main-EDU units reveal which vanilla ownership tag each faction uses
// (e.g. sicily -> Gondor); EOP units are slotted into factions through it.
function buildOwnerMap(edu) {
  const tally = {};
  for (const u of edu) {
    const owner = [u.era0, ...(u.ownership || [])].find((o) => o && o !== 'slave');
    if (!owner) continue;
    (tally[owner] = tally[owner] || {})[u.section] = (tally[owner][u.section] || 0) + 1;
  }
  const map = {};
  for (const [o, secs] of Object.entries(tally)) {
    map[o] = Object.entries(secs).sort((a, b) => b[1] - a[1])[0][0];
  }
  return map;
}

// ----------------------------------------------------------------- assembly

function isMissileWeapon(w) {
  return w && w.missile !== 'no' && ['missile', 'thrown', 'siege_missile'].includes(w.type);
}

function cleanText(s) {
  if (!s) return '';
  return s
    .replace(/\\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// ----------------------------------------------------------- data archive
// A per-version snapshot of unit values lets each update show what changed.
// `node build.js --snapshot` freezes the current data as the baseline; a
// normal build diffs the current data against that baseline.
const DIFF_STATS = [
  { k: 'men', label: 'Soldiers' },
  { k: 'hp', label: 'Hit points' },
  { k: 'atk', label: 'Melee attack' },
  { k: 'chg', label: 'Charge bonus' },
  { k: 'msl', label: 'Missile attack' },
  { k: 'rng', label: 'Range' },
  { k: 'ammo', label: 'Ammunition' },
  { k: 'armour', label: 'Armour' },
  { k: 'skill', label: 'Defence skill' },
  { k: 'shield', label: 'Shield' },
  { k: 'morale', label: 'Morale' },
  { k: 'cost', label: 'Cost', lower: true },
  { k: 'upkeep', label: 'Upkeep', lower: true },
  { k: 'turns', label: 'Turns to train', lower: true },
];

function modVersion() {
  const f = path.join(MOD_ROOT, 'eopData', 'config', 'uiCfg.json');
  if (!fs.existsSync(f)) return '';
  const mm = fs.readFileSync(f, 'utf8').match(/"modVersion"\s*:\s*"([^"]+)"/);
  return mm ? mm[1] : '';
}

function unitSnapshot(units, version) {
  const out = { version, units: {} };
  for (const u of units) {
    const rec = { n: u.name, f: u.faction };
    for (const s of DIFF_STATS) rec[s.k] = u[s.k] ?? null;
    out.units[u.slug] = rec;
  }
  return out;
}

const ARCHIVE_FILE = path.join(__dirname, 'archive', 'baseline.json');
function loadBaseline() {
  if (!fs.existsSync(ARCHIVE_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(ARCHIVE_FILE, 'utf8')); } catch { return null; }
}
function writeBaseline(snap) {
  fs.mkdirSync(path.dirname(ARCHIVE_FILE), { recursive: true });
  fs.writeFileSync(ARCHIVE_FILE, JSON.stringify(snap), 'utf8');
}

// Compare a baseline snapshot to the current units: per-stat changes, plus
// units added and removed since the baseline.
function diffModel(baseline, units, toVersion) {
  if (!baseline || !baseline.units) return null;
  const base = baseline.units;
  const cur = {};
  for (const u of units) cur[u.slug] = u;
  const changed = [];
  const added = [];
  const removed = [];
  for (const u of units) {
    const b = base[u.slug];
    if (!b) { added.push({ slug: u.slug, name: u.name, faction: u.faction }); continue; }
    const fields = [];
    for (const s of DIFF_STATS) {
      const from = b[s.k] ?? null;
      const to = u[s.k] ?? null;
      if (from !== to) fields.push({ label: s.label, from, to, lower: !!s.lower });
    }
    if (fields.length) changed.push({ slug: u.slug, name: u.name, faction: u.faction, fields });
  }
  for (const slug of Object.keys(base)) {
    if (!cur[slug]) removed.push({ slug, name: base[slug].n, faction: base[slug].f });
  }
  return { from: baseline.version, to: toVersion, changed, added, removed };
}

// Compact per-slug map embedded in the unit page for inline deltas.
function compactDiff(diff) {
  const units = {};
  for (const c of diff.changed) units[c.slug] = c.fields.map((f) => ({ l: f.label, f: f.from, t: f.to, lo: f.lower }));
  return { from: diff.from, to: diff.to, units };
}

function buildModel() {
  const names = parseExportUnits(UNITS_TXT);
  const edu = parseEdu(EDU_TXT);
  const eop = parseEopUnits();
  const ownerMap = buildOwnerMap(edu);
  for (const u of eop) {
    const owner = [u.era0, ...(u.ownership || [])].find((o) => o && o !== 'slave' && ownerMap[o]);
    u.section = owner ? ownerMap[owner] : 'EOP Additions';
  }
  const cardIndex = buildCardIndex();
  const portraitIndex = buildPortraitIndex();
  const { byUnit: edb, chains: edbChains } = parseEdb(EDB_TXT);
  const bnames = parseExportUnits(BUILDINGS_TXT); // same {tag}text format
  const facInfo = parseFactionCultures(SM_FACTIONS_TXT);
  const cultures = facInfo.culture;
  const mercAll = parseMercs(MERC_TXT, new Set(Object.values(facInfo.religion)));

  // religion tag -> faction display names able to hire that mercenary
  const relFactions = {};
  for (const [tag, rel] of Object.entries(facInfo.religion)) {
    const disp = ownerMap[tag];
    if (!disp) continue;
    (relFactions[rel] = relFactions[rel] || new Set()).add(disp);
  }
  const allHirers = new Set();
  for (const s of Object.values(relFactions)) for (const f of s) allHirers.add(f);
  const hirersLabel = (religions) => {
    if (!religions.length) return '';
    const set = new Set();
    for (const r of religions) for (const f of relFactions[r] || []) set.add(f);
    if (!set.size) return '';
    const missing = [...allHirers].filter((f) => !set.has(f)).sort();
    if (!missing.length) return 'all factions';
    if (missing.length <= 3) return 'all except ' + missing.join(', ');
    return [...set].sort().join(', ');
  };
  // vanilla tags inside event names become game faction names
  // (turks_allied_normans -> "alliance: Northern Dúnedain & Bree-land")
  const prettyEvent = makePretty(ownerMap, cultures).event;

  // Stable per-unit slug for #deep-links, derived from the (unique) EDU type.
  const slugSeen = new Set();
  const slugify = (t) => {
    const base = t.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let s = base;
    let n = 2;
    while (slugSeen.has(s)) s = base + '-' + n++;
    slugSeen.add(s);
    return s;
  };

  const units = [];
  const unitsByType = {}; // EDU type -> { name, slug }, for buildings-page links
  let missingNames = 0;
  let missingCards = 0;
  let missingPortraits = 0;
  let recruitable = 0;
  let mercCount = 0;

  for (const u of [...edu, ...eop]) {
    // author's own custom units, kept out of this game-data compendium
    if (EXCLUDE_UNITS.has(u.type.trim().toLowerCase())) continue;
    const dict = (u.dict || u.type).trim();
    const key = dict.toLowerCase();
    const name = names[key] || u.type;
    if (!names[key]) missingNames += 1;
    const card = cardIndex[key] ? exportCard(cardIndex[key], dict) : '';
    if (!card) missingCards += 1;
    const pic = portraitIndex[key] ? exportPortrait(portraitIndex[key], dict) : '';
    if (!pic) missingPortraits += 1;

    // Recruitment: EDB entries are keyed by the EDU type string. Prefer the
    // pools of the unit's own faction tag; merge duplicate building/rate rows
    // that only differ by region or event conditions.
    const owner = [u.era0, ...(u.ownership || [])].find((o) => o && o !== 'slave');
    const culture = (owner && cultures[owner]) || '';
    const allPools = edb[u.type.trim().toLowerCase()] || [];
    let pools = allPools;
    if (owner) {
      const own = pools.filter((p) => p.facs.includes(owner));
      if (own.length) pools = own;
    }
    const merged = new Map();
    for (const p of pools) {
      const k = `${p.level}|${p.rate}|${p.max}|${p.exp}`;
      if (!merged.has(k)) {
        merged.set(k, {
          b: buildingDisplayName(bnames, p.level, culture, owner),
          c: chainSlug(p.chain),
          tier: p.tier, of: p.of, kind: p.kind,
          rate: p.rate, max: p.max, exp: p.exp,
          hr: new Set(p.hr), ev: new Set(p.ev), variants: 1,
        });
      } else {
        const e = merged.get(k);
        for (const h of p.hr) e.hr.add(h);
        for (const x of p.ev) e.ev.add(x);
        e.variants += 1;
      }
    }
    const recruit = [...merged.values()]
      .sort((a, b) => a.tier - b.tier || b.rate - a.rate)
      .map((e) => ({ ...e, max: Math.round(e.max * 10) / 10, hr: [...e.hr].slice(0, 4), ev: [...e.ev].slice(0, 2).map(prettyEvent) }));
    if (recruit.length) recruitable += 1;

    // Who can actually field this unit. `faction` below is only the EDU comment
    // banner it was listed under — most units are shared. A pool with no faction
    // condition serves every owner of that building, which we flag rather than
    // expand (resolving it needs the building's own ownership).
    //
    // `free` vs `gated` is the distinction the rosters page is built on: a pool
    // with no positive gate is part of the faction's army from turn one, while
    // one behind a hidden_resource or an event_counter is what it gets after
    // taking somebody else's provinces. Collapsing the two puts 118 units on
    // Umbar's page. condInfo() already dropped negated gates, so hr/ev being
    // non-empty *is* the gate.
    const freeTags = new Set();
    const gatedTags = new Set();
    let anyOwner = false;
    for (const p of allPools) {
      if (!p.facs.length) { anyOwner = true; continue; }
      const gated = p.ev.length > 0 || p.hr.some((h) => !TERRAIN_HR.has(h));
      const into = gated ? gatedTags : freeTags;
      for (const f of p.facs) into.add(f);
    }
    const facNamesOf = (tags) => [...new Set([...tags].map((t) => ownerMap[t]).filter(Boolean))].sort();
    const free = facNamesOf(freeTags);
    const avail = {
      free,
      gated: facNamesOf(gatedTags).filter((f) => !free.includes(f)),
      anyOwner,
      // engine-level ownership, not recruitment — a faction can field these
      // without any pool granting them (captured, scripted, inherited)
      fielded: facNamesOf((u.ownership || []).filter((o) => o && o !== 'slave')),
      merc: (u.attributes || []).includes('mercenary_unit'),
    };

    // Mercenary pools: merge entries with identical terms, union their regions.
    const mPools = mercAll[u.type.trim().toLowerCase()] || [];
    const mMerged = new Map();
    for (const p of mPools) {
      const k = [p.cost, p.repMin, p.repMax, p.max, p.initial, p.exp, p.religions.join(','), p.events.join(',')].join('|');
      if (!mMerged.has(k)) mMerged.set(k, { ...p, regions: new Set(p.regions) });
      else for (const r of p.regions) mMerged.get(k).regions.add(r);
    }
    const merc = [...mMerged.values()]
      .sort((a, b) => a.cost - b.cost)
      .map((e) => ({
        cost: e.cost, exp: e.exp, max: e.max, initial: e.initial,
        tMin: e.repMax > 0 ? Math.max(1, Math.round(1 / e.repMax)) : 0,
        tMax: e.repMin > 0 ? Math.round(1 / e.repMin) : 0,
        regions: [...e.regions].map((r) => r.replace(/_Province$/i, '').replace(/_/g, ' ')).sort(),
        hirers: hirersLabel(e.religions),
        ev: e.events.map(prettyEvent),
      }));
    if (merc.length) mercCount += 1;

    // melee weapon = whichever of pri/sec is a melee strike; missile likewise
    let melee = null;
    let missile = null;
    let meleeAttr = [];
    let missileAttr = [];
    if (u.pri && u.pri.type === 'melee') { melee = u.pri; meleeAttr = u.priAttr || []; }
    if (!melee && u.sec && u.sec.type === 'melee') { melee = u.sec; meleeAttr = u.secAttr || []; }
    if (isMissileWeapon(u.pri)) { missile = u.pri; missileAttr = u.priAttr || []; }
    else if (isMissileWeapon(u.sec)) { missile = u.sec; missileAttr = u.secAttr || []; }

    const slug = slugify(u.type);
    unitsByType[u.type.trim().toLowerCase()] = { name, slug };
    units.push({
      name,
      slug,
      faction: u.section,
      category: u.category || '',
      class: u.class || '',
      men: u.men || 0,
      extras: u.extras || 0,
      hp: u.hp || 1,
      hpMount: u.hpMount || 0,
      atk: melee ? melee.attack : null,
      chg: melee ? melee.charge : (missile ? missile.charge : null),
      meleeAttr,
      msl: missile ? missile.attack : null,
      rng: missile ? missile.range : null,
      ammo: missile ? missile.ammo : null,
      mslAttr: missileAttr,
      mslName: missile ? missile.missile : null,
      armour: u.armour ?? 0,
      skill: u.skill ?? 0,
      shield: u.shield ?? 0,
      armourMat: u.armourMat || '',
      morale: u.morale ?? 0,
      lockMorale: !!u.lockMorale,
      discipline: u.discipline || '',
      training: u.training || '',
      heat: u.heat ?? 0,
      ground: u.ground || [],
      chargeDist: u.chargeDist ?? null,
      cost: u.cost ?? 0,
      upkeep: u.upkeep ?? 0,
      turns: u.turns ?? 0,
      mount: u.mount || '',
      engine: u.engine || '',
      shipType: u.ship || '',
      vsMounts: u.mountEffect || '',
      formations: u.formations || [],
      moveSpeed: u.moveSpeed || 0,
      armourUg: u.armourUg || [],
      recruit,
      avail,
      merc,
      eop: !!u.eop,
      card,
      pic,
      attributes: u.attributes || [],
      descr: cleanText(names[`${key}_descr`] || ''),
      short: cleanText(names[`${key}_descr_short`] || ''),
    });
  }

  // EOP units join the end of their faction's group (stable sort by the
  // factions' first appearance keeps the original order otherwise).
  const order = [...new Set(units.map((x) => x.faction))];
  units.sort((a, b) => order.indexOf(a.faction) - order.indexOf(b.faction));

  // Reference data, trimmed to entries actually used by a unit.
  const projAll = parseProjectiles(PROJ_TXT);
  const mountAll = parseMounts(MOUNT_TXT);
  const projectiles = {};
  const mounts = {};
  for (const u of units) {
    if (u.mslName) {
      const k = u.mslName.toLowerCase();
      if (projAll[k]) projectiles[k] = projAll[k];
    }
    if (u.mount) {
      const k = u.mount.toLowerCase();
      if (mountAll[k]) mounts[k] = mountAll[k];
    }
  }

  const factions = [...new Set(units.map((x) => x.faction))];

  // Buildings & Guilds page model
  const guilds = parseGuilds(GUILDS_TXT);
  const buildings = buildBuildings(
    edbChains, bnames, ownerMap, cultures, guilds, unitsByType, buildBuildingPicIndex());

  // unit-page building links must only target chains the buildings page shows
  const published = new Set(buildings.map((b) => b.slug));
  for (const u of units) {
    for (const r of u.recruit) if (!published.has(r.c)) r.c = '';
  }

  const factionPages = buildFactionsModel(units, ownerMap, unitsByType, edbChains, buildings, guilds, cultures);
  const characters = buildCharacters(ownerMap, cultures, unitsByType);
  const world = buildWorld(ownerMap, unitsByType);
  const annals = buildAnnals(ownerMap);
  const mechanics = buildMechanics();

  return {
    units, factions, projectiles, mounts, buildings, factionPages, characters, world, annals, mechanics,
    ownerMap,
    missingNames, missingCards, missingPortraits, eopCount: eop.length, recruitable, mercCount,
  };
}

// --------------------------------------------------------------------- html

function buildHtml(model) {
  // `avail` is for the rosters page; nothing here reads it, and this payload is
  // already the biggest on the site
  const dataJson = JSON.stringify(model.units.map(({ avail, ...u }) => u));
  const factionsJson = JSON.stringify(model.factions);
  const projJson = JSON.stringify(model.projectiles);
  const mountJson = JSON.stringify(model.mounts);
  const patchJson = JSON.stringify(model.diffClient || { from: '', to: '', units: {} });
  // radar axes: reference each unit's stat against the field's 95th percentile
  // (computed over non-zero values so the many zeros don't drag the scale)
  const pctile = (key) => {
    const vals = model.units.map((u) => key === 'def' ? (u.armour + u.skill + u.shield)
      : key === 'msl' ? (u.msl || 0) : (u[key] || 0)).filter((v) => v > 0).sort((a, b) => a - b);
    if (!vals.length) return 1;
    return vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))] || vals[vals.length - 1];
  };
  const radarJson = JSON.stringify({ axes: [
    { k: 'atk', label: 'Attack', max: pctile('atk') },
    { k: 'chg', label: 'Charge', max: pctile('chg') },
    { k: 'msl', label: 'Missile', max: pctile('msl') },
    { k: 'def', label: 'Defence', max: pctile('def') },
    { k: 'morale', label: 'Morale', max: pctile('morale') },
    { k: 'men', label: 'Numbers', max: pctile('men') },
  ] });
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Unit Compendium</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
main { max-width: 1280px; margin: 0 auto; padding: 12px 14px 60px; }
table { width: 100%; border-collapse: collapse; }
thead th {
  position: sticky;
  top: calc(var(--railh, 0px) + var(--ctrlh, 49px));
  z-index: 10;
  font-family: var(--display);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: #f3ead2;
  background: linear-gradient(#3f2f1d, #33271a);
  padding: 7px 7px;
  border: 1px solid #2c2013;
  border-bottom: 2px solid var(--gold-deep);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  transition: color .15s ease;
}
thead th:hover { color: #fff; }
thead th .arrow { font-size: 10px; color: var(--gold-leaf); }
thead th.num { text-align: right; }
/* column zone bands above the headers */
thead .grouprow th {
  font-family: var(--display);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .16em;
  text-transform: uppercase;
  color: var(--gold-leaf);
  background: #322619;
  border: 1px solid #2c2013;
  border-bottom: none;
  padding: 5px 6px 3px;
  text-align: center;
}
thead .grouprow .gg-id { background: #3b2d1d; }
/* faint zone tints, composited over the row stripes */
tbody td:nth-child(n+3):nth-child(-n+7) { background: rgba(124,29,29,.05); }
tbody td:nth-child(n+8):nth-child(-n+10) { background: rgba(64,84,96,.06); }
tbody td:nth-child(n+11):nth-child(-n+13) { background: rgba(166,130,47,.07); }
thead th.cmp-col { text-align: center; cursor: default; color: var(--gold-leaf); width: 44px; }
td.cmp-cell { text-align: center; padding: 2px 5px; }
.cmp-btn {
  display: inline-grid; place-items: center; min-width: 24px; height: 22px; padding: 0 5px;
  font-family: var(--display); font-size: 12px; line-height: 1;
  border: 1px solid var(--line-dark); border-radius: 3px;
  background: var(--panel); color: var(--ink-soft); cursor: pointer;
  transition: background .14s ease, color .14s ease, border-color .14s ease;
}
.cmp-btn:hover { border-color: var(--accent); color: var(--accent); background: #f6eed8; }
.cmp-btn.on { background: var(--accent); border-color: var(--accent); color: #f6eeda; }
tr.unit.pinned td.name { box-shadow: inset 3px 0 0 var(--accent); }
/* quiet the secondary columns (Men, Chg, Rng, Ammo, HP) so key stats lead */
tbody td:nth-child(2), tbody td:nth-child(4), tbody td:nth-child(6),
tbody td:nth-child(7), tbody td:nth-child(10) { color: var(--ink-soft); }
tbody td {
  padding: 4px 7px;
  border: 1px solid var(--line);
  font-size: 15px;
  white-space: nowrap;
  transition: background .12s ease, box-shadow .12s ease;
}
td.num { text-align: right; font-variant-numeric: tabular-nums lining-nums; }
tr.unit { cursor: pointer; background: var(--parchment); }
tr.unit:nth-child(even of .unit) { background: var(--row-alt); }
tr.unit:hover td { background: #e6d6ad; }
/* an oxblood rubric marker slides in on the hovered row */
tr.unit:hover td.name { box-shadow: inset 3px 0 0 var(--accent); }
tr.unit.open td { background: #e0d0a4; }
tr.unit.open td.name { box-shadow: inset 3px 0 0 var(--gold-leaf); }
td.name { font-weight: 600; font-size: 15.5px; }
td.name .cls { font-weight: 400; font-style: italic; color: var(--ink-soft); font-size: 13.5px; }
td.name img.card {
  height: 30px;
  width: 23px;
  object-fit: cover;
  vertical-align: middle;
  margin-right: 7px;
  border: 1px solid var(--line-dark);
  border-radius: 2px;
  background: #2e2418;
}
tr.faction-row td {
  font-family: var(--display);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: .14em;
  text-transform: uppercase;
  color: var(--accent);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--line-dark);
  padding: 7px 10px;
  text-align: center;
}
tr.faction-row td .fcount { color: var(--ink-soft); font-size: 12px; letter-spacing: .05em; margin-left: 8px; }
.def-split { color: var(--ink-soft); font-size: 12.5px; }
.patchline {
  margin: 10px 0 2px;
  padding: 8px 10px;
  border: 1px solid var(--line-dark);
  border-left: 3px solid var(--gold);
  background: #f6efda;
  border-radius: 3px;
  font-size: 13.5px;
}
.patchline > b {
  display: block;
  font-family: var(--display);
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
  margin-bottom: 4px;
}
.patchline .pchg { display: inline-block; margin: 0 7px 4px 0; white-space: nowrap; padding: 1px 8px; border-radius: 10px; border: 1px solid currentColor; font-size: 12.5px; }
.patchline .pchg.up { color: var(--good); background: rgba(58,96,56,.09); }
.patchline .pchg.down { color: var(--bad); background: rgba(138,37,37,.08); }
tr.detail td {
  background: #faf3df;
  border: 1px solid var(--line-dark);
  padding: 12px 18px 14px;
  white-space: normal;
}
.detail-inner { display: flex; gap: 26px; align-items: flex-start; animation: unfurl .22s ease both; }
@keyframes unfurl { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: none; } }
.detail-card img {
  width: 170px;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  background: #2e2418;
  box-shadow: 2px 3px 8px rgba(60,40,10,.3);
  transition: transform .18s ease, box-shadow .18s ease;
}
.detail-card img:hover { transform: scale(1.02); box-shadow: 3px 5px 14px rgba(60,40,10,.4); }
.detail-card img.small { width: 96px; }
.detail-desc { flex: 1 1 60%; max-width: 70ch; }
.detail-desc .short { font-style: italic; color: var(--ink-soft); margin: 0 0 8px; }
.detail-desc p { margin: 0 0 8px; text-align: justify; hyphens: auto; }
.detail-stats { flex: 1 1 40%; font-size: 14px; }
.detail-stats table { border-collapse: collapse; width: 100%; }
.detail-stats td { border: none; border-bottom: 1px dotted var(--line); padding: 2px 8px 2px 0; white-space: normal; }
.detail-stats td:first-child {
  font-family: var(--display);
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
  width: 120px;
  vertical-align: top;
  padding-top: 4px;
}
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 30px; font-size: 17px; }
a.ref {
  color: var(--accent);
  text-decoration: none;
  border-bottom: 1px dotted var(--accent);
  cursor: pointer;
}
a.ref:hover { background: rgba(122,31,31,.08); }
#ref-modal {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(43,33,24,.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
#ref-modal[hidden] { display: none; }
#cmp-bar[hidden] { display: none; }
.ref-box {
  background: var(--parchment);
  border: 2px solid var(--line-dark);
  border-radius: 4px;
  box-shadow: 0 8px 30px rgba(30,20,5,.5);
  max-width: 460px;
  width: 100%;
  max-height: 80vh;
  overflow-y: auto;
  padding: 18px 22px 20px;
}
.ref-box h2 {
  font-family: var(--display);
  font-size: 19px;
  letter-spacing: .08em;
  color: var(--accent);
  margin: 0 0 2px;
  border-bottom: 2px double var(--line-dark);
  padding-bottom: 6px;
}
.ref-box .ref-kind {
  font-family: var(--display);
  font-size: 11px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
.ref-box table { border-collapse: collapse; width: 100%; margin: 10px 0 4px; }
.ref-box table td { border: none; border-bottom: 1px dotted var(--line); padding: 3px 8px 3px 0; font-size: 14.5px; }
.ref-box table td:first-child {
  font-family: var(--display);
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--ink-soft);
  width: 130px;
}
.ref-box .ref-note { font-style: italic; color: var(--ink-soft); font-size: 13.5px; margin: 8px 0 0; }
.ref-box .ref-users { margin: 10px 0 0; }
.ref-box .ref-users h3 {
  font-family: var(--display);
  font-size: 11px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--ink-soft);
  margin: 0 0 4px;
}
.ref-box .ref-users a {
  display: inline-block;
  color: var(--ink);
  text-decoration: none;
  border-bottom: 1px dotted var(--line-dark);
  margin: 0 10px 3px 0;
  font-size: 14.5px;
  cursor: pointer;
}
.ref-box .ref-users a:hover { color: var(--accent); }
.ref-box .ref-close {
  float: right;
  font-family: var(--display);
  font-size: 13px;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  background: var(--parchment-dark);
  color: var(--ink-soft);
  padding: 1px 8px;
  cursor: pointer;
  margin-left: 10px;
}
#cmp-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 50;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 10px;
  align-items: center;
  justify-content: center;
  padding: 8px 14px;
  background: var(--parchment-dark);
  border-top: 2px solid var(--line-dark);
  box-shadow: 0 -2px 8px rgba(60,40,10,.25);
  font-size: 14.5px;
}
#cmp-bar .cmp-label {
  font-family: var(--display);
  font-size: 11.5px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
#cmp-bar .pin {
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  background: #fbf6e7;
  padding: 2px 8px;
  margin-right: 6px;
}
#cmp-bar .pin a { cursor: pointer; color: var(--accent); margin-left: 6px; text-decoration: none; font-weight: 700; }
#cmp-bar button {
  font-family: var(--display);
  font-size: 12.5px;
  letter-spacing: .05em;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  background: var(--accent);
  color: #f6eeda;
  padding: 3px 12px;
  cursor: pointer;
}
#cmp-bar button:disabled { opacity: .45; cursor: default; }
#cmp-bar #cmp-clear { background: var(--parchment); color: var(--ink-soft); }
#cmp-bar #cmp-copy { background: var(--panel); color: var(--gold-deep); border-color: var(--gold); }
#cmp-bar #cmp-copy:hover:not(:disabled) { background: #f3e9cf; color: var(--accent); border-color: var(--accent); }
.ref-box.wide { max-width: 920px; }
.radar-wrap { text-align: center; margin: 6px 0 16px; }
.radar-wrap svg { max-width: 100%; height: auto; }
.radar-legend { margin-top: 2px; }
.rleg { display: inline-block; margin: 0 12px 3px 0; font-size: 13.5px; }
.rleg i { display: inline-block; width: 11px; height: 11px; border-radius: 2px; vertical-align: middle; margin-right: 5px; }
.radar-note { font-style: italic; color: var(--ink-soft); font-size: 12.5px; margin: 4px auto 0; max-width: 52ch; }
.ref-box table th {
  font-family: var(--serif);
  font-size: 14.5px;
  font-weight: 600;
  text-align: left;
  padding: 3px 8px 5px 0;
  border-bottom: 2px solid var(--line-dark);
  vertical-align: bottom;
}
.ref-box table th img {
  display: block;
  width: 36px;
  border: 1px solid var(--line-dark);
  border-radius: 2px;
  margin-bottom: 3px;
  background: #2e2418;
}
.ref-box table th a { color: var(--ink); text-decoration: none; border-bottom: 1px dotted var(--line-dark); cursor: pointer; }
.ref-box table th a:hover { color: var(--accent); }
.ref-box td.best { color: var(--good); font-weight: 700; }
.ref-box table tr.grp td {
  font-family: var(--display);
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold-deep);
  border-bottom: 1px solid var(--line-dark);
  padding-top: 12px;
}
tr.unit.flash td { animation: rowflash 1.6s ease-out; }
@keyframes rowflash { 0% { background: #d8b86a; } 100% { background: var(--row-alt); } }
/* war-card view */
.cardband {
  font-family: var(--display);
  font-weight: 700;
  font-size: 14px;
  letter-spacing: .12em;
  text-transform: uppercase;
  color: var(--accent);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--gold-deep);
  padding: 7px 12px;
  margin: 18px 0 12px;
  text-align: center;
}
.cardband .fcount { color: var(--ink-soft); font-size: 12px; letter-spacing: .04em; margin-left: 8px; }
.cardgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(196px, 1fr)); gap: 15px; margin-bottom: 8px; }
.warcard {
  position: relative;
  background: var(--panel);
  border: 1px solid var(--line-dark);
  border-radius: 5px;
  overflow: hidden;
  cursor: pointer;
  box-shadow: 0 1px 3px rgba(60,40,10,.16);
  opacity: 0;
  transform: translateY(10px);
  animation: cardIn .5s ease forwards;
  transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
}
@keyframes cardIn { to { opacity: 1; transform: none; } }
.warcard:hover { transform: translateY(-4px); box-shadow: 0 10px 22px rgba(60,40,10,.3); border-color: var(--gold); }
.warcard:focus-visible { outline: 2px solid var(--gold-deep); outline-offset: 2px; }
.warcard .wc-strip { height: 4px; background: var(--rc); }
.warcard .wc-img { display: block; width: 100%; height: 132px; object-fit: cover; object-position: center top; background: #2e2418; border-bottom: 1px solid var(--line); }
.warcard .wc-ph { display: flex; align-items: center; justify-content: center; height: 132px; background: #efe6cd; border-bottom: 1px solid var(--line); }
.warcard .wc-ph .wc-phi { width: 46px; height: 46px; opacity: .55; }
.warcard .wc-body { padding: 8px 10px 11px; }
.warcard .wc-name { font-family: var(--display); font-weight: 600; font-size: 14.5px; line-height: 1.16; display: flex; align-items: flex-start; gap: 6px; }
.warcard .wc-name .ri { flex: none; width: 15px; height: 15px; margin-top: 1px; }
.warcard .wc-name .ri svg { width: 15px; height: 15px; display: block; }
.warcard .wc-sub { color: var(--ink-soft); font-size: 12.5px; font-style: italic; margin: 3px 0 8px; }
.warcard .wc-stats { display: flex; flex-wrap: wrap; gap: 3px 14px; font-size: 13.5px; font-variant-numeric: tabular-nums lining-nums; }
.warcard .wc-stats b { font-family: var(--display); font-weight: 600; font-size: 9.5px; letter-spacing: .05em; text-transform: uppercase; color: var(--gold-deep); margin-right: 3px; }
.warcard .wc-tags { margin-top: 8px; line-height: 1.9; }
.warcard .wc-tags .badge { margin-left: 0; margin-right: 4px; }
.warcard .wc-pin {
  position: absolute; top: 9px; right: 7px; z-index: 2;
  padding: 2px 7px; border-radius: 3px;
  font-family: var(--display); font-size: 11px; letter-spacing: .04em; line-height: 1.3;
  background: rgba(251, 245, 228, .92); color: var(--ink-soft);
  border: 1px solid var(--line-dark); cursor: pointer;
  opacity: .78; transition: opacity .14s ease, background .14s ease, color .14s ease, border-color .14s ease;
}
.warcard:hover .wc-pin, .warcard:focus-within .wc-pin, .warcard .wc-pin.on { opacity: 1; }
.warcard .wc-pin:hover { border-color: var(--accent); color: var(--accent); }
.warcard .wc-pin.on { background: var(--accent); border-color: var(--accent); color: #f6eeda; }
/* war-card dossier: a trimmed unit profile opened from a war card */
#dossier { position: fixed; inset: 0; z-index: 150; display: grid; place-items: center; padding: 20px 64px; background: rgba(20,14,8,.62); animation: dosFade .15s ease; }
#dossier[hidden] { display: none; }
html.dos-open { overflow: hidden; }
@keyframes dosFade { from { opacity: 0; } }
@keyframes dosRise { from { opacity: 0; transform: translateY(12px); } }
.dos-box { position: relative; width: min(1040px, 100%); display: grid; grid-template-columns: 290px minmax(0, 1fr); background: var(--panel); border: 1px solid var(--gold-deep); border-radius: 6px; box-shadow: 0 24px 60px rgba(0,0,0,.5); animation: dosRise .2s ease; }
.dos-box:focus { outline: none; }
.dos-pic { display: flex; align-items: center; justify-content: center; background: #1a130d; border-top: 5px solid; border-radius: 6px 0 0 6px; overflow: hidden; }
.dos-pic img { display: block; width: 100%; height: 100%; min-height: 420px; object-fit: cover; object-position: center 15%; }
.dos-phi { width: 80px; height: 80px; color: #6c5a42; }
.dos-main { max-height: calc(100vh - 40px); overflow: auto; padding: 24px 30px 22px; }
.dos-kick { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-family: var(--display); font-size: 11px; letter-spacing: .12em; text-transform: uppercase; }
.dos-ri { width: 14px; height: 14px; }
.dos-main h2 { font-family: var(--display); font-size: 28px; line-height: 1.1; margin: 0 0 8px; color: var(--ink); }
.dos-short { margin: 0 0 14px; font-style: italic; line-height: 1.45; color: var(--ink-soft); }
.dos-battle { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 18px; align-items: center; margin: 4px 0 2px; }
.dos-battle h3 { margin: 0 0 10px; font-family: var(--display); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); }
.dos-battle .radar-wrap { margin: -8px -6px -10px 0; }
.dos-bars { display: grid; gap: 6px; }
.dos-bar { display: grid; grid-template-columns: 62px 1fr 30px; align-items: center; gap: 8px; font-size: 13.5px; }
.dos-bar .l { font-family: var(--display); font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--gold-deep); }
.dos-bar .t { height: 7px; overflow: hidden; border-radius: 4px; background: rgba(120,90,40,.14); }
.dos-bar .t i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, var(--gold-deep), var(--gold-leaf)); }
.dos-bar b { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
.dos-bar em { grid-column: 2 / -1; margin-top: -4px; font-size: 12px; color: var(--ink-soft); }
.dos-facts { display: flex; flex-wrap: wrap; gap: 22px; margin: 14px 0 10px; }
.dos-facts dt, .dos-where b { font-family: var(--display); font-size: 10px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--gold-deep); }
.dos-facts dd { margin: 1px 0 0; font-size: 16px; }
.dos-where { margin: 0 0 10px; font-size: 14.5px; }
.dos-where b { margin-right: 6px; }
.dos-tags { margin: 0 0 10px; line-height: 2; }
.dos-tags .badge { margin: 0 4px 0 0; }
.dos-chip { display: inline-block; margin: 0 4px 0 0; padding: 0 8px; border: 1px solid var(--line-dark); border-radius: 10px; font-size: 12.5px; line-height: 1.6; color: var(--ink-soft); }
.dos-main .patchline { margin: 0 0 12px; }
.dos-act { display: flex; flex-wrap: wrap; gap: 10px; }
.dos-act button { cursor: pointer; padding: 7px 12px; border: 1px solid var(--accent); border-radius: 3px; background: transparent; color: var(--accent); font-family: var(--display); font-size: 12px; letter-spacing: .05em; }
.dos-act button:first-child { background: var(--accent); color: #f6eeda; }
.dos-act button:focus-visible, .dos-nav:focus-visible, .dos-x:focus-visible { outline: 2px solid var(--gold-leaf); outline-offset: 2px; }
.dos-x { position: absolute; z-index: 1; top: 8px; left: 10px; border: 0; background: none; font-size: 26px; line-height: 1; color: #f3e6c6; text-shadow: 0 1px 4px #000; cursor: pointer; }
.dos-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 40px; height: 40px; border: 0; border-radius: 50%; background: rgba(250,244,228,.14); color: #f3e6c6; font-size: 26px; line-height: 1; cursor: pointer; }
.dos-nav:hover { background: rgba(250,244,228,.28); }
.dos-nav.prev { left: -50px; }
.dos-nav.next { right: -50px; }
@media (max-width: 860px) {
  .dos-battle { grid-template-columns: 1fr; }
  .dos-battle .radar-wrap { max-width: 280px; margin: 0 auto; }
}
@media (max-width: 720px) {
  #dossier { padding: 12px; }
  .dos-box { grid-template-columns: 1fr; max-height: calc(100vh - 24px); overflow: auto; }
  .dos-pic { border-radius: 6px 6px 0 0; }
  .dos-pic img { min-height: 0; height: 220px; }
  .dos-main { max-height: none; overflow: visible; padding: 18px 18px 20px; }
  .dos-nav { top: 110px; background: rgba(20,14,8,.55); }
  .dos-nav.prev { left: 6px; }
  .dos-nav.next { right: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  #dossier, .dos-box { animation: none; }
}
@media (max-width: 900px) {
  .hide-sm { display: none; }
  .detail-inner { flex-direction: column; }
}
@media (max-width: 620px) {
  .hide-xs { display: none; }
  body { font-size: 14px; }
  tbody td { padding: 2px 4px; font-size: 13.5px; }
  td.name { font-size: 14px; white-space: normal; }
  td.name .cls { display: none; }
  thead th { padding: 5px 4px; font-size: 10.5px; }
  .controls { gap: 6px 8px; padding: 8px 8px; }
  .controls input[type=search] { width: 130px; }
  main { padding: 8px 4px 60px; }
  header h1 { font-size: 24px; }
  .detail-stats td:first-child { width: 90px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('units.html')}
<header>
  <h1>AGO &mdash; Unit Compendium</h1>
  <p class="sub">A field guide to every host of Middle-earth &middot; Medieval II: Total War</p>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search units&hellip;" autocomplete="off">
  <span>
    <label for="faction">Faction</label>
    <select id="faction"><option value="">All factions</option></select>
  </span>
  <span class="catbtns" id="cats">
    <button data-cat="" class="active">All</button>
    <button data-cat="infantry">Infantry</button>
    <button data-cat="cavalry">Cavalry</button>
    <button data-cat="missile">Ranged</button>
    <button data-cat="siege">Siege</button>
    <button data-cat="ship">Ships</button>
  </span>
  <span class="catbtns" id="views">
    <button data-v="table" class="active">Table</button>
    <button data-v="cards">War cards</button>
  </span>
  <span class="count" id="count"></span>
</div>

<main>
  <div id="cards" hidden></div>
  <table id="tbl">
    <thead>
      <tr class="grouprow">
        <th colspan="2" class="gg-id"></th>
        <th colspan="5" class="gg-com">Combat</th>
        <th colspan="3" class="gg-def">Defence</th>
        <th colspan="3" class="gg-eco">Economy</th>
        <th class="gg-cmp"></th>
      </tr>
      <tr>
        <th data-k="name">Unit <span class="arrow"></span></th>
        <th data-k="men" class="num" title="In-game soldier count at Huge unit size (data value &times;2.5)">Men <span class="arrow"></span></th>
        <th data-k="atk" class="num" title="Melee attack">Atk <span class="arrow"></span></th>
        <th data-k="chg" class="num hide-sm" title="Charge bonus — added to attack on impact">Chg <span class="arrow"></span></th>
        <th data-k="msl" class="num" title="Missile attack (ranged units)">Msl <span class="arrow"></span></th>
        <th data-k="rng" class="num hide-sm" title="Missile range">Rng <span class="arrow"></span></th>
        <th data-k="ammo" class="num hide-sm" title="Shots per soldier">Ammo <span class="arrow"></span></th>
        <th data-k="def" class="num" title="Total defence = armour + defence skill + shield">Def <span class="arrow"></span></th>
        <th data-k="morale" class="num hide-xs" title="Morale — how long they stand before routing">Mor <span class="arrow"></span></th>
        <th data-k="hp" class="num hide-sm" title="Hit points per soldier">HP <span class="arrow"></span></th>
        <th data-k="cost" class="num" title="Recruitment cost in gold">Cost <span class="arrow"></span></th>
        <th data-k="upkeep" class="num hide-xs" title="Upkeep per turn">Upkeep <span class="arrow"></span></th>
        <th data-k="turns" class="num hide-sm" title="Turns to train">Turns <span class="arrow"></span></th>
        <th class="cmp-col" title="Pin up to 4 units to compare">Cmp</th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
  <div class="empty" id="empty" hidden>No units match these filters.</div>
</main>

<div id="ref-modal" hidden><div class="ref-box" role="dialog"></div></div>
<div id="dossier" hidden></div>

<div id="cmp-bar" hidden>
  <span class="cmp-label">Compare</span>
  <span id="cmp-items"></span>
  <button type="button" id="cmp-go">Compare</button>
  <button type="button" id="cmp-copy" title="Copy a shareable link to this comparison">Copy link</button>
  <button type="button" id="cmp-clear">Clear</button>
</div>

<footer>Soldier counts shown at Huge unit size (game scales data values &times;2.5) &middot; Generated ${generated} from <code>export_descr_unit.txt</code> &amp; <code>export_units.txt</code> &middot; ${model.units.length} units &middot; rebuild with <code>node build.js</code></footer>

<script>
const UNITS = ${dataJson};
const FACTIONS = ${factionsJson};
const PROJ = ${projJson};
const MOUNTS = ${mountJson};
const PATCH = ${patchJson};
const RADAR = ${radarJson};
// In-game soldier counts are the data-file numbers scaled by the unit-size
// setting; this site shows Huge (x2.5), the scale the mod is balanced around.
const SIZE_SCALE = 2.5;
const inGame = (n) => Math.round(n * SIZE_SCALE);
UNITS.forEach((u, i) => { u.id = i; u.def = u.armour + u.skill + u.shield; });

const state = { q: '', faction: '', cat: '', sortKey: null, sortDir: 1, view: 'table', open: new Set() };

// ?faction=<name> pre-selects the faction filter (used by the factions page);
// ?q=<term> pre-fills the search (used by the homepage portal search box)
const qpFaction = new URLSearchParams(location.search).get('faction');
if (qpFaction && FACTIONS.includes(qpFaction)) state.faction = qpFaction;
const qpQ = new URLSearchParams(location.search).get('q');
if (qpQ) state.q = qpQ.trim();

// Keep the sticky column header just below the (wrapping) control bar.
const setCtrlH = () => document.documentElement.style.setProperty('--ctrlh',
  document.querySelector('.controls').offsetHeight + 'px');
window.addEventListener('resize', setCtrlH);
setCtrlH();

const $faction = document.getElementById('faction');
for (const f of FACTIONS) {
  const n = UNITS.filter(u => u.faction === f).length;
  const o = document.createElement('option');
  o.value = f;
  o.textContent = f + ' (' + n + ')';
  $faction.appendChild(o);
}
if (state.faction) $faction.value = state.faction;
if (state.q) document.getElementById('q').value = state.q;

function unitCat(u) {
  if (u.category === 'ship' || u.shipType) return 'ship';
  if (u.category === 'siege') return 'siege';
  return u.category;
}
function isRanged(u) { return u.msl !== null; }

function matches(u) {
  if (state.faction && u.faction !== state.faction) return false;
  if (state.cat === 'missile') { if (!isRanged(u) || unitCat(u) === 'ship') return false; }
  else if (state.cat && unitCat(u) !== state.cat) return false;
  if (state.q) {
    const q = state.q.toLowerCase();
    if (!u.name.toLowerCase().includes(q) && !u.faction.toLowerCase().includes(q)) return false;
  }
  return true;
}

function typeLabel(u) {
  const cat = unitCat(u);
  if (cat === 'ship') return 'Ship';
  if (cat === 'siege') return 'Siege';
  if (cat === 'handler') return 'Beast handlers';
  const cls = { light: 'Light', heavy: 'Heavy', missile: 'Ranged', spearmen: 'Spear' }[u.class] || u.class;
  const c = { infantry: 'infantry', cavalry: 'cavalry' }[cat] || cat;
  return cls + ' ' + c;
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function badges(attrs) {
  let h = '';
  if (attrs.includes('ap')) h += '<span class="badge" title="Armour-piercing: ignores half of target armour">AP</span>';
  if (attrs.includes('bp')) h += '<span class="badge" title="Body-piercing: missiles pass through men">BP</span>';
  if (attrs.some(a => a === 'spear' || a === 'light_spear' || a === 'short_pike' || a === 'long_pike')) {
    h += '<span class="badge" title="Spear: bonus against cavalry">SP</span>';
  }
  const sb = attrs.find(a => a.startsWith('spear_bonus'));
  if (sb) h += '<span class="badge" title="Bonus vs cavalry">+' + sb.split('_').pop() + 'c</span>';
  return h;
}

function fmt(v) { return v === null || v === undefined ? '<span class="dim">—</span>' : v; }

function rowHtml(u) {
  const def = u.def + ' <span class="def-split">(' + u.armour + '·' + u.skill + '·' + u.shield + ')</span>';
  const mounted = u.mount || u.extras > 0;
  const hp = mounted && u.hpMount > u.hp ? u.hp + '<span class="def-split">/' + u.hpMount + '</span>' : u.hp;
  const men = u.extras ? inGame(u.men) + '<span class="def-split">+' + inGame(u.extras) + '</span>' : inGame(u.men);
  const mor = u.lockMorale ? u.morale + '<span class="badge" title="Morale locked: this unit never routs">&#8734;</span>' : u.morale;
  const card = u.card ? '<img class="card" loading="lazy" alt="" src="' + u.card + '">' : '';
  const isPin = pins.includes(u.id);
  return '<tr class="unit' + (state.open.has(u.id) ? ' open' : '') + (isPin ? ' pinned' : '') + '" data-id="' + u.id + '">' +
    '<td class="name">' + card + esc(u.name) +
      (u.eop ? '<span class="badge eop" title="Added at runtime by the M2TWEOP engine overhaul">EOP</span>' : '') +
      (PATCH.units[u.slug] ? '<span class="badge upd" title="Stats changed in ' + PATCH.to + ' — open for details">&#916;</span>' : '') +
      ' <span class="cls">' + typeLabel(u) + '</span></td>' +
    '<td class="num">' + men + '</td>' +
    '<td class="num">' + fmt(u.atk) + badges(u.meleeAttr) + '</td>' +
    '<td class="num hide-sm">' + fmt(u.chg) + '</td>' +
    '<td class="num">' + fmt(u.msl) + (u.msl !== null ? badges(u.mslAttr) : '') + '</td>' +
    '<td class="num hide-sm">' + fmt(u.rng) + '</td>' +
    '<td class="num hide-sm">' + fmt(u.ammo) + '</td>' +
    '<td class="num">' + def + '</td>' +
    '<td class="num hide-xs">' + mor + '</td>' +
    '<td class="num hide-sm">' + hp + '</td>' +
    '<td class="num">' + u.cost + '</td>' +
    '<td class="num hide-xs">' + u.upkeep + '</td>' +
    '<td class="num hide-sm">' + u.turns + '</td>' +
    '<td class="cmp-cell"><button type="button" class="cmp-btn' + (isPin ? ' on' : '') + '" data-pin="' + u.id + '" aria-pressed="' + isPin + '" title="' + (isPin ? 'Remove from compare' : 'Add to compare') + '">' + (isPin ? '&#10003;' : '+') + '</button></td>' +
  '</tr>';
}

const ATTR_NOTES = {
  frighten_foot: 'frightens infantry', frighten_mounted: 'frightens cavalry',
  hardy: 'hardy', very_hardy: 'very hardy', extreme_hardy: 'extremely hardy',
  can_run_amok: 'may run amok', command: 'inspires nearby units (banner)',
  hide_anywhere: 'hides anywhere', hide_improved_forest: 'hides well in forest',
  hide_forest: 'hides in forest', can_sap: 'can sap walls',
  free_upkeep_unit: 'free upkeep in cities', mercenary_unit: 'mercenary',
  general_unit: 'can serve as bodyguard', can_formed_charge: 'formed charge',
  can_swim: 'can swim', is_peasant: 'peasant', no_custom: 'not in custom battles',
  cantabrian_circle: 'cantabrian circle', power_charge: 'powerful charge',
  can_horde: 'horde unit', artillery: 'artillery', sea_faring: '', can_withdraw: '',
  start_not_skirmishing: '', legionary_name: '', gunpowder_unit: 'gunpowder',
  bodyguard_unit: 'bodyguard',
};

function detailHtml(u) {
  const paras = u.descr ? u.descr.split(/\\n+/).map(p => '<p>' + esc(p) + '</p>').join('') : '<p class="dim">No description.</p>';
  const notes = u.attributes.map(a => ATTR_NOTES[a] === undefined ? a.replace(/_/g, ' ') : ATTR_NOTES[a]).filter(Boolean);
  const rows = [];
  const add = (k, v) => { if (v !== null && v !== undefined && v !== '') rows.push('<tr><td>' + k + '</td><td>' + v + '</td></tr>'); };
  add('Faction', esc(u.faction));
  add('Soldiers', inGame(u.men) + (u.extras ? ' + ' + inGame(u.extras) + ' engine/beast' : '') +
    ' <span class="dim">(' + u.men + (u.extras ? '+' + u.extras : '') + ' in data ×' + SIZE_SCALE + ')</span>' +
    ((u.mount || u.extras > 0) && u.hpMount > u.hp ? ' · mount/beast ' + u.hpMount + ' hp' : ''));
  if (u.atk !== null) add('Melee', 'attack ' + u.atk + ', charge ' + u.chg + (u.meleeAttr.length ? ' · ' + u.meleeAttr.join(', ') : ''));
  if (u.msl !== null) {
    const pk = u.mslName ? u.mslName.toLowerCase() : '';
    const ammoLink = PROJ[pk]
      ? ' · <a class="ref" data-ref="proj:' + pk + '">' + esc(u.mslName) + '</a>'
      : (u.mslName ? ' · ' + esc(u.mslName) : '');
    add('Ranged', 'attack ' + u.msl + ', range ' + u.rng + ', ' + u.ammo + ' ammo' + (u.mslAttr.length ? ' · ' + u.mslAttr.join(', ') : '') + ammoLink);
  }
  add('Defence', u.def + ' = armour ' + u.armour + ' + skill ' + u.skill + ' + shield ' + u.shield + (u.armourMat ? ' (' + u.armourMat + ')' : ''));
  add('Morale', u.morale + (u.lockMorale ? ' (locked — never routs)' : '') + ' · ' + u.discipline + ' · ' + u.training.replace(/_/g, ' '));
  if (u.vsMounts) add('Vs mounts', esc(u.vsMounts));
  if (u.formations.length) add('Formations', u.formations.map(f => f.replace(/_/g, ' ')).join(', '));
  if (u.moveSpeed && u.moveSpeed !== 1) add('Move speed', '\\u00D7' + u.moveSpeed);
  if (u.mount) {
    const mk = u.mount.toLowerCase();
    add('Mount', MOUNTS[mk] ? '<a class="ref" data-ref="mount:' + mk + '">' + esc(u.mount) + '</a>' : esc(u.mount));
  }
  if (u.armourUg.length > 1) {
    add('Armour upgrades', '<a class="ref" data-ref="armour:' + u.id + '">' + u.armourUg.join(' \\u2192 ') + '</a> (' + (u.armourUg.length - 1) + ')');
  }
  if (u.engine) add('Engine', esc(u.engine.replace(/_/g, ' ')));
  add('Recruitment', u.cost + ' gold · ' + u.upkeep + ' upkeep · ' + u.turns + (u.turns === 1 ? ' turn' : ' turns') + ' to train');
  if (u.recruit.length) {
    const lines = u.recruit.map(r => {
      const every = r.rate > 0 ? '+1 every ~' + Math.max(1, Math.round(1 / r.rate)) + ' turns' : 'no replenishment';
      const conds = [];
      if (r.hr.length) conds.push('region: ' + r.hr.join(', ').replace(/_/g, ' '));
      if (r.ev.length) conds.push('event: ' + r.ev.join(', ').replace(/_/g, ' '));
      const bname = r.c
        ? '<a class="bldlink" href="buildings.html#' + r.c + '"><b>' + esc(r.b) + '</b></a>'
        : '<b>' + esc(r.b) + '</b>';
      return bname + ' <span class="dim">(' + (r.kind ? r.kind + ', ' : '') + 'tier ' + r.tier + '/' + r.of + ')</span> — ' +
        every + ', pool ' + r.max + (r.exp ? ', +' + r.exp + ' exp' : '') +
        (conds.length ? ' <span class="dim">· ' + esc(conds.join(' · ')) + '</span>' : '');
    });
    add('Buildings', lines.join('<br>'));
  }
  if (u.merc.length) {
    const lines = u.merc.map(r => {
      const every = r.tMax
        ? '+1 every ~' + (r.tMin === r.tMax ? r.tMin : r.tMin + '\\u2013' + r.tMax) + ' turns'
        : 'no replenishment';
      const SHOW = 8;
      const regs = r.regions.length > SHOW
        ? '<span title="' + esc(r.regions.join(', ')) + '">' + esc(r.regions.slice(0, SHOW).join(', ')) + ' +' + (r.regions.length - SHOW) + ' more</span>'
        : esc(r.regions.join(', '));
      const conds = [];
      if (r.hirers) conds.push('for: ' + esc(r.hirers));
      if (r.ev.length) conds.push('event: ' + esc(r.ev.join(', ')));
      return '<b>' + r.cost + ' gold</b> — ' + every + ', pool ' + r.max + (r.initial ? ' (starts at ' + r.initial + ')' : '') +
        (r.exp ? ', +' + r.exp + ' exp' : '') +
        '<br><span class="dim">in: ' + regs + (conds.length ? ' · ' + conds.join(' · ') : '') + '</span>';
    });
    add('Mercenary hire', lines.join('<br>'));
  }
  if (!u.recruit.length && !u.merc.length) {
    const why = u.eop ? 'No building pool — granted by campaign scripts (M2TWEOP).'
      : u.attributes.includes('general_unit') ? 'Bodyguard — arrives with new generals and family members, not recruited.'
      : 'Not recruited from buildings — granted by events or campaign scripts.';
    add('Availability', '<span class="dim">' + why + '</span>');
  }
  if (u.heat) add('Heat fatigue', '-' + u.heat);
  if (u.ground.length === 4) {
    const g = u.ground.map((v, i) => v ? ['scrub', 'sand', 'forest', 'snow'][i] + ' ' + (v > 0 ? '+' : '') + v : '').filter(Boolean).join(', ');
    if (g) add('Terrain', g);
  }
  if (notes.length) add('Traits', notes.join(', '));
  if (u.eop) add('Source', 'Added at runtime by M2TWEOP (eopData/eopScripts)');
  add('Link', '<a class="ref" data-copy="' + u.slug + '" title="Copy a direct link to this unit">copy link</a> <span class="dim">#' + u.slug + '</span> &middot; <a class="ref" data-pin="' + u.id + '">' + (pins.includes(u.id) ? 'remove from compare' : 'compare') + '</a>');
  // Prefer the large unit_info portrait; fall back to the embedded card if the
  // portraits/ folder is missing (e.g. the site was shared as index.html alone).
  let card = '';
  if (u.pic) {
    card = '<div class="detail-card"><img alt="" loading="lazy" data-fb="' + u.id + '" src="' + u.pic + '"></div>';
  } else if (u.card) {
    card = '<div class="detail-card"><img alt="" class="small" data-last="1" src="' + u.card + '"></div>';
  }
  return '<tr class="detail"><td colspan="14"><div class="detail-inner">' + card +
    '<div class="detail-desc">' + (u.short ? '<p class="short">' + esc(u.short) + '</p>' : '') + paras + patchBlock(u) + '</div>' +
    '<div class="detail-stats"><table>' + rows.join('') + '</table></div>' +
  '</div></td></tr>';
}

// Inline "what changed this patch" note for a unit, from the embedded diff.
function patchBlock(u) {
  const fields = PATCH.units[u.slug];
  if (!fields || !fields.length) return '';
  const lines = fields.map(f => {
    const from = f.f === null ? '—' : f.f;
    const to = f.t === null ? '—' : f.t;
    const up = (f.t === null ? -1 : f.t) - (f.f === null ? -1 : f.f);
    const good = f.lo ? up < 0 : up > 0;
    const arrow = up > 0 ? '&#9650;' : '&#9660;';
    return '<span class="pchg ' + (good ? 'up' : 'down') + '">' + esc(f.l) + ' ' + from + ' &rarr; ' + to + ' ' + arrow + '</span>';
  }).join('');
  return '<div class="patchline"><b>Changed in ' + PATCH.to + '</b>' + lines + '</div>';
}

// ---- War-card view: engraved role glyphs + parchment unit cards ----
const ROLECOL = { infantry: '#7c1d1d', ranged: '#3a6038', cavalry: '#3f5e8c', siege: '#a6822f', ship: '#5a4a6a' };
const ROLEICON = {
  infantry: 'M12 2 4 5v6c0 5.2 3.6 8.2 8 11 4.4-2.8 8-5.8 8-11V5z',
  cavalry: 'M4 5l7 7-7 7h3l7-7-7-7zM11 5l7 7-7 7h3l7-7-7-7z',
  ranged: 'M12 2 5 11h4v11h6V11h4z',
  siege: 'M12 2l1.8 5.4L19 5l-2.4 4.9L22 12l-5.4 1.8L19 19l-4.9-2.4L12 22l-1.8-5.4L5 19l2.4-4.9L2 12l5.4-1.8L5 5l4.9 2.4z',
  ship: 'M3 16h18l-2.5 4.5h-13zM12 3l6 10h-6zM12 3 6 13h6z',
};
function roleOf(u) {
  if (u.shipType || u.category === 'ship') return 'ship';
  if (u.category === 'siege') return 'siege';
  if (u.category === 'cavalry') return 'cavalry';
  if (u.msl !== null) return 'ranged';
  return 'infantry';
}
function roleSvg(r, cls) { return '<svg class="' + cls + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' + ROLEICON[r] + '"/></svg>'; }

function cardHtml(u, i) {
  const r = roleOf(u), c = ROLECOL[r];
  const img = u.pic ? '<img class="wc-img" loading="lazy" alt="" data-fb="' + u.id + '" src="' + u.pic + '">'
    : u.card ? '<img class="wc-img" loading="lazy" alt="" src="' + u.card + '">'
    : '<div class="wc-ph" style="color:' + c + '">' + roleSvg(r, 'wc-phi') + '</div>';
  const tags = badges(u.meleeAttr) + (u.msl !== null ? badges(u.mslAttr) : '') +
    (u.eop ? '<span class="badge eop" title="M2TWEOP addition">EOP</span>' : '') +
    (PATCH.units[u.slug] ? '<span class="badge upd" title="Changed in ' + PATCH.to + '">&#916;</span>' : '');
  const stat = (l, v) => (v === null || v === undefined || v === '') ? '' : '<span><b>' + l + '</b>' + v + '</span>';
  const isPin = pins.includes(u.id);
  return '<div class="warcard" tabindex="0" role="button" aria-haspopup="dialog" data-id="' + u.id + '" style="--rc:' + c + ';animation-delay:' + Math.min(i * 18, 380) + 'ms">' +
    '<div class="wc-strip"></div>' +
    '<button type="button" class="wc-pin' + (isPin ? ' on' : '') + '" data-pin="' + u.id + '" aria-pressed="' + isPin + '" title="' + (isPin ? 'Remove from compare' : 'Add to compare') + '">' + (isPin ? '&#10003;' : '+ Cmp') + '</button>' + img +
    '<div class="wc-body"><div class="wc-name"><span class="ri" style="color:' + c + '">' + roleSvg(r, '') + '</span><span>' + esc(u.name) + '</span></div>' +
    '<div class="wc-sub">' + esc(u.faction) + ' &middot; ' + typeLabel(u) + '</div>' +
    '<div class="wc-stats">' + stat('Atk', fmt(u.atk)) + stat('Def', u.def) + stat('Mor', u.morale) + stat('Cost', u.cost) + '</div>' +
    (tags ? '<div class="wc-tags">' + tags + '</div>' : '') +
    '</div></div>';
}
function cardGrid(list) {
  if (!list.length) return '';
  if (state.sortKey) return '<div class="cardgrid">' + list.map((u, i) => cardHtml(u, Math.min(i, 28))).join('') + '</div>';
  let html = '', cur = null, g = [];
  const flush = () => {
    if (!g.length) return;
    html += '<div class="cardband">' + esc(cur) + '<span class="fcount">' + g.length + (g.length === 1 ? ' unit' : ' units') + '</span></div>';
    html += '<div class="cardgrid">' + g.map((u, i) => cardHtml(u, Math.min(i, 28))).join('') + '</div>';
  };
  for (const u of list) { if (u.faction !== cur) { flush(); cur = u.faction; g = []; } g.push(u); }
  flush();
  return html;
}

function render() {
  const list = UNITS.filter(matches);
  if (state.sortKey) {
    const k = state.sortKey, dir = state.sortDir;
    list.sort((a, b) => {
      const av = a[k], bv = b[k];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === 'string') return av.localeCompare(bv) * dir;
      return (av - bv) * dir;
    });
  }
  const cardsView = state.view === 'cards';
  document.getElementById('tbl').hidden = cardsView;
  document.getElementById('cards').hidden = !cardsView;
  if (cardsView) {
    document.getElementById('cards').innerHTML = cardGrid(list);
    document.getElementById('rows').innerHTML = '';
  } else {
    let html = '';
    let cur = null;
    for (const u of list) {
      if (!state.sortKey && u.faction !== cur) {
        cur = u.faction;
        const n = list.filter(x => x.faction === cur).length;
        html += '<tr class="faction-row"><td colspan="14">' + esc(cur) + '<span class="fcount">' + n + (n === 1 ? ' unit' : ' units') + '</span></td></tr>';
      }
      html += rowHtml(u);
      if (state.open.has(u.id)) html += detailHtml(u);
    }
    document.getElementById('rows').innerHTML = html;
  }
  document.getElementById('empty').hidden = list.length > 0;
  document.getElementById('count').textContent = list.length + ' of ' + UNITS.length + ' units';
  for (const th of document.querySelectorAll('thead th[data-k]')) {
    th.querySelector('.arrow').textContent = th.dataset.k === state.sortKey ? (state.sortDir > 0 ? '\\u25B4' : '\\u25BE') : '';
  }
}

document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); render(); });
$faction.addEventListener('change', (e) => { state.faction = e.target.value; render(); });
document.getElementById('cats').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.cat = b.dataset.cat;
  for (const x of document.querySelectorAll('.catbtns button')) x.classList.toggle('active', x === b);
  render();
});
document.getElementById('views').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.view = b.dataset.v;
  for (const x of document.querySelectorAll('#views button')) x.classList.toggle('active', x === b);
  render();
});
// opens a unit's full entry in the table view
function openInTable(id) {
  state.view = 'table';
  for (const x of document.querySelectorAll('#views button')) x.classList.toggle('active', x.dataset.v === 'table');
  state.open.add(id);
  setHash(UNITS[id].slug);
  render();
  const row = document.querySelector('tr.unit[data-id="' + id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
}

// ---- War-card dossier: clicking a war card opens a trimmed profile ----
const dossier = document.getElementById('dossier');
const DOS_MAX = Object.fromEntries(RADAR.axes.map(a => [a.k, a.max]));
let dosId = null, dosReturn = false;

function dosBars(u) {
  const rows = [['Attack', u.atk, 'atk', ''], ['Charge', u.chg, 'chg', '']];
  if (u.msl !== null) rows.push(['Missile', u.msl, 'msl', u.rng + ' range &middot; ' + u.ammo + ' ammo']);
  rows.push(['Defence', u.def, 'def', u.armour + ' armour &middot; ' + u.skill + ' skill &middot; ' + u.shield + ' shield']);
  rows.push(['Morale', u.morale, 'morale', u.lockMorale ? 'never routs' : '']);
  return '<div class="dos-bars">' + rows.filter(r => r[1] !== null && r[1] !== undefined).map(([l, val, k, note]) =>
    '<div class="dos-bar"><span class="l">' + l + '</span><span class="t"><i style="width:' + Math.min(100, Math.round(val / DOS_MAX[k] * 100)) + '%"></i></span>' +
    '<b>' + val + '</b>' + (note ? '<em>' + note + '</em>' : '') + '</div>').join('') + '</div>';
}
function dosWhere(u) {
  if (u.recruit.length) {
    const seen = new Set();
    const uniq = u.recruit.filter(r => !seen.has(r.b) && seen.add(r.b));
    return uniq.slice(0, 2).map(r => esc(r.b) + ' <span class="dim">(tier ' + r.tier + ')</span>').join(', ') +
      (uniq.length > 2 ? ' <span class="dim">+' + (uniq.length - 2) + ' more</span>' : '');
  }
  if (u.merc.length) {
    const regs = u.merc.reduce((s, m) => s + m.regions.length, 0);
    return 'Mercenary &middot; from ' + Math.min(...u.merc.map(m => m.cost)) + ' gold in ' + regs + (regs === 1 ? ' region' : ' regions');
  }
  if (u.attributes.includes('general_unit')) return 'Bodyguard &middot; arrives with new generals';
  return '<span class="dim">Granted by events or campaign scripts</span>';
}
function dossierHtml(u) {
  const r = roleOf(u), c = ROLECOL[r], pic = u.pic || u.card, pinned = pins.includes(u.id);
  const traits = u.attributes.map(a => ATTR_NOTES[a]).filter(Boolean).slice(0, 4);
  const tags = badges(u.meleeAttr) + (u.msl !== null ? badges(u.mslAttr) : '') +
    (u.eop ? '<span class="badge eop" title="M2TWEOP addition">EOP</span>' : '') +
    traits.map(t => '<span class="dos-chip">' + esc(t) + '</span>').join('');
  return '<div class="dos-box" role="dialog" aria-modal="true" aria-labelledby="dos-title" tabindex="-1">' +
    '<button class="dos-x" data-dos="close" aria-label="Close">&times;</button>' +
    '<div class="dos-pic" style="border-top-color:' + c + '">' + (pic ? '<img alt="" src="' + pic + '">' : roleSvg(r, 'dos-phi')) + '</div>' +
    '<div class="dos-main">' +
    '<p class="dos-kick" style="color:' + c + '">' + roleSvg(r, 'dos-ri') + esc(u.faction) + ' &middot; ' + typeLabel(u) + '</p>' +
    '<h2 id="dos-title">' + esc(u.name) + '</h2>' +
    (u.short ? '<p class="dos-short">' + esc(u.short) + '</p>' : '') +
    '<div class="dos-battle"><div><h3>In battle</h3>' + dosBars(u) + '</div>' + radarSvg([u], true) + '</div>' +
    '<dl class="dos-facts"><div><dt>Soldiers</dt><dd>' + inGame(u.men) + (u.extras ? ' + ' + inGame(u.extras) : '') + '</dd></div>' +
    '<div><dt>Cost</dt><dd>' + u.cost + ' <span class="dim">/ ' + u.upkeep + ' upkeep</span></dd></div>' +
    '<div><dt>Training</dt><dd>' + u.turns + (u.turns === 1 ? ' turn' : ' turns') + '</dd></div></dl>' +
    '<p class="dos-where"><b>Recruited at</b> ' + dosWhere(u) + '</p>' +
    (tags ? '<div class="dos-tags">' + tags + '</div>' : '') +
    patchBlock(u) +
    '<div class="dos-act"><button data-dos="table">Full entry in table &rarr;</button>' +
    '<button data-dos="pin" aria-pressed="' + pinned + '">' + (pinned ? '&#10003; In compare' : '+ Compare') + '</button></div>' +
    '</div>' +
    '<button class="dos-nav prev" data-dos="prev" aria-label="Previous unit">&lsaquo;</button>' +
    '<button class="dos-nav next" data-dos="next" aria-label="Next unit">&rsaquo;</button>' +
    '</div>';
}
function openDossier(id, fromCard) {
  dosId = id;
  if (fromCard) dosReturn = true;
  dossier.innerHTML = dossierHtml(UNITS[id]);
  dossier.hidden = false;
  document.documentElement.classList.add('dos-open');
  dossier.querySelector('.dos-box').focus();
}
function closeDossier() {
  if (dossier.hidden) return;
  dossier.hidden = true;
  document.documentElement.classList.remove('dos-open');
  // hand focus back to the card of the unit last shown
  const card = dosReturn && document.querySelector('.warcard[data-id="' + dosId + '"]');
  if (card) card.focus();
  dosReturn = false;
}
function stepDossier(d) {
  const ids = [...document.querySelectorAll('#cards .warcard')].map(c => Number(c.dataset.id));
  const i = ids.indexOf(dosId);
  if (i >= 0) openDossier(ids[(i + d + ids.length) % ids.length]);
}
document.getElementById('cards').addEventListener('click', (e) => {
  if (e.target.closest('[data-pin]')) return;
  const card = e.target.closest('.warcard');
  if (card) openDossier(Number(card.dataset.id), true);
});
document.getElementById('cards').addEventListener('keydown', (e) => {
  if (e.target.closest('[data-pin]')) return;
  const card = e.target.closest('.warcard');
  if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDossier(Number(card.dataset.id), true); }
});
dossier.addEventListener('click', (e) => {
  if (e.target === dossier) { closeDossier(); return; }
  const b = e.target.closest('[data-dos]');
  if (!b) return;
  const act = b.dataset.dos;
  if (act === 'close') closeDossier();
  else if (act === 'prev') stepDossier(-1);
  else if (act === 'next') stepDossier(1);
  else if (act === 'table') { const id = dosId; dosReturn = false; closeDossier(); openInTable(id); }
  else if (act === 'pin') {
    const i = pins.indexOf(dosId);
    if (i >= 0) pins.splice(i, 1); else if (pins.length < 4) pins.push(dosId);
    renderPins();
    const on = pins.includes(dosId);
    b.setAttribute('aria-pressed', on);
    b.innerHTML = on ? '&#10003; In compare' : '+ Compare';
  }
});
document.addEventListener('keydown', (e) => {
  if (dossier.hidden) return;
  if (e.key === 'Escape') closeDossier();
  else if (e.key === 'ArrowLeft') stepDossier(-1);
  else if (e.key === 'ArrowRight') stepDossier(1);
});
document.getElementById('cards').addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) { e.target.outerHTML = '<div class="wc-ph"></div>'; }
}, true);
document.querySelector('thead').addEventListener('click', (e) => {
  const th = e.target.closest('th');
  if (!th || !th.dataset.k) return;
  const k = th.dataset.k;
  if (state.sortKey === k) {
    if (state.sortDir === -1) { state.sortKey = null; state.sortDir = 1; } // third click: back to faction grouping
    else state.sortDir = -1;
  } else {
    state.sortKey = k;
    state.sortDir = k === 'name' ? 1 : -1; // numeric columns: best first
  }
  render();
});
// ---- Reference module: ammunition / mounts / armour upgrades ----
const refModal = document.getElementById('ref-modal');
const refBox = refModal.querySelector('.ref-box');

function refRow(k, v) { return '<tr><td>' + k + '</td><td>' + v + '</td></tr>'; }

function refUsers(title, list) {
  if (!list.length) return '';
  return '<div class="ref-users"><h3>' + title + ' (' + list.length + ')</h3>' +
    list.map(u => '<a class="ref-unit" data-id="' + u.id + '">' + esc(u.name) + '</a>').join('') + '</div>';
}

// ---- Side-by-side comparison ----
const pins = [];

function syncCompareUrl() {
  const sp = new URLSearchParams(location.search);
  if (pins.length) sp.set('compare', pins.map(id => UNITS[id].slug).join(','));
  else sp.delete('compare');
  const qs = sp.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
}

function renderPins(skipUrl) {
  const bar = document.getElementById('cmp-bar');
  bar.hidden = pins.length === 0;
  document.body.classList.toggle('has-cmp', pins.length > 0);
  document.getElementById('cmp-items').innerHTML = pins.map(id =>
    '<span class="pin">' + esc(UNITS[id].name) + '<a data-unpin="' + id + '" title="Remove">&times;</a></span>').join('');
  const goBtn = document.getElementById('cmp-go');
  goBtn.disabled = pins.length < 2;
  goBtn.textContent = pins.length ? 'Compare (' + pins.length + ')' : 'Compare';
  const cpBtn = document.getElementById('cmp-copy');
  if (cpBtn) cpBtn.disabled = pins.length === 0;
  if (!skipUrl) syncCompareUrl();
}

// up to four distinguishable inks for overlaid unit profiles
const RC = ['#7c1d1d', '#a6822f', '#3a6038', '#3f5e8c'];
function radarVal(u, k) {
  if (k === 'def') return u.def;
  if (k === 'msl') return u.msl || 0;
  return u[k] || 0;
}
// an SVG spider chart overlaying the pinned units across six combat axes,
// each scaled against the field's 95th-percentile so shapes are comparable
function radarSvg(us, bare) {
  const ax = RADAR.axes, n = ax.length, cx = 165, cy = 158, R = 98;
  const ang = i => (-90 + i * (360 / n)) * Math.PI / 180;
  const pt = (i, r) => [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))];
  let g = '';
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    const pts = ax.map((_, i) => pt(i, R * ring).map(v => v.toFixed(1)).join(',')).join(' ');
    g += '<polygon points="' + pts + '" fill="none" stroke="#cbb98d" stroke-width="' + (ring === 1 ? 1.2 : 0.6) + '"/>';
  }
  ax.forEach((a, i) => {
    const [ex, ey] = pt(i, R);
    g += '<line x1="' + cx + '" y1="' + cy + '" x2="' + ex.toFixed(1) + '" y2="' + ey.toFixed(1) + '" stroke="#cbb98d" stroke-width="0.6"/>';
    const [lx, ly] = pt(i, R + 16);
    const anchor = Math.abs(lx - cx) < 8 ? 'middle' : (lx > cx ? 'start' : 'end');
    g += '<text x="' + lx.toFixed(1) + '" y="' + (ly + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" letter-spacing="0.5" fill="#6c5a42" font-family="Cinzel, serif">' + a.label + '</text>';
  });
  us.forEach((u, ui) => {
    const c = RC[ui % RC.length];
    const pts = ax.map((a, i) => pt(i, R * Math.min(1, radarVal(u, a.k) / a.max)).map(v => v.toFixed(1)).join(',')).join(' ');
    g += '<polygon points="' + pts + '" fill="' + c + '" fill-opacity="0.13" stroke="' + c + '" stroke-width="1.8" stroke-linejoin="round"/>';
  });
  // bare: a single unit's profile with no legend or note (the war-card dossier)
  if (bare) return '<div class="radar-wrap"><svg viewBox="0 0 330 300" width="330" height="300" role="img" aria-label="Combat profile radar">' + g + '</svg></div>';
  const legend = us.map((u, ui) => '<span class="rleg"><i style="background:' + RC[ui % RC.length] + '"></i>' + esc(u.name) + '</span>').join('');
  return '<div class="radar-wrap"><svg viewBox="0 0 330 300" width="330" height="300" role="img" aria-label="Combat profile radar comparison">' + g + '</svg><div class="radar-legend">' + legend + '</div><p class="radar-note">Each axis is scaled to the strongest units in the game, so the shape shows where a unit specialises.</p></div>';
}

function openCompare() {
  const us = pins.map(id => UNITS[id]);
  let html = '<button class="ref-close">Close</button><span class="ref-kind">Side by side</span><h2>Comparison</h2>' + radarSvg(us) + '<table>';
  html += '<tr><td></td>' + us.map(u =>
    '<th>' + (u.card ? '<img alt="" src="' + u.card + '">' : '') +
    '<a class="ref-unit" data-id="' + u.id + '">' + esc(u.name) + '</a></th>').join('') + '</tr>';
  const row = (label, vals, opts) => {
    opts = opts || {};
    const nums = vals.map(v => (typeof v === 'number' ? v : null));
    const present = nums.filter(v => v !== null);
    const best = present.length > 1 && Math.min(...present) !== Math.max(...present)
      ? (opts.lower ? Math.min(...present) : Math.max(...present)) : null;
    html += '<tr><td>' + label + '</td>' + vals.map((v, i) => {
      const txt = v === null || v === undefined || v === '' ? '<span class="dim">—</span>' : (opts.fmt ? opts.fmt(v, i) : v);
      return '<td' + (best !== null && nums[i] === best ? ' class="best"' : '') + '>' + txt + '</td>';
    }).join('') + '</tr>';
  };
  row('Faction', us.map(u => esc(u.faction)));
  row('Type', us.map(u => typeLabel(u)));
  row('Soldiers', us.map(u => u.men), { fmt: v => inGame(v) });
  row('Melee attack', us.map(u => u.atk), { fmt: (v, i) => v + badges(us[i].meleeAttr) });
  row('Charge', us.map(u => u.chg));
  row('Missile attack', us.map(u => u.msl), { fmt: (v, i) => v + badges(us[i].mslAttr) });
  row('Range', us.map(u => u.rng));
  row('Ammo', us.map(u => u.ammo));
  row('Defence', us.map(u => u.def), { fmt: (v, i) => v + ' <span class="def-split">(' + us[i].armour + '\\u00B7' + us[i].skill + '\\u00B7' + us[i].shield + ')</span>' });
  row('Morale', us.map(u => u.morale), { fmt: (v, i) => v + (us[i].lockMorale ? ' \\u221E' : '') });
  row('Hit points', us.map(u => u.hp));
  row('Heat fatigue', us.map(u => u.heat), { lower: true, fmt: v => (v ? '-' + v : '0') });
  row('Cost', us.map(u => u.cost), { lower: true });
  row('Upkeep', us.map(u => u.upkeep), { lower: true });
  row('Turns to train', us.map(u => u.turns), { lower: true });
  // efficiency — value for gold, weighted by unit size so massed and elite
  // units compare fairly (a stat × its soldier count, per 100 gold spent)
  html += '<tr class="grp"><td></td><td colspan="' + us.length + '">Efficiency &mdash; value for gold</td></tr>';
  const perGold = (u, v) => (u.cost > 0 && v != null) ? Math.round(v * inGame(u.men) / u.cost * 100) : null;
  row('Cost per soldier', us.map(u => u.cost > 0 ? Math.round(u.cost / inGame(u.men)) : null), { lower: true, fmt: v => v + 'g' });
  row('Upkeep per soldier', us.map(u => u.upkeep > 0 ? Math.round(u.upkeep / inGame(u.men) * 10) / 10 : null), { lower: true, fmt: v => v + 'g' });
  row('Attack value / 100g', us.map(u => perGold(u, u.atk)));
  row('Defence value / 100g', us.map(u => perGold(u, u.def)));
  html += '</table><p class="ref-note">Green marks the best value in each row (lowest for cost, upkeep, turns and heat). Efficiency rows weigh each stat by the unit\\u2019s soldier count, so a cheap massed regiment and an elite few-man unit are judged on the same footing.</p>';
  refBox.className = 'ref-box wide';
  refBox.innerHTML = html;
  refModal.hidden = false;
}

document.getElementById('cmp-go').addEventListener('click', openCompare);
document.getElementById('cmp-clear').addEventListener('click', () => { pins.length = 0; renderPins(); render(); });
document.getElementById('cmp-copy').addEventListener('click', (e) => {
  if (!pins.length) return;
  syncCompareUrl();
  const btn = e.currentTarget;
  const done = () => { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done, () => {});
});

function openRef(kind, key) {
  refBox.className = 'ref-box';
  let html = '<button class="ref-close">Close</button>';
  if (kind === 'proj') {
    const p = PROJ[key];
    if (!p) return;
    html += '<span class="ref-kind">Ammunition</span><h2>' + esc(p.name) + '</h2><table>';
    if (p.damage) html += refRow('Bonus damage', '+' + p.damage);
    if (p.velocity) html += refRow('Velocity', p.velocity.join('\\u2013') + ' m/s');
    if (p.accuracy !== undefined) html += refRow('Scatter', p.accuracy + ' (lower is more accurate)');
    if (p.mass) html += refRow('Mass', p.mass);
    if (p.flags.length) html += refRow('Traits', p.flags.join(', '));
    html += '</table>';
    html += '<p class="ref-note">Heavier, faster missiles keep more punch at range; fire, poison and silverthorn shots carry the effects their name promises.</p>';
    html += refUsers('Fired by', UNITS.filter(u => u.mslName && u.mslName.toLowerCase() === key));
  } else if (kind === 'mount') {
    const m = MOUNTS[key];
    if (!m) return;
    html += '<span class="ref-kind">Mount</span><h2>' + esc(m.name) + '</h2><table>';
    if (m.class) html += refRow('Class', m.class + ' (mount_effect bonuses key off this)');
    if (m.mass) html += refRow('Mass', m.mass + ' (collision weight when charging)');
    if (m.radius) html += refRow('Size', 'radius ' + m.radius + (m.height ? ', height ' + m.height : '') + ' m');
    if (m.riders > 1) html += refRow('Riders', m.riders);
    html += '</table>';
    html += refUsers('Ridden by', UNITS.filter(u => u.mount && u.mount.toLowerCase() === key));
  } else if (kind === 'armour') {
    const u = UNITS[Number(key)];
    if (!u) return;
    html += '<span class="ref-kind">Armour upgrades</span><h2>' + esc(u.name) + '</h2><table>';
    html += refRow('Levels', u.armourUg.join(' \\u2192 '));
    html += refRow('Upgrades', (u.armourUg.length - 1) + ' (+1 armour each)');
    html += '</table>';
    html += '<p class="ref-note">Retraining in a settlement with a high enough tier of smith raises the unit through these armour levels: each step adds +1 to the armour stat (and often a more armoured look). The first number is the level the unit is recruited at.</p>';
  }
  refBox.innerHTML = html;
  refModal.hidden = false;
}

function jumpToUnit(id) {
  refModal.hidden = true;
  state.q = ''; state.faction = ''; state.cat = ''; state.sortKey = null;
  document.getElementById('q').value = '';
  document.getElementById('faction').value = '';
  for (const x of document.querySelectorAll('.catbtns button')) x.classList.toggle('active', x.dataset.cat === '');
  state.open.add(Number(id));
  setHash(UNITS[Number(id)].slug);
  render();
  const row = document.querySelector('tr.unit[data-id="' + id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
}

// ---- Deep links: the URL hash tracks the most recently opened unit ----
function setHash(slug) {
  history.replaceState(null, '', slug ? '#' + slug : location.pathname + location.search);
}
function openFromHash() {
  const slug = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (!slug) return;
  const u = UNITS.find(x => x.slug === slug);
  if (u && !state.open.has(u.id)) jumpToUnit(u.id);
}
window.addEventListener('hashchange', openFromHash);

document.addEventListener('click', (e) => {
  const cp = e.target.closest('a[data-copy]');
  if (cp) {
    const slug = cp.dataset.copy;
    setHash(slug);
    const url = location.href.split('#')[0] + '#' + slug;
    const done = () => { cp.textContent = 'copied!'; setTimeout(() => { cp.textContent = 'copy link'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => {});
    return;
  }
  const pin = e.target.closest('[data-pin]');
  if (pin) {
    const id = Number(pin.dataset.pin);
    const i = pins.indexOf(id);
    if (i >= 0) pins.splice(i, 1);
    else if (pins.length < 4) pins.push(id);
    renderPins();
    render(); // refresh pin buttons and labels in table, cards, and open details
    return;
  }
  const unpin = e.target.closest('a[data-unpin]');
  if (unpin) {
    pins.splice(pins.indexOf(Number(unpin.dataset.unpin)), 1);
    renderPins();
    render();
    return;
  }
  const ref = e.target.closest('a.ref');
  if (ref) { const [kind, key] = ref.dataset.ref.split(':'); openRef(kind, key); return; }
  const unitLink = e.target.closest('a.ref-unit');
  if (unitLink) { jumpToUnit(unitLink.dataset.id); return; }
  if (e.target.closest('.ref-close') || (e.target === refModal)) refModal.hidden = true;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') refModal.hidden = true; });

// Image fallbacks when the portraits/ or cards/ folders are absent (e.g. the
// site was shared as index.html alone): detail portrait -> card -> remove;
// row thumbnail -> remove.
document.getElementById('rows').addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.dataset.fb) {
    const u = UNITS[Number(img.dataset.fb)];
    delete img.dataset.fb;
    if (u && u.card) { img.src = u.card; img.className = 'small'; img.dataset.last = '1'; }
    else img.closest('.detail-card')?.remove();
    return;
  }
  if (img.dataset.last) img.closest('.detail-card')?.remove();
  else if (img.classList.contains('card')) img.remove();
}, true);

document.getElementById('rows').addEventListener('click', (e) => {
  if (e.target.closest('[data-pin]')) return;
  const tr = e.target.closest('tr.unit');
  if (!tr) return;
  const id = Number(tr.dataset.id);
  if (state.open.has(id)) {
    state.open.delete(id);
    if (location.hash === '#' + UNITS[id].slug) setHash('');
  } else {
    state.open.add(id);
    setHash(UNITS[id].slug);
  }
  render();
});

// The browser's scroll restoration on reload would override the deep-link
// scroll; take over when the page is opened with a unit hash.
if (location.hash && 'scrollRestoration' in history) history.scrollRestoration = 'manual';
const qpCmp = new URLSearchParams(location.search).get('compare');
if (qpCmp) {
  for (const slug of qpCmp.split(',')) {
    const u = UNITS.find(x => x.slug === slug.trim());
    if (u && !pins.includes(u.id) && pins.length < 4) pins.push(u.id);
  }
  renderPins(true);
}
render();
openFromHash();
if (pins.length >= 2 && qpCmp) openCompare();
// 'instant' overrides the page's smooth scrolling, which the browser can
// cancel while loading; re-assert after load because the browser's own
// (failed) fragment-scroll can override an earlier position.
// Late reflows (font swap, lazy images) shift the deep-linked row after the
// first scroll; keep it centred for the first moments unless the user
// intervenes.
const dlScroll = () => {
  const row = document.querySelector('tr.unit.open');
  if (!row) return;
  const r = row.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight) row.scrollIntoView({ block: 'center', behavior: 'instant' });
};
if (location.hash) {
  let active = true;
  const stop = () => { active = false; };
  for (const evName of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
    window.addEventListener(evName, stop, { once: true, passive: true });
  }
  const tick = setInterval(() => { if (active) dlScroll(); }, 250);
  setTimeout(() => clearInterval(tick), 3000);
}
</script>
</body>
</html>
`;
}

// ----------------------------------------------------------- buildings page

function buildBuildingsHtml(model) {
  const bldJson = JSON.stringify(model.buildings);
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Buildings &amp; Guilds</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.35;
}
header {
  text-align: center;
  padding: 26px 16px 10px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
.controls {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  justify-content: center;
  padding: 10px 16px;
  background: var(--parchment-dark);
  border-bottom: 1px solid var(--line-dark);
  box-shadow: 0 2px 6px rgba(60,40,10,.15);
}
.controls input[type=search] {
  font-family: var(--serif);
  font-size: 15px;
  color: var(--ink);
  background: #fbf6e7;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 4px 8px;
  width: 230px;
}
.controls select {
  font-family: var(--serif);
  font-size: 15px;
  color: var(--ink);
  background: #fbf6e7;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 4px 8px;
}
.catbtns { display: flex; flex-wrap: wrap; gap: 0; border: 1px solid var(--line-dark); border-radius: 3px; overflow: hidden; }
.catbtns button {
  font-family: var(--display);
  font-size: 11.5px;
  letter-spacing: .05em;
  padding: 5px 10px;
  background: #fbf6e7;
  border: none;
  border-right: 1px solid var(--line);
  color: var(--ink-soft);
  cursor: pointer;
}
.catbtns button:last-child { border-right: none; }
.catbtns button.active { background: var(--accent); color: #f6eeda; }
.count { font-style: italic; color: var(--ink-soft); font-size: 14px; }
main { max-width: 1100px; margin: 0 auto; padding: 12px 14px 60px; }
table { width: 100%; border-collapse: collapse; }
thead th {
  position: sticky;
  top: calc(var(--railh, 0px) + var(--ctrlh, 49px));
  z-index: 10;
  font-family: var(--display);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: #f3ead2;
  background: #4a3520;
  padding: 6px 7px;
  border: 1px solid #382818;
  user-select: none;
  white-space: nowrap;
}
thead th.num { text-align: right; }
tbody td { padding: 4px 8px; border: 1px solid var(--line); font-size: 15px; }
td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr.bld { cursor: pointer; background: var(--parchment); }
tr.bld:nth-child(even of .bld) { background: var(--row-alt); }
tr.bld:hover { background: #e2d3ac; }
tr.bld.open { background: #ddcda2; }
td.name { font-weight: 600; font-size: 15.5px; }
td.name .guildtag { font-weight: 400; font-style: italic; color: var(--gold); font-size: 13px; margin-left: 8px; }
td.name .kindtag { font-weight: 400; font-style: italic; color: var(--ink-soft); font-size: 13px; margin-left: 8px; }
td.name .eoptag {
  font-weight: 400;
  font-size: 10.5px;
  letter-spacing: .04em;
  border: 1px solid var(--accent);
  color: var(--accent);
  border-radius: 3px;
  padding: 0 3px;
  margin-left: 8px;
  vertical-align: 1px;
}
td.name img.bpic {
  height: 34px;
  width: 34px;
  object-fit: cover;
  vertical-align: middle;
  margin-right: 8px;
  border: 1px solid var(--line-dark);
  border-radius: 2px;
  background: #2e2418;
}
td.facs { color: var(--ink-soft); font-size: 13.5px; }
tr.cat-row td {
  font-family: var(--display);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: .14em;
  text-transform: uppercase;
  color: var(--accent);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--line-dark);
  padding: 7px 10px;
  text-align: center;
}
tr.cat-row td .fcount { color: var(--ink-soft); font-size: 12px; letter-spacing: .05em; margin-left: 8px; }
.dim { color: var(--ink-soft); font-size: 12.5px; }
tr.detail td {
  background: #faf3df;
  border: 1px solid var(--line-dark);
  padding: 12px 18px 14px;
  white-space: normal;
}
.bdesc { font-style: italic; color: var(--ink-soft); max-width: 80ch; margin: 0 0 6px; }
.lvl { display: flex; gap: 14px; align-items: flex-start; padding: 10px 0; border-top: 1px dotted var(--line); }
.lvl:first-of-type { border-top: none; }
.lvl img { width: 56px; height: 56px; object-fit: cover; border: 1px solid var(--line-dark); border-radius: 3px; background: #2e2418; flex: none; }
.lvl .tiername { font-weight: 600; font-size: 15.5px; }
.lvl .tiername .dim { font-weight: 400; }
.lvl .fx, .lvl .rec, .lvl .req { font-size: 14px; margin-top: 2px; }
.lvl .fx b, .lvl .rec b, .lvl .req b {
  font-family: var(--display);
  font-weight: 600;
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
  margin-right: 6px;
}
.rgrp { margin: 2px 0 2px 8px; }
.rfac {
  font-family: var(--display);
  font-weight: 600;
  font-size: 10px;
  letter-spacing: .05em;
  text-transform: uppercase;
  color: var(--gold);
  margin-right: 6px;
}
.cond { border-bottom: 1px dotted var(--line-dark); cursor: help; }
.ghow { margin: 4px 0 10px; padding: 8px 12px; background: rgba(138,109,47,.07); border: 1px solid var(--line); border-radius: 3px; max-width: 80ch; }
.ghow > b {
  font-family: var(--display);
  font-weight: 600;
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
}
.ghow ul { margin: 4px 0 0; padding-left: 20px; font-size: 14px; }
.ghow li { margin: 2px 0; }
a.unitlink { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
a.unitlink:hover { background: rgba(122,31,31,.08); }
tr.bld.flash { animation: rowflash 1.6s ease-out; }
@keyframes rowflash { 0% { background: #d8b86a; } 100% { background: var(--row-alt); } }
#tree { overflow-x: auto; }
#tree table { width: 100%; border-collapse: collapse; min-width: 760px; }
#tree td { padding: 4px 8px; border: 1px solid var(--line); font-size: 13.5px; vertical-align: top; background: var(--parchment); }
#tree tr:nth-child(even) td { background: var(--row-alt); }
#tree td.cname { font-weight: 600; font-size: 14px; }
#tree a.goto { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); cursor: pointer; display: inline-block; margin: 1px 0; }
#tree a.goto:hover { background: rgba(122,31,31,.08); }
#tree .note { font-style: italic; color: var(--ink-soft); font-size: 13px; margin: 8px 0; }
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 30px; font-size: 17px; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  tbody td { padding: 3px 5px; font-size: 13.5px; }
  td.name { white-space: normal; }
  .hide-xs { display: none; }
  header h1 { font-size: 24px; }
  .controls input[type=search] { width: 130px; }
  main { padding: 8px 4px 60px; }
  .lvl { flex-direction: row; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('buildings.html')}
<header>
  <h1>AGO &mdash; Buildings &amp; Guilds</h1>
  <p class="sub">Every structure of Middle-earth, from palisade to citadel &middot; Medieval II: Total War</p>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search buildings&hellip;" autocomplete="off">
  <select id="fac"><option value="">All factions</option></select>
  <span class="catbtns" id="cats">
    <button data-cat="" class="active">All</button>
    <button data-cat="Military">Military</button>
    <button data-cat="Defence">Defence</button>
    <button data-cat="Economy">Economy</button>
    <button data-cat="Civic">Civic</button>
    <button data-cat="Regional">Regional</button>
    <button data-cat="Guilds">Guilds</button>
    <button data-cat="Other">Other</button>
  </span>
  <span class="catbtns" id="views">
    <button data-view="list" class="active">List</button>
    <button data-view="tree">Tech tree</button>
  </span>
  <span class="catbtns" id="kinds" hidden>
    <button data-kind="city" class="active">City</button>
    <button data-kind="castle">Castle</button>
  </span>
  <span class="count" id="count"></span>
</div>

<main>
  <table id="listtbl">
    <thead>
      <tr>
        <th>Building</th>
        <th class="num">Tiers</th>
        <th class="num hide-xs">Cost</th>
        <th>Factions</th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
  <div id="tree" hidden></div>
  <div class="empty" id="empty" hidden>No buildings match these filters.</div>
</main>

<footer>Generated ${generated} from <code>export_descr_buildings.txt</code> &middot; ${model.buildings.length} building chains &middot; guild levels are offered when a settlement accumulates the listed guild points &middot; * = conditional bonus (hover for the requirement)</footer>

<script>
const BLD = ${bldJson};
BLD.forEach((b, i) => { b.id = i; });
const CATS = ['Military', 'Defence', 'Economy', 'Civic', 'Regional', 'Guilds', 'Other'];
const state = { q: '', cat: '', fac: '', view: 'list', kind: 'city', open: new Set() };

const $fac = document.getElementById('fac');
for (const f of [...new Set(BLD.flatMap(b => b.facs))].sort()) {
  const o = document.createElement('option');
  o.value = f;
  o.textContent = f;
  $fac.appendChild(o);
}

const setCtrlH = () => document.documentElement.style.setProperty('--ctrlh',
  document.querySelector('.controls').offsetHeight + 'px');
window.addEventListener('resize', setCtrlH);
setCtrlH();

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function matches(b) {
  if (state.cat && b.cat !== state.cat) return false;
  if (state.fac && b.facs.length && !b.facs.includes(state.fac)) return false;
  if (state.q) {
    const q = state.q.toLowerCase();
    const hay = (b.name + ' ' + b.levels.map(l => l.name + ' ' + Object.values(l.names).join(' ')).join(' ') + ' ' + b.facs.join(' ') + ' ' + b.guild).toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function costRange(b) {
  const costs = b.levels.map(l => l.cost).filter(c => c > 0);
  if (!costs.length) return '<span class="dim">—</span>';
  const lo = Math.min(...costs), hi = Math.max(...costs);
  return lo === hi ? String(lo) : lo + '–' + hi;
}

// chains restricted to one settlement type get a tag, so the paired
// city/castle versions of a same-named chain are distinguishable
function chainKind(b) {
  const kinds = [...new Set(b.levels.map(l => l.kind))];
  return kinds.length === 1 && kinds[0] ? kinds[0] : '';
}

function rowHtml(b) {
  const first = b.levels.filter(lvlVisible)[0] || b.levels[0];
  const rpic = lvlPic(first);
  const pic = rpic ? '<img class="bpic" loading="lazy" alt="" src="' + rpic + '">' : '';
  const kind = chainKind(b);
  const facs = state.fac ? (b.facs.length ? state.fac : 'All factions')
    : b.facs.length ? (b.facs.length > 4 ? b.facs.slice(0, 4).join(', ') + ' +' + (b.facs.length - 4) : b.facs.join(', ')) : 'All factions';
  return '<tr class="bld' + (state.open.has(b.id) ? ' open' : '') + '" data-id="' + b.id + '">' +
    '<td class="name">' + pic + esc(lvlName(first)) + (b.guild ? '<span class="guildtag">guild</span>' : '') + (b.eop ? '<span class="eoptag" title="Created at runtime by the M2TWEOP campaign scripts">EOP</span>' : '') + (kind ? '<span class="kindtag">' + kind + '</span>' : '') + '</td>' +
    '<td class="num">' + b.tiers + '</td>' +
    '<td class="num hide-xs">' + costRange(b) + '</td>' +
    '<td class="facs">' + esc(facs) + '</td>' +
  '</tr>';
}

// faction-resolved name and picture for a level
function lvlName(l) { return (state.fac && l.names[state.fac]) || l.name; }
function lvlPic(l) { return (state.fac && l.pics[state.fac]) || l.pic; }
function lvlVisible(l) { return !state.fac || !l.facs.length || l.facs.includes(state.fac); }

function recruitLink(r) {
  return (r.s ? '<a class="unitlink" href="units.html#' + r.s + '">' + esc(r.n) + '</a>' : esc(r.n)) +
    (r.exp ? ' <span class="dim">+' + r.exp + ' exp</span>' : '');
}

function recruitsHtml(l) {
  if (!l.recruits.length) return '';
  if (state.fac) {
    const list = l.recruits.filter(r => !r.f.length || r.f.includes(state.fac));
    if (!list.length) return '';
    return '<div class="rec"><b>Recruits</b>' + list.map(recruitLink).join(', ') + '</div>';
  }
  // no faction selected: group by faction so rosters don't blend
  const groups = new Map();
  for (const r of l.recruits) {
    for (const k of (r.f.length ? r.f : ['Any owner'])) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
  }
  const order = [...groups.keys()].sort((a, b) =>
    a === 'Any owner' ? -1 : b === 'Any owner' ? 1 : a.localeCompare(b));
  if (order.length === 1) {
    return '<div class="rec"><b>Recruits</b>' + groups.get(order[0]).map(recruitLink).join(', ') + '</div>';
  }
  return '<div class="rec"><b>Recruits</b>' + order.map(k =>
    '<div class="rgrp"><span class="rfac">' + esc(k) + '</span>' + groups.get(k).map(recruitLink).join(', ') + '</div>').join('') + '</div>';
}

function levelHtml(l) {
  const head = 'Tier ' + l.tier + '/' + l.of + ' — ' + esc(lvlName(l)) +
    ' <span class="dim">' + [l.kind, l.cost ? l.cost + ' gold' : '', l.time ? l.time + (l.time === 1 ? ' turn' : ' turns') : '', l.min && l.min !== 'village' ? 'from ' + esc(l.min) : ''].filter(Boolean).join(' · ') + '</span>';
  const parts = ['<div class="tiername">' + head + '</div>'];
  const fx = (state.fac && l.ffx[state.fac]) || l.effects;
  if (fx.length) parts.push('<div class="fx"><b>Effects</b>' + fx.join(' · ') + '</div>');
  const rec = recruitsHtml(l);
  if (rec) parts.push(rec);
  const reqs = [];
  if (l.points !== null && l.points !== undefined) reqs.push(l.points + ' guild points');
  if (l.hr.length) reqs.push('region: ' + l.hr.join(', '));
  if (l.ev.length) reqs.push('event: ' + l.ev.join(', '));
  if (reqs.length) parts.push('<div class="req"><b>Requires</b>' + esc(reqs.join(' · ')) + '</div>');
  const pic = lvlPic(l) ? '<img loading="lazy" alt="" src="' + lvlPic(l) + '">' : '';
  return '<div class="lvl">' + pic + '<div>' + parts.join('') + '</div></div>';
}

function detailHtml(b) {
  const desc = b.desc ? '<p class="bdesc">' + esc(b.desc) + '</p>' : '';
  let guild = '';
  if (b.how.length || b.gfacs.length) {
    guild = '<div class="ghow"><b>Earning guild points</b>' +
      (b.gfacs.length ? '<div class="dim">Offered to: ' + esc(b.gfacs.join(', ')) + '</div>' : '') +
      '<ul>' + b.how.map(h => '<li>' + esc(h) + '</li>').join('') + '</ul></div>';
  }
  const ls = b.levels.filter(lvlVisible);
  return '<tr class="detail"><td colspan="4">' + desc + guild + ls.map(levelHtml).join('') + '</td></tr>';
}

// ---- Tech-tree view: which tier unlocks at which settlement size ----
const SIZES = ['village', 'town', 'large town', 'city', 'large city', 'huge city'];
// castle settlements use the same six internal size steps, but with their own
// stage names — switching the toggle relabels the columns accordingly
const SIZE_LABELS = {
  city: ['Village', 'Town', 'Large Town', 'City', 'Large City', 'Huge City'],
  castle: ['Village', 'Motte &amp; Bailey', 'Wooden Castle', 'Castle', 'Fortress', 'Citadel'],
};

function treeLevels(b) {
  return b.levels.filter(l =>
    (l.kind === '' || l.kind === state.kind) &&
    (!state.fac || !l.facs.length || l.facs.includes(state.fac)));
}

function renderTree(list) {
  let html = '<table><thead><tr><th>Building</th>' + SIZE_LABELS[state.kind].map(s => '<th>' + s + '</th>').join('') + '</tr></thead><tbody>';
  let shown = 0;
  for (const cat of CATS) {
    const group = list.filter(b => b.cat === cat).map(b => ({ b, ls: treeLevels(b) })).filter(x => x.ls.length);
    if (!group.length) continue;
    html += '<tr class="cat-row"><td colspan="7">' + cat + '<span class="fcount">' + group.length + (group.length === 1 ? ' chain' : ' chains') + '</span></td></tr>';
    for (const { b, ls } of group) {
      shown += 1;
      html += '<tr><td class="cname">' + esc(lvlName(ls[0])) + '</td>' + SIZES.map(size => {
        const here = ls.filter(l => (l.min || 'village') === size);
        return '<td>' + here.map(l =>
          '<a class="goto" data-goto="' + b.slug + '" title="Open in list view">' + esc(lvlName(l)) + '</a>' +
          (l.points !== null && l.points !== undefined ? ' <span class="dim">' + l.points + ' pts</span>' : '')
        ).join('<br>') + '</td>';
      }).join('') + '</tr>';
    }
  }
  html += '</tbody></table>';
  document.getElementById('tree').innerHTML = html;
  return shown;
}

function render() {
  const list = BLD.filter(matches);
  const isTree = state.view === 'tree';
  document.getElementById('listtbl').hidden = isTree;
  document.getElementById('tree').hidden = !isTree;
  document.getElementById('kinds').hidden = !isTree;
  let shown = list.length;
  if (isTree) {
    shown = renderTree(list);
    document.getElementById('rows').innerHTML = '';
  } else {
    let html = '';
    for (const cat of CATS) {
      const group = list.filter(b => b.cat === cat);
      if (!group.length) continue;
      html += '<tr class="cat-row"><td colspan="4">' + cat + '<span class="fcount">' + group.length + (group.length === 1 ? ' chain' : ' chains') + '</span></td></tr>';
      for (const b of group) {
        html += rowHtml(b);
        if (state.open.has(b.id)) html += detailHtml(b);
      }
    }
    document.getElementById('rows').innerHTML = html;
    document.getElementById('tree').innerHTML = '';
  }
  document.getElementById('empty').hidden = shown > 0;
  document.getElementById('count').textContent = shown + ' of ' + BLD.length + ' chains';
}

document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); render(); });
$fac.addEventListener('change', (e) => { state.fac = e.target.value; render(); });
document.getElementById('cats').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.cat = btn.dataset.cat;
  for (const x of document.querySelectorAll('#cats button')) x.classList.toggle('active', x === btn);
  render();
});
document.getElementById('views').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.view = btn.dataset.view;
  for (const x of document.querySelectorAll('#views button')) x.classList.toggle('active', x === btn);
  render();
});
document.getElementById('kinds').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.kind = btn.dataset.kind;
  for (const x of document.querySelectorAll('#kinds button')) x.classList.toggle('active', x === btn);
  render();
});
// tree cell -> open the chain in list view
document.getElementById('tree').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-goto]');
  if (!a) return;
  state.view = 'list';
  for (const x of document.querySelectorAll('#views button')) x.classList.toggle('active', x.dataset.view === 'list');
  const b = BLD.find(x => x.slug === a.dataset.goto);
  if (b) { state.open.add(b.id); setHash(b.slug); }
  render();
  const row = b && document.querySelector('tr.bld[data-id="' + b.id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
});

function setHash(slug) {
  history.replaceState(null, '', slug ? '#' + slug : location.pathname + location.search);
}
function openFromHash() {
  const slug = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (!slug) return;
  const b = BLD.find(x => x.slug === slug);
  if (!b || state.open.has(b.id)) return;
  state.q = ''; state.cat = '';
  document.getElementById('q').value = '';
  for (const x of document.querySelectorAll('#cats button')) x.classList.toggle('active', x.dataset.cat === '');
  state.open.add(b.id);
  render();
  const row = document.querySelector('tr.bld[data-id="' + b.id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
}
window.addEventListener('hashchange', openFromHash);

document.getElementById('rows').addEventListener('click', (e) => {
  if (e.target.closest('a')) return; // unit links navigate, don't toggle
  const tr = e.target.closest('tr.bld');
  if (!tr) return;
  const id = Number(tr.dataset.id);
  if (state.open.has(id)) {
    state.open.delete(id);
    if (location.hash === '#' + BLD[id].slug) setHash('');
  } else {
    state.open.add(id);
    setHash(BLD[id].slug);
  }
  render();
});

// drop broken images (buildingpics/ folder absent)
document.getElementById('rows').addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.remove();
}, true);

if (location.hash && 'scrollRestoration' in history) history.scrollRestoration = 'manual';
render();
openFromHash();
// Late reflows (font swap, lazy images) shift the deep-linked row after the
// first scroll; keep it centred for the first moments unless the user
// intervenes.
const dlScroll = () => {
  const row = document.querySelector('tr.bld.open');
  if (!row) return;
  const r = row.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight) row.scrollIntoView({ block: 'center', behavior: 'instant' });
};
if (location.hash) {
  let active = true;
  const stop = () => { active = false; };
  for (const evName of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
    window.addEventListener(evName, stop, { once: true, passive: true });
  }
  const tick = setInterval(() => { if (active) dlScroll(); }, 250);
  setTimeout(() => clearInterval(tick), 3000);
}
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------ factions page

function buildFactionsHtml(model) {
  const facJson = JSON.stringify(model.factionPages);
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Factions</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --good: #2f5d31;
  --bad: #8a2525;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.35;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
main { max-width: 1100px; margin: 0 auto; padding: 12px 14px 60px; }
h2.side {
  font-family: var(--display);
  font-weight: 700;
  font-size: 17px;
  letter-spacing: .14em;
  text-transform: uppercase;
  text-align: center;
  margin: 26px 0 10px;
  padding: 7px 10px;
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--line-dark);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
}
h2.side.good { color: var(--good); }
h2.side.evil { color: var(--bad); }
.fcard {
  border: 1px solid var(--line-dark);
  border-left: 4px solid var(--sc, var(--line-dark));
  border-radius: 3px;
  background: var(--parchment);
  margin: 0 0 10px;
  cursor: pointer;
  transition: background .15s ease, transform .16s ease, box-shadow .16s ease;
}
/* scroll-reveal: base state is visible, so content never hides if JS is off */
.fcard.in { animation: riseIn .5s ease; }
@keyframes riseIn { from { opacity: .001; transform: translateY(14px); } to { opacity: 1; transform: none; } }
.fcard:not(.open):hover { background: #efe6cd; transform: translateY(-2px); box-shadow: 0 6px 16px rgba(60,40,10,.16); }
.fcard.open { background: #f7f0dd; cursor: default; }
.fhead { display: flex; align-items: center; gap: 14px; padding: 8px 14px; }
.fhead img { width: 44px; height: 44px; object-fit: contain; flex: none; }
.fhead .fname { font-family: var(--display); font-weight: 700; font-size: 19px; letter-spacing: .06em; }
.fhead .fmeta { color: var(--ink-soft); font-size: 13.5px; margin-top: 1px; }
.fhead .fnum {
  margin-left: auto;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
  font-size: 13.5px;
  white-space: nowrap;
}
.fbody { display: none; padding: 0 16px 14px; border-top: 1px dotted var(--line); }
.fcard.open .fbody { display: block; }
.fbody .cols { display: flex; gap: 28px; flex-wrap: wrap; margin-top: 10px; }
.fbody .col { flex: 1 1 300px; min-width: 260px; }
.fbody h3 {
  font-family: var(--display);
  font-weight: 600;
  font-size: 11px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--gold);
  margin: 12px 0 4px;
}
.fbody p { margin: 0 0 8px; max-width: 66ch; line-height: 1.5; }
.fbody .quote { font-style: italic; color: var(--ink-soft); }
.fbody .hstar { color: var(--gold); margin-left: 3px; font-size: 13px; }
.fbody .morebtn {
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  font-style: italic;
  color: var(--accent);
  border-bottom: 1px dotted var(--accent);
  cursor: pointer;
  margin: 2px 0 8px;
}
.fbody .morebtn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
.fbody .quests { border-top: 1px dotted var(--line); margin-top: 14px; padding-top: 2px; }
/* questline index: a chronicle's table of contents — title rows with dotted
   leaders, each unfolding its description on demand */
.quest { margin: 0; }
.qrow {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 6px 2px;
  background: none;
  border: 0;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  text-align: left;
}
.qrow .qmark { flex: none; color: var(--gold); font-size: 12px; transform: translateY(-1px); }
.qrow .qtitle { font-family: var(--display); font-weight: 600; font-size: 14px; letter-spacing: .02em; }
.qrow .qleader { flex: 1; min-width: 30px; border-bottom: 2px dotted rgba(139,115,71,.5); transform: translateY(-4px); }
.qrow .qtoggle { flex: none; width: 14px; text-align: center; color: var(--ink-soft); font-size: 15px; }
.qrow:hover .qtitle { color: var(--accent); }
.qrow:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-radius: 2px; }
.quest.qopen .qtitle { color: var(--accent); }
.qbody { padding: 2px 26px 12px; }
.qbody p { margin: 2px 0 8px; max-width: 66ch; line-height: 1.5; }
.fbody a.unitlink { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); cursor: pointer; }
.fbody a.unitlink:hover { background: rgba(122,31,31,.08); }
.fbody .roster {
  font-family: var(--display);
  font-size: 12px;
  letter-spacing: .04em;
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  background: var(--accent);
  color: #f6eeda;
  padding: 4px 12px;
  text-decoration: none;
  display: inline-block;
  margin-top: 10px;
}
.dim { color: var(--ink-soft); font-size: 12.5px; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  .fhead .fnum { display: none; }
  main { padding: 8px 6px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('factions.html')}
<header>
  <h1>AGO &mdash; Factions</h1>
  <p class="sub">The free peoples and the shadow &middot; Medieval II: Total War</p>
</header>

<main id="main"></main>

<footer>Generated ${generated} from <code>campaign_descriptions.txt</code> &amp; <code>factionData.lua</code> &middot; ${model.factionPages.length} playable factions &middot; click a faction for its full campaign overview</footer>

<script src="lore.js"></script>
<script>
const FAC = ${facJson};
FAC.forEach((f, i) => { f.id = i; });
const open = new Set();
const qopen = new Set(); // expanded questline rows, "slug:index"
const bopen = new Set(); // cards showing the full campaign overview

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function tierLine(list) {
  return list.map(u => u.s
    ? '<a class="unitlink" href="units.html#' + u.s + '">' + esc(u.n) + '</a>'
    : esc(u.n)).join(', ');
}

// The campaign blurb: bold the section headers, italicise the lore quote.
// One entry per block, so the card can fold long overviews.
function descrBlocks(f) {
  const paras = f.descr.split(/\\n+/).map(p => p.trim()).filter(Boolean)
    .filter(p => !/^(Leader|Heir|Capital):/.test(p));
  return paras.map(p => {
    const hm = p.match(/^([A-Z][\\w'\\u2019 -]{2,30}):\\s*([\\s\\S]*)$/);
    if (hm) return { h: true, html: '<h3>' + esc(hm[1]) + '</h3>' + (hm[2] ? '<p>' + esc(hm[2]) + '</p>' : '') };
    if (/^[\\u201c"]/.test(p)) return { h: false, html: '<p class="quote">' + esc(p) + '</p>' };
    return { h: false, html: '<p>' + esc(p) + '</p>' };
  });
}

// Overviews open folded to their first two sections; the rest unfolds.
function descrHtml(f) {
  const blocks = descrBlocks(f);
  let cut = -1;
  let hs = 0;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].h && ++hs === 3) { cut = i; break; }
  }
  const all = bopen.has(f.id) || cut < 0;
  return (all ? blocks : blocks.slice(0, cut)).map(b => b.html).join('') +
    (cut >= 0
      ? '<button class="morebtn" data-more="' + f.id + '">' +
        (all ? 'Show less &uarr;' : 'Read the full overview &darr;') + '</button>'
      : '');
}

// Questlines and campaign scripts, from the in-game faction overview
// (factionOverviews.lua). Rendered as an index of title rows — the list of
// quest names is scannable on its own — each unfolding its description.
function questsHtml(f) {
  if (!f.quests.length) return '';
  return '<div class="quests"><h3>Questlines &amp; campaign scripts (' + f.quests.length + ')</h3>' +
    f.quests.map((q, i) => {
      const key = f.slug + ':' + i;
      const isOpen = qopen.has(key);
      return '<div class="quest' + (isOpen ? ' qopen' : '') + '">' +
        '<button class="qrow" data-q="' + key + '" aria-expanded="' + isOpen + '">' +
          '<span class="qmark">&#10022;</span>' +
          '<span class="qtitle">' + esc(q.t) + '</span>' +
          '<span class="qleader"></span>' +
          '<span class="qtoggle">' + (isOpen ? '&minus;' : '+') + '</span>' +
        '</button>' +
        (isOpen ? '<div class="qbody">' +
          q.d.split(/\\n{2,}/).map(p => '<p>' + esc(p).replace(/\\n/g, '<br>') + '</p>').join('') +
        '</div>' : '') +
      '</div>';
    }).join('') + '</div>';
}

// In-game scrolls and event popups from the faction's campaign scripts — the
// announcements of quest triggers and rewards, in the same index style.
function loreHtml(f) {
  if (!f.lore.length) return '';
  return '<div class="quests"><h3>Chronicles &amp; events (' + f.lore.length + ')</h3>' +
    f.lore.map((q, i) => {
      const key = 'l:' + f.slug + ':' + i;
      const isOpen = qopen.has(key);
      return '<div class="quest' + (isOpen ? ' qopen' : '') + '">' +
        '<button class="qrow" data-q="' + key + '" aria-expanded="' + isOpen + '">' +
          '<span class="qmark">&#10070;</span>' +
          '<span class="qtitle">' + esc(q.t) + '</span>' +
          '<span class="qleader"></span>' +
          '<span class="qtoggle">' + (isOpen ? '&minus;' : '+') + '</span>' +
        '</button>' +
        (isOpen ? '<div class="qbody">' +
          q.d.split(/\\n{2,}/).map(p => '<p>' + esc(p).replace(/\\n/g, '<br>') + '</p>').join('') +
          (q.q ? '<p class="quote">' + esc(q.q) + (q.a ? ' <span class="dim">' + esc(q.a) + '</span>' : '') + '</p>' : '') +
        '</div>' : '') +
      '</div>';
    }).join('') + '</div>';
}

// Factions differ in how far their smiths can upgrade unit armour; events can
// unlock levels beyond the everyday maximum.
function smithHtml(f) {
  const s = f.smith;
  if (!s || (!s.base && !s.cond)) return '';
  const link = s.slug
    ? ' &middot; via <a class="unitlink" href="buildings.html#' + s.slug + '">' + esc(s.cname) + '</a>'
    : '';
  let txt;
  if (s.base) {
    txt = 'Smiths can upgrade unit armour to level ' + s.base +
      (s.cond ? ', and to level ' + s.cond + ' through special events or buildings' : '') + '.';
  } else {
    txt = 'Armour upgrades (to level ' + s.cond + ') only through special events or buildings.';
  }
  return '<h3>Armour upgrades</h3><p>' + txt + link + '</p>';
}

function cardHtml(f) {
  const c = f.counts;
  const breakdown = [
    c.infantry && c.infantry + ' infantry', c.ranged && c.ranged + ' ranged',
    c.cavalry && c.cavalry + ' cavalry', c.siege && c.siege + ' siege', c.ships && c.ships + ' ships',
  ].filter(Boolean).join(' · ');
  const meta = [f.leader && 'Leader: ' + f.leader, f.capital && 'Capital: ' + f.capital].filter(Boolean).join(' · ');
  let body = '';
  if (open.has(f.id)) {
    body = '<div class="fbody">' +
      '<div class="cols"><div class="col">' + descrHtml(f) + '</div>' +
      '<div class="col">' +
      (window.tgLore ? tgLore(f.name, 'In the legendarium') : '') +
      (f.heir ? '<h3>Heir</h3><p>' + esc(f.heir) + '</p>' : '') +
      (f.wc.l ? '<h3>Victory conditions</h3><p>' + esc(f.wc.l) +
        (f.wc.s ? '<br><span class="dim">Short campaign: ' + esc(f.wc.s) + '</span>' : '') + '</p>' : '') +
      (f.heroes.length ? '<h3>Starting heroes</h3><p>' + f.heroes.map(h =>
        esc(h.n) + ' <span class="dim">(' + (h.r ? h.r + ', ' : '') + h.age + ')</span>' +
        (h.h ? '<span class="hstar" title="Carries a scripted battle ability">&#10022;</span>' : '')
      ).join(', ') + '</p>' : '') +
      (window.tgLore && f.heroes.some(h => LORE['@' + h.n]) ? '<details class="tgp"><summary>Who they are</summary>' +
        f.heroes.filter((h, i, a) => LORE['@' + h.n] && a.findIndex(x => (LORE['@' + x.n] || {}).t === LORE['@' + h.n].t) === i)
          .map(h => tgLore('@' + h.n, LORE['@' + h.n].n)).join('') + '</details>' : '') +
      smithHtml(f) +
      '<h3>Roster</h3><p>' + breakdown + '</p>' +
      (f.low.length ? '<h3>Early units</h3><p>' + tierLine(f.low) + '</p>' : '') +
      (f.mid.length ? '<h3>Mid-tier units</h3><p>' + tierLine(f.mid) + '</p>' : '') +
      (f.high.length ? '<h3>Elite units</h3><p>' + tierLine(f.high) + '</p>' : '') +
      '<a class="roster" href="rosters.html?faction=' + encodeURIComponent(f.section) + '">' +
        c.total + ' units by role and price &rarr;</a>' +
      '</div></div>' + questsHtml(f) + loreHtml(f) + '</div>';
  }
  const SC = { good: '#3a6038', evil: '#7c1d1d', neutral: '#a6822f' };
  return '<div class="fcard' + (open.has(f.id) ? ' open in' : '') + '" data-id="' + f.id + '" style="--sc:' + (SC[f.side] || '#8a6d2f') + '">' +
    '<div class="fhead">' +
    (f.sym ? '<img alt="" src="' + f.sym + '">' : '') +
    '<div><div class="fname">' + esc(f.name) + '</div>' +
    (meta ? '<div class="fmeta">' + esc(meta) + '</div>' : '') + '</div>' +
    '<div class="fnum">' + c.total + ' units</div>' +
    '</div>' + body + '</div>';
}

// reveal faction cards as they scroll into view (base state stays visible)
const revealIO = ('IntersectionObserver' in window)
  ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); revealIO.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px' })
  : null;
function applyReveal() {
  if (!revealIO) return;
  for (const el of document.querySelectorAll('.fcard:not(.in)')) revealIO.observe(el);
}

function render() {
  let html = '';
  const SIDE_TITLES = { good: 'The Free Peoples', evil: 'The Shadow', neutral: 'Neutral Powers', '': 'Others' };
  for (const side of ['good', 'neutral', 'evil', '']) {
    const group = FAC.filter(f => f.side === side);
    if (!group.length) continue;
    html += '<h2 class="side ' + side + '">' + SIDE_TITLES[side] + '</h2>';
    html += group.map(cardHtml).join('');
  }
  document.getElementById('main').innerHTML = html;
  applyReveal();
}

document.getElementById('main').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const more = e.target.closest('.morebtn');
  if (more) {
    const id = Number(more.dataset.more);
    if (bopen.has(id)) bopen.delete(id); else bopen.add(id);
    render();
    const again = document.querySelector('.morebtn[data-more="' + id + '"]');
    if (again) again.focus({ preventScroll: true });
    return;
  }
  const qrow = e.target.closest('.qrow');
  if (qrow) {
    const k = qrow.dataset.q;
    if (qopen.has(k)) qopen.delete(k); else qopen.add(k);
    render();
    const again = document.querySelector('.qrow[data-q="' + k + '"]');
    if (again) again.focus({ preventScroll: true });
    return;
  }
  const card = e.target.closest('.fcard');
  if (!card) return;
  const id = Number(card.dataset.id);
  // clicking the header of an open card closes it
  if (open.has(id)) {
    if (!e.target.closest('.fbody')) {
      open.delete(id);
      if (location.hash === '#' + FAC[id].slug) history.replaceState(null, '', location.pathname);
    }
  } else {
    open.add(id);
    history.replaceState(null, '', '#' + FAC[id].slug);
  }
  render();
});

document.getElementById('main').addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.remove();
}, true);

function openFromHash() {
  const slug = decodeURIComponent(location.hash.replace(/^#/, ''));
  const f = FAC.find(x => x.slug === slug);
  if (!f || open.has(f.id)) return;
  open.add(f.id);
  render();
  document.querySelector('.fcard[data-id="' + f.id + '"]')?.scrollIntoView({ block: 'start', behavior: 'instant' });
}
window.addEventListener('hashchange', openFromHash);

if (location.hash && 'scrollRestoration' in history) history.scrollRestoration = 'manual';
render();
openFromHash();
if (location.hash) {
  let active = true;
  const stop = () => { active = false; };
  for (const evName of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
    window.addEventListener(evName, stop, { once: true, passive: true });
  }
  const keep = () => {
    const card = document.querySelector('.fcard.open');
    if (!card) return;
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight * 0.5) card.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  const tick = setInterval(() => { if (active) keep(); }, 250);
  setTimeout(() => clearInterval(tick), 3000);
}
</script>
</body>
</html>
`;
}

// ------------------------------------------------------- characters page html

function buildCharactersHtml(model) {
  const trJson = JSON.stringify(model.characters.traits);
  const anJson = JSON.stringify(model.characters.ancs);
  const heJson = JSON.stringify([...model.characters.nazgul, ...model.characters.abilities]);
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Characters</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.35;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
.controls {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  background: var(--parchment-dark);
  border-bottom: 1px solid var(--line-dark);
}
.controls input[type="search"] {
  font: inherit;
  background: var(--parchment);
  color: var(--ink);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 5px 9px;
  width: 230px;
}
.catbtns { display: flex; flex-wrap: wrap; gap: 4px; }
.catbtns button {
  font-family: var(--display);
  font-size: 11.5px;
  letter-spacing: .05em;
  background: var(--parchment);
  color: var(--ink-soft);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 4px 10px;
  cursor: pointer;
}
.catbtns button.active { background: var(--accent); border-color: var(--accent); color: #f6eeda; }
.count { margin-left: auto; color: var(--ink-soft); font-size: 13.5px; font-style: italic; }
main { max-width: 1000px; margin: 0 auto; padding: 12px 14px 60px; }
table { border-collapse: collapse; width: 100%; }
th {
  font-family: var(--display);
  font-size: 11px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--ink-soft);
  text-align: left;
  padding: 8px 8px 4px;
  border-bottom: 2px solid var(--line-dark);
}
tr.ent { cursor: pointer; }
tr.ent:nth-child(even) { background: var(--row-alt); }
tr.ent:hover { background: #efe6cd; }
tr.ent.open { background: #f7f0dd; }
tr.ent td { padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
td.name { font-weight: 600; }
td.name img { width: 30px; height: 30px; object-fit: cover; border: 1px solid var(--line-dark); border-radius: 3px; vertical-align: middle; margin-right: 9px; background: #2e2418; }
td.who, td.type { color: var(--ink-soft); font-size: 14px; }
tr.detail td {
  background: #faf3df;
  border: 1px solid var(--line-dark);
  border-top: none;
  padding: 10px 16px 12px;
}
.lvl { padding: 8px 0; border-top: 1px dotted var(--line); }
.lvl:first-of-type { border-top: none; }
.lvl .lname { font-weight: 600; font-size: 15.5px; }
.lvl .lname .dim { font-weight: 400; }
.lvl .lfx b, .anc .lfx b, td > .lfx b, .earn > b, .anti > b {
  font-family: var(--display);
  font-weight: 600;
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
  margin-right: 6px;
}
.lvl .ldesc { font-style: italic; color: var(--ink-soft); font-size: 14px; max-width: 70ch; margin-top: 1px; }
.lvl .lfx, td > .lfx { font-size: 14px; margin-top: 2px; }
.anti { font-size: 14px; margin-top: 8px; }
.earn { margin-top: 10px; font-size: 14px; }
.earn ul { margin: 4px 0 0; padding-left: 20px; }
.earn li { margin: 0 0 4px; max-width: 85ch; line-height: 1.45; }
.earn .dim, .dim { color: var(--ink-soft); }
.anc .adesc { font-style: italic; color: var(--ink-soft); max-width: 70ch; margin: 2px 0 6px; }
.anc img.big { float: right; width: 64px; height: 64px; object-fit: cover; border: 1px solid var(--line-dark); border-radius: 3px; margin: 0 0 8px 12px; background: #2e2418; }
a.unitlink { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
a.unitlink:hover { background: rgba(122,31,31,.08); }
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 40px 0; }
.flash td { animation: flash 1.6s ease-out 1; }
@keyframes flash { 0% { background: #e8d49a; } 100% { background: #faf3df; } }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  .hide-xs { display: none; }
  main { padding: 8px 6px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('characters.html')}
<header>
  <h1>AGO &mdash; Characters</h1>
  <p class="sub">Traits your generals and agents earn, and the retinue they gather &middot; Medieval II: Total War</p>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search traits &amp; retinue&hellip;" autocomplete="off">
  <span class="catbtns" id="grps">
    <button data-grp="gen" class="active">Generals&rsquo; traits</button>
    <button data-grp="agent">Agent traits</button>
    <button data-grp="ret">Retinue</button>
    <button data-grp="hero">Heroes &amp; powers</button>
  </span>
  <span class="count" id="count"></span>
</div>

<main>
  <table>
    <thead><tr id="thead"></tr></thead>
    <tbody id="rows"></tbody>
  </table>
  <div class="empty" id="empty" hidden>Nothing matches this search.</div>
</main>

<footer>Generated ${generated} from <code>export_descr_character_traits.txt</code> &amp; <code>export_descr_ancillaries.txt</code> &middot; ${model.characters.traits.length} traits &middot; ${model.characters.ancs.length} retinue members &amp; items &middot; trigger chances roll once per occasion</footer>

<script src="lore.js"></script> <!-- written by build-lore.py -->
<script>
const TR = ${trJson};
const AN = ${anJson};
const HE = ${heJson};
TR.forEach((t, i) => { t.id = 't' + i; t.kind = 't'; });
AN.forEach((a, i) => { a.id = 'a' + i; a.kind = 'a'; });
HE.forEach((h, i) => { h.id = 'h' + i; });
const state = { q: '', grp: 'gen', open: new Set() };

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function list() {
  if (state.grp === 'ret') return AN;
  if (state.grp === 'hero') return HE;
  return TR.filter(t => state.grp === 'agent' ? t.agent : !t.agent);
}

function matches(e) {
  if (!state.q) return true;
  const q = state.q.toLowerCase();
  const hay = e.kind === 't'
    ? e.name + ' ' + e.levels.map(l => l.name + ' ' + l.fx).join(' ') + ' ' + e.who
    : e.kind === 'a' ? e.name + ' ' + e.type + ' ' + e.fx
    : e.kind === 'n' ? e.n + ' ' + e.owner + ' ' + e.ability
    : e.n + ' ' + e.facs.join(' ') + ' ' + (e.reqTraitRef ? e.reqTraitRef.n : '');
  return hay.toLowerCase().includes(q);
}

function rowHtml(e) {
  const open = state.open.has(e.id) ? ' open' : '';
  if (e.kind === 't') {
    return '<tr class="ent' + open + '" data-id="' + e.id + '">' +
      '<td class="name">' + esc(e.name) + '</td>' +
      '<td class="who">' + (e.levels.length > 1 ? e.levels.length + ' levels' : '1 level') + '</td>' +
      '<td class="who hide-xs">' + esc(e.who) + '</td></tr>';
  }
  if (e.kind === 'n') {
    return '<tr class="ent' + open + '" data-id="' + e.id + '">' +
      '<td class="name">' + esc(e.n) + '</td>' +
      '<td class="who">Nazg&ucirc;l</td>' +
      '<td class="who hide-xs">' + esc(e.owner) + '</td></tr>';
  }
  if (e.kind === 'b') {
    const who = e.fixed ? 'named heroes' : (e.facs.length ? e.facs.join(', ') : 'any general');
    return '<tr class="ent' + open + '" data-id="' + e.id + '">' +
      '<td class="name">' + esc(e.n) + '</td>' +
      '<td class="who">Battle ability</td>' +
      '<td class="who hide-xs">' + esc(who) + '</td></tr>';
  }
  const pic = e.img ? '<img loading="lazy" alt="" src="' + e.img + '">' : '';
  return '<tr class="ent' + open + '" data-id="' + e.id + '">' +
    '<td class="name">' + pic + esc(e.name) + '</td>' +
    '<td class="type">' + esc(e.type) + '</td>' +
    '<td class="type hide-xs">' + esc(e.fx) + '</td></tr>';
}

function clink(ref) {
  return ref.s || ref.slug
    ? '<a class="unitlink" href="#' + (ref.s || ref.slug) + '">' + esc(ref.n || ref.name) + '</a>'
    : esc(ref.n || ref.name);
}

function heroDetail(e) {
  const parts = [];
  if (e.kind === 'n') {
    parts.push('<div class="lfx"><b>Dread</b>' + e.dread + ' (terrifies nearby foes)</div>');
    if (e.ability) parts.push('<div class="lfx"><b>Battle ability</b>' + esc(e.ability) + '</div>');
    if (e.unitRef) parts.push('<div class="lfx"><b>Bodyguard</b>' +
      (e.unitRef.slug ? '<a class="unitlink" href="units.html#' + e.unitRef.slug + '">' + esc(e.unitRef.name) + '</a>' : esc(e.unitRef.name)) + '</div>');
    if (e.traits.length) parts.push('<div class="lfx"><b>Traits</b>' + e.traits.map(t => clink(t) + ' <span class="dim">' + t.v + '</span>').join(', ') + '</div>');
    if (e.ancs.length) parts.push('<div class="lfx"><b>Relics</b>' + e.ancs.map(clink).join(', ') + '</div>');
    if (e.respawn) parts.push('<div class="lfx"><b>Death</b>returns after ' + e.respawn + ' turns unless the One Ring is destroyed</div>');
    if (window.tgLore) parts.push(tgLore('@' + e.n, 'In the legendarium'));
  } else {
    if (e.xml) {
      const x = e.xml;
      const fx = x.effects.map(f => esc(f.n) + ' <span class="dim">(' + esc(f.t) + (f.v ? ', ' + esc(f.v) : '') + ')</span>').join(', ');
      if (fx) parts.push('<div class="lfx"><b>Effects</b>' + fx + '</div>');
      parts.push('<div class="lfx"><b>Use</b>' + (x.dur ? x.dur + 's duration' : 'instant') +
        ' &middot; ' + x.act + (x.act === 1 ? ' use' : ' uses') + (x.cd ? ' &middot; ' + x.cd + 's cooldown' : '') + '</div>');
    }
    const req = [];
    if (e.reqTraitRef) req.push('trait ' + clink(e.reqTraitRef));
    if (e.reqBld.length) req.push('building: ' + esc(e.reqBld.join(', ')));
    if (e.facs.length) req.push('factions: ' + esc(e.facs.join(', ')));
    if (e.chance) req.push(e.chance + '% chance per qualifying turn');
    if (e.fixed) req.push('granted directly to specific named heroes');
    if (req.length) parts.push('<div class="lfx"><b>Earned by</b>' + req.join(' &middot; ') + '</div>');
  }
  return '<tr class="detail"><td colspan="3">' + parts.join('') + '</td></tr>';
}

function earnHtml(earn) {
  if (!earn.length) return '<div class="earn"><b>Earned by</b><span class="dim">No campaign triggers &mdash; granted by scripts or at game start.</span></div>';
  const MAX = 12;
  const items = earn.slice(0, MAX).map(t =>
    '<li>' + (t.p ? '+' + t.p + (t.p === 1 ? ' point' : ' points') : '') +
    (t.ch < 100 ? ' <span class="dim">(' + t.ch + '% chance)</span>' : '') +
    ' ' + esc(t.w) + (t.c ? ' <span class="dim">if: ' + esc(t.c) + '</span>' : '') + '</li>').join('');
  const more = earn.length > MAX ? '<li class="dim">&hellip;and ' + (earn.length - MAX) + ' more triggers</li>' : '';
  return '<div class="earn"><b>Earned by</b><ul>' + items + more + '</ul></div>';
}

function detailHtml(e) {
  if (e.kind === 'n' || e.kind === 'b') return heroDetail(e);
  if (e.kind === 't') {
    const lvls = e.levels.map(l =>
      '<div class="lvl"><div class="lname">' + esc(l.name) +
      (l.thr ? ' <span class="dim">&mdash; at ' + l.thr + (l.thr === 1 ? ' point' : ' points') + '</span>' : '') + '</div>' +
      (l.fx ? '<div class="lfx"><b>Effects</b>' + esc(l.fx) + '</div>' : '') +
      (l.desc ? '<div class="ldesc">' + esc(l.desc) + '</div>' : '') +
      '</div>').join('');
    const anti = e.anti.length ? '<div class="anti"><b>Opposed by</b>' + esc(e.anti.join(', ')) + '</div>' : '';
    return '<tr class="detail"><td colspan="3">' + lvls + anti + earnHtml(e.earn) + '</td></tr>';
  }
  const pic = e.img ? '<img class="big" alt="" src="' + e.img + '">' : '';
  return '<tr class="detail"><td colspan="3"><div class="anc">' + pic +
    (e.desc ? '<div class="adesc">' + esc(e.desc) + '</div>' : '') +
    (e.fx ? '<div class="lfx"><b>Effects</b>' + esc(e.fx) + '</div>' : '') +
    earnHtml(e.earn) + '</div></td></tr>';
}

function render() {
  const items = list().filter(matches);
  document.getElementById('thead').innerHTML = state.grp === 'ret'
    ? '<th>Retinue</th><th>Type</th><th class="hide-xs">Effects</th>'
    : state.grp === 'hero'
    ? '<th>Name</th><th>Kind</th><th class="hide-xs">Belongs to</th>'
    : '<th>Trait</th><th>Levels</th><th class="hide-xs">Applies to</th>';
  let html = '';
  for (const e of items) {
    html += rowHtml(e);
    if (state.open.has(e.id)) html += detailHtml(e);
  }
  document.getElementById('rows').innerHTML = html;
  document.getElementById('empty').hidden = items.length > 0;
  document.getElementById('count').textContent = items.length + ' of ' + list().length;
}

document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); render(); });
document.getElementById('grps').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.grp = btn.dataset.grp;
  for (const x of document.querySelectorAll('#grps button')) x.classList.toggle('active', x === btn);
  render();
});
document.getElementById('rows').addEventListener('click', (e) => {
  const row = e.target.closest('tr.ent');
  if (!row) return;
  const id = row.dataset.id;
  if (state.open.has(id)) { state.open.delete(id); setHash(''); }
  else {
    state.open.add(id);
    const ent = (id[0] === 't' ? TR : id[0] === 'h' ? HE : AN).find(x => x.id === id);
    setHash(ent.slug);
  }
  render();
});
document.getElementById('rows').addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.remove();
}, true);

function setHash(slug) {
  history.replaceState(null, '', slug ? '#' + slug : location.pathname + location.search);
}
function openFromHash() {
  const slug = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (!slug) return;
  const ent = TR.concat(AN, HE).find(x => x.slug === slug);
  if (!ent || state.open.has(ent.id)) return;
  state.grp = ent.kind === 'a' ? 'ret' : (ent.kind === 'n' || ent.kind === 'b') ? 'hero' : ent.agent ? 'agent' : 'gen';
  for (const x of document.querySelectorAll('#grps button')) x.classList.toggle('active', x.dataset.grp === state.grp);
  state.q = '';
  document.getElementById('q').value = '';
  state.open.add(ent.id);
  render();
  const row = document.querySelector('tr.ent[data-id="' + ent.id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
}
if (location.hash) history.scrollRestoration = 'manual';
render();
openFromHash();
window.addEventListener('hashchange', openFromHash);
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------ world page html

function buildWorldHtml(model) {
  const regJson = JSON.stringify(model.world.regions);
  const minJson = JSON.stringify(model.world.minors);
  const lmJson = JSON.stringify(model.world.landmarks);
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — World</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.35;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
.controls {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  background: var(--parchment-dark);
  border-bottom: 1px solid var(--line-dark);
}
.controls input[type="search"] {
  font: inherit;
  background: var(--parchment);
  color: var(--ink);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 5px 9px;
  width: 220px;
}
.controls select {
  font: inherit;
  background: var(--parchment);
  color: var(--ink);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 5px 7px;
  max-width: 210px;
}
.catbtns { display: flex; flex-wrap: wrap; gap: 4px; }
.catbtns button {
  font-family: var(--display);
  font-size: 11.5px;
  letter-spacing: .05em;
  background: var(--parchment);
  color: var(--ink-soft);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 4px 10px;
  cursor: pointer;
}
.catbtns button.active { background: var(--accent); border-color: var(--accent); color: #f6eeda; }
.count { margin-left: auto; color: var(--ink-soft); font-size: 13.5px; font-style: italic; }
main { max-width: 1050px; margin: 0 auto; padding: 12px 14px 60px; }
table { border-collapse: collapse; width: 100%; }
th {
  font-family: var(--display);
  font-size: 11px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--ink-soft);
  text-align: left;
  padding: 8px 8px 4px;
  border-bottom: 2px solid var(--line-dark);
}
th.num { text-align: right; }
tr.cat-row td {
  font-family: var(--display);
  font-weight: 700;
  font-size: 14px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--accent);
  background: var(--parchment-dark);
  border: 1px solid var(--line-dark);
  padding: 6px 10px;
}
tr.cat-row .fcount { float: right; font-weight: 400; font-size: 12px; color: var(--ink-soft); letter-spacing: .02em; text-transform: none; }
tr.reg { cursor: pointer; }
tr.reg:nth-child(even) { background: var(--row-alt); }
tr.reg:hover { background: #efe6cd; }
tr.reg.open { background: #f7f0dd; }
tr.reg td { padding: 6px 8px; border-bottom: 1px solid var(--line); }
td.name { font-weight: 600; }
td.num { text-align: right; font-variant-numeric: tabular-nums; }
td.soft { color: var(--ink-soft); font-size: 14px; }
tr.detail td {
  background: #faf3df;
  border: 1px solid var(--line-dark);
  border-top: none;
  padding: 10px 16px 12px;
}
.sec { font-size: 14px; margin-top: 7px; max-width: 90ch; line-height: 1.5; }
.sec > b {
  font-family: var(--display);
  font-weight: 600;
  font-size: 10.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--gold);
  margin-right: 6px;
}
.dim { color: var(--ink-soft); }
a.unitlink { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
a.unitlink:hover { background: rgba(122,31,31,.08); }
.relbar { display: inline-block; margin-right: 12px; }
.flash td { animation: flash 1.6s ease-out 1; }
@keyframes flash { 0% { background: #e8d49a; } 100% { background: #faf3df; } }
h2.extra {
  font-family: var(--display);
  font-weight: 700;
  font-size: 16px;
  letter-spacing: .12em;
  text-transform: uppercase;
  text-align: center;
  margin: 34px 0 10px;
  padding: 7px 10px;
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--line-dark);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
}
.lmark { margin: 0 0 12px; }
.lmark b { color: var(--accent); display: block; margin-bottom: 2px; }
.lmark p { margin: 2px 0 6px; max-width: 80ch; line-height: 1.5; }
.minors td { padding: 5px 8px; border-bottom: 1px solid var(--line); }
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 40px 0; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  .hide-xs { display: none; }
  main { padding: 8px 6px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('regions.html')}
<header>
  <h1>AGO &mdash; World</h1>
  <p class="sub">Every province of Middle-earth: owners, faiths, garrisons and the rebels in the hills &middot; Medieval II: Total War</p>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search settlements &amp; provinces&hellip;" autocomplete="off">
  <select id="own"><option value="">All owners</option></select>
  <span class="catbtns" id="kinds">
    <button data-kind="" class="active">All</button>
    <button data-kind="city">Cities</button>
    <button data-kind="castle">Castles</button>
  </span>
  <span class="count" id="count"></span>
</div>

<main>
  <table>
    <thead><tr>
      <th>Settlement</th><th>Province</th><th>Type</th>
      <th class="num hide-xs">Population</th><th class="hide-xs">Majority faith</th>
    </tr></thead>
    <tbody id="rows"></tbody>
  </table>
  <div class="empty" id="empty" hidden>No settlements match these filters.</div>

  <h2 class="extra">Minor settlements</h2>
  <table class="minors"><tbody id="minors"></tbody></table>

  <h2 class="extra">Landmarks</h2>
  <div id="landmarks"></div>
</main>

<footer>Generated ${generated} from <code>descr_regions.txt</code>, <code>descr_strat.txt</code> &amp; the eopData campaign scripts &middot; ${model.world.regions.length} provinces &middot; starting ownership, faiths and garrisons as of turn one</footer>

<script src="lore.js"></script>
<script>
const REG = ${regJson};
const MIN = ${minJson};
const LM = ${lmJson};
REG.forEach((r, i) => { r.id = i; });
const state = { q: '', own: '', kind: '', open: new Set() };

const $own = document.getElementById('own');
for (const o of [...new Set(REG.map(r => r.owner))]) {
  const el = document.createElement('option');
  el.value = o; el.textContent = o;
  $own.appendChild(el);
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function matches(r) {
  if (state.own && r.owner !== state.own) return false;
  if (state.kind && (state.kind === 'castle') !== r.castle) return false;
  if (state.q) {
    const q = state.q.toLowerCase();
    if (!(r.name + ' ' + r.prov + ' ' + r.owner + ' ' + r.traits.join(' ')).toLowerCase().includes(q)) return false;
  }
  return true;
}

function rowHtml(r) {
  return '<tr class="reg' + (state.open.has(r.id) ? ' open' : '') + '" data-id="' + r.id + '">' +
    '<td class="name">' + esc(r.name) + '</td>' +
    '<td class="soft">' + esc(r.prov) + '</td>' +
    '<td class="soft">' + (r.castle ? 'Castle' : 'City') + ' <span class="dim">(' + esc(r.level) + ')</span></td>' +
    '<td class="num hide-xs">' + (r.pop ? r.pop.toLocaleString('en') : '—') + '</td>' +
    '<td class="soft hide-xs">' + (r.rels[0] ? esc(r.rels[0].r) + ' <span class="dim">' + r.rels[0].p + '%</span>' : '—') + '</td>' +
  '</tr>';
}

function ulink(u) {
  return u.s ? '<a class="unitlink" href="units.html#' + u.s + '">' + esc(u.n) + '</a>' : esc(u.n);
}

function detailHtml(r) {
  const parts = [];
  const rels = r.rels.map(x => '<span class="relbar">' + esc(x.r) + ' <span class="dim">' + x.p + '%</span></span>').join('');
  if (rels) parts.push('<div class="sec"><b>Faiths</b>' + rels + '</div>');
  if (r.terrain) parts.push('<div class="sec"><b>Terrain</b>' + esc(r.terrain) + '</div>');
  if (r.traits.length) parts.push('<div class="sec"><b>Regional traits</b>' + esc(r.traits.join(', ')) + '</div>');
  if (r.garrison.length) {
    parts.push('<div class="sec"><b>Scripted garrison</b>' +
      r.garrison.map(u => ulink(u) + (u.c > 1 ? ' ×' + u.c : '') + (u.e ? ' <span class="dim">+' + u.e + ' exp</span>' : '')).join(', ') + '</div>');
  }
  if (r.rebel) {
    parts.push('<div class="sec"><b>Local rebels</b>' + esc(r.rebel.n) +
      (r.rebel.units.length ? ' <span class="dim">—</span> ' + r.rebel.units.map(ulink).join(', ') : '') + '</div>');
  }
  // Tolkien Gateway / Eldamo lore for the settlement, and for its province when that is a different article
  if (window.tgLore) {
    const own = LORE[r.name], pv = r.prov !== r.name && LORE[r.prov];
    const both = pv && (!own || own.t !== pv.t);
    parts.push(tgLore(r.name, both && own ? r.name : '') + (both ? tgLore(r.prov, r.prov + ' (province)') : ''));
  }
  return '<tr class="detail"><td colspan="5">' + parts.join('') + '</td></tr>';
}

function render() {
  const list = REG.filter(matches);
  let html = '';
  let lastOwner = null;
  for (const r of list) {
    if (r.owner !== lastOwner) {
      lastOwner = r.owner;
      const n = list.filter(x => x.owner === r.owner).length;
      html += '<tr class="cat-row"><td colspan="5">' + esc(r.owner) + '<span class="fcount">' + n + (n === 1 ? ' settlement' : ' settlements') + '</span></td></tr>';
    }
    html += rowHtml(r);
    if (state.open.has(r.id)) html += detailHtml(r);
  }
  document.getElementById('rows').innerHTML = html;
  document.getElementById('empty').hidden = list.length > 0;
  document.getElementById('count').textContent = list.length + ' of ' + REG.length + ' settlements';
}

document.getElementById('minors').innerHTML = MIN.map(s =>
  '<tr><td class="name">' + esc(s.name) + '</td>' +
  '<td class="soft">' + (s.castle ? 'Castle' : 'Village') + '</td>' +
  '<td class="num">' + (s.pop ? s.pop.toLocaleString('en') : '—') + '</td>' +
  '<td class="soft">' + esc(s.owner) + '</td></tr>').join('');
document.getElementById('landmarks').innerHTML = LM.map(l =>
  '<div class="lmark"><b>' + esc(l.name) + '</b><p>' + esc(l.desc) + '</p></div>').join('');

document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); render(); });
$own.addEventListener('change', (e) => { state.own = e.target.value; render(); });
document.getElementById('kinds').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  state.kind = btn.dataset.kind;
  for (const x of document.querySelectorAll('#kinds button')) x.classList.toggle('active', x === btn);
  render();
});
document.getElementById('rows').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const row = e.target.closest('tr.reg');
  if (!row) return;
  const id = Number(row.dataset.id);
  if (state.open.has(id)) { state.open.delete(id); setHash(''); }
  else { state.open.add(id); setHash(REG[id].slug); }
  render();
});

function setHash(slug) {
  history.replaceState(null, '', slug ? '#' + slug : location.pathname + location.search);
}
function openFromHash() {
  const slug = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (!slug) return;
  const r = REG.find(x => x.slug === slug);
  if (!r || state.open.has(r.id)) return;
  state.q = ''; state.own = ''; state.kind = '';
  document.getElementById('q').value = '';
  $own.value = '';
  for (const x of document.querySelectorAll('#kinds button')) x.classList.toggle('active', x.dataset.kind === '');
  state.open.add(r.id);
  render();
  const row = document.querySelector('tr.reg[data-id="' + r.id + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); }
}
if (location.hash) history.scrollRestoration = 'manual';
render();
openFromHash();
window.addEventListener('hashchange', openFromHash);
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------ annals page html

function buildAnnalsHtml(model) {
  const evJson = JSON.stringify(model.annals.events);
  const diJson = JSON.stringify(model.annals.disasters);
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Annals</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.35;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
.controls {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  background: var(--parchment-dark);
  border-bottom: 1px solid var(--line-dark);
}
.controls input[type="search"] {
  font: inherit;
  background: var(--parchment);
  color: var(--ink);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 5px 9px;
  width: 230px;
}
.controls select {
  font: inherit;
  background: var(--parchment);
  color: var(--ink);
  border: 1px solid var(--line-dark);
  border-radius: 3px;
  padding: 5px 7px;
  max-width: 220px;
}
.count { margin-left: auto; color: var(--ink-soft); font-size: 13.5px; font-style: italic; }
main { max-width: 950px; margin: 0 auto; padding: 12px 14px 60px; }
h2.fac {
  font-family: var(--display);
  font-weight: 700;
  font-size: 14px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--accent);
  background: var(--parchment-dark);
  border: 1px solid var(--line-dark);
  margin: 18px 0 4px;
  padding: 6px 10px;
}
h2.fac .fcount { float: right; font-weight: 400; font-size: 12px; color: var(--ink-soft); letter-spacing: .02em; text-transform: none; }
.ev { border-bottom: 1px dotted var(--line); }
.erow {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 6px 2px;
  background: none;
  border: 0;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  text-align: left;
}
.erow .emark { flex: none; color: var(--gold); font-size: 12px; transform: translateY(-1px); }
.erow .etitle { font-family: var(--display); font-weight: 600; font-size: 14px; letter-spacing: .02em; }
.erow .eleader { flex: 1; min-width: 30px; border-bottom: 2px dotted rgba(139,115,71,.5); transform: translateY(-4px); }
.erow .etoggle { flex: none; width: 14px; text-align: center; color: var(--ink-soft); font-size: 15px; }
.erow:hover .etitle { color: var(--accent); }
.erow:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-radius: 2px; }
.ev.eopen .etitle { color: var(--accent); }
.ebody { padding: 2px 26px 12px; }
.ebody p { margin: 2px 0 8px; max-width: 66ch; line-height: 1.5; }
.ebody .quote { font-style: italic; color: var(--ink-soft); }
.dim { color: var(--ink-soft); }
h2.extra {
  font-family: var(--display);
  font-weight: 700;
  font-size: 16px;
  letter-spacing: .12em;
  text-transform: uppercase;
  text-align: center;
  margin: 34px 0 10px;
  padding: 7px 10px;
  border: 1px solid var(--line-dark);
  border-top: 2px solid var(--line-dark);
  background: linear-gradient(90deg, var(--parchment-dark), #f0e7cf 40%, var(--parchment-dark));
}
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 40px 0; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  main { padding: 8px 6px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('annals.html')}
<header>
  <h1>AGO &mdash; Annals</h1>
  <p class="sub">Every tale the campaign can tell: event scrolls and calamities &middot; Medieval II: Total War</p>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search events&hellip;" autocomplete="off">
  <select id="fac"><option value="">All factions</option></select>
  <span class="count" id="count"></span>
</div>

<main>
  <div id="list"></div>
  <div class="empty" id="empty" hidden>No events match this search.</div>

  <h2 class="extra">Calamities</h2>
  <div id="disasters"></div>
</main>

<footer>Generated ${generated} from <code>historic_events.txt</code> &amp; the eopData disaster scripts &middot; ${model.annals.events.length} event scrolls &middot; events fire when their campaign conditions are met</footer>

<script>
const EV = ${evJson};
const DI = ${diJson};
EV.forEach((e, i) => { e.id = i; });
const state = { q: '', fac: '', open: new Set() };

// ?q=<term> pre-fills the search (used by the global search on the homepage)
const qpQ = new URLSearchParams(location.search).get('q');
if (qpQ) { state.q = qpQ.trim(); }

const $fac = document.getElementById('fac');
for (const f of [...new Set(EV.map(e => e.f).filter(Boolean))].sort()) {
  const o = document.createElement('option');
  o.value = f; o.textContent = f;
  $fac.appendChild(o);
}
if (state.q) document.getElementById('q').value = state.q;

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function matches(e) {
  if (state.fac && e.f !== state.fac) return false;
  if (state.q && !(e.t + ' ' + e.d).toLowerCase().includes(state.q.toLowerCase())) return false;
  return true;
}

function evHtml(e) {
  const isOpen = state.open.has(e.id);
  return '<div class="ev' + (isOpen ? ' eopen' : '') + '">' +
    '<button class="erow" data-id="' + e.id + '" aria-expanded="' + isOpen + '">' +
      '<span class="emark">&#10022;</span>' +
      '<span class="etitle">' + esc(e.t) + '</span>' +
      '<span class="eleader"></span>' +
      '<span class="etoggle">' + (isOpen ? '&minus;' : '+') + '</span>' +
    '</button>' +
    (isOpen ? '<div class="ebody">' +
      e.d.split(/\\n{2,}/).map(p => '<p>' + esc(p).replace(/\\n/g, '<br>') + '</p>').join('') +
    '</div>' : '') +
  '</div>';
}

function render() {
  const list = EV.filter(matches);
  let html = '';
  let last = null;
  for (const e of list) {
    const grp = e.f || 'General campaign';
    if (grp !== last) {
      last = grp;
      const n = list.filter(x => (x.f || 'General campaign') === grp).length;
      html += '<h2 class="fac">' + esc(grp) + '<span class="fcount">' + n + (n === 1 ? ' event' : ' events') + '</span></h2>';
    }
    html += evHtml(e);
  }
  document.getElementById('list').innerHTML = html;
  document.getElementById('empty').hidden = list.length > 0;
  document.getElementById('count').textContent = list.length + ' of ' + EV.length + ' events';
}

document.getElementById('disasters').innerHTML = DI.map(d =>
  '<div class="ev"><div class="erow" style="cursor:default">' +
    '<span class="emark">&#10070;</span><span class="etitle">' + esc(d.t) + '</span>' +
    '<span class="eleader"></span></div>' +
  '<div class="ebody">' +
    (d.d && d.d.length > 20 ? '<p>' + esc(d.d) + '</p>' : '') +
    (d.q ? '<p class="quote">' + esc(d.q) + (d.a ? ' <span class="dim">&mdash; ' + esc(d.a) + '</span>' : '') + '</p>' : '') +
  '</div></div>').join('');

document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); render(); });
$fac.addEventListener('change', (e) => { state.fac = e.target.value; render(); });
document.getElementById('list').addEventListener('click', (e) => {
  const btn = e.target.closest('.erow');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
  render();
  const again = document.querySelector('.erow[data-id="' + id + '"]');
  if (again) again.focus({ preventScroll: true });
});
render();
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------ about & quotes

// data/text/quotes.txt: 850 Tolkien loading-screen quotes; a sample rides in
// every page footer, picked at random on each visit.
function buildQuotes() {
  const file = path.join(MOD_ROOT, 'data', 'text', 'quotes.txt');
  if (!fs.existsSync(file)) return [];
  const t = parseExportUnits(file);
  const out = [];
  for (let i = 1; i <= 850; i += 9) { // a ~95-quote sample keeps pages light
    const q = cleanText(t['quote_' + i] || '');
    const a = cleanText(t['author_' + i] || '');
    if (q) out.push({ q, a });
  }
  return out;
}

// Minimal Markdown for the team's docs: headings, two-level bullets, bold.
function mdHtml(md) {
  const mdesc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => mdesc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
  const lines = md.replace(/\r/g, '').split('\n');
  let html = '';
  let depth = 0;
  const closeTo = (d) => { while (depth > d) { html += '</ul>'; depth--; } };
  for (const line of lines) {
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
      closeTo(0);
      const h = Math.min(m[1].length + 1, 4);
      html += '<h' + h + '>' + inline(m[2]) + '</h' + h + '>';
    } else if ((m = line.match(/^(\s*)[-*]\s+(.*)$/))) {
      const d = Math.floor(m[1].length / 2) + 1;
      while (depth < d) { html += '<ul>'; depth++; }
      closeTo(d);
      html += '<li>' + inline(m[2]) + '</li>';
    } else if (!line.trim()) {
      closeTo(0);
    } else {
      closeTo(0);
      html += '<p>' + inline(line.trim()) + '</p>';
    }
  }
  closeTo(0);
  return html;
}

function buildAboutHtml() {
  const rd = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  // the docs carry their own top heading; the page supplies its own
  const stripH1 = (s) => s.replace(/^#+ .*\r?\n/, '');
  const credits = stripH1(rd(path.join(MOD_ROOT, 'docs', 'Credits.md')));
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — About</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.5;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
main { max-width: 840px; margin: 0 auto; padding: 16px 14px 60px; }
.toc {
  text-align: center;
  font-family: var(--display);
  font-size: 12px;
  letter-spacing: .06em;
  text-transform: uppercase;
  margin: 6px 0 18px;
}
.toc a { color: var(--ink-soft); text-decoration: none; padding: 2px 8px; }
.toc a:hover { color: var(--accent); }
h2 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 18px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--accent);
  border-bottom: 2px solid var(--line-dark);
  padding-bottom: 4px;
  margin: 34px 0 10px;
}
h3, h4 {
  font-family: var(--display);
  font-weight: 600;
  font-size: 12.5px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--gold);
  margin: 16px 0 4px;
}
p { margin: 0 0 8px; max-width: 75ch; }
ul { margin: 2px 0 10px; padding-left: 22px; max-width: 75ch; }
li { margin: 0 0 3px; }
a.x { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  main { padding: 8px 10px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('about.html')}
<header>
  <h1>AGO &mdash; About</h1>
  <p class="sub">The mod, its makers and its history &middot; Medieval II: Total War</p>
</header>

<main>
<nav class="toc"><a href="#site">This site</a> &middot; <a href="#credits">Credits</a></nav>

<h2 id="site">This site</h2>
<p>The AGO Compendium is an independent data-reference platform for the AGO mod. It is generated
directly from the mod's own data files &mdash; every stat, threshold, trigger and scroll on these
pages is read from the same files the game reads, and the whole site is rebuilt with one command
after each mod update. The single exception is the combat primer on the
<a class="x" href="mechanics.html">Mechanics page</a>, which reflects community-established engine
knowledge. The site is not affiliated with the mod's development team; their work is credited
below.</p>

<h2 id="credits">Credits</h2>
${mdHtml(credits)}

</main>

<footer>Generated ${generated} from <code>docs/Credits.md</code></footer>
</body>
</html>
`;
}

// --------------------------------------------------------- mechanics page html

// Short player-facing descriptions for the AGO.cfg toggles. Authored here —
// the cfg file itself carries no comments.
const CFG_DESCR = {
  enable_logging: 'Write the AGO script log to disk',
  dev_debug: 'Verbose developer logging',
  log_to_console: 'Mirror the log to an attached console',
  enable_sorting: 'Sort units in the recruitment panel',
  sortmode1: 'Primary sort mode for the recruitment panel',
  sortmode2: 'Secondary sort mode',
  sortmode3: 'Tertiary sort mode',
  sort_player: 'Apply the sorting to the player as well as the AI',
  maximum_ancillaries: 'How many retinue members a character can hold',
  guild_cooldown: 'Turns between guild offers',
  post_battle_saving: 'Autosave after each battle',
  hide_army_info: 'Hide army details of other factions on the map',
  ai_raid_notification: 'Show a message when the AI raids your lands',
  watchtower_radius: 'Line-of-sight radius of watchtowers',
  enable_font_scaling: 'Scale UI fonts on high resolutions',
  custom_extent_colors: 'Faction-coloured borders on the campaign map',
  use_legacy_colors: 'Use the older faction colour palette',
  natural_disasters: 'Enable the scripted calamities (fires, famines, storms…)',
  random_aa_ai_start: 'The AI Ar-Adûnâim expedition lands at a random spot',
  merge_dol_amroth: 'Gondor absorbs Dol Amroth at campaign start',
  randomized_start: 'Shuffle starting settlement ownership',
  shattered_alliances: 'Start without the historical alliance blocs',
  last_stand_armies: 'Factions spawn a final army at their last-stand seat',
  use_cinematic_intros: 'Play the faction intro cinematic on new campaigns',
  auto_return_loot: 'Loot returns to your treasury automatically',
  auto_convert_buildings: 'Captured settlements convert their buildings automatically',
  no_default_skirmish: 'Missile units do not start battles in skirmish mode',
  change_general_position: 'The general deploys behind the line, not in it',
  default_battle_speed: 'Battle speed multiplier at battle start',
  aggressive_rebels: 'Rebel armies actively attack settlements and armies',
  ai_free_generals: 'AI generals cost no upkeep',
};

function buildMechanicsHtml(model) {
  const m = model.mechanics;
  const generated = new Date().toISOString().slice(0, 10);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const row = (cells, head) => '<tr>' + cells.map((c) => '<t' + (head ? 'h' : 'd') + '>' + c + '</t' + (head ? 'h' : 'd') + '>').join('') + '</tr>';

  const spyTable = '<table>' + row(['Network level', '1', '2', '3', '4'], true) +
    row(['Upgrade cost', ...m.spy.cost.map((v) => v ? v + ' gold' : 'free')]) +
    row(['Upkeep / turn', ...m.spy.upkeep.map((v) => v ? v + ' gold' : '—')]) +
    row(['Reveal chance', ...m.spy.reveal.map((v) => v + '%')]) + '</table>';

  const raidTable = '<table>' + row(['Season', 'Loot multiplier'], true) +
    Object.entries(m.raid.seasons).map(([s, v]) => row([s, '×' + v])).join('') + '</table>';

  const palTable = '<table>' + row(['Stone', 'Kept at'], true) +
    m.palantir.stones.map((s) => row([esc(s.stone), esc(s.place)])).join('') + '</table>';

  const cfgRows = (() => {
    let html = '';
    let sec = '';
    for (const c of model.mechanics.cfg) {
      if (c.sec !== sec) {
        sec = c.sec;
        html += row(['<span class="cfgsec">[' + esc(sec) + ']</span>', '', ''], false);
      }
      html += row(['<code>' + esc(c.k) + '</code>', '<code>' + esc(c.v) + '</code>', esc(CFG_DESCR[c.k] || '')]);
    }
    return '<table class="cfg">' + row(['Setting', 'Default', 'What it does'], true) + html + '</table>';
  })();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Mechanics</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.5;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
main { max-width: 880px; margin: 0 auto; padding: 16px 14px 60px; }
.toc {
  text-align: center;
  font-family: var(--display);
  font-size: 12px;
  letter-spacing: .06em;
  text-transform: uppercase;
  margin: 6px 0 18px;
}
.toc a { color: var(--ink-soft); text-decoration: none; padding: 2px 8px; }
.toc a:hover { color: var(--accent); }
h2 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 18px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--accent);
  border-bottom: 2px solid var(--line-dark);
  padding-bottom: 4px;
  margin: 34px 0 10px;
}
h3 {
  font-family: var(--display);
  font-weight: 600;
  font-size: 12px;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--gold);
  margin: 16px 0 4px;
}
p { margin: 0 0 10px; max-width: 70ch; }
.note { font-style: italic; color: var(--ink-soft); font-size: 14.5px; max-width: 70ch; }
table { border-collapse: collapse; margin: 8px 0 14px; }
th {
  font-family: var(--display);
  font-size: 11px;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--ink-soft);
  text-align: left;
  padding: 6px 14px 4px 0;
  border-bottom: 2px solid var(--line-dark);
}
td { padding: 5px 14px 5px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
table.cfg td:last-child { color: var(--ink-soft); font-size: 14.5px; }
.cfgsec { font-family: var(--display); font-size: 11px; letter-spacing: .06em; color: var(--gold); }
code { font-family: Consolas, monospace; font-size: 13.5px; }
a.x { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
a.x:hover { background: rgba(122,31,31,.08); }
.stages { max-width: 70ch; }
.stages span { white-space: nowrap; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  main { padding: 8px 10px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('mechanics.html')}
<header>
  <h1>AGO &mdash; Mechanics</h1>
  <p class="sub">How the numbers work: combat, the Ring, spycraft, raiding and the settings file &middot; Medieval II: Total War</p>
</header>

<main>
<nav class="toc">
  <a href="#combat">Combat</a> &middot; <a href="#ring">The One Ring</a> &middot; <a href="#palantiri">Palant&iacute;ri</a> &middot;
  <a href="#spies">Spy networks</a> &middot; <a href="#raiding">Raiding</a> &middot; <a href="#settings">Settings</a>
</nav>

<h2 id="combat">How combat works</h2>
<p class="note">The Medieval II engine's combat formulas were never officially documented; what follows
is the community's settled understanding from fifteen years of testing, applied to the stats this
site shows. It is the one part of this site not read directly from the mod's files.</p>

<h3>Attack &amp; defence</h3>
<p>Each strike rolls the attacker's <b>attack</b> against the defender's <b>defence</b>. Defence is the sum
shown on the <a class="x" href="units.html">unit page</a>: armour&nbsp;+ defence skill&nbsp;+ shield. The three parts are not equal:
the <b>shield</b> only protects the front and left arc (attacks from the right or rear ignore it), and
<b>defence skill</b> counts only in melee &mdash; missiles are resisted by armour and shield alone.</p>
<h3>Armour-piercing</h3>
<p>Weapons with the <b>AP</b> badge halve the target's armour before the roll (skill and shield are
unaffected). Axes, maces, crossbows and most siege ammunition are AP &mdash; the counter to
heavily-armoured foes such as the dwarven elites with their level-7 plate.</p>
<h3>Charge</h3>
<p>The <b>charge bonus</b> is added to attack during the first seconds of contact, roughly until the
formation collapses into the melee grind. A cavalry charge that connects at speed applies it with
mass behind it &mdash; lances can double their effective attack on impact; the same unit stuck in
prolonged melee falls back to its base attack.</p>
<h3>Missiles</h3>
<p>A projectile's damage comes from the <b>ammunition</b>, not the archer: the same unit hits harder
with better arrows (the clickable ammo cards on the unit page show each projectile's damage and AP
flag). Range and volume favour massed archers; armour blunts non-AP arrows badly, which is why
crossbows (AP) punch above their paper attack.</p>
<h3>Armour upgrades</h3>
<p>Retraining at a smith adds +1 armour per level, to the cap the unit's own upgrade ladder and the
faction's smiths allow &mdash; the caps differ widely by faction (see the
<a class="x" href="factions.html">faction cards</a> and the smith chain on the
<a class="x" href="buildings.html#smith">buildings page</a>).</p>
<h3>Morale, fatigue and fear</h3>
<p><b>Morale</b> decides when soldiers run: casualties, flanking, a dead general and fatigue all drain
it; units marked &infin; never rout. <b>Fatigue</b> also dulls attack and defence &mdash; heat is its main
driver, so the unit page's heat stat matters in the south. Fear effects (the Nazg&ucirc;l's dread, units
that <i>frighten</i> nearby foes) work as a morale penalty aura.</p>
<h3>Experience</h3>
<p>Each chevron adds roughly +1 attack and +1 defence skill per two levels and a morale step per
level &mdash; a gold-chevron militia regularly beats fresh professionals. Buildings that grant recruit
experience (and the garrison veterans on the <a class="x" href="regions.html">world page</a>) start units up that ladder.</p>

<h2 id="ring">The One Ring</h2>
<p>The Ring questline arms itself at <b>turn ${m.ring.start}</b>. From there the Ring is found, kept,
stolen and marched across the map through ${m.ring.stages.length} scripted stages:</p>
<p class="stages">${m.ring.stages.map((s) => '<span>' + esc(s) + '</span>').join(' &rarr; ')}</p>
<p>Destroying it is not safe even at the end: an attempt at Mount Doom fails
<b>${m.ring.failChance}% of the time</b>, with the Ring slipping away to resurface elsewhere. The
<a class="x" href="annals.html">Annals</a> hold every Ring scroll the campaign can show; each faction's
overview on this site notes what keeping the Ring unlocks for it (the smiths of several factions
forge level-6 armour only for a Ring-keeper).</p>

<h2 id="palantiri">The Palant&iacute;ri</h2>
<p>Six seeing-stones are hidden in fixed settlements. Holding one lets its owner scry a distant
area every <b>${m.palantir.cooldown} turns</b>, revealing a radius of ${m.palantir.power} tiles &mdash;
or <b>${m.palantir.boosted}</b> for the three masters of the stones (Sauron, Saruman and Denethor).</p>
${palTable}

<h2 id="spies">Spy networks</h2>
<p>Beyond individual agents, each faction can fund a standing intelligence network against a rival,
upgraded in four levels. Each level's chance applies per turn, per enemy settlement or army, to
reveal it on the map:</p>
${spyTable}

<h2 id="raiding">Raiding</h2>
<p>Armies can raid enemy provinces for loot and slaves rather than besiege. A raided province needs
<b>${m.raid.cooldown} turns</b> to recover before it can be raided again. Loot is
<b>${Math.round(m.raid.loot * 100)}%</b> of the province's value (resources count
&times;${m.raid.lootRes}; a passive raid stance yields ${Math.round(m.raid.lootPassive * 100)}%), and
slavers take <b>${Math.round(m.raid.slave * 100)}%</b> of the population. The season matters most:</p>
${raidTable}
<p class="note">Harvest-time raids (autumn) are four times as profitable as winter ones &mdash; the
raiding factions (Isengard, the Goblins, the corsairs) live by this calendar.</p>

<h2 id="settings">The settings file (AGO.cfg)</h2>
<p>The mod ships a plain-text settings file next to the launcher &mdash; <code>AGO.cfg</code> &mdash;
with ${model.mechanics.cfg.length} player toggles. Defaults as currently shipped:</p>
${cfgRows}

</main>

<footer>Generated ${generated} &middot; system constants read from the eopData campaign scripts and AGO.cfg &middot; the combat primer reflects community-established engine behaviour</footer>
</body>
</html>
`;
}

// ------------------------------------------------------------- changes page

function buildChangesHtml(model) {
  const d = model.diff;
  const generated = new Date().toISOString().slice(0, 10);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fnum = (v) => v === null || v === undefined ? '—' : v;

  let body;
  if (!d) {
    body = '<p class="empty">No baseline recorded yet, so there is nothing to compare. The first archived version becomes the baseline for the next update.</p>';
  } else if (!d.changed.length && !d.added.length && !d.removed.length) {
    body = '<p class="empty">No unit values changed between ' + esc(d.from) + ' and ' + esc(d.to) + '.</p>';
  } else {
    let html = '<p class="summary">' +
      '<b>' + d.changed.length + '</b> units changed &middot; ' +
      '<b>' + d.added.length + '</b> added &middot; ' +
      '<b>' + d.removed.length + '</b> removed</p>';
    // faction impact: tally improving vs worsening stat changes per faction
    const impact = {};
    for (const c of d.changed) {
      const im = impact[c.faction] || (impact[c.faction] = { buff: 0, nerf: 0 });
      for (const f of c.fields) {
        const up = (f.to === null ? -1 : f.to) - (f.from === null ? -1 : f.from);
        if (up === 0) continue;
        if (f.lower ? up < 0 : up > 0) im.buff += 1; else im.nerf += 1;
      }
    }
    const rows = Object.entries(impact).sort((a, b) => (b[1].buff + b[1].nerf) - (a[1].buff + a[1].nerf));
    if (rows.length) {
      html += '<h2>Faction impact</h2><table class="impact"><tr><th>Faction</th><th class="num">Buffs</th><th class="num">Nerfs</th></tr>' +
        rows.map(([fac, im]) => '<tr><td>' + esc(fac) + '</td>' +
          '<td class="num">' + (im.buff ? '<span class="pchg up">&#9650; ' + im.buff + '</span>' : '<span class="z">&mdash;</span>') + '</td>' +
          '<td class="num">' + (im.nerf ? '<span class="pchg down">&#9660; ' + im.nerf + '</span>' : '<span class="z">&mdash;</span>') + '</td></tr>').join('') +
        '</table>';
    }
    if (d.changed.length) {
      html += '<h2>Changed units</h2>';
      let lastFac = null;
      // already grouped well enough by sorting on faction then name
      const sorted = d.changed.slice().sort((a, b) => a.faction.localeCompare(b.faction) || a.name.localeCompare(b.name));
      for (const c of sorted) {
        if (c.faction !== lastFac) {
          lastFac = c.faction;
          html += '<h3 class="fac">' + esc(c.faction) + '</h3>';
        }
        const deltas = c.fields.map(f => {
          const up = (f.to === null ? -1 : f.to) - (f.from === null ? -1 : f.from);
          const good = f.lower ? up < 0 : up > 0;
          const arrow = up > 0 ? '&#9650;' : '&#9660;';
          return '<span class="pchg ' + (good ? 'up' : 'down') + '">' + esc(f.label) + ' ' +
            fnum(f.from) + ' &rarr; ' + fnum(f.to) + ' ' + arrow + '</span>';
        }).join('');
        html += '<div class="urow"><a class="uname" href="units.html#' + c.slug + '">' + esc(c.name) + '</a>' +
          '<div class="deltas">' + deltas + '</div></div>';
      }
    }
    if (d.added.length) {
      html += '<h2>New units</h2><p class="ulist">' +
        d.added.slice().sort((a, b) => a.name.localeCompare(b.name))
          .map(u => '<a href="units.html#' + u.slug + '">' + esc(u.name) + '</a> <span class="dim">' + esc(u.faction) + '</span>').join(' &middot; ') +
        '</p>';
    }
    if (d.removed.length) {
      html += '<h2>Removed units</h2><p class="ulist removed">' +
        d.removed.slice().sort((a, b) => a.name.localeCompare(b.name))
          .map(u => esc(u.name) + ' <span class="dim">' + esc(u.faction) + '</span>').join(' &middot; ') +
        '</p>';
    }
    body = html;
  }

  const title = d ? 'Changes from ' + esc(d.from) + ' to ' + esc(d.to) : 'Changes';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Changes</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
:root {
  --parchment: #f3ecda;
  --parchment-dark: #e9dfc6;
  --row-alt: #eee4cd;
  --ink: #2b2118;
  --ink-soft: #5a4a38;
  --accent: #7a1f1f;
  --gold: #8a6d2f;
  --line: #c9b88f;
  --line-dark: #a89263;
  --good: #2f5d31;
  --bad: #8a2525;
  --serif: 'EB Garamond', Garamond, 'Palatino Linotype', 'Book Antiqua', serif;
  --display: Cinzel, 'Trajan Pro', 'Palatino Linotype', serif;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--parchment);
  background-image: radial-gradient(ellipse at top, rgba(255,252,240,.6), transparent 60%),
                    radial-gradient(ellipse at bottom, rgba(120,90,40,.10), transparent 60%);
  color: var(--ink);
  font-family: var(--serif);
  font-size: 16px;
  line-height: 1.45;
}
header {
  text-align: center;
  padding: 26px 16px 14px;
  border-bottom: 3px double var(--line-dark);
  background: linear-gradient(var(--parchment-dark), var(--parchment));
}
header h1 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 34px;
  letter-spacing: .12em;
  margin: 0;
  color: var(--accent);
  text-shadow: 0 1px 0 rgba(255,255,255,.5);
}
header .sub { font-style: italic; color: var(--ink-soft); margin: 6px 0 0; font-size: 17px; }
main { max-width: 920px; margin: 0 auto; padding: 16px 14px 60px; }
.summary { text-align: center; font-size: 15px; color: var(--ink-soft); margin: 4px 0 18px; }
.summary b { color: var(--ink); }
h2 {
  font-family: var(--display);
  font-weight: 700;
  font-size: 16px;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--accent);
  border-bottom: 2px solid var(--line-dark);
  padding-bottom: 4px;
  margin: 28px 0 10px;
}
h3.fac {
  font-family: var(--display);
  font-weight: 600;
  font-size: 12px;
  letter-spacing: .07em;
  text-transform: uppercase;
  color: var(--gold);
  margin: 16px 0 6px;
}
.urow { padding: 5px 0; border-bottom: 1px dotted var(--line); }
.uname { font-weight: 600; color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
.uname:hover { background: rgba(122,31,31,.08); }
.deltas { margin-top: 2px; }
.pchg {
  display: inline-block;
  margin: 0 8px 5px 0;
  white-space: nowrap;
  font-size: 13.5px;
  padding: 2px 9px;
  border-radius: 11px;
  border: 1px solid currentColor;
}
.pchg.up { color: var(--good); background: rgba(58,96,56,.09); }
.pchg.down { color: var(--bad); background: rgba(138,37,37,.08); }
table.impact { border-collapse: collapse; margin: 4px 0 8px; min-width: 280px; }
table.impact th { font-family: var(--display); font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-soft); text-align: left; padding: 4px 16px 4px 0; border-bottom: 2px solid var(--line-dark); }
table.impact th.num, table.impact td.num { text-align: right; }
table.impact td { padding: 4px 16px 4px 0; border-bottom: 1px solid var(--line); }
table.impact .z { color: var(--line-dark); }
.ulist { max-width: 80ch; line-height: 1.9; }
.ulist a { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
.ulist.removed { color: var(--ink-soft); }
.dim { color: var(--ink-soft); font-size: 13px; }
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 36px 0; max-width: 70ch; margin: 0 auto; }
.lead { max-width: 75ch; margin: 0 auto 14px; text-align: center; color: var(--ink-soft); font-style: italic; }
footer {
  text-align: center;
  font-style: italic;
  color: var(--ink-soft);
  font-size: 13.5px;
  padding: 14px;
  border-top: 3px double var(--line-dark);
}
@media (max-width: 620px) {
  body { font-size: 14px; }
  header h1 { font-size: 24px; }
  main { padding: 8px 10px 60px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('changes.html')}
<header>
  <h1>AGO &mdash; Changes</h1>
  <p class="sub">${title}</p>
</header>

<main>
<p class="lead">Unit values that changed in the latest update. Each changed unit links to its full entry; green is an increase, red a decrease (for cost, upkeep and training time the colours are flipped, since lower is better).</p>
${body}
</main>

<footer>Generated ${generated} &middot; compared against the archived ${d ? esc(d.from) : 'previous'} snapshot</footer>
</body>
</html>
`;
}

// ------------------------------------------------------------- rosters page
// "What can this faction actually field?" — a role x price matrix, one faction
// at a time. Availability is three bands, not one: a pool with no positive gate
// is the faction's army from turn one, a gated one is what it gets after taking
// somebody else's provinces (collapsing the two puts 118 units on Umbar's page),
// and mercenaries are hired, not recruited.
//
// Rows are the EDU's own category x class. Inventing a row invents a gap: an
// earlier cut had a "shock cavalry" row keyed off charge >= 12 and duly reported
// that 15 factions had none, when AGO has no such concept at all.

// cost quartiles over recruitable land units, rounded to numbers a reader can
// hold in their head; global, so a column means the same thing on every faction
function costCuts(units) {
  const costs = units
    .filter((u) => u.category !== 'ship' && !u.shipType && (u.cost || 0) > 0)
    .map((u) => u.cost).sort((a, b) => a - b);
  const q = (p) => Math.round(costs[Math.floor(costs.length * p)] / 100) * 100;
  return [q(0.25), q(0.5), q(0.75)];
}

function rosterRole(u) {
  if (u.category === 'siege' || u.engine) return 'siege';
  const cav = u.category === 'cavalry';
  if (u.class === 'missile' || u.class === 'skirmish') return cav ? 'cav-missile' : 'inf-missile';
  if (u.class === 'spearmen') return 'inf-spear';
  return (cav ? 'cav-' : 'inf-') + (u.class === 'light' ? 'light' : 'heavy');
}

function buildRostersHtml(model) {
  const cuts = costCuts(model.units);
  const tierOf = (c) => (c < cuts[0] ? 0 : c < cuts[1] ? 1 : c < cuts[2] ? 2 : 3);
  const land = model.units.filter((u) => (u.cost || 0) > 0 && u.category !== 'ship' && !u.shipType);
  const rJson = JSON.stringify({
    cuts,
    factions: model.factionPages.map((f) => ({ n: f.name, sec: f.section })),
    units: land.map((u) => {
      const av = {};
      for (const f of u.avail.free) av[f] = 1;   // 1 = free, 2 = gated
      for (const f of u.avail.gated) av[f] = 2;
      return {
        n: u.name, s: u.slug, r: rosterRole(u), t: tierOf(u.cost),
        c: u.cost, up: u.upkeep || 0, men: Math.round((u.men || 0) * 2.5),
        atk: u.atk || 0, chg: u.chg || 0, msl: u.msl || 0,
        def: (u.armour || 0) + (u.skill || 0) + (u.shield || 0), mor: u.morale || 0,
        av, m: u.avail.merc ? 1 : 0,
      };
    }),
  });
  const generated = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AGO — Faction Rosters</title>
<link href="fonts/fonts.css" rel="stylesheet">
<style>
main { max-width: 1080px; margin: 0 auto; padding: 14px 14px 60px; }
.lead { max-width: 78ch; margin: 0 auto 12px; text-align: center; color: var(--ink-soft); font-style: italic; }
.controls .axis { font-family: var(--display); font-size: 11.5px; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-soft); }
.bandbtns { display: inline-flex; gap: 0; border: 1px solid var(--line-dark); border-radius: 3px; overflow: hidden; }
.bandbtns button { font: inherit; font-size: 13px; padding: 0 11px; height: var(--ctrlh); border: 0; background: transparent; color: var(--ink-soft); cursor: pointer; }
.bandbtns button + button { border-left: 1px solid var(--line-dark); }
.bandbtns button.active { background: var(--accent-soft); color: var(--accent); }
table.matrix { border-collapse: collapse; width: 100%; margin-top: 4px; }
table.matrix th {
  font-family: var(--display); font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
  color: var(--ink-soft); font-weight: normal; padding: 5px 6px; border-bottom: 1px solid var(--line-dark);
}
table.matrix th.rl { text-align: right; width: 116px; border-bottom: none; border-right: 1px solid var(--line-dark); }
table.matrix td { vertical-align: top; padding: 5px 6px; border: 1px solid var(--line); background: var(--panel); width: 22%; }
table.matrix td.gap { background: repeating-linear-gradient(45deg, #ece0c4 0 6px, var(--parchment) 6px 12px); }
table.matrix td.gap span {
  font-family: var(--display); font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: var(--gold-deep);
}
.chip { display: block; font-size: 13px; line-height: 1.35; padding: 1px 5px; border-left: 3px solid var(--gold-leaf); margin-bottom: 2px; }
.chip.gated { border-left-color: #3f5e8c; }
.chip.merc { border-left-color: var(--ink-soft); font-style: italic; }
.chip a { color: var(--ink); text-decoration: none; }
.chip a:hover { color: var(--accent); }
.chip b { float: right; color: var(--ink-soft); font-weight: normal; font-variant-numeric: tabular-nums; }
.gapline { margin: 10px 0 0; color: var(--ink-soft); }
.gapline b { color: var(--accent); font-weight: normal; }
h2.sec {
  font-family: var(--display); font-weight: 700; font-size: 16px; letter-spacing: .1em;
  text-transform: uppercase; color: var(--accent); border-bottom: 2px solid var(--line-dark);
  padding-bottom: 4px; margin: 30px 0 12px;
}
#plot { background: var(--panel); border: 1px solid var(--line-dark); border-radius: 4px; box-shadow: 0 2px 8px rgba(60,40,10,.12); }
#plot svg { display: block; width: 100%; height: auto; }
#plot circle { cursor: pointer; }
.axislab { font-family: var(--display); font-size: 12px; letter-spacing: .06em; text-transform: uppercase; fill: var(--ink-soft); }
.tick { fill: var(--ink-soft); font-size: 11px; font-variant-numeric: tabular-nums; }
.grid { stroke: var(--line); stroke-width: .5; }
.tip {
  position: fixed; z-index: 60; pointer-events: none;
  background: #2a201a; color: #f3ead2; border: 1px solid var(--gold-deep);
  border-radius: 4px; padding: 6px 9px; font-size: 13px; max-width: 240px;
  box-shadow: 0 4px 14px rgba(0,0,0,.4);
}
.tip b { color: var(--gold-leaf); font-family: var(--display); letter-spacing: .03em; }
.legend { text-align: center; margin: 8px 0 4px; font-size: 13px; color: var(--ink-soft); }
.legend i { display: inline-block; width: 11px; height: 11px; border-radius: 50%; vertical-align: middle; margin: 0 5px 0 14px; }
.empty { text-align: center; font-style: italic; color: var(--ink-soft); padding: 30px; }
@media (max-width: 620px) {
  main { padding: 8px 8px 60px; }
  table.matrix th.rl { width: 82px; font-size: 10px; }
  .chip { font-size: 12px; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('rosters.html')}
<header>
  <h1>AGO &mdash; Faction Rosters</h1>
  <p class="sub">What a faction can put in the field &middot; by role and price</p>
</header>

<div class="controls">
  <span class="axis">Faction</span>
  <select id="fac"></select>
  <span class="axis">Show</span>
  <span class="bandbtns" id="bands">
    <button data-b="free" class="active">Home recruitment</button>
    <button data-b="gated">Conquest &amp; events</button>
    <button data-b="merc">Mercenaries</button>
  </span>
  <span class="count" id="count"></span>
</div>

<main>
  <p class="lead">Every unit this faction can recruit, arranged by role and by what it costs. A hatched cell is a genuine hole in the roster &mdash; nothing of that kind at that price. <b>Home recruitment</b> needs only the right building; <b>conquest &amp; events</b> units also need a particular province or a scripted event, so they are off by default; mercenaries are hired in the field. (Bodyguards and event-only units, which have no recruitment cost, are excluded, as are ships.)</p>
  <table class="matrix" id="matrix"></table>
  <p class="gapline" id="gaps"></p>
  <div class="empty" id="empty" hidden>Nothing available under these filters.</div>

  <h2 class="sec">Cost against a single stat</h2>
  <p class="lead">This faction's units in colour, every other land unit in the game behind them in grey &mdash; the matrix shows the shape of a roster, this shows where it sits in the field. Stats are as declared by the game; there is no combined power score, because there is no defensible way to compute one.</p>
  <div class="controls">
    <span class="axis">Cost against</span>
    <select id="ysel"></select>
  </div>
  <div id="plot"></div>
  <div class="legend" id="legend"></div>
</main>

<footer>Generated ${generated} &middot; price bands are quartiles over every recruitable land unit &middot; roles are the game's own category and class</footer>

<div id="tip" class="tip" hidden></div>

<script>
const R = ${rJson};
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

const ROLES = [
  ['inf-light', 'Light infantry'], ['inf-heavy', 'Heavy infantry'], ['inf-spear', 'Spearmen'],
  ['inf-missile', 'Missile infantry'], ['cav-light', 'Light cavalry'], ['cav-heavy', 'Heavy cavalry'],
  ['cav-missile', 'Missile cavalry'], ['siege', 'Siege'],
];
const YM = {
  def: { l: 'Defence (armour + skill + shield)' },
  atk: { l: 'Melee attack' },
  msl: { l: 'Missile attack' },
  mor: { l: 'Morale' },
  men: { l: 'Soldiers' },
  up:  { l: 'Upkeep / turn' },
};
const RCOL = { inf: '#7c1d1d', cav: '#3f5e8c', siege: '#a6822f' };
const rcol = u => RCOL[u.r.split('-')[0]] || '#5a4a6a';

const params = new URLSearchParams(location.search);
const wanted = params.get('faction');
const state = {
  fac: (R.factions.find(f => f.sec === wanted) || R.factions[0]).sec,
  bands: { free: true, gated: false, merc: false },
  y: 'def',
};

const $fac = document.getElementById('fac'), $y = document.getElementById('ysel');
for (const f of R.factions) $fac.appendChild(new Option(f.n, f.sec));
$fac.value = state.fac;
for (const k of ['def','atk','msl','mor','men','up']) $y.appendChild(new Option(YM[k].l, k));
$y.value = state.y;
$fac.onchange = () => { state.fac = $fac.value; draw(); };
$y.onchange = () => { state.y = $y.value; draw(); };
document.getElementById('bands').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state.bands[b.dataset.b] = !state.bands[b.dataset.b];
  b.classList.toggle('active', state.bands[b.dataset.b]);
  draw();
});

// band a unit falls in for the current faction, or null if it is out of reach
function bandOf(u){
  const a = u.av[state.fac];
  if (a === 1) return 'free';
  if (a === 2) return 'gated';
  return u.m ? 'merc' : null;
}
function roster(){
  const out = [];
  for (const u of R.units) {
    const b = bandOf(u);
    if (b && state.bands[b]) out.push({ u: u, band: b });
  }
  return out;
}
const facName = sec => (R.factions.find(f => f.sec === sec) || {}).n || sec;

// ------------------------------------------------------------------- matrix
function drawMatrix(list){
  const TIERS = ['Under ' + R.cuts[0] + 'g', R.cuts[0] + '&ndash;' + R.cuts[1] + 'g',
    R.cuts[1] + '&ndash;' + R.cuts[2] + 'g', R.cuts[2] + 'g and up'];
  let h = '<tr><th class="rl"></th>' + TIERS.map(t => '<th>' + t + '</th>').join('') + '</tr>';
  const empties = [];
  for (const r of ROLES) {
    const inRole = list.filter(e => e.u.r === r[0]);
    if (!inRole.length) empties.push(r[1]);
    h += '<tr><th class="rl">' + r[1] + '</th>';
    for (let t = 0; t < 4; t++) {
      const cell = inRole.filter(e => e.u.t === t).sort((a, b) => a.u.c - b.u.c);
      if (!cell.length) { h += '<td class="gap"><span>gap</span></td>'; continue; }
      h += '<td>' + cell.map(e =>
        '<span class="chip ' + e.band + '"><b>' + e.u.c + 'g</b>' +
        '<a href="units.html#' + e.u.s + '">' + esc(e.u.n) + '</a></span>').join('') + '</td>';
    }
    h += '</tr>';
  }
  document.getElementById('matrix').innerHTML = h;
  document.getElementById('gaps').innerHTML = empties.length
    ? 'No ' + empties.map(e => '<b>' + e.toLowerCase() + '</b>').join(', ') + ' at any price.'
    : 'Every role is covered at some price.';
}

// ------------------------------------------------------------------ scatter
function niceTicks(min, max){
  const span = max - min || 1;
  const raw = span / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || mag * 10;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 0.001; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out.length ? out : [min, max];
}
// the ceiling that keeps one 3570g mumak from squashing everything else into
// the corner: the largest gap inside the top 5% of values
function robustMax(vals){
  const s = vals.slice().sort((a, b) => b - a), n = s.length;
  if (n < 12) return s[0];
  const look = Math.max(3, Math.floor(n * 0.05));
  let gapIdx = -1, best = 0;
  for (let i = 0; i < look; i++) {
    const hi = s[i], lo = s[i + 1];
    if (lo <= 0) break;
    if (hi / lo > best) { best = hi / lo; gapIdx = i; }
  }
  return (best >= 2.2 && gapIdx >= 0) ? s[gapIdx + 1] : s[0];
}
function drawScatter(list){
  const yk = state.y, lab = YM[yk].l;
  const W = 900, H = 430, M = { l: 66, r: 20, t: 16, b: 46 }, iw = W - M.l - M.r, ih = H - M.t - M.b;
  const xmax = Math.max(robustMax(R.units.map(u => u.c)), 1);
  const ymax = Math.max(robustMax(R.units.map(u => u[yk])), 1);
  const xt = niceTicks(0, xmax), yt = niceTicks(0, ymax);
  const xhi = Math.max(xmax, xt[xt.length - 1]), yhi = Math.max(ymax, yt[yt.length - 1]);
  const X = v => M.l + Math.min(v, xhi) / xhi * iw;
  const Y = v => M.t + ih - Math.min(v, yhi) / yhi * ih;
  let g = '';
  for (const t of yt) {
    const y = Y(t);
    g += '<line class="grid" x1="' + M.l + '" y1="' + y.toFixed(1) + '" x2="' + (W - M.r) + '" y2="' + y.toFixed(1) + '"/>';
    g += '<text class="tick" x="' + (M.l - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + t + '</text>';
  }
  for (const t of xt) g += '<text class="tick" x="' + X(t).toFixed(1) + '" y="' + (H - M.b + 18) + '" text-anchor="middle">' + t + '</text>';
  for (const u of R.units) g += '<circle cx="' + X(u.c).toFixed(1) + '" cy="' + Y(u[yk]).toFixed(1) + '" r="3" fill="#b9a67e" fill-opacity=".3"/>';
  for (const e of list) {
    const u = e.u;
    const tt = '<b>' + esc(u.n) + '</b><br>' + lab + ': ' + u[yk] + '<br>Cost: ' + u.c + 'g';
    g += '<circle cx="' + X(u.c).toFixed(1) + '" cy="' + Y(u[yk]).toFixed(1) + '" r="5" fill="' + rcol(u) +
      '" fill-opacity=".82" stroke="#fff8e8" stroke-width=".7" data-s="' + u.s +
      '" data-t="' + tt.replace(/"/g, '&quot;') + '"/>';
  }
  g += '<text class="axislab" x="' + (M.l + iw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">Cost (gold)</text>';
  g += '<text class="axislab" transform="translate(16,' + (M.t + ih / 2) + ') rotate(-90)" text-anchor="middle">' + lab + '</text>';
  document.getElementById('plot').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Cost against ' + lab + '">' + g + '</svg>';
  document.getElementById('legend').innerHTML =
    'Grey: all ' + R.units.length + ' land units' +
    '<i style="background:#7c1d1d"></i>infantry<i style="background:#3f5e8c"></i>cavalry' +
    '<i style="background:#a6822f"></i>siege &mdash; ' + facName(state.fac);
}

function draw(){
  const list = roster();
  document.getElementById('count').textContent = list.length + ' units';
  document.getElementById('empty').hidden = list.length > 0;
  drawMatrix(list);
  drawScatter(list);
}

const tip = document.getElementById('tip');
document.addEventListener('mousemove', e => {
  const c = e.target.closest ? e.target.closest('[data-s]') : null;
  if (!c) { tip.hidden = true; return; }
  tip.hidden = false; tip.innerHTML = c.getAttribute('data-t');
  tip.style.left = Math.min(e.clientX + 14, innerWidth - 250) + 'px';
  tip.style.top = (e.clientY + 14) + 'px';
});
document.getElementById('plot').addEventListener('click', e => {
  const c = e.target.closest('[data-s]');
  if (c) location.href = 'units.html#' + c.getAttribute('data-s');
});
draw();
</script>
</body>
</html>
`;
}


// ------------------------------------------------------------- global search
// One combined index across every section, written to a standalone
// search-index.js (window.AGO_SEARCH) that the portal lazy-loads on first
// focus — keeps the homepage light and works offline (script, not fetch).
function buildSearchIndex(model) {
  const idx = [];
  const push = (t, k, u, c) => { if (t) idx.push(c ? { t, k, u, c } : { t, k, u }); };
  for (const u of model.units) push(u.name, 'Unit', 'units.html#' + u.slug, u.faction);
  for (const f of model.factionPages) push(f.name, 'Faction', 'factions.html#' + f.slug,
    f.side === 'good' ? 'Free Peoples' : f.side === 'evil' ? 'Shadow' : 'Neutral');
  for (const b of model.buildings) push(b.name, 'Building', 'buildings.html#' + b.slug, b.cat);
  for (const t of model.characters.traits) push(t.name, 'Trait', 'characters.html#' + t.slug, t.who);
  for (const a of model.characters.ancs) push(a.name, 'Retinue', 'characters.html#' + a.slug, a.type);
  for (const n of model.characters.nazgul) push(n.n, 'Hero', 'characters.html#' + n.slug, 'the Nazgûl');
  for (const ab of model.characters.abilities) push(ab.n, 'Ability', 'characters.html#' + ab.slug, 'battle ability');
  for (const r of model.world.regions) push(r.name, 'Province', 'regions.html#' + r.slug, r.owner);
  for (const e of model.annals.events) push(e.t, 'Event', 'annals.html?q=' + encodeURIComponent(e.t), e.f || '');
  for (const [t, a] of [['Combat', 'combat'], ['The One Ring', 'ring'], ['Palantíri', 'palantiri'],
    ['Spy networks', 'spies'], ['Raiding', 'raiding'], ['Settings (AGO.cfg)', 'settings']]) {
    push(t, 'Mechanics', 'mechanics.html#' + a, '');
  }
  return idx;
}

// ------------------------------------------------------------------ side rail

// Every page's navigation: [href, label, 24x24 icon path].
const SITE_NAV = [
  ['index.html', 'Home', 'M3 11l9-8 9 8v10h-6v-6H9v6H3z'],
  ['units.html', 'Units', 'M12 2 4 5v6c0 5.2 3.6 8.2 8 11 4.4-2.8 8-5.8 8-11V5z'],
  ['rosters.html', 'Rosters', 'M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z'],
  ['factions.html', 'Factions', 'M5 3h13l-3 4 3 4H7v10H5z'],
  ['buildings.html', 'Buildings &amp; Guilds', 'M7 22V8l5-4 5 4v14h-4v-5h-2v5z'],
  ['characters.html', 'Characters', 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0z'],
  ['regions.html', 'World', 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z'],
  ['annals.html', 'Annals', 'M7 4h10v13a3 3 0 0 1-3 3H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'],
  ['mechanics.html', 'Mechanics', 'M3 5c3-1 6-1 9 1v14c-3-2-6-2-9-1zM21 5c-3-1-6-1-9 1v14c3-2 6-2 9-1z'],
  ['lexicon.html', 'Lexicon', 'M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-4v14h4zM6 8h5v1.5H6zm0 3h5v1.5H6z'], // page written by build-lexicon.py
  ['changes.html', 'Changes', 'M8 3l4 5H9v6H7V8H4zM16 21l-4-5h3v-6h2v6h3z'],
  ['about.html', 'About', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1 8v8h2v-8zm0-4v2h2V6z'],
];
const navIcon = (href) => (SITE_NAV.find((n) => n[0] === href) || [])[2] || '';
const svgIcon = (d) => '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="' + d + '"/></svg>';

function siteRail(active) {
  const ver = modVersion();
  const built = new Date().toISOString().slice(0, 10);
  const searchSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  return '<aside class="rail">' +
    '<div class="rail-top">' +
      '<a class="brand" href="index.html"><span class="mono"><span>A</span></span><span><b>AGO</b><i>Compendium</i></span></a>' +
      '<div class="rail-mob-acts">' +
        '<button type="button" class="rail-mob-btn" data-cmdk-open aria-label="Search compendium">' + searchSvg + 'Search</button>' +
        '<button type="button" class="rail-mob-btn" id="rail-menu-btn" aria-expanded="false" aria-controls="rail-nav">Menu</button>' +
      '</div>' +
    '</div>' +
    '<button type="button" class="rail-search" data-cmdk-open aria-label="Search compendium (Ctrl+K)">' + searchSvg + '<span>Search&hellip;</span><kbd>Ctrl K</kbd></button>' +
    '<nav id="rail-nav" aria-label="Site">' + SITE_NAV.map(([href, label, icon]) =>
      '<a href="' + href + '"' + (href === active ? ' class="active" aria-current="page"' : '') + '>' + svgIcon(icon) + label + '</a>').join('') + '</nav>' +
    '<div class="railfoot">' + (ver ? 'Mod version <b>' + ver + '</b><br>' : '') + 'Built ' + built + '</div>' +
    '</aside>';
}

// ------------------------------------------------------------- homepage portal

function buildPortalHtml(model) {
  const ver = modVersion();
  const ch = model.characters, w = model.world, an = model.annals, d = model.diff;
  const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // Portraits are picked by file name; one the mod no longer ships falls back
  // to the next unit that has a portrait, so the page never shows a hole.
  const pics = new Set(model.units.map((u) => u.pic).filter(Boolean));
  const spare = [...pics];
  let next = 0;
  const pic = (name) => pics.has('portraits/' + name + '.png') ? 'portraits/' + name + '.png' : spare[next++ % spare.length];
  const strip = ['rohan_bodyguard', 'gondor_archers', 'black_uruk_captains', 'lorien_archer', 'isengard_trolls',
    'dol_amroth_guardsmen', 'haradrim_spearmen', 'angmar_bodyguards', 'windriders_bodyguard', 'highwaymen']
    .map((n, i) => '<img src="' + pic(n) + '" alt="" style="animation-delay:' + i * 70 + 'ms">').join('');
  // [href, title, count, description, portrait, tile size]
  const sections = [
    ['units.html', 'Units', model.units.length + ' units', 'Stats, recruitment and cost &mdash; table and war-card views', 'rohan_bodyguard', 'big'],
    ['rosters.html', 'Rosters', 'role &times; price', 'What each faction can field, where the gaps are, cost against stats', 'dol_amroth_guardsmen', ''],
    ['factions.html', 'Factions', model.factionPages.length + ' factions', 'Questlines, victory goals, heroes and patch impact', 'black_uruk_captains', 'wide'],
    ['buildings.html', 'Buildings &amp; Guilds', model.buildings.length + ' chains', 'Tiers, effects, recruits and the settlement tech tree', 'isengard_trolls', ''],
    ['characters.html', 'Characters', ch.traits.length + ' traits &middot; ' + ch.ancs.length + ' retinue', 'Trait ladders and triggers, the Nine, battle abilities', 'angmar_bodyguards', 'wide'],
    ['regions.html', 'World', w.regions.length + ' provinces', 'Owners, faiths, garrisons, rebels and landmarks', 'haradrim_spearmen', ''],
    ['annals.html', 'Annals', an.events.length + ' scrolls', 'Every campaign event and calamity, by faction', 'lorien_archer', ''],
    ['mechanics.html', 'Mechanics', 'combat &amp; systems', 'Combat primer, the Ring, spycraft, raiding, settings', 'gondor_archers', 'wide'],
    ['changes.html', 'Changes', d ? d.changed.length + ' changed' : 'patch diff', 'What changed in the latest update, by faction', 'highwaymen', 'wide'],
  ];
  const tiles = sections.map(([href, title, count, desc, p, size]) =>
    '<a class="ptile' + (size ? ' ' + size : '') + '" href="' + href + '"><img src="' + pic(p) + '" alt="" loading="lazy">' +
    '<span class="tx"><b>' + title + '</b><em>' + count + '</em><i>' + desc + '</i></span></a>').join('');
  const banners = model.factionPages.filter((f) => f.sym).map((f) =>
    '<a href="factions.html#' + f.slug + '"><img src="' + f.sym + '" alt="" loading="lazy"><span>' + e(f.name) + '</span></a>').join('');
  const bySlug = new Map(model.units.map((u) => [u.slug, u]));
  const fresh = d ? d.added.map((a) => bySlug.get(a.slug)).filter((u) => u && u.pic).slice(0, 4) : [];
  const newHtml = !d ? '' :
    '<section class="pnew"><div class="nt"><h2>New to the field in ' + e(d.to) + '</h2>' +
    '<p><b>' + d.changed.length + '</b> units rebalanced &middot; <b>' + d.added.length + '</b> added &middot; <b>' + d.removed.length + '</b> removed since ' + e(d.from) + '.</p>' +
    '<a href="changes.html">See every change &rarr;</a></div>' +
    fresh.map((u) => '<a class="nu" href="units.html#' + u.slug + '"><img src="' + u.pic + '" alt=""><span>' + e(u.name) + '</span></a>').join('') +
    '</section>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>/* keep old deep links working: bounce /#unit or /?faction=|?q= to the unit page */
(function(){var h=location.hash,s=location.search;if(h||/[?&](faction|q|compare)=/.test(s))location.replace('units.html'+s+h);})();</scr` + `ipt>
<title>AGO Compendium — Divide and Conquer: AGO field archive</title>
<meta name="description" content="The complete data field guide for the Divide and Conquer: AGO mod — units, factions, buildings, characters, regions, events, mechanics and patch changes, generated from the mod files.">
<link href="fonts/fonts.css" rel="stylesheet">
<style>
/* hero: a muster of unit portraits behind the title and search */
.phero { position: relative; height: min(72vh, 600px); min-height: 440px; overflow: hidden; background: #120d09; }
.pstrip { position: absolute; inset: 0; display: grid; grid-template-columns: repeat(10, 1fr); }
.pstrip img { width: 100%; height: 100%; object-fit: cover; object-position: center 18%; filter: saturate(.75) contrast(1.05); opacity: 0; animation: pRise 1s ease forwards; }
@keyframes pRise { from { opacity: 0; transform: scale(1.06); } to { opacity: .9; transform: none; } }
.phero::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, rgba(14,10,7,.94) 0%, rgba(14,10,7,.78) 38%, rgba(14,10,7,.25) 75%, rgba(14,10,7,.5) 100%), linear-gradient(transparent 60%, rgba(14,10,7,.85)); }
.phin { position: relative; z-index: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; padding: 0 clamp(16px, 4vw, 48px) 56px; max-width: 760px; }
.phin .k { font-family: var(--display); font-size: 12px; letter-spacing: .2em; text-transform: uppercase; color: var(--gold-leaf); margin: 0 0 12px; }
.phin h1 { font-family: var(--display); font-weight: 700; color: #f7ecd0; font-size: clamp(34px, 5.4vw, 64px); line-height: 1.02; margin: 0 0 14px; letter-spacing: .02em; text-shadow: 0 2px 20px rgba(0,0,0,.6); }
.phin .s { color: #d6c6a4; font-size: 19px; margin: 0 0 24px; font-style: italic; }
.psearch { max-width: 620px; display: flex; gap: 8px; }
.psearch input { flex: 1; min-width: 0; font-family: var(--serif); font-size: 18px; color: var(--ink); background: rgba(250,244,228,.96); border: 1px solid transparent; border-radius: 3px; padding: 13px 16px; }
.psearch input:focus { outline: none; box-shadow: 0 0 0 3px rgba(196,160,74,.55); }
.psearch button { font-family: var(--display); font-size: 13px; font-weight: 700; letter-spacing: .04em; cursor: pointer; background: var(--gold-leaf); color: #1a1209; border: 1px solid var(--gold-leaf); border-radius: 3px; padding: 0 24px; }
.psearch button:hover { background: #d4b25c; }
.psearch button:active { transform: translateY(1px); }
/* body */
.pwrap { max-width: 1240px; margin: 0 auto; padding: 0 clamp(16px, 3vw, 32px) 8px; }
.pwrap h2 { font-family: var(--display); font-size: 13px; letter-spacing: .16em; text-transform: uppercase; color: var(--accent); margin: 0 0 12px; }
.pwrap h2 span { color: var(--ink-soft); letter-spacing: .06em; margin-left: 10px; font-family: var(--serif); text-transform: none; font-size: 14px; font-style: italic; }
.pbody[hidden] { display: none; }
.pbanners { margin: 30px 0; }
.brow-wrap { position: relative; }
.brow { display: flex; gap: 8px; overflow-x: auto; padding: 4px 36px 8px; scrollbar-width: none; scroll-behavior: smooth; }
.brow::-webkit-scrollbar { display: none; }
.brow a { flex: none; width: 74px; text-align: center; text-decoration: none; color: var(--ink-soft); font-size: 12px; line-height: 1.2; }
.brow img { width: 52px; height: 52px; display: block; margin: 0 auto 5px; transition: transform .18s ease; filter: drop-shadow(0 2px 3px rgba(60,40,10,.3)); }
.brow a:hover img { transform: translateY(-3px) scale(1.06); }
.brow a:hover { color: var(--accent); }
.brow-fade { pointer-events: none; position: absolute; top: 0; bottom: 8px; width: 48px; z-index: 2; transition: opacity .18s ease; }
.brow-fade.l { left: 0; background: linear-gradient(90deg, var(--parchment), transparent); opacity: 0; }
.brow-fade.r { right: 0; background: linear-gradient(270deg, var(--parchment), transparent); }
.brow-btn {
  position: absolute; top: 50%; transform: translateY(-56%); z-index: 3;
  width: 30px; height: 30px; border-radius: 50%;
  display: grid; place-items: center;
  background: rgba(22, 17, 12, .9); color: #d9b96f;
  border: 1px solid var(--gold-leaf); box-shadow: 0 3px 10px rgba(0,0,0,.3);
  font-size: 20px; line-height: 1; cursor: pointer;
  transition: opacity .18s ease, background .15s ease;
}
.brow-btn:hover { background: #2d2318; }
.brow-btn.prev { left: 2px; }
.brow-btn.next { right: 2px; }
.brow-btn[disabled] { opacity: .22; cursor: default; pointer-events: none; }
.brow-prog { height: 3px; background: rgba(171, 147, 98, .35); border-radius: 2px; overflow: hidden; margin-top: 2px; }
.brow-prog i { display: block; height: 100%; width: 25%; background: var(--gold); border-radius: 2px; transition: width .12s ease; }
.pbento { display: grid; grid-template-columns: repeat(4, 1fr); grid-auto-rows: 190px; grid-auto-flow: dense; gap: 12px; }
.ptile { position: relative; overflow: hidden; border-radius: 4px; text-decoration: none; background: #1a130d; }
.ptile.big { grid-column: span 2; grid-row: span 2; }
.ptile.wide { grid-column: span 2; }
.ptile img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 20%; filter: saturate(.8); transition: transform .5s ease, filter .3s ease; }
.ptile::after { content: ""; position: absolute; inset: 0; background: linear-gradient(transparent 30%, rgba(12,9,6,.9)); }
.ptile:hover img { transform: scale(1.05); filter: saturate(1); }
.ptile:focus-visible { outline: 3px solid var(--gold-leaf); outline-offset: 2px; }
.ptile .tx { position: absolute; z-index: 1; left: 0; right: 0; bottom: 0; padding: 14px 16px; color: #f3e6c6; }
.ptile .tx b { display: block; font-family: var(--display); font-size: 19px; letter-spacing: .04em; }
.ptile.big .tx b { font-size: 30px; }
.ptile .tx em { display: block; font-style: normal; color: #d9b96f; font-size: 14px; }
.ptile .tx i { display: block; font-size: 14px; color: #cdbd9c; margin-top: 3px; max-height: 0; opacity: 0; overflow: hidden; transition: max-height .25s ease, opacity .25s ease; }
.ptile:hover .tx i, .ptile:focus-visible .tx i, .ptile.big .tx i { max-height: 60px; opacity: 1; }
.pnew { margin: 30px 0 0; display: grid; grid-template-columns: 1fr repeat(${Math.max(fresh.length, 1)}, auto); gap: 14px; background: #1c150e; color: #e8dbbd; border-radius: 4px; padding: 16px; }
.pnew h2 { color: #d9b96f; }
.pnew p { margin: 0 0 8px; font-size: 17px; }
.pnew b { color: #f7ecd0; }
.pnew .nt a { color: #d9b96f; }
.nu { position: relative; width: 120px; height: 150px; overflow: hidden; border-radius: 3px; text-decoration: none; }
.nu img { width: 100%; height: 100%; object-fit: cover; object-position: center 15%; }
.nu span { position: absolute; left: 0; right: 0; bottom: 0; padding: 18px 8px 6px; font-size: 13px; color: #fff; background: linear-gradient(transparent, rgba(0,0,0,.85)); line-height: 1.15; }
/* search results replace the body while a query is typed */
#results { margin: 26px 0 8px; }
.rgroup { margin-bottom: 16px; }
.rgroup h3 { font-family: var(--display); font-size: 12px; letter-spacing: .07em; text-transform: uppercase; color: var(--accent); border-bottom: 1px solid var(--line-dark); padding-bottom: 3px; margin: 0 0 7px; }
.rgroup h3 span { color: var(--ink-soft); font-weight: 400; }
.rgroup a { display: inline-block; margin: 0 12px 6px 0; padding: 1px 4px; border-radius: 2px; color: var(--ink); text-decoration: none; border-bottom: 1px dotted var(--line-dark); }
.rgroup a:hover, .rgroup a.sel { color: var(--accent); background: var(--accent-soft); }
.rgroup a .rc { color: var(--ink-soft); font-size: 12.5px; font-style: italic; }
.rgroup .rmore {
  display: inline-block; margin: 0 8px 6px 0; padding: 1px 9px; border-radius: 10px;
  border: 1px solid var(--gold); background: transparent; color: var(--gold-deep);
  font-family: var(--serif); font-size: 13px; font-style: italic; cursor: pointer;
}
.rgroup .rmore:hover { background: var(--parchment-dark); color: var(--accent); border-color: var(--accent); }
.nores { text-align: center; color: var(--ink-soft); font-style: italic; padding: 28px; }
@media (min-width: 901px) and (max-width: 1180px) {
  .pbento { grid-template-columns: repeat(3, 1fr); }
  .ptile.wide { grid-column: span 1; }
}
@media (max-width: 900px) {
  .pstrip { grid-template-columns: repeat(5, 1fr); }
  .pstrip img:nth-child(n+6) { display: none; }
  .pbento { grid-template-columns: repeat(2, 1fr); }
  .pnew { grid-template-columns: 1fr 1fr; }
  .pnew .nt { grid-column: 1 / -1; }
  .nu { width: auto; }
}
@media (max-width: 520px) {
  .phero { min-height: 400px; }
  .phin { padding-bottom: 32px; }
  .pbento { grid-auto-rows: 150px; }
  .ptile.big { grid-row: span 1; }
  .psearch { flex-direction: column; }
  .psearch button { padding: 11px; }
}
@media (prefers-reduced-motion: reduce) {
  .pstrip img { animation: none; opacity: .9; }
  .ptile img, .brow img { transition: none; }
}
</style>
<link href="site.css" rel="stylesheet">
</head>
<body>
${siteRail('index.html')}

<main>
  <section class="phero">
    <div class="pstrip">${strip}</div>
    <div class="phin">
      <p class="k">Version ${ver} &middot; ${model.units.length} units &middot; ${model.factionPages.length} factions</p>
      <h1>Muster the hosts<br>of Middle-earth.</h1>
      <p class="s">The complete field archive for Divide and Conquer: AGO, generated from the mod files.</p>
      <form class="psearch" action="units.html" method="get" role="search">
        <input type="search" name="q" placeholder="Search units, factions, buildings, traits, regions, events&hellip;" aria-label="Search the compendium" autocomplete="off">
        <button type="submit">Search</button>
      </form>
    </div>
  </section>

  <div class="pwrap">
    <div id="results" hidden></div>
    <div class="pbody">
      <section class="pbanners"><h2>Choose your banner <span>${model.factionPages.length} playable factions</span></h2><div class="brow-wrap"><button type="button" class="brow-btn prev" id="brow-prev" aria-label="Scroll factions left">&lsaquo;</button><div class="brow-fade l" id="brow-fl"></div><div class="brow" id="brow">${banners}</div><div class="brow-fade r" id="brow-fr"></div><button type="button" class="brow-btn next" id="brow-next" aria-label="Scroll factions right">&rsaquo;</button></div><div class="brow-prog" aria-hidden="true"><i id="brow-prog"></i></div></section>
      <section class="pbento" aria-label="Sections">${tiles}</section>
      ${newHtml}
    </div>
  </div>
</main>

<footer>An independent data reference, generated from the AGO mod files &middot; <a class="x" href="about.html">about this site</a></footer>

<script>
(function () {
  var input = document.querySelector('.psearch input');
  var form = document.querySelector('.psearch');
  var body = document.querySelector('.pbody');
  var results = document.getElementById('results');
  var INDEX = null, loading = false, expG = {}, sel = -1;
  var KORDER = ['Unit', 'Faction', 'Building', 'Trait', 'Retinue', 'Hero', 'Ability', 'Province', 'Event', 'Mechanics'];
  function esc(x) { return x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function load(cb) {
    if (window.AGO_SEARCH) { INDEX = window.AGO_SEARCH; cb && cb(); return; }
    if (INDEX) { cb && cb(); return; }
    if (loading) return;
    loading = true;
    var s = document.createElement('script');
    s.src = 'search-index.js';
    s.onload = function () { INDEX = window.AGO_SEARCH || []; cb && cb(); };
    document.head.appendChild(s);
  }
  function run(raw) {
    var q = raw.trim().toLowerCase();
    if (q.length < 2) { results.hidden = true; results.innerHTML = ''; body.hidden = false; sel = -1; return; }
    if (!INDEX) { load(function () { run(input.value); }); return; }
    var hits = [];
    for (var i = 0; i < INDEX.length; i++) {
      var e = INDEX[i], n = e.t.toLowerCase(), p = n.indexOf(q);
      if (p < 0) continue;
      hits.push([p === 0 ? 0 : (n.charAt(p - 1) === ' ' ? 1 : 2), e]);
    }
    hits.sort(function (a, b) { return a[0] - b[0] || a[1].t.length - b[1].t.length; });
    body.hidden = true; results.hidden = false;
    if (!hits.length) { results.innerHTML = '<p class="nores">No matches for &ldquo;' + esc(raw.trim()) + '&rdquo;.</p>'; sel = -1; return; }
    var byk = {};
    for (var j = 0; j < hits.length; j++) { var x = hits[j][1]; (byk[x.k] = byk[x.k] || []).push(x); }
    var html = '', SHOW = 8, idx = 0;
    for (var ki = 0; ki < KORDER.length; ki++) {
      var k = KORDER[ki], arr = byk[k];
      if (!arr) continue;
      var lim = expG[k] ? arr.length : SHOW;
      html += '<div class="rgroup"><h3>' + k + ' <span>' + arr.length + '</span></h3>';
      for (var m = 0; m < Math.min(arr.length, lim); m++) {
        var it = arr[m];
        html += '<a class="' + (idx === sel ? 'sel' : '') + '" href="' + it.u + '">' + esc(it.t) + (it.c ? ' <span class="rc">' + esc(it.c) + '</span>' : '') + '</a>';
        idx++;
      }
      if (arr.length > lim) html += '<button type="button" class="rmore" data-more="' + k + '">+' + (arr.length - lim) + ' more</button>';
      html += '</div>';
    }
    results.innerHTML = html;
    var activeA = results.querySelector('a.sel');
    if (activeA) activeA.scrollIntoView({ block: 'nearest' });
  }
  input.addEventListener('focus', function () { load(); });
  input.addEventListener('input', function () { expG = {}; sel = 0; run(input.value); });
  input.addEventListener('keydown', function (ev) {
    var links = results.hidden ? [] : results.querySelectorAll('a');
    if (ev.key === 'Escape') { input.value = ''; run(''); }
    else if (ev.key === 'ArrowDown' && links.length) { ev.preventDefault(); sel = (sel + 1) % links.length; run(input.value); }
    else if (ev.key === 'ArrowUp' && links.length) { ev.preventDefault(); sel = (sel - 1 + links.length) % links.length; run(input.value); }
  });
  results.addEventListener('click', function (ev) {
    var btn = ev.target.closest('.rmore');
    if (btn) { expG[btn.dataset.more] = true; run(input.value); }
  });
  form.addEventListener('submit', function (ev) {
    var a = results.hidden ? null : (results.querySelector('a.sel') || results.querySelector('a'));
    if (a) { ev.preventDefault(); location.href = a.getAttribute('href'); }
  });

  // faction banner strip scroll controls & progress bar
  var brow = document.getElementById('brow'), bp = document.getElementById('brow-prev'), bn = document.getElementById('brow-next');
  var bfl = document.getElementById('brow-fl'), bfr = document.getElementById('brow-fr'), bpr = document.getElementById('brow-prog');
  if (brow && bp && bn) {
    function syncBrow() {
      var max = Math.max(0, brow.scrollWidth - brow.clientWidth);
      var sl = brow.scrollLeft;
      bp.disabled = sl <= 6;
      bn.disabled = sl >= max - 6;
      if (bfl) bfl.style.opacity = sl > 6 ? '1' : '0';
      if (bfr) bfr.style.opacity = sl < max - 6 ? '1' : '0';
      if (bpr) {
        var pct = brow.scrollWidth ? Math.min(100, Math.max(12, ((sl + brow.clientWidth) / brow.scrollWidth) * 100)) : 100;
        bpr.style.width = pct.toFixed(1) + '%';
      }
    }
    bp.addEventListener('click', function () { brow.scrollBy({ left: -320, behavior: 'smooth' }); });
    bn.addEventListener('click', function () { brow.scrollBy({ left: 320, behavior: 'smooth' }); });
    brow.addEventListener('scroll', syncBrow, { passive: true });
    window.addEventListener('resize', syncBrow);
    syncBrow();
  }
})();
</script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------- run

const model = buildModel();

// data archive: --snapshot freezes current values as the baseline and exits;
// a normal build diffs current values against the stored baseline.
const modVer = modVersion();

// `faction` is only the EDU comment banner it was listed under; `avail` is the
// real thing. Most units are shared, so a collapse back to one owner is a bug.
{
  const us = model.units;
  if (us.some((u) => !u.avail || !Array.isArray(u.avail.free) || !Array.isArray(u.avail.gated))) {
    throw new Error('unit.avail missing free/gated');
  }
  // ownerMap is a majority vote of each faction tag's units over EDU section
  // banners. Its one fatal failure is two tags collapsing onto one section:
  // a faction's whole roster silently merges into another's and the totals
  // still look plausible.
  const secs = Object.values(model.ownerMap);
  if (new Set(secs).size !== secs.length) {
    throw new Error('ownerMap is not injective: two faction tags share one section');
  }
  const multi = us.filter((u) => u.avail.free.length > 1).length;
  const merc = us.filter((u) => u.avail.merc).length;
  console.log(`Availability: ${us.filter((u) => u.avail.free.length).length} units freely recruitable (${multi} by more than one faction), ${us.filter((u) => u.avail.gated.length).length} behind a province or event gate, ${merc} mercenary-tagged, ${us.filter((u) => u.avail.anyOwner).length} with an unrestricted pool.`);
}

// Data guard: refuse to publish (or snapshot) data that doesn't look like the
// mod's own, e.g. from an install with submods. See guard.js.
{
  let problems;
  try {
    const pub = readPublished(__dirname);
    problems = dataProblems(pub, {
      version: modVer,
      counts: {
        units: model.units.length,
        buildings: model.buildings.length,
        factions: model.factionPages.length,
        traits: model.characters.traits.length,
        retinue: model.characters.ancs.length,
        heroes: model.characters.nazgul.length + model.characters.abilities.length,
        provinces: model.world.regions.length,
        events: model.annals.events.length,
        quests: questCount(model.factionPages),
      },
    }, diffModel(unitSnapshot(pub.units, pub.version), model.units, modVer));
    if (problems.length) problems.unshift(`published ${pub.version}, building ${modVer} from ${MOD_ROOT}`);
  } catch (e) {
    problems = ['cannot read the published pages to compare with: ' + e.message];
  }
  if (problems.length) {
    const accept = process.argv.includes('--accept-data');
    console.error('Data guard:\n  ' + problems.join('\n  '));
    if (!accept) {
      console.error('Nothing was written. Build from a clean AGO folder (set AGO_MOD_ROOT), or, if these changes are right, rerun with --accept-data.');
      process.exit(1);
    }
    console.error('Accepted (--accept-data).');
  }
}

if (process.argv.includes('--snapshot')) {
  writeBaseline(unitSnapshot(model.units, modVer));
  console.log(`Baseline snapshot written: ${modVer || '(no version)'}, ${model.units.length} units.`);
  process.exit(0);
}
model.version = modVer;
model.diff = diffModel(loadBaseline(), model.units, modVer);
model.diffClient = model.diff ? compactDiff(model.diff) : null;

// every page carries a random Tolkien loading-screen quote in its footer
const loreQuotes = buildQuotes();
const QUOTE_SNIPPET = '<script>(function(){var LQ=' + JSON.stringify(loreQuotes) +
  ';var p=LQ[Math.floor(Math.random()*LQ.length)];var el=document.getElementById("lq");' +
  'if(el&&p)el.innerHTML="<i>"+p.q+"</i>"+(p.a?" &mdash; "+p.a:"");})();</scr' + 'ipt>';
const SITE_UX_SNIPPET = `<script>(function(){
  var rail=document.querySelector('.rail'),mbtn=document.getElementById('rail-menu-btn');
  if(rail&&mbtn){
    mbtn.addEventListener('click',function(){
      var open=rail.classList.toggle('menu-open');
      mbtn.setAttribute('aria-expanded',String(open));
      mbtn.textContent=open?'Close':'Menu';
    });
    rail.querySelectorAll('nav a').forEach(function(a){
      a.addEventListener('click',function(){rail.classList.remove('menu-open');mbtn.setAttribute('aria-expanded','false');mbtn.textContent='Menu';});
    });
  }
  var btt=document.createElement('button');
  btt.type='button';btt.className='btt-btn';btt.hidden=true;btt.setAttribute('aria-label','Back to top');btt.innerHTML='&uarr;';
  btt.addEventListener('click',function(){window.scrollTo({top:0,behavior:'smooth'});});
  document.body.appendChild(btt);
  var onScroll=function(){btt.hidden=window.scrollY<420;};
  window.addEventListener('scroll',onScroll,{passive:true});onScroll();

  var KORDER=['Unit','Faction','Building','Trait','Retinue','Hero','Ability','Province','Event','Mechanics'];
  var INDEX=null,loading=false,selIdx=0,expGroups={},lastFocus=null;
  var esc=function(x){return String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');};
  var wrap=document.createElement('div');
  wrap.id='cmdk';wrap.className='cmdk-backdrop';wrap.hidden=true;wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-label','Search compendium');
  wrap.innerHTML='<div class="cmdk-box"><div class="cmdk-head"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="cmdk-q" placeholder="Search units, factions, buildings, traits, regions, events\\u2026" autocomplete="off"><button type="button" class="cmdk-esc" id="cmdk-x">Esc</button></div><div class="cmdk-body" id="cmdk-res"><div class="cmdk-empty">Type at least 2 characters to search across the entire compendium.</div></div><div class="cmdk-foot"><span><kbd>&uarr;</kbd> <kbd>&darr;</kbd> Navigate &middot; <kbd>&crarr;</kbd> Open &middot; <kbd>Esc</kbd> Close</span><span>Shortcut: <kbd>Ctrl</kbd>+<kbd>K</kbd> or <kbd>/</kbd></span></div></div>';
  document.body.appendChild(wrap);
  var inp=document.getElementById('cmdk-q'),res=document.getElementById('cmdk-res');
  function loadIdx(cb){
    if(window.AGO_SEARCH){INDEX=window.AGO_SEARCH;cb&&cb();return;}
    if(loading){var t=setInterval(function(){if(window.AGO_SEARCH){clearInterval(t);INDEX=window.AGO_SEARCH;cb&&cb();}},40);return;}
    loading=true;
    var s=document.createElement('script');s.src='search-index.js';
    s.onload=function(){INDEX=window.AGO_SEARCH||[];cb&&cb();};
    document.head.appendChild(s);
  }
  function renderCmdk(){
    var raw=inp.value,q=raw.trim().toLowerCase();
    if(q.length<2){res.innerHTML='<div class="cmdk-empty">Type at least 2 characters to search across the entire compendium.</div>';return;}
    if(!INDEX){res.innerHTML='<div class="cmdk-empty">Loading index\\u2026</div>';loadIdx(renderCmdk);return;}
    var hits=[];
    for(var i=0;i<INDEX.length;i++){
      var e=INDEX[i],n=e.t.toLowerCase(),p=n.indexOf(q);
      if(p<0)continue;
      hits.push([p===0?0:(n.charAt(p-1)===' '?1:2),e]);
    }
    hits.sort(function(a,b){return a[0]-b[0]||a[1].t.length-b[1].t.length;});
    if(!hits.length){res.innerHTML='<div class="cmdk-empty">No matches for &ldquo;'+esc(raw.trim())+'&rdquo;.</div>';return;}
    var byk={};
    for(var j=0;j<hits.length;j++){var x=hits[j][1];(byk[x.k]=byk[x.k]||[]).push(x);}
    var html='',SHOW=6,totalShown=0;
    for(var ki=0;ki<KORDER.length;ki++){
      var k=KORDER[ki],arr=byk[k];if(!arr)continue;
      var lim=expGroups[k]?arr.length:SHOW;
      html+='<div class="cmdk-grp"><h3>'+k+' <span>'+arr.length+'</span></h3>';
      for(var m=0;m<Math.min(arr.length,lim);m++){
        var it=arr[m];
        html+='<a class="cmdk-item'+(totalShown===selIdx?' sel':'')+'" data-i="'+totalShown+'" href="'+it.u+'"><span>'+esc(it.t)+'</span>'+(it.c?'<span class="cmdk-c">'+esc(it.c)+'</span>':'')+'</a>';
        totalShown++;
      }
      if(arr.length>lim)html+='<button type="button" class="cmdk-more" data-more="'+k+'">+'+(arr.length-lim)+' more</button>';
      html+='</div>';
    }
    if(selIdx>=totalShown)selIdx=0;
    res.innerHTML=html;
    var activeEl=res.querySelector('.cmdk-item.sel');
    if(activeEl)activeEl.scrollIntoView({block:'nearest'});
  }
  function openCmdk(){
    lastFocus=document.activeElement;
    wrap.hidden=false;
    loadIdx();
    inp.focus();inp.select();
    renderCmdk();
  }
  function closeCmdk(){
    if(wrap.hidden)return;
    wrap.hidden=true;
    if(lastFocus&&lastFocus.focus)lastFocus.focus();
  }
  document.addEventListener('click',function(e){
    if(e.target.closest('[data-cmdk-open]')){openCmdk();return;}
    if(e.target===wrap||e.target.closest('#cmdk-x')){closeCmdk();return;}
    var more=e.target.closest('.cmdk-more');
    if(more){expGroups[more.dataset.more]=true;renderCmdk();inp.focus();}
  });
  inp.addEventListener('input',function(){selIdx=0;expGroups={};renderCmdk();});
  document.addEventListener('keydown',function(e){
    var tag=(document.activeElement&&document.activeElement.tagName)||'';
    var inField=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(document.activeElement&&document.activeElement.isContentEditable);
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();wrap.hidden?openCmdk():closeCmdk();return;}
    if(e.key==='/'&&!inField&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&wrap.hidden){e.preventDefault();openCmdk();return;}
    if(wrap.hidden){
      if(e.key==='Escape'&&rail&&rail.classList.contains('menu-open')){rail.classList.remove('menu-open');if(mbtn){mbtn.setAttribute('aria-expanded','false');mbtn.textContent='Menu';}}
      return;
    }
    var items=res.querySelectorAll('.cmdk-item');
    if(e.key==='Escape'){e.preventDefault();closeCmdk();}
    else if(e.key==='ArrowDown'&&items.length){e.preventDefault();selIdx=(selIdx+1)%items.length;renderCmdk();}
    else if(e.key==='ArrowUp'&&items.length){e.preventDefault();selIdx=(selIdx-1+items.length)%items.length;renderCmdk();}
    else if(e.key==='Enter'&&items[selIdx]){e.preventDefault();location.href=items[selIdx].getAttribute('href');}
  });
})();</scr` + `ipt>`;
const withQuote = (html) => (loreQuotes.length
  ? html.replace('</footer>', '<div id="lq" style="margin-top:7px"></div></footer>')
    .replace('</body>', QUOTE_SNIPPET + '\n' + SITE_UX_SNIPPET + '\n</body>')
  : html.replace('</body>', SITE_UX_SNIPPET + '\n</body>'));
// site.css is cached by browsers for hours; a content hash in its URL makes
// every change reach visitors on their next page load.
const CSS_VER = require('crypto').createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'site.css'))).digest('hex').slice(0, 10);
const withCssVer = (html) => html.split('href="site.css"').join('href="site.css?v=' + CSS_VER + '"');
const writePage = (file, html) => fs.writeFileSync(file, withCssVer(withQuote(html)), 'utf8');

for (const [file, png] of pendingImages) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
}
fs.writeFileSync(path.join(__dirname, 'search-index.js'), 'window.AGO_SEARCH=' + JSON.stringify(buildSearchIndex(model)) + ';', 'utf8');
console.log(`Search index: ${buildSearchIndex(model).length} entries.`);
writePage(path.join(__dirname, 'index.html'), buildPortalHtml(model));
writePage(OUT_HTML, buildHtml(model));
writePage(OUT_BHTML, buildBuildingsHtml(model));
writePage(OUT_FHTML, buildFactionsHtml(model));
writePage(OUT_CHTML, buildCharactersHtml(model));
console.log(`Characters page: ${model.characters.traits.length} traits, ${model.characters.ancs.length} retinue entries.`);
writePage(OUT_RHTML, buildWorldHtml(model));
console.log(`World page: ${model.world.regions.length} provinces, ${model.world.minors.length} minor settlements, ${model.world.landmarks.length} landmarks.`);
writePage(OUT_AHTML, buildAnnalsHtml(model));
console.log(`Annals page: ${model.annals.events.length} event scrolls, ${model.annals.disasters.length} calamities.`);
writePage(path.join(__dirname, 'mechanics.html'), buildMechanicsHtml(model));
writePage(path.join(__dirname, 'about.html'), buildAboutHtml());
console.log('About page: credits rendered.');
writePage(path.join(__dirname, 'rosters.html'), buildRostersHtml(model));
console.log('Rosters page: role x price matrix over ' + model.units.filter((u) => (u.cost || 0) > 0 && u.category !== 'ship' && !u.shipType).length + ' recruitable land units.');
writePage(path.join(__dirname, 'changes.html'), buildChangesHtml(model));
console.log(model.diff
  ? `Changes page: ${model.diff.changed.length} changed, ${model.diff.added.length} added, ${model.diff.removed.length} removed (${model.diff.from} -> ${model.diff.to}).`
  : 'Changes page: no baseline yet.');
console.log(`Mechanics page: ${model.mechanics.cfg.length} settings, ${model.mechanics.palantir.stones.length} palantiri, ${model.mechanics.ring.stages.length} ring stages.`);

// prune building pictures the model no longer references (default pics are
// now culture-suffixed, orphaning the old unsuffixed exports)
{
  const used = new Set();
  for (const b of model.buildings) {
    for (const l of b.levels) {
      if (l.pic) used.add(path.basename(l.pic));
      for (const p of Object.values(l.pics)) used.add(path.basename(p));
    }
  }
  if (fs.existsSync(OUT_BPICS)) {
    let pruned = 0;
    for (const f of fs.readdirSync(OUT_BPICS)) {
      if (f.endsWith('.png') && !used.has(f)) { fs.unlinkSync(path.join(OUT_BPICS, f)); pruned += 1; }
    }
    if (pruned) console.log(`Pruned ${pruned} unreferenced building pictures.`);
  }
}
console.log(`Factions page: ${model.factionPages.length} playable factions.`);
console.log(`Parsed ${model.units.length} units across ${model.factions.length} sections (${model.eopCount} added from eopData).`);
console.log(`Buildings: ${model.buildings.length} chains (${model.buildings.filter((b) => b.cat === 'Guilds').length} guild chains).`);
console.log(`${model.recruitable} units have building recruitment data; ${model.mercCount} have mercenary pools.`);
if (model.missingNames) console.log(`${model.missingNames} units had no entry in export_units.txt (internal name used).`);
if (model.missingCards) console.log(`${model.missingCards} units had no card image in data/ui/units/mercs.`);
if (model.missingPortraits) console.log(`${model.missingPortraits} units had no portrait in data/ui/unit_info/merc.`);
for (const [dir, label] of [[OUT_PORTRAITS, 'portraits/'], [OUT_CARDS, 'cards/'], [OUT_BPICS, 'buildingpics/'], [OUT_APICS, 'ancpics/']]) {
  if (!fs.existsSync(dir)) continue;
  const pics = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
  const mb = pics.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) / 1048576;
  console.log(`${label}: ${pics.length} PNGs, ${mb.toFixed(1)} MB`);
}
console.log(`Wrote ${OUT_HTML} (${(fs.statSync(OUT_HTML).size / 1024).toFixed(0)} KB)`);
