# Pip WebLLM preview

Serve the app from the repository root over HTTPS or localhost. Run
`node scripts/stage-pip-webllm.mjs` once to populate the ignored
`vendor/pip-webllm/v1/` directory. The staging script verifies the public runtime,
WASM, and model files against SHA-256 hashes. The assets are served from the app’s
origin. No model files are required for regular app use. Model previews require the
staged files, including the `ready.json` marker, on the host.

For hosts that support response headers, set
`Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`
on `src/lib/pipwebllmworker.js` only. The app page’s policy needs no changes.

1. Open `/?mock=1&webllm=1` on a fresh browser profile to use the sample household.
2. Open Ask Pip and choose **Enable WebLLM model · ~300 MB**. **Stop setup**
   ends the worker, as does closing Pip. A compatible GPU with 16-bit shaders uses
   the f16 build. Other compatible adapters use f32, which can require more GPU memory.
   The compatibility check includes the pinned runtime’s 32 KiB compute workgroup
   storage minimum.
3. Try **“What did I shell out over at Fern Grocer?”**. Look for **I read this as**
   and use **See transactions** to verify the amount. **“How much did I spend at
   Fern Grocer this month?”** exercises the built-in parser.
4. Reopen Pip and enable the model again to test the cached load. Consent lasts
   for the open dialog. The app’s built-in model preference is independent.

Pip still calculates answers in the planner. The model only turns questions into
read-only queries. This preview covers interpretation of existing queries, and
it needs a hardware WebGPU phone trial for latency and accuracy.
