# Awaaz Setu (आवाज़ सेतु)

**A voice agent that takes civic complaints in any Indian language and follows them until they are actually fixed.**

> 🔗 **Live demo:** _coming soon_ · 🎥 **Demo video:** _coming soon_ · 📄 **Idea doc:** Activity 1, Draft 4

---

## The problem

A deep pothole opens on a town's main road. A schoolboy falls off his bicycle, and an elderly man twists his ankle in it at night. A month later the pothole is still there. Some residents gave up on the online portal. Others filed complaints that went to the wrong department, or were marked "resolved" with no repair.

CPGRAMS gets **over 25 lakh grievances a year**, and that counts only people who managed to file one. Only about **10.6% of Indians speak English** and nearly **19% cannot read or write**. Many people speak their mother tongue fluently but have never learned to write it, and dialects such as Bhojpuri and Marwari are mostly spoken. In the government's own feedback calls for January 2026, **4,263 of 11,012 citizens (about 4 in 10) were not satisfied** with how their complaint was closed.

## What Awaaz Setu does

A resident taps one button and speaks in any language, dialect or mix of languages:

> *"Hanuman mandir ke saamne bada gaddha hai. Kal ek bachcha gir gaya."*

The agent then does the rest:

| Step | What happens |
|---|---|
| **1. Listen** | Transcribes noisy, code-mixed speech and detects the language |
| **2. Ask** | Asks at most 2 short follow-up questions, only for details that are missing (where? since when? anyone hurt?) |
| **3. Confirm** | Reads back a one-line summary. The resident says *haan* or *nahi* |
| **4. Route** | Works out the location from landmarks, assigns the department and officer, and sets a 7-day deadline |
| **5. Group** | If the same issue is already open within 200 m, the complaint joins that ticket. The affected count and priority go up, and injuries are tracked |
| **6. Update** | Sends voice updates in the resident's language |
| **7. Verify** | When the officer marks the ticket resolved, the agent asks the resident *"Is it really fixed?"* A spoken **"nahi"** reopens it |
| **8. Escalate** | If the deadline passes, the agent asks for consent, then drafts a formal appeal with evidence (affected count, audio, dates) |

Every screen works without reading: large icons, colour-coded status, and every message is also played aloud.

---

## Demo walkthrough (acceptance test)

This scenario must pass end to end on the hosted link:

1. A citizen records a **Hinglish pothole complaint over traffic noise**.
2. The agent asks **one follow-up**, and the citizen answers.
3. The agent reads back a summary. The citizen says **"haan"** and hears the ticket number read digit by digit.
4. The complaint is **merged into an existing cluster of 15 pothole reports**, and the agent says how many others reported it.
5. On the officer dashboard, the officer sees the cluster on the map and clicks **Mark resolved**.
6. The citizen gets a simulated voice call, *"Is it really fixed?"*, and says **"nahi"**. The ticket is **reopened** and the officer is flagged.
7. A demo control **fast-forwards past the deadline**. The citizen consents, and a **formal appeal letter** is generated.

> Judges without a microphone, or who don't speak Hindi, can press **"Try a sample complaint"**. It plays pre-recorded clips (Hindi, Tamil, Bhojpuri, Hinglish with traffic noise) through the same pipeline.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Citizen app (mobile web)"]
        MIC["🎙️ Mic button<br/>MediaRecorder + noise suppression"]
        VAD["Voice activity detection<br/>2.5 s end-of-speech"]
        PLAY["🔊 Auto-play replies<br/>0.75x / 1x"]
    end

    subgraph API["Next.js API routes (Vercel)"]
        TURN["/api/voice/turn"]
        STT["Speech-to-text<br/>Sarvam (Indic, code-mixed)"]
        AGENT["Agent brain<br/>Claude: structured JSON"]
        TTS["Text-to-speech<br/>Sarvam (reply in user's language)"]
        DEDUP["Dedup + routing<br/>landmark → lat/lng → 200 m cluster"]
    end

    subgraph DB["Supabase"]
        PG[("Postgres<br/>tickets, reports, events")]
        ST[("Storage<br/>audio evidence")]
        RT["Realtime<br/>push updates"]
    end

    OFF["Officer dashboard<br/>Leaflet map, clusters, deadlines"]

    MIC --> VAD --> TURN
    TURN --> STT --> AGENT --> TTS --> PLAY
    AGENT --> DEDUP --> PG
    TURN --> ST
    PG --> RT --> PLAY
    OFF <--> PG
