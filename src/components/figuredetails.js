import { escapeAttr as esc } from "../lib/html.js";
import { overlayOpen, pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";

export function openFigureDetails(opener, figure, actions){
  if(overlayOpen() || document.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog figure-details";
  dialog.setAttribute("aria-labelledby", "figureDetailsTitle");
  dialog.innerHTML = '<div class="figure-details-head"><h2 id="figureDetailsTitle">' + esc(figure.title) + '</h2>' +
    '<button type="button" class="icon-btn" aria-label="Close">✕</button></div>' +
    '<div class="figure-details-value"><strong>' + esc(figure.value) + '</strong><span>' + esc(figure.label) + '</span></div>' +
    (figure.rowsLabel ? '<h3 class="figure-details-rows-label">' + esc(figure.rowsLabel) + '</h3>' : '') +
    '<dl class="figure-details-rows">' + figure.rows.map(row => '<div' + (row.reference ? ' class="figure-reference"' : '') +
      '><dt>' + esc(row.label) + (row.note ? '<small>' + esc(row.note) + '</small>' : '') +
      '</dt><dd>' + esc(row.value) + '</dd></div>').join("") + '</dl>' +
    (figure.note ? '<p class="figure-details-note">' + esc(figure.note) + '</p>' : '') +
    '<div class="app-dialog-actions figure-details-actions"></div>';
  const closeButton = dialog.querySelector(".figure-details-head button");
  const close = () => requestCloseActiveOverlay();
  closeButton.addEventListener("click", close);
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  const group = dialog.querySelector(".figure-details-actions");
  actions.forEach(({ label, run }, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === 0 ? "btn btn-primary" : "btn";
    button.textContent = label;
    button.addEventListener("click", async () => { if(await close()) run(); });
    group.append(button);
  });
  document.body.append(dialog);
  pushActiveOverlay(() => {
    dialog.close();
    dialog.remove();
    if(opener.isConnected) opener.focus({ preventScroll:true });
  });
  dialog.showModal();
  closeButton.focus({ preventScroll:true });
}
