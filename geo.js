// Location search for Awaaz Setu: finds any named place in Varanasi from what a citizen says.
//
// Data: gazetteer/varanasi.json, ~3,000 named places from OpenStreetMap (temples, ghats, roads,
// galis, colonies, schools, hospitals, shops) each tagged with its area (mohalla), plus PIN-code
// centres. Built by tools/build_gazetteer.py; searching needs no internet.
//
// Matching works across scripts and spellings: Devanagari (and Bengali/Tamil, whose Unicode blocks
// share its layout) is transliterated to Latin letters, then words are compared by sound
// ("hanumaan" = "hanuman", "godowlia" = "gudauliya") with one typo of slack. Rare words count more
// than common ones, so "Sankat Mochan" decides a match and "road" or "mandir" alone does not.
//
// If nothing matches offline, a full address can be looked up online on OpenStreetMap's Nominatim
// (when there is internet; set ONLINE_GEOCODER=0 to turn it off).

const fs = require('node:fs');
const path = require('node:path');

const GAZ_FILE = path.join(__dirname, 'gazetteer', 'varanasi.json');
const ONLINE = process.env.ONLINE_GEOCODER !== '0';
const BBOX = [25.22, 82.88, 25.42, 83.10]; // south, west, north, east

// ---------- transliteration and sound-alike keys ----------
const CONSONANTS = { क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', ऩ: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: 'y', र: 'r', ऱ: 'r', ल: 'l', ळ: 'l', व: 'v', श: 's', ष: 's', स: 's', ह: 'h' };
const VOWELS = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ऑ: 'o', ओ: 'o', औ: 'au', ऎ: 'e', ऒ: 'o' };
const MATRAS = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ॉ': 'o', 'ो': 'o', 'ौ': 'au', 'ॆ': 'e', 'ॊ': 'o' };
// Bengali (U+0980) and Tamil (U+0B80) follow the Devanagari (U+0900) layout, so shift them first.
function toDevanagari(text) {
  return text.replace(/[ঀ-৿஀-௿]/g, ch => {
    const code = ch.charCodeAt(0);
    if (code === 0x0B9A) return 'स'; // Tamil ச is usually said "s" (தசாஸ்வமேத் = Dashashwamedh)
    return String.fromCharCode(code - (code >= 0x0B80 ? 0x280 : 0x80));
  });
}
function transliterate(text) {
  const src = toDevanagari(text.normalize('NFC')).replace(/़/g, '');
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i], next = src[i + 1];
    if (CONSONANTS[ch]) {
      out += CONSONANTS[ch];
      // Inherent 'a' unless a vowel sign or virama follows, or the word ends here (schwa deletion).
      if (!(next in MATRAS) && next !== '्' && next && /[ऀ-ॿ]/.test(next)) out += 'a';
    } else if (VOWELS[ch]) out += VOWELS[ch];
    else if (MATRAS[ch]) out += MATRAS[ch];
    else if (ch === 'ं' || ch === 'ँ') out += 'n';
    else if (ch === 'ः') out += 'h';
    else if (ch === '्') { /* no vowel */ }
    else out += ch;
  }
  return out;
}
// Spelling-independent sound of a romanised word.
function soundKey(word) {
  return word.replace(/w/g, 'v').replace(/ph/g, 'f').replace(/z/g, 'j').replace(/q/g, 'k').replace(/ck/g, 'k')
    .replace(/([bcdgjkpt])h/g, '$1').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/aa/g, 'a')
    .replace(/ou|au/g, 'o').replace(/(.)\1+/g, '$1').replace(/a$/, '');
}
// Consonants only, with voiced/unvoiced pairs folded: Tamil script has no separate letters for
// d/t, g/k, b/p, so "தசாஸ்வமேத்" transliterates as "tasasvamet" for Dashashwamedh.
const skeleton = word => soundKey(word).replace(/[aeiouyh]/g, '').replace(/d/g, 't').replace(/g/g, 'k').replace(/b/g, 'p').replace(/j/g, 'c').replace(/(.)\1+/g, '$1');
function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const up = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)); diag = up; }
  }
  return row[b.length];
}

// Words that never identify a place: grammar, "near/opposite", and complaint words.
const STOP = new Set(('ke ki ka ko me men mein main pe par pas paas saamne samne same piche peeche pichhe bagal bagl najdik nazdik '
  + 'near nearby opposite behind beside next to the a an at in on of is are was there here my our your area side wala wali wale '
  + 'se tak aur and hai hain ho tha thi ek bahut bada badi problem complaint please ji bhai bhaiya mera meri hamara hamare humare '
  + 'yaha yahan vaha wahan jo jaha jahan ghar ke-paas location place address pura pass road-side hua hui gaya gayi raha rahi '
  + 'it its this that from with for by street gali-me nahi nahin kuch koi sab log '
  + 'varanasi banaras benares benaras kashi city up uttar pradesh india big small large huge lot lots very '
  + 'landmark nearby nothing no yes ok okay not sure know dont street my pin code number aruke arukil arugil kache kachhe '
  + 'could would should each every about which some any also just only').split(' ').map(soundKey));
