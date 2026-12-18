/* 一个功能对应一个默认选择；开始处理时服务端会记录本次使用的指令。 */
let skillCatalog, skillLoading, skillSaving=Promise.resolve(), skillEditing="";
function waitSkillWrites() { return skillSaving; }
function syncSkillPickers() {
  $$("skill-picker").forEach(p=>p.render());
}
async function refreshSkillLibrary() {
  if (!skillLoading) skillLoading=api("/api/skills").then(data=>{
    skillCatalog=data;
    renderSkillSettings();
    syncSkillPickers();
    return data;
  }).finally(()=>{skillLoading=null;});
  return skillLoading;
}
class SkillPicker extends HTMLElement {
  connectedCallback() {
    if (skillCatalog) this.render();
    else refreshSkillLibrary().catch(()=>{});
  }
  render() {
    if (!skillCatalog) return;
    const purpose=this.getAttribute("purpose"), label=document.createElement("label");
    const select=document.createElement("select");
    select.className="inp";
    if (purpose!=="重构讲稿") select.add(new Option("使用功能原有指令",""));
    for(const s of skillCatalog.skills) select.add(new Option(s.name,s.id));
    select.value=skillCatalog.defaults[purpose] || "";
    label.append(purpose+"默认 Skill",select);
    this.replaceChildren(label);
    select.onchange=()=>{
      const value=select.value;
      select.disabled=true;
      const change=skillSaving.catch(()=>{}).then(async ()=>{
        skillCatalog=await api("/api/skills/defaults/"+encodeURIComponent(purpose),{method:"PUT",body:{skill:value}});
        syncSkillPickers();
      });
      skillSaving=change;
      change.catch(()=>this.render()).finally(()=>{ if(skillSaving===change) skillSaving=Promise.resolve(); });
    };
  }
}
customElements.define("skill-picker",SkillPicker);

function renderSkillSettings() {
  const panel=$("#skillList");
  panel.innerHTML=skillCatalog.skills.map(s=>`<article><details><summary>${esc(s.name)}${s.builtin ? " · 内置" : ""}</summary><pre>${esc(s.instructions)}</pre></details>
    ${s.builtin ? "" : `<div class="skill-actions"><button class="btn gh sm" data-edit-skill="${esc(s.id)}">编辑</button><button class="btn gh sm" data-remove-skill="${esc(s.id)}">删除</button></div>`}</article>`).join("");
  if (!$("#skillDefaults").children.length) $("#skillDefaults").innerHTML=skillCatalog.purposes.map(p=>`<skill-picker purpose="${esc(p)}"></skill-picker>`).join("");
}
function openSkillForm(s={}) {
  skillEditing=s.id || "";
  $("#skillForm").hidden=false;
  $("#skillName").value=s.name || "";
  $("#skillText").value=s.instructions || "";
  $("#skillName").focus();
}
$("#skillNew").onclick=()=>openSkillForm();
$("#skillCancel").onclick=()=>{$("#skillForm").hidden=true;};
$("#skillImport").onclick=()=>$("#skillFile").click();
$("#skillFile").onchange=async e=>{
  const file=e.target.files[0];
  e.target.value="";
  if (!file) return;
  if (!/\.(?:md|markdown|txt)$/i.test(file.name)) return toast("请选择 Markdown 或 TXT 文件",true);
  try {
    const instructions=await file.text();
    openSkillForm({name:file.name.replace(/\.[^.]+$/,""),instructions});
  } catch (err) { toast(err.message,true); }
};
$("#skillForm").onsubmit=async e=>{
  e.preventDefault();
  const button=e.target.querySelector("[type=submit]");
  button.disabled=true;
  try {
    await api("/api/skills",{method:"POST",body:{id:skillEditing,name:$("#skillName").value,instructions:$("#skillText").value}});
    await refreshSkillLibrary();
    $("#skillForm").hidden=true; toast("Skill 已保存");
  } finally { button.disabled=false; }
};
$("#skillList").onclick=async e=>{
  const button=e.target.closest("button");
  if (!button) return;
  const skill=skillCatalog.skills.find(s=>s.id===(button.dataset.editSkill || button.dataset.removeSkill));
  if (!skill) return;
  if (button.dataset.editSkill) return openSkillForm(skill);
  if (await ask(`删除「${skill.name}」？`,"使用它的默认选项将恢复为功能原有指令。","删除")) {
    await api("/api/skills/"+encodeURIComponent(skill.id),{method:"DELETE"});
    if (skillEditing===skill.id) $("#skillForm").hidden=true;
    await refreshSkillLibrary();
  }
};
