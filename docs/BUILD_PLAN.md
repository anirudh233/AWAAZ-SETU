# Awaaz Setu: Build Plan (3 people, deadline 30 Nov, 11:59 pm)

Internal team document. The README is for judges; this file is for us.

**Rule #1:** `docker compose up --build` on a fresh clone, with **no `.env`**, must always show the app on port 3000. If we break that, nothing else counts.
**Rule #2:** Submit by **30 Nov, 9:00 pm**. The last 3 hours are buffer, not build time.

---

## 1. What the brief requires and how we meet it

| Brief requirement | Design decision |
|---|---|
| Public GitHub repo, starts from our code | Single Next.js app in one container. No external database or cloud service needed to boot |
| `docker-compose.yml`, one command, port 3000 shows the app | `services.app` builds the Dockerfile and maps `3000:3000`. The app is served at `/` |
| Starts and shows main screen **without secret keys** | Every key-based service has a **keyless fallback**: browser STT, rule engine, browser TTS. A "key not set" badge shows which engine is active |
| `.env.example`, app starts without `.env` | Compose uses `${VAR:-}` interpolation, not `env_file`, so a missing `.env` never fails |
| ≥ 300 lines of our own code | Estimate ~2,500 lines across 10 modules |
| ≤ 3 min YouTube video | Section 11 has a scripted walkthrough of the acceptance test |
| Pitch deck PDF, **text** that covers problem/solution, users, dependencies + what if they fail, launch plan | Section 12 has a slide-by-slide text outline. The dependency/fallback table comes straight from our architecture |
| Live link optional (bonus) | Deploy the same Dockerfile to Render. Only after feature freeze |

### Why not Supabase / Vercel (from the first plan)
Judges run `docker compose up` with no keys. A hosted database needs keys and internet, so it fails Rule #1. Instead we use **SQLite inside the container**, seeded automatically on boot, plus **polling** (every 3 s) instead of Realtime. It's simpler and has nothing that can break.

---

## 2. Architecture overview

```
┌──────────────────────────── Browser ─────────────────────────────┐
│  Citizen app (/)                      Officer dashboard (/officer)│
│  ┌────────────┐  ┌─────────────┐      ┌────────┐ ┌─────────────┐ │
│  │ MicButton  │  │ Browser STT │      │ Map    │ │ Ticket list │ │
│  │ recorder + │  │ (keyless)   │      │Leaflet │ │ + detail    │ │
│  │ silence det│  └─────────────┘      └────────┘ └─────────────┘ │
│  └─────┬──────┘        │                    ▲          ▲          │
│        │ audio blob + browser transcript    │ poll 3s  │          │
│  ┌─────▼──────────────────────────┐         │          │          │
│  │ Player: Sarvam wav OR          │◄─┐      │          │          │
│  │ speechSynthesis (keyless)      │  │      │          │          │
│  └────────────────────────────────┘  │      │          │          │
│  IncomingCall overlay ◄── poll 3s ───┼──────┼──────────┤          │
└──────────────┬───────────────────────┼──────┼──────────┼──────────┘
               │ POST /api/voice/turn  │      │ REST     │
┌──────────────▼───────────────────────┴──────┴──────────┴──────────┐
│                Next.js server (single Docker container)           │
│  M6 Flow (state machine) ──► M5 Agent: Claude ▸ rule engine       │
│        │          │                                               │
│        │          └──► M4 STT: Sarvam ▸ browser transcript        │
│        │               M4 TTS: Sarvam ▸ "speak this text" client  │
│        ▼                                                          │
│  M2 Ticket service: dedup 200 m · routing · deadlines · status    │
│        ▼                                                          │
│  M1 SQLite (/app/data/awaaz.db) + audio files (/app/data/audio)   │
└───────────────────────────────────────────────────────────────────┘
```

### Life of one complaint (what happens under the hood)
1. The citizen picks **हिन्दी** and taps the mic. The browser opens the mic with `noiseSuppression`, `echoCancellation` and `autoGainControl` on.
2. While they speak:
   - `MediaRecorder` records webm/opus as evidence.
   - In keyless mode, Chrome's `webkitSpeechRecognition` (`lang=hi-IN`) produces live captions.
   - An `AnalyserNode` measures loudness against the noise floor. After **2.5 s of silence** (or 30 s total), recording stops.
3. The client POSTs to `/api/voice/turn` as multipart: `sessionId`, `citizenId`, `lang`, `audio`, `browserTranscript`, `browserConfidence`.
4. The server saves the audio to `/app/data/audio/<uuid>.webm`. With a Sarvam key it re-transcribes the audio, which is better for code-mixed speech; without one it uses the browser transcript.
5. **Flow (M6)** loads the session (state `COLLECTING`). It calls **Agent (M5)**, which returns `{intent, fields:{issue_type:"pothole", landmark_id:"hanuman-mandir", injuries:true}, followup_question, readback, english_summary}`.
6. Flow merges the fields into `session.draft`. `since` is missing and fewer than 2 follow-ups have been asked, so it replies with the follow-up: "Yeh gaddha kab se hai?"
7. **TTS (M4)** turns the reply into Sarvam audio, or returns only text for the browser to speak. The client plays it, then re-arms the mic automatically.
8. The citizen says "ek mahine se". The draft is complete, so the state becomes `CONFIRMING` and the reply is the read-back: "Hanuman Mandir ke saamne gaddha, ek mahine se, ek bachcha gira. Sahi hai?"
9. The citizen says "haan". The **yes/no lexicon** matches without calling the model. Flow calls **Ticket service (M2)** `fileReport(draft)`, which finds an open pothole ticket within 200 m (the seeded cluster of 15) and merges into it. `affected_count` rises to 16, `injury_count` rises, and a `merged` event is logged.
10. Reply: "Aapki shikayat darj ho gayi. Number: A S ek shunya chaar do. Aap akele nahi hain, 15 aur logon ne yahi bataya hai." State becomes `FILED`.
11. The officer clicks **Mark resolved**. The ticket moves to `RESOLVED_PENDING_CHECK`, and a `verify` notification is created for each real citizen on the ticket.
12. The citizen tab, polling every 3 s, shows the **IncomingCall** overlay. Tapping *Answer* plays "Officer ne kaha theek ho gaya. Kya sach mein theek hua?" and opens the mic in a `VERIFYING` session.
13. "nahi" moves the ticket to `REOPENED`, logs a `false_closure` event and adds a flag on the officer.
14. **Fast-forward** makes the deadline pass, which creates an `appeal_consent` notification. The citizen gets a call in an `APPEAL_CONSENT` session and says "haan". The ticket moves to `APPEALED`, **M9** generates the letter (Claude, or a template without a key), and `/appeal/<id>` opens.

