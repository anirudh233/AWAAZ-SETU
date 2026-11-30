const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const createAgent = require('./agent');
const geo = require('./geo');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
// Small multilingual understanding model (multilingual-e5-small, in the local-models container). It decides the
// category when no keyword matches, screens out non-complaints, and backs up yes/no detection.
const NLU_URL = String(process.env.NLU_URL || '').replace(/\/$/, '');
const NLU_TIMEOUT_MS = Number(process.env.NLU_TIMEOUT_MS || 3000);
// Accept the model's label only when it is close enough to its examples and clearly ahead of the
// runner-up. e5-small scores sit close together (0.8-0.95), so a 0.01 lead is meaningful: on 57
// held-out sentences, 26 of its 32 guesses above that margin were right. See README.
const NLU_MIN_SCORE = Number(process.env.NLU_MIN_SCORE || 0.7);
const NLU_MIN_MARGIN = Number(process.env.NLU_MIN_MARGIN || 0.01);
// Open-source speech-to-text service (stt/, Whisper via faster-whisper). Empty = browser speech only.
const STT_URL = String(process.env.STT_URL || '').replace(/\/$/, '');
const STT_TIMEOUT_MS = Number(process.env.STT_TIMEOUT_MS || 90000);
// Spoken-language detection (the same stt/ service running only a small language-ID model).
const LID_URL = String(process.env.LID_URL || '').replace(/\/$/, '');
const LID_TIMEOUT_MS = Number(process.env.LID_TIMEOUT_MS || 10000);
const AGENT_LANGUAGES = 'hi,en,ta,bn,mr';
// The agent's voice (Piper, in the local-models container). Empty = the browser's own voices.
const TTS_URL = String(process.env.TTS_URL || '').replace(/\/$/, '');
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const now = () => new Date().toISOString();

// Live updates: every save bumps `version` and pushes it to open pages over Server-Sent Events,
// so the officer desk updates the moment data changes instead of on a polling timer.
// `bootId` lets pages notice a server restart, when `version` starts again from 0.
const bootId = Date.now().toString(36);
let version = 0;
const liveClients = new Set();
function broadcastUpdate() { for (const client of liveClients) client.write(`event: update\ndata: ${version}\n\n`); }
setInterval(() => { for (const client of liveClients) client.write(': keep-alive\n\n'); }, 25000).unref();

// Aliases are matched as whole words (see hasTerm), so 'assi' no longer matches 'passing'.
// Coordinates come from OpenStreetMap (Nominatim / Overpass, checked 29 Nov 2026). "Hanuman Mandir" is
// Sankat Mochan, the best-known Hanuman temple in Varanasi. OSM has no named Lanka junction, so Lanka
// Crossing is placed at the road junction just outside BHU's Main (Lanka) Gate.
const landmarks = [
  { name: 'Hanuman Mandir', aliases: ['hanuman mandir', 'hanuman temple', 'hanumn mandr', 'हनुमान मंदिर', 'sankat mochan', 'संकट मोचन'], ward: 'Bhelupur', lat: 25.28213, lng: 82.99998 },
  { name: 'Assi Ghat', aliases: ['assi', 'assi ghat', 'अस्सी घाट', 'अस्सी', 'असी घाट', 'அஸ்ஸி*'], ward: 'Bhelupur', lat: 25.28904, lng: 83.00697 },
  { name: 'Lanka Crossing', aliases: ['lanka', 'lanka crossing', 'लंका', 'லங்கா*', 'লঙ্কা ক্রসিং*'], ward: 'Bhelupur', lat: 25.27860, lng: 83.00230 },
  { name: 'Godowlia Crossing', aliases: ['godowlia', 'godolia', 'गोदौलिया*', 'गोदोलिया*'], ward: 'Dashashwamedh', lat: 25.30924, lng: 83.00684 },
  { name: 'BHU Gate', aliases: ['bhu', 'bhu gate', 'बीएचयू', 'बीएच्यू', 'lanka gate', 'main gate'], ward: 'Nagwa', lat: 25.27755, lng: 83.00218 }
];

const departments = {
  pothole: ['Public Works', 'Road Inspector', 2], water: ['Water Works', 'Water Engineer', 1],
  garbage: ['Sanitation', 'Sanitation Supervisor', 1], streetlight: ['Electricity', 'Electrical Inspector', 3],
  power: ['Electricity', 'Electrical Inspector', 1], drain: ['Drainage', 'Drainage Inspector', 2],
  ration: ['Social Welfare', 'Welfare Officer', 7], other: ['Municipal Helpdesk', 'Ward Officer', 5]
};

