import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { pkcePair, authorizeUrl, dropboxConnected, readDropbox, writeDropbox } from "../src/lib/dropbox.js";

test("sign-in with PKCE: the challenge is the verifier's SHA-256, URL-safe, and the URL asks for offline access", async () => {
  const p = await pkcePair();
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p.verifier)));
  assert.equal(p.challenge, Buffer.from(h).toString("base64url"));
  const u = new URL(authorizeUrl("key123", p.challenge, "st", "https://example.github.io/wealth-planner/"));
  assert.equal(u.origin + u.pathname, "https://www.dropbox.com/oauth2/authorize");
  assert.equal(u.searchParams.get("client_id"), "key123");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("token_access_type"), "offline");
  assert.equal(u.searchParams.get("redirect_uri"), "https://example.github.io/wealth-planner/");
  assert.equal(u.searchParams.get("state"), "st");
});

test("Dropbox sync uses the revision it read and surfaces concurrent writes", async t => {
  const key = "wealthPlanner.dropbox";
  localStorage.setItem(key, JSON.stringify({ access: "example-test-token", expiresAt: Date.now() + 60000 }));
  t.after(() => localStorage.removeItem(key));

  const calls = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer example-test-token");
    const args = JSON.parse(opts.headers["Dropbox-API-Arg"]);
    assert.equal(args.path, "/wealth-planner-sync.json");
    if(url.endsWith("/download")){
      return new Response("example encrypted copy", { headers: { "Dropbox-API-Result": '{"rev":"example-revision"}' } });
    }
    assert.ok(url.endsWith("/upload"));
    assert.deepEqual(args.mode, { ".tag": "update", update: "example-revision" });
    assert.equal(args.strict_conflict, true);
    assert.equal(opts.body, "example encrypted update");
    return new Response(null, { status: 409 });
  });

  const copy = await readDropbox();
  assert.deepEqual(copy, { text: "example encrypted copy", rev: "example-revision" });
  await assert.rejects(writeDropbox("example encrypted update", copy.rev), /^Error: conflict$/);
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(dropboxConnected(), true);
});

test("an expired Dropbox refresh removes the connection without attempting a download", async t => {
  const key = "wealthPlanner.dropbox";
  localStorage.setItem(key, JSON.stringify({ access: "expired-test-token", refresh: "example-refresh", expiresAt: 1 }));
  t.after(() => localStorage.removeItem(key));

  const calls = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://api.dropboxapi.com/oauth2/token");
    const form = new URLSearchParams(opts.body);
    assert.equal(form.get("grant_type"), "refresh_token");
    assert.equal(form.get("refresh_token"), "example-refresh");
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  });
  await assert.rejects(readDropbox(), /^Error: not-connected$/);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(dropboxConnected(), false);
});