---

## 3. Shared contracts (Person A pushes these within the first 2 hours; all 3 code against them)

### `lib/types.ts`

```ts
export type Lang = "hi-IN" | "en-IN" | "ta-IN" | "te-IN" | "bn-IN" | "mr-IN" | "kn-IN";
export type IssueType =
  | "pothole" | "water" | "garbage" | "streetlight"
  | "power_cut" | "drain" | "ration" | "pension" | "other";
export type TicketStatus =
  | "OPEN" | "IN_PROGRESS" | "RESOLVED_PENDING_CHECK"
  | "CLOSED" | "REOPENED" | "APPEALED";
export type SessionMode = "COMPLAINT" | "VERIFY" | "APPEAL_CONSENT";
export type FlowState =
  | "COLLECTING" | "CONFIRMING" | "FILED"          // COMPLAINT mode
  | "AWAITING_YES_NO" | "DONE";                    // VERIFY / APPEAL_CONSENT modes

export interface Draft {
  issue_type?: IssueType;
  landmark_id?: string;
  location_text?: string;   // raw words if no landmark matched
  since?: string;           // "1 month", "kal se"
  injuries?: boolean;
  injury_note?: string;
  urgency?: "low" | "medium" | "high";
  english_summary?: string;
}

export interface AgentResult {
  intent: "complaint" | "answer" | "yes" | "no" | "unclear" | "other";
  fields: Draft;
  followup_question?: string;   // in user's language, for the MOST important missing field
  readback?: string;            // one-sentence summary in user's language, ending in "sahi hai?"-style question
  empathy?: string;             // short supportive line, esp. on injuries
  engine: "claude" | "rules";
}

export interface Ticket {
  id: string; code: string; issue_type: IssueType;
  landmark_id: string | null; landmark_name: string | null;
  lat: number; lng: number; ward: string;
  department: string; officer: string;
  status: TicketStatus; affected_count: number; injury_count: number;
  priority: number; deadline_at: string; overdue: boolean;
  english_summary: string; created_at: string;
}

export interface TurnResponse {
  sessionId: string;
  mode: SessionMode;
  state: FlowState;
  transcript: string;
  replyText: string;
  replyLang: Lang;
  replyAudioB64?: string;       // present only when Sarvam TTS is on
  ticket?: Pick<Ticket, "id" | "code" | "status" | "affected_count">;
  merged?: boolean;
  appealId?: string;
  listenAgain: boolean;         // client should auto re-open mic after playback
}

export interface Notification {
  id: string; ticket_id: string; kind: "verify" | "appeal_consent" | "callback" | "update";
  text: string; lang: Lang; seen: boolean; created_at: string;
}

export interface Engines { stt: "sarvam" | "browser"; llm: "claude" | "rules"; tts: "sarvam" | "browser"; }
```

### API contract

| Method | Path | Body / query | Returns | Owner |
|---|---|---|---|---|
| GET | `/api/health` | | `{ok, engines: Engines}` | A |
| POST | `/api/voice/turn` | multipart: `sessionId?`, `citizenId`, `lang`, `mode`, `ticketId?`, `audio?`, `browserTranscript?`, `browserConfidence?` | `TurnResponse` | B |
| GET | `/api/tickets` | `?status=&type=` | `Ticket[]` sorted by priority | A |
| GET | `/api/tickets/[id]` | | `{ticket, reports[], events[]}` | A |
| POST | `/api/tickets/[id]/status` | `{status: "IN_PROGRESS" \| "RESOLVED_PENDING_CHECK"}` | `Ticket` | A |
| GET | `/api/citizen/[citizenId]/tickets` | | `Ticket[]` | A |
| GET | `/api/notifications` | `?citizenId=` | `Notification[]` (unseen) | A |
| POST | `/api/notifications/[id]/seen` | | `{ok}` | A |
| GET | `/api/appeals/[id]` | | `{appeal, ticket}` | A |
| GET | `/api/audio/[file]` | | audio stream | A |
| POST | `/api/demo/fast-forward` | `{days: 8}` | `{overdue: n}` | A |
| POST | `/api/demo/reset` | | `{ok}` | A |

> **Mocking rule:** until an API is real, the consumer creates `lib/mock/*.ts` that returns the same shapes. Delete mocks at checkpoint 3.

---

## 4. Module-by-module, step by step

Each module lists **what it does**, the **files**, the **steps** and a **done-when** test.

### M0: Platform & Docker (Person A, hours 0–2)

**Does:** scaffolds the app, makes it start with one command, and reports which engines are active.

1. Scaffold in a temp folder, then move it in, because `create-next-app` refuses non-empty folders:
   ```bash
   npx create-next-app@latest tmp-app --ts --tailwind --app --eslint --no-src-dir --import-alias "@/*"
   rsync -a tmp-app/ ./ --exclude .git && rm -rf tmp-app
   npm i better-sqlite3 zod @anthropic-ai/sdk leaflet react-leaflet uuid
   npm i -D @types/better-sqlite3 @types/leaflet @types/uuid
   ```
2. `next.config.ts`: `serverExternalPackages: ["better-sqlite3"]`.
3. **`Dockerfile`**: single stage for reliability. A standalone multi-stage build risks missing the native `.node` file.
   ```dockerfile
   FROM node:20-bookworm-slim
   RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
       && rm -rf /var/lib/apt/lists/*
   WORKDIR /app
   COPY package.json package-lock.json ./
   RUN npm ci
   COPY . .
   RUN npm run build
   ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/app/data
   EXPOSE 3000
   CMD ["npm", "start"]
   ```
   The build tools are a safety net in case the better-sqlite3 prebuilt binary fails, for example on a judge's ARM Mac.
