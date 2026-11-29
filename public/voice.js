// The agent's voice: the device's built-in text-to-speech (speechSynthesis), no cloud service.
// speak() resolves when the agent has finished talking, so chat.js can open the mic straight after;
// stop() cuts it off mid-sentence when the citizen taps the mic (barge-in).
(() => {
  const LOCALES = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
  const synth = window.speechSynthesis;
  let voices = [];
  const loadVoices = () => { voices = synth?.getVoices() || []; };
  if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }

  // Prefer an exact locale match (hi-IN), then any voice for the language; among those prefer
  // Google (Chrome) or Microsoft natural (Edge) voices, which sound far less robotic.
  function pickVoice(lang) {
    if (!voices.length) loadVoices();
    const locale = (LOCALES[lang] || 'hi-IN').toLowerCase();
    const norm = v => v.lang.replace('_', '-').toLowerCase();
    let list = voices.filter(v => norm(v) === locale);
    if (!list.length) list = voices.filter(v => norm(v).startsWith(`${lang}-`) || norm(v) === lang);
    return list.find(v => /google/i.test(v.name)) || list.find(v => /natural|online/i.test(v.name)) || list[0] || null;
  }

  let current = null;
  // Chrome stops long utterances after ~15 s without an 'end' event, so speak one sentence at a time.
  const sentences = text => String(text).split(/(?<=[।.?!])\s+/u).map(s => s.trim()).filter(Boolean);

  function speak(text, lang) {
    stop();
    return new Promise(resolve => {
      const voice = synth && pickVoice(lang);
      if (!voice) return resolve({ spoken: false, reason: 'no-voice' });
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

  function stop() { const c = current; current = null; if (c) c.cancel(); else synth?.cancel(); }

  window.AwaazVoice = {
    speak, stop,
    hasVoice: lang => !!(synth && pickVoice(lang)),
    get speaking() { return !!current; }
  };
})();
