# Vocal Practice Lab

A private browser-based practice tool for vocal warm-ups, live pitch feedback, difficult song sections and progress tracking.

## Run locally

Microphone access requires `localhost` or HTTPS. From this folder, run:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Privacy

- Microphone audio is analysed live and is never recorded or uploaded.
- Imported song audio stays in the browser and is not saved after the page closes.
- Profile, loop settings, notes and progress are stored in local browser storage.

## Browser support

Use a recent version of Chrome, Edge or Safari. Allow microphone access when using Live Pitch.