function seed() {
  const created = now();
  const samples = [
    ['AS-1001', 'pothole', 'Large pothole outside Hanuman Mandir; a cyclist was injured', 'Hanuman Mandir', 49, true, 'High'],
    ['AS-1002', 'garbage', 'Garbage has not been collected near Assi Ghat', 'Assi Ghat', 12, false, 'High'],
    ['AS-1003', 'streetlight', 'Streetlight is not working at Lanka Crossing', 'Lanka Crossing', 4, false, 'Normal'],
    ['AS-1004', 'water', 'Water supply is leaking near BHU Gate', 'BHU Gate', 8, false, 'Normal']
  ];
  return {
    landmarks,
    tickets: samples.map(([id, category, description, landmark, count, injury, priority], i) => {
      const place = landmarks.find(x => x.name === landmark);
      const dept = departments[category];
      const reporters = Array.from({ length: count }, (_, n) => ({ id: `${id}-R${n + 1}`, name: n === 0 ? 'Demo resident' : `Resident ${n + 1}`, language: n % 2 ? 'hi' : 'en', transcript: n === 0 ? description : 'Similar issue reported by resident', createdAt: created }));
      return { id, category, description, landmark, ward: place.ward, lat: place.lat, lng: place.lng, locationPrecision: 'exact', locationSource: 'gazetteer', reporters, injury, priority, status: i === 0 ? 'Assigned' : 'New', department: dept[0], officer: dept[1], deadline: new Date(Date.now() + dept[2] * 86400000).toISOString(), createdAt: created, history: [{ event: 'Ticket created from demo data', actor: 'System', at: created }], emergency: false };
    }), calls: [], sequence: 1005
  };
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) saveDb(seed());
  try {
    const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const maxId = (loaded.tickets || []).reduce((max, ticket) => Math.max(max, Number(String(ticket.id).match(/^AS-(\d+)$/)?.[1] || 0)), 1004);
    loaded.sequence = Math.max(Number(loaded.sequence) || 1005, maxId + 1, 1005);
    // Tickets saved before the landmark coordinates were corrected keep old positions; refresh the
    // position and ward of every ticket tied to a known landmark from the current table.
    for (const ticket of loaded.tickets || []) {
      const place = landmarks.find(l => l.name === ticket.landmark);
      if (place) Object.assign(ticket, { lat: place.lat, lng: place.lng, ward: place.ward });
      // Older tickets without a location sat at a placeholder point; mark them unlocated so they
      // aren't drawn on the map or grouped by distance.
      if (!ticket.locationPrecision) Object.assign(ticket, ticket.landmark === 'Location needs review' ? { lat: null, lng: null, locationPrecision: 'none' } : { locationPrecision: 'exact' });
    }
    return loaded;
  } catch { const fresh = seed(); saveDb(fresh); return fresh; }
}
function saveDb(db) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); version++; broadcastUpdate(); }
let db = loadDb();

function nextTicketId() {
  const existing = new Set(db.tickets.map(ticket => ticket.id));
  const maxId = db.tickets.reduce((max, ticket) => Math.max(max, Number(String(ticket.id).match(/^AS-(\d+)$/)?.[1] || 0)), 1004);
  let sequence = Math.max(Number(db.sequence) || 1005, maxId + 1, 1005);
  while (existing.has(`AS-${sequence}`)) sequence++;
  db.sequence = sequence + 1;
  return `AS-${sequence}`;
}

function cleanText(text) { return String(text || '').toLowerCase().normalize('NFKC').replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim(); }

// Split into words in any script: letters, combining marks (Indic vowel signs) and digits.
// Speech recognition spells the same Hindi word several ways (गड्ढा, गढ्ढा, गड़ा, गढ़ा, गड्डा). Fold
// these variants together on both the text and the keywords: drop the nukta dot (ड़ → ड), treat
// ढ as ड, and collapse doubled consonants (ड्ड → ड). All five spellings above become 'गडा'.
// Whisper also writes the doubled consonant without the virama (गढढ़ा), so collapse plain doubles too.
function foldDevanagari(text) { return text.replace(/़/g, '').replace(/ढ/g, 'ड').replace(/([क-ह])्\1/g, '$1').replace(/([क-ह])\1/g, '$1'); }
function tokenize(text) { return foldDevanagari(cleanText(text)).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean); }

// A term matches whole words, so 'aag' (fire) no longer matches 'aage' (ahead) and 'nal' (tap)
// no longer matches 'national'. A trailing '*' matches word prefixes, which suits suffix-heavy
// languages such as Tamil, Bengali and Marathi ('गटार*' matches 'गटारातून'). Multi-word terms
// must appear as consecutive words.
function hasTerm(tokens, term) {
  const prefix = term.endsWith('*');
  const parts = tokenize(prefix ? term.slice(0, -1) : term);
  if (!parts.length) return false;
  for (let i = 0; i + parts.length <= tokens.length; i++) {
    const matched = parts.every((part, j) => (prefix && j === parts.length - 1) ? tokens[i + j].startsWith(part) : tokens[i + j] === part);
    if (matched) return true;
  }
  return false;
}
function matchesAny(text, terms) { const tokens = tokenize(text); return terms.some(term => hasTerm(tokens, term)); }