4. **`docker-compose.yml`**:
   ```yaml
   services:
     app:
       build: .
       ports:
         - "3000:3000"
       environment:
         SARVAM_API_KEY: ${SARVAM_API_KEY:-}
         ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}
         LLM_MODEL: ${LLM_MODEL:-claude-opus-5-5}
         RATE_LIMIT_PER_MIN: ${RATE_LIMIT_PER_MIN:-20}
   ```
   Don't use `env_file:`. It errors when `.env` is missing on older Compose versions. Compose reads `.env` automatically for `${}` interpolation and silently ignores it if absent.
5. **`.dockerignore`**: `node_modules`, `.next`, `.env*`, `data`, `.git`.
6. **`.env.example`**: every variable from the README table, with placeholder values and comments. **`.gitignore`**: add `.env`, `data/`.
7. **`lib/config.ts`**: read env once and export `engines: Engines`. Rule: a key that is present and non-empty switches the engine on.
8. **`app/api/health/route.ts`**: returns `{ok:true, engines}`.
9. `export const dynamic = "force-dynamic"` on API routes that touch the DB. Add `export const runtime = "nodejs"` too, because SQLite won't run on the edge runtime.

**Done when:** a fresh `git clone` + `docker compose up --build` shows the Next.js page at `localhost:3000` on **all 3 laptops**.

### M1: Data layer (Person A, hours 2–5)

**Does:** creates the SQLite database on first run, seeds the demo town, and provides typed data access.

1. **`lib/db.ts`**: one connection, cached on `globalThis` so dev hot-reload doesn't open new ones. Run `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`, `mkdirSync(DATA_DIR + "/audio", {recursive:true})`, and `CREATE TABLE IF NOT EXISTS` for all tables (schema is in the README). Store the `aliases` and `turns` columns as JSON text.
2. On connection: if `SELECT COUNT(*) FROM landmarks` is 0, run `seed()`.
3. **`lib/seed.ts`**: demo town data.
   - **Town:** pick one real small-town centre (lat/lng) and spread 10 landmarks within about 2 km so the map looks real. Use **fictional** officer names.
   - **10 landmarks**, each with aliases in Latin and native script. For example, Hanuman Mandir: `["hanuman mandir","hanuman temple","हनुमान मंदिर","bajrang mandir"]`. Others: Bus Stand (`बस अड्डा`), Sarkari School (`सरकारी स्कूल`), Railway Phatak, Sabzi Mandi, Primary Health Centre, Masjid Chowk, Panchayat Bhawan, Pani ki Tanki (`पानी की टंकी`), Gandhi Park.
   - **5 wards**, each landmark mapped to one.
   - **6 departments:** Roads (pothole), Water Supply (water), Sanitation (garbage, drain), Electricity (power_cut, streetlight), Food & Civil Supplies (ration), Social Welfare (pension). Each has an officer per ward or one shared officer, plus an `escalation_officer` (for example, the Municipal Commissioner).
   - **30 reports:**
     - **15 pothole reports at Hanuman Mandir** under ONE ticket, with `affected_count=15`, `injury_count=2` and `status=OPEN`.
     - The other 15 spread across types and statuses, including one `IN_PROGRESS`, one `CLOSED`, and one **already overdue** so the overdue badge shows.
     - Seeded citizens use ids like `seed-01`. Notifications are never sent to `seed-*` citizens.
4. Export data-access functions: `getLandmarks()`, `getTicket(id)`, `listTickets(filter)`, `insertReport()`, `insertEvent()`, `upsertSession()`, `getSession()`, `createNotification()`, `listNotifications(citizenId)`, and so on.
5. `resetDb()` drops all rows and reseeds. It is used by `/api/demo/reset`.

**Done when:** `GET /api/tickets` returns the seeded tickets, and the pothole cluster has 15 affected.

### M2: Ticket service (Person A, hours 5–10)

**Does:** all the business rules for tickets: dedup, routing, deadlines, status changes and notifications.

1. **`lib/geo.ts`**: `haversineMeters(a, b)`.
2. **`lib/tickets.ts`**:
   - `fileReport({draft, citizenId, lang, transcript, audioPath})`:
     1. Resolve coordinates from `draft.landmark_id`. If only `location_text` is known, use the ward centre and flag `location_approx`.
     2. Find candidates: `status IN (OPEN, IN_PROGRESS, REOPENED) AND issue_type = draft.issue_type`, filtered in JS by `haversine ≤ 200`.
     3. **If one matches**, insert the report on that ticket, set `affected_count = COUNT(DISTINCT citizen_id)`, add 1 to `injury_count` if this report has injuries, and log a `merged` event.
     4. **Otherwise**, create a ticket:
        - `code = "AS-" + (1000 + rowid)`
        - department from issue type, officer from department + ward
        - `deadline_at = now + 7 days`
        - log a `created` event
     5. Return `{ticket, merged, othersCount: affected_count - 1}`.
   - `priority(t) = t.affected_count + 5 * t.injury_count + (overdue ? 10 : 0)`.
   - **Status machine.** Allowed transitions:
     ```
     OPEN → IN_PROGRESS | RESOLVED_PENDING_CHECK | APPEALED
     IN_PROGRESS → RESOLVED_PENDING_CHECK | APPEALED
     RESOLVED_PENDING_CHECK → CLOSED | REOPENED
     REOPENED → IN_PROGRESS | RESOLVED_PENDING_CHECK | APPEALED
     ```
     Anything else throws, and the API returns 409.
   - `markResolved(id)`: set the status, log an event, and create a `verify` notification for each **non-seed** citizen on the ticket. The text and language come from that citizen's report.
   - `verify(id, citizenId, fixed)`:
     - fixed → `CLOSED`
     - not fixed → `REOPENED`, log a `false_closure` event, and `officers.false_closures += 1`
   - `fastForward(days)`: `UPDATE tickets SET deadline_at = datetime(deadline_at, '-N days')`. For each overdue `OPEN`/`REOPENED` ticket with non-seed citizens and no consent notification yet, create an `appeal_consent` notification.
   - `appeal(id, citizenId)`: set status `APPEALED`, then call `generateAppeal()` from M9 and store the result.
