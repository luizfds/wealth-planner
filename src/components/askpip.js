// ---------------- "Ask about this" (V4 slice 3) ----------------
//
// The quiet affordance where a figure needs explaining — Today's verdict and
// the Needs-you queue only (V4 declutter removed it from account rows and line
// editors: a balance already shown needs no explaining, and the same pill
// repeated down a list is noise). The question arrives
// pre-filled and unsent through slice 2's seam (moneyquestionswiring.js listens for
// [data-ask-pip]), so the person reads it, edits it, sends it. The visible words are
// always "Ask Pip"; the accessible name says about what.
import { escapeAttr } from "../lib/html.js";

export function askPipButtonHtml(question, about, className){
  return '<button type="button" class="ask-pip-btn' + (className ? " " + className : "") +
    '" data-ask-pip="' + escapeAttr(question) + '" aria-label="' +
    escapeAttr("Ask Pip about " + (about || "this")) + '">Ask Pip</button>';
}
