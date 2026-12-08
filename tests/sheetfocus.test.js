// Sheet focus containment (roadmap items 306-308, A1-A3): inert the page behind a
// div-based sheet and wrap Tab inside it. The repo has no DOM in tests, so this file
// fakes just enough of one — the same stub approach as overlay-history.test.js.
import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";

let serial = 0;

class FakeEl {
  constructor(tag, opts) {
    opts = opts || {};
    this.tagName = String(tag).toUpperCase();
    this.id = opts.id || "";
    this.className = opts.className || "";
    this.children = [];
    this.parentElement = null;
    this.disabled = !!opts.disabled;
    this.tabIndex = opts.tabIndex !== undefined ? opts.tabIndex : -1;
    this.inert = false;
    this.open = !!opts.open;
    this._visible = opts.visible !== false;
    this._visibility = opts.visibility || "visible";
    this._href = opts.href || null;
    this._tabindexAttr = !!opts.tabindexAttr;
  }
  get isConnected() {
    let n = this;
    while (n) { if (n === globalThis.document.body) return true; n = n.parentElement; }
    return false;
  }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  contains(other) {
    if (other === this) return true;
    let n = other;
    while (n) { if (n === this) return true; n = n.parentElement; }
    return false;
  }
  closest(sel) {
    let n = this;
    while (n) {
      if (sel === "[inert]" && n.inert) return n;
      if (sel === "dialog[open]" && n.tagName === "DIALOG" && n.open) return n;
      n = n.parentElement;
    }
    return null;
  }
  getClientRects() { return this._visible ? [{ width: 10, height: 10 }] : []; }
  focus() { globalThis.document.activeElement = this; }
  querySelectorAll(sel) {
    const parts = String(sel).split(",").map((s) => s.trim());
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        for (const part of parts) {
          if (part === "a[href]") { if (child.tagName === "A" && child._href) { out.push(child); break; } }
          else if (part === "[tabindex]") { if (child._tabindexAttr) { out.push(child); break; } }
          else if (part === "dialog[open]") { if (child.tagName === "DIALOG" && child.open) { out.push(child); break; } }
          else if (child.tagName === part.toUpperCase()) { out.push(child); break; }
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function makeDocument() {
  const doc = {
    body: new FakeEl("body"),
    activeElement: null,
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      this._listeners[type] = (this._listeners[type] || []).filter((f) => f !== fn);
    },
    dispatch(type, event) { (this._listeners[type] || []).slice().forEach((fn) => fn(event)); },
  };
  doc.activeElement = doc.body;
  return doc;
}

function keyEvent(key, shiftKey) {
  return { key, shiftKey: !!shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
}

async function fresh() {
  const doc = makeDocument();
  globalThis.document = doc;
  globalThis.getComputedStyle = (el) => ({ visibility: el._visibility || "visible" });
  const m = await import("../src/lib/sheetfocus.js?test=" + serial++);
  return { doc, m };
}

function button(label) { const b = new FakeEl("button", { tabIndex: 0 }); b.textContent = label; return b; }

test("trapping a sheet inerts its siblings and restores them on release", async () => {
  const { doc, m } = await fresh();
  const shell = new FakeEl("div", { id: "appShell" });
  const root = new FakeEl("div", { id: "quickLogRoot" });
  const toast = new FakeEl("div", { id: "toastWrap" });
  const panel = new FakeEl("div", { className: "review-panel" });
  panel.appendChild(button("Save"));
  root.appendChild(panel);
  doc.body.appendChild(shell); doc.body.appendChild(root); doc.body.appendChild(toast);
  assert.equal(m.sheetTrapOpen(), false);
  const release = m.trapSheetRoot(root);
  assert.equal(m.sheetTrapOpen(), true);
  assert.equal(shell.inert, true);
  assert.equal(root.inert, false);
  assert.equal(toast.inert, false);
  release();
  assert.equal(m.sheetTrapOpen(), false);
  assert.equal(shell.inert, false);
});

test("elements already inert are left alone and never restored by us", async () => {
  const { doc, m } = await fresh();
  const shell = new FakeEl("div");
  shell.inert = true;
  const root = new FakeEl("div");
  root.appendChild(button("Save"));
  doc.body.appendChild(shell); doc.body.appendChild(root);
  const release = m.trapSheetRoot(root);
  assert.equal(shell.inert, true);
  release();
  assert.equal(shell.inert, true);
});

test("Tab wraps from the last stop to the first, and Shift+Tab from first to last", async () => {
  const { doc, m } = await fresh();
  const root = new FakeEl("div");
  const panel = new FakeEl("div");
  const a = button("A"), b = button("B"), c = button("C");
  panel.appendChild(a); panel.appendChild(b); panel.appendChild(c);
  root.appendChild(panel);
  doc.body.appendChild(root);
  m.trapSheetRoot(root);
  c.focus();
  const tab = keyEvent("Tab");
  doc.dispatch("keydown", tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(doc.activeElement, a);
  a.focus();
  const shiftTab = keyEvent("Tab", true);
  doc.dispatch("keydown", shiftTab);
  assert.equal(shiftTab.defaultPrevented, true);
  assert.equal(doc.activeElement, c);
  // A Tab in the middle is left alone.
  b.focus();
  const mid = keyEvent("Tab");
  doc.dispatch("keydown", mid);
  assert.equal(mid.defaultPrevented, false);
  assert.equal(doc.activeElement, b);
});

test("Tab from outside the sheet pulls focus into it", async () => {
  const { doc, m } = await fresh();
  const pageBtn = button("Page");
  const root = new FakeEl("div");
  const panel = new FakeEl("div");
  const a = button("A"), b = button("B");
  panel.appendChild(a); panel.appendChild(b);
  root.appendChild(panel);
  doc.body.appendChild(pageBtn); doc.body.appendChild(root);
  m.trapSheetRoot(root);
  pageBtn.focus();
  const tab = keyEvent("Tab");
  doc.dispatch("keydown", tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(doc.activeElement, a);
  pageBtn.focus();
  const shiftTab = keyEvent("Tab", true);
  doc.dispatch("keydown", shiftTab);
  assert.equal(shiftTab.defaultPrevented, true);
  assert.equal(doc.activeElement, b);
});

test("two stacked sheets keep the background inert until both close", async () => {
  const { doc, m } = await fresh();
  const shell = new FakeEl("div");
  const rootA = new FakeEl("div");
  const rootB = new FakeEl("div");
  rootA.appendChild(button("A")); rootB.appendChild(button("B"));
  doc.body.appendChild(shell); doc.body.appendChild(rootA); doc.body.appendChild(rootB);
  const releaseA = m.trapSheetRoot(rootA);
  const releaseB = m.trapSheetRoot(rootB);
  assert.equal(shell.inert, true);
  releaseB();
  assert.equal(m.sheetTrapOpen(), true);
  assert.equal(shell.inert, true);
  releaseA();
  assert.equal(m.sheetTrapOpen(), false);
  assert.equal(shell.inert, false);
});

test("a sheet mounted inside a page inerts the page's siblings at every level", async () => {
  const { doc, m } = await fresh();
  // body > appShell > appMain > [topbar, appContent > [otherPage, pageScenario > [editor, addChangeRoot]]]
  const appShell = new FakeEl("div", { id: "appShell" });
  const appMain = new FakeEl("div");
  const sidebar = new FakeEl("div");
  const topbar = new FakeEl("div");
  const appContent = new FakeEl("div");
  const otherPage = new FakeEl("div");
  const pageScenario = new FakeEl("div");
  const editor = new FakeEl("div");
  const root = new FakeEl("div", { id: "addChangeRoot" });
  const panel = new FakeEl("div");
  panel.appendChild(button("Add"));
  root.appendChild(panel);
  pageScenario.appendChild(editor); pageScenario.appendChild(root);
  appContent.appendChild(otherPage); appContent.appendChild(pageScenario);
  appMain.appendChild(topbar); appMain.appendChild(appContent);
  appShell.appendChild(sidebar); appShell.appendChild(appMain);
  doc.body.appendChild(appShell);
  const release = m.trapSheetRoot(root);
  assert.equal(editor.inert, true);
  assert.equal(otherPage.inert, true);
  assert.equal(topbar.inert, true);
  assert.equal(sidebar.inert, true);
  assert.equal(appShell.inert, false);
  assert.equal(appMain.inert, false);
  assert.equal(appContent.inert, false);
  assert.equal(pageScenario.inert, false);
  assert.equal(root.inert, false);
  release();
  assert.equal(editor.inert, false);
  assert.equal(otherPage.inert, false);
  assert.equal(topbar.inert, false);
  assert.equal(sidebar.inert, false);
});

test("an open native dialog is never inerted", async () => {
  const { doc, m } = await fresh();
  const shell = new FakeEl("div");
  const root = new FakeEl("div");
  root.appendChild(button("Save"));
  const dialogHost = new FakeEl("div");
  const dialog = new FakeEl("dialog", { open: true });
  const ok = button("OK");
  dialog.appendChild(ok);
  dialogHost.appendChild(dialog);
  doc.body.appendChild(shell); doc.body.appendChild(root); doc.body.appendChild(dialogHost);
  const release = m.trapSheetRoot(root);
  assert.equal(shell.inert, true);
  assert.equal(dialogHost.inert, false);
  assert.equal(dialog.inert, false);
  ok.focus();
  for (const shiftKey of [false, true]) {
    const tab = keyEvent("Tab", shiftKey);
    doc.dispatch("keydown", tab);
    assert.equal(tab.defaultPrevented, false);
    assert.equal(doc.activeElement, ok);
  }
  release();
  assert.equal(shell.inert, false);
});

test("focusFirstStop moves focus to the first control, and reports an empty sheet", async () => {
  const { doc, m } = await fresh();
  const pageBtn = button("Page");
  const root = new FakeEl("div");
  const panel = new FakeEl("div");
  const a = button("A"), b = button("B");
  panel.appendChild(a); panel.appendChild(b);
  root.appendChild(panel);
  doc.body.appendChild(pageBtn); doc.body.appendChild(root);
  pageBtn.focus();
  assert.equal(m.focusFirstStop(root), true);
  assert.equal(doc.activeElement, a);
  const empty = new FakeEl("div");
  doc.body.appendChild(empty);
  assert.equal(m.focusFirstStop(empty), false);
  assert.equal(doc.activeElement, a);
});

test("trapping the same root twice does not double-trap or drop the first release", async () => {
  const { doc, m } = await fresh();
  const shell = new FakeEl("div");
  const root = new FakeEl("div");
  root.appendChild(button("Save"));
  doc.body.appendChild(shell); doc.body.appendChild(root);
  const release1 = m.trapSheetRoot(root);
  const release2 = m.trapSheetRoot(root);
  assert.equal(m.sheetTrapOpen(), true);
  release2();
  assert.equal(m.sheetTrapOpen(), true);
  assert.equal(shell.inert, true);
  release1();
  assert.equal(m.sheetTrapOpen(), false);
  assert.equal(shell.inert, false);
});