3. The REST routes from the API table are thin wrappers around these functions.
4. **`scripts/smoke.mjs`** (`npm run smoke`): runs the acceptance flow over HTTP with text-only turns (`browserTranscript`, no audio). We rerun it after every merge.

**Done when:** `npm run smoke` passes: file → merged into the cluster → resolve → verify "nahi" → reopened → fast-forward → consent → appealed.

### M3: Audio capture (Person B, hours 2–8)

**Does:** captures speech reliably on cheap phones and in noise, decides when the person has finished, and gives live captions.

**`lib/client/useVoiceInput.ts`** is a React hook: `const {state, level, interim, start, stop} = useVoiceInput({lang, onResult})`. `onResult` receives `{audio: Blob, browserTranscript, browserConfidence}`.

1. `navigator.mediaDevices.getUserMedia({audio:{noiseSuppression:true, echoCancellation:true, autoGainControl:true, channelCount:1}})`.
2. `new MediaRecorder(stream, {mimeType:"audio/webm;codecs=opus"})`. Check `MediaRecorder.isTypeSupported` and fall back to the default type.
3. **Silence detection, no WASM needed:**
   - Connect the stream to an `AudioContext` with an `AnalyserNode`, and compute RMS every 100 ms.
   - Average the first 400 ms to get the **noise floor**. Set `threshold = max(0.015, floor × 2.5)`. Because it adapts, traffic noise doesn't count as speech.
   - Speech starts once 300 ms are above the threshold.
   - Stop once 2.5 s are below the threshold after speech has started. This keeps slow speakers from being cut off.
   - Hard cap at 30 s.
   - Expose `level` (0–1) for the pulsing mic ring.
4. **Browser STT** runs in parallel when `engines.stt === "browser"`:
   - `new (window.SpeechRecognition || window.webkitSpeechRecognition)()`, with `lang` set, `continuous=true` and `interimResults=true`.
   - Collect the final transcripts and their average `confidence`, and put the interim text in `interim` for live captions.
   - Stop it at the same moment as the recorder.
   - **Gotcha:** for `hi-IN`, Chrome returns **Devanagari** ("हनुमान मंदिर के सामने गड्ढा"), so the M5 lexicons need native-script entries.
   - **Gotcha:** this API isn't in Firefox, and it is unreliable in Safari. Show "Use Chrome, or tap a sample complaint".
5. **Sample mode.** `public/samples/samples.json` lists `{id, lang, label, transcript, audio?}`. Tapping a sample skips the mic and calls `onResult` with the transcript, and with the audio blob if a clip exists. Ship at least 4: a Hinglish pothole with traffic noise, Tamil water, Bhojpuri-style Hindi garbage, and an English streetlight report.
6. Clean up: stop the tracks, close the AudioContext, and abort recognition on unmount.

**Done when:** on a phone in Chrome over localhost or HTTPS, speaking stops recording automatically after about 2.5 s of silence and shows a Devanagari transcript, even with a traffic video playing in the background.

### M4: Speech adapters (Person B, hours 8–11)

**Does:** wraps Sarvam STT and TTS behind interfaces that **never throw**. Any failure falls back to the browser engines.

1. **`lib/voice/stt.ts`**: `transcribe(audioPath, langHint): Promise<{text, lang, confidence} | null>`.
   - With no key, return `null` and let Flow use `browserTranscript`.
   - With a key, POST multipart to Sarvam's speech-to-text endpoint: header `api-subscription-key`, `file`, `model` (Saarika), `language_code: "unknown"` for auto-detect.
   - **Check current endpoint, model and audio-length limits at docs.sarvam.ai before coding.**
   - 8 s `AbortController` timeout. On any error, log it and return `null`.
2. **`lib/voice/tts.ts`**: `synthesize(text, lang): Promise<string | undefined>` returns base64 audio.
   - With no key, or on error, return `undefined`. The client then speaks the text with `speechSynthesis`.
   - With a key, POST to Sarvam text-to-speech: `{text, target_language_code: lang, model: <Bulbul>, speaker}` and return `audios[0]`.
3. **Client player** `lib/client/player.ts`: `play(resp, rate)`.
   - If `replyAudioB64` is present, `new Audio("data:audio/wav;base64,...")` with `playbackRate = rate`.
   - Otherwise use `SpeechSynthesisUtterance` with `lang` and `rate`. Pick a voice from `getVoices()` whose `lang` starts with the same prefix; if none, try `hi-IN`, then the default.
   - Resolve the promise on `ended`/`end`, so the mic re-arms only after playback finishes. Without this, the mic records our own voice.
4. **Number reading:** `spellCode("AS-1042", lang)` gives "A S ek shunya chaar do" (hi) or "A S one zero four two" (en). Other languages get digits separated by commas, which TTS reads one at a time.

**Done when:** a reply plays with and without `SARVAM_API_KEY`, and pulling the network cable mid-request still produces spoken output via the fallback.

### M5: Agent brain (Person B, hours 4–14)

**Does:** turns a transcript into structured fields and the next thing to say. The rule engine always works; Claude makes it smarter when a key is set.

**`lib/agent/index.ts`**: `understand({transcript, lang, mode, draft, missing}): Promise<AgentResult>`. It tries Claude if enabled, and on any error, timeout or refusal it uses the rules.

#### 5a. Yes/no fast path (`lib/agent/yesno.ts`)
Normalise the text (lowercase, strip punctuation), tokenise, and match against these word lists:
- **YES:** haan, han, haa, ha, ji, jee, "ji haan", "theek hai", thik, sahi, bilkul, yes, yeah, ok, okay, aamam, aama, avunu, ho, hoy, hya, howdu, हाँ, हां, जी, ठीक, सही, बिल्कुल, ஆமாம், అవును, হ্যাঁ, होय, ಹೌದು
- **NO:** nahi, nahin, nai, na, naa, no, nope, illa, illai, ledu, nako, naahi, नहीं, नही, ना, இல்லை, లేదు, না, नाही, ಇಲ್ಲ
- Exactly one side matching gives `yes` or `no`. Both or neither gives `unclear`, and the turn goes to Claude if available.
- Watch for "nahi" inside a complaint, as in "light **nahi** aa rahi". Use the yes/no path **only** in the `CONFIRMING` and `AWAITING_YES_NO` states.

