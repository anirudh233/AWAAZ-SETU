# Awaaz Setu prototype

This branch adds a small runnable prototype alongside the project plan in `README.md`.

## Run with Docker

From the repository root, run:

```sh
docker compose up --build
```

Open <http://localhost:3000>. Stop the app with Ctrl+C. Use **Reset demo** in the app to restore the seeded tickets.

## Run with Node.js

Requires Node.js 20 or newer:

```sh
npm start
```

## Demo flow

1. File a complaint from the citizen screen. Type a report or use browser speech input where supported.
2. See the new or grouped ticket on the officer dashboard.
3. Change its status, simulate a failed citizen verification, and create an appeal or CPGRAMS draft.

The prototype needs no API keys. Classification and landmark matching use local keyword and fuzzy rules. Speech recognition may use the browser's online service; speech confirmations use the device's built-in speech synthesis when available. Officer updates, calls, appeals, and CPGRAMS submissions are simulated or drafted in the prototype; it does not connect to government systems.
