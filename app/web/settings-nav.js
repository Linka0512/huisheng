const settingsPanels = [...document.querySelectorAll("#settingsPane > [data-setting]")];
const settingsMenu = document.getElementById("settingsMenu");
const settingsGroups = {
  "录音与识别": ["speech", "language", "hotwords"],
  "AI 与整理": ["providers", "processing", "skills", "usage"],
  "导入与接入": ["vault", "mobile", "accounts", "agent"],
  "本机": ["hotkey", "storage"]
};
const settingsSearch = $("#settingsSearch"), settingsCompact = $("#settingsCompact");
const settingsKeywords = {
  vault: "知识库 obsidian excalidraw 归档 笔记 文件夹",
  speech: "设备 实时字幕 下载 Whisper SenseVoice Paraformer GPU CPU 本地转写",
  language: "语种 中文 英文 中英混合 粤语", hotwords: "词库 人名 术语",
  providers: "服务商 中转站 自定义接口 API Key 代理 模型列表", processing: "纪要 摘要 翻译 校对 标签 自动生成",
  skills: "指令 提示词 默认 skill 导入", usage: "token 价格 成本 统计",
  mobile: "上传 手机扫码 wifi", accounts: "视频网站 登录 cookies", agent: "MCP Claude Cursor",
  storage: "清理 空间 目录 文件夹", hotkey: "语音 想法 快速记录"
};
for (const [group,keys] of Object.entries(settingsGroups)) {
  const heading = document.createElement("h3");
  heading.textContent = group;
  settingsMenu.append(heading);
  const options = document.createElement("optgroup");
  options.label = group;
  settingsCompact.append(options);
  for (const key of keys) {
    const panel = settingsPanels.find(p => p.dataset.setting === key);
    const button = document.createElement("button");
    button.textContent = panel.querySelector("h2").textContent;
    button.dataset.setting = key;
    button.dataset.search = (group+" "+button.textContent+" "+settingsKeywords[key]).toLowerCase();
    options.append(new Option(button.textContent,key));
    panel.id ||= "settings-" + key;
    button.setAttribute("aria-controls", panel.id);
    button.onclick = () => selectSettingsPanel(key);
    settingsMenu.append(button);
  }
}
settingsSearch.oninput = () => {
  const words = settingsSearch.value.toLowerCase().trim().split(/\s+/);
  for (const b of $$("button",settingsMenu)) b.hidden = !words.every(q=>b.dataset.search.includes(q));
  for (const h of $$("h3",settingsMenu)) h.hidden = !settingsGroups[h.textContent].some(key=>!$(`button[data-setting="${key}"]`,settingsMenu).hidden);
  $("#settingsEmpty").hidden = !!$("button:not([hidden])",settingsMenu);
};
settingsSearch.onkeydown = e => {
  if(e.key==="Enter"&&!e.isComposing)$("button:not([hidden])",settingsMenu)?.click();
};
settingsCompact.onchange = () => selectSettingsPanel(settingsCompact.value);
const skillModes = $$("#skillMode button");
skillModes.forEach((button,i)=>button.onclick=()=>{
  skillModes.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
  $("#skillLibrary").hidden = i!==0;
  $("#skillDefaults").hidden = i===0;
});
$$(".settings-links [data-panel]").forEach(b=>b.onclick=()=>{
  selectSettingsPanel(b.dataset.panel);
  if(b.dataset.panel==="skills")skillModes[1].click();
});
function selectSettingsPanel(key) {
  if (!settingsPanels.some(p=>p.dataset.setting===key)) key = "speech";
  settingsCompact.value=key;
  settingsSearch.value="";
  settingsSearch.oninput();
  for (const panel of settingsPanels) panel.hidden = panel.dataset.setting !== key;
  for (const button of $$("button",settingsMenu)) {
    button.setAttribute("aria-current", button.dataset.setting === key ? "page" : "false");
  }
  document.getElementById("settingsPane").scrollTop = 0;
  localStorage.setItem("settingsPanel", key);
  if (S.page === "settings") {
    if(key==="vault")window.Vault?.settings();
    $('[aria-current="page"]',settingsMenu).scrollIntoView({block:"nearest"});
    loadSettings();
  }
}
selectSettingsPanel(localStorage.getItem("settingsPanel"));