#### 5b. Rule engine (`lib/agent/rules.ts`)
- **Issue lexicon** (substring match on the normalised text, in Latin and native script):
  - pothole: gaddha, gadda, khadda, गड्ढा, गड्डा, खड्डा, pothole, kuzhi, குழி, gunta, గుంత, sadak tooti, सड़क टूटी
  - water: paani, pani, पानी, nal, नल, tanker, water, tanni, தண்ணீர், neellu, నీళ్ళు, jol, জল
  - garbage: kachra, kooda, कचरा, कूड़ा, garbage, kuppai, குப்பை, chetta, చెత్త, moyla, ময়লা
  - streetlight: "street light", streetlight, khamba, खंभा, "batti band", बत्ती
  - power_cut: bijli, बिजली, current, karent, "power cut", "light nahi", "लाइट नहीं"
  - drain: naali, nali, नाली, nala, नाला, gutter, drain, sakkadai
  - ration: ration, राशन, "ration card"; pension: pension, पेंशन
- **Ambiguity rule:** "light nahi aa rahi" matches both power_cut and streetlight, so leave `issue_type` unset. This makes Flow ask "Ghar ki bijli ya sadak ki batti?"
- **Landmark:** match the aliases from the DB and choose the longest match.
- **Injuries:** gir gaya, gir gayi, chot, ghayal, घायल, चोट, गिर, accident, injured, hurt, kaayam (Tamil).
- **Since:** regexes for kal, parso, `\d+ din`, hafte, mahine, saal, कल, दिन, महीने, week, month.
- **Templates:** `lib/agent/templates.ts` has `{hi, en, ta, te, bn, mr, kn}` × `{ask_location, ask_issue, ask_since, ask_injury_clarify, readback, filed, filed_merged, retry_noise, callback, verify_q, verify_yes, verify_no, appeal_q, appeal_done, ask_change}`. Write hi and en fully. Fill the others with Claude's help or a teammate who speaks the language; otherwise fall back to hi or en.
- **Tone rules** apply to every template: under 25 words, warm, never blame the user, never promise a date, empathise if someone was hurt. For example: "Aapne bilkul sahi kiya ki bataya."

#### 5c. Claude engine (`lib/agent/claude.ts`)
- **Create the client lazily, only when `ANTHROPIC_API_KEY` is set.** `new Anthropic()` with no key fails, and that would break the keyless start.
- Use structured outputs with a Zod schema that mirrors `AgentResult`:
  ```ts
  import Anthropic from "@anthropic-ai/sdk";
  import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

  const res = await client.messages.parse({
    model: process.env.LLM_MODEL || "claude-opus-5-5",
    max_tokens: 2000,
    system: SYSTEM_PROMPT,                 // static → cacheable
    messages: [{ role: "user", content: JSON.stringify({ mode, lang, draft, missing, transcript }) }],
    output_config: { format: zodOutputFormat(AgentSchema), effort: "low" },  // low effort = fast voice turns
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) return rules(...);
  ```
- Timeout 12 s, then fall back to the rules.
- **System prompt outline:**
  1. Role: "You help Indian residents report civic problems by voice. Input is a speech transcript that may be noisy, code-mixed, in any script."
  2. The issue-type list with examples ("gaddha" = pothole; "light nahi aa rahi" is ambiguous, so leave it unset).
  3. The **landmark list** with ids and aliases. Choose an id only if you're confident; otherwise put the words in `location_text`.
  4. Output rules: `followup_question` targets only the single most important missing field; `readback` is one sentence ending in a yes/no question; `english_summary` is for officers.
  5. Tone rules, the same as the templates.
  6. Reply in the language the user spoke **last**, in the script a TTS engine for that language can read.

**Done when:** these 12 transcripts, in Latin and Devanagari, give the correct `issue_type` and `landmark_id` with keys **and** without: the 4 samples, "light nahi aa rahi" (ambiguous), "chai ki dukaan ke paas" (no landmark, so it asks), and a pure-Tamil water complaint.

### M6: Conversation flow + `/api/voice/turn` (Person B, hours 10–16; pairs with A for M2 calls)

**Does:** the deterministic brain of the conversation. The AI understands the speech; **code decides** what happens next.

**`lib/flow.ts`**: `handleTurn(req) → TurnResponse`.

```
load or create session(sessionId, citizenId, mode, ticketId, lang)
text = sttResult?.text ?? browserTranscript ?? ""
if text.trim().length < 2 or browserConfidence < 0.4:
    session.retries++
    if retries >= 2: create "callback" notification; reply callback template; state stays; listenAgain=false
    else: reply retry_noise ("Thoda shor hai, kya aap phir se bol sakte hain?"); listenAgain=true
    return

switch (mode, state):
  COMPLAINT / COLLECTING:
     r = agent.understand(...); draft = merge(draft, r.fields)
     missing = [location if !landmark_id && !location_text,
                issue if !issue_type,
                since if !since]                       // priority order
     if missing.length && session.followups < 2:
         followups++; reply = (r.empathy?) + (r.followup_question || template ask_<missing[0]>)
         listenAgain = true
     else:
         state = CONFIRMING; reply = r.readback || template readback(draft); listenAgain = true
  COMPLAINT / CONFIRMING:
     yn = yesno(text) (→ agent if unclear)
     yes → {ticket, merged, othersCount} = tickets.fileReport(...)
           reply = merged ? filed_merged(code, othersCount) : filed(code); state = FILED; listenAgain=false
     no  → state = COLLECTING; followups = 1; reply = ask_change ("Kya badalna hai?"); listenAgain = true
     unclear → re-ask readback once
  VERIFY / AWAITING_YES_NO:
     yes → tickets.verify(fixed=true)  → verify_yes ("Dhanyavaad! Shikayat band kar di.")
     no  → tickets.verify(fixed=false) → verify_no ("Maaf kijiye. Shikayat dobara khol di hai, officer ko soochit kiya.")
  APPEAL_CONSENT / AWAITING_YES_NO:
     yes → appeal = tickets.appeal(...); reply appeal_done; return appealId
     no  → reply "Theek hai, hum intezaar karenge."
replyAudioB64 = await tts.synthesize(reply, lang)
save session (append turn: {user:text, bot:reply, at})
```

