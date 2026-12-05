import { pipCommandMatches, readPipCommand } from "../calc/pipcommands.js";

export function wirePipCommandMenu(dialog, input){
  const panel = dialog.querySelector("#pipCommands");
  const toggle = dialog.querySelector("[data-pip-commands]");
  const list = panel.querySelector("ul");
  const noMatch = panel.querySelector("[data-pip-no-commands]");
  const status = panel.querySelector("[role=status]");

  function close(){
    panel.hidden = true;
    toggle.setAttribute("aria-expanded","false");
  }

  function show(value = ""){
    const commands = pipCommandMatches(value);
    panel.hidden = false;
    toggle.setAttribute("aria-expanded","true");
    list.replaceChildren();
    noMatch.hidden = !!commands.length;
    status.textContent = commands.length === 1 ? "1 command available" : commands.length + " commands available";
    for(const command of commands){
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pip-command";
      const name = document.createElement("kbd");
      name.textContent = "/"+command.name;
      const description = document.createElement("small");
      description.textContent = command.description;
      button.append(name,description);
      button.addEventListener("click",()=>{
        input.value = "/"+command.name+" ";
        input.focus({preventScroll:true});
        close();
      });
      item.append(button);
      list.append(item);
    }
  }

  toggle.addEventListener("click",()=>{ if(panel.hidden) show(); else close(); });
  noMatch.querySelector("button").addEventListener("click",()=>{ show(); list.querySelector("button")?.focus(); });
  input.addEventListener("input",()=>{
    const parsed = readPipCommand(input.value);
    if(parsed && !parsed.hasSpace) show(input.value);
    else close();
  });
  dialog.addEventListener("keydown",event=>{
    if(panel.hidden) return;
    if(event.key === "Escape"){
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      input.focus({preventScroll:true});
      return;
    }
    if(!["ArrowDown","ArrowUp"].includes(event.key) || (event.target!==input && event.target!==toggle && !list.contains(event.target))) return;
    const choices = [...list.querySelectorAll("button")];
    if(!choices.length) return;
    const index = choices.indexOf(event.target);
    if(index<0 && event.key === "ArrowUp") return;
    event.preventDefault();
    if(index===0 && event.key === "ArrowUp") input.focus({preventScroll:true});
    else choices[(index+(event.key==="ArrowDown" ? 1 : -1)+choices.length)%choices.length].focus();
  });

  return {show,close};
}