// Common place words: they help a match but can't make one on their own.
const GENERIC = new Set(('mandir temple ghat road rd marg gali lane chauraha chowk crossing colony nagar school hospital station '
  + 'gate park bazar bazaar market mohalla pul bridge kund thana police chowki sadak path vihar puri pur ganj tola kunj '
  + 'enclave society apartment hotel shop store clinic college university office bank primary health centre center').split(' ').map(soundKey));

// Marathi glues "near/in" onto the word: "गेटजवळ" = "gate" + "near". Split those endings off.
const SUFFIXES = ['javal', 'javl', 'madhe', 'madhye', 'madhy', 'samor', 'mage'];
function tokens(text) {
  return transliterate(String(text || '').toLowerCase())
    // Bare numbers ("2", house numbers) aren't place names; PIN codes are handled by pincode().
    .split(/[^a-z0-9]+/).filter(w => w.length > 1 && !/^\d+$/.test(w))
    .flatMap(w => { const suffix = SUFFIXES.find(x => w.length > x.length + 2 && w.endsWith(x)); return suffix ? [w.slice(0, -suffix.length)] : [w]; })
    .map(soundKey).filter(Boolean);
}
// Everyday words from the conversation ("aap", "kaun", "yes") are never place names.
function addStopWords(list) { for (const w of list) for (const t of tokens(w)) if (!GENERIC.has(t)) STOP.add(t); }

// ---------- index ----------
const gaz = fs.existsSync(GAZ_FILE) ? JSON.parse(fs.readFileSync(GAZ_FILE, 'utf8')) : { places: [], pincodes: {} };
let places = [], docFreq = new Map(), byKey = new Map(), bySkeleton = new Map(), allKeys = [], areas = [];
const idf = t => Math.log((places.length + 1) / ((docFreq.get(t) || 0) + 1)) * (GENERIC.has(t) ? 0.35 : 1);
function buildIndex(raw) {
  places = raw.map((p, id) => ({
    id, name: p.n, area: p.ar || null, lat: p.lat, lng: p.lng, kind: p.k, curated: Boolean(p.w),
    variants: [p.n, ...(p.a || [])].map(v => tokens(v).filter(t => !STOP.has(t))).filter(v => v.length)
  }));
  docFreq = new Map(); byKey = new Map(); bySkeleton = new Map();
  for (const p of places) for (const t of new Set(p.variants.flat())) {
    docFreq.set(t, (docFreq.get(t) || 0) + 1);
    if (!byKey.has(t)) byKey.set(t, new Set()); byKey.get(t).add(p.id);
    const s = skeleton(t); if (s.length >= 3) { if (!bySkeleton.has(s)) bySkeleton.set(s, new Set()); bySkeleton.get(s).add(p.id); }
  }
  allKeys = [...byKey.keys()];
  areas = places.filter(p => p.kind === 'area');
}
buildIndex(gaz.places);
// The app adds its own well-known landmarks (with the spellings residents use) and its complaint
// words, which must never be read as place names ("pothole" is not "Patel Road").
function configure({ extraPlaces = [], stopWords = [] } = {}) {
  for (const w of stopWords) for (const t of tokens(w)) if (!GENERIC.has(t)) STOP.add(t);
  const extra = extraPlaces.map(p => ({ ...p, ar: p.ar || nearestAreaName(p.lat, p.lng), w: 1 }));
  buildIndex(gaz.places.concat(extra));
}
function nearestAreaName(lat, lng) {
  const here = { lat, lng };
  return areas.reduce((best, p) => { const d = metres(here, p); return d < best.d ? { p, d } : best; }, { p: null, d: 3000 }).p?.name || null;
}

function metres(a, b) {
  const x = (b.lng - a.lng) * Math.PI / 180 * Math.cos((a.lat + b.lat) * Math.PI / 360);
  const y = (b.lat - a.lat) * Math.PI / 180;
  return 6371000 * Math.hypot(x, y);
}

// How well a query word matches a name word: same sound 1, same consonants 0.8, one typo 0.7.
function wordMatch(q, n) {
  if (q === n) return 1;
  if (q.length >= 4 && skeleton(q).length >= 3 && skeleton(q) === skeleton(n)) return 0.8;
  if (q.length >= 5 && n.length >= 5 && editDistance(q, n) === 1) return 0.7;
  return 0;
}

