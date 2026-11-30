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
const { LINES, CATEGORY_PHRASE, CATEGORY_CHIP, PLACE_NAME, YES_NO_CHIP, OTHER_PLACE_CHIP, CORRECTION_CHIP } = require('./agent-lines');

const SUPPORTED = ['hi', 'en', 'ta', 'bn', 'mr'];
const CATEGORY_ORDER = ['pothole', 'water', 'garbage', 'streetlight', 'power', 'drain', 'ration'];
const PLACE_ORDER = ['Hanuman Mandir', 'Assi Ghat', 'Lanka Crossing', 'Godowlia Crossing', 'BHU Gate'];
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
// "No" words win, so "theek nahi" (not okay) and "nahi ji" read as no.
function yesNo(text) {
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
const HELP_TERMS = ['explain', 'what can', 'which problem*', 'what problem*', 'what kind', 'help', 'how does', 'how do', 'what should', 'confused', 'options', 'detail', 'samjhao', 'samjha do', 'samjhaiye', 'kya kya', 'kaise', 'madad', 'matlab', 'kya bolun', 'समझाइए', 'समझाओ', 'समझा दो', 'मदद', 'क्या क्या', 'कैसे', 'मतलब', 'विस्तार', 'விளக்க*', 'உதவி', 'எப்படி', 'என்ன என்ன', 'বুঝিয়ে', 'সাহায্য', 'কীভাবে', 'কী কী', 'समजावून', 'मदत', 'कसे', 'काय काय'];
const ABOUT_TERMS = ['who are you', 'kaun ho', 'kaun hai', 'aap kaun', 'your name', 'naam kya', 'कौन हो', 'कौन हैं', 'नाम क्या', 'யார் நீங்கள்', 'நீங்கள் யார்', 'তুমি কে', 'আপনি কে', 'तुम्ही कोण', 'कोण आहात'];
const GREETING_TERMS = ['hello', 'hi', 'hey', 'namaste', 'namaskar', 'pranam', 'good morning', 'good evening', 'नमस्ते', 'नमस्कार', 'प्रणाम', 'vanakkam', 'வணக்கம்', 'নমস্কার'];
const THANKS_TERMS = ['thank*', 'dhanyavad', 'dhanyawad', 'shukriya', 'धन्यवाद', 'शुक्रिया', 'நன்றி', 'ধন্যবাদ'];
// "Road and water": a second problem counts only when it is listed with a conjunction. Water also
// needs a word that is specifically about supply, because 'paani' is usually a symptom ('gaddhe
// mein paani', water in the pothole), except in a short list such as "road and water".
const CONJUNCTIONS = ['and', 'also', 'aur', 'bhi', 'tatha', 'और', 'भी', 'तथा', 'आणि', 'मग', 'மற்றும்', 'உம்', 'এবং', 'আর', 'ও'];
const STRONG_WATER = ['leak*', 'pipe*', 'pipeline*', 'nal', 'tap', 'supply', 'tanker', 'नल', 'पाइप*', 'सप्लाई', 'लीक', 'குழாய்*', 'পাইপ*', 'নল*'];
// Generic place words point at a few landmarks: "temple ghat" → Hanuman Mandir or Assi Ghat?
const PLACE_HINTS = [
  { terms: ['mandir', 'temple', 'मंदिर', 'மந்திர்', 'கோவில்', 'মন্দির'], places: ['Hanuman Mandir'] },
  { terms: ['ghat', 'घाट', 'காட்', 'ঘাট'], places: ['Assi Ghat'] },
  { terms: ['crossing', 'chauraha', 'chowk', 'चौराहा', 'चौक', 'சந்திப்பு', 'ক্রসিং', 'মোড়'], places: ['Lanka Crossing', 'Godowlia Crossing'] },
  { terms: ['gate', 'university', 'gate ke', 'गेट', 'विश्वविद्यालय', 'கேட்', 'গেট'], places: ['BHU Gate'] }
];

function fill(template, values) { return template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? ''); }

