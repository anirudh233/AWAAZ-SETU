# Awaaz Setu prototype

This branch adds a runnable prototype with an optional local Ollama model alongside the project plan in `README.md`.

## Run with Docker

From the repository root, run:

```sh
docker compose up --build
```

On first start, Docker downloads the Ollama image and Qwen3 4B model; model weights are kept in a Docker volume. The app starts while the model downloads and temporarily screens reports with its conservative keyword fallback. Open <http://localhost:3000>. Stop the app with Ctrl+C. Use **Reset demo** in the app to restore the seeded tickets.

## Run with Node.js

Requires Node.js 20 or newer:

```sh
npm start
```

## Demo flow

1. File a complaint from the citizen screen. Type a report or use browser speech input where supported.
2. See the new or grouped ticket on the officer dashboard.
3. Change its status, simulate a failed citizen verification, and create an appeal or CPGRAMS draft.

Complaint screening calls local Qwen3 4B through Ollama and requests a schema-shaped result: whether the text describes a civic issue, its category, confidence, and a reason. The server checks those fields and rejects unrelated or unclear reports before creating a ticket. If Ollama is unavailable, a keyword fallback accepts only recognized issue terms and rejects unknown text. This reduces gibberish tickets but cannot guarantee perfect classification; the screen still asks residents to review their reports.

Each ticket stores its creation timestamp, and the officer dashboard displays the reported date and time. Status changes and simulated calls are timestamped in the ticket history.

The prototype needs no API keys. Landmark matching uses local alias and fuzzy rules. Speech recognition may use the browser's online service; spoken confirmations use the device's built-in speech synthesis when available. Officer updates, calls, appeals, and CPGRAMS submissions are simulated or drafted in the prototype; it does not connect to government systems.