```

### One conversational turn

```mermaid
sequenceDiagram
    participant U as Citizen
    participant B as Browser
    participant S as /api/voice/turn
    participant STT as Sarvam STT
    participant LLM as Claude
    participant TTS as Sarvam TTS
    participant DB as Supabase

    U->>B: speaks (noisy, Hinglish)
    B->>B: noiseSuppression + VAD trims silence
    B->>S: audio blob + session_id
    S->>DB: store audio, load session state
    S->>STT: audio
    STT-->>S: transcript + language code
    S->>LLM: transcript + session state + landmark list
    LLM-->>S: JSON {issue, landmark_id, injuries,<br/>missing_fields, next_action, reply_text}
    alt next_action = file_ticket
        S->>DB: find open ticket of same type within 200 m
        S->>DB: merge into it or create new ticket, add report
    end
    S->>TTS: reply_text in user's language
    TTS-->>S: audio
    S-->>B: reply audio + transcript + ticket state
    B->>U: plays reply
```

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | **Next.js 15 (App Router) + TypeScript + Tailwind** | One codebase for the citizen app, officer dashboard and API, deployed with one click |
| Speech-to-text | **Sarvam AI** (Saarika) | Built for Indian languages and code-mixed speech, with automatic language detection |
| Text-to-speech | **Sarvam AI** (Bulbul), falling back to the browser's `speechSynthesis` | Natural Indic voices. The fallback keeps the demo working if the API fails |
| Agent / NLU | **Claude** (`claude-opus-5-5`, configurable) using structured outputs | Understands meaning in context ("gaddha" = pothole), picks the landmark, writes the follow-up question and the appeal letter |
| Database + storage + realtime | **Supabase** (Postgres, Storage, Realtime) | Free tier. Realtime lets the officer's "resolved" click reach the citizen instantly |
| Maps | **Leaflet + OpenStreetMap** with marker clustering | Free, no API key |
| Audio capture | `MediaRecorder` + `getUserMedia({noiseSuppression, echoCancellation, autoGainControl})` + `@ricky0123/vad-web` | Filters traffic and crowd noise. A 2.5 s silence timeout means slow speakers are not cut off |
| Hosting | **Vercel** (app) + **Supabase** (data) | Free, HTTPS (needed for mic access), stable public URL |

### Key design decisions

- **Reports vs tickets.** Each resident's complaint is a `report`. Reports on the same issue are grouped under one `ticket`. The affected count is the number of distinct reporters, and the injury count is summed across reports. This is what turns 50 pothole complaints into one high-priority ticket.
- **Landmark-first location.** People say "near Hanuman mandir", not coordinates. The seeded `landmarks` table (name, aliases, lat/lng, ward) goes into the agent prompt, and the agent returns a `landmark_id`. If the match is unclear, it asks a follow-up question. No geocoding API is needed.
- **Fast yes/no, then the model.** A dictionary match handles common answers instantly (*haan, ha, ji, theek hai, aamam, avunu, ho, yes / nahi, na, illa, ledu, no*). Anything else goes to the model.
- **Low-confidence handling.** If the transcript is empty or very short, or the agent marks it `unclear`, the reply is *"Thoda shor hai, kya aap phir se bol sakte hain?"* After two failures, the agent offers a callback.
- **Tone rules in the system prompt.** Replies are under 25 words, in the user's last-used language, and warm and respectful. The agent never blames the user, never promises a repair date, and responds to injuries with empathy.
- **Simulated phone and WhatsApp.** Calls and voice notes appear as in-app "incoming call" cards that auto-play audio. The architecture leaves room to add Exotel/Twilio and the WhatsApp Business API later.
- **Demo mode and guardrails.** Setting `DEMO_MODE=true` serves cached responses for the sample clips, so the hosted demo survives API outages. Per-IP rate limiting protects the API keys on the public URL.

---

## Data model

```
wards        (id, name, geojson)
landmarks    (id, name, aliases[], lat, lng, ward_id)
departments  (id, name, issue_types[])
officers     (id, name, department_id, ward_id, escalation_officer_id)

tickets      (id, code, issue_type, landmark_id, lat, lng, ward_id, department_id, officer_id,
              status, priority, affected_count, injury_count, deadline_at, created_at, updated_at)
reports      (id, ticket_id, citizen_phone, language, audio_url, transcript,
              english_summary, injuries, duration_text, created_at)
