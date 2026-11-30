// Awaaz Setu voice agent: a slot-filling dialogue that turns a spoken conversation into a ticket.
//
// Each turn the agent (1) works out which language the citizen is speaking, (2) pulls out what it
// can (problem category, landmark, injury, emergency), (3) checks what is still missing, and
// (4) asks for exactly that, in the citizen's language. Before filing it reads the complaint back
// and waits for a yes or no, so a misheard word or a wrong guess is caught by the citizen.
//
//   complaint → category? → place? → injury? → readback ─ yes → ticket filed (done)
//                                                       └ no  → correction → readback
//   side exits: emergency (call 112, ticket marked Critical), human hand-off, silence
//
// Understanding uses the multilingual keyword rules in server.js first. A small multilingual
// sentence model (multilingual-e5-small, ~10 ms per sentence) decides when no keyword matches and backs up the
// yes/no word lists; the read-back step lets the citizen correct any wrong guess.

const crypto = require('node:crypto');
const { CALL_LINES, STATUS_NAME } = require('./call-lines');
const { LINES: AGENT_LINES, CATEGORY_PHRASE, CATEGORY_CHIP, PLACE_NAME, YES_NO_CHIP, OTHER_PLACE_CHIP, CORRECTION_CHIP, LOCATION_CHIPS, NO_LANDMARK_CHIP } = require('./agent-lines');

const SUPPORTED = ['hi', 'en', 'ta', 'bn', 'mr'];
const CATEGORY_ORDER = ['pothole', 'water', 'garbage', 'streetlight', 'power', 'drain', 'ration'];
// Problems where someone can get hurt, so the agent asks about injuries (they raise priority).
const ASK_INJURY_FOR = new Set(['pothole', 'drain', 'garbage']);
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 500;