module.exports = function createAgent(deps) {
  const { classify, classifyAll, resolveLandmark, matchesAny, injuryTerms, emergencyTerms, landmarks, fileReport, logCall, modelCategory, modelYesNo } = deps;
  // Word lists first (instant, precise); the model only for answers they don't cover.
  async function answerOf(text) {
    const answer = yesNo(text);
    if (answer || !modelYesNo || words(text).length < 2) return answer;
    return modelYesNo(text).catch(() => null);
  }
  const sessions = new Map();
  const placeByName = name => landmarks.find(l => l.name === name) || null;

  function sweep() {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [id, s] of sessions) if (s.touched < cutoff) sessions.delete(id);
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  }

  function newSession(lang) {
    return {
      id: crypto.randomUUID(), lang, step: 'complaint', touched: Date.now(), turns: [],
      category: null, extra: [], place: null, placeSkipped: false, placeCandidates: [], injury: null, emergency: false, emergencyAnnounced: false,
      retries: {}, corrections: 0, silences: 0, method: 'keywords', done: false, ticket: null, tickets: [], duplicate: false, endReason: null
    };
  }

  const line = (s, key, values = {}) => fill(LINES[key][s.lang] || LINES[key].en, values);
  const catPhrase = (s, category) => (CATEGORY_PHRASE[category] || CATEGORY_PHRASE.other)[s.lang];
  // "a pothole and a water supply problem" when the citizen reported two things.
  const catAll = s => [s.category, ...s.extra].map(c => catPhrase(s, c)).join(` ${line(s, 'andWord')} `);
  const categories = s => [s.category, ...s.extra].filter(Boolean);
  const placeName = (s, place) => PLACE_NAME[place.name]?.[s.lang] || place.name;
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

  // Landmarks a generic place word could mean ("ghat" → Assi Ghat), when no landmark was named.
  function placeHints(text) {
    const names = PLACE_HINTS.filter(h => matchesAny(text, h.terms)).flatMap(h => h.places);
    return [...new Set(names)];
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
    const place = resolveLandmark(text);
    return {
      category, extra,
      place,
      hints: place ? [] : placeHints(text),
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
    if (!s.place && !s.placeSkipped) return s.placeCandidates.length ? 'placeConfirm' : 'place';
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
    if (step === 'place') {
      const placeChips = chips(PLACE_ORDER.map(name => PLACE_NAME[name][s.lang]), PLACE_ORDER).concat(chips([OTHER_PLACE_CHIP[s.lang]]));
      return { text: variant === 'options' ? line(s, 'askPlaceOptions') : line(s, 'askPlace', { cat: catAll(s) }), options: placeChips };
    }
    if (step === 'placeConfirm') {
      const names = s.placeCandidates.map(name => PLACE_NAME[name]?.[s.lang] || name);
      return { text: line(s, 'disambiguate', { places: names.join(` ${line(s, 'orWord')} `) }), options: chips(names, s.placeCandidates).concat(chips([OTHER_PLACE_CHIP[s.lang]])) };
    }
    if (step === 'injury') return { text: variant === 'again' ? `${line(s, 'yesNoOnly')} ${line(s, 'askInjury')}` : line(s, 'askInjury'), options: yesNoChips };
    if (step === 'correction') return { text: line(s, 'correction'), options: chips(CORRECTION_CHIP[s.lang]) };
    // readback
    const values = { cat: catAll(s), injury: s.injury ? line(s, 'readbackInjury') : '' };
    const text = s.place ? line(s, 'readback', { ...values, place: placeName(s, s.place) }) : line(s, 'readbackNoPlace', values);
    return { text: variant === 'again' ? `${line(s, 'yesNoOnly')} ${text}` : text, options: yesNoChips };
  }

  function ask(s, step, prefix = '', variant) {
    s.step = step;
    const q = question(s, step, variant);
    return reply(s, [prefix, q.text].filter(Boolean).join(' '), q.options);
  }

  function reply(s, text, options = []) {
    s.turns.push({ role: 'agent', text, at: new Date().toISOString() });
    return {
      sessionId: s.id, reply: text, language: s.lang, step: s.step, options, done: s.done,
      slots: {
        category: s.category, extra: s.extra, place: s.place?.name || (s.placeSkipped ? 'Needs review' : null), ward: s.place?.ward || null,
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
      language: s.lang, transcript, needsReview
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
  function failed(s, step, prefix, unclear) {
    const count = s.retries[step] = (s.retries[step] || 0) + 1;
    if (step === 'complaint' || step === 'category') {
      if (count >= 3) return handOff(s);
      if (count === 2) return ask(s, 'category', prefix, 'options');
      if (unclear) return ask(s, step, [prefix, line(s, 'unclear')].filter(Boolean).join(' '));
      return ask(s, 'category', prefix, 'again');
    }
    if (step === 'place') {
      if (count === 1) return ask(s, 'place', prefix, 'options');
      s.placeSkipped = true; // the officer places the pin; don't keep the citizen stuck
      return ask(s, nextStep(s), prefix);
    }
    if (step === 'placeConfirm') {
      // Not one of the suggestions: list all known landmarks once, then let the officer place it.
      s.placeCandidates = [];
      s.retries.place = 1;
      return ask(s, 'place', prefix, 'options');
    }
    if (step === 'injury') {
      if (count === 1) return ask(s, 'injury', prefix, 'again');
      s.injury = false;
      return ask(s, nextStep(s), prefix);
    }
    if (count >= 3) return handOff(s); // readback / correction
    return ask(s, step, prefix, 'again');
  }

  async function onMessage(s, text, confidence) {
    const step = s.step;
    const found = await extract(s, text);
    let prefix = '';
    if (found.emergency && !s.emergency) { s.emergency = true; }
    if (s.emergency && !s.emergencyAnnounced) { s.emergencyAnnounced = true; prefix = line(s, 'emergency'); }
    // In an emergency, don't hold the citizen on "which category?": route it and ask only where.
    if (s.emergency && !s.category && !found.category) found.category = 'other';
    const details = found.category || found.place || found.hints.length || found.injury || found.emergency;
    const answered = yesNo(text) || pickNumber(text, 7);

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
      if (found.place && found.place !== s.place) { s.place = found.place; s.placeSkipped = false; s.placeCandidates = []; changed = true; }
      else if (!found.place && found.hints.length && (step === 'correction' || yesNo(text) === 'no')) { s.place = null; s.placeSkipped = false; s.placeCandidates = found.hints; changed = true; }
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
        if (matchesAny(text, PLACE_WORDS)) { s.place = null; s.placeSkipped = false; s.placeCandidates = []; s.retries.place = 0; return ask(s, 'place', prefix); }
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
    if (found.place && found.place !== s.place) {
      s.place = found.place; s.placeSkipped = false; s.placeCandidates = []; progress = true; placeAck = step !== 'complaint';
    } else if (!s.place && found.hints.length && !s.placeCandidates.length) {
      s.placeCandidates = found.hints; progress = true;
    }
    if (found.injury && !s.injury) { s.injury = true; progress = true; }

    if (step === 'category' && !s.category) {
      const n = pickNumber(text, 7);
      if (n) s.category = CATEGORY_ORDER[n - 1];
      // Use the whole conversation as context ("I have a pothole" earlier, "it's bad" now).
      else { const context = classify(userText(s)); if (context !== 'other') s.category = context; }
      if (s.category) progress = true;
    }
    if (step === 'place' && !s.place) {
      const n = pickNumber(text, 5);
      if (n) { s.place = placeByName(PLACE_ORDER[n - 1]); progress = true; placeAck = true; }
      else if (matchesAny(text, OTHER_PLACE_TERMS)) { s.placeSkipped = true; progress = true; }
    }
    if (step === 'placeConfirm' && !s.place) {
      const n = pickNumber(text, s.placeCandidates.length);
      const answer = await answerOf(text);
      if (n) s.place = placeByName(s.placeCandidates[n - 1]);
      else if (answer === 'yes' && s.placeCandidates.length === 1) s.place = placeByName(s.placeCandidates[0]);
      else if (answer === 'no' || matchesAny(text, OTHER_PLACE_TERMS)) { s.placeCandidates = []; s.retries.place = 1; return ask(s, 'place', prefix, 'options'); }
      if (s.place) { s.placeCandidates = []; progress = true; placeAck = true; }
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
    if (next === step && step !== 'complaint' && !progress) return failed(s, step, prefix);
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
    if (s.done) return reply(s, s.turns.at(-1)?.text || '');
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

  return { handle, detectLanguage, yesNo, pickNumber };
};
