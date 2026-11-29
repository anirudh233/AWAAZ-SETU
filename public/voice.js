(() => {
  const messages = {
    hi: (id, place, count) => `आपकी शिकायत दर्ज हो गई है। टिकट नंबर ${id}। ${place} पर इस समस्या की ${count} रिपोर्ट हैं।`,
    en: (id, place, count) => `Your complaint is registered. Ticket ${id}. ${count} reports for this issue near ${place}.`,
    ta: (id, place, count) => `உங்கள் புகார் பதிவு செய்யப்பட்டது. டிக்கெட் ${id}. ${place} அருகே இந்த பிரச்சினைக்கு ${count} புகார்கள் உள்ளன.`,
    bn: (id, place, count) => `আপনার অভিযোগ নথিভুক্ত হয়েছে। টিকিট ${id}। ${place}-এর কাছে এই সমস্যায় ${count}টি রিপোর্ট রয়েছে।`,
    mr: (id, place, count) => `तुमची तक्रार नोंदवली आहे. तिकीट ${id}. ${place} जवळ या समस्येबद्दल ${count} अहवाल आहेत.`
  };

  const voiceLocales = { hi: 'hi-IN', en: 'en-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
  let lastAnnouncement = null;

  function speak(text, language) {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return false;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voiceLocales[language] || voiceLocales.hi;
    utterance.rate = 0.92;
    window.speechSynthesis.speak(utterance);
    return true;
  }

  window.announceReport = (ticket, language = 'hi') => {
    const template = messages[language] || messages.hi;
    lastAnnouncement = { text: template(ticket.id, ticket.landmark, ticket.reporters.length), language };
    return speak(lastAnnouncement.text, language);
  };

  window.repeatReportAnnouncement = () => {
    if (lastAnnouncement) speak(lastAnnouncement.text, lastAnnouncement.language);
  };

  window.stopAwaazSpeech = () => window.speechSynthesis?.cancel();

  const result = document.getElementById('result');
  if (result) {
    const observer = new MutationObserver(() => {
      if (!result.classList.contains('show')) return;
      const reportId = result.textContent.match(/AS-\d+/)?.[0];
      if (!reportId) return;
      const selectedLanguage = document.getElementById('language')?.value || 'hi';
      const language = selectedLanguage === 'auto' ? (window.awaazAnnouncementLanguage || 'hi') : selectedLanguage;
      const mapText = document.getElementById('mapCaption')?.textContent || 'your area';
      const landmark = mapText.split(' · ')[0];
      const count = Number(result.textContent.match(/(\d+) residents have now reported/)?.[1] || 1);
      window.announceReport({ id: reportId, landmark, reporters: Array(count) }, language);
    });
    observer.observe(result, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
})();