- **Route `app/api/voice/turn/route.ts`:**
  - Parse `formData()` and write the audio to `DATA_DIR/audio/<uuid>.webm`.
  - Apply the rate limit (in-memory `Map<ip, timestamps[]>`, `RATE_LIMIT_PER_MIN`; return 429 beyond it).
  - Call `stt.transcribe` only if Sarvam is enabled, then `handleTurn`.
- Send `language` back in every response. If Sarvam detects a different language from the one picked, switch `session.lang`; this is how a mid-conversation language switch works.

**Done when:** the smoke script and a manual browser run both complete a complaint in ≤ 4 turns, in both keyless and keyed modes.

### M7: Citizen UI (Person C, hours 0–16)

**Does:** a mic-first, almost text-free app that someone who can't read can use.

1. **Layout** (`app/page.tsx`), mobile-first with max width about 480 px:
   - Header: logo + `EngineBadge` (from `/api/health`). It shows "🔑 key not set: built-in engine" or "Sarvam + Claude".
   - `LanguagePicker`: 7 large tiles in native script (हिन्दी, தமிழ், తెలుగు, বাংলা, मराठी, ಕನ್ನಡ, English). Tapping a tile also **speaks** the language name. Store the choice in localStorage.
   - **`MicButton`**: 160 px circle with a ring that pulses with `level`. Four states: idle 🎙️ (blue), listening (red, pulsing), thinking (spinner), speaking 🔊.
   - **Live caption** area: large text with `interim` while speaking, then the final transcript.
   - **Conversation**: bubbles for user and bot, each with a ▶️ replay button.
   - **Speed toggle** 🐢 0.75× / 1×, default 0.85×.
   - "✨ Try a sample complaint" opens a sheet with the sample tiles.
   - Bottom nav: 🎙️ Speak · 📋 My complaints.
2. **Turn loop:**
   - `onResult` → POST `/api/voice/turn` → `play(resp)` → if `resp.listenAgain`, call `start()` again.
   - Keep `sessionId` in state.
   - Reset the session after `FILED`, and show a big ✅ card with the ticket code and "👥 16".
3. **`citizenId`**: generate a uuid in localStorage on first visit. Wrap the localStorage call in try/catch and fall back to an in-memory id.
4. **`app/complaints/page.tsx`**:
   - Cards from `/api/citizen/[id]/tickets`.
   - Status shown as **colour + icon**: 🟡 Open, 🔵 In progress, 🟣 Check pending, 🟢 Closed, 🔴 Reopened, ⚫ Appealed.
   - Also show the issue icon (🕳️ 💧 🗑️ 💡 ⚡ 🚰 🍚 👵), 👥 affected, and ⏰ days left.
   - A ▶️ button speaks a status sentence.
5. **`IncomingCall` overlay** (mounted in the root layout on citizen pages):
   - Poll `/api/notifications?citizenId=` every 3 s. On a `verify` or `appeal_consent` notification, show a full-screen "📞 Awaaz Setu calling…" with a ringtone and a big green **Answer** button.
   - Answer is the user gesture that unlocks audio autoplay. It marks the notification seen, plays `notification.text`, then starts the mic with `mode=VERIFY|APPEAL_CONSENT` and `ticketId`.
   - If the response has `appealId`, show a "📄 View appeal" button that opens `/appeal/[id]`.
6. **Accessibility:** tap targets ≥ 56 px, icons on every action, text ≥ 18 px, high contrast, and no screen that requires reading.

**Done when:** a teammate who doesn't look at the screen text can complete a complaint by listening and tapping only.

### M8: Officer dashboard (Person C, hours 6–18)

**Does:** shows officers clean, prioritised, located tickets with evidence, and holds the demo controls.

1. **`app/officer/page.tsx`**, a two-pane desktop layout:
   - **Left: ticket queue** from `/api/tickets`, sorted by priority and refreshed every 3 s. Each row shows the issue icon, landmark, 👥 affected, 🩹 injuries, a status pill, and a deadline countdown that turns **red "OVERDUE"** when overdue. ⚠️ marks a false closure.
   - **Right: map.** Load `react-leaflet` with `dynamic(() => import(...), {ssr:false})`.
     - OSM tile layer.
     - `CircleMarker` per ticket: `radius = 8 + 3*sqrt(affected)`, colour by status. Using CircleMarker avoids the broken default-marker-icon problem in bundlers.
     - Clicking a marker selects the row.
     - Import `leaflet/dist/leaflet.css`.
   - **Demo bar:** "⏩ Fast-forward 8 days" and "↺ Reset demo", with a confirm prompt before reset.
2. **`app/officer/tickets/[id]/page.tsx`**:
   - Header: code, status, department, officer, deadline.
   - **English summary**.
   - **Reports list:** language chip, original transcript (native script), `<audio controls src="/api/audio/...">` when recorded, injuries.
   - **Timeline** of events, including created, merged ×N, resolved, `false_closure`, and appealed.
   - Buttons: "Start work" (IN_PROGRESS) and **"Mark resolved"**, disabled for invalid transitions.
3. If the map fails (offline), the list still works.

**Done when:** clicking Mark resolved makes the citizen tab ring within 3 s.

### M9: Appeal (generation by Person B, page by Person C, hours 14–18)

**Does:** turns an overdue ticket into a formal, evidence-backed escalation letter.

1. **`lib/appeal.ts`**: `generateAppeal({ticket, reports, events, escalationOfficer})` returns markdown.
   - With Claude: "Write a formal grievance appeal in English to <escalation officer>…". Facts only, with no invented details.
   - Include: ticket code, location, issue, first reported date, deadline missed by N days, affected residents, injuries, false closures with dates, a list of evidence (transcripts, audio file references) and a clear request.
   - Without a key: a template string with the same sections.
2. **`app/appeal/[id]/page.tsx`**: print-styled letter (serif, A4 width) with a "🖨️ Print / Save PDF" button (`window.print()`) and a `@media print` CSS rule that hides the buttons.
3. The citizen also hears "Aapki appeal taiyaar hai, badi adhikari ko bheji ja rahi hai".

