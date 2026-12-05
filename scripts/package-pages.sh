#!/usr/bin/env bash
set -euo pipefail

site_dir=${1:?Usage: bash scripts/package-pages.sh /path/to/new/site-directory}
model_dir=vendor/pip-webllm/v1
if [[ ! -s "$model_dir/ready.json" ]]; then
  echo "Stage the verified WebLLM assets with node scripts/stage-pip-webllm.mjs first." >&2
  exit 1
fi

# Package the committed site and the verified model bundle. Starting with a new
# output directory keeps local files and stale downloads out of the deployment.
mkdir "$site_dir"
git archive HEAD -- index.html 404.html welcome.html onboarding.html about docs icons \
  manifest.webmanifest robots.txt sitemap.xml src styles.css sw.js vendor prices rates |
  tar -x -C "$site_dir"
mkdir "$site_dir/vendor/pip-webllm"
cp -R "$model_dir" "$site_dir/vendor/pip-webllm/"

bytes=$(du -sb "$site_dir" | cut -f1)
if ((bytes >= 1000000000)); then
  echo "The site exceeds the 1 GB GitHub Pages site limit ($bytes bytes)." >&2
  exit 1
fi
echo "Prepared GitHub Pages site ($bytes bytes)."