// Plain word split for language and answer detection (no spelling folding, unlike server.js).
const words = text => String(text || '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

// Devanagari is shared by Hindi and Marathi; these common Marathi words tell them apart.
const MARATHI_WORDS = new Set(['आहे', 'आहेत', 'नाही', 'मध्ये', 'जवळ', 'रस्त्यावर', 'पाणी', 'झाला', 'झाली', 'झाले', 'होय', 'आणि', 'माझ्या', 'इथे', 'येथे', 'बरोबर', 'तुम्ही', 'आम्ही', 'खूप', 'पडला', 'पडली', 'दुसरे', 'ठिकाण']);
// Hindi typed or transcribed in Latin letters (Hinglish). One of these marks the text as Hindi.
const HINGLISH_WORDS = new Set(['hai', 'hain', 'nahi', 'nahin', 'nhi', 'ke', 'ki', 'ka', 'ko', 'mein', 'pe', 'par', 'paas', 'saamne', 'samne', 'gaddha', 'gadda', 'khadda', 'paani', 'pani', 'kachra', 'bijli', 'naali', 'nali', 'haan', 'ji', 'bhai', 'bhaiya', 'kya', 'koi', 'gaya', 'gayi', 'raha', 'rahi', 'rahe', 'se', 'aur', 'bahut', 'bada', 'badi', 'wala', 'wali', 'sadak', 'theek', 'thik', 'galat', 'mera', 'meri', 'hamare', 'humare', 'yahan', 'wahan', 'kal', 'aaj', 'chot', 'lagi', 'hua', 'hui', 'tha', 'thi', 'batti', 'jagah', 'shikayat', 'aap', 'kaun', 'ho', 'namaste', 'kaise', 'mujhe', 'hum', 'hamara', 'hamari', 'yeh', 'ye', 'woh', 'wo', 'abhi', 'kuch', 'sab', 'accha', 'acha', 'bata', 'batao', 'samjhao', 'kab', 'kahan', 'kyun', 'kitna', 'din', 'raat', 'mohalla', 'gali', 'ghar', 'log', 'dhanyavad', 'shukriya', 'kharab', 'toot', 'bilkul', 'nahin']);
// Plain English function words: a reply switches to English only if it has some, so naming a
// place ("BHU gate") or answering "ok" doesn't flip a Hindi conversation into English.
const ENGLISH_WORDS = new Set(['the', 'is', 'are', 'a', 'an', 'of', 'near', 'there', 'my', 'our', 'it', 'and', 'not', 'have', 'has', 'please', 'in', 'on', 'at', 'this', 'that', 'was', 'with', 'for', 'from', 'what', 'where', 'who', 'how', 'can', 'you', 'i', 'we']);
// Words that mark a correction: "actually it's garbage, not a pothole".
const CORRECTION_WORDS = ['not', 'actually', 'instead', 'nahi', 'nahin', 'balki', 'galat', 'नहीं', 'बल्कि', 'असल में', 'नाही', 'இல்லை', 'না'];

function detectLanguage(text, hint) {
  if (/[஀-௿]/.test(text)) return 'ta';
  if (/[ঀ-৿]/.test(text)) return 'bn';
  const tokens = words(text);
  if (/[ऀ-ॿ]/.test(text)) return tokens.some(w => MARATHI_WORDS.has(w)) ? 'mr' : 'hi';
  if (tokens.some(w => HINGLISH_WORDS.has(w))) return 'hi';
  // Whisper's own language guess helps when Hindi comes back in Latin letters.
  if (hint === 'hi' || hint === 'mr') return hint;
  return 'en';
}

const YES = new Set(['haan', 'han', 'haa', 'haanji', 'ji', 'jee', 'sahi', 'theek', 'thik', 'yes', 'yeah', 'yep', 'correct', 'right', 'ok', 'okay', 'bilkul', 'हाँ', 'हां', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'बिलकुल', 'होय', 'हो', 'बरोबर', 'ஆம்', 'ஆமாம்', 'ஆமா', 'சரி', 'হ্যাঁ', 'হাঁ', 'হ্যা', 'ঠিক']);
const NO = new Set(['na', 'naa', 'nahi', 'nahin', 'nai', 'nhi', 'galat', 'no', 'nope', 'wrong', 'incorrect', 'नहीं', 'नही', 'ना', 'गलत', 'ग़लत', 'नाही', 'चूक', 'இல்லை', 'தவறு', 'না', 'ভুল', 'নাহ']);
// "Pata nahi" (don't know) / "samajh nahi aaya" contain "nahi" but are not a "no".
const UNSURE_PHRASES = ['pata nahi', 'nahi pata', 'pata nahin', 'malum nahi', 'maloom nahi', 'samajh nahi', 'samjha nahi', 'dont know', "don't know", 'do not know', 'not sure', 'no idea',
  'पता नहीं', 'नहीं पता', 'मालूम नहीं', 'समझ नहीं', 'தெரியாது', 'புரியவில்லை', 'জানি না', 'বুঝিনি', 'माहित नाही', 'समजले नाही'];
const isUnsure = text => { const lower = String(text || '').toLowerCase().normalize('NFKC'); return UNSURE_PHRASES.some(p => lower.includes(p)); };
// "No" words win, so "theek nahi" (not okay) and "nahi ji" read as no.
function yesNo(text) {
  if (isUnsure(text)) return null;
  const tokens = words(text);
  if (tokens.some(w => NO.has(w))) return 'no';
  if (tokens.some(w => YES.has(w))) return 'yes';
  return null;
}

const NUMBER_WORDS = [
  null,
  ['1', '१', '১', 'ek', 'one', 'pehla', 'एक', 'ஒன்று', 'ஒன்னு', 'এক'],
  ['2', '२', '২', 'do', 'two', 'दो', 'दोन', 'இரண்டு', 'ரெண்டு', 'দুই'],
  ['3', '३', '৩', 'teen', 'three', 'तीन', 'மூன்று', 'তিন'],
  ['4', '४', '৪', 'char', 'chaar', 'four', 'चार', 'நான்கு', 'চার'],
  ['5', '५', '৫', 'paanch', 'panch', 'five', 'पांच', 'पाँच', 'पाच', 'ஐந்து', 'পাঁচ'],
  ['6', '६', '৬', 'chhe', 'chhah', 'six', 'छह', 'छः', 'छे', 'सहा', 'ஆறு', 'ছয়'],
  ['7', '७', '৭', 'saat', 'seven', 'सात', 'ஏழு', 'সাত']
];
// Digits count anywhere; number words only in short replies, so "I do not know" isn't option 2 ("do").
function pickNumber(text, max) {
  const tokens = words(text);
  for (let n = 1; n <= max; n++) {
    const [digit, devanagari, bengali, ...spoken] = NUMBER_WORDS[n];
    if ([digit, devanagari, bengali].some(w => tokens.includes(w))) return n;
    if (tokens.length <= 3 && spoken.some(w => tokens.includes(w))) return n;
  }
  return null;
}

// "Taar gir gaya" (a wire fell) is not an injury; when an object fell, require a clear injury word.
const OBJECT_FELL = ['taar', 'तार', 'wire', 'pole', 'khamba', 'खंभा', 'ped', 'पेड़', 'tree', 'deewar', 'दीवार', 'wall'];
const CLEAR_INJURY = ['hurt', 'injur*', 'chot', 'ghayal', 'zakhmi', 'khoon', 'bleeding', 'fracture*', 'घायल', 'चोट', 'खून', 'जखमी*', 'காயம்*', 'আহত*'];

const OTHER_PLACE_TERMS = ['other', 'another', 'koi aur', 'dusra', 'doosra', 'dusri', 'कोई और', 'दूसरा', 'दूसरी', 'दुसरे', 'दुसरा', 'வேறு', 'অন্য'];
const PLACE_WORDS = ['jagah', 'jaga', 'place', 'location', 'address', 'जगह', 'ठिकाण', 'जागा', 'இடம்', 'জায়গা'];
const PROBLEM_WORDS = ['shikayat', 'problem', 'samasya', 'issue', 'complaint', 'शिकायत', 'समस्या', 'तक्रार', 'பிரச்சினை', 'புகார்', 'সমস্যা', 'অভিযোগ'];

// Questions and small talk. These get an answer and the conversation carries on; they never count
// as a failed answer. Matched only when the turn carried no complaint details.
const HELP_TERMS = ['explain', 'what can', 'which problem*', 'what problem*', 'what kind', 'help', 'how does', 'how do', 'what should', 'confused', 'options', 'detail', 'samjhao', 'samjha do', 'samjhaiye', 'kya kya', 'kaise', 'madad', 'matlab', 'kya bolun', 'समझाइए', 'समझाओ', 'समझा दो', 'मदद', 'क्या क्या', 'कैसे', 'मतलब', 'विस्तार', 'விளக்கம்', 'விளக்கமாக', 'உதவி', 'எப்படி', 'என்ன என்ன', 'বুঝিয়ে', 'সাহায্য', 'কীভাবে', 'কী কী', 'समजावून', 'मदत', 'कसे', 'काय काय'];
const ABOUT_TERMS = ['who are you', 'kaun ho', 'kaun hai', 'aap kaun', 'your name', 'naam kya', 'कौन हो', 'कौन हैं', 'नाम क्या', 'யார் நீங்கள்', 'நீங்கள் யார்', 'তুমি কে', 'আপনি কে', 'तुम्ही कोण', 'कोण आहात'];
const GREETING_TERMS = ['hello', 'hi', 'hey', 'namaste', 'namaskar', 'pranam', 'good morning', 'good evening', 'नमस्ते', 'नमस्कार', 'प्रणाम', 'vanakkam', 'வணக்கம்', 'নমস্কার'];
const THANKS_TERMS = ['thank*', 'dhanyavad', 'dhanyawad', 'shukriya', 'धन्यवाद', 'शुक्रिया', 'நன்றி', 'ধন্যবাদ'];
// "Road and water": a second problem counts only when it is listed with a conjunction. Water also
// needs a word that is specifically about supply, because 'paani' is usually a symptom ('gaddhe
// mein paani', water in the pothole), except in a short list such as "road and water".
const CONJUNCTIONS = ['and', 'also', 'aur', 'bhi', 'tatha', 'और', 'भी', 'तथा', 'आणि', 'मग', 'மற்றும்', 'உம்', 'এবং', 'আর', 'ও'];
const STRONG_WATER = ['leak*', 'pipe*', 'pipeline*', 'nal', 'tap', 'supply', 'tanker', 'नल', 'पाइप*', 'सप्लाई', 'लीक', 'குழாய்*', 'পাইপ*', 'নল*'];
// "Skip" / "I don't know" when asked where: file it and let the officer find the place.
const SKIP_PLACE_TERMS = ['skip', 'chhodo', 'chodo', 'pata nahi', 'nahi pata', 'dont know', "don't know", 'not sure', 'मालूम नहीं', 'पता नहीं', 'नहीं पता', 'छोड़ो', 'छोड़ें', 'தெரியாது', 'தவிர்', 'জানি না', 'বাদ দিন', 'माहित नाही', 'सोडा'];
const PLACE_STEPS = ['place', 'placeConfirm', 'placeLandmark'];
// Spoken requests to use the phone's location or the map, as speech recognition writes them
// ("location" often comes back as "लोकेशन"). The browser then fetches the GPS fix or opens the map.
const SHARE_LOCATION_TERMS = ['share location', 'share my location', 'send location', 'send my location', 'my location', 'current location', 'use my location', 'take my location', 'live location', 'gps',
  'where i am', 'i am here', "i'm here", 'right here', 'i am at the spot', 'location bhej*', 'location share', 'location le lo', 'location lo', 'meri location', 'mera location', 'apni location', 'location dekh*',
  'jahan main hoon', 'jaha main hu', 'main yahin hoon', 'main yahi hu', 'yahin par hai', 'लोकेशन', 'लोकेशन भेज*', 'लोकेशन शेयर', 'मेरी लोकेशन', 'मेरा लोकेशन', 'लोकेशन ले', 'जहाँ मैं हूँ', 'मैं यहीं हूँ', 'यहीं पर है',
  'இருப்பிட*', 'லொகேஷன்*', 'லோகேஷன்*', 'নিজের লোকেশন', 'লোকেশন*', 'আমার অবস্থান', 'माझे लोकेशन', 'लोकेशन पाठव*', 'मी इथेच आहे'];
const MAP_TERMS = ['on the map', 'on map', 'mark on map', 'show on map', 'map pe', 'map par', 'map mein', 'naksha', 'nakshe', 'नक्शे', 'नक्शा', 'मैप', 'வரைபட*', 'மேப்*', 'মানচিত্র*', 'ম্যাপ*', 'नकाशा*', 'नकाशावर'];
// Rough browser locations (from the network, not GPS) can be kilometres off: treat as area-level.
const ROUGH_LOCATION_M = 1000;
const VARANASI_CENTRE = { lat: 25.3176, lng: 82.9739 }, VARANASI_RADIUS_M = 25000;

const LINES = { ...AGENT_LINES, ...CALL_LINES };
const LOCALES = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
// "AS-1001 ka kya hua?", "what's the status of my complaint?": the citizen wants an update.
const STATUS_TERMS = ['status', 'update', 'progress', 'track', 'kya hua', 'kya hal', 'kahan tak', 'kab tak', 'kab hoga', 'kab theek', 'abhi tak', 'what happened', 'where is my', 'my complaint', 'my ticket',
  'meri shikayat', 'mera ticket', 'meri complaint', 'स्थिति', 'स्टेटस', 'क्या हुआ', 'कहाँ तक', 'कब तक', 'अपडेट', 'मेरी शिकायत', 'अभी तक', 'நிலை', 'என்ன ஆனது', 'அப்டேட்', 'অবস্থা', 'কী হল', 'আপডেট', 'स्थिती', 'काय झाले'];
const OPEN_STATUSES = ['New', 'Assigned', 'In progress', 'Reopened'];
// A ticket number in speech: "AS 1001", "ए एस 1001", "१००१" (Devanagari and Bengali digits too).
function ticketIdIn(text) {
  const t = String(text).replace(/[०-९]/g, d => '०१२३४५६७८९'.indexOf(d)).replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  const m = t.match(/(?<!\d)(\d{4})(?!\d)/);
  return m ? `AS-${m[1]}` : null;
}
const overdueDays = t => Math.ceil((Date.now() - new Date(t.deadline)) / 86400000);

function fill(template, values) { return template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? ''); }

