# SAM Series Demos

Static, browser-based teaching demos for SAM 2 and SAM 3 video tracking concepts.

- **SAM 2:** memory tracking, corrections, repropagation, and history range
- **SAM 3:** detector/tracker corner cases, association policies, recovery, and per-track memory

## Run locally

The site has no build dependencies. Serve the repository root with any static server, for example:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/`.

## GitHub Pages

This repository publishes from the `main` branch through its existing GitHub Pages configuration. Every push deploys the landing page and both demo routes automatically.
