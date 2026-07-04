# Market Sizing Interview Simulator

A Vite + React practice app for BYU Marriott Strategic Management market-sizing cases. Includes timed reading + answering, live speech transcription, audio recording playback, an in-app calculator, and hidden-model grading via Anthropic.

## Local setup

1. Install dependencies:

```bash
npm install
```

2. Create a local `.env` file from the example:

```bash
cp .env.example .env
```

3. Add your Anthropic API key to `.env`:

```bash
ANTHROPIC_API_KEY=your_anthropic_api_key_here
```

4. Run the app locally with the Vercel dev environment so `/api/claude` works:

```bash
vercel dev
```

5. Open the local URL shown by Vercel in your browser.

> Important: Do not rely on plain `vite` for local testing. The `/api/claude` serverless endpoint only works under `vercel dev`.

## Anthropic API key setup

1. Get your Anthropic API key from <https://console.anthropic.com>.
2. Paste it into `.env` as `ANTHROPIC_API_KEY=...`.
3. In Vercel, add the same variable under your project settings:

- Settings → Environment Variables
- Key: `ANTHROPIC_API_KEY`
- Value: your Anthropic API key
- Environment: `Production` (and optionally `Preview` if you want staging deploys)

## Deployment

This app is ready for Vercel deployment with zero extra config:

```bash
vercel
```

Or connect the repository directly in the Vercel dashboard and deploy from GitHub.

## Notes

- The Anthropic API key is never exposed to the browser.
- The React app calls `/api/claude`, which forwards requests to Anthropic using `process.env.ANTHROPIC_API_KEY`.
- The serverless function is defined in `api/claude.js`.

## Billing / usage

This app sends two calls to Anthropic per interview session:

1. Generate the market-sizing case.
2. Grade the transcript and return the rubric.

Anthropic billing is pay-per-call on your account. A single practice session will typically cost a fraction of a dollar, depending on model pricing and the response length.

## Project files

- `src/App.jsx` — React UI and interview flow
- `src/index.css` — styling
- `api/claude.js` — Vercel serverless proxy to Anthropic
- `.env.example` — sample environment variable file
- `vercel.json` — Vercel function runtime configuration
