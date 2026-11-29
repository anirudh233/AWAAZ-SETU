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
    listening: 'Listening… speak now (tap to finish)',
    transcribing: 'Converting your voice to text…',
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
  const chat = { sessionId: null, lang: 'hi', active: false, handsFree: false, done: false, busy: false, listening: false };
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
      b.onclick = () => sendUser(option.value, option.label);
      box.appendChild(b);
    }
  }
  function renderSlots(slots) {
    const yesNo = v => v === true ? 'Yes' : v === false ? 'No' : '—';
    const items = [
      ['Problem', slots?.category ? CATEGORY[slots.category] : '—', !!slots?.category],
      ['Place', slots?.place ? `${slots.place}${slots.ward ? ` · ${slots.ward}` : ''}` : '—', !!slots?.place],
      ['Injury', yesNo(slots?.injury), slots?.injury !== null && slots?.injury !== undefined],
      ['Language', NAMES[slots?.language] || '—', !!slots?.language]
    ];
    $('slotBar').innerHTML = items.map(([k, v, ok]) => `<span class="slot ${ok ? 'ok' : ''}"><small>${esc(k)}</small>${esc(v)}</span>`).join('')
      + (slots?.emergency ? '<span class="slot alert"><small>Alert</small>Emergency · call 112</span>' : '');
  }

  // ---------- talking to the agent ----------
  async function callAgent(payload) {
    chat.busy = true; setStatus('thinking'); showTyping(true); renderOptions([]);
    try {
      const data = await api('/api/chat', { method: 'POST', body: JSON.stringify({ sessionId: chat.sessionId, language: selectedLanguage(), ...payload }) });
      showTyping(false);
      await agentTurn(data);
    } catch (e) {
      showTyping(false); toast(e.message); setStatus('paused');
    } finally { chat.busy = false; }
  }

  async function agentTurn(data) {
    chat.sessionId = data.sessionId; chat.lang = data.language || chat.lang;
    const hasVoice = window.AwaazVoice?.hasVoice(chat.lang);
    bubble('agent', data.reply, hasVoice === false ? `${NAMES[chat.lang] || ''} · no ${NAMES[chat.lang] || ''} voice on this device, shown as text` : NAMES[chat.lang]);
    renderSlots(data.slots); renderOptions(data.options);
    if (data.done) showOutcome(data);
    if (!hasVoice) { await new Promise(r => setTimeout(r, 900)); }
    else {
      setStatus('speaking');
      const result = await window.AwaazVoice.speak(data.reply, chat.lang);
      if (result.interrupted) return; // the citizen tapped the mic; listening has already started
    }
    if (data.done) { chat.active = false; chat.done = true; setStatus('done'); return; }
    if (chat.active && chat.handsFree) listen(); else setStatus('paused');
  }

  function sendUser(text, display, extra = {}) {
    text = String(text || '').trim();
    if (!text || chat.busy) return;
    if (chat.done) reset();
    chat.active = true;
    window.AwaazVoice?.stop(); stopListening(true);
    bubble('user', display || text, extra.meta);
    const { meta, ...payload } = extra;
    callAgent({ event: 'message', text, ...payload });
  }

  function reset() {
    chatEl.innerHTML = ''; $('result').classList.remove('show'); renderSlots(null); renderOptions([]);
    Object.assign(chat, { sessionId: null, done: false });
  }
  function start() {
    reset();
    Object.assign(chat, { active: true, handsFree: true });
    callAgent({ event: 'start' });
  }

  function showOutcome(data) {
    const t = data.ticket;
    if (!t) { $('result').innerHTML = '<b>No ticket filed.</b> We will call you back.'; $('result').classList.add('show'); return; }
    state.selected = t.id;
    const lines = [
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
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  let recognition = null, heard = null;
  if (Recognition) {
    recognition = new Recognition();
    recognition.continuous = false; recognition.interimResults = true; recognition.maxAlternatives = 1;
    recognition.onstart = () => { chat.listening = true; setStatus('listening'); };
    recognition.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { heard.text += (heard.text ? ' ' : '') + r[0].transcript; heard.confidence = r[0].confidence; }
        else interim += r[0].transcript;
      }
      showInterim(`${heard.text} ${interim}`.trim());
    };
    recognition.onerror = e => { if (heard) heard.error = e.error; };
    recognition.onend = () => {
      chat.listening = false; clearInterim();
      const h = heard; heard = null;
      if (!h || h.cancelled) return;
      const text = h.text.trim();
      if (text) {
        const pct = h.confidence ? ` · ${Math.round(h.confidence * 100)}% sure` : '';
        return sendUser(text, text, { confidence: h.confidence || undefined, meta: `${NAMES[chat.lang] || ''} · browser speech${pct}` });
      }
      if (h.error === 'no-speech') return callAgent({ event: 'silence' });
      if (h.error && h.error !== 'aborted') toast(SPEECH_ERRORS[h.error] || 'Speech input failed. You can type below instead.');
      setStatus('paused');
    };
  }

  // Whisper (local, open source) when the language is set to auto-detect or the browser has no recogniser.
  const useWhisper = () => canRecord && typeof speechReady !== 'undefined' && speechReady && (selectedLanguage() === 'auto' || !recognition);

  function listen() {
    if (chat.busy || chat.listening || !chat.active) return;
    if (useWhisper()) return recordForWhisper();
    if (!recognition) {
      setStatus('paused');
      toast(canRecord ? 'Voice input needs Chrome or Edge, or the optional Whisper service. You can type below.' : 'Voice input is not available here. You can type below.');
      return;
    }
    const lang = selectedLanguage() === 'auto' ? chat.lang : selectedLanguage();
    recognition.lang = LOCALES[lang] || 'hi-IN';
    heard = { text: '', confidence: 0, error: null, cancelled: false };
    try { recognition.start(); } catch { heard = null; setStatus('paused'); toast('The microphone is busy. Please tap the mic again.'); }
  }

  let recording = null;
  function stopListening(cancel) {
    if (recognition && chat.listening && heard) { if (cancel) heard.cancelled = true; cancel ? recognition.abort() : recognition.stop(); }
    if (recording) { if (cancel) recording.cancelled = true; if (recording.recorder.state !== 'inactive') recording.recorder.stop(); }
  }

  async function recordForWhisper() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { toast(e.name === 'NotAllowedError' ? SPEECH_ERRORS['not-allowed'] : SPEECH_ERRORS['audio-capture']); setStatus('paused'); return; }
    const chunks = [], recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    // Pause detection: the quietest level in the first 0.4 s is the noise floor; speech is clearly
    // louder. Stop 1.5 s after the last speech, after 30 s, or report silence after 8 s of nothing.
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
      if ((spoke && t - lastLoud > 1500) || t - t0 > 30000 || (!spoke && t - t0 > 8000)) recorder.state !== 'inactive' && recorder.stop();
    }, 100);
    recording = { recorder, cancelled: false };
    recorder.onstop = async () => {
      const cancelled = recording?.cancelled; recording = null; chat.listening = false;
      clearInterval(timer); stream.getTracks().forEach(t => t.stop()); ctx.close();
      if (cancelled) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (!spoke || blob.size < 1000) return callAgent({ event: 'silence' });
      setStatus('transcribing'); showInterim('…');
      try {
        const lang = selectedLanguage() === 'auto' ? 'auto' : selectedLanguage();
        const res = await fetch(`/api/transcribe?language=${encodeURIComponent(lang)}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        const data = await res.json();
        clearInterim();
        if (!res.ok) throw new Error(data.error || 'Could not transcribe the recording.');
        const text = (data.text || '').trim();
        if (!text) return callAgent({ event: 'silence' });
        sendUser(text, text, { speechLanguage: data.language, meta: `${NAMES[data.language] || data.language || ''} · Whisper (local)` });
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
    window.AwaazVoice?.stop(); stopListening(true); chat.handsFree = false; setStatus(chat.done ? 'done' : 'paused');
  };
  $('chatForm').onsubmit = e => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (!text || chat.busy) return;
    $('chatInput').value = '';
    sendUser(text, text, { meta: 'typed' });
  };
  $('language').addEventListener('change', () => { if (selectedLanguage() !== 'auto') chat.lang = selectedLanguage(); });
  setStatus('idle'); renderSlots(null);
})();
