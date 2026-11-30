// Voice conversation with the Awaaz Setu agent.
//
// Hands-free loop: the agent speaks → the mic opens by itself → the citizen speaks → the
// transcript goes to /api/chat → the agent replies in the citizen's language → repeat until the
// ticket is filed. Tapping the mic while the agent talks interrupts it (barge-in). Answer buttons
// and a text box make every step possible without a microphone too.
//
// Speech-to-text: the browser's own recogniser (Chrome / Edge) for low-delay turns. In "Auto
// detect" mode, or in browsers without one, the clip goes to the local Whisper service instead.
(() => {
  const LOCALES = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
  const NAMES = { hi: 'Hindi', en: 'English', ta: 'Tamil', bn: 'Bengali', mr: 'Marathi' };
  const CATEGORY = { pothole: 'Pothole / road', water: 'Water', garbage: 'Garbage', streetlight: 'Streetlight', power: 'Power cut', drain: 'Drain', ration: 'Ration / pension', other: 'Other civic issue' };
  const STATUS = {
    idle: 'Tap the mic and start talking',
    listening: 'Listening… take your time. Tap the mic when you are done',
    transcribing: 'Converting your voice to text…',
    detecting: 'Checking which language you spoke…',
    thinking: 'Understanding…',
    speaking: 'Speaking… tap the mic to interrupt',
    paused: 'Paused. Tap the mic to speak',
    done: 'Done. Tap the mic to report another problem'
  };
  const SPEECH_ERRORS = {
    'not-allowed': 'Microphone access is blocked. Allow it in the browser, or type below.',
    'service-not-allowed': 'Microphone access is blocked. Allow it in the browser, or type below.',
    'audio-capture': 'No microphone was found. You can type below instead.',
    network: 'Browser speech needs an internet connection. You can type below instead.'
  };

  // handsFree: the mic reopens after every agent reply (voice mode). Typing alone leaves it off.
  // lang: the language the agent replies in. recogLang: the language the browser recogniser listens
  // for; it starts from the picker and follows the language detected in the citizen's voice.
  const chat = { sessionId: null, lang: 'hi', recogLang: 'hi', lidConfirmed: 0, active: false, handsFree: false, done: false, busy: false, listening: false, typed: false };
  const chatEl = $('chat');
  const selectedLanguage = () => $('language').value;

  // ---------- chat window ----------
  function bubble(role, text, meta) {
    const el = document.createElement('div');
    el.className = `bubble ${role}`;
    el.innerHTML = `<div class="bubble-text"></div>${meta ? '<div class="bubble-meta"></div>' : ''}`;
    el.querySelector('.bubble-text').textContent = text;
    if (meta) el.querySelector('.bubble-meta').textContent = meta;
    chatEl.appendChild(el);
    chatEl.scrollTop = chatEl.scrollHeight;
    return el;
  }
  let interimEl = null;
  function showInterim(text) {
    if (!interimEl) interimEl = bubble('user interim', '');
    interimEl.querySelector('.bubble-text').textContent = text || '…';
    chatEl.scrollTop = chatEl.scrollHeight;
  }
  function clearInterim() { interimEl?.remove(); interimEl = null; }
  let typingEl = null;
  function showTyping(on) {
    if (on && !typingEl) { typingEl = bubble('agent typing', '•••'); }
    if (!on) { typingEl?.remove(); typingEl = null; }
  }
  function setStatus(key) {
    $('voiceStatus').textContent = STATUS[key];
    $('micBtn').dataset.state = key;
    $('micBtn').setAttribute('aria-label', STATUS[key]);
  }
  function renderOptions(options) {
    const box = $('quickReplies');
    box.innerHTML = '';
    for (const option of options || []) {
      const b = document.createElement('button');
      b.className = 'chip'; b.type = 'button'; b.textContent = option.label;
      b.onclick = () => option.value === '__gps__' ? shareLocation(option.label) : option.value === '__map__' ? pickOnMap(option.label) : sendUser(option.value, option.label);
      box.appendChild(b);
    }
  }

  // Location fallbacks: the phone's/browser's GPS, or a tap on the map. Both go to the agent as a
  // 'location' event, and it names the spot after the nearest landmark or road.
  function sendLocation(lat, lng, source, label, accuracy) {
    if (chat.busy) return;
    window.AwaazVoice?.stop(); stopListening(true);
    bubble('user', label, `${lat.toFixed(5)}, ${lng.toFixed(5)}${accuracy ? ` · ±${Math.round(accuracy)} m` : ''}`);
    callAgent({ event: 'location', lat, lng, source, accuracy });
  }
  function shareLocation(label = '📍 My location') {
    if (!navigator.geolocation) { toast('This browser cannot share location.'); return callAgent({ event: 'locationFailed', reason: 'unsupported' }); }
    window.AwaazVoice?.stop(); stopListening(true);
    setStatus('thinking'); $('voiceStatus').textContent = 'Getting your location…';
    navigator.geolocation.getCurrentPosition(
      pos => sendLocation(pos.coords.latitude, pos.coords.longitude, 'gps', label, pos.coords.accuracy),
      err => {
        toast(err.code === 1 ? 'Location permission was refused.' : 'Could not get your location.');
        // Tell the agent, so it offers the map or asks for the area name, in the citizen's language.
        callAgent({ event: 'locationFailed', reason: err.code === 1 ? 'denied' : 'unavailable' });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }
  // The agent asked the browser to act on a spoken request ("share my location", "map pe dikhata hoon").
  function runAction(action) {
    if (action === 'requestLocation') shareLocation();
    else if (action === 'pickOnMap') pickOnMap('🗺 Marked on map');
  }
  function pickOnMap(label) {
    window.AwaazVoice?.stop(); stopListening(true);
    if (!startMapPick((lat, lng) => sendLocation(lat, lng, 'map', label))) toast('The map is not available.');
    else toast('Tap the spot on the map');
  }
  function renderSlots(slots) {
    const yesNo = v => v === true ? 'Yes' : v === false ? 'No' : '—';
    const items = [
      ['Problem', slots?.category ? [slots.category, ...(slots.extra || [])].map(c => CATEGORY[c] || c).join(' + ') : '—', !!slots?.category],
      ['Place', slots?.candidates?.length ? `${slots.candidates.length} matches, which one?` : slots?.place ? `${slots.place}${slots.ward && slots.ward !== slots.place && !String(slots.place).includes(slots.ward) ? ` · ${slots.ward}` : ''}` : '—', !!slots?.place && slots.precision !== 'area'],
      ['Injury', yesNo(slots?.injury), slots?.injury !== null && slots?.injury !== undefined],
      ['Language', NAMES[slots?.language] || '—', !!slots?.language]
    ];
    $('slotBar').innerHTML = items.map(([k, v, ok]) => `<span class="slot ${ok ? 'ok' : ''}"><small>${esc(k)}</small>${esc(v)}</span>`).join('')
      + (slots?.emergency ? '<span class="slot alert"><small>Alert</small>Emergency · call 112</span>' : '');
  }

  // ---------- talking to the agent ----------
  async function callAgent(payload) {
    const epoch = chat.epoch; // a reply that arrives after "Reset demo" is dropped
    chat.busy = true; setStatus('thinking'); showTyping(true); renderOptions([]);
    try {
      const knownTickets = loadMine().map(r => r.ticketId);
      const data = await api('/api/chat', { method: 'POST', body: JSON.stringify({ sessionId: chat.sessionId, language: selectedLanguage(), knownTickets, ...payload }) });
      if (epoch !== chat.epoch) return;
      showTyping(false);
      await agentTurn(data);
      chat.busy = false;
      // After the agent has said "Okay, getting your location", actually fetch it (or open the map).
      if (data.action) runAction(data.action);
    } catch (e) {
      showTyping(false); toast(e.message); setStatus('paused');
    } finally { chat.busy = false; }
  }

  async function agentTurn(data) {
    chat.sessionId = data.sessionId; chat.lang = data.language || chat.lang;
    // Without voice-based detection (or after typing), listen next in the language just used.
    if (!lidAvailable() || chat.typed) chat.recogLang = chat.lang;
    const hasVoice = window.AwaazVoice?.hasVoice(chat.lang);
    bubble('agent', data.reply, hasVoice === false ? `${NAMES[chat.lang] || ''} · text only` : NAMES[chat.lang]);
    renderSlots(data.slots); renderOptions(data.options);
    if (!data.done) showLivePlace(data.slots);
    if (data.done) showOutcome(data);
    if (!hasVoice) { await new Promise(r => setTimeout(r, 900)); }
    else {
      setStatus('speaking');
      const result = await window.AwaazVoice.speak(data.reply, chat.lang);
      if (result.interrupted) return; // the citizen tapped the mic; listening has already started
    }
    if (data.done) { chat.active = false; chat.done = true; releaseMic(); setStatus('done'); return; }
    if (data.action) return; // fetching the location / waiting for a map tap continues the conversation
    // The reply has been spoken, so this turn is over: clear "busy" before opening the mic.
    // (agentTurn runs inside callAgent, which only clears it afterwards, and listen() refuses to
    // start while busy — so without this the mic never opened by itself.)
    chat.busy = false;
    if (chat.active && chat.handsFree) listen(); else setStatus('paused');
  }

  function sendUser(text, display, extra = {}) {
    text = String(text || '').trim();
    if (!text || chat.busy) return;
    if (chat.done) reset();
    chat.active = true;
    window.AwaazVoice?.stop(); stopListening(true);
    bubble('user', display || text, extra.meta);
    chat.typed = extra.meta === 'typed';
    const { meta, ...payload } = extra;
    callAgent({ event: 'message', text, ...payload });
  }

  function reset() {
    chatEl.innerHTML = ''; $('result').classList.remove('show'); renderSlots(null); renderOptions([]);
    const picked = selectedLanguage();
    Object.assign(chat, { sessionId: null, done: false, lidConfirmed: 0, recogLang: picked === 'auto' ? 'hi' : picked });
    $('detectedLang').textContent = picked === 'auto' ? 'Detecting automatically' : `Starting in ${NAMES[picked]}, auto-detect on`;
  }
  function start() {
    reset();
    Object.assign(chat, { active: true, handsFree: true });
    callAgent({ event: 'start' });
  }

  // Tickets this browser filed (ticket + reporter id + language): the phone rings for their
  // updates, and "what about my complaint?" needs no ticket number.
  const MY_KEY = 'awaazMyReports';
  function loadMine() { try { return JSON.parse(localStorage.getItem(MY_KEY) || '[]'); } catch { return []; } }
  function saveMine(list) { try { localStorage.setItem(MY_KEY, JSON.stringify(list.slice(-20))); } catch { /* private mode: calls just won't ring */ } }
  window.awaazMyReports = loadMine;

  function showOutcome(data) {
    const t = data.ticket;
    if (data.endReason === 'status' || data.endReason === 'appeal') {
      // A status question (or an appeal by voice): show the ticket, don't file anything.
      if (!t) return;
      state.selected = t.id;
      $('result').innerHTML = `<b>${esc(t.id)} · ${esc(t.status)}</b><br>${esc(CATEGORY[t.category] || t.category)} · ${esc(t.landmark)} · ${t.reporters.length} resident${t.reporters.length > 1 ? 's' : ''} · due ${new Date(t.deadline).toLocaleDateString()}`;
      $('result').classList.add('show'); showReportOnMap(t); refresh();
      return;
    }
    if (!t) { $('result').innerHTML = '<b>No ticket filed.</b> We will call you back.'; $('result').classList.add('show'); return; }
    state.selected = t.id;
    const all = data.tickets?.length ? data.tickets : [t];
    // The newest reporter on each ticket is this citizen.
    saveMine([...loadMine(), ...all.map(x => ({ ticketId: x.id, reporterId: x.reporters.at(-1)?.id, lang: data.language }))]);
    const lines = all.length > 1 ? [
      `<b>${all.length} tickets registered</b>`,
      ...all.map(x => `${esc(x.id)} · ${esc(CATEGORY[x.category] || x.category)} → ${esc(x.department)} · ${x.reporters.length} resident${x.reporters.length > 1 ? 's' : ''}`)
    ] : [
      `<b>${data.duplicate ? 'Added to existing ticket' : 'New ticket registered'} · ${esc(t.id)}</b>`,
      data.duplicate ? `${t.reporters.length} residents have now reported this.` : `Sent to ${esc(t.department)} · due ${new Date(t.deadline).toLocaleDateString()}.`,
      data.endReason === 'human' ? 'A staff member will call back within 30 minutes.' : '',
      t.emergency ? '<b>Emergency: please call 112 now.</b>' : ''
    ].filter(Boolean);
    $('result').innerHTML = lines.join('<br>');
    $('result').classList.add('show');
    $('mapCaption').textContent = `${t.landmark} · ${t.ward}`;
    showReportOnMap(t); refresh();
  }

  // ---------- listening ----------
  // Every turn: the browser's recogniser transcribes (fast), while the same audio is recorded and
  // sent to the small local Whisper language-ID model. If the citizen is speaking a different
  // language than the recogniser was set to, the agent switches: it re-transcribes the clip with
  // local Whisper when that is running, or asks the citizen to repeat in the detected language.
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const lidAvailable = () => canRecord && typeof lidReady !== 'undefined' && lidReady;
  const whisperAvailable = () => canRecord && typeof speechReady !== 'undefined' && speechReady;
  const wordCount = text => text.split(/\s+/).filter(Boolean).length;
  // Could the recogniser's text be a correct transcript of this language? Tamil speech run through
  // a Hindi recogniser comes back as (wrong) Devanagari, so it must be transcribed again.
  function scriptFits(text, lang) {
    if (lang === 'ta') return /[஀-௿]/.test(text);
    if (lang === 'bn') return /[ঀ-৿]/.test(text);
    if (lang === 'en') return !/[ऀ-ॿ஀-௿ঀ-৿]/.test(text);
    return !/[஀-௿ঀ-৿]/.test(text); // hi, mr: Devanagari or Hinglish in Latin
  }

  let micStream = null;
  async function getMicStream() {
    if (micStream?.active) return micStream;
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } });
    return micStream;
  }
  function releaseMic() { micStream?.getTracks().forEach(t => t.stop()); micStream = null; }

  // Records alongside the browser recogniser, only to identify the language afterwards.
  async function startSideRecording() {
    try {
      const recorder = new MediaRecorder(await getMicStream()), chunks = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.start(250);
      const blob = () => new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      return {
        stop: () => new Promise(resolve => {
          if (recorder.state === 'inactive') return resolve(blob());
          recorder.onstop = () => resolve(blob()); recorder.stop();
        }),
        cancel: () => { if (recorder.state !== 'inactive') recorder.stop(); }
      };
    } catch { return null; }
  }

  async function detectSpokenLanguage(blob) {
    try {
      const res = await fetch('/api/detect-language', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob, signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const data = await res.json();
      return data.language && data.probability >= 0.6 ? data : null;
    } catch { return null; }
  }

  async function transcribeWithWhisper(blob, language) {
    const res = await fetch(`/api/transcribe?language=${encodeURIComponent(language)}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not transcribe the recording.');
    return data;
  }

  // How long to listen. The recogniser runs continuously, so a pause to think doesn't cut the
  // citizen off; the turn ends after END_SILENCE_MS of quiet once they have spoken, if they never
  // start within START_TIMEOUT_MS, or at MAX_TURN_MS. Tapping the mic ends it at once.
  const END_SILENCE_MS = 2500, START_TIMEOUT_MS = 10000, MAX_TURN_MS = 60000;
  let recognition = null, heard = null;
  if (Recognition) {
    recognition = new Recognition();
    recognition.continuous = true; recognition.interimResults = true; recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      chat.listening = true; setStatus('listening');
      const h = heard; if (!h) return;
      h.startedAt = h.lastHeard = Date.now();
      clearInterval(h.timer);
      h.timer = setInterval(() => {
        const now = Date.now(), spoke = h.text || h.interim;
        if ((spoke && now - h.lastHeard > END_SILENCE_MS) || now - h.startedAt > MAX_TURN_MS) { clearInterval(h.timer); try { recognition.stop(); } catch {} }
        else if (!spoke && now - h.startedAt > START_TIMEOUT_MS) { clearInterval(h.timer); h.noSpeech = true; try { recognition.stop(); } catch {} }
      }, 200);
    };
    recognition.onresult = e => {
      if (!heard) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { heard.text += (heard.text ? ' ' : '') + r[0].transcript; heard.confidence = r[0].confidence; }
        else interim += r[0].transcript;
      }
      heard.interim = interim; heard.lastHeard = Date.now(); // still talking: keep listening
      showInterim(`${heard.text} ${interim}`.trim());
    };
    recognition.onerror = e => { if (heard) heard.error = e.error; };
    recognition.onend = async () => {
      chat.listening = false; clearInterim();
      const h = heard; heard = null;
      if (h) clearInterval(h.timer);
      if (!h || h.cancelled) { h?.side?.cancel(); return; }
      // Words still "in progress" when we stopped count too.
      const text = `${h.text} ${h.interim || ''}`.trim();
      if (!text) {
        h.side?.cancel();
        if (h.error === 'no-speech' || h.noSpeech) return callAgent({ event: 'silence' });
        if (h.error && h.error !== 'aborted') toast(SPEECH_ERRORS[h.error] || 'Speech input failed. You can type below instead.');
        return setStatus('paused');
      }
      const blob = h.side ? await h.side.stop() : null;
      handleHeard(text, h.confidence, blob, h.lang);
    };
  }

  async function handleHeard(text, confidence, blob, recogLang) {
    let meta = NAMES[recogLang] || '';
    let detected = null;
    // A word or two ("haan", "2") is too short to identify a language reliably, and once two turns
    // have confirmed the language, skip detection so later turns have no extra delay.
    // A very unsure recogniser can mean the citizen switched language, so check again then.
    if (blob && blob.size > 2000 && wordCount(text) >= 3 && (chat.lidConfirmed < 2 || (confidence && confidence < 0.5))) {
      setStatus('detecting');
      detected = await detectSpokenLanguage(blob);
    }
    if (detected) {
      meta = NAMES[detected.language] || meta;
      if (detected.language === recogLang) { chat.lidConfirmed++; $('detectedLang').textContent = `Detected: ${NAMES[recogLang]}`; }
      // The small model can be wrong, so only override a recogniser that looks unsure of itself,
      // unless the model is very sure. A clear Hindi transcript isn't discarded on a weak "English".
      const sure = detected.probability >= 0.85 || (detected.probability >= 0.6 && (!confidence || confidence < 0.7));
      if (detected.language !== recogLang && sure) {
        chat.lidConfirmed = 0;
        chat.recogLang = detected.language;
        $('detectedLang').textContent = `Detected: ${NAMES[detected.language]}`;
        if (!scriptFits(text, detected.language)) {
          if (whisperAvailable()) {
            // Re-transcribe the same clip in the right language with local Whisper.
            setStatus('transcribing'); showInterim('…');
            try {
              const data = await transcribeWithWhisper(blob, detected.language);
              clearInterim();
              if (data.text?.trim()) return sendUser(data.text.trim(), data.text.trim(), { heardLanguage: detected.language, meta: NAMES[detected.language] });
            } catch { clearInterim(); }
          }
          // No local transcriber: switch the recogniser and ask again, in the detected language.
          bubble('user', text, meta);
          return callAgent({ event: 'language', detected: detected.language });
        }
        toast(`Detected ${NAMES[detected.language]}`);
      }
    }
    sendUser(text, text, { confidence: confidence || undefined, heardLanguage: detected?.language, meta });
  }

  async function listen() {
    if (chat.busy || chat.listening || !chat.active) return;
    if (!recognition) {
      if (whisperAvailable()) return recordForWhisper();
      setStatus('paused');
      toast(canRecord ? 'Voice input needs Chrome or Edge, or the optional Whisper service. You can type below.' : 'Voice input is not available here. You can type below.');
      return;
    }
    chat.listening = true; // claim the mic before the async recorder setup
    const lang = chat.recogLang;
    heard = { text: '', interim: '', confidence: 0, error: null, cancelled: false, side: null, lang, timer: null };
    const h = heard;
    if (lidAvailable()) h.side = await startSideRecording();
    if (h.cancelled || heard !== h) { h.side?.cancel(); chat.listening = false; return; }
    recognition.lang = LOCALES[lang] || 'hi-IN';
    try { recognition.start(); }
    catch { heard = null; h.side?.cancel(); chat.listening = false; setStatus('paused'); toast('The microphone is busy. Please tap the mic again.'); }
  }

  let recording = null;
  function stopListening(cancel) {
    if (recognition && heard) { if (cancel) heard.cancelled = true; try { cancel ? recognition.abort() : recognition.stop(); } catch {} }
    if (recording) { if (cancel) recording.cancelled = true; if (recording.recorder.state !== 'inactive') recording.recorder.stop(); }
  }

  // Browsers without a recogniser (e.g. Firefox): record, then local Whisper detects the language
  // and transcribes in one step.
  async function recordForWhisper() {
    let stream;
    try { stream = await getMicStream(); }
    catch (e) { toast(e.name === 'NotAllowedError' ? SPEECH_ERRORS['not-allowed'] : SPEECH_ERRORS['audio-capture']); setStatus('paused'); return; }
    const chunks = [], recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    // Pause detection: the quietest level in the first 0.4 s is the noise floor; speech is clearly
    // louder. Same timing as the recogniser: END_SILENCE_MS after the last speech, MAX_TURN_MS in
    // all, or report silence after START_TIMEOUT_MS of nothing.
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), analyser = ctx.createAnalyser();
    analyser.fftSize = 2048; ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize), t0 = Date.now();
    let floor = Infinity, spoke = false, lastLoud = t0;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length), t = Date.now();
      if (t - t0 < 400) { floor = Math.min(floor, rms); return; }
      if (rms > Math.max(0.012, Math.min(floor * 2.5, 0.05))) { spoke = true; lastLoud = t; }
      if ((spoke && t - lastLoud > END_SILENCE_MS) || t - t0 > MAX_TURN_MS || (!spoke && t - t0 > START_TIMEOUT_MS)) recorder.state !== 'inactive' && recorder.stop();
    }, 100);
    recording = { recorder, cancelled: false };
    recorder.onstop = async () => {
      const cancelled = recording?.cancelled; recording = null; chat.listening = false;
      clearInterval(timer); ctx.close();
      if (cancelled) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (!spoke || blob.size < 1000) return callAgent({ event: 'silence' });
      setStatus('transcribing'); showInterim('…');
      try {
        const data = await transcribeWithWhisper(blob, 'auto');
        clearInterim();
        const text = (data.text || '').trim();
        if (!text) return callAgent({ event: 'silence' });
        if (NAMES[data.language]) { chat.recogLang = data.language; $('detectedLang').textContent = `Detected: ${NAMES[data.language]}`; }
        sendUser(text, text, { speechLanguage: data.language, heardLanguage: NAMES[data.language] ? data.language : undefined, meta: NAMES[data.language] || '' });
      } catch (e) { clearInterim(); toast(e.message); setStatus('paused'); }
    };
    chat.listening = true; recorder.start(250); setStatus('listening');
  }

  // ---------- controls ----------
  $('micBtn').onclick = () => {
    if (!chat.active || chat.done) return start();
    if (chat.busy) return;
    chat.handsFree = true;
    if (window.AwaazVoice?.speaking) { window.AwaazVoice.stop(); return listen(); } // barge-in
    if (chat.listening) return stopListening(false); // finish speaking now
    listen();
  };
  $('endBtn').onclick = () => {
    window.AwaazVoice?.stop(); stopListening(true); releaseMic(); chat.handsFree = false; setStatus(chat.done ? 'done' : 'paused');
  };
  $('chatForm').onsubmit = e => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (!text || chat.busy) return;
    $('chatInput').value = '';
    sendUser(text, text, { meta: 'typed' });
  };
  // The picker sets the starting language; detection from the voice still switches it later.
  $('language').addEventListener('change', () => {
    const picked = selectedLanguage();
    if (picked !== 'auto') { chat.lang = picked; chat.recogLang = picked; chat.lidConfirmed = 0; }
    $('detectedLang').textContent = picked === 'auto' ? 'Detecting automatically' : `Starting in ${NAMES[picked]}, auto-detect on`;
  });
  // "Reset demo": stop talking and listening, forget the conversation, back to the start screen.
  // An incoming call takes over: stop talking and listening in the chat.
  window.awaazPauseChat = () => { window.AwaazVoice?.stop(); stopListening(true); chat.handsFree = false; if (!chat.busy) setStatus('paused'); };
  window.awaazResetChat = () => {
    saveMine([]); window.awaazPhone?.reset();
    chat.epoch = (chat.epoch || 0) + 1;
    window.AwaazVoice?.stop(); stopListening(true); releaseMic(); clearInterim(); showTyping(false);
    reset();
    Object.assign(chat, { active: false, handsFree: false, busy: false, listening: false, typed: false, lang: selectedLanguage() === 'auto' ? 'hi' : selectedLanguage() });
    $('chatInput').value = '';
    setStatus('idle');
  };
  setStatus('idle'); renderSlots(null);
  $('detectedLang').textContent = 'Detecting automatically';
})();