// Besides standard spellings, the lists include spellings Whisper speech recognition actually
// produces for these words (e.g. 'गर्धा' for 'गड्ढा', 'कच्रा' for 'कचरा'), measured on test recordings.
const categoryTerms = [
  ['pothole', ['गड्ढों', 'गर्धा', 'pothole*', 'gaddha', 'gaddhe', 'gadda', 'gadde', 'khadda', 'khadde', 'hole', 'holes', 'road toot*', 'road broken', 'broken road', 'sadak toot*', 'tooti sadak', 'गड्ढा', 'गड्ढे', 'गड्डा', 'खड्डा', 'खड्डे', 'खड्ड्या*', 'सड़क टूट*', 'टूटी सड़क', 'குழி*', 'பள்ளம்*', 'গর্ত*']],
  ['water', ['water', 'paani', 'pani', 'पानी', 'nal', 'नल', 'tap', 'leak*', 'pipeline*', 'tanker', 'जल', 'पाणी*', 'தண்ணீர்*', 'குடிநீர்*', 'জল*', 'পানি*']],
  ['garbage', ['garbage', 'kachra', 'kachara', 'kooda', 'kuda', 'कचरा', 'कूड़ा', 'कच्रा', 'कचऱ्या*', 'rubbish', 'trash', 'waste', 'dump*', 'safai', 'सफाई', 'குப்பை*', 'ময়লা*', 'আবর্জনা*']],
  ['streetlight', ['streetlight*', 'street light*', 'lamp*', 'street bulb', 'light pole', 'khamba', 'batti', 'बत्ती', 'स्ट्रीट लाइट', 'स्ट्रीटलाइट*', 'सट्रीट लाइट*', 'स्टीट लाइट*', 'पथदिवा*', 'पथदिवे', 'தெரு விளக்கு*', 'விளக்கு*', 'রাস্তার আলো', 'বাতি*']],
  ['power', ['power cut', 'power', 'electricity', 'bijli', 'बिजली', 'current nahi', 'light nahi', 'outage', 'blackout', 'transformer*', 'वीज*', 'மின்சாரம்*', 'மின்வெட்டு*', 'বিদ্যুৎ*', 'কারেন্ট*', 'লোডশেডিং*']],
  ['drain', ['drain*', 'naali', 'nali', 'naala', 'nala', 'nullah', 'नाली', 'नाला', 'sewer*', 'sewage', 'gutter*', 'waterlog*', 'गटार*', 'கால்வாய்*', 'சாக்கடை*', 'নর্দমা*', 'ড্রেন*']],
  ['ration', ['ration', 'pension', 'राशन', 'पेंशन', 'रेशन*', 'पेन्शन*', 'ரேஷன்*', 'ஓய்வூதியம்*', 'রেশন*', 'পেনশন*', 'gehun', 'gehu', 'chawal', 'anaaj', 'kotedar', 'quota', 'गेहूं', 'गेहूँ', 'चावल', 'अनाज', 'कोटेदार']]
];
// What browser speech recognition actually writes for these words ("I have a portal" = pothole).
// Matched like keywords; the read-back step lets the citizen correct a wrong guess.
const misheardTerms = {
  pothole: ['road is broken', 'road is damaged', 'road damaged', 'damaged road', 'road kharab', 'sadak kharab', 'kharab sadak', 'road toota', 'sadak tooti', 'सड़क खराब', 'portal', 'portals', 'pot hole', 'pot holes', 'part hole', 'photo hole', 'bothole', 'pothold*', 'potol', 'पोर्टल', 'पॉटहोल'],
  garbage: ['garbish', 'garbej', 'kachda', 'कचड़ा'],
  streetlight: ['street lite', 'streetlite', 'stree light', 'street lamp'],
  power: ['powercut', 'bijlee', 'bijili', 'light chali', 'light gayi', 'light nahin'],
  drain: ['drane', 'drainage', 'gutter', 'naale'],
  water: ['paanee', 'panee', 'pipe leak*'],
  ration: ['rashan', 'raashan', 'pention']
};
for (const entry of categoryTerms) entry[1].push(...(misheardTerms[entry[0]] || []));
const emergencyTerms = ['fire', 'aag', 'आग', 'live wire', 'current laga', 'current lag*', 'taar gir*', 'तार गिर*', 'short circuit', 'spark*', 'gas leak*', 'accident*', 'emergency', '112'];
const injuryTerms = ['hurt', 'injur*', 'chot', 'chot lagi', 'gir gaya', 'gir gayi', 'gir gaye', 'gir pada', 'ghayal', 'zakhmi', 'khoon', 'bleeding', 'fracture*', 'घायल', 'चोट', 'खून', 'गिर गया', 'गिर गई', 'गिर गए', 'जखमी*', 'காயம்*', 'আহত*'];

// Every category the text mentions, best first. Score by total matched term length so a specific
// term ('naala', drain) beats a shorter one. Water is often a symptom of another issue ('gaddhe
// mein paani', 'drain blocked, water on the road'), so it is down-weighted.
// If nothing matches exactly, long Latin-script words get one typo of slack ('garbge', 'electricty').
const fuzzyKeywords = categoryTerms.flatMap(([category, terms]) => terms.filter(t => /^[a-z]{6,}$/.test(t)).map(word => ({ category, word })));
function classifyAll(text) {
  const tokens = tokenize(text);
  let hits = categoryTerms
    .map(([category, terms]) => ({ category, score: terms.filter(term => hasTerm(tokens, term)).reduce((n, term) => n + term.length, 0) * (category === 'water' ? 0.6 : 1) }))
    .filter(hit => hit.score > 0);
  if (!hits.length) {
    const fuzzy = new Map();
    for (const token of tokens) {
      if (!/^[a-z]{6,}$/.test(token)) continue;
      for (const { category, word } of fuzzyKeywords) if (editDistance(token, word) === 1) fuzzy.set(category, (fuzzy.get(category) || 0) + word.length);
    }
    hits = [...fuzzy].map(([category, score]) => ({ category, score }));
  }
  return hits.sort((a, b) => b.score - a.score);
}
function classify(text) { return classifyAll(text)[0]?.category || 'other'; }

// Status checks for the optional services. When a service isn't running, Docker's DNS can stall
// for seconds on its name (and hold up lookups for the others), so a failed check is remembered
// for a minute and not retried on every request or conversation turn.
const unreachableUntil = new Map();
async function probe(url, timeoutMs, options = {}) {
  const host = new URL(url).host;
  if ((unreachableUntil.get(host) || 0) > Date.now()) throw new Error(`${host} recently unreachable`);
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    unreachableUntil.set(host, Date.now() + 60000);
    throw error;
  }
}

