# Bundled handwriting fonts (V4 Excalidraw style)

The Excalidraw style's display type is embedded as base64 data URIs in
`src/styles/excalidraw-fonts.css`, so it works offline like the rest of the
app — no web-font request, and no binary font files in the repo (the push
route only ships text files). The file is linked only while the Excalidraw
style is active (`src/lib/style.js` injects the `<link>` on applyStyle), so
Calm users never download it; the `@font-face` rules only apply under
`[data-style="excalidraw"]`, so a browser never decodes these faces in Calm.

- **Caveat** (variable, wght 400–700) — hero figures. By Pablo Impallari / Impallari
  Type. Latin subset, 75 KB (~100 KB as base64).
- **Patrick Hand** (400) — headings and sketch labels. By Patrick Wagesreiter.
  Latin subset, 24 KB (~32 KB as base64).

Both are licensed under the SIL Open Font License 1.1 and were downloaded from
Google Fonts (fonts.gstatic.com). If the embedded data is ever absent, the
stacks in `themes.css` fall back to the system handwriting fonts (`Segoe Print`,
`Comic Sans MS`, cursive) and the app keeps working — the style degrades, nothing
breaks.