// ---------- search ----------
// Returns places ranked by how much of their name the citizen said. `near` restricts to a radius.
function search(text, { near = null, radius = 2000, kinds = null, limit = 6 } = {}) {
  const q = [...new Set(tokens(text).filter(t => !STOP.has(t)))];
  if (!q.length) return [];
  const candidates = new Set();
  for (const t of q) {
    for (const id of byKey.get(t) || []) candidates.add(id);
    for (const id of bySkeleton.get(skeleton(t)) || []) candidates.add(id);
    if (t.length >= 5) for (const k of allKeys) if (Math.abs(k.length - t.length) <= 1 && k[0] === t[0] && editDistance(k, t) === 1) for (const id of byKey.get(k)) candidates.add(id);
  }
  const results = [];
  for (const id of candidates) {
    const p = places[id];
    if (kinds && !kinds.includes(p.kind)) continue;
    if (near && metres(near, p) > radius) continue;
    let best = 0, matchedWords = 0;
    for (const v of p.variants) {
      const total = v.reduce((n, t) => n + idf(t), 0);
      let got = 0, distinctive = false, count = 0;
      for (const t of v) {
        const m = Math.max(0, ...q.map(x => wordMatch(x, t)));
        if (m) { got += m * idf(t); count++; if (!GENERIC.has(t)) distinctive = true; }
      }
      // Most of the name must be said, including at least one distinctive word.
      const coverage = total ? got / total : 0;
      if (distinctive && (coverage > best || (coverage === best && count > matchedWords))) { best = coverage; matchedWords = count; }
    }
    if (best < 0.6) continue;
    // More of the citizen's words matched = more specific ("BHU gate" beats "BHU").
    const score = best + Math.min(matchedWords - 1, 3) * 0.06 + (p.curated ? 0.15 : 0) + (['area', 'ghat', 'temple', 'landmark', 'station'].includes(p.kind) ? 0.03 : 0) - (near ? metres(near, p) / radius * 0.1 : 0);
    results.push({ ...publicPlace(p), score: Math.round(score * 1000) / 1000 });
  }
  results.sort((a, b) => b.score - a.score);
  // One result per name + area (a long road appears once per area it passes).
  const seen = new Set();
  return results.filter(r => { const k = `${r.name.toLowerCase()}|${r.area}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
}

function publicPlace(p) { return { name: p.name, area: p.area, lat: p.lat, lng: p.lng, kind: p.kind, curated: p.curated }; }

function pincode(text) {
  const pin = String(text).match(/\b(22[01]\d{3})\b/)?.[1];
  const hit = pin && gaz.pincodes[pin];
  return hit ? { name: `PIN ${pin}`, area: hit.area, lat: hit.lat, lng: hit.lng, kind: 'pincode', pin } : null;
}

// The nearest named place and area to a point (for a shared GPS location or a pin on the map).
function nearest(lat, lng) {
  const here = { lat, lng };
  const landmark = places.filter(p => p.kind !== 'road' && p.kind !== 'area').reduce((best, p) => { const d = metres(here, p); return d < best.d ? { p, d } : best; }, { p: null, d: 250 });
  const road = places.filter(p => p.kind === 'road').reduce((best, p) => { const d = metres(here, p); return d < best.d ? { p, d } : best; }, { p: null, d: 150 });
  const area = areas.reduce((best, p) => { const d = metres(here, p); return d < best.d ? { p, d } : best; }, { p: null, d: 3000 });
  return { landmark: landmark.p && publicPlace(landmark.p), road: road.p && publicPlace(road.p), area: area.p?.name || null };
}

// Online fallback for full addresses: OpenStreetMap Nominatim, limited to Varanasi, 1 request/s.
const onlineCache = new Map();
let lastOnline = 0;
async function searchOnline(text) {
  if (!ONLINE) return [];
  const query = String(text).trim().slice(0, 200);
  if (onlineCache.has(query)) return onlineCache.get(query);
  const wait = 1100 - (Date.now() - lastOnline);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastOnline = Date.now();
  try {
    const url = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: `${query}, Varanasi`, format: 'json', limit: '3', countrycodes: 'in', viewbox: `${BBOX[1]},${BBOX[2]},${BBOX[3]},${BBOX[0]}`, bounded: '1' })}`;
    const response = await fetch(url, { headers: { 'User-Agent': 'AwaazSetu-prototype/1.0 (civic complaint demo)' }, signal: AbortSignal.timeout(4000) });
    const hits = response.ok ? await response.json() : [];
    const results = hits.map(h => {
      const lat = Number(h.lat), lng = Number(h.lon);
      return { name: String(h.display_name).split(',')[0], area: nearest(lat, lng).area, lat, lng, kind: 'address', curated: false, online: true };
    });
    onlineCache.set(query, results);
    return results;
  } catch {
    return [];
  }
}

const areaByName = name => areas.find(a => a.name === name) || null;
// "Temple" or "ghat" without a name: there are hundreds, so the agent asks which one.
const genericPlaceWord = text => tokens(text).some(t => GENERIC.has(t));
// Only generic words ("temple ghat"): nothing to look up, ask which one instead.
const onlyGeneric = text => { const t = tokens(text).filter(x => !STOP.has(x)); return t.length > 0 && t.every(x => GENERIC.has(x)); };
// Enough real words to be worth an online address lookup (not just "haan" or "pata nahi").
const meaningful = text => tokens(text).filter(t => !STOP.has(t) && t.length >= 3).length >= 1;

module.exports = { configure, addStopWords, search, searchOnline, pincode, nearest, metres, areaByName, genericPlaceWord, onlyGeneric, meaningful, transliterate, tokens, get count() { return places.length; }, get areaCount() { return areas.length; } };
