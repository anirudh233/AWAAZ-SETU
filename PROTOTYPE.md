# Awaaz Setu prototype

A runnable prototype of the voice complaint agent and officer desk. See `README.md` for the full description.

## Run with Docker

From the repository root, run:

```sh
docker compose up --build
```

This starts the app and a `local-models` container with two small open-source models (~265 MB, downloaded on first start): Whisper base detects the spoken language, and multilingual-e5-small understands complaints. No LLM server is needed. Open <http://localhost:3000> in Chrome or Edge. Stop the app with Ctrl+C. Use **Reset demo** in the app to restore the seeded tickets.

To also run the optional large transcriber (Whisper large-v3-turbo), run:

```sh
docker compose --profile ai up --build
```

The first start downloads about 1.6 GB. Give Docker at least 3 GB of memory.

## Run with Node.js

Requires Node.js 20 or newer:

```sh
npm start
```

## Demo flow

1. On the citizen screen, tap the mic and describe a problem in Hindi, Hinglish, English, Tamil, Bengali or Marathi. The agent asks for anything missing (problem, place, injury), reads the complaint back, and files it when you say yes. Replies are spoken in your language.
2. See the new or grouped ticket on the officer dashboard and its live map. Places anywhere in Varanasi are found from an offline OpenStreetMap gazetteer; unclear places get a clarifying question.
3. Change its status: the resident's phone panel rings in their language. On "Resolved" it asks whether the repair really happened ("no" reopens the ticket); "⏩ +3 days" makes the deadline pass and offers an appeal by voice. Ask "AS-1001 ka kya hua?" to hear the status. See `README.md` for the full walkthrough.

The agent's replies come from scripts in five languages (`agent-lines.js`), and its understanding comes from multilingual keyword rules (`server.js`). The small e5 model is asked only when the rules find no category, and the read-back step lets the citizen correct any guess. Unclear audio, silence, corrections and repeated misunderstandings each have a defined response; the last resort is a hand-off to staff with a ticket marked "Needs review".

The prototype needs no API keys. Browser speech recognition uses the browser's online service; spoken replies use the device's built-in speech synthesis when available. Officer updates, calls, appeals, and CPGRAMS submissions are simulated or drafted in the prototype; it does not connect to government systems.
