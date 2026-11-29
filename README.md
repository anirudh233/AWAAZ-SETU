# Awaaz Setu (आवाज़ सेतु)

**Report a civic problem by speaking, in your own language, and have it followed until it is actually fixed.**

![Awaaz Setu: on the right, a resident's Hindi report about garbage at Assi Ghat is added to an existing ticket and pinned on the map; on the left, the ward officer desk lists complaints by priority with a live OpenStreetMap complaint map](docs/awaaz-setu.png)

<sub>Screenshot of an earlier build with demo data. The citizen side is now a spoken conversation with the Awaaz Setu agent (see below).</sub>

Today people report potholes, garbage, broken streetlights and water problems by typing into grievance portals such as CPGRAMS. Awaaz Setu lets them say it instead. It works out what the problem is and where, groups it with reports from neighbours, sends it to the right department with a deadline, and keeps following up.

---

## ▶️ Run it in one command (no API keys needed)

```bash
git clone https://github.com/anirudh233/AWAAZ-SETU.git
cd AWAAZ-SETU
docker compose up --build
```

Open **<http://localhost:3000>** in **Chrome or Edge** and allow microphone access.

- **No `.env` file and no API keys.** The voice agent runs on built-in multilingual rules, the browser's own speech recognition (Chrome/Edge) and the device's voices. The app opens straight away.
- **Two small open-source models run locally by default**, in one `local-models` container (~265 MB downloaded on first start, ~800 MB RAM, ready in about 15 seconds; no LLM server):
  - **Whisper base** identifies which language each citizen is speaking, in about a second.
  - **multilingual-e5-small** (118M parameters) understands what a complaint is about when no keyword matches ("stray dogs are biting kids"), screens out chit-chat, and understands answers like "you got it right". About 10 ms per sentence.

  The app opens straight away and uses its keyword rules until the models are ready.
- **Optional:** `docker compose --profile ai up --build` also starts **Whisper large-v3-turbo** (~1.6 GB download, ~1.2 GB RAM), which transcribes speech on the machine itself, for browsers without speech recognition and to re-transcribe a turn spoken in an unexpected language. Use `WHISPER_MODEL=small` on low-memory machines.
- **No npm packages.** The server uses only Node.js built-in modules, so there is nothing to install.
- Data is saved in a Docker volume. **Reset demo ↻** (top right) restores the seeded tickets.
- To stop: `Ctrl+C`, then `docker compose down` (add `--profile ai` if you started the models). Add `-v` to also delete the saved data and the downloaded models.

**Without Docker** (Node.js 20+): run `npm start`, then open <http://localhost:3000>.

---

## 🧪 Try it in 2 minutes

The demo town is **Varanasi**, seeded with 4 open issues. One of them, a pothole at **Hanuman Mandir**, has already been reported by **49 residents**.

> **Tip:** on a desktop, the **⇆ Side by side** tab shows the citizen screen and the officer desk together, so you can watch a report arrive live. You can also open <http://localhost:3000/#citizen> and <http://localhost:3000/#officer> in two windows.

**As a citizen** (the **◉ Citizen call** tab):

1. Leave the language on **🌐 Auto detect**, or pick a starting language (हिन्दी / Hinglish, English, தமிழ், বাংলা, मराठी). Either way the agent **detects the language from your voice** and answers in the language you actually speak. The label under the picker shows what it detected.
2. Tap the **🎙 mic**. The agent greets you aloud, then the mic opens by itself. Say: *"हनुमान मंदिर के सामने बड़ा गड्ढा है, कल एक बच्चा गिर गया"* ("there's a big pothole in front of Hanuman Mandir; a child fell yesterday").
3. The agent has everything it needs, so it **reads it back**: *"मैंने समझा: हनुमान मंदिर के पास सड़क का गड्ढा। किसी को चोट भी लगी है। क्या यह सही है?"* ("Here's what I understood: a pothole near Hanuman Mandir. Someone was hurt. Is that correct?"). Say **"haan"** ("yes") or tap the button. The report **joins ticket AS-1001**, now with 50 residents and **Critical** priority, and the agent says so aloud.
4. Now give it less to go on: *"bhaiya road pe bahut bada gaddha hai"* ("brother, there's a really big pothole on the road"). The agent **asks where**, then **whether anyone was hurt**, then reads back. The bar above the chat shows what it has understood so far (problem, place, injury, language).
5. Say **"nahi"** ("no") at the read-back. It asks what's wrong; say *"jagah galat hai, Assi Ghat ke paas hai"* ("the place is wrong, it's near Assi Ghat") and it corrects itself.
6. Try other languages: *"லங்கா அருகே தெரு விளக்கு வேலை செய்யவில்லை"* (Tamil: "the streetlight near Lanka isn't working"), or in English, *"the drain is blocked"*. Replies come back in that language.
7. Try an emergency: *"bijli ka taar gir gaya hai, aag lag sakti hai"* ("a power line has fallen, there could be a fire"). The agent tells you to **call 112 now** and files the ticket as **Critical**.
8. Stay silent: the agent asks *"क्या आप लाइन पर हैं?"* ("are you still there?"), and ends the call after a second silence. Say nonsense three times: it switches to numbered options ("say 1 for road, 2 for water…"), then hands you to a person and files a **Needs review** ticket.
9. Tap the mic while the agent is talking to interrupt it. You can also type replies or tap the answer buttons at any step.

**As an officer** (the **▦ Officer desk** tab, which updates live the moment any report or status changes, in every open window):

10. See open tickets, total residents, high-priority count and resolved count. Show **Active** complaints (closed ones hidden) or **All**, and sort by priority, number of residents, or latest report.
11. Click **AS-1001**, either in the list or as its circle on the **Complaint map** (OpenStreetMap; circle size = residents affected, colour = priority). It shows the officer, the deadline, a summary and the history.
12. Click **Resolved**. A **Citizen says "not fixed"** button appears, because a resident can only dispute a repair that has been claimed. Click it: the ticket is **Reopened**, and the call log records a follow-up call to the resident.
13. Click **Generate appeal**. The ticket is **escalated to a senior officer**, and the appeal letter opens with the ticket's facts and full timeline, ready to copy.
14. Click **CPGRAMS draft**. You get a combined complaint, ready to copy, for a Common Service Centre operator to submit on the national portal. The operator handles the OTP and CAPTCHA.

---

## The problem

- India's central grievance portal (CPGRAMS) receives **over 25 lakh complaints a year**. Those are only the people who managed to type one.
- Only about **10.6% of Indians speak English** and about **19% cannot read or write**. Many people speak their mother tongue fluently but cannot write it, and dialects such as Bhojpuri and Marwari are mostly spoken.
- Complaints are often closed without a real repair. In the government's January 2026 feedback calls, **4,263 of 11,012 citizens (about 4 in 10) were unhappy** with how their complaint was resolved.
- The same pothole gets reported by dozens of people as separate complaints, so officers can't see how big a problem is.

## Who it's for

Daily wage workers, homemakers, elderly pensioners and small shopkeepers in small towns, villages and urban slums. They can explain a problem fluently but struggle to type it in English or in their own script. **Ward officers** benefit too: they get grouped, prioritised tickets with a location and a deadline, instead of scattered duplicate complaints.

**Scale:** at least 25 lakh grievances a year are already filed by people who can type. The people who can't are the larger, hidden demand. Our first target is a pilot in one town of about 1 lakh residents, aiming for 1,000 voice complaints in 3 months.

---

## What the prototype does

| Capability | How it works today |
|---|---|
| 💬 **Talk it through** | A voice agent holds a conversation in Hindi, Hinglish, English, Tamil, Bengali or Marathi. It asks only for what is missing (the problem, the place, whether anyone was hurt), reads the complaint back and waits for a spoken yes or no before filing. Unclear audio, silence, corrections and repeated misunderstandings each have a defined response, ending with a hand-off to staff if needed. Every reply comes from a script file in all five languages, so answers are instant and always in the citizen's language |
| 🌐 **Detects the spoken language** | The browser's recogniser needs to be told a language, so each turn's audio is also recorded and checked by a small local Whisper model. If you're speaking something else (Tamil into a Hindi recogniser, say), the agent switches: it re-transcribes the clip with local Whisper large-v3-turbo when that's running, or tells you in Tamil that it switched and asks you to repeat. It only overrides when the model is confident or the recogniser looks unsure, and stops checking once two turns agree, so later turns have no extra delay. The transcript has the last word on Hindi vs Marathi (marker words) and Hinglish vs English (Hindi words in Latin letters) |
| 🎙 **Hands-free voice** | The agent speaks, then the mic opens by itself; tap to interrupt. Speech to text uses the browser's recogniser (Chrome/Edge) for fast turns, or the optional local **Whisper large-v3-turbo** for automatic language detection. Answer buttons and typing work at every step |
| 🧠 **Understand it** | A multilingual rule engine sorts the complaint into one of 8 categories (pothole, water, garbage, streetlight, power, drain, ration/pension, other). Its keywords cover English, Hinglish, Hindi and Marathi in Devanagari, Tamil and Bengali. Real complaints that no keyword covers go to the Municipal Helpdesk for a person to sort |
| 📍 **Find the place from landmarks** | Matches spoken landmarks as whole words in Latin, Devanagari, Tamil or Bengali script, and tolerates spelling and transcription errors (*"hanumn mandr"*) |
| 🚨 **Detect emergencies and injuries** | Phrases such as *aag*, *live wire*, *तार गिर* or *accident* trigger a "call 112" warning. Phrases such as *chot lagi*, *gir gaya*, *घायल* or *injured* mark an injury. Whole-word matching keeps everyday words such as *aage* ("ahead") and *chota* ("small") from setting them off |
| 👥 **Group duplicates** | A new report with the same category and landmark joins the open ticket, and the resident count goes up |
| ⚖️ **Prioritise** | **Critical:** an emergency, or an injury with 20+ residents. **High:** an injury, or 10+ residents. **Normal:** everything else |
| 🏢 **Route with a deadline** | Each category maps to a department, an officer and a service deadline (for example pothole → Public Works, 2 days; water → Water Works, 1 day) |
| 🗺 **Show it on a map** | Real OpenStreetMap maps (Leaflet). After a report, the citizen's map zooms to the location. The officer's map shows every complaint, sized by residents affected and coloured by priority; click a circle to open the ticket. Landmark coordinates come from OpenStreetMap |
| 🔊 **Speak back** | Every agent reply is spoken in the resident's language with the device's built-in voices (`speechSynthesis`), one sentence at a time so long replies aren't cut off. If the device has no voice for a language, the reply is shown as text |
| 🤖 **Small understanding model** | When the rules find no category, **multilingual-e5-small** (118M parameters, ~10 ms) compares the sentence with example complaints in all five languages and picks the closest, if it is clearly ahead of the runner-up. It also screens out chit-chat and understands yes/no answers the word lists miss. The read-back step lets the citizen catch a wrong guess |
| 🔁 **Verify the fix** | Once an officer marks a ticket resolved, a resident's "not fixed" reopens it and the event goes into its history |
| 📜 **Escalate** | Generates an appeal letter to a senior officer, with the ticket's facts and timeline as evidence |
| 🏛 **CPGRAMS mode** | For cities that aren't partners, drafts one combined complaint for a Common Service Centre operator to submit |
| 📞 **Follow-up calls** | Status updates and verification calls are simulated and recorded in the call log |

---

## How it works

```mermaid
flowchart LR
    subgraph Browser["Browser: index.html + chat.js + voice.js"]
        MIC["🎙 Browser speech recognition<br/>or recorder for Whisper"]
        FORM["Chat with the agent<br/>bubbles · answer buttons · typing"]
        TTS["🔊 speechSynthesis<br/>every reply in user's language"]
        DASH["Officer desk<br/>live updates (SSE)"]
    end

    subgraph Server["server.js (Node.js, no dependencies)"]
        API["REST API"]
        AGT["Voice agent (agent.js)<br/>language · missing details<br/>read-back · retries · hand-off"]
        SCR["Complaint screening<br/>local model, keyword fallback"]
        CLS["Category classifier<br/>multilingual keywords"]
        LMK["Landmark resolver<br/>whole-word + fuzzy match"]
        URG["Emergency / injury detector"]
        GRP["Grouping + priority<br/>same category + landmark"]
        WF["Workflow<br/>status · history · calls<br/>appeal · CPGRAMS draft"]
    end

    LM["local-models container<br/>Whisper base (language ID)<br/>multilingual-e5-small (meaning)"]
    STT["stt container (optional)<br/>Whisper large-v3-turbo"]
    DB[("data/db.json<br/>(Docker volume)")]

    MIC -- audio --> API
    API -- "/api/transcribe" --> STT
    FORM -- "/api/chat" --> AGT
    AGT <--> LM
    MIC -- "/api/detect-language" --> LM
    AGT --> CLS
    AGT -- reply --> TTS
    API --> SCR
    SCR <--> LM
    SCR --> CLS & LMK & URG --> GRP --> WF --> DB
    API -- ticket --> TTS
    DASH <--> API
```

**How a conversation works (`POST /api/chat`, one call per turn):**

1. The agent works out the language of each utterance from its script (Tamil, Bengali, Devanagari) and its words (Marathi vs Hindi, Hinglish vs English). One-word answers such as "haan" keep the current language.
2. It extracts what it can: category (multilingual keywords, then multilingual-e5-small), landmark (whole-word and fuzzy match), injury and emergency phrases. Whatever the citizen mentions is kept, whichever question was asked.
3. It asks for the first missing detail: category → place → injury (for potholes, drains and garbage). Then it reads the complaint back. "Yes" files the ticket; "no" asks what is wrong; a reply with the right details ("nahi, Assi Ghat ke paas") corrects it directly.
4. If a question fails, it re-asks, then offers numbered options, then hands off to staff with a **Needs review** ticket. A place it can't find after two tries is filed as "Location needs review" rather than blocking the citizen. Two silences end the call with a call-back logged.
5. The ticket gets an English summary for the officer and keeps the citizen's own words. The call is recorded in the call log.

**How a report is processed:**

1. The resident speaks. The browser records with noise suppression and echo cancellation. It measures the background noise level in the first 0.4 seconds and stops 1.8 seconds after the speech ends. The clip goes to `POST /api/transcribe`, and the server passes it to the local Whisper service. By default Whisper detects the language automatically; a resident can optionally choose a language to force it. Whisper uses voice-activity detection to skip noise and a short prompt of local landmark and civic words. The transcript and detected language appear for the resident to check.
2. `POST /api/tickets`, and the server:
   - normalises the text (`NFKC`, lowercase) and splits it into words in any script
   - scores it against each category's keyword list and picks the best match
   - asks the local model whether the text is a real civic complaint, with thinking turned off so it answers in about 5 seconds on a CPU. A keyword match counts as valid even if the small model disagrees. If the model is unavailable or takes more than 25 seconds, the keyword rules decide alone. Text that matches neither is rejected with HTTP 422
   - resolves the landmark: an exact alias first, then a fuzzy match allowing one or two typos
   - checks for emergency and injury phrases
3. If an open ticket has the same category and landmark, the report is **added** to it and the priority is recalculated. Otherwise a **new ticket** `AS-####` is created with a department, an officer and a deadline.
4. The server writes everything to `data/db.json` and returns the ticket.
5. The browser reads the confirmation aloud in the resident's language. The server pushes an update event (Server-Sent Events) to every open page, so the officer desk shows the change in well under a second. Pages redraw only when the data actually changed, and a slow 10-second refresh remains as a backup.
6. When the officer changes the status, each update appends to the ticket history and adds an entry to the call log. If the resident says "not fixed", the ticket reopens. An appeal or a CPGRAMS draft can be generated from the full history.

### API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check: understanding model (`model`), language detection (`languageIdReady`) and optional transcriber (`speechReady`) |
| `POST` | `/api/chat` | One turn of the voice conversation. Body: `{sessionId?, event: "start" \| "message" \| "silence", text?, language?, speechLanguage?, confidence?}`. Returns `{sessionId, reply, language, step, options, slots, done, ticket?, duplicate?, endReason?}` |
| `POST` | `/api/detect-language` | Which of hi, en, ta, bn, mr is spoken in a recording (no transcription). Body: raw audio. Returns `{language, probability, top, seconds}` |
| `POST` | `/api/transcribe?language=auto` | Speech to text with automatic language detection. Set `language=hi` (or another supported code) to force a language. Body: raw recording (webm, ogg, mp4 or wav, up to 15 MB). Returns `{text, language, seconds, model}`, or `503` while the speech model is loading |
| `GET` | `/api/tickets` | All tickets, call log and landmarks |
| `POST` | `/api/tickets` | File a report. Body: `{description, landmark?, name?, language?, injury?}`. Returns `{ticket, duplicate, emergency, screenedBy}`, or `422` if it isn't a civic complaint |
| `POST` | `/api/tickets/:id/status` | Officer update. Body: `{status, note?}` with status `New`, `Assigned`, `In progress`, `Resolved`, `Closed`, `Reopened` or `Escalated` |
| `POST` | `/api/tickets/:id/verify` | Resident's answer. Body: `{answer: "yes" \| "no"}`. Only for `Resolved` tickets (`409` otherwise). "no" reopens the ticket |
| `POST` | `/api/tickets/:id/appeal` | Escalate to a senior officer. Returns the appeal letter |
| `POST` | `/api/tickets/:id/cpgrams` | Draft a combined complaint for CPGRAMS |
| `GET` | `/api/events` | Live update stream (Server-Sent Events): sends an `update` event whenever data changes |
| `POST` | `/api/reset` | Restore the demo data |

### Project structure

```
.
├── server.js            # HTTP server, model screening, rule engine, grouping, workflow, JSON storage
├── agent.js             # Voice agent: language detection, slot filling, read-back, retries, hand-off
├── agent-lines.js       # Every line the agent says, in Hindi, English, Tamil, Bengali and Marathi
├── public/
│   ├── index.html       # Citizen screen + officer desk (single page)
│   ├── chat.js          # Voice chat: hands-free listen/speak loop, barge-in, answer buttons
│   ├── voice.js         # Text to speech with the device's voices, interruptible
│   └── vendor/leaflet/  # Leaflet 1.9.4 map library (BSD licence), bundled so no CDN is needed
├── stt/
│   ├── server.py        # Local models service: Whisper (transcribe / language ID) + classify, stdlib HTTP server
│   ├── nlu.py           # multilingual-e5-small via ONNX Runtime: nearest-example classification
│   ├── nlu_examples.json # Example sentences per category and yes/no, in 5 languages + Hinglish
│   └── Dockerfile       # python:3.11-slim + faster-whisper, model kept in a volume
├── Dockerfile           # node:20-slim, runs as the non-root node user
├── docker-compose.yml   # App on port 3000 + local-models (language ID, understanding); big Whisper behind the optional "ai" profile
├── .env.example         # Optional settings (the app runs without a .env)
└── package.json         # npm start → node server.js
```

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `NLU_URL` | set by Docker Compose to `http://local-models:8000` | Understanding model. Leave empty to use only the keyword rules |
| `NLU_MIN_SCORE` / `NLU_MIN_MARGIN` | `0.7` / `0.01` | How close a sentence must be to its nearest example, and how far ahead of the runner-up, for the model's label to be used |
| `LID_URL` | set by Docker Compose to `http://lid:8000` | Spoken-language detection service. Leave empty to detect language from the transcript only |
| `WHISPER_LID_MODEL` | `base` | Model for language detection (`tiny`, `base`, `small`; bigger is slower per turn) |
| `STT_URL` | set by Docker Compose to `http://stt:8000` | Speech-to-text service (only running with `--profile ai`). Without it the browser's speech recognition is used |
| `WHISPER_MODEL` | `large-v3-turbo` | Whisper model. `small` is about 3× faster and needs ~0.5 GB instead of ~1.2 GB, but makes many more mistakes (see below) |
| `STT_TIMEOUT_MS` | `90000` | How long the app waits for a transcription |

The prototype needs no API keys. `.env.example` also lists a placeholder for a cloud AI key, for the roadmap below. The current code does not read it.

---

## What it depends on, and what happens if a service fails

| Dependency | Used for | Cost | If it becomes unavailable |
|---|---|---|---|
| Whisper base (open-weight, MIT licence), language identification only | Detecting the spoken language | Free, runs locally, ~250 MB RAM | The language comes from the transcript's script and words, and the picker |
| Browser speech recognition (Chrome/Edge) | Speech to text in the conversation | Free, no key | Optional local Whisper takes over; residents can always type or tap answers |
| Whisper large-v3-turbo (open-weight, MIT licence) via faster-whisper, optional | Speech to text with language detection | Free, runs on your own hardware; no per-request cost | The browser's own speech recognition takes over (Chrome/Edge), and residents can always type |
| Browser `speechSynthesis` | The agent's voice | Free, on the device | Every reply is also shown on screen |
| multilingual-e5-small (open-weight, MIT licence) via ONNX Runtime | Understanding complaints no keyword covers, screening, yes/no backup | Free, runs locally, ~10 ms per sentence | The keyword rules decide alone; unclear complaints get numbered options instead of a guess |
| Local rule engine + agent scripts | Category, landmark, urgency, every reply in 5 languages | Free, offline | No outside AI service is involved |
| OpenStreetMap tiles + Leaflet (open source) | Maps | Free (OSM tile usage policy; credit shown on the map) | Markers and the ticket list still work; only the map background is missing |
| Google Fonts | Typography | Free | Falls back to system fonts |

No paid API is involved, so the service costs almost nothing per complaint. Every AI model runs locally, and each has a fallback: browser speech recognition for Whisper, the transcript for language detection, and the rule engine for the understanding model. So the service keeps working if a model is slow, missing or swapped out. Cloud models can be added the same way later.

### How we chose the understanding model

We wrote 57 complaints that are **not** in the model's examples (7 per category plus 3 "other" and 5 chit-chat, across Hindi, Hinglish, English, Marathi, Tamil and Bengali) and compared two small multilingual sentence models of the same size (118M parameters, ~118 MB quantised). "Unsure" means the agent asks a question instead of guessing; for chit-chat, unsure or "not a complaint" counts as right.

| | Right | Model's confident guesses right |
|---|---|---|
| Keyword rules alone | 41/57 (72%) | — |
| Keywords + paraphrase-multilingual-MiniLM-L12-v2 | 45/57 (79%) | 25/46 |
| **Keywords + multilingual-e5-small** (default) | **46/57 (81%)** | **26/34** |

Of the 11 misses, 8 are "unsure" (the agent asks) and 3 are wrong guesses, which the citizen corrects at the read-back. On 10 held-out yes/no answers in 5 languages, e5-small alone got 10/10. Classifying takes about 13 ms per sentence including the network hop.

### How we chose the speech model

We recorded the same 8 complaints (Hindi, Hinglish, Tamil, Marathi and Bengali) with open-source Piper voices, made a clean copy and a copy with street-like noise at about 9 dB SNR, and ran all 16 clips through each Whisper model on 4 CPU cores. "Right category / place" means the app's own keyword engine filed the transcript correctly.

| Whisper model | Character errors | Right category | Right place | Time per clip | RAM |
|---|---|---|---|---|---|
| small | 40% | 8/16 | 10/16 | 2.9 s | 0.5 GB |
| medium | 19% | 13/16 | 14/16 | 7.4–8.5 s | 1.2–1.9 GB |
| **large-v3-turbo** (default) | **9%** | **14/16** | **14/16** | 8.6 s | 1.0–1.2 GB |

All three rows use the current keyword engine. The two misses for large-v3-turbo are both the Bengali clip. Whisper also spells some Hindi words several ways (गड्ढा, गढ़ा, गड़ा, गर्धा), so the keyword engine folds these spelling variants together before matching.

---

## Limitations of this prototype

- The agent's questions and replies are scripted, not generated, so it is reliable and instant but won't chat about unrelated topics. It understands what the keyword rules and the small e5 model understand.
- Browser speech recognition needs Chrome or Edge and an internet connection (it is Google's/Microsoft's service). Without it, use the optional local Whisper, or type.
- Language detection was checked on synthetic (espeak) clips, where it was reliable for English and Hindi-vs-other but weak for robotic Tamil and Bengali voices; real speakers should do better, but this needs testing with real recordings. Because of that, it only overrides the recogniser when it is confident. Mid-call language changes are re-checked only when the recogniser is unsure.
- Many devices have no Tamil, Bengali or Marathi voice; the reply is then shown as text only. Edge's online natural voices cover all five languages.
- Grouping uses the **same landmark**, not a distance radius.
- Officer updates, phone calls and resident verification are **simulated** in the officer desk and call log. No real calls are placed.
- Locations come from 5 known landmarks; a complaint that names no known landmark is flagged "Location needs review" and is not placed on the map. Lanka Crossing is placed at the junction outside BHU's Lanka Gate, as OpenStreetMap has no named point for it.
- Map tiles load from OpenStreetMap's public servers, which is fine for a demo; a real deployment should use its own tile server or a tile provider.
- Keyword coverage is strongest for Hindi and English; Tamil, Bengali and Marathi cover the common words for each issue type.
- On a CPU, the optional large Whisper takes about 9 seconds to transcribe a recording. A GPU makes both much faster.
- Whisper detects the spoken language by default. A manual language override can still help when audio is short or mixed-language. Bengali recognition is the weakest of the five languages.
- Our accuracy figures come from synthetic voices; real residents in real streets will be harder.
- The small model's category is used only when no keyword matches and it is clearly ahead of the runner-up; the citizen confirms it at the read-back. Its 57-sentence test set was written by us; real complaints will be messier.

## Roadmap (finale)

1. **Voice for every step.** The conversation already asks for missing details and confirms by voice; next, the same agent runs outbound calls for status updates, repair verification ("has the pothole been filled?") and appeal consent.
2. **Better speech and understanding.** Whisper fine-tuned on Indian languages and dialects such as Bhojpuri (e.g. AI4Bharat's models), tested on recordings of real residents, plus a stronger model for context ("light nahi aa rahi": the power supply or a streetlight?) and follow-up questions, with today's rule engine kept as the fallback.
3. **Real channels.** A missed-call number and WhatsApp voice notes, outbound voice calls for updates and verification, and automatic appeals when a deadline passes.
4. **Officer tools.** GPS location from the resident's phone, a ward boundary layer on the map, audio evidence on each ticket, and deadline countdowns.
5. **Pilot.** One partner town of about 1 lakh residents, targeting 1,000 voice complaints in 3 months. We'll measure first-time users, unaided completion in noisy settings, dialect accuracy, false closures caught, time to a confirmed repair, and the share of residents who say the issue was actually fixed (target: above the national ~6 in 10).


## Team

| Name | GitHub |
|---|---|
| _Name_ | [s0um0r0y](https://github.com/s0um0r0y) |
| _Name_ | [Joelviju](https://github.com/Joelviju) |
| _Name_ | [anirudh233](https://github.com/anirudh233) |
