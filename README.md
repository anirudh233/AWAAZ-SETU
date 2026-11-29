# Awaaz Setu (आवाज़ सेतु)

**Report a civic problem by speaking, in your own language, and have it followed until it is actually fixed.**

![Awaaz Setu: on the right, a resident's Hindi report about garbage at Assi Ghat is added to an existing ticket and pinned on the map; on the left, the ward officer desk lists complaints by priority with a live OpenStreetMap complaint map](docs/awaaz-setu.png)

<sub>Real screenshots of the prototype running locally (Whisper large-v3-turbo + Qwen3 4B), with demo data.</sub>

Today people report potholes, garbage, broken streetlights and water problems by typing into grievance portals such as CPGRAMS. Awaaz Setu lets them say it instead. It works out what the problem is and where, groups it with reports from neighbours, sends it to the right department with a deadline, and keeps following up.

---

## ▶️ Run it in one command (no API keys needed)

```bash
git clone https://github.com/anirudh233/AWAAZ-SETU.git
cd AWAAZ-SETU
docker compose up --build
```

Open **<http://localhost:3000>** in any modern browser and allow microphone access.

- **No `.env` file and no API keys are needed.** Everything runs on your machine with open-source models: **Whisper large-v3-turbo** turns speech into text, and **Qwen3 4B** (through [Ollama](https://ollama.com)) screens reports, alongside built-in multilingual rules. No audio or text is sent to a cloud service.
- **First start downloads the models**: Whisper large-v3-turbo (about 1.6 GB) and Qwen3 4B (about 2.5 GB). The app opens straight away. Until the models are ready, the mic uses the browser's own speech recognition (Chrome/Edge), and reports are screened by the keyword rules. The status pill (top right) shows what is active. Allow about 6 GB of free RAM for both models.
- **No npm packages.** The server uses only Node.js built-in modules, so there is nothing to install.
- Data is saved in a Docker volume. **Reset demo ↻** (top right) restores the seeded tickets.
- To stop: `Ctrl+C`, then `docker compose down`. Add `-v` to also delete the saved data and the downloaded models.

**Without Docker** (Node.js 20+): run `npm start`, then open <http://localhost:3000>. This uses the browser's speech recognition and the keyword rules, unless you set `STT_URL` and `OLLAMA_URL` to running services.

---

## 🧪 Try it in 2 minutes

The demo town is **Varanasi**, seeded with 4 open issues. One of them, a pothole at **Hanuman Mandir**, has already been reported by **49 residents**.

> **Tip:** on a desktop, the **⇆ Side by side** tab shows the citizen screen and the officer desk together, so you can watch a report arrive live. You can also open <http://localhost:3000/#citizen> and <http://localhost:3000/#officer> in two windows.

**As a citizen** (the **◉ Citizen call** tab):

1. Leave language on **Auto detect** (recommended), or choose हिन्दी, English, தமிழ், বাংলা or मराठी to force that language.
2. Tap **🎙 Speak** and say: *"हनुमान मंदिर के सामने बड़ा गड्ढा है, कल एक बच्चा गिर गया"*. Recording stops by itself when you pause. The button shows **Transcribing…** for about 10 seconds on a laptop CPU, then your words appear in the report. You can also type the sentence, or use Hinglish such as *"Hanuman mandir ke saamne bada gaddha hai"*.
3. Tap **Review and submit report →**. The button shows **Checking your report…** for a few seconds while the local model screens it. Then the app:
   - detects a **pothole** at **Hanuman Mandir** and notices the **injury** ("gir gaya")
   - **adds your report to the existing ticket AS-1001**, so 50 residents have now reported it
   - raises the priority to **Critical**, because there is an injury and more than 20 reports
   - **reads the confirmation aloud in your language**: ticket number, place and number of reports
4. Try an emergency, for example *"bijli ka taar gir gaya hai, aag lag sakti hai"* ("a power line has fallen, there could be a fire"). The app tells you to **call 112 now**.
5. Try a new problem at another landmark, for example *"Naali band hai Godowlia crossing ke paas"* ("the drain is blocked near Godowlia crossing"). This creates a new ticket for the **Drainage** department with a 2-day deadline.
6. Try something that isn't a complaint, such as *"namaste kaise ho"* ("hello, how are you") or random letters. The report is **rejected** with a hint about which problems you can report, so no junk ticket reaches the officers.

**As an officer** (the **▦ Officer desk** tab, which updates live the moment any report or status changes, in every open window):

7. See open tickets, total residents, high-priority count and resolved count. Show **Active** complaints (closed ones hidden) or **All**, and sort by priority, number of residents, or latest report.
8. Click **AS-1001**, either in the list or as its circle on the **Complaint map** (OpenStreetMap; circle size = residents affected, colour = priority). It shows the officer, the deadline, a summary and the history.
9. Click **Resolved**. A **Citizen says "not fixed"** button appears, because a resident can only dispute a repair that has been claimed. Click it: the ticket is **Reopened**, and the call log records a follow-up call to the resident.
10. Click **Generate appeal**. The ticket is **escalated to a senior officer**, and the appeal letter opens with the ticket's facts and full timeline, ready to copy.
11. Click **CPGRAMS draft**. You get a combined complaint, ready to copy, for a Common Service Centre operator to submit on the national portal. The operator handles the OTP and CAPTCHA.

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
| 🎙 **Speak your complaint** | The browser records with noise suppression and stops when you pause. The open-source **Whisper large-v3-turbo** model, running locally, detects the spoken language and transcribes Hindi, Hinglish, English, Tamil, Bengali or Marathi into the report. The detected language is shown before submission. No audio leaves the machine. Until the model is ready, choose a language for the browser speech fallback or type your report |
| 🛡 **Screen out non-complaints** | A local AI model (Qwen3 4B on Ollama) checks whether the text describes a real civic problem, so greetings, tests and gibberish don't become tickets. If the model isn't available, the keyword rules decide |
| 🧠 **Understand it** | A multilingual rule engine sorts the complaint into one of 8 categories (pothole, water, garbage, streetlight, power, drain, ration/pension, other). Its keywords cover English, Hinglish, Hindi and Marathi in Devanagari, Tamil and Bengali. Real complaints that no keyword covers go to the Municipal Helpdesk for a person to sort |
| 📍 **Find the place from landmarks** | Matches spoken landmarks as whole words in Latin, Devanagari, Tamil or Bengali script, and tolerates spelling and transcription errors (*"hanumn mandr"*) |
| 🚨 **Detect emergencies and injuries** | Phrases such as *aag*, *live wire*, *तार गिर* or *accident* trigger a "call 112" warning. Phrases such as *chot lagi*, *gir gaya*, *घायल* or *injured* mark an injury. Whole-word matching keeps everyday words such as *aage* ("ahead") and *chota* ("small") from setting them off |
| 👥 **Group duplicates** | A new report with the same category and landmark joins the open ticket, and the resident count goes up |
| ⚖️ **Prioritise** | **Critical:** an emergency, or an injury with 20+ residents. **High:** an injury, or 10+ residents. **Normal:** everything else |
| 🏢 **Route with a deadline** | Each category maps to a department, an officer and a service deadline (for example pothole → Public Works, 2 days; water → Water Works, 1 day) |
| 🗺 **Show it on a map** | Real OpenStreetMap maps (Leaflet). After a report, the citizen's map zooms to the location. The officer's map shows every complaint, sized by residents affected and coloured by priority; click a circle to open the ticket. Landmark coordinates come from OpenStreetMap |
| 🔊 **Speak back** | The confirmation is read aloud in the resident's language using the device's built-in voice (`speechSynthesis`) |
| 🔁 **Verify the fix** | Once an officer marks a ticket resolved, a resident's "not fixed" reopens it and the event goes into its history |
| 📜 **Escalate** | Generates an appeal letter to a senior officer, with the ticket's facts and timeline as evidence |
| 🏛 **CPGRAMS mode** | For cities that aren't partners, drafts one combined complaint for a Common Service Centre operator to submit |
| 📞 **Follow-up calls** | Status updates and verification calls are simulated and recorded in the call log |

---

## How it works

```mermaid
flowchart LR
    subgraph Browser["Browser: public/index.html + voice.js"]
        MIC["🎙 Recorder<br/>noise suppression · stops on pause"]
        FORM["Citizen report<br/>text · landmark · injury"]
        TTS["🔊 speechSynthesis<br/>confirmation in user's language"]
        DASH["Officer desk<br/>live updates (SSE)"]
    end

    subgraph Server["server.js (Node.js, no dependencies)"]
        API["REST API"]
        SCR["Complaint screening<br/>local model, keyword fallback"]
        CLS["Category classifier<br/>multilingual keywords"]
        LMK["Landmark resolver<br/>whole-word + fuzzy match"]
        URG["Emergency / injury detector"]
        GRP["Grouping + priority<br/>same category + landmark"]
        WF["Workflow<br/>status · history · calls<br/>appeal · CPGRAMS draft"]
    end

    LLM["Ollama container<br/>Qwen3 4B"]
    STT["stt container<br/>Whisper large-v3-turbo"]
    DB[("data/db.json<br/>(Docker volume)")]

    MIC -- audio --> API
    API -- "/api/transcribe" --> STT
    API -- text --> FORM --> API
    API --> SCR
    SCR <--> LLM
    SCR --> CLS & LMK & URG --> GRP --> WF --> DB
    API -- ticket --> TTS
    DASH <--> API
```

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
| `GET` | `/api/health` | Health check, screening-model status and speech-model status (`speechReady`) |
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
├── public/
│   ├── index.html       # Citizen screen + officer desk (single page)
│   ├── voice.js         # Spoken confirmations in 5 languages
│   └── vendor/leaflet/  # Leaflet 1.9.4 map library (BSD licence), bundled so no CDN is needed
├── stt/
│   ├── server.py        # Speech-to-text service: Whisper via faster-whisper, stdlib HTTP server
│   └── Dockerfile       # python:3.11-slim + faster-whisper, model kept in a volume
├── Dockerfile           # node:20-slim, runs as the non-root node user
├── docker-compose.yml   # App on port 3000 + speech service + Ollama + one-time model downloads
├── .env.example         # Optional settings (the app runs without a .env)
└── package.json         # npm start → node server.js
```

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `OLLAMA_URL` | set by Docker Compose to `http://ollama:11434` | Ollama server. Leave empty to use only the keyword rules |
| `OLLAMA_MODEL` | `qwen3:4b` | Model used for screening |
| `OLLAMA_TIMEOUT_MS` | `25000` | How long to wait for the model before falling back to the keyword rules |
| `STT_URL` | set by Docker Compose to `http://stt:8000` | Speech-to-text service. Leave empty to use only the browser's speech recognition |
| `WHISPER_MODEL` | `large-v3-turbo` | Whisper model. `small` is about 3× faster and needs ~0.5 GB instead of ~1.2 GB, but makes many more mistakes (see below) |
| `STT_TIMEOUT_MS` | `90000` | How long the app waits for a transcription |

The prototype needs no API keys. `.env.example` also lists a placeholder for a cloud AI key, for the roadmap below. The current code does not read it.

---

## What it depends on, and what happens if a service fails

| Dependency | Used for | Cost | If it becomes unavailable |
|---|---|---|---|
| Whisper large-v3-turbo (open-weight, MIT licence) via faster-whisper | Speech to text | Free, runs on your own hardware; no per-request cost | The browser's own speech recognition takes over (Chrome/Edge), and residents can always type |
| Browser `speechSynthesis` | Spoken confirmations | Free, on the device | The confirmation still shows on screen |
| Ollama + Qwen3 4B (local, open-weight) | Screening out non-complaints | Free, runs on your own hardware; no per-request cost | The keyword rules screen reports instead. The app keeps working, but more borderline text may get through or be rejected |
| Local rule engine | Category, landmark, urgency | Free, offline | No outside AI service is involved |
| OpenStreetMap tiles + Leaflet (open source) | Maps | Free (OSM tile usage policy; credit shown on the map) | Markers and the ticket list still work; only the map background is missing |
| Google Fonts | Typography | Free | Falls back to system fonts |

No paid API is involved, so the service costs almost nothing per complaint. Both AI models run locally, and each has a fallback: browser speech recognition for Whisper, and the rule engine for the screening model. So the service keeps working if a model is slow, missing or swapped out. Cloud models can be added the same way later.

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

- Speech is **dictated into the report**. The agent does not yet ask spoken follow-up questions or read back a summary for a yes/no confirmation.
- Grouping uses the **same landmark**, not a distance radius.
- Officer updates, phone calls and resident verification are **simulated** in the officer desk and call log. No real calls are placed.
- Locations come from 5 known landmarks; a complaint that names no known landmark is flagged "Location needs review" and is not placed on the map. Lanka Crossing is placed at the junction outside BHU's Lanka Gate, as OpenStreetMap has no named point for it.
- Map tiles load from OpenStreetMap's public servers, which is fine for a demo; a real deployment should use its own tile server or a tile provider.
- Keyword coverage is strongest for Hindi and English; Tamil, Bengali and Marathi cover the common words for each issue type.
- On a CPU, the local models take about 9 seconds to transcribe a recording and about 5 seconds to screen a report (longer the first time, while each model loads). A GPU makes both much faster.
- Whisper detects the spoken language by default. A manual language override can still help when audio is short or mixed-language. Bengali recognition is the weakest of the five languages.
- Our accuracy figures come from synthetic voices; real residents in real streets will be harder.
- The small model only decides whether text is a complaint. Categories come from the keyword rules, because the model often mislabelled them.

## Roadmap (finale)

1. **A fully voice-led conversation.** The agent asks for missing details, reads back a summary, and takes a spoken "haan" or "nahi" for every step, including verification and appeal consent.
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
