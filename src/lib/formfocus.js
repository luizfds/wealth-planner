// Opening a form on a touch device shouldn't open the on-screen keyboard.
// Explicit editing, validation and focus restoration still use normal focus.
export function focusOnOpen(field, touchTarget, { preventScroll = false, select = false } = {}){
  const target = matchMedia("(pointer: coarse)").matches ? touchTarget : field || touchTarget;
  target?.focus({ preventScroll });
  if(select && target === field) field?.select();
}

export function showFormDialog(dialog, field, touchTarget, { select = false } = {}){
  const target = matchMedia("(pointer: coarse)").matches ? touchTarget : field || touchTarget;
  // Native dialogs focus a descendant as part of showModal(). Set the target
  // before opening so the browser never focuses a text field first on touch.
  const autofocus = target.autofocus;
  target.autofocus = true;
  try{ dialog.showModal(); }
  finally{ target.autofocus = autofocus; }
  if(select && target === field) field.select();
}
