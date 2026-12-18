// Minimal browser-global stubs so src/state.js (and anything importing it) can be loaded under
// Node's test runner. state.js touches localStorage/window at module-load time to hydrate its
// singleton `state` — this repo has no DOM in tests, so we fake just enough for that to no-op
// cleanly and fall through to defaultState(). Import this file (for its side effect) before
// importing anything from src/state.js or src/calc/*.js.
export const storageFixtures = new Map();
if(typeof globalThis.localStorage === "undefined"){
  globalThis.localStorage = {
    getItem: function(k){ return storageFixtures.get(String(k)) ?? null; },
    setItem: function(k, v){ storageFixtures.set(String(k), String(v)); },
    removeItem: function(k){ storageFixtures.delete(String(k)); }
  };
}
if(typeof globalThis.window === "undefined"){
  globalThis.window = { innerWidth: 1280 };
}
// nav.js reads location.hostname at module load to pick the GitHub Pages base path.
if(typeof globalThis.location === "undefined"){
  globalThis.location = { hostname: "localhost", pathname: "/", href: "http://localhost/" };
}
