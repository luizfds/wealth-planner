# Pip WebLLM preview

Serve the app from the repository root over HTTPS or localhost. Run
`node scripts/stage-pip-webllm.mjs` once to populate the ignored
`vendor/pip-webllm/v1/` directory. The staging script verifies the public runtime,
WASM, and model files against SHA-256 hashes. The assets are served from the app’s
origin. No model files are required for regular app use. Model previews require the
staged files, including the `ready.json` marker, on the host.

The **Publish Pages** workflow checks the hashes and packages those assets with the site.
The repository needs **Settings → Pages → Source → GitHub Actions** for the deployment
step to run. Preview the package in the pull request checks before switching the source.
Once Actions is selected, run **Publish Pages** from `main` for the first deployment.
Successful Release, Prices and Cash rate runs then rebuild the site.

For hosts that support response headers, set
`Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`
on `src/lib/pipwebllmworker.js` only. The app page’s policy needs no changes.

1. Open **Settings → Preferences → Ask Pip** and turn on **Enable WebLLM on this
   device**. For a sample household with the dining fixture, open
   `/settings/preferences?mock=1&webllm=1` on a host that supports app routes.
   A static server without route fallback can start at `/index.html?mock=1&webllm=1`.
   The query sets up the sample data; the setting enables WebLLM. The preference
   stays on the current browser and is independent of the built-in model preference.
2. Open Ask Pip and choose **Enable WebLLM model · ~300 MB**. The setting itself
   starts no download. **Stop setup** and closing Pip end the worker. Turning off
   the preference also ends WebLLM sessions in other tabs. Compatible GPUs with
   16-bit shaders use f16. Other compatible adapters use f32. The pinned runtime
   requires at least 32 KiB of compute workgroup storage.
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
The download action applies to the open dialog. Later sessions can reuse the weights
cached on the device.
