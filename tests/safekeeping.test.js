import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { setPasscode, checkPasscode, passcodeSet, clearPasscode } from "../src/lib/safekeeping.js";

const passKey = "wealthPlanner.passcode";

test("a new passcode uses a randomly salted PBKDF2 verifier", async function(){
  assert.equal(passcodeSet(), false);
  assert.equal(await checkPasscode("anything"), true, "no passcode: always open");
  try {
    await setPasscode("4821");
    assert.ok(passcodeSet());
    const stored = JSON.parse(localStorage.getItem(passKey));
    assert.equal(stored.v, 2);
    assert.match(stored.salt, /^[0-9a-f]{32}$/);
    const key = pbkdf2Sync("4821", Buffer.from(stored.salt, "hex"), 600000, 32, "sha256");
    const expected = createHmac("sha256", key).update("Wealth Planner device passcode v2").digest("hex");
    assert.equal(stored.hash, expected);
    assert.equal(await checkPasscode("4821"), true);
    assert.equal(await checkPasscode("1111"), false);
    await setPasscode("4821");
    assert.notEqual(JSON.parse(localStorage.getItem(passKey)).salt, stored.salt);
  } finally { clearPasscode(); }
  assert.equal(passcodeSet(), false);
});

test("only a correct legacy passcode upgrades its saved verifier", async function(){
  const salt = "f1".repeat(16);
  const hash = createHash("sha256").update(salt + ":4821").digest("hex");
  const old = JSON.stringify({ salt, hash });
  try {
    localStorage.setItem(passKey, old);
    assert.equal(await checkPasscode("1111"), false);
    assert.equal(localStorage.getItem(passKey), old);
    assert.equal(await checkPasscode("4821"), true);
    const upgraded = JSON.parse(localStorage.getItem(passKey));
    assert.equal(upgraded.v, 2);
    assert.notEqual(upgraded.salt, salt);
    assert.equal(await checkPasscode("4821"), true);
  } finally { clearPasscode(); }
});

test("migration doesn't restore a passcode that another tab removed", async function(){
  const salt = "f1".repeat(16);
  const hash = createHash("sha256").update(salt + ":4821").digest("hex");
  localStorage.setItem(passKey, JSON.stringify({ salt, hash }));
  const checking = checkPasscode("4821");
  clearPasscode();
  assert.equal(await checking, false);
  assert.equal(passcodeSet(), false);
});
test("which copy is newer, by savedAt", async function(){
  const { compareCopies } = await import("../src/lib/safekeeping.js");
  const { state } = await import("../src/state.js");
  var keep = state.savedAt;
  try {
    state.savedAt = "2026-10-18T10:00:00.000Z";
    assert.equal(compareCopies("2026-10-19T08:00:00.000Z"), "incoming");
    assert.equal(compareCopies("2026-10-17T08:00:00.000Z"), "here");
    assert.equal(compareCopies(undefined), "unknown");
  } finally { state.savedAt = keep; }
});