async function nluClassify(text, labelset = 'category') {
  if (!NLU_URL) return null;
  try {
    const response = await probe(`${NLU_URL}/classify`, NLU_TIMEOUT_MS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, labelset }) });
    return response.ok ? await response.json() : null; // 503 while the model is still loading
  } catch {
    return null;
  }
}
const nluConfident = result => result && result.score >= NLU_MIN_SCORE && result.margin >= NLU_MIN_MARGIN;

// The voice agent asks the model only when keywords found no category. 'other' is a real civic
// problem without a specific department (stray dogs, a fallen tree); 'not_complaint' is chit-chat.
async function nluCategory(text) {
  const result = await nluClassify(text, 'category');
  return nluConfident(result) && result.label !== 'not_complaint' ? result.label : null;
}
// Backs up the yes/no word lists for answers such as "you got it right" or "kisi ko kuch nahi hua".
async function nluYesNo(text) {
  const result = await nluClassify(text, 'yesno');
  return result && result.score >= 0.7 && result.margin >= 0.02 ? result.label : null; // 10/10 on held-out answers
}

// Screening for the form API: a keyword match is precise and decides; otherwise the model decides
// whether the text is a civic complaint at all, so greetings and gibberish don't become tickets.
async function validateComplaint(description) {
  const keywordCategory = classify(description);
  if (keywordCategory !== 'other') return { valid: true, category: keywordCategory, method: 'keywords' };
  const result = await nluClassify(description, 'category');
  if (result) {
    const valid = nluConfident(result) && result.label !== 'not_complaint';
    return { valid, category: valid ? result.label : 'other', method: 'e5-small' };
  }
  return { valid: false, category: 'other', method: 'keyword-fallback' };
}