module.exports = function createAgent(deps) {
  const { classify, classifyAll, geo, matchesAny, injuryTerms, emergencyTerms, fileReport, logCall, modelCategory, modelYesNo, getTicket, appeal } = deps;
  // Conversation words are never place names: "aap" (you) is also a shop in OpenStreetMap.
  geo.addStopWords([...HINGLISH_WORDS, ...ENGLISH_WORDS, ...YES, ...NO, ...HELP_TERMS, ...ABOUT_TERMS, ...GREETING_TERMS, ...THANKS_TERMS, ...SKIP_PLACE_TERMS, ...MARATHI_WORDS, ...SHARE_LOCATION_TERMS, ...MAP_TERMS].map(w => w.replace(/\*$/, '')));
  // Word lists first (instant, precise); the model only for answers they don't cover.
  async function answerOf(text) {
    const answer = yesNo(text);
    if (answer || !modelYesNo || words(text).length < 2 || isUnsure(text)) return answer;
    return modelYesNo(text).catch(() => null);
  }
  const sessions = new Map();

  function sweep() {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [id, s] of sessions) if (s.touched < cutoff) sessions.delete(id);
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  }

  function newSession(lang) {
    return {
      id: crypto.randomUUID(), lang, step: 'complaint', touched: Date.now(), turns: [],
      category: null, extra: [], place: null, area: null, areaPoint: null, addressText: [], placeSkipped: false, placeCandidates: [], injury: null, emergency: false, emergencyAnnounced: false,
      retries: {}, corrections: 0, silences: 0, method: 'keywords', done: false, ticket: null, tickets: [], duplicate: false, endReason: null
    };
  }

  const line = (s, key, values = {}) => fill(LINES[key][s.lang] || LINES[key].en, values);
  const catPhrase = (s, category) => (CATEGORY_PHRASE[category] || CATEGORY_PHRASE.other)[s.lang];
  // "a pothole and a water supply problem" when the citizen reported two things.
  const catAll = s => [s.category, ...s.extra].map(c => catPhrase(s, c)).join(` ${line(s, 'andWord')} `);
  const categories = s => [s.category, ...s.extra].filter(Boolean);
  // "Assi Ghat" for well-known places in the citizen's script; otherwise "Name, Area".
  const placeName = (s, place) => PLACE_NAME[place.name]?.[s.lang] || (place.area && place.area !== place.name ? `${place.name}, ${place.area}` : place.name);
  const candidateLabel = c => (c.area && c.area !== c.name ? `${c.name} (${c.area})` : c.name);
  const asPlace = h => ({ name: h.name, area: h.area, lat: h.lat, lng: h.lng, precision: h.online ? 'address' : 'exact', source: h.online ? 'OpenStreetMap search' : 'gazetteer' });
  const areaPlace = s => ({ name: s.area, area: s.area, lat: s.areaPoint?.lat ?? null, lng: s.areaPoint?.lng ?? null, precision: 'area', source: 'area only' });

  // Where is it? Turns what the citizen said into one place, a choice of places, an area, or
  // nothing. Order: PIN code → offline gazetteer (near the area already given, if any) → online
  // address search (only when asked for a place, never on the first complaint sentence).
  async function locate(s, text, { online = false, strict = false } = {}) {
    const near = s.areaPoint;
    // Inside a known area, add its name to the search ("IP Mall" + "Sigra" = "IP Mall Sigra").
    let hits = near ? geo.search(`${text} ${s.area}`, { near, radius: 2500 }).filter(h => h.name !== s.area) : [];
    if (!hits.length) hits = geo.search(text);
    // In a sentence about the problem, only a clear place mention counts.
    if (strict) hits = hits.filter(h => h.score >= 0.95);
    if (!hits.length) {
      const pin = geo.pincode(text);
      if (pin) return { status: 'area', area: pin.area, point: pin };
      if (online && geo.meaningful(text) && !geo.onlyGeneric(text)) {
        const web = await geo.searchOnline(text);
        if (web.length) return { status: 'found', place: asPlace(web[0]) };
      }
      return { status: geo.genericPlaceWord(text) ? 'generic' : 'none' };
    }
    let top = hits[0];
    // "Sigra mein IP Mall ke saamne": an area and a place inside it → the place.
    if (top.kind === 'area') {
      const inside = hits.find(h => h.kind !== 'area' && h.score >= 0.85 && geo.metres(top, h) < 2500);
      if (!inside) return { status: 'area', area: top.name, point: top };
      top = inside;
    }
    // The same name in other areas ("Hanuman Temple" is in many mohallas): ask which one.
    // A well-known place (curated) wins over same-named minor ones.
    // Entries within 300 m are the same spot under different names, not a real choice.
    const rivals = hits.filter(h => h !== top && h.kind !== 'area' && h.score >= top.score - 0.08 && h.area !== top.area && geo.metres(top, h) > 300 && !(top.curated && !h.curated));
    if (rivals.length) return { status: 'ambiguous', candidates: [top, ...rivals].slice(0, 4).map(asPlace) };
    return { status: 'found', place: asPlace(top) };
  }
  const userText = s => s.turns.filter(t => t.role === 'user').map(t => t.text).join(' | ');

  // Short replies ("haan", "2") keep the conversation's language; a sentence, or a switch to a
  // different script, changes it. The agent never asks the citizen to change language.
  // `heard` is the language detected from the audio itself (Whisper language-ID), which is more
  // reliable than the transcript when the recogniser wrote Tamil speech in Devanagari, say.
  function updateLanguage(s, text, hint, heard) {
    const detected = detectLanguage(text, hint);
    const scriptLocked = detected === 'ta' || detected === 'bn';
    // Hindi vs Marathi: Marathi marker words in the transcript beat a small model's guess.
    if ((heard === 'hi' || heard === 'mr') && (detected === 'hi' || detected === 'mr') && /[ऀ-ॿ]/.test(text)) { s.lang = detected; return; }
    // Hinglish often sounds "English" to a small model; Hindi words in the transcript settle it.
    if (heard === 'en' && detected === 'hi') { s.lang = 'hi'; return; }
    if (SUPPORTED.includes(heard) && !scriptLocked && (heard !== 'en' || !/[ऀ-ॿ]/.test(text))) { s.lang = heard; return; }
    if (detected === 'en' && s.lang !== 'en' && !words(text).some(w => ENGLISH_WORDS.has(w))) return;
    if (words(text).length >= 2 || scriptLocked) s.lang = detected;
  }

  async function extract(s, text) {
    let hits = classifyAll(text);
    // "Garbage, not pothole": when the current problem is mentioned alongside another one in a
    // correction, the citizen is moving away from it, so the other one wins.
    if (hits.length > 1 && s.category && hits.some(h => h.category === s.category) && matchesAny(text, CORRECTION_WORDS)) hits = hits.filter(h => h.category !== s.category);
    let category = hits[0]?.category || null;
    // A second problem listed with "and"/"aur" ("road and water") is kept, not dropped.
    const listed = matchesAny(text, CONJUNCTIONS);
    const extra = listed ? hits.slice(1).map(h => h.category).filter(c => c !== category && (c !== 'water' || matchesAny(text, STRONG_WATER) || words(text).length <= 6)) : [];
    if (!category) {
      // Only free-form answers go to the model; "haan" or "3" never needs it.
      if (['complaint', 'category', 'correction'].includes(s.step) && words(text).length >= 2 && modelCategory) {
        const guess = await modelCategory(text).catch(() => null);
        if (guess) { category = guess; s.method = 'keywords + e5-small'; }
      }
    }
    const negated = yesNo(text) === 'no';
    const injured = matchesAny(text, OBJECT_FELL) ? matchesAny(text, CLEAR_INJURY) : matchesAny(text, injuryTerms);
    // Look the place up online only when the agent asked where; a complaint sentence is mostly
    // about the problem, and its words shouldn't be sent off as an address.
    // Questions, small talk, yes/no and numbers are never sent off as an address.
    // A question or small talk isn't searched at all ("could you explain" is not "Cloth Store");
    // a yes/no answer is searched offline only ("haan, Assi Ghat ke paas").
    // "Share my location" / "map pe dikhata hoon" is a request, not a place name to look up.
    const smallTalk = (!hits.length && matchesAny(text, [...HELP_TERMS, ...ABOUT_TERMS, ...GREETING_TERMS, ...THANKS_TERMS])) || matchesAny(text, [...SHARE_LOCATION_TERMS, ...MAP_TERMS]);
    const chatter = smallTalk || yesNo(text) || /^\s*\d+\s*$/.test(text);
    const askedWhere = PLACE_STEPS.includes(s.step) || s.step === 'correction';
    const loc = text.startsWith('__') || smallTalk ? { status: 'none' } : await locate(s, text, { online: askedWhere && !chatter, strict: !askedWhere || chatter });
    return {
      category, extra,
      loc,
      place: loc.status === 'found' ? loc.place : null,
      injury: injured && !negated ? true : null,
      emergency: matchesAny(text, emergencyTerms),
      help: matchesAny(text, HELP_TERMS) || text.includes('?') && !hits.length,
      about: matchesAny(text, ABOUT_TERMS),
      greeting: matchesAny(text, GREETING_TERMS),
      thanks: matchesAny(text, THANKS_TERMS)
    };
  }

  // The question for the current step, to repeat after answering a question or small talk.
  function currentQuestion(s) {
    return s.step === 'complaint' ? { text: line(s, 'tellProblem'), options: [] } : question(s, s.step);
  }

  function nextStep(s) {
    if (!s.category) return 'category';
    if (!s.place && !s.placeSkipped) return s.placeCandidates.length ? 'placeConfirm' : s.area ? 'placeLandmark' : 'place';
    if (s.injury === null && categories(s).some(c => ASK_INJURY_FOR.has(c)) && !s.emergency) return 'injury';
    return 'readback';
  }

  function chips(labels, values = labels) { return labels.map((label, i) => ({ label, value: String(values[i]) })); }

  // Builds the question for a step and the tap-to-answer buttons that go with it.
  function question(s, step, variant) {
    const yesNoChips = chips(YES_NO_CHIP[s.lang]);
    if (step === 'complaint') return { text: '', options: [] }; // the prefix ("please repeat") is the whole reply
    if (step === 'category') {
      const text = variant === 'options' ? line(s, 'askCategoryOptions') : (variant === 'again' ? `${line(s, 'askCategoryAgain')} ${line(s, 'askCategory')}` : line(s, 'askCategory'));
      return { text, options: chips(CATEGORY_CHIP[s.lang].map((label, i) => `${i + 1} · ${label}`), CATEGORY_ORDER.map((_, i) => i + 1)) };
    }
    // Share-location and map-pin buttons are offered whenever the agent asks where.
    const locationChips = chips(LOCATION_CHIPS[s.lang].slice(0, 2), ['__gps__', '__map__']);
    if (step === 'place') {
      if (variant === 'fallback') return { text: line(s, 'placeFallback'), options: chips(LOCATION_CHIPS[s.lang], ['__gps__', '__map__', 'skip']) };
      const key = variant === 'again' ? 'placeAgain' : variant === 'generic' ? 'placeGeneric' : 'askPlace';
      return { text: line(s, key, { cat: catAll(s) }), options: locationChips };
    }
    if (step === 'placeConfirm') {
      const labels = s.placeCandidates.map(candidateLabel);
      return { text: line(s, 'disambiguate', { places: labels.join(` ${line(s, 'orWord')} `) }), options: chips(labels, s.placeCandidates.map((_, i) => `__cand:${i}`)).concat(chips([OTHER_PLACE_CHIP[s.lang]])) };
    }
    if (step === 'placeLandmark') return { text: line(s, 'placeLandmark', { area: s.area }), options: chips([NO_LANDMARK_CHIP[s.lang]], ['no']).concat(locationChips) };
    if (step === 'injury') return { text: variant === 'again' ? `${line(s, 'yesNoOnly')} ${line(s, 'askInjury')}` : line(s, 'askInjury'), options: yesNoChips };
    if (step === 'correction') return { text: line(s, 'correction'), options: chips(CORRECTION_CHIP[s.lang]) };
    // readback
    const values = { cat: catAll(s), injury: s.injury ? line(s, 'readbackInjury') : '' };
    const text = s.place?.precision === 'area' ? line(s, 'readbackArea', { ...values, area: s.place.area })
      : s.place ? line(s, 'readback', { ...values, place: placeName(s, s.place) }) : line(s, 'readbackNoPlace', values);
    return { text: variant === 'again' ? `${line(s, 'yesNoOnly')} ${text}` : text, options: yesNoChips };
  }

  function ask(s, step, prefix = '', variant) {
    s.step = step;
    const q = question(s, step, variant);
    return reply(s, [prefix, q.text].filter(Boolean).join(' '), q.options);
  }

  // `action` asks the browser to do something: 'requestLocation' (GPS) or 'pickOnMap'.
  function reply(s, text, options = [], action = null) {
    s.turns.push({ role: 'agent', text, at: new Date().toISOString() });
    return {
      sessionId: s.id, reply: text, language: s.lang, step: s.step, options, done: s.done, action,
      slots: {
        category: s.category, extra: s.extra, place: s.place?.name || (s.placeSkipped ? 'Needs review' : s.area ? `${s.area} (area)` : null), ward: s.place?.area || s.area || null,
        lat: s.place?.lat ?? s.areaPoint?.lat ?? null, lng: s.place?.lng ?? s.areaPoint?.lng ?? null, precision: s.place?.precision || (s.area ? 'area' : null),
        candidates: s.step === 'placeConfirm' ? s.placeCandidates : [],
        injury: s.injury, emergency: s.emergency, language: s.lang, method: s.method
      },
      ticket: s.ticket, tickets: s.tickets, duplicate: s.duplicate, endReason: s.endReason
    };
  }

  // Files one ticket per reported problem (usually one; "road and water" gives two).
  function finish(s, { needsReview, endReason }) {
    const transcript = userText(s);
    const results = (categories(s).length ? categories(s) : ['other']).map(category => fileReport({
      category, place: s.place, injury: Boolean(s.injury), emergency: s.emergency,
      language: s.lang, transcript, needsReview, address: s.addressText.join(' | '), channel: 'voice'
    }));
    const { ticket, duplicate } = results[0];
    Object.assign(s, { done: true, step: 'done', ticket, tickets: results.map(r => r.ticket), duplicate, endReason });
    const ids = results.map(r => r.ticket.id).join(', ');
    logCall({ ticketId: ids, language: s.lang, script: transcript, result: needsReview ? 'Needs human review: staff to call back in 30 min' : (results.length > 1 ? `${results.length} tickets filed` : duplicate ? 'Added to existing ticket' : 'New ticket filed') });
    return { ticket, duplicate, results };
  }

  function submit(s) {
    const { ticket, duplicate, results } = finish(s, { needsReview: false, endReason: 'filed' });
    if (results.length > 1) return reply(s, line(s, 'confirmedMulti', { count: results.length, ids: results.map(r => r.ticket.id).join(', ') }));
    const days = Math.max(1, Math.ceil((new Date(ticket.deadline) - Date.now()) / 86400000));
    return reply(s, duplicate ? line(s, 'confirmedDuplicate', { id: ticket.id, count: ticket.reporters.length }) : line(s, 'confirmedNew', { id: ticket.id, days, dayWord: days === 1 ? 'day' : 'days' }));
  }

  function handOff(s) {
    const { ticket } = finish(s, { needsReview: true, endReason: 'human' });
    return reply(s, line(s, 'human', { id: ticket.id }));
  }

  function onSilence(s) {
    s.silences++;
    if (s.silences < 2) { const q = question(s, s.step === 'complaint' ? 'category' : s.step); return reply(s, line(s, 'areYouThere'), s.step === 'complaint' ? [] : q.options); }
    Object.assign(s, { done: true, step: 'done', endReason: 'silence' });
    logCall({ ticketId: s.ticket?.id || '—', language: s.lang, script: userText(s) || '(no speech)', result: 'No response: callback scheduled' });
    return reply(s, line(s, 'silenceEnd'));
  }

  // A question that went unanswered: re-ask, then offer numbered options, then hand off.
  function failed(s, step, prefix, unclear, generic) {
    const count = s.retries[step] = (s.retries[step] || 0) + 1;
    if (step === 'complaint' || step === 'category') {
      if (count >= 3) return handOff(s);
      if (count === 2) return ask(s, 'category', prefix, 'options');
      if (unclear) return ask(s, step, [prefix, line(s, 'unclear')].filter(Boolean).join(' '));
      return ask(s, 'category', prefix, 'again');
    }
    if (step === 'place') {
      // Not found: ask for the mohalla or PIN code; then offer GPS / map pin / skip; then file it
      // as "Location needs review" so the citizen is never stuck.
      if (count === 1) return ask(s, 'place', prefix, generic ? 'generic' : 'again');
      if (count === 2) return ask(s, 'place', prefix, 'fallback');
      s.placeSkipped = true;
      return ask(s, nextStep(s), prefix);
    }
    if (step === 'placeConfirm') {
      if (count === 1) return ask(s, 'placeConfirm', prefix); // ask "which one?" once more
      s.placeCandidates = []; s.retries.place = 1;
      return ask(s, 'place', prefix, 'again');
    }
    if (step === 'placeLandmark') {
      s.place = areaPlace(s); // the area is known; the officer pins the exact spot
      return ask(s, nextStep(s), prefix);
    }
    if (step === 'injury') {
      if (count === 1) return ask(s, 'injury', prefix, 'again');
      s.injury = false;
      return ask(s, nextStep(s), prefix);
    }
    if (count >= 3) return handOff(s); // readback / correction
    return ask(s, step, prefix, 'again');
  }

  // ---------- "Where is my complaint?" ----------
  const ticketPlace = (s, t) => t.landmark === 'Location needs review' ? t.ward : (t.locationPrecision === 'area' ? t.ward : placeName(s, { name: t.landmark, area: t.ward }));
  function statusReply(s, id) {
    const t = id && getTicket(id);
    if (!t) {
      const tries = s.retries.statusId = (s.retries.statusId || 0) + 1;
      s.step = 'statusId';
      if (tries > 2) { Object.assign(s, { done: true, step: 'done', endReason: 'status' }); return reply(s, line(s, 'statusEnd')); }
      return reply(s, id ? line(s, 'ticketNotFound', { id }) : line(s, 'askTicketId'), (s.knownTickets || []).slice(-3).map(k => ({ label: k, value: k })));
    }
    const date = new Date(t.deadline).toLocaleDateString(LOCALES[s.lang] || 'en-IN', { day: 'numeric', month: 'long' });
    const report = line(s, 'statusReport', { id: t.id, cat: catPhrase(s, t.category), place: ticketPlace(s, t), status: (STATUS_NAME[t.status] || STATUS_NAME.New)[s.lang], count: t.reporters.length, date });
    s.ticket = t;
    const late = overdueDays(t);
    if (late > 0 && OPEN_STATUSES.includes(t.status)) {
      // Deadline missed: offer the appeal right here, by voice.
      s.step = 'appealConsent'; s.appealTicket = t.id;
      return reply(s, `${report} ${line(s, 'statusOverdue', { days: late })}`, chips(YES_NO_CHIP[s.lang]));
    }
    Object.assign(s, { done: true, step: 'done', endReason: 'status' });
    return reply(s, `${report} ${line(s, 'statusEnd')}`);
  }
  async function onAppealConsent(s, text) {
    const answer = await answerOf(text);
    const t = getTicket(s.appealTicket);
    if (answer === 'yes' && t) {
      appeal(t, text, s.lang);
      Object.assign(s, { done: true, step: 'done', endReason: 'appeal', ticket: getTicket(t.id) });
      return reply(s, line(s, 'appealDone', { id: t.id }));
    }
    if (answer === 'no' || (s.retries.appeal = (s.retries.appeal || 0) + 1) > 1) {
      Object.assign(s, { done: true, step: 'done', endReason: 'status' });
      return reply(s, line(s, 'appealDeclined'));
    }
    return reply(s, `${line(s, 'yesNoOnly')} ${line(s, 'statusOverdue', { days: overdueDays(t) })}`, chips(YES_NO_CHIP[s.lang]));
  }
  // A status question: a ticket number with "status"-like words (or nothing else), or "my
  // complaint" words from a citizen who has filed before in this browser.
  function statusIntent(s, text) {
    const id = ticketIdIn(text);
    const asks = matchesAny(text, STATUS_TERMS);
    if (s.step === 'statusId') return { id };
    if (id && getTicket(id) && (asks || classify(text) === 'other')) return { id };
    if (asks && classify(text) === 'other' && ['complaint', 'category'].includes(s.step)) return { id: id || (s.knownTickets || []).at(-1) || null };
    return null;
  }

  async function onMessage(s, text, confidence) {
    if (s.step === 'appealConsent') return onAppealConsent(s, text);
    const status = statusIntent(s, text);
    if (status) return statusReply(s, status.id);
    const step = s.step;
    const found = await extract(s, text);
    let prefix = '';
    if (found.emergency && !s.emergency) { s.emergency = true; }
    if (s.emergency && !s.emergencyAnnounced) { s.emergencyAnnounced = true; prefix = line(s, 'emergency'); }
    // In an emergency, don't hold the citizen on "which category?": route it and ask only where.
    if (s.emergency && !s.category && !found.category) found.category = 'other';
    const details = found.category || found.loc.status === 'found' || found.loc.status === 'ambiguous' || found.loc.status === 'area' || found.injury || found.emergency;
    const answered = yesNo(text) || pickNumber(text, 7);

    // "Share my location" / "I'll show it on the map", said or typed: keep any problem mentioned in
    // the same breath, then let the browser fetch the GPS fix or open the map. Not a failure.
    const wantsGps = matchesAny(text, SHARE_LOCATION_TERMS);
    const wantsMap = !wantsGps && matchesAny(text, MAP_TERMS);
    if ((wantsGps || wantsMap) && (!s.place || step === 'readback' || step === 'correction')) {
      if (found.category && !s.category) { s.category = found.category; s.extra = found.extra; }
      if (found.injury) s.injury = true;
      if (!PLACE_STEPS.includes(s.step) && s.category) s.step = 'place';
      return reply(s, [prefix, line(s, wantsGps ? 'sharingLocation' : 'openingMap')].filter(Boolean).join(' '), [], wantsGps ? 'requestLocation' : 'pickOnMap');
    }

    // A question or small talk with no complaint details ("explain the options", "who are you",
    // "namaste"): answer it, then pick up exactly where the conversation was. Not a failure.
    if (!details && !answered && (found.help || found.about || found.greeting || found.thanks)) {
      const answer = [found.greeting && line(s, 'greetBack'), found.thanks && line(s, 'thanksBack'), found.about && line(s, 'about'), found.help && line(s, 'help')].filter(Boolean).join(' ');
      const q = currentQuestion(s);
      return reply(s, [prefix, answer, q.text].filter(Boolean).join(' '), q.options);
    }

    if (step === 'readback' || step === 'correction') {
      // A correction can come with the right details ("nahi, Assi Ghat ke paas hai").
      let changed = false;
      if (found.category && found.category !== s.category) { s.category = found.category; s.extra = found.extra; changed = true; }
      const loc = found.loc;
      if (loc.status === 'found' && loc.place.name !== s.place?.name) { s.place = loc.place; s.placeSkipped = false; s.placeCandidates = []; changed = true; }
      else if (loc.status === 'ambiguous') { s.place = null; s.placeSkipped = false; s.placeCandidates = loc.candidates; changed = true; }
      else if (loc.status === 'area' && loc.area !== s.place?.area && (step === 'correction' || yesNo(text) === 'no')) { s.place = null; s.area = loc.area; s.areaPoint = loc.point; changed = true; }
      if (found.injury && !s.injury) { s.injury = true; changed = true; }
      const answer = await answerOf(text);
      if (step === 'readback' && answer === 'yes' && !changed) return submit(s);
      if (changed) {
        if (++s.corrections > 2) return handOff(s);
        return ask(s, nextStep(s), prefix);
      }
      if (step === 'readback' && answer === 'no') {
        if (++s.corrections > 2) return handOff(s);
        return ask(s, 'correction', prefix);
      }
      if (step === 'correction') {
        // "Yes" here means it was right after all: read it back again.
        if (answer === 'yes') return ask(s, 'readback', prefix);
        // "The place" / "the problem" without new details: clear that slot and ask for it again.
        if (matchesAny(text, PLACE_WORDS)) { s.place = null; s.area = null; s.areaPoint = null; s.placeSkipped = false; s.placeCandidates = []; s.retries.place = 0; return ask(s, 'place', prefix); }
        if (matchesAny(text, PROBLEM_WORDS)) { s.category = null; s.extra = []; s.retries.category = 0; return ask(s, 'category', prefix); }
      }
      return failed(s, step, prefix);
    }

    // Take in whatever the citizen said, whichever question was asked. `progress` means the turn
    // moved the conversation on, so asking the same step again is not a failed answer.
    let progress = false, placeAck = false;
    if (found.category && found.category !== s.category && !s.extra.includes(found.category)) {
      if (!s.category) { s.category = found.category; s.extra = found.extra; progress = true; }
      else if (['category', 'place', 'placeConfirm'].includes(step) && !found.place) {
        // "...and the water too" adds a problem; a different problem on its own replaces it
        // ("actually it's garbage").
        if (found.extra.length || matchesAny(text, CONJUNCTIONS)) s.extra = [...new Set([...s.extra, found.category, ...found.extra])].filter(c => c !== s.category);
        else { s.category = found.category; s.extra = []; }
        progress = true;
      }
    } else if (found.category && !s.category) { s.category = found.category; s.extra = found.extra; progress = true; }
    const loc = found.loc;
    const placeOpen = !s.place || PLACE_STEPS.includes(step);
    if (PLACE_STEPS.includes(step)) s.addressText.push(text); // kept on the ticket for the officer
    const pick = step === 'placeConfirm' && (text.match(/^__cand:(\d+)$/)?.[1] ?? (pickNumber(text, s.placeCandidates.length) ? pickNumber(text, s.placeCandidates.length) - 1 : null));
    if (pick !== null && pick !== false && s.placeCandidates[pick]) {
      s.place = s.placeCandidates[pick]; s.placeCandidates = []; progress = true; placeAck = true;
    } else if (placeOpen && loc.status === 'found') {
      s.place = loc.place; s.placeSkipped = false; s.placeCandidates = []; progress = true; placeAck = step !== 'complaint';
    } else if (placeOpen && loc.status === 'ambiguous') {
      // In the "which one?" step, an area name picks the candidate in that area.
      s.placeCandidates = loc.candidates; s.place = null; progress = true;
    } else if (placeOpen && loc.status === 'area') {
      const inArea = s.placeCandidates.find(c => c.area === loc.area);
      if (inArea) { s.place = inArea; s.placeCandidates = []; placeAck = true; }
      else if (s.area !== loc.area) { s.area = loc.area; s.areaPoint = loc.point; s.placeCandidates = []; }
      progress = true;
    }
    if (found.injury && !s.injury) { s.injury = true; progress = true; }

    if (step === 'category' && !s.category) {
      const n = pickNumber(text, 7);
      if (n) s.category = CATEGORY_ORDER[n - 1];
      // Use the whole conversation as context ("I have a pothole" earlier, "it's bad" now).
      else { const context = classify(userText(s)); if (context !== 'other') s.category = context; }
      if (s.category) progress = true;
    }
    if (step === 'place' && !s.place && matchesAny(text, [...SKIP_PLACE_TERMS, ...OTHER_PLACE_TERMS]) && (s.retries.place || 0) >= 1) { s.placeSkipped = true; progress = true; }
    if (step === 'placeConfirm' && !s.place && !progress) {
      const answer = await answerOf(text);
      // "Yes" to "Did you mean A or B?" means the first (best) suggestion.
      if (answer === 'yes') { s.place = s.placeCandidates[0]; s.placeCandidates = []; progress = true; placeAck = true; }
      else if (answer === 'no' || matchesAny(text, OTHER_PLACE_TERMS)) { s.placeCandidates = []; s.retries.place = 1; return ask(s, 'place', prefix, 'again'); }
    }
    if (step === 'placeLandmark' && !s.place && !progress) {
      // "No landmark" / "don't know": the area is enough; the officer finds the exact spot.
      if (yesNo(text) === 'no' || matchesAny(text, SKIP_PLACE_TERMS)) { s.place = areaPlace(s); progress = true; }
    }
    if (step === 'injury' && s.injury === null) {
      const answer = await answerOf(text);
      if (answer) { s.injury = answer === 'yes'; progress = true; }
    }

    const next = nextStep(s);
    if (step === 'complaint' && !details) {
      // Unclear audio (low recogniser confidence): ask to repeat rather than guess.
      const lowConfidence = typeof confidence === 'number' && confidence > 0 && confidence < 0.6;
      if (lowConfidence) return failed(s, 'complaint', prefix, true);
    }
    if (next === step && step !== 'complaint' && !progress) return failed(s, step, prefix, false, loc.status === 'generic');
    // Acknowledge a newly given place before moving on, so the citizen hears it was understood.
    if (placeAck && s.place && next === 'injury') prefix = [prefix, line(s, 'gotPlace', { place: placeName(s, s.place) })].filter(Boolean).join(' ');
    return ask(s, next, prefix);
  }

  async function handle(body) {
    sweep();
    const event = body.event || 'message';
    const chosen = SUPPORTED.includes(body.language) ? body.language : null;
    let s = sessions.get(body.sessionId);
    if (event === 'start' || !s) {
      s = newSession(chosen || 'hi');
      sessions.set(s.id, s);
      if (event === 'start') return reply(s, line(s, 'greet'));
    }
    s.touched = Date.now();
    // Tickets this browser has filed, so "what about my complaint?" needs no number.
    if (Array.isArray(body.knownTickets)) s.knownTickets = body.knownTickets.filter(k => /^AS-\d+$/.test(k)).slice(-10);
    if (s.done) return reply(s, s.turns.at(-1)?.text || '');
    if (event === 'location' && Number.isFinite(Number(body.lat)) && Number.isFinite(Number(body.lng))) {
      // Shared GPS location or a pin dropped on the map: name it after the nearest landmark/road.
      const lat = Number(body.lat), lng = Number(body.lng), gps = body.source === 'gps';
      const mapChips = chips(LOCATION_CHIPS[s.lang].slice(1, 2), ['__map__']);
      // Testing from another city (or a wrong fix): don't file a place outside Varanasi.
      if (geo.metres(VARANASI_CENTRE, { lat, lng }) > VARANASI_RADIUS_M) return reply(s, line(s, 'locationOutside'), mapChips);
      const near = geo.nearest(lat, lng);
      const rough = gps && Number(body.accuracy) > ROUGH_LOCATION_M;
      s.place = rough && near.area
        ? { name: near.area, area: near.area, lat, lng, precision: 'area', source: `approximate browser location (±${Math.round(body.accuracy)} m)` }
        : { name: near.landmark?.name || near.road?.name || near.area || 'Pinned location', area: near.area, lat, lng, precision: gps ? 'gps' : 'pin', source: gps ? 'shared GPS location' : 'pin on map' };
      s.placeCandidates = []; s.placeSkipped = false;
      s.turns.push({ role: 'user', text: `[${s.place.source}: ${lat.toFixed(5)}, ${lng.toFixed(5)}]`, at: new Date().toISOString() });
      const ack = s.place.precision === 'area' ? line(s, 'gotArea', { area: s.place.area }) : line(s, 'gotPlace', { place: placeName(s, s.place) });
      return ask(s, nextStep(s), ack);
    }
    if (event === 'locationFailed') {
      // Permission refused, no GPS, or a timeout: offer the map, or the area name by voice.
      const q = currentQuestion(s);
      return reply(s, line(s, 'locationFailed'), chips(LOCATION_CHIPS[s.lang].slice(1, 2), ['__map__']).concat(q.options.filter(o => !o.value.startsWith('__'))));
    }
    if (event === 'language' && SUPPORTED.includes(body.detected)) {
      // The citizen spoke another language than the recogniser expected: switch, ask to repeat.
      s.lang = body.detected;
      const q = s.step === 'complaint' ? { text: '', options: [] } : question(s, s.step);
      return reply(s, [line(s, 'switchLanguage'), q.text].filter(Boolean).join(' '), q.options);
    }
    const text = String(body.text || '').trim().slice(0, 1000);
    if (event === 'silence' || !text) return onSilence(s);
    s.silences = 0;
    s.turns.push({ role: 'user', text, at: new Date().toISOString() });
    updateLanguage(s, text, body.speechLanguage, body.heardLanguage);
    return onMessage(s, text, typeof body.confidence === 'number' ? body.confidence : undefined);
  }

  // Call scripts for the server: a line in the resident's language, filled in for a ticket.
  function scriptFor(t, key, lang) {
    const s = { lang: LINES[key][lang] ? lang : 'hi' };
    return line(s, key, { id: t.id, cat: catPhrase(s, t.category), place: ticketPlace(s, t) });
  }

  return { handle, reset: () => sessions.clear(), scriptFor, detectLanguage, yesNo, isUnsure, pickNumber };
};
