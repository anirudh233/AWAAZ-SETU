// The agent's voice. speak() resolves when the agent has finished talking, so chat.js can open
// the mic straight after; stop() cuts it off mid-sentence when the citizen taps the mic (barge-in).
//
// Preferred: the server's Piper voice (open-source neural TTS in the local-models container), the
// same clear voice on every device in all five languages. The reply is spoken one sentence at a
// time, and the next sentence is fetched while the current one plays, so speech starts about half
// a second after a reply with no gaps. Recent sentences are cached, so fixed lines replay instantly.
// Fallback: the device's built-in voices (speechSynthesis), for any sentence the server can't give.
(() => {
  const LOCALES = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
  const synth = window.speechSynthesis;
  let voices = [];
  const loadVoices = () => { voices = synth?.getVoices() || []; };
  if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }

  // Browser fallback: an exact locale match (hi-IN), then any voice for the language; prefer
  // Microsoft natural (Edge) or Google (Chrome) voices, which sound far less robotic.
  function pickVoice(lang) {
    if (!voices.length) loadVoices();
    const locale = (LOCALES[lang] || 'hi-IN').toLowerCase();
    const norm = v => v.lang.replace('_', '-').toLowerCase();
    let list = voices.filter(v => norm(v) === locale);
    if (!list.length) list = voices.filter(v => norm(v).startsWith(`${lang}-`) || norm(v) === lang);
    return list.find(v => /natural|online/i.test(v.name)) || list.find(v => /google/i.test(v.name)) || list[0] || null;
  }
  // Languages the server voice is ready for (from /api/health, refreshed every few seconds).
  const serverHas = lang => typeof ttsVoices !== 'undefined' && Array.isArray(ttsVoices) && ttsVoices.includes(lang);

  let current = null;
  const sentences = text => String(text).split(/(?<=[।.?!])\s+/u).map(s => s.trim()).filter(Boolean);

  // ---------- server voice ----------
  const audioCache = new Map(); // "lang|text" -> Promise<object URL>
  function fetchAudio(text, lang) {
    const key = `${lang}|${text}`;
    if (!audioCache.has(key)) {
      const p = fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }), signal: AbortSignal.timeout(6000) })
        .then(r => { if (!r.ok) throw new Error(`voice ${r.status}`); return r.blob(); })
        .then(blob => URL.createObjectURL(blob));
      p.catch(() => audioCache.delete(key));
      audioCache.set(key, p);
      if (audioCache.size > 150) {
        const oldest = audioCache.keys().next().value;
        audioCache.get(oldest).then(URL.revokeObjectURL).catch(() => {});
        audioCache.delete(oldest);
      }
    }
    return audioCache.get(key);
  }

  function speakServer(text, lang) {
    return new Promise(resolve => {
      const parts = sentences(text), pending = [], audio = new Audio();
      let index = 0, finished = false;
      const finish = result => {
        if (finished) return;
        finished = true; audio.pause(); audio.removeAttribute('src');
        if (current === handle) current = null;
        resolve(result);
      };
      const handle = { cancel: () => finish({ spoken: true, interrupted: true }) };
      current = handle;
      const want = n => { if (n < parts.length && !pending[n]) pending[n] = fetchAudio(parts[n], lang); return pending[n]; };
      want(0); want(1); // the first two sentences start fetching at once
      const next = async () => {
        if (finished) return;
        if (index >= parts.length) return finish({ spoken: true });
        const n = index++;
        let url;
        try { url = await want(n); } catch {
          // Server voice unavailable: say the rest with the device's voice, without a gap.
          if (finished) return;
          finished = true; if (current === handle) current = null;
          return resolve(await speakBrowser(parts.slice(n).join(' '), lang));
        }
        if (finished) return;
        want(n + 1); want(n + 2);
        audio.src = url;
        audio.onended = next;
        audio.onerror = next;
        audio.play().catch(() => next());
      };
      next();
    });
  }

  // ---------- browser voice (fallback) ----------
  function speakBrowser(text, lang) {
    return new Promise(resolve => {
      const voice = synth && pickVoice(lang);
      if (!voice) return resolve({ spoken: false, reason: 'no-voice' });
      // Chrome stops long utterances after ~15 s without an 'end' event, so one sentence at a time.
      const parts = sentences(text);
      let index = 0, finished = false, guard = null;
      const finish = result => {
        if (finished) return;
        finished = true; clearTimeout(guard); if (current === handle) current = null; resolve(result);
      };
      const handle = { cancel: () => { synth.cancel(); finish({ spoken: true, interrupted: true }); } };
      current = handle;
      const next = () => {
        if (finished) return;
        if (index >= parts.length) return finish({ spoken: true });
        const part = parts[index++];
        const u = new SpeechSynthesisUtterance(part);
        u.voice = voice; u.lang = voice.lang; u.rate = 0.95; // a little slower helps elderly listeners
        // Safety net in case the browser never fires 'end' for this sentence.
        clearTimeout(guard); guard = setTimeout(next, 3000 + part.length * 110);
        u.onend = () => { clearTimeout(guard); next(); };
        u.onerror = e => { clearTimeout(guard); if (e.error === 'interrupted' || e.error === 'canceled') return; next(); };
        synth.speak(u);
      };
      next();
    });
  }

  function speak(text, lang) {
    stop();
    return serverHas(lang) ? speakServer(text, lang) : speakBrowser(text, lang);
  }
  function stop() { const c = current; current = null; if (c) c.cancel(); synth?.cancel(); }

  window.AwaazVoice = {
    speak, stop,
    hasVoice: lang => serverHas(lang) || !!(synth && pickVoice(lang)),
    // Start fetching a reply's audio before it is spoken (e.g. while the chat bubble renders).
    prefetch: (text, lang) => { if (serverHas(lang)) sentences(text).slice(0, 2).forEach(t => fetchAudio(t, lang).catch(() => {})); },
    get speaking() { return !!current; }
  };
})();
