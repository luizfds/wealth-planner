import { showFormDialog } from "./formfocus.js";

const HEADER = ".m-row-summary[data-row-toggle], .m-row-summary > button[data-row-toggle]";

// Keep the row in its own ledger so the page's delegated edit handlers still receive events.
export function rowModal(getRow, returnTarget, close){
  let dialog = null, root = null, stopped = false;
  const otherDialogOpen = () => !!document.querySelector("dialog[open]:not(.row-dialog)");

  function tabStops(row){
    return [...row.querySelectorAll("a[href],button,input,select,textarea,summary,[tabindex]")]
      .filter(el => el.tabIndex >= 0 && !el.disabled && !el.closest("[inert]") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
  }

  function unname(row){
    const header = row?.querySelector(HEADER);
    if(!header) return;
    header.removeAttribute("aria-label");
    if(header.tagName === "BUTTON") header.setAttribute("aria-haspopup", "dialog");
  }

  function label(){
    const name = root.querySelector(".m-row-name")?.textContent.trim() || "item";
    const header = root.querySelector(HEADER);
    const title = "Edit " + name;
    if(dialog.getAttribute("aria-label") !== title) dialog.setAttribute("aria-label", title);
    if(header){
      const label = header.tagName === "BUTTON" ? "Close editor" : header.textContent.trim() + " — Close editor";
      if(header.getAttribute("aria-label") !== label) header.setAttribute("aria-label", label);
      header.removeAttribute("aria-haspopup");
    }
    return header;
  }

  function unmount(){
    if(!dialog) return;
    unname(root);
    if(dialog.open) dialog.close();
    if(root.parentNode === dialog && dialog.isConnected) dialog.before(root);
    dialog.remove();
    dialog = root = null;
  }

  function mount(row){
    const previous = row.contains(document.activeElement) ? document.activeElement : null;
    root = row;
    dialog = document.createElement("dialog");
    dialog.className = "row-dialog";
    row.before(dialog);
    dialog.append(row);
    const header = label();
    const target = previous || header || tabStops(row)[0] || row;
    if(target === row) row.setAttribute("tabindex", "-1");
    showFormDialog(dialog, target, target);
    if(target === row) row.removeAttribute("tabindex");
    const current = dialog;
    let outside;
    dialog.addEventListener("pointerdown", e => { outside = e.target === dialog; });
    dialog.addEventListener("click", e => { if(e.target === dialog && outside) close(); });
    dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
    dialog.addEventListener("close", () => { if(!stopped && dialog === current) close(); });
    dialog.addEventListener("keydown", e => {
      if(e.key !== "Tab") return;
      const stops = tabStops(root), first = stops[0], last = stops.at(-1);
      const next = e.shiftKey ? (document.activeElement === first && last) : (document.activeElement === last && first);
      if(next){ e.preventDefault(); next.focus(); }
    });
  }

  function update(){
    if(stopped) return;
    const row = getRow();
    if(!row || !row.isConnected || !row.classList.contains("open")){ release(); close(); return; }
    if(root === row && dialog?.isConnected){ label(); return; }
    // A nested question must remain on top if the ledger redraws underneath it.
    // Wait for that question to restore focus to its replacement opener before mounting.
    if(otherDialogOpen()) return;
    unmount();
    mount(row);
  }

  const observer = new MutationObserver(update);
  function release(){
    if(stopped) return;
    stopped = true;
    observer.disconnect();
    unmount();
  }
  observer.observe(document.body, { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:["open"] });
  update();
  return { release, restoreFocus(){
    if(otherDialogOpen()) return;
    const target = returnTarget();
    if(target?.isConnected && !target.closest("[inert], [hidden]") && target.getClientRects().length) target.focus({ preventScroll:true });
  } };
}
