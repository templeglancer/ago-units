// Stops build.js from publishing a modded install by accident. The reference
// is the site itself: the pages already in this folder say what was published
// last. Self-check:  node guard.js
const fs = require('fs');
const path = require('path');

// Across mod versions the counts drift a little; more than this needs a look.
const TOLERANCE = 0.1;

const SOURCES = {
  units: ['units.html', 'UNITS'],
  buildings: ['buildings.html', 'BLD'],
  factions: ['factions.html', 'FAC'],
  traits: ['characters.html', 'TR'],
  retinue: ['characters.html', 'AN'],
  heroes: ['characters.html', 'HE'],
  provinces: ['regions.html', 'REG'],
  events: ['annals.html', 'EV'],
};

function embedded(dir, file, name) {
  const m = fs.readFileSync(path.join(dir, file), 'utf8').match(new RegExp('^const ' + name + ' = (.*);\\r?$', 'm'));
  if (!m) throw new Error(`${file} has no "const ${name}" line`);
  return JSON.parse(m[1]);
}

// Quests are listed inside the faction entries.
const questCount = (factionPages) => factionPages.reduce((n, f) => n + f.quests.length, 0);

// { version, units, counts } of the pages in dir; throws if they can't be read.
function readPublished(dir) {
  const counts = {};
  for (const [k, [file, name]] of Object.entries(SOURCES)) counts[k] = embedded(dir, file, name).length;
  counts.quests = questCount(embedded(dir, 'factions.html', 'FAC'));
  return { version: embedded(dir, 'units.html', 'PATCH').to, units: embedded(dir, 'units.html', 'UNITS'), counts };
}

// Reasons not to publish `cur` ({ version, counts }) over `pub`; empty = fine.
// unitDiff is build.js's diffModel() from the published units to the current.
// The same mod version must give the same data, so there any difference counts.
function dataProblems(pub, cur, unitDiff) {
  const same = pub.version === cur.version;
  const out = [];
  for (const [k, was] of Object.entries(pub.counts)) {
    const now = cur.counts[k];
    if (same ? now !== was : Math.abs(now - was) > was * TOLERANCE) out.push(`${k}: ${was} published, ${now} now`);
  }
  if (same) {
    const list = (us) => us.slice(0, 5).map((u) => u.name).join(', ') + (us.length > 5 ? ', ...' : '');
    for (const k of ['changed', 'added', 'removed']) {
      if (unitDiff[k].length) out.push(`${unitDiff[k].length} units ${k} without a new mod version: ${list(unitDiff[k])}`);
    }
  }
  return out;
}

module.exports = { readPublished, dataProblems, questCount };

if (require.main === module) {
  const assert = require('assert');
  const none = { changed: [], added: [], removed: [] };
  const pub = { version: '1', counts: { units: 100, traits: 500 } };
  const run = (version, units, traits, diff = none) => dataProblems(pub, { version, counts: { units, traits } }, diff).length;
  assert.equal(run('1', 100, 500), 0);
  assert.equal(run('1', 101, 500), 1); // same version: exact
  assert.equal(run('1', 100, 500, { ...none, changed: [{ name: 'x' }] }), 1); // edited stats
  assert.equal(run('2', 110, 500, { ...none, changed: [{ name: 'x' }] }), 0); // new version: small drift is normal
  assert.equal(run('2', 111, 500), 1);
  assert.equal(run('2', 100, 0), 1); // a file that parsed to nothing
  const site = readPublished(__dirname);
  assert.equal(site.counts.factions, 26);
  assert(Object.values(site.counts).every((n) => n > 0));
  console.log('guard self-check ok');
}