async function getUnderstandingStatus() {
  if (!NLU_URL) return 'off; keyword rules active';
  try {
    const data = await (await probe(`${NLU_URL}/health`, 3000)).json();
    if (data.nlu_status === 'ready') return `${data.nlu_model} ready`;
    if (data.nlu_status === 'error') return `${data.nlu_model} failed to load; keyword rules active`;
    return `${data.nlu_model || 'model'} loading; keyword rules active`;
  } catch {
    return 'off; keyword rules active';
  }
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}
function urgency(text) { return matchesAny(text, emergencyTerms); }
function priorityFor(ticket) {
  const n = ticket.reporters.length;
  return ticket.emergency || (ticket.injury && n >= 20) ? 'Critical' : (ticket.injury || n >= 10) ? 'High' : 'Normal';
}
function addHistory(ticket, event, actor = 'System') { ticket.history.push({ event, actor, at: now() }); }
function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(body)); }
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    // On overflow, stop keeping data but let the upload drain, so the 413 reply reaches the client.
    req.on('data', chunk => { size += chunk.length; if (size > limit) { chunks.length = 0; reject(Object.assign(new Error('Recording is too long. Please keep it under a minute.'), { status: 413 })); } else chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function getSpeechStatus() {
  if (!STT_URL) return { ready: false, label: 'browser speech only' };
  try {
    const response = await probe(`${STT_URL}/health`, 1500);
    const data = await response.json();
    if (data.status === 'ready') return { ready: true, label: `${data.model} ready` };
    if (data.status === 'error') return { ready: false, label: `${data.model} failed to load; browser speech active` };
    return { ready: false, label: `${data.model} loading (first start downloads it); browser speech active` };
  } catch {
    return { ready: false, label: 'off; browser speech active' };
  }
}
async function getLanguageIdStatus() {
  if (!LID_URL) return { ready: false, label: 'off' };
  try {
    const response = await probe(`${LID_URL}/health`, 3000);
    const data = await response.json();
    if (data.lid_status === 'ready') return { ready: true, label: `whisper ${data.lid_model} ready`, tts: data.tts || {} };
    return { ready: false, label: `whisper ${data.lid_model} ${data.lid_status === 'error' ? 'failed to load' : 'loading'}`, tts: data.tts || {} };
  } catch {
    return { ready: false, label: 'off' };
  }
}
function readBody(req) { return new Promise((resolve, reject) => { let raw = ''; req.on('data', chunk => { raw += chunk; if (raw.length > 1e6) reject(new Error('Request too large')); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('Invalid JSON')); } }); req.on('error', reject); }); }
// ---------- Following up: calls to residents ----------
// Every status change calls the residents who reported, in their own language. Residents who
// reported through the voice agent get a "ringing" call that their screen answers (yes/no by
// voice for verification and appeals). Seeded demo residents get one summary log line.
const CALL_SCRIPT = { Assigned: 'callAssigned', 'In progress': 'callInProgress', Resolved: 'callVerify', Reopened: 'callReopened', Escalated: 'callEscalated', Closed: 'callClosed', appeal: 'callAppealOffer' };
const CALL_KIND = { Resolved: 'verify', appeal: 'appeal' };
let callSeq = 0;
const callId = () => `CALL-${Date.now().toString(36)}-${(callSeq++).toString(36)}`;
function callResidents(ticket, reason) {
  const key = CALL_SCRIPT[reason];
  if (!key) return;
  const kind = CALL_KIND[reason] || 'update';
  // A newer call replaces any still-unanswered one for the same ticket.
  for (const c of db.calls) if (c.ticketId === ticket.id && c.status === 'ringing') Object.assign(c, { status: 'superseded', result: 'Replaced by a newer update' });
  const voice = ticket.reporters.filter(r => r.channel === 'voice');
  for (const r of voice) {
    db.calls.unshift({ id: callId(), ticketId: ticket.id, reporterId: r.id, direction: 'outbound', kind, reason, language: r.language, script: agent.scriptFor(ticket, key, r.language), status: 'ringing', result: 'Ringing', reply: '', at: now() });
  }
  const others = ticket.reporters.length - voice.length;
  if (others > 0) {
    const langs = [...new Set(ticket.reporters.filter(r => r.channel !== 'voice').map(r => r.language))];
    db.calls.unshift({ id: callId(), ticketId: ticket.id, direction: 'outbound', kind, reason, language: langs.join('/'), script: agent.scriptFor(ticket, key, 'en'), status: 'sent', result: `Automated voice call to ${others} resident${others > 1 ? 's' : ''} (${langs.join(', ')})`, reply: '', at: now() });
  }
  db.calls = db.calls.slice(0, 300);
}
// Escalate with the citizen's spoken consent, and keep it as evidence in the appeal letter.
function fileAppeal(ticket, consentText, language) {
  ticket.status = 'Escalated';
  ticket.appealConsent = { text: consentText, language, at: now() };
  addHistory(ticket, `Appeal filed with the resident's consent by voice: "${String(consentText).slice(0, 120)}"`, 'Citizen');
  ticket.appealLetter = draftAppeal(ticket);
  callResidents(ticket, 'Escalated');
  saveDb(db);
  return ticket;
}
// Deadlines: an open ticket past its deadline gets one appeal-offer call to its residents.
const OPEN_STATUSES = ['New', 'Assigned', 'In progress', 'Reopened'];
function checkDeadlines() {
  let changed = false;
  for (const t of db.tickets) {
    if (!OPEN_STATUSES.includes(t.status) || t.appealOffered || new Date(t.deadline) > Date.now()) continue;
    t.appealOffered = true; changed = true;
    addHistory(t, 'Deadline missed: residents called and offered an appeal', 'System');
    callResidents(t, 'appeal');
  }
  if (changed) saveDb(db);
}
setInterval(checkDeadlines, 10000).unref();
// Files a report: joins an open ticket for the same problem at the same landmark, or opens a new
// one routed to the right department with a deadline. Used by the form API and the voice agent.
// Reports of the same problem within this distance are one issue (water and power cuts affect a
// wider area). Area-only locations are too rough to group: they stay separate for the officer.
const GROUP_RADIUS_M = { water: 300, power: 300 };
const precise = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && !['area', 'none'].includes(p.precision || p.locationPrecision);
function fileReport({ category, place, injury, emergency, language, transcript, name, description, needsReview, address, channel }) {
  const reporter = { id: `R-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: name || 'Resident', language: language || 'hi', transcript, address: address || '', channel: channel || 'form', createdAt: now() };
  const radius = GROUP_RADIUS_M[category] || 150;
  const duplicate = precise(place) && db.tickets
    .filter(t => t.category === category && t.status !== 'Closed' && precise(t) && geo.metres(t, place) <= radius)
    .sort((a, b) => geo.metres(a, place) - geo.metres(b, place))[0];
  if (duplicate) {
    duplicate.reporters.push(reporter);
    duplicate.injury = duplicate.injury || injury; duplicate.emergency = duplicate.emergency || emergency; duplicate.priority = priorityFor(duplicate);
    addHistory(duplicate, `Similar report added; now ${duplicate.reporters.length} residents${needsReview ? ' (caller needs a staff call-back)' : ''}`, reporter.name);
    saveDb(db);
    return { ticket: duplicate, duplicate: true };
  }
  const dept = departments[category] || departments.other;
  // English summary for the officer, whatever language the citizen spoke (spec 6e).
  const where = !place ? 'an unconfirmed location' : place.precision === 'area' ? `somewhere in ${place.area} (exact spot to confirm)` : `${place.name}${place.area && place.area !== place.name ? `, ${place.area}` : ''}`;
  const summary = description || `${labelFor(category)} reported near ${where}. Injury: ${injury ? 'yes' : 'no'}.${emergency ? ' EMERGENCY.' : ''} Citizen said: "${String(transcript).slice(0, 300)}"`;
  const located = place && Number.isFinite(place.lat);
  const ticket = { id: nextTicketId(), category, description: summary, landmark: place?.name || 'Location needs review', ward: place?.area || 'Needs review', lat: located ? place.lat : null, lng: located ? place.lng : null, locationPrecision: located ? (place.precision || 'exact') : 'none', locationSource: place?.source || null, address: address || '', reporters: [reporter], injury, emergency, priority: 'Normal', status: 'New', department: dept[0], officer: dept[1], deadline: new Date(Date.now() + dept[2] * 86400000).toISOString(), createdAt: now(), history: [], needsReview: Boolean(needsReview || !located) };
  ticket.priority = priorityFor(ticket);
  addHistory(ticket, needsReview ? 'Complaint received by voice agent; needs human review' : 'Complaint received', reporter.name);
  db.tickets.unshift(ticket); saveDb(db);
  return { ticket, duplicate: false };
}
const categoryLabels = { pothole: 'Pothole / road damage', water: 'Water supply problem', garbage: 'Garbage', streetlight: 'Streetlight fault', power: 'Power cut', drain: 'Drain problem', ration: 'Ration / pension problem', other: 'Civic problem' };
function labelFor(category) { return categoryLabels[category] || categoryLabels.other; }
function logCall({ ticketId, language, script, result }) {
  db.calls.unshift({ id: `CALL-${Date.now()}`, ticketId, direction: 'inbound', language, script, result, reply: '', at: now() });
  saveDb(db);
}

// City-wide place search: the gazetteer plus the demo's own landmarks (with the spellings
// residents use), and the complaint words, which must never be taken for place names.
geo.configure({
  extraPlaces: landmarks.map(l => ({ n: l.name, a: l.aliases.map(a => a.replace(/\*$/, '')), lat: l.lat, lng: l.lng, k: 'landmark', ar: l.ward })),
  stopWords: [...categoryTerms.flatMap(([, terms]) => terms), ...injuryTerms, ...emergencyTerms].map(t => t.replace(/\*$/, ''))
});

const agent = createAgent({ classify, classifyAll, geo, matchesAny, injuryTerms, emergencyTerms, fileReport, logCall, modelCategory: nluCategory, modelYesNo: nluYesNo,
  getTicket: id => db.tickets.find(t => t.id === id) || null, appeal: fileAppeal });

function draftAppeal(ticket) {
  const late = Math.ceil((Date.now() - new Date(ticket.deadline)) / 86400000);
  const evidence = (ticket.evidence || []).map(e => `- ${new Date(e.at).toLocaleString('en-IN')}: resident said (${e.language}) "${e.text}"`).join('\n');
  const consent = ticket.appealConsent ? `The resident agreed to this appeal by voice on ${new Date(ticket.appealConsent.at).toLocaleString('en-IN')} (${ticket.appealConsent.language}): "${ticket.appealConsent.text}".` : 'Resident consent: to be recorded.';
  return `To: Senior Officer, ${ticket.department}, ${ticket.ward}\nSubject: Appeal for unresolved civic complaint ${ticket.id}\n\n${ticket.reporters.length} residents report ${labelFor(ticket.category).toLowerCase()} near ${ticket.landmark}, ${ticket.ward}. First reported: ${new Date(ticket.createdAt).toLocaleDateString('en-IN')}. Injury reported: ${ticket.injury ? 'Yes' : 'No'}. Deadline: ${new Date(ticket.deadline).toLocaleDateString('en-IN')}${late > 0 ? ` (missed by ${late} day${late > 1 ? 's' : ''})` : ''}. Current status: ${ticket.status}.\n\nTimeline:\n${ticket.history.map(h => `- ${new Date(h.at).toLocaleString('en-IN')}: ${h.event} (${h.actor})`).join('\n')}${evidence ? `\n\nResidents' verification replies (evidence):\n${evidence}` : ''}\n\n${consent}`;
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/api/health') {
    // Language detection runs by default, so check it first, before the optional services.
    const lid = await getLanguageIdStatus();
    const [model, speech] = await Promise.all([getUnderstandingStatus(), getSpeechStatus()]);
    // Which languages the server voice can speak right now (the rest use the browser's voice).
    const voices = TTS_URL ? Object.entries(lid.tts || {}).filter(([, s]) => s === 'ready').map(([l]) => l) : [];
    return json(res, 200, { ok: true, places: geo.count, voices, model, speech: speech.label, speechReady: speech.ready, languageId: lid.label, languageIdReady: lid.ready });
  }
  if (req.method === 'POST' && url.pathname === '/api/speak') {
    // The agent's reply as audio: {text, lang} -> audio/wav from the local Piper voice.
    if (!TTS_URL) return json(res, 503, { error: 'Server voice is not configured.' });
    const body = await readBody(req);
    try {
      const response = await fetch(`${TTS_URL}/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: String(body.text || '').slice(0, 600), lang: body.lang }), signal: AbortSignal.timeout(8000) });
      if (!response.ok) return json(res, response.status === 503 ? 503 : 422, await response.json().catch(() => ({ error: 'Voice unavailable' })));
      const audio = Buffer.from(await response.arrayBuffer());
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'private, max-age=86400' });
      return res.end(audio);
    } catch (error) {
      return json(res, 503, { error: `Voice unavailable: ${error.message}` });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/detect-language') {
    // Which of the agent's languages is being spoken in this clip (no transcription).
    if (!LID_URL) return json(res, 503, { error: 'Language detection is not configured.' });
    let audio;
    try { audio = await readRawBody(req, MAX_AUDIO_BYTES); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
    if (!audio.length) return json(res, 400, { error: 'No audio received.' });
    try {
      const response = await fetch(`${LID_URL}/detect?candidates=${AGENT_LANGUAGES}`, {
        method: 'POST', body: audio, signal: AbortSignal.timeout(LID_TIMEOUT_MS),
        headers: { 'Content-Type': req.headers['content-type'] || 'application/octet-stream' }
      });
      const data = await response.json();
      if (!response.ok) return json(res, response.status === 503 ? 503 : 422, { error: data.error || 'Could not detect the language.' });
      return json(res, 200, data);
    } catch (error) {
      return json(res, 503, { error: `Language detection unavailable: ${error.message}` });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/transcribe') {
    // The browser uploads its raw recording; the local Whisper service turns it into text.
    if (!STT_URL) return json(res, 503, { error: 'Speech service is not configured.' });
    let audio;
    try { audio = await readRawBody(req, MAX_AUDIO_BYTES); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
    if (!audio.length) return json(res, 400, { error: 'No audio received.' });
    const language = String(url.searchParams.get('language') || '').replace(/[^a-z]/gi, '').slice(0, 5);
    try {
      const response = await fetch(`${STT_URL}/transcribe?language=${language}`, {
        method: 'POST', body: audio, signal: AbortSignal.timeout(STT_TIMEOUT_MS),
        headers: { 'Content-Type': req.headers['content-type'] || 'application/octet-stream' }
      });
      const data = await response.json();
      if (!response.ok) return json(res, response.status === 503 ? 503 : 422, { error: data.error || 'Could not transcribe the recording.' });
      return json(res, 200, { text: data.text, language: data.language, seconds: data.seconds, model: data.model });
    } catch (error) {
      console.warn(`Speech service unavailable: ${error.message}`);
      return json(res, 503, { error: 'Speech service is unavailable right now. Please try again or type your report.' });
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/places') {
    // Search the Varanasi gazetteer: ?q=assi ghat → matching places with area and coordinates.
    const q = String(url.searchParams.get('q') || '').slice(0, 200);
    let results = geo.search(q, { limit: 8 });
    if (!results.length && q.length > 3) results = await geo.searchOnline(q);
    return json(res, 200, { results, pincode: geo.pincode(q) });
  }
  if (req.method === 'GET' && url.pathname === '/api/tickets') return json(res, 200, { tickets: db.tickets, calls: db.calls, landmarks: landmarks.map(({ name, ward, lat, lng }) => ({ name, ward, lat, lng })), version, bootId });
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\nevent: update\ndata: ${version}\n\n`);
    liveClients.add(res);
    req.on('close', () => liveClients.delete(res));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/reset') { db = seed(); agent.reset(); saveDb(db); return json(res, 200, { ok: true }); }
  if (req.method === 'POST' && url.pathname === '/api/tickets') {
    const body = await readBody(req);
    if (typeof body.description !== 'string' || body.description.trim().length < 5) return json(res, 400, { error: 'Please describe the issue in a few words.' });
    if (body.description.length > 2000) return json(res, 400, { error: 'Please keep the report under 2,000 characters.' });
    const assessment = await validateComplaint(body.description);
    if (!assessment.valid) return json(res, 422, { error: 'I could not identify a civic issue in that message. Please describe a problem with roads, water, garbage, lighting, power, drainage, or ration services.' });
    const category = assessment.category;
    const hits = geo.search(body.landmark || body.description).concat(body.landmark ? geo.search(body.description) : []);
    // An area plus a place inside it ("Sigra, near IP Mall") → the place.
    const hit = hits[0]?.kind === 'area' ? (hits.find(h => h.kind !== 'area' && h.score >= 0.85 && geo.metres(hits[0], h) < 2500) || hits[0]) : hits[0];
    const place = hit ? { name: hit.name, area: hit.area, lat: hit.lat, lng: hit.lng, precision: hit.kind === 'area' ? 'area' : 'exact', source: 'gazetteer' } : null;
    const isEmergency = urgency(body.description);
    const injury = Boolean(body.injury || matchesAny(body.description, injuryTerms));
    const { ticket, duplicate } = fileReport({ category, place, injury, emergency: isEmergency, language: body.language, transcript: body.description, name: body.name, description: body.description.trim(), address: body.landmark || '' });
    return json(res, 201, { ticket, duplicate, emergency: isEmergency, screenedBy: assessment.method });
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    // One turn of the voice conversation: {sessionId, event: start|message|silence, text, language,
    // speechLanguage, confidence} -> the agent's reply, its language, answer buttons and progress.
    const body = await readBody(req);
    return json(res, 200, await agent.handle(body));
  }
  const callMatch = url.pathname.match(/^\/api\/calls\/(CALL-[\w-]+)\/(answer|missed)$/);
  if (callMatch && req.method === 'POST') {
    // The resident's screen answered (or ignored) a call. Verification and appeal calls need a
    // spoken yes/no; update calls just need to be heard.
    const call = db.calls.find(c => c.id === callMatch[1]);
    if (!call) return json(res, 404, { error: 'Call not found' });
    const ticket = db.tickets.find(t => t.id === call.ticketId);
    const body = await readBody(req), lang = call.language;
    const say = key => agent.scriptFor(ticket, key, lang);
    if (callMatch[2] === 'missed') {
      Object.assign(call, { status: 'missed', result: 'No answer: WhatsApp voice note sent (simulated)' });
      saveDb(db); return json(res, 200, { ok: true });
    }
    if (call.status !== 'ringing' && call.status !== 'answered') return json(res, 409, { error: 'This call has ended.', reply: say('callOk'), done: true, language: lang });
    if (call.kind === 'update') {
      Object.assign(call, { status: 'completed', result: 'Heard the update' });
      saveDb(db); return json(res, 200, { reply: say('callOk'), done: true, language: lang });
    }
    const text = String(body.text || '').trim().slice(0, 500);
    // "Pata nahi" (don't know) is not a "no": ask again rather than reopen the ticket.
    const answer = agent.yesNo(text) || (text && !agent.isUnsure(text) ? await nluYesNo(text) : null);
    if (!answer) {
      call.tries = (call.tries || 0) + 1; call.status = 'answered';
      if (call.tries >= 2) { Object.assign(call, { status: 'completed', result: 'No clear answer: staff will follow up', reply: text }); saveDb(db); return json(res, 200, { reply: say('callOk'), done: true, language: lang }); }
      saveDb(db); return json(res, 200, { reply: say('yesNoOnly'), done: false, language: lang });
    }
    Object.assign(call, { status: 'completed', reply: text || answer });
    if (call.kind === 'verify') {
      if (ticket.status !== 'Resolved') { call.result = `Answered "${answer}" (ticket already ${ticket.status})`; saveDb(db); return json(res, 200, { reply: say('callOk'), done: true, language: lang }); }
      for (const c of db.calls) if (c !== call && c.ticketId === ticket.id && c.status === 'ringing') Object.assign(c, { status: 'superseded', result: 'Answered by another resident' });
      if (answer === 'yes') {
        ticket.status = 'Closed'; call.result = 'Confirmed fixed: ticket closed';
        addHistory(ticket, `Resident confirmed the repair by phone: "${call.reply}"`, 'Citizen');
        saveDb(db); return json(res, 200, { reply: say('callThanksFixed'), done: true, language: lang, ticket });
      }
      // "Not fixed": reopen, keep the resident's words as evidence, and restart the deadline check.
      ticket.status = 'Reopened'; ticket.appealOffered = false; call.result = 'Not fixed: ticket reopened';
      (ticket.evidence = ticket.evidence || []).push({ text: call.reply, language: lang, at: now(), reporterId: call.reporterId });
      addHistory(ticket, `Resident says it is NOT fixed (voice reply: "${call.reply}"); ticket reopened`, 'Citizen');
      saveDb(db); return json(res, 200, { reply: say('callNotFixed'), done: true, language: lang, ticket });
    }
    if (call.kind === 'appeal') {
      if (answer === 'yes' && ticket.status !== 'Escalated') {
        call.result = 'Agreed to appeal: escalated';
        fileAppeal(ticket, call.reply, lang);
        return json(res, 200, { reply: say('appealDone'), done: true, language: lang, ticket });
      }
      call.result = answer === 'yes' ? 'Agreed (already escalated)' : 'Declined the appeal';
      saveDb(db); return json(res, 200, { reply: say(answer === 'yes' ? 'appealDone' : 'appealDeclined'), done: true, language: lang });
    }
    saveDb(db); return json(res, 200, { reply: say('callOk'), done: true, language: lang });
  }
  if (req.method === 'POST' && url.pathname === '/api/demo/skip') {
    // Demo time travel: move every deadline N days earlier, so a missed deadline can be shown.
    const days = Math.min(Math.max(Number((await readBody(req)).days) || 3, 1), 30);
    for (const t of db.tickets) t.deadline = new Date(new Date(t.deadline).getTime() - days * 86400000).toISOString();
    saveDb(db); checkDeadlines();
    return json(res, 200, { ok: true, days });
  }
  const match = url.pathname.match(/^\/api\/tickets\/(AS-\d+)\/(status|verify|appeal|cpgrams)$/);
  if (match && req.method === 'POST') {
    const ticket = db.tickets.find(t => t.id === match[1]); if (!ticket) return json(res, 404, { error: 'Ticket not found' });
    const action = match[2], body = await readBody(req);
    if (action === 'status') {
      const allowed = ['New', 'Assigned', 'In progress', 'Resolved', 'Closed', 'Reopened', 'Escalated'];
      if (!allowed.includes(body.status)) return json(res, 400, { error: 'Unknown status' });
      ticket.status = body.status; addHistory(ticket, `Status changed to ${body.status}${body.note ? ` — ${body.note}` : ''}`, 'Ward officer');
      // A reopened ticket gets a fresh deadline check; then everyone who reported gets a call.
      if (body.status === 'Reopened' || body.status === 'In progress') ticket.appealOffered = false;
      callResidents(ticket, body.status);
    }
    if (action === 'verify') {
      // Residents verify a repair, so there must be a claimed repair to check.
      if (ticket.status !== 'Resolved') return json(res, 409, { error: `Ticket ${ticket.id} must be marked Resolved before the resident can verify it.` });
      if (!['yes', 'no'].includes(body.answer)) return json(res, 400, { error: 'Answer must be "yes" or "no".' });
      const yes = body.answer === 'yes'; ticket.status = yes ? 'Closed' : 'Reopened';
      addHistory(ticket, yes ? 'Citizen verified the repair' : 'Citizen reported issue is not fixed; ticket reopened', 'Citizen');
      for (const c of db.calls) if (c.ticketId === ticket.id && c.status === 'ringing') Object.assign(c, { status: 'superseded', result: 'Answered by another resident' });
    }
    if (action === 'appeal') {
      if (ticket.status !== 'Escalated') { ticket.status = 'Escalated'; addHistory(ticket, 'Appeal generated and escalated to senior officer', 'Ward officer'); callResidents(ticket, 'Escalated'); }
      ticket.appealLetter = draftAppeal(ticket);
      saveDb(db); return json(res, 200, { ticket, calls: db.calls, appeal: ticket.appealLetter });
    }
    if (action === 'cpgrams') return json(res, 200, { draft: `${ticket.reporters.length} residents of ${ticket.ward} report ${ticket.category} near ${ticket.landmark}; ${ticket.injury ? 'injury reported; ' : ''}first reported ${new Date(ticket.createdAt).toLocaleDateString()}; status ${ticket.status}. An operator must complete OTP and CAPTCHA before submission.` });
    saveDb(db); return json(res, 200, { ticket, calls: db.calls });
  }
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return fs.createReadStream(path.join(PUBLIC, 'index.html')).pipe(res);
  }
  let requested;
  try { requested = decodeURIComponent(url.pathname); } catch { return json(res, 400, { error: 'Bad request' }); }
  const file = path.normalize(path.join(PUBLIC, requested));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'Forbidden' });
  if (req.method === 'GET' && fs.existsSync(file) && fs.statSync(file).isFile()) {
    const types = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8' };
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); return fs.createReadStream(file).pipe(res);
  }
  return json(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => route(req, res).catch(error => { console.error(error); json(res, 500, { error: 'Server error' }); }));
server.listen(PORT, '0.0.0.0', () => console.log(`Awaaz Setu running at http://localhost:${PORT}`));