**Done when:** the appeal page renders with real numbers from the reopened cluster, in both modes.

---

## 5. Who does what

| | **Person A: Platform & data** | **Person B: Voice & AI** | **Person C: UI, deck & video** |
|---|---|---|---|
| Owns | M0, M1, M2, smoke test, deploy, friend-test | M3, M4, M5, M6, M9 generation, samples, `docs/test-scenarios.md` (dictated with **Wispr Flow**) | M7, M8, M9 page, pitch deck PDF, demo video, README screenshots |
| Strength needed | Node/SQL/Docker | JS audio APIs, prompting | React/Tailwind, design, storytelling |
| Hands off | `lib/types.ts`, all `/api/*` except `voice/turn` | `lib/voice`, `lib/agent`, `lib/flow.ts`, `lib/client/useVoiceInput.ts`, `player.ts` | `app/**` pages, `components/**` |

**File ownership:** only the owner edits a file. To change `lib/types.ts`, ask A in chat; A makes the change and pushes within 15 minutes.

---

## 6. Timeline (T = when the 3 of you start)

| Block | Person A | Person B | Person C | Checkpoint |
|---|---|---|---|---|
| **T+0 → 2** | M0 scaffold, Docker, push `types.ts` + API table | Get Sarvam + Anthropic keys. Spike: browser STT and speechSynthesis in a scratch page; note voices and gotchas | Wireframe both screens on paper. Install the Tailwind theme. Build `EngineBadge` and the layout shell | **CP1 (T+2):** `docker compose up` shows the shell on all 3 laptops |
| **T+2 → 8** | M1 DB + seed, read APIs (`/tickets`, `/health`, `/audio`) | M3 recorder hook + silence detection. M5a yes/no. Start M5b rules | M7 citizen screen against `lib/mock/turn.ts`. M8 list + map against the real `/api/tickets` (available ~T+5) | |
| **T+8 → 12** | M2 `fileReport` + dedup + status machine + write APIs; start the smoke script | M5b rules done, M4 adapters, M6 flow for COMPLAINT mode | M7 turn loop with real `/api/voice/turn`, samples sheet, My complaints | **CP2 (T+12):** keyless complaint via UI creates or merges a ticket. **Merge everything to `main`.** |
| **Sleep, at least 5 h, staggered** | | | | Tired teams break Docker builds |
| **T+17 → 22** | Resolve/verify/fast-forward/appeal APIs + notifications; smoke script complete | M6 VERIFY + APPEAL_CONSENT modes, M5c Claude, M9 generation, retry/callback paths | `IncomingCall`, ticket detail page, appeal page, demo bar | **CP3 (T+22):** full acceptance test passes **keyless** and **keyed**. 🧊 **FEATURE FREEZE** |
| **T+22 → 26** | Friend test on a fresh machine, fix Docker issues, deploy to Render (optional), make the repo public | Record 4+ sample clips (one with real traffic noise), test scenarios with Wispr Flow, tune lexicons from failures | Pitch deck text + PDF export; record and edit the video (Section 11) | |
| **T+26 → submit** | Final README links, tag `v1.0`, verify `docker compose up` from GitHub one last time | Bug-fix only | Upload video (unlisted), commit `docs/pitch-deck.pdf` | **Submit by 30 Nov, 9 pm** |

---

## 7. Git workflow (fast and safe)

- Branches: `a/platform`, `b/voice`, `c/ui`. Rebase on `main` often.
- **Merge to `main` at every checkpoint, then whenever a feature works.** A merges PRs and runs `docker compose up --build` + `npm run smoke` after each merge.
- `main` must **always** pass `docker compose up` with no `.env`. If it breaks, fixing it beats any new feature.
- Never commit `.env`, `data/`, or API keys. Run `git log -p | grep -i "sk-"` before making the repo public.
- Small commits with clear messages. The judges' 300-line rule checks for real work, and the commit history shows it.

---

## 8. Integration and test checklist

### Acceptance test: run in BOTH modes (keyless, then with keys)
- [ ] Fresh clone with no `.env`: `docker compose up --build`, and `localhost:3000` shows the citizen screen with the "key not set" badge
- [ ] Hinglish pothole complaint (spoken over a traffic video) → one follow-up → read-back → "haan" → ticket code spoken digit by digit
- [ ] Merged into the Hanuman Mandir cluster: the reply says "15 aur log", and the officer view shows 16
- [ ] Officer: Mark resolved → citizen tab rings within 3 s
- [ ] "nahi" → REOPENED, ⚠️ false closure on the officer row and in the timeline
- [ ] Fast-forward → OVERDUE red → consent call → "haan" → appeal page with correct numbers
- [ ] Each sample complaint works without a mic
- [ ] Silence or noise only → "Thoda shor hai…" → twice → callback message
- [ ] "light nahi aa rahi" → asks "ghar ki bijli ya sadak ki batti?"
- [ ] Firefox → friendly "use Chrome or try a sample"
- [ ] Reset demo restores 15 affected

### Friend test (hours T+22 → 26, mandatory)
- Someone **not** on the team, on another OS if possible (a Mac M-series is ideal for testing the ARM build), runs only the 3 commands from the README.
- Time it, and write down every point where they got confused. Fix the README, not their laptop.

### `docs/test-scenarios.md` (Person B, dictated using Wispr Flow)
At least 12 scenarios, each with: spoken text, language, speed (fast / slow with pauses), noise, expected `issue_type` / `landmark` / follow-up, and the result in keyless and keyed modes. Dictating them with Wispr Flow gives natural code-mixed phrasing; paste them as-is.

---

## 9. Optional live link (Person A, only after CP3)

1. Render → New → Web Service → connect the GitHub repo → **Runtime: Docker** → Free instance.
2. Health check path: `/api/health`. Set the env vars (keys optional; `RATE_LIMIT_PER_MIN=10` protects them).
3. HTTPS comes built in, which the mic needs. The disk is temporary, so a restart reseeds the data. That's fine for a demo.
4. Free instances sleep after inactivity, so the first load can take about 1 minute. Open the link 2 minutes before judging or recording, and note this in the README.
5. Test on a phone over mobile data.

