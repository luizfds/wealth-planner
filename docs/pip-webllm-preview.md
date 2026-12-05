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

1. Open `/expenses/spending?mock=1&webllm=1` on a preview host that serves
   the app shell at nested routes. This opens Money → Transactions with sample data.
   For a static server with no route fallback, start at `/index.html?mock=1&webllm=1`.
   A source-file mirror such as raw.githack needs the owner, repository, ref and file
   path in the URL. It does not stage the model files or resolve the app’s routes.
2. Open Ask Pip and choose **Enable WebLLM model · ~300 MB**. **Stop setup**
   ends the worker, as does closing Pip. A compatible GPU with 16-bit shaders uses
   the f16 build. Other compatible adapters use f32, which can require more GPU memory.
   The compatibility check includes the pinned runtime’s 32 KiB compute workgroup
   storage minimum.
3. Try **“What did I shell out over at Fern Grocer?”**. Look for **I read this as**
   and use **See transactions** to verify the amount. **“How much did I spend at
   Fern Grocer this month?”** exercises the built-in parser.
4. Expand **Phone test details** to see the selected variant, setup time, whether
   WebLLM found the weights cached, and how Pip handled the last question.
   Reopen Pip and enable the model again to test the cached load.
5. Try **“Can I spend $90 on dinner this weekend?”**, **“Does that include Friday’s
   takeaway?”** and **“What if it’s $110?”**. The budget has $128 left, so the two
   amounts leave $38 and $18. Follow **See transactions** on the takeaway answer
   to inspect the $42 purchase if Friday is in the same budget month.
   If the weekend falls outside the month, use **“Can I spend $90 on dinner this month?”**.
   These budget questions use the planner’s calculations and work with WebLLM disabled.

A hardware WebGPU phone trial is still needed for latency and interpretation accuracy.
Consent lasts for the open dialog, and the app’s built-in model preference is independent.