ticket_events(id, ticket_id, type, actor, payload, created_at)   -- full history / evidence trail
sessions     (id, citizen_phone, language, state jsonb, turns jsonb, created_at)
notifications(id, citizen_phone, ticket_id, kind, text, audio_url, read, created_at)
appeals      (id, ticket_id, consent_at, letter_markdown, created_at)
```

**Ticket status flow:**
`Open → In progress → Resolved-pending-check → Closed`
`Resolved-pending-check → Reopened` when the citizen says "no"
`Open / Reopened → Appealed` when the deadline has passed and the citizen consents

**Seed data:** 1 town, 5 wards, 10 landmarks, 6 departments with officers, and 30 sample complaints, including a **pothole cluster of 15** near Hanuman Mandir.

---

## Project structure (planned)

```
awaaz-setu/
├── app/
│   ├── page.tsx                      # Citizen app: one big mic button
│   ├── complaints/page.tsx           # "My complaints": colour icons + audio
│   ├── officer/page.tsx              # Officer dashboard: map + ticket queue
│   ├── officer/tickets/[id]/page.tsx # Ticket detail: audio, transcript, translation, deadline
│   ├── appeal/[id]/page.tsx          # Printable appeal letter
│   └── api/
│       ├── voice/turn/route.ts       # audio → STT → agent → (dedup) → TTS
│       ├── tickets/route.ts
│       ├── tickets/[id]/resolve/route.ts
│       ├── tickets/[id]/verify/route.ts
│       ├── tickets/[id]/appeal/route.ts
│       └── demo/fast-forward/route.ts
├── components/                       # MicButton, IncomingCall, TicketCard, ClusterMap...
├── lib/
│   ├── stt.ts  tts.ts                # Sarvam clients (+ fallbacks)
│   ├── agent.ts                      # Claude prompt + JSON schema
│   ├── dedup.ts                      # haversine + clustering
│   ├── yesno.ts                      # multilingual yes/no lexicon
│   └── supabase.ts
├── supabase/
│   ├── migrations/                   # schema
│   └── seed.sql                      # demo town
├── public/samples/                   # sample complaint clips
└── docs/
    └── test-scenarios.md             # voice test scenarios dictated with Wispr Flow
```

---

## Getting started

### Prerequisites
- Node.js 20+
- A [Supabase](https://supabase.com) project (free tier)
- A [Sarvam AI](https://www.sarvam.ai) API key
- An [Anthropic](https://console.anthropic.com) API key

### Setup

```bash
git clone https://github.com/anirudh233/AWAAZ-SETU.git
cd AWAAZ-SETU
npm install
cp .env.example .env.local   # fill in the keys below

# create schema + demo data
npx supabase db push
psql "$SUPABASE_DB_URL" -f supabase/seed.sql

npm run dev                  # http://localhost:3000
```

### Environment variables

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public key for the browser and Realtime |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key for writes |
| `SARVAM_API_KEY` | Speech-to-text and text-to-speech |
| `ANTHROPIC_API_KEY` | Agent reasoning |
| `LLM_MODEL` | Defaults to `claude-opus-5-5` |
| `DEMO_MODE` | `true` serves cached responses for the sample clips |
| `RATE_LIMIT_PER_MIN` | Per-IP limit on `/api/voice/turn` |

### Deploy
1. Push to GitHub, then import the repo in Vercel.
2. Add the environment variables in the Vercel project settings.
3. Run the migration and seed against the Supabase project.
4. Open `https://<project>.vercel.app`. HTTPS is required for microphone access.

---

## Built with Wispr Flow

Following the hackathon brief, we used **Wispr Flow** to dictate the voice test scenarios and agent prompts. Speaking them, rather than typing, let us capture realistic, informal, code-mixed phrasing at different speeds. The dictated scenarios are in [`docs/test-scenarios.md`](docs/test-scenarios.md) and drive the sample clips and regression checks.

---

## How we'll measure impact (pilot)

- Share of complaints filed by first-time portal users
- Share of users who finish the voice flow without help, including in noisy settings
- Accuracy on dialects and mixed languages
- Number of false closures caught by the verification call
- Median time from complaint to confirmed repair, compared with the town's baseline
- Share of residents who say the issue was actually fixed (target: above the national ~6 in 10)

**Pilot target:** one town of about 1 lakh residents, 1,000 voice complaints in 3 months.

## Known limitations and risks

- **Officers not acting** is the biggest risk. We address it by starting with a partner city that uses the dashboard, by making delays visible through deadlines and grouped tickets, and by escalating automatically through appeals.
- **Misheard dialects or vague locations** ("near the tea shop"). We address this with follow-up questions and a read-back confirmation before anything is filed.
- **The prototype simulates phone calls and WhatsApp.** A missed-call number and WhatsApp integration are future work.
- **Non-partner cities** would need a CSC operator to submit to CPGRAMS (OTP and CAPTCHA). In this prototype, that path only produces the combined complaint draft.

## Team

_Add names, roles and links._

## License

MIT
