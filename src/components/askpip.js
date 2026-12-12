// ---------------- "Ask about this" (V4 slice 3) ----------------
//
// The quiet affordance on a card whose context Pip can use: the question arrives
// pre-filled and unsent through slice 2's seam (moneyquestionswiring.js listens for
// [data-ask-pip]), so the person reads it, edits it, sends it. The visible words are
// always "Ask Pip"; the accessible name says about what.
import { escapeAttr } from "../lib/html.js";

export function askPipButtonHtml(question, about, className){
  return '<button type="button" class="ask-pip-btn' + (className ? " " + className : "") +
    '" data-ask-pip="' + escapeAttr(question) + '" aria-label="' +
    escapeAttr("Ask Pip about " + (about || "this")) + '">Ask Pip</button>';
}
