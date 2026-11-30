// The resident's phone: when an officer updates a complaint this browser filed, Awaaz Setu
// "calls". The panel rings, speaks the message in the resident's language, and for repair checks
// and appeal offers listens for a spoken yes/no (buttons work too). The answer goes to
// /api/calls/:id/answer, which closes, reopens or escalates the ticket.
(() => {
  const LOCALES = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
  const YES_NO = { hi: ['हाँ', 'नहीं'], en: ['Yes', 'No'], ta: ['ஆம்', 'இல்லை'], bn: ['হ্যাঁ', 'না'], mr: ['हो', 'नाही'] };
  const TITLE = { update: 'Update on your complaint', verify: 'Is it really fixed?', appeal: 'Deadline missed' };
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const handled = new Set();
  let current = null, ringTimer = null, audio = null, recog = null;

  const el = document.createElement('div');
  el.className = 'phone'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-live', 'assertive');
  el.innerHTML = `<div class="phone-head"><span class="phone-icon">📞</span><div><b>Awaaz Setu</b><small class="phone-sub"></small></div></div>
    <div class="phone-body"></div><div class="phone-status"></div><div class="phone-actions"></div>`;
  document.body.appendChild(el);
  const $p = sel => el.querySelector(sel);

  // A soft two-tone ring, generated in the browser (no audio file).
  function ring(on) {
    clearInterval(ringTimer); ringTimer = null;
    if (!on) return;
    const beep = () => {
      try {
        audio = audio || new (window.AudioContext || window.webkitAudioContext)();
        for (const [f, t] of [[880, 0], [660, 0.18]]) {
          const o = audio.createOscillator(), g = audio.createGain();
          o.frequency.value = f; g.gain.value = 0.06; o.connect(g).connect(audio.destination);
          o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.16);
        }
      } catch { /* sound is optional */ }
    };
    beep(); ringTimer = setInterval(beep, 1500);
  }

  function buttons(list) {
    const box = $p('.phone-actions'); box.innerHTML = '';
    for (const [label, cls, fn] of list) { const b = document.createElement('button'); b.className = cls; b.textContent = label; b.onclick = fn; box.appendChild(b); }
  }
  const status = text => { $p('.phone-status').textContent = text; };
  const say = text => { const p = document.createElement('p'); p.textContent = text; $p('.phone-body').appendChild(p); $p('.phone-body').scrollTop = 1e6; };

  function show(call) {
    current = call; handled.add(call.id);
    window.awaazPauseChat?.();
    $p('.phone-sub').textContent = `${TITLE[call.kind] || 'Call'} · ${call.ticketId}`;
    $p('.phone-body').innerHTML = '';
    status('Incoming call…');
    el.hidden = false; el.classList.add('ringing');
    ring(true);
    buttons([['Answer', 'phone-answer', answer], ['Decline', 'phone-decline', decline]]);
  }

  function close(delay = 0) {
    setTimeout(() => {
      ring(false); stopListening(); el.hidden = true; el.classList.remove('ringing'); current = null; window.refresh?.();
      // A call that arrived during this one (e.g. "your complaint was escalated", placed the moment she
      // agrees to the appeal) was skipped because a call was active. refresh() won't redraw unchanged data,
      // so check the calls the page already has, after a short pause.
      setTimeout(() => window.awaazPhone?.check(typeof state !== 'undefined' ? state.calls : []), 1500);
    }, delay);
  }

  async function decline() {
    const call = current; ring(false); status('Call declined');
    await fetch(`/api/calls/${call.id}/missed`, { method: 'POST' }).catch(() => {});
    close(600);
  }

  async function answer() {
    const call = current; ring(false); el.classList.remove('ringing');
    buttons([['End call', 'phone-decline', () => close()]]);
    say(call.script); status('Speaking…');
    if (window.AwaazVoice?.hasVoice(call.language)) await window.AwaazVoice.speak(call.script, call.language);
    if (call.kind === 'update') return send('');
    askYesNo();
  }

  // Verification / appeal: listen for "haan" / "nahi"; the buttons do the same.
  function askYesNo() {
    const call = current; if (!call) return;
    const [yes, no] = YES_NO[call.language] || YES_NO.en;
    buttons([[yes, 'phone-answer', () => send(yes)], [no, 'phone-decline', () => send(no)], ['End', 'phone-end', () => close()]]);
    if (!Recognition) { status('Tap an answer'); return; }
    stopListening();
    // Continuous listening, so "nahi… abhi bhi gaddha hai" isn't cut off at the pause: the answer
    // ends after 2 s of quiet once the resident has spoken, or after 8 s if they say nothing.
    const r = recog = new Recognition(); r.lang = LOCALES[call.language] || 'hi-IN'; r.interimResults = true; r.continuous = true;
    let heard = '', interim = '', last = Date.now();
    const started = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (((heard || interim) && now - last > 2000) || (!heard && !interim && now - started > 8000) || now - started > 30000) { clearInterval(timer); try { r.stop(); } catch {} }
    }, 200);
    r.onresult = e => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) heard += ` ${e.results[i][0].transcript}`; else interim += e.results[i][0].transcript; }
      last = Date.now(); status(`“${`${heard} ${interim}`.trim()}”`);
    };
    r.onend = () => {
      clearInterval(timer); if (recog === r) recog = null;
      if (current !== call || r.aborted) return;
      const answer = `${heard} ${interim}`.trim();
      if (answer) send(answer);
      else status('Didn’t hear that. Tap an answer, or tap 🎙 to speak again.'), buttons([[yes, 'phone-answer', () => send(yes)], [no, 'phone-decline', () => send(no)], ['🎙', 'phone-end', askYesNo]]);
    };
    r.onerror = () => {};
    try { r.start(); status('Listening… say yes or no'); } catch { clearInterval(timer); status('Tap an answer'); }
  }
  function stopListening() { if (recog) { recog.aborted = true; try { recog.abort(); } catch {} } recog = null; }

  async function send(text) {
    const call = current; if (!call) return;
    stopListening();
    if (text) { const p = document.createElement('p'); p.className = 'me'; p.textContent = text; $p('.phone-body').appendChild(p); }
    status('…');
    let data;
    try {
      const res = await fetch(`/api/calls/${call.id}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      data = await res.json();
    } catch { status('Network problem. Please try again.'); return; }
    if (data.reply) { say(data.reply); status(''); if (window.AwaazVoice?.hasVoice(call.language)) await window.AwaazVoice.speak(data.reply, call.language); }
    if (data.done === false) return askYesNo();
    status('Call ended'); close(1800);
  }

  // Called after every data refresh: ring for the newest unanswered call to this resident.
  window.awaazPhone = {
    check(calls) {
      if (current || !Array.isArray(calls)) return;
      const mine = new Set((window.awaazMyReports?.() || []).map(r => r.reporterId));
      const call = calls.find(c => c.status === 'ringing' && c.reporterId && mine.has(c.reporterId) && !handled.has(c.id));
      if (call) show(call);
    },
    reset() { handled.clear(); if (current) close(); }
  };
})();
