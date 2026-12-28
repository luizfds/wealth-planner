export function panel(title,html){
  const d = document.createElement("dialog");
  d.className = "app-dialog manage-sheet";
  d.setAttribute("aria-label",title);
  d.innerHTML = '<div class="manage-head"><h2></h2><button class="icon-btn" aria-label="Close">✕</button></div>'+html;
  d.querySelector("h2").textContent = title;
  d.querySelector("button").onclick = ()=>d.close();
  d.onclose = ()=>d.remove();
  document.body.appendChild(d);
  d.showModal();
  return d;
}
