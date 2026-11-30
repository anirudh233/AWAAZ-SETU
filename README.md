# Awaaz Setu (आवाज़ सेतु)

**Report a civic problem by speaking, in your own language, and have it followed until it is actually fixed.**

![Awaaz Setu. Left: the Side by side view. A resident reports in Hindi that there is a big pothole in front of Hanuman Mandir and a child fell; the agent fills in problem, place, injury and language, reads the complaint back, and after "हाँ" adds it to ticket AS-1001, now 50 residents. The officer desk shows AS-1001 as Critical with a due-time countdown, next to the Active filter, the +3 days demo button and the priority sort. A floating call card shows the resident's phone ringing with Answer and Decline buttons. Right: the same conversation on a phone, with the mic, Stop listening, a reply box with Send, the filed-ticket card and the report pinned on an OpenStreetMap map.](docs/awaaz-setu.png)

<sub>Real screenshots of the current build with demo data (the conversation was typed; speaking works the same way).</sub>

📊 **Pitch deck:** [`docs/pitch-deck.pdf`](docs/pitch-deck.pdf) (editable source: [`docs/pitch-deck.html`](docs/pitch-deck.html))

Today people report potholes, garbage, broken streetlights and water problems by typing into grievance portals such as CPGRAMS. Awaaz Setu lets them **say it instead**. A voice agent talks with them in Hindi, Hinglish, English, Tamil, Bengali or Marathi, works out what the problem is and exactly where it is anywhere in Varanasi, groups it with reports from neighbours, and sends it to the right department with a deadline. Then it **keeps following up**: it calls residents when the status changes, asks them by voice whether the repair really happened, reopens the complaint if it didn't, and offers an appeal when a deadline is missed.

---

## ▶️ Run it in one command (no API keys needed)

```bash
git clone https://github.com/anirudh233/AWAAZ-SETU.git
cd AWAAZ-SETU
docker compose up --build
```

Open **<http://localhost:3000>** in **Chrome or Edge** and allow microphone access.

> **Browser support for voice:** Chrome and Edge work out of the box. Firefox has no built-in speech recognition, so it needs the optional `ai` profile below. In Brave and in browsers built into editors (such as Cursor's), the browser's speech recognition doesn't work, so use Chrome or Edge, or type: every step also works by typing or tapping the answer buttons.

- **No `.env` file, no API keys, no paid services.** Everything runs on your machine.
- **First start:** about 2–3 minutes to build (measured: 163 s with base images cached). The page opens a few seconds after the containers start. The open-source models and voices (~625 MB) then download in the background and are ready about 1.5 minutes later; until then the agent uses its built-in keyword rules and the browser's own voice.
- **Memory:** about 1.6 GB in total (app ~60 MB, models and voices ~1.5 GB).
- **Reset demo ↻** (top right) clears the conversation and restores the seeded tickets.
- To stop: `Ctrl+C`, then `docker compose down`. Add `-v` to also delete the saved data and downloaded models.
- **Optional:** `docker compose --profile ai up --build` adds **Whisper large-v3-turbo** (~1.6 GB) to transcribe speech on the machine itself, for browsers without built-in speech recognition. Not needed in Chrome or Edge.
- **Without Docker** (Node.js 20+): `npm start`, then open <http://localhost:3000> (keyword rules only, no local models).

---

## 🧪 Try it in 3 minutes

The demo town is **Varanasi**, seeded with 4 open issues. A pothole at **Hanuman Mandir (AS-1001)** has already been reported by **49 residents**.

> Use the **⇆ Side by side** tab to see the citizen screen and the officer desk together. The resident's "phone" rings in the corner of the same window.

**1. Report by voice (citizen side)**
1. Leave the language on **🌐 Auto detect** (or pick a starting language), then tap the **🎙 mic**. The agent greets you aloud and listens. Say: *"हनुमान मंदिर के सामने बड़ा गड्ढा है, कल एक बच्चा गिर गया"* ("there's a big pothole in front of Hanuman Mandir; a child fell yesterday").
2. It reads it back: *"मैंने समझा: हनुमान मंदिर के पास सड़क का गड्ढा। किसी को चोट भी लगी है। क्या यह सही है?"* ("Here's what I understood: a pothole near Hanuman Mandir. Someone was hurt. Is that correct?"). Say **"हाँ"** ("yes"). Your report joins **AS-1001** (now 50 residents, **Critical** priority), and the officer desk updates instantly.

**2. Follow-up calls (officer side, then the resident's phone)**

3. Open **AS-1001** on the officer desk and click **Assigned**. The resident's phone rings: answer it and hear the update in Hindi.
4. Click **Resolved**. The phone asks *"क्या सच में ठीक हो गया है?"* ("Is it really fixed?"). Say **"नहीं, अभी भी गड्ढा है"** ("no, the pothole is still there"). The ticket is **reopened** and your words are saved on it as evidence.
5. Click **⏩ +3 days** (demo time-skip). The deadline is now missed, so the phone rings again: *"काम समय पर नहीं हुआ। क्या हम अपील भेजें?"* ("The work wasn't done on time. Shall we send an appeal?"). Say **"हाँ"**. The ticket is **escalated to a senior officer**; **View appeal letter** shows the timeline, the missed deadline, the residents' evidence and your spoken consent.

**3. Ask about it later**

6. Tap the mic and ask *"AS-1001 ka kya hua?"* ("what happened to AS-1001?") or *"meri shikayat kahan tak pahunchi?"* ("how far has my complaint got?"). The agent tells you the status, the number of reporters and the deadline, in your language, and offers an appeal if it is overdue.

**4. See it in public**

7. Open the **🏛 Public** tab: the city's report card updates live. AS-1001 now shows under *Escalated*, the "not fixed" answer counts as a *false closure caught*, and the ward table shows which wards have overdue work.

**More things to try**
- **Give it less:** *"bhaiya road pe bahut bada gaddha hai"* ("brother, there's a big pothole on the road"). It asks where, then whether anyone was hurt.
- **Any place in the city:** *"Sigra mein IP Mall ke saamne kachra hai"* ("garbage in front of IP Mall in Sigra"), or just an area such as *"Chetganj"*, and it asks for a nearby landmark.
- **Unclear places:** *"temple ghat"* gets *"There are many places like that in Varanasi. Which one?"*; a name found in several areas gets *"Did you mean … or …?"* with numbered pins on the map.
- **Share your location by voice:** *"meri location bhej do"* ("send my location") or *"share my location"* fetches the GPS position; *"map pe dikhata hoon"* ("I'll show it on the map") lets you tap the spot.
- **Other languages:** *"லங்கா அருகே தெரு விளக்கு வேலை செய்யவில்லை"* (Tamil: "the streetlight near Lanka isn't working"). Replies come back in the language you speak.
- **Two problems at once:** *"the road is broken and water is leaking from a pipe near Assi Ghat"* files two tickets.
- **Change your mind or correct it:** *"actually it's garbage, not a pothole"*, or say "nahi" at the read-back and give the right place.
- **Questions and small talk:** *"what problems can I report?"*, *"aap kaun ho?"* ("who are you?").
- **Emergency:** *"bijli ka taar gir gaya hai, aag lag sakti hai"* ("a power line has fallen, there could be a fire") gets **"call 112 now"** and a **Critical** ticket.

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

**Talking to the citizen**

| Capability | How it works |
|---|---|
| 💬 **A real conversation** | The agent asks only for what is missing (the problem, the place, whether anyone was hurt), acknowledges what it understood, reads the complaint back and waits for a spoken yes or no before filing. It answers questions and small talk, accepts corrections and changes of mind, keeps two problems mentioned together, and uses earlier turns as context. Unclear audio, silence and repeated misunderstandings each have a defined response, ending with a hand-off to staff |
| 🌐 **Five languages, detected from the voice** | Hindi, Hinglish, English, Tamil, Bengali and Marathi. A small local Whisper model identifies the spoken language each turn; the agent switches and replies in that language. Every reply is pre-written in all five languages, so answers are instant and never mistranslated |
| 🎙 **Hands-free voice** | The agent speaks, then the mic opens by itself; tap to interrupt. Speech-to-text uses the browser's recogniser (Chrome/Edge). Answer buttons and typing work at every step |
| 🔊 **A clear voice on every device** | The agent speaks with **Piper**, an open-source neural voice running locally, in all five languages (Hindi, Tamil, Bengali, Marathi and English voices). Replies are spoken sentence by sentence, the next one prepared while the current one plays; repeated lines are cached and play instantly. If a voice isn't ready, the device's own voice takes over |
| 🧠 **Understanding** | Multilingual keyword rules (with the misspellings speech recognition really produces, e.g. "portal" for pothole) decide first. When no keyword matches, **multilingual-e5-small** (118M parameters, ~10 ms) picks the closest of example complaints in all five languages, screens out chit-chat, and understands yes/no answers such as "you got it right" |
| 🚨 **Emergencies and injuries** | *aag*, *live wire*, *तार गिर* or *accident* trigger "call 112" and a Critical ticket; *chot lagi*, *गिर गया*, *injured* mark an injury, which raises priority |

**Finding the place, anywhere in Varanasi**

| Capability | How it works |
|---|---|
| 🗺 **Every named place in the city, offline** | A bundled gazetteer of **~3,000 places from OpenStreetMap**: 154 mohallas, temples, ghats, roads, schools, hospitals, shops and stations, plus PIN-code areas. No internet or API key needed to search it |
| 🔤 **Any script, any spelling** | Devanagari, Bengali and Tamil are transliterated and matched by sound ("हनुमान मंदिर" = "hanumaan mandir"; "தசாஸ்வமேத்" = Dashashwamedh), with typo tolerance and Marathi word endings ("गेटजवळ" = "near the gate") |
| ❓ **Clarifying questions** | Several matches → *"Did you mean BHU Gate or Banaras Hindu University?"* (with numbered pins). Only an area → *"Okay, in Sigra. Is there a temple, school, shop or road name nearby?"*. Only "temple" or "ghat" → *"Which one?"*. Not found → *"Please tell me the mohalla or area name, or the PIN code."* |
| 🛟 **Fallbacks** | Online OpenStreetMap address search → 📍 share GPS location (by button or by voice) → 🗺 tap the map → file with the area only → "Location needs review" with an officer call-back. The citizen's own description of the place is always kept on the ticket. Locations outside Varanasi, or rough laptop locations, are handled sensibly |

**The officer's side and following up**

| Capability | How it works |
|---|---|
| 👥 **Group duplicates** | A report of the same problem within 150 m (300 m for water and power) joins the open ticket, and the resident count goes up |
| ⚖️ **Prioritise and route** | **Critical:** an emergency, or an injury with 20+ residents. **High:** an injury, or 10+ residents. Each category goes to a department with a service deadline (pothole → Public Works, 2 days; water → Water Works, 1 day) |
| 🗺 **Live complaint map** | OpenStreetMap + Leaflet. Circle size = residents affected, colour = priority, dashed circle = only the area is known. Updates instantly (Server-Sent Events) |
| 📞 **Update calls in the resident's language** | Every status change "calls" each resident who reported by voice: their phone panel rings and speaks the update in their language. Other residents get a logged automated call |
| ✅ **Voice verification of repairs** | When the officer marks a ticket *Resolved*, residents are asked *"Is it really fixed?"*. "No" reopens it with their spoken reply as evidence; "yes" closes it; "pata nahi" ("don't know") is asked again |
| ⏱ **Deadlines and appeals** | Countdown on every open ticket. A missed deadline makes the phone ring with an appeal offer; a spoken "haan" escalates to a senior officer and generates an appeal letter with the timeline, evidence and recorded consent |
| 🔎 **"Where's my complaint?" by voice** | Ask with a ticket number (spoken, typed, or in Devanagari digits) or just "my complaint": the agent reads the status, reporters and deadline, and offers an appeal if overdue |
| 🧰 **Officer controls** | Filter **Active** / **All, incl. closed**; sort by priority, residents or latest report; due-time countdowns. Each ticket has **Assigned / In progress / Resolved**, a manual **Citizen says "not fixed"** (once resolved), **Generate appeal** / **View appeal letter**, and **CPGRAMS draft**. The call log lists every call and its outcome |
| 🏛 **Public report card** | The **🏛 Public** tab is open to everyone and updates live: open, overdue, fixed and escalated complaints by ward, residents affected, complaints by type, repairs confirmed by residents, false closures caught, and a map. No names, phone numbers or voice recordings are shown |
| 📝 **CPGRAMS mode** | For cities that aren't partners, drafts one combined complaint for a Common Service Centre operator to submit on the national portal |

---

## How it works

```mermaid
flowchart LR
    subgraph Browser["Browser"]
        MIC["🎙 Speech recognition<br/>(Chrome/Edge)"]
        CHAT["Chat with the agent<br/>chat.js"]
        TTS["🔊 Agent voice (voice.js)<br/>Piper audio, device voice fallback"]
        PHONE["📞 Resident's phone<br/>phone.js"]
        DESK["Officer desk + map<br/>live updates (SSE)"]
    end

    subgraph Server["server.js (Node.js, no npm packages)"]
        AGT["Voice agent (agent.js)<br/>language · missing details<br/>clarify · read-back · status"]
        GEO["Place search (geo.js)<br/>~3,000 OSM places"]
        RULES["Keyword rules<br/>5 languages"]
        WF["Tickets · grouping · priority<br/>calls · deadlines · appeals"]
    end

    LM["local-models container<br/>Whisper base (language ID)<br/>multilingual-e5-small (meaning)<br/>Piper voices (speech, 5 languages)"]
    STT["stt container (optional, --profile ai)<br/>Whisper large-v3-turbo"]
    DB[("data/db.json<br/>Docker volume")]

    MIC --> CHAT -- "/api/chat" --> AGT
    MIC -- "/api/detect-language" --> LM
    CHAT -. "/api/transcribe (Firefox)" .-> STT
    AGT --> RULES
    AGT <--> LM
    AGT <--> GEO
    AGT --> WF --> DB
    AGT -- reply --> TTS
    TTS -- "/api/speak" --> LM
    WF -- "calls" --> PHONE -- "/api/calls/:id/answer" --> WF
    DESK <--> WF
```

**One complaint's journey**

1. **Listen.** The browser transcribes each turn; the same audio is checked by Whisper base to identify the language, and the agent switches if needed.
2. **Understand.** Keyword rules, then multilingual-e5-small, find the category; injury and emergency phrases are checked; questions and small talk are answered.
3. **Locate.** `geo.js` searches the gazetteer by sound across scripts. One clear match is used; several, an area only, or nothing lead to a clarifying question and then the fallbacks above.
4. **Confirm.** The agent reads the complaint back, spoken with the local Piper voice; "yes" files it, "no" asks what is wrong.
5. **File.** Same problem within 150 m → joins that ticket; otherwise a new `AS-####` ticket with department, officer, deadline and an English summary for the officer (the citizen's own words are kept).
6. **Follow up.** Officer status changes call residents in their language. *Resolved* triggers voice verification; a missed deadline triggers an appeal offer. Everything is recorded in the ticket history and the call log.

### API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/chat` | One conversation turn. Body: `{sessionId?, event: "start" \| "message" \| "silence" \| "location" \| "locationFailed", text?, language?, knownTickets?, lat?, lng?}`. Returns `{sessionId, reply, language, step, options, slots, done, action?, ticket?, endReason?}` |
| `POST` | `/api/speak` | The agent's voice: body `{text, lang}` returns `audio/wav` from the local Piper voice (recent sentences are cached) |
| `POST` | `/api/detect-language` | Which of hi, en, ta, bn, mr is spoken in a recording. Body: raw audio |
| `GET` | `/api/places?q=` | Search Varanasi places (gazetteer, then online fallback) |
| `GET` | `/api/tickets` | All tickets, the call log and demo landmarks |
| `POST` | `/api/tickets` | File a report without the conversation. Body: `{description, landmark?, language?, injury?}` |
| `POST` | `/api/tickets/:id/status` | Officer update (`Assigned`, `In progress`, `Resolved`, `Closed`, `Reopened`, `Escalated`); calls the residents |
| `POST` | `/api/tickets/:id/verify` | Manual resident answer `{answer: "yes" \| "no"}` (Resolved tickets only) |
| `POST` | `/api/tickets/:id/appeal` | Escalate and return the appeal letter |
| `POST` | `/api/tickets/:id/cpgrams` | Draft a combined complaint for CPGRAMS |
| `POST` | `/api/calls/:id/answer` | The resident's reply to a call. Body: `{text}`; yes/no decides verification and appeals |
| `POST` | `/api/calls/:id/missed` | The resident didn't answer |
| `POST` | `/api/demo/skip` | Demo time-skip: move every deadline `{days}` earlier |
| `GET` | `/api/events` | Live update stream (Server-Sent Events) |
| `GET` | `/api/health` | Status of the local models and which Piper voices are ready |
| `POST` | `/api/reset` | Restore the demo data and end all conversations |
| `POST` | `/api/transcribe` | Server-side speech-to-text (only with `--profile ai`) |

### Project structure

```
.
├── server.js            # HTTP server, keyword rules, tickets, grouping, calls, deadlines, appeals, JSON storage
├── agent.js             # Voice agent: language, understanding, clarifying questions, read-back, status, hand-off
├── agent-lines.js       # Every line the agent says while taking a complaint, in 5 languages
├── call-lines.js        # Status answers, update/verification/appeal calls, in 5 languages
├── geo.js               # City-wide place search: transliteration, sound-alike matching, PIN codes, nearest place
├── gazetteer/
│   └── varanasi.json    # ~3,000 named places + PIN-code areas from OpenStreetMap (ODbL)
├── tools/
│   ├── build_gazetteer.py  # Rebuilds the gazetteer from OpenStreetMap (Overpass + Nominatim)
│   └── render-deck.mjs     # Renders docs/pitch-deck.html to docs/pitch-deck.pdf with headless Chrome
├── docs/
│   ├── awaaz-setu.png   # The teaser image at the top of this README
│   └── pitch-deck.pdf   # Pitch deck (source: pitch-deck.html)
├── public/
│   ├── index.html       # Citizen screen, officer desk and public report card (single page)
│   ├── chat.js          # Voice chat: hands-free loop, barge-in, language detection, location sharing
│   ├── phone.js         # The resident's phone: rings, speaks the call, listens for yes/no
│   ├── voice.js         # The agent's voice: server (Piper) audio sentence by sentence, device voice as fallback
│   └── vendor/leaflet/  # Leaflet 1.9.4 (BSD), bundled so no CDN is needed
├── stt/
│   ├── server.py        # Local models service: Whisper (language ID / transcribe) + /classify
│   ├── nlu.py           # multilingual-e5-small via ONNX Runtime: nearest-example classification
│   ├── nlu_examples.json # Example sentences per category and yes/no, in 5 languages + Hinglish
│   ├── tts.py           # Piper text to speech: the agent's voice in 5 languages, cached
│   └── Dockerfile       # python:3.11-slim + faster-whisper + piper-tts; models and voices kept in a volume
├── Dockerfile           # node:20-slim, runs as the non-root node user
├── docker-compose.yml   # App on port 3000 + local-models; large Whisper behind the optional "ai" profile
└── .env.example         # Optional settings (the app runs without a .env)
```

### Configuration (all optional)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `NLU_URL` / `LID_URL` | `http://local-models:8000` (set by Docker Compose) | Understanding model and language detection. Leave empty to use keyword rules and the transcript only |
| `NLU_MIN_SCORE` / `NLU_MIN_MARGIN` | `0.7` / `0.01` | How sure the understanding model must be for its label to be used |
| `TTS_URL` | `http://local-models:8000` (set by Docker Compose) | The Piper voice. Leave empty to use only the device's voices |
| `TTS` / `TTS_LENGTH_SCALE` | `on` / `1.15` | Turn Piper off in the models container; speaking pace (above 1 is slower) |
| `WHISPER_LID_MODEL` | `base` | Language-detection model (`tiny`, `base`, `small`) |
| `ONLINE_GEOCODER` | on | Set to `0` to never send place descriptions to OpenStreetMap's online search |
| `STT_URL` / `WHISPER_MODEL` | `http://stt:8000` / `large-v3-turbo` | Optional server-side transcription (`--profile ai`); `small` suits low-memory machines |

---

## What it depends on, and what happens if a service fails

| Dependency | Used for | Cost | If it becomes unavailable |
|---|---|---|---|
| Browser speech recognition (Chrome/Edge) | Speech to text | Free, no key | In Firefox, the optional local Whisper (`--profile ai`) transcribes instead. Residents can always type or tap answers |
| Piper text to speech (open source) and its voices | The agent's voice in all five languages | Free, local, ~0.3–0.8 s per sentence | The device's own voices (`speechSynthesis`) take over; every reply is also shown on screen |
| Whisper base (open-weight, MIT) | Detecting the spoken language | Free, local, ~250 MB RAM | The language comes from the transcript and the picker |
| multilingual-e5-small (open-weight, MIT), ONNX Runtime | Understanding complaints no keyword covers; yes/no backup | Free, local, ~10 ms per sentence | Keyword rules decide alone; unclear complaints get numbered options |
| OpenStreetMap data (ODbL), bundled gazetteer | Finding places | Free, offline | Not a runtime dependency |
| OpenStreetMap Nominatim (online) | Fallback for addresses missing from the gazetteer | Free, 1 request/s | GPS share, map tap, area-only, or officer call-back |
| OpenStreetMap tiles + Leaflet | Map background | Free (credit shown) | Markers and lists still work without the background |
| Keyword rules + scripted lines | Category, urgency, every reply in 5 languages | Free, offline | No outside service involved |

No paid API is involved, so the service costs almost nothing per complaint. Every model runs locally and each has a fallback, so the service keeps working if a model is slow, missing or swapped out. Cloud models (e.g. Sarvam or Bhashini speech) can be added the same way later without making the app depend on them.

### How we chose the understanding model

We wrote 57 complaints that are **not** in the model's examples (7 per category plus 3 "other" and 5 chit-chat, across Hindi, Hinglish, English, Marathi, Tamil and Bengali) and compared two small multilingual sentence models of the same size (118M parameters, ~118 MB quantised). "Unsure" means the agent asks a question instead of guessing; for chit-chat, unsure or "not a complaint" counts as right.

| | Right | Model's confident guesses right |
|---|---|---|
| Keyword rules alone | 41/57 (72%) | — |
| Keywords + paraphrase-multilingual-MiniLM-L12-v2 | 45/57 (79%) | 25/46 |
| **Keywords + multilingual-e5-small** (default) | **46/57 (81%)** | **26/34** |

Of the 11 misses, 8 are "unsure" (the agent asks) and 3 are wrong guesses, which the citizen corrects at the read-back. On 10 held-out yes/no answers in 5 languages, e5-small alone got 10/10. We also tested small local LLMs (Qwen3 0.6B and 1.7B, Gemma 3 1B) for the conversation itself: on a laptop CPU they took 5–17 seconds per turn and were less accurate than the rules for Indian languages, so the agent uses scripted replies plus these small models instead.

### How we chose the speech model

We recorded the same 8 complaints (Hindi, Hinglish, Tamil, Marathi and Bengali) with open-source Piper voices, made a clean copy and a copy with street-like noise at about 9 dB SNR, and ran all 16 clips through each Whisper model on 4 CPU cores. "Right category / place" means the app's own keyword engine filed the transcript correctly.

| Whisper model | Character errors | Right category | Right place | Time per clip | RAM |
|---|---|---|---|---|---|
| small | 40% | 8/16 | 10/16 | 2.9 s | 0.5 GB |
| medium | 19% | 13/16 | 14/16 | 7.4–8.5 s | 1.2–1.9 GB |
| **large-v3-turbo** (optional profile) | **9%** | **14/16** | **14/16** | 8.6 s | 1.0–1.2 GB |

This is why live conversation uses the browser's fast recogniser, with large-v3-turbo as an optional on-device alternative.

---

## Limitations of this prototype

- **Calls are simulated** in the browser (the phone panel) and the call log; no real phone calls, SMS or WhatsApp messages are sent.
- The agent's replies are **scripted**, not generated: reliable and instant in five languages, but it won't chat about unrelated topics.
- Voice input works in Chrome and Edge (their speech recognition needs an internet connection). Firefox needs the optional `ai` profile. In Brave and editor-built-in browsers such as Cursor's, the browser's recogniser fails and the agent asks you to type instead.
- Piper has no Indian-English voice, so English replies use a British voice, and the Bengali voice is from Bangladesh. Until the voices finish downloading on first start, the device's own voices are used, and many devices have none for Tamil, Bengali or Marathi (those replies are then shown as text).
- Language detection and accuracy figures come from synthetic voices and sentences we wrote; real residents in noisy streets will be harder.
- OpenStreetMap is thin on small galis and some well-known areas (e.g. Maidagin). Those fall back to the area, GPS, a map tap or an officer call-back.
- Browsers only share GPS location on `localhost` or HTTPS; elsewhere the agent falls back to the map.
- The phone panel rings only for complaints filed from the same browser (they are remembered locally); the seeded demo residents get logged automated calls instead.
- Data is stored in a JSON file; a real deployment needs a database, user authentication and its own map tile server.

## Roadmap (finale)

1. **Real channels.** A missed-call number and WhatsApp voice notes for filing, and real outbound voice calls (the same scripted agent) for updates, verification and appeals.
2. **Better speech for dialects.** Whisper models fine-tuned on Indian languages and dialects such as Bhojpuri (e.g. AI4Bharat), tested on recordings of real residents.
3. **Officer tools.** Ward boundaries on the map, photo evidence before and after repairs, the resident's voice clip on each ticket, and ward-level report cards sent to councillors each week.
4. **More cities.** The gazetteer builder works for any city from OpenStreetMap; adding a city is a data build, not new code.
5. **Pilot.** One partner town of about 1 lakh residents, targeting 1,000 voice complaints in 3 months. We'll measure first-time users, unaided completion in noisy settings, dialect accuracy, false closures caught by voice verification, time to a confirmed repair, and the share of residents who say the issue was actually fixed (target: above the national ~6 in 10).

## Launch plan

- **Months 0–3:** partner with one municipality whose ward officers use the officer desk. Reach residents through ward councillors, ASHA and anganwadi workers, self-help groups, kirana-shop posters and Common Service Centres.
- **Months 3–9:** add the missed-call and WhatsApp channels, and expand to nearby towns through municipal bodies.
- **After that:** CPGRAMS and state-portal mode in non-partner areas, with CSC operators submitting the combined complaints.

## Team

| Name | GitHub |
|---|---|
| _Name_ | [s0um0r0y](https://github.com/s0um0r0y) |
| _Name_ | [Joelviju](https://github.com/Joelviju) |
| _Name_ | [anirudh233](https://github.com/anirudh233) |

---

<sub>Map data © OpenStreetMap contributors (ODbL). Leaflet © Vladimir Agafonkin (BSD). Whisper © OpenAI (MIT). multilingual-e5-small © Microsoft (MIT). Piper text to speech (piper-tts, GPL-3.0-or-later); each Piper voice is licensed by its authors (see its model card).</sub>
