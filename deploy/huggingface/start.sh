#!/bin/sh
# Start the local models service (language ID, understanding, voices) in the background, then the
# app on the port Hugging Face Spaces expects. The app works on its keyword rules and the browser's
# voice while the models download, so the page is usable within seconds.
cd /home/user/app/stt && PORT=8000 python server.py &
cd /home/user/app && exec node server.js
