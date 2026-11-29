# Awaaz Setu prototype

A runnable prototype of the voice complaint agent and officer desk. See `README.md` for the full description.

## Run with Docker

From the repository root, run:

```sh
docker compose up --build
```

This starts the app and a small spoken-language detection service (Whisper base, ~145 MB, downloaded on first start). Open <http://localhost:3000> in Chrome or Edge. Stop the app with Ctrl+C. Use **Reset demo** in the app to restore the seeded tickets.

To also run the optional local AI models (Whisper large-v3-turbo for speech, Qwen3 1.7B on Ollama), run:

```sh
docker compose --profile ai up --build
```

The first start downloads about 3 GB. Give Docker at least 4 GB of memory.

## Run with Node.js

Requires Node.js 20 or newer:

```sh
npm start
```

## Demo flow

1. On the citizen screen, tap the mic and describe a problem in Hindi, Hinglish, English, Tamil, Bengali or Marathi. The agent asks for anything missing (problem, place, injury), reads the complaint back, and files it when you say yes. Replies are spoken in your language.
2. See the new or grouped ticket on the officer dashboard.
3. Change its status, simulate a failed citizen verification, and create an appeal or CPGRAMS draft.

The agent's replies come from scripts in five languages (`agent-lines.js`), and its understanding comes from multilingual keyword rules (`server.js`). With `--profile ai`, the small local model is asked only when the rules find no category, and the read-back step lets the citizen correct any guess. Unclear audio, silence, corrections and repeated misunderstandings each have a defined response; the last resort is a hand-off to staff with a ticket marked "Needs review".

The prototype needs no API keys. Browser speech recognition uses the browser's online service; spoken replies use the device's built-in speech synthesis when available. Officer updates, calls, appeals, and CPGRAMS submissions are simulated or drafted in the prototype; it does not connect to government systems.