---

## 10. Risks and the cut list

| Risk | Mitigation |
|---|---|
| better-sqlite3 fails to build on a judge's machine | Build tools are in the Dockerfile. Last resort: swap M1 to a JSON-file store behind the same functions (about 1 h) |
| Browser STT is unreliable for some accents | Sample complaints; Sarvam when a key is present; the retry path |
| Claude is slow for voice | `effort: "low"`, a 12 s timeout, then the rules; `LLM_MODEL` can be set to a faster model |
| Autoplay is blocked | Audio only plays after a tap (mic or Answer button) |
| Leaflet SSR errors | `dynamic(..., {ssr:false})`, and the list works without the map |
| Running out of time | Cut in this order |

**Cut order** (first to go → last):
1. Kannada, Marathi and Bengali templates (keep hi, en, ta)
2. Speed toggle
3. Audio player on ticket detail
4. Claude-written appeal (the template is fine)
5. Sarvam TTS (the browser voice is fine)
6. Ticket detail page (the list row is enough)

**Never cut:** keyless Docker start · the acceptance flow · sample complaints · the deck · the video.

---

## 11. Demo video script (≤ 3:00, Person C records, all help)

| Time | Visual | Voice-over |
|---|---|---|
| 0:00–0:20 | Photo of a pothole + 3 key stats as text | "25 lakh complaints a year reach CPGRAMS, typed by people who can type. Only 1 in 10 Indians speaks English…" |
| 0:20–0:35 | Citizen screen on a phone; pick हिन्दी | "Awaaz Setu: just speak." |
| 0:35–1:20 | Speak the Hinglish complaint with traffic audio playing; follow-up; read-back; "haan"; ticket number; "15 aur log" | Minimal narration; let the app speak |
| 1:20–1:45 | Officer dashboard: cluster on the map, 16 affected, 2 injuries; Mark resolved | "Officers get one prioritised ticket, not 16 scattered ones." |
| 1:45–2:10 | Phone rings → "nahi" → REOPENED + false-closure flag | "A false 'resolved' no longer ends the matter." |
| 2:10–2:30 | Fast-forward → consent → appeal letter | "Missed deadlines turn into formal appeals with evidence." |
| 2:30–2:50 | Architecture slide with the fallback table; terminal showing `docker compose up` with no keys | "Works with no keys: browser speech + rule engine. Add Sarvam and Claude for dialects and noisy audio." |
| 2:50–3:00 | Logo + GitHub URL | "Awaaz Setu: a voice for every complaint." |

Record at 1080p with OBS (phone view via Chrome DevTools device mode next to the officer tab). Upload as **unlisted**, then test the link in an incognito window.

---

## 12. Pitch deck outline (PDF, written as text, Person C with input from A and B)

Judges **read the words**, so every slide needs full sentences, not just pictures.

1. **Title:** Awaaz Setu: civic complaints by voice, followed until fixed. Team names.
2. **Problem:** who has it (daily wage workers, homemakers, elderly pensioners, small shopkeepers in towns, villages and slums); why typing fails them (10.6% speak English, ~19% can't read or write, dialects are mostly spoken); the pothole story; 25 lakh+ CPGRAMS grievances a year; 4 in 10 unhappy with closures (Jan 2026).
3. **Solution:** the 8 steps (listen, ask, confirm, route, group, update, verify, escalate), in one sentence each.
4. **Demo:** 3 screenshots, each with a text caption explaining what happens.
5. **Who it's for and how many:** primary users and officers. Sizing: 25 lakh+ grievances filed a year is the visible floor, and the non-typing population is the hidden demand. Pilot: one town of about 1 lakh residents, 1,000 complaints in 3 months.
6. **How it works:** architecture in words: browser recorder → STT → agent → ticket engine → officer dashboard; dedup within 200 m; status machine; verification calls.
7. **What it depends on, and what if it gets costly or stops working:** the fallback table from the README, plus:
   - Cost per complaint: about 3–4 LLM calls + about 1 minute of STT + TTS. **Calculate this from the current Sarvam and Anthropic pricing pages and write the ₹ number.**
   - Levers: `LLM_MODEL` can switch to a cheaper model; the rule engine costs ₹0; browser STT/TTS are free.
   - Vendor lock-in: adapters can swap Sarvam ↔ Bhashini (government, free for public use) ↔ Whisper.
   - Map tiles: OSM, and the list view works without them.
8. **Launch plan:**
   - **Phase 1 (months 0–3):** partner with one municipality, with the officer dashboard used by its ward engineers. Reach people through ward councillors, ASHA/anganwadi workers, self-help groups, kirana-shop posters with a missed-call number, and CSC operators.
   - **Phase 2 (3–9):** a real missed-call IVR and WhatsApp voice notes; more towns via Smart City / municipal bodies.
   - **Phase 3:** CPGRAMS / state-portal mode through CSC operators in non-partner areas.
   - **Growth loop:** visible cluster counts ("120 people reported this") push action, and fixed issues spread by word of mouth.
9. **How we'll know it worked:** the 6 metrics from the idea doc.
10. **Risks:** officers not acting (partner city, visible deadlines, automatic appeals); dialect errors (follow-ups and read-back).
11. **Ask / next steps:** what we'll build at the finale (Roadmap in the README).

Export to PDF, commit it as `docs/pitch-deck.pdf`, and check that the text can be selected and copied. If not, the judges' reader can't read it either.

---

## 13. Final submission checklist (30 Nov, by 9 pm)

- [ ] Repo is **public**; open it in an incognito window to confirm
- [ ] `docker compose up --build` from a fresh clone, no `.env`, shows the app on `:3000`; friend test passed
- [ ] `.env.example` is present; no secrets anywhere in the git history
- [ ] README: video link, deck link, live link (if any), team names
- [ ] YouTube video ≤ 3:00, public or unlisted, link tested in incognito
- [ ] `docs/pitch-deck.pdf` covers problem/solution, users, dependencies + failure plan, launch plan, written as text
- [ ] Live link (optional) opened from a phone on mobile data
- [ ] Form submitted (**only one submission allowed**), with a screenshot of the confirmation saved
