/* 会声 前端 */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

const S = {
  state: {models: "loading", recording: null, jobs: []},
  devices: null, meetings: [], selected: null, detail: null, page: "rec", tab: "read", vp: [],
  live: {id: null, finals: [], partial: null, levels: [], order: [], t: 0},
};

/* ---------------- 工具 ---------------- */
async function api(path, opts = {}) {
  if (opts.method && !path.startsWith("/api/skills") && typeof waitSkillWrites === "function") await waitSkillWrites();
  const o = {...opts};
  if (o.body && !(o.body instanceof FormData)) { o.headers = {"Content-Type": "application/json"}; o.body = JSON.stringify(o.body); }
  const r = await fetch(path, o);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const msg = data.detail || `请求失败（${r.status}）`; toast(msg, true); throw new Error(msg); }
  return data;
}
let toastTimer;
function toast(text, err = false) {
  const el = $("#toast");
  $("#toastText").textContent = text;
  el.querySelector("i").textContent = err ? "!" : "✓";
  el.classList.toggle("err", err);
  el.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("on"), 3400);
}
const pad = n => String(n).padStart(2, "0");
function clock(sec) { sec = Math.floor(sec || 0); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`; }
function durText(sec) { if (!sec) return "—"; sec = Math.round(sec); if (sec < 60) return `${sec} 秒`; const h = Math.floor(sec / 3600), m = Math.round(sec % 3600 / 60); return h ? `${h} 小时 ${m} 分` : `${m} 分钟`; }
const WEEK = "日一二三四五六";
function dayLabel(iso) {
  const d = new Date(iso), t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 周${WEEK[d.getDay()]}`;
}
const hm = iso => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const FACE_COUNT = 40;
const profileFaces = new Map();
function faceIndex(name) {
  if (profileFaces.has(name)) return profileFaces.get(name);
  let hash = 0;
  for (const ch of name) hash = (Math.imul(hash, 31) + ch.codePointAt(0)) >>> 0;
  return hash % FACE_COUNT;
}
function facePosition(index) {
  return (index % 5) * 25 + "% " + Math.floor(index / 5) * 100 / 7 + "%";
}
function avatar(name, i, cls = "") {
  if (i == null || !name) return `<span class="av unknown ${cls}" aria-hidden="true">?</span>`;
  return `<span class="av face ${cls}" aria-hidden="true" data-face-name="${esc(name)}" style="background-position:${facePosition(faceIndex(name))}"></span>`;
}

/* ---------------- 导航 ---------------- */
function go(page, brainId) {
  document.body.classList.remove("ws-dock");
  $("#wsClose").hidden = true;
  $("#wsDock").textContent = "并排画布";
  sourceLookup?.abort();
  S.page = page;
  $("#readSelection")?.setAttribute("hidden","");
  if (page === "rec") window.Reader?.refreshHome().catch(()=>{});
  $$(".nav[data-page]").forEach(n => n.setAttribute("aria-current", n.dataset.page === (["roundtable","brain","studio","vault"].includes(page) ? "notes" : page)));
  const recording = !!S.state.recording;
  const map = {rec: recording ? "page-rec-live" : "page-rec-idle", meet: "page-meet", video: "page-meet", cal: "page-cal", notes: "page-notes", brain: "page-brain", roundtable: "page-roundtable", voice: "page-voice", settings: "page-settings"};
  if (page === "meet" || page === "video") {
    const lib = page === "meet" ? "meeting" : "video";
    if (S.lib !== lib) { S.lib = lib; S.selected = null; S.detail = null; $("#search").value = ""; }
    $("#search").placeholder = lib === "video" ? "搜视频标题、内容或标签" : "搜会议名、内容、发言人或标签";
  }
  map.studio = "page-studio";
  map.vault = "page-vault";
  $$(".page").forEach(p => p.classList.toggle("on", p.id === map[page]));
  if (page === "studio") { localStorage.setItem("notesMode",page); return Studio.open(brainId); }
  if (page === "vault") { localStorage.setItem("notesMode",page); return Vault.open(brainId); }
  if (page === "rec" && !recording && typeof renderRecLang === "function" && S.settings) renderRecLang();
  if (page === "rec" && !recording && typeof renderUpNext === "function") renderUpNext();
  if (page === "rec" && recording) requestAnimationFrame(() => { sizeLanes(); drawLanes(); });
  if (page === "meet" || page === "video") loadMeetings();
  if (page === "cal") loadCal();
  if (page === "brain") {
    localStorage.setItem("notesMode", "brain");
    return openBrain(brainId || B.sid).catch(err => toast(err.message, true));
  }
  if (page === "notes") localStorage.setItem("notesMode", "notes");
  if (page === "roundtable") { localStorage.setItem("notesMode", page); return openRoundtable(brainId).catch(e => toast(e.message, true)); }
  if (typeof syncVideo === "function") syncVideo();
  if (page === "voice") loadVoiceprints();
  if (page === "notes") loadNotes();
  if (page === "settings") { loadSettings(); if (!$("#settings-vault").hidden) Vault.settings(); }
}
$$(".nav[data-page]").forEach(n => n.addEventListener("click", () => go(n.dataset.page === "notes" && ["roundtable","brain","studio","vault"].includes(localStorage.getItem("notesMode")) ? localStorage.getItem("notesMode") : n.dataset.page)));

$("#theme").onclick = () => {
  const h = document.documentElement;
  h.dataset.theme = h.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("theme", h.dataset.theme);
  drawLanes();
};

/* ---------------- 标题栏状态 ---------------- */
function runningJob() { return S.state.jobs.find(j => j.status === "running"); }
function renderStatus() {
  const st = S.state, el = $("#tbStatus");
  const r = st.recording, j = runningJob();
  if (st.note) el.innerHTML = `<span class="pd rec"></span>正在记想法 <span class="mono" id="tbNoteClock">${clock(st.note.elapsed)}</span><span class="label">再按 ${esc(st.hotkey?.label || "")} 结束</span>`;
  else if (r) el.innerHTML = `<span class="pd rec"></span>正在录「${esc(r.title)}」<span class="mono" id="tbClock">${clock(S.live.t || r.elapsed)}</span>`;
  else if (j) el.innerHTML = `<span class="pd run"></span>正在精校「${esc(j.title)}」<span class="label">${esc(j.stage)}</span>`;
  else if (st.models === "loading") el.innerHTML = '<span class="pd idle"></span>模型加载中 · 可以录音';
  else if (st.models === "error") el.innerHTML = '<span class="pd bad"></span>实时字幕不可用 · 可以录音';
  else el.innerHTML = `<span class="pd ok"></span>就绪 · ${esc(st.device || "")}`;

  const btn = $("#recBtn");
  btn.disabled = false;
  btn.className = r ? "btn rd" : "btn sec";
  btn.innerHTML = r ? `<span class="sq"></span>停止录音<span class="kbd">Ctrl R</span>` : `<span class="dot"></span>开始录音<span class="kbd">Ctrl R</span>`;
  $("#navRec").hidden = !r;
  $("#navNote").hidden = !st.note;
  renderNoteLive();
  if (S.page === "settings") renderHotkey();
  $("#startBtn").disabled = !!r;
  $("#startHint").textContent = st.models === "ready" ? "停止后自动整理成文字稿" :
    "现在可录音，本场停止后再转写";
}

/* ---------------- WebSocket ---------------- */
function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { if (S.selected) loadDetail(S.selected, true); };
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => setTimeout(connect, 1000);
}
let meetTimer;
function refreshMeetingsSoon() { clearTimeout(meetTimer); meetTimer = setTimeout(() => { loadMeetings(); if (S.selected) loadDetail(S.selected, true); }, 200); }
function handle(m) {
  switch (m.type) {
    case "state": {
      const was = !!S.state.recording;
      if (S.state.models !== "ready" && m.state.models === "ready") loadVoiceprints(true).catch(() => {});
      S.state = m.state;
      const scrCard = $('[data-new="screen"]'); if (scrCard) scrCard.hidden = m.state.platform === "darwin";   // macOS 版暂不支持录屏
      const r = m.state.recording;
      if (r && S.live.id !== r.id) {
        S.live = {id: r.id, finals: r.finals || [], partial: r.partial, levels: [], order: [], t: r.elapsed,
                  marks: r.marks || [], paused: r.paused};
        r.finals.forEach(f => { if (!S.live.order.includes(f.speaker)) S.live.order.push(f.speaker); });
        buildLanes(); renderFeed(); renderShares();
        window.Briefing?.reset();
      }
      if (r) { S.live.paused = r.paused; renderLiveHead(); $("#liveSub").textContent = r.screen ? "正在录屏和录音。停止后整理成文字稿，画面和文字一一对应" : "实时字幕，停止后自动整理成文字稿"; }
      if (r && r.captions === false) $("#liveSub").textContent = "正在保存录音 · 本场停止后再转写";
      if (was !== !!r && S.page === "rec") go("rec");
      renderStatus(); renderQueue();
      if (S.page === "settings") loadSettings();
      break;
    }
    case "tick": {
      const L = S.live;
      L.t = m.t; L.levels.push([m.t, Math.max(m.mic, m.sys)]);
      if (L.levels.length > 600) L.levels.splice(0, L.levels.length - 600);
      const tc = $("#tbClock"); if (tc) tc.textContent = clock(m.t);
      $("#mMic").style.width = Math.min(100, Math.sqrt(m.mic) * 260) + "%";
      $("#mSys").style.width = Math.min(100, Math.sqrt(m.sys) * 260) + "%";
      if (m.paused !== S.live.paused) { S.live.paused = m.paused; renderLiveHead(); }
      if (Math.floor(m.t) % 5 === 0) renderLiveHead();
      break;
    }
    case "partial":
      if (m.id !== S.live.id) break;
      S.live.partial = m.partial;
      if (m.partial && m.partial.speaker) orderOf(m.partial.speaker);
      renderPartial(); syncLanes();
      break;
    case "final":
      if (m.id !== S.live.id) break;
      S.live.partial = null;
      orderOf(m.final.speaker);
      S.live.finals.push(m.final);
      window.Briefing?.live();
      appendFinal(m.final); renderPartial(); renderShares(); renderLiveHead(); syncLanes();
      break;
    case "merge":     // 实时发现两个“说话人”其实是同一个人：把以前的字幕也改过来
      if (m.id !== S.live.id) break;
      S.live.finals.forEach(f => { if (f.speaker === m.from) f.speaker = m.to; });
      if (S.live.partial?.speaker === m.from) S.live.partial.speaker = m.to;
      orderOf(m.to); renderFeed(); renderShares(); buildLanes();
      break;
    case "mark":
      if (m.id !== S.live.id) break;
      (S.live.marks ||= []).push(m.mark); appendMark(m.mark);
      toast(m.mark.kind === "闪念" ? "记下了，整理纪要时会一起考虑" : `已标记重点 ${clock(m.mark.end)}`);
      break;
    case "jobs":
      S.state.jobs = m.jobs; renderStatus(); renderQueue();
      if (S.detail && S.detail.status === "processing") {
        const j = S.state.jobs.findLast(x => x.id === S.detail.id);
        if(j && $("#stageProgress")) $("#stageProgress").value=stagePc(j);
        const el = $("#stageText"); if (j && el) el.textContent = j.stage;
      }
      break;
    case "meetings": refreshMeetingsSoon(); break;
    case "translation":
      if (S.detail?.id === m.id) { m.items.forEach(([i, zh]) => { if (S.detail.subs?.[i]) S.detail.subs[i][3] = zh; }); trReloadSoon(m.id); }
      break;
    case "live_tr":
      if (!S.live || S.live.id !== m.id) break;
      if (m.zh) { const f = S.live.finals.find(x => x.i === m.i); if (f) { f.zh = m.zh; const el = $(`#feed [data-i="${m.i}"] .zh`); if (el) { el.textContent = m.zh; el.hidden = false; } } }
      else if (m.error && !S.live.trErr) { S.live.trErr = true; toast(`实时翻译出错：${m.error}`, true); }
      break;
    case "video_login":
      toast(m.ok ? `${m.site === "youtube" ? "YouTube" : "B 站"}登录好了，会声会用这个账号下载视频` : "没检测到登录信息，请重新登录", !m.ok);
      if (S.page === "settings") loadAccounts();
      break;
    case "calendar": if (S.page === "cal") loadCal(); if (S.page === "rec") renderUpNext(); break;
    case "event_soon": showEventBanner(m.event); break;
    case "video_error": toast(`视频下载失败：${m.error}`, true); refreshMeetingsSoon(); break;
    case "received": toast(`收到手机传来的「${m.title}」，正在整理`); break;
    case "note_tick": {
      if (S.state.note) S.state.note.elapsed = m.t;
      const a = $("#noteClock"), b = $("#tbNoteClock"), mt = $("#noteMeter");
      if (a) a.textContent = clock(m.t); if (b) b.textContent = clock(m.t);
      if (mt) mt.style.width = Math.min(100, Math.sqrt(m.level) * 260) + "%";
      break;
    }
    case "note":
      if (m.status === "done" && m.note) toast(`记下了：${m.note.title}`);
      if (m.status === "empty") toast("刚才那条没听清，可以再说一次", true);
      if (S.page === "notes") loadNotes();
      break;
    case "minutes":
      if (m.status === "done" && m.revised) minutesFeedback.delete(m.id);
      if (m.status === "running" && S.detail?.id === m.id) {
        S.detail.ai = m;
        if (S.tab === "minutes" || (S.tab === "read" && !document.activeElement?.closest(".nrow"))) renderDetail();
        break;
      }
      if (m.status === "done") toast(`「${m.title}」${m.note || "AI 处理完了"}`);
      if (m.status === "error") toast(m.error, true);
      if (S.selected === m.id) loadDetail(m.id, true);
      break;
    case "meeting_done":
      toast(m.needs ? `「${m.title}」整理好了，有 ${m.needs} 个人等你起名字` : `「${m.title}」整理好了`);
      refreshMeetingsSoon();
      break;
  }
}

/* ---------------- 会议闪念 ---------------- */
async function sendFlash() {
  const inp = $("#flashInp"), text = inp.value.trim();
  if (!text) { inp.focus(); return; }
  inp.value = "";
  try { await api("/api/record/flash", {method: "POST", body: {text}}); } catch { inp.value = text; }
  inp.focus();
}
$("#flashInp").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendFlash(); } };
$("#flashGo").onclick = sendFlash;
$("#hiLive").onclick = () => { S.hi = !S.hi; localStorage.setItem("hi", S.hi ? "1" : "0"); $("#hiLive").setAttribute("aria-pressed", S.hi); renderFeed(); };
$("#hiLive").setAttribute("aria-pressed", S.hi);

/* ---------------- 新建 ---------------- */
let newKind = "meeting", pendingEvent = null, scrRegion = null;
function renderRegion() {
  $("#regInfo").textContent = scrRegion ? `只录框出来的区域：${scrRegion.w} × ${scrRegion.h}` : "录整块屏幕";
  $("#regClear").hidden = !scrRegion;
  $("#regPick").textContent = scrRegion ? "重新框选" : "框选区域…";
}
$("#regPick").onclick = async () => {
  const scr = +($("#fScreen [aria-pressed=true]")?.dataset.s || 0);
  toast("在那块屏幕上拖出要录的区域，松开就好；Esc 取消");
  const r = await api("/api/screens/pick", {method: "POST", body: {screen: scr}});
  if (r.region) { scrRegion = r.region; renderRegion(); }
};
$("#regClear").onclick = () => { scrRegion = null; renderRegion(); };
function showHub() {
  $("#hub").hidden = false; $("#recForm").hidden = true; pendingEvent = null;
  $("#idleTitle").textContent = "要记录什么？";
  $("#idleSub").textContent = "选一种方式开始。录完或导入后我会整理成文字稿和纪要";
  renderUpNext();
}
async function showForm(kind, ev = null) {
  newKind = kind; pendingEvent = ev;
  $("#hub").hidden = true; $("#recForm").hidden = false;
  $("#idleTitle").textContent = ev ? ev.title : kind === "screen" ? "录屏会议" : "会议录音";
  $("#idleSub").textContent = kind === "screen" ? "屏幕画面、麦克风和电脑声音一起录，整理后画面和文字一一对应" : "录音时实时出字幕，停下后我会再听一遍，整理成文字稿";
  $("#scrField").hidden = kind !== "screen"; $("#modeField").hidden = kind === "screen";
  if (kind === "screen") {
    $("#sysField").hidden = false;
    const ms = await api("/api/screens").catch(() => []);
    const saved = +(localStorage.getItem("screen") || 0);
    $("#fScreen").innerHTML = ms.map(m => `<button data-s="${m.index}" aria-pressed="${m.index === (ms.some(x => x.index === saved) ? saved : 0)}">${esc(m.name)}</button>`).join("");
    $$("#fScreen [data-s]").forEach(b => b.onclick = () => { localStorage.setItem("screen", b.dataset.s); $$("#fScreen [data-s]").forEach(x => x.setAttribute("aria-pressed", x === b)); scrRegion = null; renderRegion(); });
    scrRegion = null; renderRegion();
  } else setMode(ev?.mode === "online" ? "online" : ev?.mode === "offline" ? "offline" : mode);
  if (ev) {
    $("#fTitle").value = ev.title; $("#fNum").value = ev.num_speakers || "";
    recLang = ev.language || ""; $("#fTr").checked = ev.translate !== false;
  }
  renderRecLang();
  $("#startBtn").innerHTML = `<span class="dot" style="background:#fff"></span>${kind === "screen" ? "开始录屏" : "开始录音"}`;
  setTimeout(() => $("#fTitle").focus(), 30);
}
$$("#hub [data-new]").forEach(b => b.onclick = () => {
  const k = b.dataset.new;
  if (k === "file" || k === "link") openImport(k); else showForm(k);
});
$("#formBack").onclick = showHub;
async function renderUpNext() {
  const box = $("#upNext"); if (!box) return;
  const now = new Date(), end = new Date(now); end.setHours(23, 59, 59);
  const evs = (await api(`/api/calendar?start=${isoLocal(new Date(now - 30 * 60000))}&end=${isoLocal(end)}`).catch(() => []))
    .filter(e => !(e.recorded || []).length).slice(0, 3);
  box.innerHTML = evs.length ? `<div class="h4">今天的日程</div>` + evs.map(e => `<div class="prep-row"><button class="up-row" data-ev="${e.id}">
      <span class="mono">${e.start.slice(11, 16)}</span><span class="t">${esc(e.title)}</span><span class="go">开始 →</span></button><button class="btn sec sm" data-prep="${e.id}">会前简报</button></div>`).join("") : "";
  $$("[data-prep]",box).forEach(b=>b.onclick=()=>Briefing.show(evs.find(e=>e.id===b.dataset.prep)));
  $$("#upNext [data-ev]").forEach(b => b.onclick = () => startFromEvent(evs.find(e => e.id === b.dataset.ev)));
}
function startFromEvent(e) {
  go("rec");
  if (S.state.recording) { toast("已经在录音了", true); return; }
  showForm(e.mode === "screen" ? "screen" : "meeting", e);
}

/* ---------------- 录音：空闲表单 ---------------- */
let mode = localStorage.getItem("mode") || "offline";
function setMode(m) {
  mode = m; localStorage.setItem("mode", m);
  $$("#fMode button").forEach(b => b.setAttribute("aria-pressed", b.dataset.mode === m));
  const noLoop = S.state?.platform === "darwin" && !(S.devices?.loops || []).length;
  $("#modeHint").textContent = m !== "online" ? "把电脑放在桌子中间，离每个人差不多远"
    : noLoop ? "Mac 要录对方的声音，需要先装免费的虚拟声卡 BlackHole，并在“音频 MIDI 设置”里把它和扬声器建成多输出设备；没装时只录你的麦克风"
    : "同时录你的麦克风和对方从电脑里传出的声音，记得戴耳机";
  $("#sysField").hidden = m !== "online";
}
$$("#fMode button").forEach(b => b.onclick = () => setMode(b.dataset.mode));
$("#toggleDev").onclick = () => { const box = $("#devBox"); box.hidden = !box.hidden; $("#toggleDev").textContent = box.hidden ? "换录音设备 ▾" : "收起 ▴"; };
async function loadDevices() {
  S.devices = await api("/api/devices");
  const fill = (sel, list, def, key) => {
    const saved = localStorage.getItem(key);
    sel.innerHTML = list.map(d => `<option value="${d.index}">${esc(d.name)}</option>`).join("");
    const pick = list.find(d => d.name === saved) || list.find(d => d.index === def) || list[0];
    if (pick) sel.value = pick.index;
  };
  fill($("#fMic"), S.devices.mics, S.devices.default_mic, "mic");
  fill($("#fSys"), S.devices.loops, S.devices.default_loop, "sys");
}
let recLang = "";
function renderRecLang() {
  const def = S.settings?.language || "zh", cur = recLang || def;
  $("#fLang").innerHTML = ["zh", "mixed", "en", "ja", "ko", "yue"].map(l => `<button data-l="${l}" aria-pressed="${l === cur}">${LANG_NAME[l]}</button>`).join("");
  $$("#fLang [data-l]").forEach(b => b.onclick = () => { recLang = b.dataset.l; renderRecLang(); });
  const foreign = ["en", "ja", "ko"].includes(cur);
  $("#fTrRow").hidden = !foreign;
  $("#fTrHint").textContent = hasAI() ? "每句话说完一两秒内出中文，用设置里选中的 AI 模型" : "要先在设置里添加 AI 模型";
  $("#fTr").disabled = !hasAI();
}
async function startRecording() {
  if (S.state.recording) return;
  const micSel = $("#fMic"), sysSel = $("#fSys");
  localStorage.setItem("mic", micSel.selectedOptions[0]?.textContent || "");
  localStorage.setItem("sys", sysSel.selectedOptions[0]?.textContent || "");
  const n = parseInt($("#fNum").value);
  const scr = newKind === "screen" ? +($("#fScreen [aria-pressed=true]")?.dataset.s || 0) : null;
  if (newKind === "screen") toast("正在启动录屏…");
  await api("/api/record/start", {method: "POST", body: {
    screen: scr, region: newKind === "screen" ? scrRegion : null, event_id: pendingEvent?.id || null,
    title: $("#fTitle").value.trim() || `${dayLabel(new Date())} ${hm(new Date())} 的会议`,
    mic: micSel.value === "" ? null : +micSel.value,
    sys: (mode === "online" || newKind === "screen") && sysSel.value !== "" ? +sysSel.value : null,
    num_speakers: n > 0 ? n : null,
    language: recLang, translate: recLang && ["en", "ja", "ko"].includes(recLang) && $("#fTr").checked,
  }});
  $("#fTitle").value = ""; $("#fNum").value = ""; recLang = "";
  showHub(); go("rec");
}
async function stopRecording() {
  const r = await api("/api/record/stop", {method: "POST"});
  toast("已停止，正在整理文字稿");
  go("meet"); S.selected = r.id; loadDetail(r.id);
}
$("#startBtn").onclick = startRecording;
$("#recBtn").onclick = () => {
  if (S.state.recording) return stopRecording();
  if ($("#recForm").hidden) { go("rec"); showForm("meeting"); } else startRecording();
};

/* ---------------- 录音：进行中 ---------------- */
const MAX_LANES = 4;               // 声音轨道最多显示几条，多了只会把字幕挤没
function orderOf(spk) {
  if (!spk) return null;
  let i = S.live.order.indexOf(spk);
  if (i < 0) { S.live.order.push(spk); i = S.live.order.length - 1; }
  return i;
}
function liveSpeakers() {
  const used = new Set(S.live.finals.map(f => f.speaker));
  if (S.live.partial?.speaker) used.add(S.live.partial.speaker);
  return S.live.order.filter(s => used.has(s));
}
function renderLiveHead() {
  const r = S.state.recording; if (!r) return;
  const n = liveSpeakers().length, min = Math.floor((S.live.t || 0) / 60);
  $("#liveDisplay").innerHTML = `「${esc(r.title)}」录了 <span class="mono">${min}</span> 分钟，${n ? `${n} 个人在说话` : "还没人说话"}` +
    (S.live.paused ? `<span class="paused-badge">，已暂停</span>` : "");
  const pb = $("#pauseBtn"); pb.textContent = S.live.paused ? "继续录音" : "暂停"; pb.className = S.live.paused ? "btn pri sm" : "btn gh sm";
  $("#markBtn").disabled = !!S.live.paused;
}
function lineRow(spk, start, text, partial = false, zh = "", idx = null) {
  const i = spk ? S.live.order.indexOf(spk) : null;
  const d = document.createElement("div");
  d.className = "trow" + (partial ? " partial" : "");
  if (idx != null) d.dataset.i = idx;
  d.innerHTML = `${avatar(spk, i)}<div><div class="hd"><span class="nm">${esc(spk || "正在识别")}</span><span class="tm">${clock(start)}</span></div><p></p><p class="zh" hidden></p></div>`;
  d.querySelector("p").innerHTML = partial ? esc(text) : hiKey(text);
  if (zh) { d.querySelector(".zh").textContent = zh; d.querySelector(".zh").hidden = false; }
  return d;
}
function markRow(m) {
  const d = document.createElement("div");
  d.className = "mark-line" + (m.kind === "闪念" ? " flash" : "");
  d.innerHTML = m.kind === "闪念" ? `<span class="ico">💡</span><span class="mono">${clock(m.start)}</span> ${esc(m.text)}`
    : `★ 标记了重点 <span class="mono">${clock(m.end)}</span>`;
  return d;
}
function nearBottom() { const w = $("#feedWrap"); return w.scrollHeight - w.scrollTop - w.clientHeight < 80; }
function scrollFeed(force) { const w = $("#feedWrap"); if (force) w.scrollTop = w.scrollHeight; $("#toLatest").hidden = nearBottom(); }
$("#feedWrap").addEventListener("scroll", () => { $("#toLatest").hidden = nearBottom(); });
$("#toLatest").onclick = () => scrollFeed(true);
function renderFeed() {
  const f = $("#feed"); f.innerHTML = "";
  const items = [...S.live.finals.map(x => [x.start, () => lineRow(x.speaker, x.start, x.text, false, x.zh, x.i)]),
                 ...(S.live.marks || []).map(m => [m.end, () => markRow(m)])].sort((x, y) => x[0] - y[0]);
  items.forEach(([, mk]) => f.appendChild(mk()));
  renderPartial(); scrollFeed(true); renderLiveHead();
}
function appendFinal(x) {
  const stick = nearBottom();
  $("#feed").appendChild(lineRow(x.speaker, x.start, x.text, false, x.zh, x.i));
  scrollFeed(stick);
}
function appendMark(m) {
  const stick = nearBottom();
  const pr = $("#partialRow");
  $("#feed").insertBefore(markRow(m), pr || null);
  scrollFeed(stick);
}
function renderPartial() {
  const stick = nearBottom();
  $("#partialRow")?.remove();
  const p = S.live.partial;
  if (p && p.text) { const row = lineRow(p.speaker, p.start, p.text, true); row.id = "partialRow"; $("#feed").appendChild(row); }
  scrollFeed(stick);
}
function renderShares() {
  const tot = {}; let sum = 0;
  S.live.finals.forEach(f => { const d = f.end - f.start; tot[f.speaker] = (tot[f.speaker] || 0) + d; sum += d; });
  if (!sum) return;
  const list = S.live.order.filter(s => tot[s]).sort((x, y) => tot[y] - tot[x]);
  $("#shares").innerHTML = list.map(s => {
    const i = S.live.order.indexOf(s), pc = tot[s] / sum * 100;
    return `<div class="share-row">${avatar(s, i, "s")}<span class="nm">${esc(s)}</span><span class="bar"><b style="width:${pc}%;background:var(--g${i % 6}a)"></b></span><span class="pc">${Math.round(pc)}%</span></div>`;
  }).join("");
}

/* 多轨声纹：最近说过话的人各一条轨道（最多 MAX_LANES 条），按时间把音量归给当时在说话的人 */
let lanes = [], laneKeys = null;
function visibleLanes() {
  const last = {};
  S.live.finals.forEach(f => { last[f.speaker] = f.end; });
  const p = S.live.partial; if (p?.speaker) last[p.speaker] = 1e12;
  return Object.keys(last).sort((x, y) => last[y] - last[x]).slice(0, MAX_LANES)
    .sort((x, y) => S.live.order.indexOf(x) - S.live.order.indexOf(y));
}
function syncLanes() { const v = visibleLanes(); if (v.join("|") !== laneKeys) buildLanes(v); }
function buildLanes(keys = visibleLanes()) {
  laneKeys = keys.join("|");
  const box = $("#tracks");
  box.innerHTML = "";
  lanes = [...keys, "__new"].map(k => {
    const i = S.live.order.indexOf(k);
    const el = document.createElement("div");
    el.className = "lane"; if (k === "__new") el.hidden = true;
    el.innerHTML = `<div class="who">${k === "__new" ? avatar(null, null) : avatar(k, i)}<span>${esc(k === "__new" ? "新的声音" : k)}</span></div><canvas></canvas>`;
    box.appendChild(el);
    return {key: k, i, el, cv: el.querySelector("canvas")};
  });
  const more = liveSpeakers().length - keys.length;
  if (more > 0) box.insertAdjacentHTML("beforeend", `<div class="lanes-more">另外 ${more} 人最近没说话，轨道先收起</div>`);
  if (!keys.length) box.insertAdjacentHTML("afterbegin", `<div class="lanes-empty" id="lanesEmpty">有人开口后，这里会按人分出声音轨道</div>`);
  sizeLanes(); drawLanes();
}
function sizeLanes() { lanes.forEach(l => { const r = l.cv.getBoundingClientRect(); l.cv.width = r.width * devicePixelRatio; l.cv.height = r.height * devicePixelRatio; }); }
addEventListener("resize", () => { sizeLanes(); drawLanes(); });
function speakerAt(t) {
  const L = S.live, p = L.partial;
  if (p && t >= p.start) return p.speaker || "__new";
  for (let k = L.finals.length - 1; k >= 0; k--) {
    const f = L.finals[k];
    if (t > f.end + 0.05) return null;
    if (t >= f.start - 0.05) return f.speaker;
  }
  return null;
}
async function markNow() {
  if (!S.state.recording || S.live.paused) return;
  await api("/api/record/mark", {method: "POST"});
}
async function togglePause() {
  if (!S.state.recording) return;
  await api("/api/record/pause", {method: "POST", body: {paused: !S.live.paused}});
}
$("#markBtn").onclick = markNow;
$("#pauseBtn").onclick = togglePause;
function drawLanes() {
  if (!lanes.length || !S.state.recording) return;
  const dpr = devicePixelRatio, bar = 3 * dpr, gap = 2 * dpr, base = css("--fg4");
  const L = S.live.levels, cur = L.length ? speakerAt(L[L.length - 1][0]) : null;
  const newLane = lanes.find(l => l.key === "__new");
  newLane.el.hidden = !(S.live.partial && !S.live.partial.speaker);
  $("#lanesEmpty")?.toggleAttribute("hidden", !newLane.el.hidden);
  lanes.forEach(l => {
    if (l.el.hidden) return;
    const g = l.cv.getContext("2d"), W = l.cv.width, H = l.cv.height;
    if (!W) return;
    const n = Math.floor(W / (bar + gap)), slice = L.slice(-n);
    const col = l.key === "__new" ? css("--fg3") : css(`--g${l.i % 6}a`);
    g.clearRect(0, 0, W, H);
    slice.forEach(([t, v], k) => {
      const x = W - (slice.length - k) * (bar + gap);
      if (speakerAt(t) !== l.key) { g.globalAlpha = .5; g.fillStyle = base; g.fillRect(x, H / 2 - dpr / 2, bar, dpr); return; }
      const bh = Math.max(3 * dpr, Math.min(1, Math.sqrt(v) * 2.6) * H * .92);
      g.globalAlpha = .3 + (k / slice.length) * .7; g.fillStyle = col;
      g.beginPath(); g.roundRect(x, (H - bh) / 2, bar, bh, bar / 2); g.fill();
    });
    g.globalAlpha = 1;
    l.el.classList.toggle("talking", cur === l.key);
  });
}
setInterval(() => { if (S.page === "rec" && S.state.recording && !document.hidden) drawLanes(); }, reduce ? 1000 : 100);

/* ---------------- 会议列表 ---------------- */
S.lib = "meeting";
let meetingRequest = 0;
async function loadMeetings() {
  const request = ++meetingRequest;
  const inMeetingLibrary = S.page === "meet";
  $("#setTools").hidden = !inMeetingLibrary;
  const [rows, collections] = await Promise.all([
    api(`/api/meetings?kind=${S.lib}&q=${encodeURIComponent($("#search").value)}`),
    inMeetingLibrary ? api("/api/meeting-sets") : Promise.resolve([])
  ]);
  if (request !== meetingRequest) return;
  S.meetings = inMeetingLibrary ? filterMeetingSets(rows, collections) : rows;
  if (inMeetingLibrary && $("#setFilter").value && !S.meetings.some(m => m.id === S.selected)) {
    S.selected = null; S.detail = null;
  }
  renderMeetings();
  const needs = S.meetings.reduce((a, m) => a + (m.archived ? 0 : m.needs || 0), 0);
  const inLib = S.page === "meet" || S.page === "video";
  if (inLib && !S.selected && S.meetings.length) {
    const first = S.meetings.find(m => !m.archived) || ($("#search").value && S.meetings[0]);
    if (first) loadDetail(first.id);
    else {
      renderDetail();
      if (!S.detail) $("#detail .empty-detail").textContent = "会议已全部归档";
    }
  }
  if (inLib && !S.meetings.length) renderDetail();
  if (S.lib === "meeting") { const b = $("#navBadge"); b.hidden = !needs; b.textContent = needs; }
}
let searchTimer;
$("#search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { loadMeetings(); if (S.detail) renderDetail(); }, 250); });
const SITE_NAME = {youtube: "YouTube", bilibili: "B 站", other: "视频"};
function rowLabel(m) {
  if (m.status === "recording") return `<span class="st rec">录音中</span>`;
  if (m.status === "processing") return `<span class="st info">${(m.stage || "").startsWith("下载") ? "下载中" : "整理中"}</span>`;
  if (m.status === "failed" || m.status === "unprocessed") return `<span class="st bad">没整理完</span>`;
  if (m.needs) return `<span class="st need">${m.needs} 人待命名</span>`;
  return "";
}
function rowDot(m) {
  return {recording: "rec", processing: "run", failed: "bad", unprocessed: "bad"}[m.status] || (m.needs ? "need" : "ok");
}
function renderMeetings() {
  const box = $("#mscroll");
  if (!S.meetings.length) {
    box.innerHTML = $("#search").value
      ? `<div class="list-empty">没有找到「${esc($("#search").value)}」相关的会议</div>`
      : S.lib === "video" ? `<div class="list-empty">还没有视频。<br>在「新建 → 视频链接」粘贴 YouTube、B 站链接，或导入本地视频。</div>`
      : `<div class="list-empty">还没有会议。<br>点右上角「开始录音」，或把 iPhone 里的录音拖进窗口。</div>`;
    return;
  }
  const archived = S.meetings.filter(m => m.archived);
  const active = S.meetings.filter(m => !m.archived);
  const need = active.filter(m => m.status === "done" && m.needs);
  const rest = active.filter(m => !(m.status === "done" && m.needs));
  const row = m => `<button class="mrow ${m.status === "done" && !m.needs ? "quiet" : ""}" data-id="${esc(m.id)}" ${m.id === S.selected ? 'aria-current="true"' : ""}>
      <span class="pd ${rowDot(m)}"></span>
      <span style="min-width:0"><span class="t">${m.favorite ? `<i class="ico-fav" title="已收藏">★</i>` : ""}${m.screen ? `<i class="ico-scr" title="录了屏幕"></i>` : ""}${esc(m.title)}</span><span class="s">${hm(m.created)} · ${m.status === "recording" ? "录音中" : durText(m.duration)}${m.category ? ` · ${esc(m.category)}` : ""}${m.site ? ` · ${SITE_NAME[m.site] || "视频"}` : ""}</span>${
        (m.tags || []).length ? `<span class="rtags">${m.tags.slice(0, 3).map(t => `<i>${esc(t)}</i>`).join("")}</span>` : ""}</span>${rowLabel(m)}</button>`;
  let html = "";
  if (need.length) html += `<div class="grp">等你起名字</div>` + need.map(row).join("") + `<div class="mdiv"></div>`;
  let last = "";
  rest.forEach(m => { const g = dayLabel(m.created); if (g !== last) { html += `<div class="grp">${g}</div>`; last = g; } html += row(m); });
  if (archived.length) {
    const open = $("#search").value || $(".archive-list", box)?.open;
    html += `<details class="archive-list" ${open ? "open" : ""}><summary>已归档 · ${archived.length}</summary>${archived.map(row).join("")}</details>`;
  }
  box.innerHTML = html;
}
$("#mscroll").addEventListener("click", e => { const b = e.target.closest(".mrow"); if (b) loadDetail(b.dataset.id); });

/* ---------------- 会议详情 ---------------- */
async function loadDetail(id, quiet = false) {
  if (S.selected !== id) sourceLookup?.abort();
  if (S.selected !== id) { stopPlay(); S.tab = "read"; }
  S.selected = id;
  $$(".mrow").forEach(r => r.setAttribute("aria-current", String(r.dataset.id === id)));
  const fresh = S.detail?.id !== id;
  if (fresh && !quiet) {
    S.detail = null;
    Reader.prepare(null);
    $("#detail").innerHTML = '<div class="empty-detail" role="status">正在打开…</div>';
  }
  try {
    const detail = await api(`/api/meetings/${encodeURIComponent(id)}`);
    if (S.selected !== id) return;
    S.detail = detail;
  } catch {
    if (quiet || S.selected !== id) return;
    S.detail = null;
  }
  if (fresh && S.detail?.minutes) S.tab = "minutes";
  renderDetail();
}
function timelineParts(d, duration) {
  const chapters = (d.chapters || []).filter(c => c.label && Number.isFinite(c.start) && c.start >= 0 && c.start < duration)
    .sort((a, b) => a.start - b.start);
  if (chapters.length) {
    const parts = [];
    for (const c of chapters) {
      const last = parts.at(-1);
      if (last?.start === c.start) { last.label += " · " + c.label; continue; }
      if (last) last.end = c.start;
      parts.push({start: c.start, end: duration, label: c.label});
    }
    return parts;
  }
  return d.paragraphs.filter(p => p.start < duration && p.end > p.start).map((p, i) => ({
    start: Math.max(0, p.start), end: Math.min(duration, p.end),
    label: p.text?.trim().slice(0, 48) || `第 ${i + 1} 段`
  }));
}
function renderDetail() {
  const d = S.detail, box = $("#detail");
  Reader.prepare(d);
  if (!d) {
    box.innerHTML = `<div class="empty-detail">${S.lib === "video" ? (S.meetings.length ? "选一个视频" : "转好的视频会出现在这里") : S.meetings.length ? "选一场会议看文字稿" : "录完的会议会出现在这里"}</div>`;
    syncVideo();
    return;
  }
  const done = d.status === "done";
  const busy = d.status === "recording" || d.status === "processing";
  const created = new Date(d.created);
  const meta = `${created.getMonth() + 1} 月 ${created.getDate()} 日 周${WEEK[created.getDay()]} ${hm(d.created)} · ${d.status === "recording" ? "录音中" : durText(d.duration)}${done ? ` · ${d.people.length} 人` : ""}${d.source === "import" ? " · 导入" : ""}${d.video_url ? ` · ${SITE_NAME[d.site] || "视频"}${d.uploader ? ` · ${esc(d.uploader)}` : ""}` : ""}${d.language && d.language !== "zh" && d.language !== "mixed" ? ` · ${LANG_NAME[d.language] || d.language}` : ""}`;
  const info = done ? `<div class="dinfo">${d.category ? `<span class="st mine">${esc(d.category)}</span>` : ""}${
      (d.tags || []).map(t => `<span class="tag" data-tag="${esc(t)}" title="点一下找带这个标签的会议">${esc(t)}<button data-untag="${esc(t)}" title="去掉这个标签">×</button></span>`).join("")}
      <button class="tag add" id="addTag">＋ 标签</button>${d.title_before ? `<span class="ai-name">名字是 AI 按内容起的<button id="titleBack" title="${esc(d.title_before)}">改回原名</button></span>` : ""}</div>` : "";
  let html = `<div class="dhead"><div class="ttl"><h1 id="dTitle" title="点击改名">${esc(d.title)}</h1><div class="meta">${meta}</div></div>
    ${done ? `<button class="btn ${d.favorite ? "sec fav-on" : "gh"}" id="favBtn" title="${d.favorite ? "已收藏：单独存放，清理旧录音时不会动" : "收藏：单独存放，清理旧录音时不会动"}">${d.favorite ? "★ 已收藏" : "☆ 收藏"}</button>` : ""}${S.listHide ? `<button class="btn gh" id="listShow" title="显示列表">☰ 列表</button>` : ""}${d.video && S.vhide ? `<button class="btn sec" id="vshow">显示视频</button>` : ""}${done && d.minutes ? `<button class="btn sec" id="exportBtn">导出${d.kind === "video" ? "笔记" : "纪要"} ▾</button>` : ""}${d.video_url ? `<button class="btn gh" id="openSrc">原视频</button>` : ""}
    ${done ? Reader.more() + `<button class="btn sec" data-open="md">打开 Markdown</button><button class="btn sec" data-open="docx">打开 Word</button><button class="btn gh" id="copyAll">复制全文</button>` : ""}
    ${done && d.kind !== "video" ? `<button class="btn sec" data-brain-meeting="${esc(d.id)}">在新脑暴中引用</button>` : ""}
    <button class="btn gh" data-open="folder">文件夹</button>${busy ? "" : `<button class="btn gh" id="delMeeting">删除</button>`}${done ? "</div></details>" : ""}</div>${info}${d.kind === "video" ? "" : meetingMemberships(d.id)}`;

  if (d.status === "recording") {
    html += `<div class="dbody"><div class="card state-card"><h3><span class="pd rec"></span>这场会还在录</h3><p>实时字幕在录音页，停止后会自动整理。</p><div class="acts"><button class="btn pri" id="goLive">看实时字幕</button></div></div></div>`;
  } else if (d.status === "processing") {
    const j = S.state.jobs.findLast(x => x.id === d.id);
    const dl = j?.status === "downloading";
    html += `<div class="dbody"><div class="card state-card"><h3><span class="pd run"></span>${dl ? "正在下载视频" : "正在整理文字稿"}</h3><p id="stageText">${esc(j ? j.stage : "排队中")}</p><progress id="stageProgress" value="${j?stagePc(j):0}"></progress></div>
      ${d.live ? `<div class="h4" style="margin-bottom:8px">录音时的实时字幕</div><div class="live-log">${esc(d.live)}</div>` : ""}</div>`;
  } else if (!done) {
    html += d.video_url && !d.video
      ? `<div class="dbody"><div class="card state-card"><h3><span class="pd bad"></span>视频没有下载下来</h3><p>${esc(d.error || "下载中途停止了")}</p><div class="acts"><button class="btn pri" id="reprocess">重新下载</button><button class="btn gh" data-go-settings="accounts">视频网站账号</button></div></div>`
      : `<div class="dbody"><div class="card state-card"><h3><span class="pd bad"></span>文字稿没有整理完</h3><p>${esc(d.error || "可能是程序中途被关闭，录音文件还在。")}</p><div class="acts"><button class="btn pri" id="reprocess">重新整理</button></div></div>`;
    html += `
      ${d.live ? `<div class="h4" style="margin-bottom:8px">录音时的实时字幕</div><div class="live-log">${esc(d.live)}</div>` : ""}</div>`;
  } else {
    const D = d.duration || (d.segments.at(-1) || [0, 0, 1])[2] || 1;
    const ticks = [0, .25, .5, .75, 1].map(f => `<span>${clock(D * f)}</span>`).join("");
    const pending = d.people.filter(p => p.pending).length;
    const marks = d.marks || [];
    const ch = d.chapters || [];
    const parts = timelineParts(d, D);
    const chapRail = ch.length ? `<div class="chap-rail" aria-label="章节">${ch.map((c, i) =>
      `<button class="chap" data-ch="${i}"><time>${clock(c.start)}</time>${esc(c.label)}</button>`
    ).join("")}</div>` : "";
    html += `<div class="timeline">${chapRail}<div class="marks-rail">${marks.map(m =>
      `<button class="mk ${m.status === "on" ? "" : "sug"}" data-mk="${m.id}" style="left:${m.start / D * 100}%" title="${clock(m.start)} ${esc(m.text.slice(0, 40))}"></button>`).join("")}</div>
    <div class="seek-wrap"><div class="strip ${parts.length ? "segmented" : ""}" id="strip" role="slider" tabindex="0" aria-label="播放位置" aria-valuemin="0" aria-valuemax="${D}" aria-valuenow="0">${
      d.segments.map(([p, s, e]) => `<span style="left:${s / D * 100}%;width:${(e - s) / D * 100}%;background:var(--g${p % 6}a)"></span>`).join("")
    }${parts.map(p => `<i class="seek-part" aria-hidden="true" style="left:${p.start / D * 100}%;width:${(p.end - p.start) / D * 100}%"><b>${esc(p.label)}</b></i>`).join("")}
    <div class="now" id="playhead" hidden></div><i class="seek-cursor" hidden></i></div>
    <output class="seek-preview" hidden></output></div><div class="axis">${ticks}</div>
    <div class="legend">${d.people.map((p, i) => `<span style="--speaker-color:var(--g${i % 6}a)">${avatar(p.label, i, "s")}${esc(p.label)}<em>${Math.round(p.share * 100)}%</em></span>`).join("")}</div></div>
    <div class="dtabs"><div class="tabs" role="tablist">
      <button role="tab" data-tab="minutes" aria-selected="${S.tab === "minutes"}">${d.kind === "video" ? "笔记" : "纪要"}${d.ai?.status === "running" ? ` <span class="pd run"></span>` : ""}</button>
      <button role="tab" data-tab="chat" aria-selected="${S.tab === "chat"}">问答${d.chat?.length ? ` <span class="mono" style="color:var(--fg3)">${d.chat.length}</span>` : ""}</button>
      <button role="tab" data-tab="read" aria-selected="${S.tab === "read"}">文字稿</button>
      <button role="tab" data-tab="marks" aria-selected="${S.tab === "marks"}">重点${marks.length ? ` <span class="mono" style="color:var(--fg3)">${marks.length}</span>` : ""}</button>
      ${Reader.taskTab(d)}
      <button role="tab" data-tab="raw" aria-selected="${S.tab === "raw"}">Markdown</button>
      ${d.kind === "video" ? "" : `<button role="tab" data-tab="people" aria-selected="${S.tab === "people"}">发言人${pending ? `<span class="cap">${pending}</span>` : ""}</button>`}
    </div><button class="btn sec sm" id="mediaToggle">播放</button></div>
    <div class="dbody" id="dbody">${tabBody(d)}</div>`;
  }
  const draft = $("#chatInp")?.value, focused = document.activeElement?.id === "chatInp";
  const keep = box.dataset.view === `${d.id}|${S.tab}` ? box.scrollTop : null;
  box.dataset.view = `${d.id}|${S.tab}`;
  box.innerHTML = html;
  if (done) Reader.mount(d);
  box.scrollTop = keep != null ? keep : Math.min(box.scrollTop, $(".dtabs") ? $(".dtabs").offsetTop : 0);
  syncVideo();
  if (draft && $("#chatInp")) { $("#chatInp").value = draft; if (focused) $("#chatInp").focus(); }
  bindDetail();
  syncPlaybackControl();
}
function markOf(d, p) {
  const covers = m => m.source === "ai" ? m.start >= Math.floor(p.start) && m.start < p.end &&
    d.paragraphs.find(candidate => m.start < candidate.end) === p : m.start < p.end - 0.05 && m.end > p.start + 0.05;
  return (d.marks || []).find(m => m.status === "on" && covers(m)) || (d.marks || []).find(covers);
}
S.hi = localStorage.getItem("hi") !== "0";
S.follow = localStorage.getItem("follow") !== "0";
S.hotwords = [];
const KW_WORDS = "最终决定|一致同意|我们决定|会议决定|结论是|主要风险是|目前卡在|负责.{1,12}?(?:提交|完成|交付)|截止(?:日期|时间)|延期至|必须在|务必在";
const KW_TIME = "下{0,2}(?:周|星期|礼拜)[一二三四五六日天]|(?:这|本|下|上)(?:周|个月|月|季度)|月底|月初|年底|季度末|明天|后天|今天|今晚|[一二三四五六七八九十\\d]{1,3}月(?:[一二三四五六七八九十\\d]{1,3}[号日])?|\\d{1,2}[:：]\\d{2}";
const KW_NUM = "\\d+(?:[.,]\\d+)?\\s*(?:%|％|万|亿|千|百|元|块|美元|美金|个|人|天|周|月|年|号|点|小时|分钟|倍|台|套|家|次|w|k|K|M)?";
let kwRe = null;
function buildKw() {
  const hot = S.hotwords.filter(w => w.length >= 2).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  hot.sort((a, b) => b.length - a.length);
  kwRe = new RegExp(`(${[...hot, KW_WORDS, KW_TIME, KW_NUM].join("|")})`, "gi");
}
api("/api/hotwords").then(h => { S.hotwords = h.words || []; buildKw(); }).catch(buildKw);
buildKw();
function hiKey(text, important) {
  if (!S.hi || !text || !important) return esc(text);
  const hits = [];
  for (const found of text.matchAll(kwRe)) {
    const m = found[0], i = found.index ?? 0;
    if (!m.trim() || /^\d$/.test(m)) continue;
    hits.push({text: m, start: i, end: i + m.length});
  }
  hits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const chosen = [];
  for (const hit of hits) {
    if (!chosen.some(x => hit.start < x.end && hit.end > x.start)) chosen.push(hit);
  }
  let out = "", last = 0;
  for (const hit of chosen) {
    out += esc(text.slice(last, hit.start)) + `<b class="kw">${esc(hit.text)}</b>`;
    last = hit.end;
  }
  return out + esc(text.slice(last));
}
function hl(text, important) {
  const q = $("#search").value.trim();
  if (!q) return hiKey(text, important);
  return esc(text).split(esc(q)).join(`<mark>${esc(q)}</mark>`);
}
function fmtTok(n) { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "k" : n.toLocaleString(); }
function money(v, cur) { return v == null ? "" : `${cur || "$"}${v < 0.01 ? v.toFixed(4) : v.toFixed(v < 1 ? 3 : 2)}`; }
function costText(obj) { return Object.entries(obj || {}).map(([c, v]) => money(v, c)).join(" + "); }
function usageLine(u, cost, cur) {
  if (!u) return "";
  const read = u.cache_read || 0, total = (u.input_tokens || 0) + read + (u.cache_write || 0);
  return `输入 ${fmtTok(total)}${read ? `（缓存命中 ${Math.round(read / total * 100)}%）` : ""} / 输出 ${fmtTok(u.output_tokens)}${cost != null ? ` · 约 ${money(cost, cur)}` : ""}`;
}
const MODEL_NAME = {"claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-haiku-5-5": "Claude Haiku 5.5"};
const minutesFeedback = new Map();
function aiProgress(stage) {
  const parts = /(\d+)\/(\d+)/.exec(stage || "");
  return '<progress class="ai-progress" aria-label="处理进度" '+(parts?'max="'+parts[2]+'" value="'+Math.max(0,+parts[1]-1)+'"':'')+'></progress>';
}
function proofreadStatus(ai) {
  const failed = ai.status === "error";
  return `<span class="pd ${failed ? "bad" : "run"}"></span><span>${esc(failed ? ai.error : ai.stage)}</span><span class="grow"></span><button class="btn sec sm" data-proof-retry="${esc(ai.run_id)}">${failed ? "重试校对" : "重新启动校对"}</button>`;
}
function minutesBody(d) {
  const proof = d.ai?.task === "proofread" && ["running", "error"].includes(d.ai.status);
  const ai = proof ? {status:"none"} : d.ai || {status:"none"};
  if (proof && d.ai.status === "running") return `<div class="pr-bar">${proofreadStatus(d.ai)}</div>${aiProgress(d.ai.stage)}`;
  if (ai.status === "running")
    return `<div class="card state-card"><h3><span class="pd run"></span>${esc(ai.stage || "AI 处理中")}</h3>${aiProgress(ai.stage)}</div>`;
  const hasKey = hasAI();
  let html = proof ? `<div class="pr-bar">${proofreadStatus(d.ai)}</div>` : "";
  if (ai.status === "error")
    html += `<div class="card state-card"><h3><span class="pd bad"></span>纪要没生成出来</h3><p>${esc(ai.error)}</p>
      <div class="acts"><button class="btn pri" data-gen>重试</button><button class="btn gh" data-go-settings>去设置</button></div></div>`;
  const m = d.minutes, isV = d.kind === "video";
  if (!m) {
    if (ai.status !== "error") html += hasKey
      ? `<div class="card state-card"><h3>还没有${isV ? "笔记" : "纪要"}</h3><p>${isV ? "让 AI 读一遍文字稿，整理出摘要、分段、要点和金句，每一条都能点一下跳到视频那里。" : "让 AI 读一遍文字稿，整理出摘要、议题、决定、待办和问题，每一条都能点回原声。"}</p>
          <div class="acts"><button class="btn pri" data-gen>${isV ? "生成笔记" : "生成纪要"}</button></div></div>`
      : `<div class="card state-card"><h3>还没有纪要</h3><p>在设置里添加一个 AI 模型（Claude、DeepSeek、通义千问、Kimi…或第三方中转），就能生成摘要、决定、待办和问题。</p>
          <div class="acts"><button class="btn pri" data-go-settings>去设置</button></div></div>`;
    return html+(d.paragraphs.length?'<div class="mins">'+meetingMapHtml(d)+'</div>':"");
  }
  if (S.minEdit?.id === d.id) return html + minutesEditor(d);
  const x = m.data, t = Reader.cite;
  const sorted = items => [...items].sort((a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0));
  const sec = (title, items, row) => items.length ? `<div class="sec"><h3>${title}<em>${items.length}</em></h3>${sorted(items).map(i => row(i).replace('<div class="mi">', `<div class="mi${i.important ? " imp" : ""}">`)).join("")}</div>` : "";
  html += '<div class="mins"><div class="revision-bar"><button class="btn sec sm" id="revisionHistory">版本历史</button>' +
    (d.minutes_stale ? '<span>文字稿已变更，当前纪要基于旧稿</span>' + (hasKey ? '<button class="btn sec sm" data-gen>按最新稿生成</button>' : '') : '') + '</div>';
  if (hasKey) {
    const draft = minutesFeedback.get(d.id) || "";
    html += `<details class="min-feedback" ${draft ? "open" : ""}><summary>指出问题，重新生成</summary>
      <label for="minFeedback">希望修正什么？</label>
      <textarea class="inp" id="minFeedback" rows="3" placeholder="例如：预算只讨论过，请从决定移到待解决的问题。">${esc(draft)}</textarea>
      <button class="btn pri sm" id="minRevise" ${draft.trim() ? "" : "disabled"}>按反馈重新生成</button></details>`;
  }
  const summary = document.createElement("div");
  summary.innerHTML = d.summary_html ?? esc(x.summary);
  const firstTitle = summary.querySelector(":scope > h3:first-child");
  const heading = firstTitle || document.createElement("h3");
  if (!firstTitle) heading.textContent = isV ? "内容摘要" : "会议结论";
  heading.className = "summary-title";
  const title = summary.textContent.trim() || x.headline ? heading.outerHTML : "";
  firstTitle?.remove();
  html += title + `${x.headline ? `<div class="headline">${esc(x.headline)}</div>` : ""}<div class="sum">${summary.innerHTML}</div>` +
    (isV ? "" : Insights.findings(d)) +
    sec("决定", x.decisions || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) + Reader.todos(d) +
    meetingMapHtml(d) +
    sec("要点", x.key_points || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) +
    sec("金句", x.quotes || [], i => `<div class="mi">${t(i.start_sec)}<p class="quote">“${esc(i.text)}”</p></div>`) +
    sec("待解决的问题", x.issues || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) +
    sec("议题", x.topics || [], i => `<div class="mi">${t(i.start_sec)}<p><b>${esc(i.title)}</b>　${esc(i.summary)}</p></div>`) +
    `<div class="mins-foot"><button class="btn sec sm" id="exportBtn2">导出纪要 ▾</button><button class="btn gh sm" id="minEdit">编辑</button><span class="src-note">由 ${esc(m.provider ? m.provider + " · " : "")}${esc(MODEL_NAME[m.model] || m.model)} 生成 · ${usageLine(m.usage, m.cost ?? m.cost_usd, m.currency || "$")} · ${esc((m.created||d.created).replace("T", " ").slice(0, 16))}${
      d.usage ? `<br>这场会议的 AI 用量合计：${d.usage.calls} 次调用 · ${costText(d.usage.cost) || fmtTok(d.usage.input + d.usage.cache_read + d.usage.cache_write + d.usage.output) + " tokens"}` : ""}</span>
      ${hasKey ? `<button class="btn gh sm" data-gen>重新生成</button>` : ""}</div></div>`;
  return html;
}
const CHAT_SUGGEST = ["还有哪些事没定下来？", "每个人分别要做什么？", "帮我写一封会后跟进邮件", "有哪些风险或分歧需要注意？"];
const chatPending = {};
function linkTimes(html) {
  return html.replace(/\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g, (m, a, b, c) => {
    const sec = c != null ? (+a) * 3600 + (+b) * 60 + (+c) : (+a) * 60 + (+b);
    return `<span class="mono tlink" data-t="${sec}" title="点一下回听">${m.slice(1, -1)}</span>`;
  });
}
function chatBody(d) {
  const turns = d.chat || [], pend = chatPending[d.id];
  if (!hasAI()) return `<div class="card state-card"><h3>还不能问</h3><p>在设置里添加一个 AI 模型，就能针对这场会议继续提问。</p><div class="acts"><button class="btn pri" data-go-settings>去设置</button></div></div>`;
  let html = `<div class="chat">`;
  if (!turns.length && !pend) html += `<div class="chat-empty"><p>针对这场会议继续问。整场文字稿${d.minutes ? "和纪要" : ""}已经在模型的缓存里，追问只为新问题付全价。</p>
      <div class="sugg">${CHAT_SUGGEST.map(q => `<button class="btn sec sm" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div></div>`;
  html += turns.map(t => `<div class="cq">${esc(t.q)}</div><div class="ca"><div class="mdv">${linkTimes(renderMd(t.a))}</div>
      <div class="cfoot">${esc(MODEL_NAME[t.model] || t.model)} · ${usageLine(t.usage, t.cost, t.currency)}</div></div>`).join("");
  if (pend) html += `<div class="cq">${esc(pend)}</div><div class="ca"><div class="thinking"><span class="pd run"></span>正在读会议记录…</div></div>`;
  html += `</div><div class="chat-box"><textarea class="inp" id="chatInp" rows="2" placeholder="问这场会议的任何事，Enter 发送，Shift+Enter 换行" ${pend ? "disabled" : ""}></textarea>
    <div class="chat-acts"><button class="btn pri" id="chatSend" ${pend ? "disabled" : ""}>发送</button>${turns.length ? `<button class="btn gh sm" id="chatClear">清空对话</button>` : ""}</div></div>`;
  return html;
}
async function sendChat(id, q) {
  q = (q || "").trim(); if (!q || chatPending[id]) return;
  chatPending[id] = q;
  if ($("#chatInp")) $("#chatInp").value = "";
  if (S.detail?.id === id) { renderDetail(); $("#detail").scrollTop = $("#detail").scrollHeight; }
  try {
    const r = await api(`/api/meetings/${encodeURIComponent(id)}/chat`, {method: "POST", body: {question: q}});
    if (S.detail?.id === id) { S.detail.chat = [...(S.detail.chat || []), r.turn]; S.detail.usage = r.usage; }
  } catch { if (S.detail?.id === id) setTimeout(() => { const i = $("#chatInp"); if (i) i.value = q; }); }
  finally {
    delete chatPending[id];
    if (S.detail?.id === id && S.tab === "chat") { renderDetail(); $("#detail").scrollTop = $("#detail").scrollHeight; $("#chatInp")?.focus(); }
  }
}
let sourceLookup = null;
const sourceCache = new WeakMap();
function diagramHtml(dg, paragraphs) {
  const clean = text => String(text || "").replace(/\s+/g, "").toLowerCase();
  const sources = paragraphs.map(p => [p.text, p.zh].map(clean));
  function node(label, evidence, style, path) {
    const quote = clean(evidence?.quote);
    const matches = [];
    if (quote.length >= 2) sources.forEach((texts, i) => {
      if (texts.some(text => text.includes(quote))) matches.push(i);
    });
    const timed = matches.filter(i => Math.floor(paragraphs[i].start) === evidence?.start_sec);
    const k = timed.length === 1 ? timed[0] : matches.length === 1 ? matches[0] : -1;
    if (k < 0) return `<button class="${style}" data-source-path="${JSON.stringify(path)}" title="用当前 AI 模型定位原话">${esc(label)}</button>`;
    return `<button class="${style}" data-paragraph="${k}" title="查看 ${clock(paragraphs[k].start)} 的原话">${esc(label)}</button>`;
  }
  const rows = dg.branches.map((b, j) => {
    const chain = b.kind === "chain";
    const items = b.items.map((s, i) => node(s, b.item_evidence?.[i], "map-point", [j, i]));
    return `<div class="map-route"><div class="map-topic">${node(b.label, b.evidence, "map-branch", [j])}<small>${chain ? "递进" : "并列"} · ${items.length}</small></div><div class="map-points ${chain ? "sequential" : ""}">${items.join("")}</div></div>`;
  });
  return `<div class="dg map-flow">${node(dg.root, dg.evidence, "map-subject", [])}${rows.join("")}</div><div class="source-status" role="status"></div>`;
}
const MIN_SECS = [["decisions", "决定", "text"], ["todos", "待办", "task"], ["issues", "待解决的问题", "text"], ["key_points", "要点", "text"], ["quotes", "金句", "text"]];
function minutesEditor(d) {
  const x = S.minEdit.data, isV = d.kind === "video";
  const secs = MIN_SECS.filter(([k]) => isV ? ["key_points", "quotes"].includes(k) : !["key_points", "quotes"].includes(k));
  return `<div class="mins med">
    <label class="field"><span>一句话结论</span><input class="inp" data-f="headline" value="${esc(x.headline || "")}"></label>
    <label class="field"><span>摘要（支持 ### 小标题、空行分段、Markdown 表格和 **重点**）</span><textarea class="inp" rows="8" data-f="summary">${esc(x.summary || "")}</textarea></label>
    ${secs.map(([k, name, f]) => `<div class="sec"><h3>${name}</h3>${(x[k] || []).map((it, i) => `<div class="med-row" data-k="${k}" data-i="${i}">
        <button class="imp-t ${it.important ? "on" : ""}" data-imp title="标为最关键">★</button>
        <textarea class="inp" rows="1" data-v="${f}">${esc(it[f] || "")}</textarea>
        ${k === "todos" ? `<input class="inp" data-v="owner" placeholder="负责人" value="${esc(it.owner || "")}"><input class="inp" data-v="due" placeholder="截止" value="${esc(it.due || "")}">` : ""}
        <button class="btn gh sm" data-del title="删除这条">×</button></div>`).join("")}
      <button class="btn gh sm" data-add="${k}">＋ 加一条</button></div>`).join("")}
    <div class="mins-foot"><button class="btn pri" id="medSave">保存</button><button class="btn gh" id="medCancel">取消</button>
      <span class="src-note">保存后导出的 Markdown、Word、长图都会用改过的内容；重新生成纪要会覆盖这些修改</span></div></div>`;
}
function bindMinutesEditor(d) {
  const x = S.minEdit.data;
  const fit = el => { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; };
  $$(".med textarea").forEach(fit);
  $$(".med [data-f]").forEach(el => el.oninput = () => { x[el.dataset.f] = el.value; if (el.tagName === "TEXTAREA") fit(el); });
  $$(".med-row").forEach(row => {
    const it = x[row.dataset.k][+row.dataset.i];
    row.querySelectorAll("[data-v]").forEach(el => el.oninput = () => { it[el.dataset.v] = el.value; if (el.tagName === "TEXTAREA") fit(el); });
    row.querySelector("[data-imp]").onclick = e => { it.important = !it.important; e.currentTarget.classList.toggle("on", it.important); };
    row.querySelector("[data-del]").onclick = () => { x[row.dataset.k].splice(+row.dataset.i, 1); renderDetail(); };
  });
  $$(".med [data-add]").forEach(b => b.onclick = () => {
    const k = b.dataset.add, f = MIN_SECS.find(s => s[0] === k)[2];
    (x[k] ||= []).push({[f]: "", start_sec: 0, important: false, ...(k === "todos" ? {owner: "", due: ""} : {})});
    renderDetail(); $$(`.med-row[data-k="${k}"] textarea`).at(-1)?.focus();
  });
  $("#medCancel").onclick = () => { S.minEdit = null; renderDetail(); };
  $("#medSave").onclick = async () => {
    MIN_SECS.forEach(([k, , f]) => { if (x[k]) x[k] = x[k].filter(it => (it[f] || "").trim()); });
    const updated = await api(`/api/meetings/${encodeURIComponent(d.id)}/minutes`, {method: "PUT", body: {data: x, revision:S.minEdit.revision}});
    if (S.selected !== d.id || S.minEdit?.data !== x) return;
    S.detail = updated;
    S.minEdit = null; renderDetail(); toast("纪要已保存");
  };
}
function voiceprintChoices() {
  return `<option value="">${S.vp.length ? "选择已有声纹" : "暂无已存声纹"}</option>` + S.vp.map(v => `<option value="${esc(v.name)}">${esc([v.name,v.organization,...(v.groups||[])].filter(Boolean).join(" · "))}</option>`).join("");
}
function tabBody(d) {
  if (S.tab === "tasks") return '<div class="mins">'+(Reader.todos(d)||"暂无待办")+'</div>';
  if (S.tab === "minutes") {
    return Reader.archiveBody(d) || '<skill-picker purpose="纪要"></skill-picker>' + minutesBody(d);
  }
  if (S.tab === "chat") return '<skill-picker purpose="问答"></skill-picker>' + chatBody(d);
  if (S.tab === "marks") {
    const ms = d.marks || [];
    const add = `<div class="flash-add"><input class="inp" id="flashAdd" placeholder="补一条闪念：想到的问题、要补充的…（记在${playing != null || !vplayer.paused ? "现在播放的位置" : "会议结尾"}）"><button class="btn sec sm" id="flashAddGo">记下</button></div>`;
    if (!ms.length) return add + `<div class="card state-card"><h3>还没有重点</h3><p>录音时按 Ctrl M 标记、在下方输入框记闪念；或在文字稿里点段落右边的 ☆。</p></div>`;
    const sug = ms.filter(m => m.status !== "on").length;
    return add + (sug ? `<div class="tip">琥珀色是我按“决定 / 待办 / 问题”这类说法挑出来的，可能不准：有用就采纳，没用就忽略。</div>` : "") +
      ms.map(m => `<div class="krow" data-id="${m.id}"><span class="mono" data-play title="播放">${clock(m.start)}</span>
        <span>${m.status === "on" ? `<span class="st ${m.kind === "闪念" ? "flash" : "mine"}">${m.kind === "手动" ? "我标的" : m.kind === "闪念" ? "💡 闪念" : m.kind}</span>` : `<span class="st need">建议 · ${esc(m.kind)}</span>`}</span>
        <p>${esc(m.text)}</p>
        <span class="acts">${m.status === "on" ? `<button class="btn gh sm" data-k="remove">取消</button>` :
          `<button class="btn pri sm" data-k="accept">采纳</button><button class="btn gh sm" data-k="dismiss">忽略</button>`}</span></div>`).join("");
  }
  if (S.tab === "raw") return `<div class="md-bar"><div class="seg" id="mdMode">
      <button data-md="view" aria-pressed="${!S.mdSource}">排版</button><button data-md="src" aria-pressed="${!!S.mdSource}">源码</button></div></div>` +
    (S.mdSource ? `<pre class="md">${mdHighlight(d.markdown)}</pre>` : `<div class="mdv">${renderMd(d.markdown)}</div>`);
  if (S.tab === "people") return Insights.header(d) + d.people.map((p, i) => `<div class="prow">${avatar(p.label, i)}
      <div><span class="nm">${esc(p.label)}</span> ${p.known ? `<span class="st ok">已存声纹</span>` : p.pending ? `<span class="st need">待命名</span>` : ""}</div>
      <span class="mono">${p.minutes} 分钟 · ${Math.round(p.share * 100)}%</span>
      <div class="vp-name"><select class="inp vp-choice" aria-label="选择已有声纹">${voiceprintChoices()}</select><input class="inp" placeholder="也可输入新名字" data-person="${i}"></div>
      <button class="btn sec sm" data-rename="${i}">改名</button></div>` + Insights.speaker(d,p,i)).join("") +
    `<div class="hint" style="margin-top:12px">改成同一个名字，会把两个人合并成一个。改名后会存进声纹库。</div>`;
  let html = "";
  if (d.naming.length) {
    html += `<div class="card needcard" id="needCard"><h3>有 ${d.naming.length} 个人我还不认识</h3>
      <div class="one">试听后选择已有声纹，或输入新名字并保存。</div>
      ${d.naming.map(n => `<div class="nrow" data-spk="${esc(n.spk)}">${avatar(n.label, n.p)}
        <span class="who">${esc(n.label)}<span class="mono">${n.minutes} 分钟</span></span>
        <span class="q" title="${esc(n.sample_text)}">“${esc(n.sample_text)}”</span>
        <div class="vp-name"><select class="inp vp-choice" aria-label="选择已有声纹">${voiceprintChoices()}</select><input class="inp" placeholder="也可输入新名字"></div>
        <span class="acts"><button class="btn sec sm" data-act="listen">试听</button><button class="btn pri sm" data-act="save">保存</button><button class="btn gh sm" data-act="skip">跳过</button></span></div>`).join("")}
    </div>`;
  }
  html += d.foreign ? '<skill-picker purpose="翻译"></skill-picker>' : '<skill-picker purpose="校对"></skill-picker>';
  const hasZh = d.paragraphs.some(p => p.zh);
  if (hasZh || (d.foreign && hasAI())) html += `<div class="pr-bar">${hasZh ? `<span>${d.translated?.missing ? `还有 ${d.translated.missing} 句没翻译` : d.ai?.status === "running" ? esc(d.ai.stage || "翻译中") + "…" : "已翻译成中文"}</span><span class="grow"></span>
      <div class="seg" id="trSeg"><button data-tr="both" aria-pressed="${S.trView === "both"}">双语</button><button data-tr="src" aria-pressed="${S.trView === "src"}">原文</button><button data-tr="zh" aria-pressed="${S.trView === "zh"}">中文</button></div>` :
      `<span>这是${LANG_NAME[d.language] || "外语"}内容</span><span class="grow"></span>${d.ai?.status === "running" ? `<span class="pd run"></span><span>${esc(d.ai.stage || "")}</span>` : `<button class="btn sec sm" data-translate>翻译成中文</button>`}`}
      ${hasZh && d.translated?.missing && d.ai?.status !== "running" ? `<button class="btn gh sm" data-translate>补全翻译</button>` : ""}</div>`;
  const pr = d.foreign ? null : d.proofread;
  const hasEdits = d.paragraphs.some(p => p.edited);
  const original = (pr || hasEdits) && S.showOrig;
  const proofJob = d.ai?.task === "proofread" && ["running", "error"].includes(d.ai.status);
  if (proofJob) html += `<div class="pr-bar">${proofreadStatus(d.ai)}</div>`;
  if (pr || hasEdits) html += `<div class="pr-bar"><span>${pr ? `最近一次校对改了 ${pr.changed} 句` : "已保存人工修改"}</span><span class="grow"></span>
      <div class="seg" id="origSeg"><button data-o="0" aria-pressed="${!S.showOrig}">校对后</button><button data-o="1" aria-pressed="${!!S.showOrig}">识别原文</button><button data-reconstruct>重构</button></div>
      ${pr ? '<button class="btn gh sm" id="prRevert">撤销 AI 校对</button>' : ""}
      ${hasAI() && d.ai?.status !== "running" ? `<button class="btn gh sm" data-proof>全文校对</button>${d.correction_examples ? '<button class="btn sec sm" data-proof="similar" title="参考本场人工修改，仅检查其他句子中的相关用词">按我的修改校对同类词</button>' : ""}` : ""}</div>`;
  else if (d.foreign || proofJob) { /* 上面已显示任务栏 */ }
  else if (hasAI() && d.ai?.status !== "running") html += `<div class="pr-bar"><span>识别有错字？让 AI 结合上下文改一遍，原文会保留</span><span class="grow"></span><button class="btn sec sm" data-proof>AI 校对</button></div>`;
  else if (d.ai?.status === "running") html += `<div class="pr-bar"><span class="pd run"></span><span>${esc(d.ai.stage || "AI 处理中")}…</span><span class="grow"></span></div>`;
  const chs = d.chapters || [];
  let ci = 0;
  html += `<div class="rd-bar">${pr || hasEdits ? "" : '<button class="btn sec sm" data-reconstruct>重构</button>'}<button class="tgl" id="followBtn" aria-pressed="${S.follow}" title="播放时标出正在讲的那句，并自动滚动">跟读</button>
    <button class="tgl" id="hiBtn" aria-pressed="${S.hi}" title="在重点段落内标出时间、数字、术语和决定">重点词</button>
    <span class="hint">${d.video ? "点任意一段，视频跳过去" : "点任意一段播放"}${S.follow ? "；正在讲的那句会标出来" : ""}</span></div>`;
  const subsOf = p => (d.subs || []).map((x, i) => [i, x]).filter(([, x]) => x[0] >= p.start - 0.01 && x[1] <= p.end + 0.01);
  const spans = (list, f) => list.map(([i, x]) => `<span class="s" data-si="${i}">${f(x)}</span>`).join("");
  html += `<div class="read">${d.paragraphs.map((p, k) => {
    let head = "";
    while (ci < chs.length && chs[ci].start <= p.start + 1) {
      const chapter = chs[ci++];
      head += `<button class="chap-head" data-t="${chapter.start}"><span>${esc(chapter.label)}</span><span class="mono">${clock(chapter.start)}</span></button>`;
    }
    const person = d.people[p.p], mk = markOf(d, p), on = mk && mk.status === "on";
    const highlight = text => hl(text, !!mk);
    const shown = original ? p.orig : p.text;
    const ss = S.follow && !original ? subsOf(p) : [];
    const zh = hasZh && S.trView !== "src" && p.zh ? `<p class="zh">${ss.length ? spans(ss, x => highlight(x[3] || "")) : highlight(p.zh)}</p>` : "";
    const src = hasZh && S.trView === "zh" && p.zh ? "" : null;
    return head + `<div class="trow ${on ? "keyp" : mk ? "sugp" : ""}" tabindex="0" data-k="${k}">
      <span class="tm">${clock(p.start)}</span>
      <div><div class="hd">${avatar(person.label, p.p, "s")}<span class="nm">${esc(person.label)}</span>${!original && (p.edited || p.fixed) ? `<span class="proof-label">${p.edited ? "人工修改" : "已校对"}</span>` : ""}
        ${!original ? `<button class="btn gh sm" data-edit-transcript="${k}">编辑文字</button>` : ""}</div>
        ${src === "" ? "" : `<p title="${p.fixed ? `识别原文：${esc(p.orig)}` : "双击修改文字"}">${ss.length ? spans(ss, x => highlight(x[2]) + (/[a-z0-9.,?!]$/i.test(x[2]) ? " " : "")) : highlight(shown)}</p>`}${zh}</div>
      <button class="star ${on ? "on" : ""}" data-star="${k}" title="${on ? "取消重点" : "标为重点"}">${on ? "★" : "☆"}</button></div>`;
  }).join("")}</div>`;
  return html;
}
function renderMd(md) {
  if (!window.marked) return `<pre class="md">${esc(md)}</pre>`;
  // 文字稿里不该出现 HTML：原样转义显示，避免被当成标签执行
  const r = new marked.Renderer();
  r.html = t => esc(typeof t === "string" ? t : t.text);
  return marked.parse(md || "", {gfm: true, renderer: r});
}
function mdHighlight(md) {
  return esc(md).split("\n").map(l => l.startsWith("#") ? `<span class="h">${l}</span>` : l.replace(/\*\*(.+?)\*\*/g, '<span class="b">**$1**</span>')).join("\n");
}
function bindDetail() {
  const d = S.detail, id = d.id;
  Insights.bind(d);
  $$("[data-open]").forEach(b => b.onclick = () => api(`/api/meetings/${encodeURIComponent(id)}/open`, {method: "POST", body: {what: b.dataset.open}}));
  $("#copyAll") && ($("#copyAll").onclick = () => copyText(d.plain).then(() => toast("已复制全文")));
  $("#delMeeting") && ($("#delMeeting").onclick = async () => {
    if (!await ask(`删除「${d.title}」？`, "将永久删除录音、文字稿、纪要和本场问答，以及所有包含这场会议的跨会议问答记录。", "永久删除")) return;
    await api(`/api/meetings/${encodeURIComponent(id)}`, {method: "DELETE"});
    toast(`已删除「${d.title}」`); S.selected = null; S.detail = null; renderDetail(); loadMeetings();
  });
  $("#goLive") && ($("#goLive").onclick = () => go("rec"));
  if (d.kind==="meeting" && !d.archive && d.status!=="recording" && S.minEdit?.id!==id) {
    const button=document.createElement("button");
    button.className="btn sec sm";button.id="archiveMeeting";
    button.textContent=d.archived?"移回列表":"归档会议";
    $("#dTitle").closest(".ttl").after(button);
    button.onclick=async()=>{
      button.disabled=true;
      try {
        await api("/api/meetings/"+encodeURIComponent(id)+"/archive",d.archived?{method:"DELETE"}:{method:"POST",body:{local:true}});
        if(S.selected===id)await loadDetail(id,true);
        await loadMeetings();
        toast(d.archived?"已移回列表":"已移入「已归档」");
      }finally{button.disabled=false}
    };
  }
  $("#reprocess") && ($("#reprocess").onclick = async () => { await api(`/api/meetings/${encodeURIComponent(id)}/process`, {method: "POST"}); toast(d.video_url && !d.video ? "重新开始下载" : "已重新加入整理队列"); });
  $$("[data-go-settings]").forEach(b => b.onclick = () => { go("settings"); selectSettingsPanel(b.dataset.goSettings || "providers"); });
  $("#exportBtn") && ($("#exportBtn").onclick = e => openExport(e.currentTarget, id));
  $("#openSrc") && ($("#openSrc").onclick = () => window.open(d.video_url, "_blank"));
  $("#listShow") && ($("#listShow").onclick = () => setListHide(false));
  $("#favBtn") && ($("#favBtn").onclick = async () => {
    S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/favorite`, {method: "POST", body: {on: !d.favorite}});
    toast(S.detail.favorite ? "已收藏，单独存放在 data\\favorites，清理时不会动" : "已取消收藏"); renderDetail(); loadMeetings();
  });
  $("#vshow") && ($("#vshow").onclick = () => { S.vhide = false; localStorage.removeItem("vhide"); syncVideo(); renderDetail(); });
  const t = $("#dTitle");
  t.onclick = () => {
    const inp = document.createElement("input"); inp.className = "h1"; inp.value = d.title; inp.maxLength = 60;
    t.replaceWith(inp); inp.focus(); inp.select();
    const commit = async ok => {
      inp.onblur = null;
      if (ok && inp.value.trim() && inp.value.trim() !== d.title) {
        await api(`/api/meetings/${encodeURIComponent(id)}/rename`, {method: "POST", body: {title: inp.value.trim()}}).catch(() => {});
        toast("已改名"); await loadDetail(id); loadMeetings();
      } else renderDetail();
    };
    inp.onkeydown = e => { if (e.key === "Enter") commit(true); if (e.key === "Escape") commit(false); };
    inp.onblur = () => commit(true);
  };
  if (d.status !== "done") return;
  const setInfo = async body => { S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/info`, {method: "POST", body}); renderDetail(); loadMeetings(); };
  $$("[data-untag]").forEach(b => b.onclick = e => { e.stopPropagation(); setInfo({tags: d.tags.filter(t => t !== b.dataset.untag)}); });
  $$(".dinfo [data-tag]").forEach(b => b.onclick = () => { $("#search").value = b.dataset.tag; loadMeetings(); renderDetail(); });
  $("#addTag").onclick = e => {
    const inp = document.createElement("input"); inp.className = "tag-inp"; inp.placeholder = "标签，回车添加"; inp.maxLength = 12;
    e.currentTarget.replaceWith(inp); inp.focus();
    inp.onkeydown = ev => {
      if (ev.key === "Enter" && inp.value.trim()) setInfo({tags: [...(d.tags || []), inp.value.trim()]});
      if (ev.key === "Escape") renderDetail();
    };
    inp.onblur = () => inp.value.trim() ? setInfo({tags: [...(d.tags || []), inp.value.trim()]}) : renderDetail();
  };
  $("#titleBack") && ($("#titleBack").onclick = async () => {
    S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/title/revert`, {method: "POST"});
    toast(`改回了「${S.detail.title}」`); renderDetail(); loadMeetings();
  });
  $$("[data-ch]").forEach(b => b.onclick = () => {
    const c = d.chapters[+b.dataset.ch], k = d.paragraphs.findIndex(p => c.start < p.end);
    play(c.start, c.start + 60, k);
    if (S.tab === "read") $(`.read .trow[data-k="${k}"]`)?.scrollIntoView({block: "center", behavior: "smooth"});
  });
  $$(".chap-head, .tlink").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const at = +b.dataset.t, k = d.paragraphs.findIndex(p => at < p.end);
    play(at, at + 30, k);
  });
  $$("[data-q]").forEach(b => b.onclick = () => sendChat(id, b.dataset.q));
  if ($("#chatInp")) {
    $("#chatInp").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(id, e.target.value); } };
    $("#chatSend").onclick = () => sendChat(id, $("#chatInp").value);
  }
  $("#chatClear") && ($("#chatClear").onclick = async () => {
    if (!await ask("清空这场会议的问答？", "之前问过的问题和回答都会删掉。", "清空")) return;
    await api(`/api/meetings/${encodeURIComponent(id)}/chat`, {method: "DELETE"}); S.detail.chat = []; renderDetail();
  });
  $$("[data-tab]").forEach(b => b.onclick = () => {
    sourceLookup?.abort();
    S.tab = b.dataset.tab; renderDetail();
    const box = $("#detail"), top = $(".dtabs")?.offsetTop || 0;
    if (S.tab === "chat") { box.scrollTop = box.scrollHeight; $("#chatInp")?.focus(); }
    else if (box.scrollTop > top) box.scrollTop = top;
  });
  $$("#mdMode [data-md]").forEach(b => b.onclick = () => { S.mdSource = b.dataset.md === "src"; renderDetail(); });
  bindMeetingSeek(d);
  $("#mediaToggle").onclick = toggleMeetingPlayback;
  const markAct = async body => {
    S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/marks`, {method: "POST", body});
    renderDetail();
  };
  $("#followBtn") && ($("#followBtn").onclick = () => { S.follow = !S.follow; localStorage.setItem("follow", S.follow ? "1" : "0"); syncFollowBtn(); renderDetail(); });
  $("#hiBtn") && ($("#hiBtn").onclick = () => { S.hi = !S.hi; localStorage.setItem("hi", S.hi ? "1" : "0"); renderDetail(); });
  $$("#trSeg [data-tr]").forEach(b => b.onclick = () => { S.trView = b.dataset.tr; localStorage.setItem("trView", S.trView); renderDetail(); });
  $$("[data-translate]").forEach(b => b.onclick = async () => {
    await api(`/api/meetings/${encodeURIComponent(id)}/translate`, {method: "POST"});
    S.detail.ai = {status: "running", stage: "翻译成中文"}; renderDetail();
  });
  $$("#origSeg [data-o]").forEach(b => b.onclick = () => { S.showOrig = b.dataset.o === "1"; renderDetail(); });
  const rebuild = $("[data-reconstruct]");
  if (rebuild) rebuild.onclick = () => openReconstruction(d);
  $("#prRevert") && ($("#prRevert").onclick = async () => {
    if (!await ask("撤销 AI 校对？", "AI 修改的句子将恢复为识别原文，人工修改过的句子会保留。", "撤销")) return;
    const detail = await api(`/api/meetings/${encodeURIComponent(id)}/proofread/revert`, {method: "POST"});
    if (S.selected === id) { S.detail = detail; renderDetail(); }
    toast("已撤销 AI 校对");
  });
  $$("[data-proof]").forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      const query = b.dataset.proof === "similar" ? "?similar_words=true" : "";
      await api(`/api/meetings/${encodeURIComponent(id)}/proofread${query}`, {method: "POST"});
      if (S.selected === id) await loadDetail(id, true);
    } finally { b.disabled = false; }
  });
  $$("[data-proof-retry]").forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await api(`/api/meetings/${encodeURIComponent(id)}/proofread?retry_run=${encodeURIComponent(b.dataset.proofRetry)}`, {method: "POST"}); if (S.selected === id) await loadDetail(id, true); }
    finally { b.disabled = false; }
  });
  const generateMinutes = async (button, feedback = "") => {
    button.disabled = true;
    try {
      await api(`/api/meetings/${encodeURIComponent(id)}/minutes`, {method: "POST", body: {feedback}});
      if (S.selected === id) await loadDetail(id, true);
    } finally { button.disabled = false; }
  };
  $$("[data-gen]").forEach(b => b.onclick = () => generateMinutes(b));
  const feedbackInput = $("#minFeedback"), revise = $("#minRevise");
  if (feedbackInput && revise) {
    feedbackInput.oninput = () => {
      minutesFeedback.set(id, feedbackInput.value);
      revise.disabled = !feedbackInput.value.trim();
    };
    revise.onclick = () => generateMinutes(revise, feedbackInput.value.trim());
  }
  $$("[data-go-settings]").forEach(b => b.onclick = () => { go("settings"); selectSettingsPanel(b.dataset.goSettings || "providers"); });
  $("#exportBtn2") && ($("#exportBtn2").onclick = e => openExport(e.currentTarget, id));
  $("#minEdit") && ($("#minEdit").onclick = () => { S.minEdit = {id, revision:d.minutes_revision, data: JSON.parse(JSON.stringify(d.minutes.data))}; renderDetail(); });
  if ($(".med")) bindMinutesEditor(d);
  $("#revisionHistory")?.addEventListener("click", () => openRevisionHistory(d));
  function focusParagraph(k) {
    const row = $(`.read .trow[data-k="${k}"]`);
    if (row) {
      $(".read .evidence-row")?.classList.remove("evidence-row");
      row.classList.add("evidence-row");
      row.focus({preventScroll: true});
      row.scrollIntoView({block: "center", behavior: reduce ? "instant" : "smooth"});
    }
  }
  $$(".dg button").forEach(button => button.onclick = async () => {
    sourceLookup?.abort();
    let k = button.dataset.paragraph;
    if (k == null) {
      const controller = new AbortController();
      sourceLookup = controller;
      const status = $(".source-status"), path = button.dataset.sourcePath;
      const cached = sourceCache.get(d) || new Map();
      sourceCache.set(d, cached);
      try {
        if (!cached.has(path)) {
          status.innerHTML = `正在按「${esc(button.textContent)}」的含义定位原话… <button class="btn gh sm">取消</button>`;
          status.querySelector("button").onclick = () => { controller.abort(); status.textContent = ""; };
          const hit = await api(`/api/meetings/${encodeURIComponent(id)}/diagram-source`, {
            method: "POST", signal: controller.signal, body: {path: JSON.parse(path), label: button.textContent}
          });
          if (controller.signal.aborted || !button.isConnected) return;
          if (!hit) { status.textContent = "文字稿中未找到支持这个节点的原话。"; return; }
          const p = d.paragraphs[hit.paragraph];
          if (!hit.quote || ![p?.text, p?.zh].some(v => v?.includes(hit.quote))) {
            status.textContent = "当前文字稿和定位结果不一致，请刷新后重试。"; return;
          }
          cached.set(path, hit.paragraph);
        }
        k = cached.get(path);
      } catch (err) {
        if (!controller.signal.aborted) status.textContent = err.message || "语义定位失败，点击节点重试。";
        return;
      } finally { if (sourceLookup === controller) sourceLookup = null; }
    }
    Reader.remember();
    S.tab = "read"; renderDetail();
    focusParagraph(k);
  });
  $$(".mins [data-t]").forEach(b => b.onclick = () => {
    Reader.evidence(+b.dataset.t);
  });
  $$("[data-mk]").forEach(b => b.onclick = () => {
    const m = d.marks.find(x => x.id === +b.dataset.mk); if (!m) return;
    const k = d.paragraphs.findIndex(p => m.start < p.end);
    play(m.start, Math.max(m.end, m.start + 15), k);
    $(`.read .trow[data-k="${k}"]`)?.scrollIntoView({block: "center", behavior: "smooth"});
  });
  if ($("#flashAdd")) {
    const go3 = async () => {
      const text = $("#flashAdd").value.trim(); if (!text) return;
      const at = !vplayer.paused ? v2a(vplayer.currentTime) : !player.paused ? playFrom + player.currentTime : (d.duration || 0);
      await markAct({action: "add", kind: "闪念", start: at, end: at + 1, text}); toast("记下了");
    };
    $("#flashAdd").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) go3(); };
    $("#flashAddGo").onclick = go3;
  }
  $$(".krow").forEach(row => {
    const m = d.marks.find(x => x.id === +row.dataset.id);
    row.querySelector("[data-play]").onclick = () => play(m.start, Math.max(m.end, m.start + 15), -1);
    row.querySelectorAll("[data-k]").forEach(b => b.onclick = () => markAct({action: b.dataset.k, id: m.id}));
  });
  $$("[data-star]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const p = d.paragraphs[+b.dataset.star], mk = markOf(d, p);
    if (mk && mk.status === "on") markAct({action: "remove", id: mk.id});
    else if (mk) markAct({action: "accept", id: mk.id});
    else markAct({action: "add", start: p.start, end: p.end, text: p.text.slice(0, 120)}).then(() => toast("已标为重点"));
  });
  $$("[data-edit-transcript]").forEach(button => {
    const edit = e => {
      e.stopPropagation();
      stopPlay();
      editTranscript(id, d, d.paragraphs[+button.dataset.editTranscript]);
    };
    button.onclick = edit;
    const paragraph = button.closest(".trow").querySelector("p:not(.zh)");
    if (paragraph) paragraph.ondblclick = edit;
  });
  $$(".read .trow").forEach(row => {
    const k = +row.dataset.k, p = d.paragraphs[k];
    const fn = () => d.video ? play(p.start, p.end, k) : playing === k ? stopPlay() : play(p.start, p.end, k);
    const nm = row.querySelector(".nm");
    nm.title = "点一下改成别人说的";
    nm.onclick = e => { e.stopPropagation(); openSpeakerMenu(e.currentTarget, p); };
    row.onclick = () => { if(getSelection().isCollapsed)fn(); }; row.onkeydown = e => { if (e.key === "Enter" && e.target===row) fn(); };
  });
  // 起名字
  $$(".nrow").forEach(row => {
    const spk = row.dataset.spk, n = d.naming.find(x => x.spk === spk), inp = row.querySelector("input");
    row.querySelector(".vp-choice")?.addEventListener("change", e => { if (e.target.value) inp.value = e.target.value; });
    const save = async skip => {
      const name = inp.value.trim();
      if (!skip && !name) { inp.focus(); return; }
      row.querySelectorAll("button,input").forEach(el => { el.disabled = true; });
      row.classList.add("gone");
      const body = skip ? {skip: [spk]} : {names: {[spk]: name}};
      const merged = !skip && d.people.some(p => p.label === name);
      try {
        S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/speakers`, {method: "POST", body});
        if (!skip) toast(merged ? `已和「${name}」合并，并记住了声音` : `已记住 ${name}，以后会自动认出`);
        setTimeout(() => { renderDetail(); $(".nrow input")?.focus(); loadVoiceprints(true); loadMeetings(); }, 300);
      } catch {
        row.classList.remove("gone");
        row.querySelectorAll("button,input").forEach(el => { el.disabled = false; });
      }
    };
    row.querySelector('[data-act="listen"]').onclick = () => n.sample && play(n.sample[0] / 1000, Math.min(n.sample[1] / 1000, n.sample[0] / 1000 + 15), -1, {sample: true});
    row.querySelector('[data-act="save"]').onclick = () => save(false);
    row.querySelector('[data-act="skip"]').onclick = () => save(true);
    inp.onkeydown = e => { if (e.key === "Enter") save(false); };
  });
  // 发言人页签：改名
  $$("[data-rename]").forEach(b => {
    const i = +b.dataset.rename, inp = $(`input[data-person="${i}"]`);
    inp.closest(".prow")?.querySelector(".vp-choice")?.addEventListener("change", e => { if (e.target.value) inp.value = e.target.value; });
    const go2 = async () => {
      const name = inp.value.trim(); if (!name) { inp.focus(); return; }
      const names = Object.fromEntries(d.people[i].spks.map(s => [s, name]));
      S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/speakers`, {method: "POST", body: {names}});
      toast(`已改成 ${name}`); renderDetail(); loadVoiceprints(true); loadMeetings();
    };
    b.onclick = go2; inp.onkeydown = e => { if (e.key === "Enter") go2(); };
  });
}
function openMenu(anchor, html, bind) {
  const menu = $("#spkMenu");
  menu.innerHTML = html;
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = Math.min(r.left, innerWidth - menu.offsetWidth - 12) + "px";
  menu.style.top = Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 12) + "px";
  bind(menu);
  setTimeout(() => window.addEventListener("mousedown", outside, true));
}
function openExport(anchor, id) {
  const d = S.detail;
  if (d?.id !== id || !d.minutes) return;
  const selected = $$("#dbody [data-keep]:checked").map(el => el.dataset.keep);
  const excerpts = d.archive_choices?.filter(x => selected.includes(x.key)) || [];
  const labels = {headline:"会议结论",summary:"摘要",findings:"有价值的发现",decisions:"决定",todos:"待办",issues:"待解决的问题",key_points:"要点",
    topics:"议题",quotes:"金句",diagram:"结构图",chapters:"分段",terms:"词频清单"};
  const options = {title:"标题",info:"日期、时长、标签和来源",people:"发言人和负责人",times:"时间戳",credit:"生成模型与署名"};
  const dlg = document.createElement("dialog");
  dlg.className = "idea-dialog export-scope";
  dlg.setAttribute("aria-label","导出范围");
  dlg.innerHTML = `<h2>导出范围</h2>
    <div class="seg" id="exportSource"></div>
    <div class="scope-head"><b>正文</b><button class="btn gh sm" id="scopeAll">全选</button></div>
    <div class="scope-grid" id="scopeContent"></div>
    <b>附加信息</b><div class="scope-grid" id="scopeOptions"></div>
    <label>导出方式<select class="inp" id="exportKind">
      <option value="md">保存 Markdown 文件</option><option value="md_text">复制 Markdown 文本</option>
      <option value="image">保存长图（PNG）</option><option value="copy_image">复制成图片</option>
    </select></label>
    <p role="alert" hidden></p><footer><button class="btn gh" id="scopeClose">取消</button><button class="btn pri" id="scopeSave">导出</button></footer>`;
  document.body.append(dlg);
  const save = $("#scopeSave",dlg), all = $("#scopeAll",dlg), content = $("#scopeContent",dlg), error = $("p",dlg);
  const choice = (key, label, checked) => `<label><input type="checkbox" value="${key}" ${checked ? "checked" : ""}>${label}</label>`;
  const names = {minutes:"当前纪要"};
  if (d.archive?.selected.length) names.archive = "已归档标注";
  if (excerpts.length) names.selection = "当前勾选";
  let source = excerpts.length ? "selection" : d.archive ? "archive" : "minutes";
  const buttons = $("#exportSource",dlg);
  buttons.hidden = Object.keys(names).length < 2;
  buttons.innerHTML = Object.entries(names).map(([key,name])=>`<button data-src="${key}">${name}</button>`).join("");
  function update() {
    const count = $$("input:checked",content).length;
    all.textContent = count === $$("input",content).length ? "清空" : "全选";
    save.disabled = !count;
  }
  function draw() {
    $$("button",buttons).forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.src === source)));
    const picked = source === "archive" ? d.archive.selected : excerpts;
    content.innerHTML = Object.entries(labels).map(([key,label])=>{
      const value = source === "minutes" ? d.minutes.data[key] : picked.filter(x=>x.kind === key);
      if (key === "terms" && source === "minutes" && d.paragraphs?.length) return choice(key,label,false);
      if (!value || Array.isArray(value) && !value.length) return "";
      const count = Array.isArray(value) ? " · "+value.length : "";
      return choice(key,label+count,source!=="minutes" || ["headline","summary","decisions","todos"].includes(key));
    }).join("");
    $("#scopeOptions",dlg).innerHTML = Object.entries(options).map(([key,label])=>choice(key,label,key==="title")).join("");
    if (!$("input:checked",content) && $("input",content)) $("input",content).checked=true;
    update();
  }
  buttons.onclick = e=>{ if(e.target.dataset.src) {source=e.target.dataset.src; draw()} };
  content.onchange = update;
  all.onclick = () => {
    const checked = all.textContent === "全选";
    $$("input",content).forEach(el=>el.checked=checked);update();
  };
  $("#scopeClose",dlg).onclick = ()=>dlg.close();
  dlg.onclose = ()=>{dlg.remove();anchor.focus()};
  save.onclick = async () => {
    const kind = $("#exportKind",dlg).value;
    const sections = $$("input:checked",dlg).map(el=>el.value);
    const scope = {source,sections,revision:d.minutes_revision,archived_at:d.archive?.archived_at,selected};
    error.hidden = true;
    $$("input,select,button",dlg).forEach(el=>el.disabled=true);
    save.textContent="导出中…";
    dlg.oncancel=e=>e.preventDefault();
    try {
      const r = await api(`/api/meetings/${encodeURIComponent(id)}/export`, {method:"POST",body:{kind,scope}});
      dlg.close();
      if (kind === "md_text") { await copyText(r.text); toast("已复制 Markdown"); }
      else if (kind === "copy_image") toast("图片已复制，可以直接粘贴");
      else toast(`已保存：${r.path.split(/[\\/]/).pop()}`);
    } catch(err) {
      error.textContent=err.message; error.hidden=false;
      dlg.oncancel=null; save.textContent="导出";
      $$("input,select,button",dlg).forEach(el=>el.disabled=false);
    }
  };
  draw(); dlg.showModal();
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
}

/* 确认弹窗（桌面窗口里浏览器自带的 confirm() 不会弹出，所以自己做） */
function ask(title, text, yes = "删除") {
  return new Promise(resolve => {
    const sc = $("#askScrim");
    $("#askTitle").textContent = title; $("#askText").textContent = text; $("#askYes").textContent = yes;
    sc.classList.add("on"); $("#askNo").focus();
    const key = e => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    const done = v => {
      sc.classList.remove("on");
      sc.onclick = $("#askYes").onclick = $("#askNo").onclick = null;
      window.removeEventListener("keydown", key, true);
      resolve(v);
    };
    window.addEventListener("keydown", key, true);
    $("#askYes").onclick = () => done(true);
    $("#askNo").onclick = () => done(false);
    sc.onclick = e => { if (e.target === sc) done(false); };
  });
}

/* 改某段话的发言人 */
function openSpeakerMenu(anchor, para) {
  const d = S.detail, menu = $("#spkMenu"), cur = d.people[para.p].label;
  menu.innerHTML = `<div class="mt">这段话是谁说的</div>` +
    d.people.map((p, i) => `<button data-label="${esc(p.label)}" ${p.label === cur ? 'aria-current="true"' : ""}>${avatar(p.label, i, "s")}${esc(p.label)}${p.label === cur ? "（当前）" : ""}</button>`).join("") +
    `<input class="inp" list="vpNames" placeholder="其他人，填名字后回车">`;
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = Math.min(r.left, innerWidth - menu.offsetWidth - 12) + "px";
  menu.style.top = Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 12) + "px";
  let picked = false;
  const pick = async label => {
    closeMenu();
    if (picked || !label || label === cur) return;
    picked = true;
    S.detail = await api(`/api/meetings/${encodeURIComponent(d.id)}/reassign`, {method: "POST", body: {start: para.start, end: para.end, label}});
    toast(`已改成 ${label} 说的`); renderDetail(); loadMeetings();
  };
  menu.querySelectorAll("button").forEach(b => b.onclick = () => pick(b.dataset.label));
  const inp = menu.querySelector("input");
  // 选择 datalist 中已有声纹时浏览器只触发 change，不会触发 Enter。
  // 两条路径都提交同一份 reassign 请求，避免看起来选中了名字但实际没有保存。
  inp.onchange = () => pick(inp.value.trim());
  inp.onkeydown = e => { if (e.key === "Enter") pick(inp.value.trim()); if (e.key === "Escape") closeMenu(); };
  setTimeout(() => window.addEventListener("mousedown", outside, true));
}
function outside(e) { if (!$("#spkMenu").contains(e.target)) closeMenu(); }
function closeMenu() { $("#spkMenu").hidden = true; window.removeEventListener("mousedown", outside, true); }

/* 播放 */
const player = $("#player");
let playing = null, playFrom = 0, sampleEnd = null;
function bindMeetingSeek(d) {
  const strip = $("#strip"), preview = $(".seek-preview"), cursor = $(".seek-cursor");
  const duration = +strip.getAttribute("aria-valuemax");
  const parts = timelineParts(d, duration);
  const clamp = t => Math.max(0, Math.min(duration, t));
  const timeAt = e => {
    const box = strip.getBoundingClientRect();
    return clamp((e.clientX - box.left) / box.width * duration);
  };
  function previewAt(t) {
    const part = parts.find(p => p.start <= t && t < p.end);
    preview.textContent = [clock(t), part?.label].filter(Boolean).join(" · ");
    preview.hidden = cursor.hidden = false;
    const width = strip.clientWidth, hint = preview.offsetWidth;
    preview.style.left = Math.max(0, Math.min(width - hint, width * t / duration - hint / 2)) + "px";
    cursor.style.left = t / duration * 100 + "%";
  }
  function hide() { preview.hidden = cursor.hidden = true; }
  function seek(t) {
    const at = Math.min(clamp(t), Math.max(0, duration - 0.05));
    play(at, at + 60, d.paragraphs.findIndex(p => at < p.end));
  }
  strip.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    strip.setPointerCapture(e.pointerId);
    previewAt(timeAt(e));
  };
  strip.onpointermove = e => { if (e.isPrimary) previewAt(timeAt(e)); };
  strip.onpointerleave = e => { if (!strip.hasPointerCapture(e.pointerId)) hide(); };
  strip.onpointerup = e => {
    if (!strip.hasPointerCapture(e.pointerId)) return;
    strip.releasePointerCapture(e.pointerId);
    hide();
    seek(timeAt(e));
  };
  strip.onpointercancel = hide;
  strip.onkeydown = e => {
    const now = Number(strip.getAttribute("aria-valuenow"));
    const at = {ArrowLeft: now - 5, ArrowRight: now + 5, Home: 0, End: duration}[e.key];
    if (at === undefined) return;
    e.preventDefault();
    seek(at);
  };
}

function positionPlayhead(t) {
  const strip = $("#strip");
  if (!strip) return;
  const D = +strip.getAttribute("aria-valuemax");
  const at = Math.max(0, Math.min(t, D));
  strip.setAttribute("aria-valuenow", at.toFixed(2));
  strip.setAttribute("aria-valuetext", clock(at));
  Reader.position(at);
  $("#playhead").style.left = Math.min(100, at / D * 100) + "%";
}
function meetingMedia() {
  if (!S.detail || S.detail.id !== S.selected) return null;
  const media = S.detail.video ? vplayer : player;
  return media.dataset.mid === S.selected ? media : null;
}
function syncPlaybackControl() {
  const button = $("#mediaToggle");
  if (!button) return;
  const media = meetingMedia();
  const active = media && !media.ended && !media.error;
  const t = active ? (media === vplayer ? v2a(media.currentTime) : playFrom + media.currentTime) : 0;
  Reader.playButton(button,active && !media.paused);
  const head = $("#playhead");
  if (head) {
    head.hidden = !(active && (t > 0 || !media.paused));
    positionPlayhead(t);
  }
}
function playbackError(error) {
  if (error.name !== "AbortError") toast("播放失败", true);
}
function toggleMeetingPlayback() {
  const media = meetingMedia();
  if (media && !media.paused) media.pause();
  else if (media && !media.ended && !media.error && !(media === vplayer && S.vhide)) {
    media.play().catch(playbackError);
  } else {
    const t = media === vplayer && !media.ended ? v2a(media.currentTime) : 0;
    play(t, t + 120, S.detail.paragraphs.findIndex(p => p.end > t));
  }
}
function a2v(t) {        // 文字的时间 → 视频的时间（录屏暂停过时按锚点换算）
  const m = S.detail?.vmap || []; if (!m.length) return t;
  let [a, v] = m[0]; for (const x of m) if (x[0] <= t) [a, v] = x; return v + (t - a);
}
function v2a(t) {
  const m = S.detail?.vmap || []; if (!m.length) return t;
  let [a, v] = m[0]; for (const x of m) if (x[1] <= t) [a, v] = x; return a + (t - v);
}
function play(start, end, k, options = {}) {
  lastFollow = -1;
  sampleEnd = options.sample ? end : null;
  if (!options.sample && !S.detail?.video) end = start + 120;
  if (S.detail?.video && S.detail.id === S.selected) {
    playing = k; playFrom = 0;
    player.pause();
    if (S.vhide) { S.vhide = false; localStorage.removeItem("vhide"); syncVideo(); }
    vplayer.currentTime = a2v(start); vplayer.play().catch(() => {});
    return;
  }
  playing = k; playFrom = start;
  notePlaying = null;
  player.dataset.mid = S.selected;
  player.src = `/api/meetings/${encodeURIComponent(S.selected)}/clip?start=${start.toFixed(2)}&end=${end.toFixed(2)}`;
  player.play().catch(playbackError);
  $$(".read .trow").forEach(r => r.classList.toggle("playing", +r.dataset.k === k));
  const ph = $("#playhead"); if (ph) ph.hidden = false;
}
function stopPlay() {
  sampleEnd = null;
  player.pause(); playing = null;
  delete player.dataset.mid;
  if (!vplayer.paused) vplayer.pause();
  $$(".read .trow").forEach(r => r.classList.remove("playing"));
  const ph = $("#playhead"); if (ph) ph.hidden = true;
}
player.ontimeupdate = () => {
  if (meetingMedia() !== player) return;
  const t = playFrom + player.currentTime;
  positionPlayhead(t);
  followAt(t, !player.paused);
};
player.onended = () => {           // 接续音频分片，独立于文字跟读开关
  if (meetingMedia() !== player) return;
  if (sampleEnd !== null) { stopPlay(); return; }
  const d = S.detail, next = playFrom + (player.duration || 0);
  if (player.duration > 0 && d && next < (d.duration || 0) - 0.5) play(next, next + 120, -1);
  else stopPlay();
};
let lastFollow = -1, followScroll = 0;
function followAt(t, playing) {
  const d = S.detail; if (!d?.subs) return;
  const i = subAt(t);
  if (i === lastFollow) return;
  lastFollow = i;
  $$(".read .s.now").forEach(x => x.classList.remove("now"));
  if (!S.follow || i < 0) return;
  const els = $$(`.read .s[data-si="${i}"]`);
  els.forEach(x => x.classList.add("now"));
  const box = $("#detail"), el = els[0];
  if (playing && el && sampleEnd === null && Date.now() - followScroll > 800) {
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 90 || r.bottom > b.bottom - 60) { followScroll = Date.now(); el.scrollIntoView({block: "center", behavior: "smooth"}); }
  }
}

/* ---------------- 日历 ---------------- */
const MODE_NAME = {offline: "线下会议", online: "线上会议", screen: "录屏会议"};
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const HOUR_H = 48;
let calWeek = null, calSel = null, calRequest = 0;
function weekStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
async function loadCal() {
  const request = ++calRequest;
  if (!calWeek) calWeek = weekStart(new Date());
  const end = new Date(calWeek); end.setDate(end.getDate() + 7);
  const [events, tasks] = await Promise.all([
    api(`/api/calendar?start=${isoLocal(calWeek)}&end=${isoLocal(end)}`),
    api("/api/reader/tasks")
  ]);
  if (request !== calRequest || S.page !== "cal") return;
  S.cal = events;
  CalendarTasks.load(tasks);
  renderCal();
}
function renderCal() {
  const days = [...Array(7)].map((_, i) => { const d = new Date(calWeek); d.setDate(d.getDate() + i); return d; });
  const today = new Date().toDateString();
  $("#calTitle").textContent = `${days[0].getMonth() + 1} 月 ${days[0].getDate()} 日 – ${days[6].getMonth() + 1} 月 ${days[6].getDate()} 日`;
  $("#calDays").innerHTML = `<span></span>` + days.map(d => `<div class="${d.toDateString() === today ? "today" : ""}">周${WEEK[d.getDay()]}<b>${d.getDate()}</b></div>`).join("");
  const hours = CalendarTasks.hours(days, S.cal);
  let html = `<div class="cal-hours">${hours.map((h,i) => `<div style="top:${i * HOUR_H}px">${pad(h)}:00</div>`).join("")}</div>`;
  days.forEach((d, i) => {
    const key = isoLocal(d).slice(0, 10);
    const evs = CalendarTasks.layout(S.cal, key);
    html += `<div class="cal-col ${d.toDateString() === today ? "today" : ""}" data-day="${key}">` + evs.map(e => {
      const {top, hgt, lane, width} = e;
      const done = (e.recorded || []).length;
      return `<button class="cal-ev ${e.mode} ${done ? "done" : ""} ${calSel === e.id ? "sel" : ""}" data-eid="${esc(e.id)}" title="${esc(e.title)} · ${e.start.slice(11,16)}–${e.end.slice(11,16)}" style="top:${top}px;height:${hgt}px;left:calc(${lane*width}% + 2px);width:calc(${width}% - 4px)">
        <b>${esc(e.title)}</b><span>${e.start.slice(11, 16)}–${e.end.slice(11, 16)}${done ? " · 已录" : ""}</span></button>`;
    }).join("") + `</div>`;
  });
  const now = new Date();
  if (hours.includes(now.getHours()) && days.some(d => d.toDateString() === now.toDateString())) {
    const i = days.findIndex(d => d.toDateString() === now.toDateString());
    html += `<div class="cal-now" style="top:${CalendarTasks.position(now)}px;left:calc(56px + (100% - 56px) / 7 * ${i});width:calc((100% - 56px) / 7)"></div>`;
  }
  const grid = $("#calGrid"); grid.innerHTML = html;
  grid.style.height = hours.length * HOUR_H + "px";
  if (!grid.dataset.scrolled) { $("#calScroll").scrollTop = hours.indexOf(8) * HOUR_H; grid.dataset.scrolled = 1; }
  $$("#calGrid .cal-col").forEach(col => col.onclick = e => {
    if (e.target.closest(".cal-ev")) return;
    editEvent(null, CalendarTasks.slot(col, e.clientY));
  });
  $$("#calGrid .cal-ev").forEach(b => b.onclick = () => {
    if (b.dataset.eid.startsWith("task:")) CalendarTasks.edit(b.dataset.eid);
    else editEvent(S.cal.find(e => e.id === b.dataset.eid));
  });
  CalendarTasks.bindGrid();
  if (!calSel) renderCalSide();
}
function renderCalSide() {
  const up = S.cal.filter(e => e.end >= isoLocal(new Date())).slice(0, 6);
  $("#calSide").innerHTML = `<div class="h4">本周会议</div>` + (up.length ? up.map(e => `<button class="up-row" data-eid="${e.id}">
      <span class="mono">${dayLabel(e.start)} ${e.start.slice(11, 16)}</span><span class="t">${esc(e.title)}</span><span class="hint">${MODE_NAME[e.mode]}</span></button>`).join("")
    : `<div class="hint">暂无即将开始的会议</div>`);
  $$("#calSide [data-eid]").forEach(b => b.onclick = () => editEvent(S.cal.find(e => e.id === b.dataset.eid)));
  CalendarTasks.list();
}
function editEvent(e, start) {
  const s = e ? new Date(e.start) : start || (() => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); return d; })();
  const en = e ? new Date(e.end) : new Date(s.getTime() + 3600000);
  calSel = e?.id || "new"; if (S.cal) renderCal();
  const ev = e || {mode: "offline", language: "", translate: true, remind: 5};
  const langs = ["", "zh", "mixed", "en", "ja", "ko", "yue"];
  const near = e && Math.abs(new Date(e.start) - new Date()) < 3 * 3600000;
  $("#calSide").innerHTML = `<div class="h4">${e ? "日程" : "安排会议"}</div>
    <label class="field"><span>会议名称</span><input class="inp" id="ceTitle" value="${esc(ev.title || "")}" placeholder="例如：产品周会" maxlength="60"></label>
    <div class="row2"><label class="field"><span>日期</span><input class="inp mono" id="ceDate" type="date" value="${isoLocal(s).slice(0, 10)}"></label>
      <label class="field"><span>参会人数</span><input class="inp mono" id="ceNum" type="number" min="1" max="20" value="${ev.num_speakers || ""}" placeholder="—"></label></div>
    <div class="row2"><label class="field"><span>开始</span><input class="inp mono" id="ceStart" type="time" value="${isoLocal(s).slice(11)}"></label>
      <label class="field"><span>结束</span><input class="inp mono" id="ceEnd" type="time" value="${isoLocal(en).slice(11)}"></label></div>
    <div class="field"><span>怎么录</span><div class="seg" id="ceMode">${Object.entries(MODE_NAME).map(([k, v]) => `<button data-m="${k}" aria-pressed="${k === ev.mode}">${v.replace("会议", "")}</button>`).join("")}</div></div>
    <div class="field"><span>语言</span><div class="seg" id="ceLang">${langs.map(l => `<button data-l="${l}" aria-pressed="${l === (ev.language || "")}">${l ? LANG_NAME[l] : "跟设置走"}</button>`).join("")}</div>
      <label class="tr-row"><input type="checkbox" id="ceTr" ${ev.translate !== false ? "checked" : ""}> 外语时实时翻译成中文</label></div>
    <label class="field"><span>提前提醒</span><select class="inp" id="ceRemind">${[0, 5, 10, 15, 30].map(m => `<option value="${m}" ${m === (ev.remind ?? 5) ? "selected" : ""}>${m ? `提前 ${m} 分钟` : "开始时"}</option>`).join("")}</select></label>
    <label class="field"><span>地点 / 会议链接（选填）</span><input class="inp" id="ceLoc" value="${esc(ev.location || "")}" placeholder="会议室，或腾讯会议、飞书链接"></label>
    <label class="field"><span>备注（选填）</span><textarea class="inp" id="ceNote" rows="3" placeholder="议程、要讨论的事">${esc(ev.note || "")}</textarea></label>
    ${(e?.recorded || []).length ? `<div class="field"><span>录下来的</span>${e.recorded.map(m => `<button class="up-row" data-mid="${esc(m.id)}"><span class="t">${esc(m.title)}</span><span class="go">打开 →</span></button>`).join("")}</div>` : ""}
    <div class="acts">${near ? `<button class="btn rd" id="ceRec">开始录</button>` : ""}<button class="btn pri" id="ceSave">保存</button><span class="grow"></span>
      ${e ? `<button class="btn gh" id="ceDel">删除</button>` : ""}<button class="btn gh" id="ceClose">取消</button></div>`;
  const pick = (sel, attr) => $$(`${sel} button`).forEach(b => b.onclick = () => $$(`${sel} button`).forEach(x => x.setAttribute("aria-pressed", x === b)));
  const attendees = Briefing.picker(ev.attendees || []);
  pick("#ceMode"); pick("#ceLang");
  const body = () => ({title: $("#ceTitle").value, start: `${$("#ceDate").value}T${$("#ceStart").value}`, end: `${$("#ceDate").value}T${$("#ceEnd").value}`,
    num_speakers: $("#ceNum").value, mode: $("#ceMode [aria-pressed=true]").dataset.m, language: $("#ceLang [aria-pressed=true]").dataset.l,
    translate: $("#ceTr").checked, remind: +$("#ceRemind").value, location: $("#ceLoc").value, note: $("#ceNote").value, attendees});
  const save = async () => {
    if (!$("#ceTitle").value.trim()) { $("#ceTitle").focus(); return null; }
    const r = e ? await api(`/api/calendar/${e.id}`, {method: "PUT", body: body()}) : await api("/api/calendar", {method: "POST", body: body()});
    return r;
  };
  $("#ceSave").onclick = async () => { const r = await save(); if (!r) return; toast(e ? "已保存" : `已安排「${r.title}」`); calSel = null; calWeek = weekStart(new Date(r.start)); loadCal(); };
  $("#ceClose").onclick = () => { calSel = null; renderCal(); };
  $("#ceDel") && ($("#ceDel").onclick = async () => {
    if (!await ask(`删除日程「${e.title}」？`, "已经录下来的会议不会删。")) return;
    await api(`/api/calendar/${e.id}`, {method: "DELETE"}); calSel = null; loadCal();
  });
  $("#ceRec") && ($("#ceRec").onclick = async () => { const r = await save(); if (r) { calSel = null; startFromEvent(r); } });
  $$("#calSide [data-mid]").forEach(b => b.onclick = () => { go("meet"); S.selected = b.dataset.mid; loadDetail(b.dataset.mid); });
  if (!e) $("#ceTitle").focus();
}
$("#calPrev").onclick = () => { calWeek.setDate(calWeek.getDate() - 7); calSel = null; loadCal(); };
$("#calNext").onclick = () => { calWeek.setDate(calWeek.getDate() + 7); calSel = null; loadCal(); };
$("#calToday").onclick = () => { calWeek = weekStart(new Date()); calSel = null; loadCal(); };
$("#calNew").onclick = () => editEvent(null);
function showEventBanner(e) {
  const b = $("#evBanner");
  const mins = Math.round((new Date(e.start) - new Date()) / 60000);
  b.innerHTML = `<span class="pd need"></span><div><b>${esc(e.title)}</b><span>${mins > 0 ? `${mins} 分钟后开始` : "现在开始"} · ${MODE_NAME[e.mode]}${e.location ? ` · ${esc(e.location)}` : ""}</span></div>
    <button class="btn rd sm" id="evGo">${S.state.recording ? "看看" : "开始录"}</button><button class="btn gh sm" id="evLater">知道了</button>`;
  b.hidden = false;
  $("#evGo").onclick = () => { b.hidden = true; S.state.recording ? go("rec") : startFromEvent(e); };
  $("#evLater").onclick = () => { b.hidden = true; };
}

/* ---------------- 视频 ---------------- */
const vplayer = $("#vplayer");
for (const media of [player, vplayer]) {
  for (const event of ["play", "pause", "ended", "error", "loadedmetadata"]) {
    media.addEventListener(event, syncPlaybackControl);
  }
}
const LANG_NAME = {zh: "中文", mixed: "中英混合", en: "英文", ja: "日语", ko: "韩语", yue: "粤语", auto: "自动判断"};
S.trView = localStorage.getItem("trView") || "both";
let trTimer;
function trReloadSoon(id) { clearTimeout(trTimer); trTimer = setTimeout(() => { if (S.selected === id) loadDetail(id, true); }, 1500); }
S.vhide = localStorage.getItem("vhide") === "1";
function syncVideo() {
  const d = S.detail, dock = $("#vdock");
  const want = d && d.video && d.status === "done" && (S.page === "meet" || S.page === "video") && !S.vhide;
  $("#vsplit").hidden = !want;
  if (!want) { if (!vplayer.paused) vplayer.pause(); dock.hidden = true; return; }
  dock.hidden = false;
  dock.style.width = (localStorage.getItem("vw") || Math.round($(".dwrap").clientWidth * (S.listHide ? 0.5 : 0.42))) + "px";
  if (vplayer.dataset.mid !== d.id) {
    vplayer.dataset.mid = d.id;
    vplayer.src = `/api/meetings/${encodeURIComponent(d.id)}/video`;
    $("#vsSrc").textContent = ""; $("#vsZh").textContent = ""; $("#vsMeta").textContent = "点时间点、分段或任意一段文字，视频会跳到那里";
  }
}
function subAt(t) {
  const subs = S.detail?.subs || [];
  let lo = 0, hi = subs.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (subs[mid][0] <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best >= 0 && t <= subs[best][1] + 1.5 ? best : -1;
}
let lastSub = -2, lastPara = -2;
vplayer.ontimeupdate = () => {
  if (meetingMedia() !== vplayer) return;
  const d = S.detail; if (!d?.subs) return;
  const t = v2a(vplayer.currentTime), i = subAt(t);
  if (sampleEnd !== null && t >= sampleEnd) { stopPlay(); return; }
  if (i !== lastSub) {
    lastSub = i;
    const x = i >= 0 ? d.subs[i] : null;
    $("#vsSrc").textContent = x ? x[2] : "";
    $("#vsZh").textContent = x && x[3] && x[3] !== x[2] ? x[3] : "";
    $("#vsMeta").textContent = x ? clock(x[0]) : "";
  }
  const ph = $("#playhead"), D = d.duration;
  if (ph && D) { ph.hidden = false; positionPlayhead(t); }
  const k = d.paragraphs.findIndex(p => t < p.end);
  if (k !== lastPara) {
    lastPara = k;
    $$(".read .trow").forEach(r => r.classList.toggle("playing", +r.dataset.k === k));
  }
  followAt(t, !vplayer.paused);
};
function syncFollowBtn() { $("#vfollow").setAttribute("aria-pressed", S.follow); }
$("#vfollow").onclick = () => { S.follow = !S.follow; localStorage.setItem("follow", S.follow ? "1" : "0"); syncFollowBtn(); renderDetail(); };
syncFollowBtn();
$("#vmini").onclick = () => { S.vhide = true; localStorage.setItem("vhide", "1"); syncVideo(); renderDetail(); };
(() => {          // 拖动中间的分隔条调整视频宽度
  const bar = $("#vsplit");
  bar.onmousedown = e => {
    e.preventDefault();
    const wrap = $(".dwrap").getBoundingClientRect(), dock = $("#vdock");
    document.body.classList.add("resizing");
    const move = ev => {
      const w = Math.max(280, Math.min(wrap.width - 420, ev.clientX - wrap.left));
      dock.style.width = w + "px";
    };
    const up = () => {
      document.body.classList.remove("resizing");
      localStorage.setItem("vw", parseInt(dock.style.width));
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  bar.ondblclick = () => { localStorage.removeItem("vw"); syncVideo(); };
})();

/* ---------------- 想法 ---------------- */
let noteTag = "", notePlaying = null;
function renderNoteLive() {
  const on = !!S.state.note;
  const live = $("#noteLive"); if (!live) return;
  live.hidden = !on;
  const b = $("#noteBtn");
  b.className = on ? "btn pri" : "btn rd";
  b.innerHTML = on ? `<span class="sq" style="background:var(--bg)"></span>说完了` : `<span class="dot" style="background:#fff"></span>说一句<span class="kbd">${esc((S.state.hotkey?.label || "").replaceAll("+", " "))}</span>`;
  const hk = S.state.hotkey;
  $("#notesSub").textContent = hk?.ok === false ? "录音快捷键已被其他程序占用" : "";
}
async function toggleNote() {
  const mic = $("#fMic")?.value;
  await api("/api/notes/toggle", {method: "POST", body: mic ? {mic: +mic} : {}});
}
$("#noteBtn").onclick = toggleNote;
$("#noteStop").onclick = toggleNote;
let noteSearchTimer;
$("#noteSearch").addEventListener("input", () => { clearTimeout(noteSearchTimer); noteSearchTimer = setTimeout(loadNotes, 250); });
const NOTE_STATUS = {recording: "录音中", queued: "排队转文字", transcribing: "转文字中", tagging: "AI 整理中", empty: "没听清", error: "出错了"};
async function loadNotes() {
  const all = await api("/api/notes");
  const tags = [...new Set(all.flatMap(n => [n.kind, ...(n.tags || [])]).filter(Boolean))].slice(0, 16);
  $("#noteTags").innerHTML = (tags.length ? [`<button data-tag="" aria-pressed="${!noteTag}">全部</button>`] : [])
    .concat(tags.map(t => `<button data-tag="${esc(t)}" aria-pressed="${t === noteTag}">${esc(t)}</button>`)).join("");
  $$("#noteTags [data-tag]").forEach(b => b.onclick = () => { noteTag = b.dataset.tag; loadNotes(); });
  const q = $("#noteSearch").value.trim();
  const items = await api(`/api/notes?q=${encodeURIComponent(q)}&tag=${encodeURIComponent(noteTag)}`);
  if (!items.length) {
    $("#noteList").innerHTML = `<div class="card state-card"><h3>${q || noteTag ? "没有找到" : "还没有想法"}</h3><p>${q || noteTag ? "换个词试试。" : `按 ${esc(S.state.hotkey?.label || "Ctrl+Alt+Space")} 或点「说一句」，说完再按一次。`}</p></div>`;
    return;
  }
  let html = "", last = "";
  items.forEach(n => {
    const g = dayLabel(n.created);
    if (g !== last) { html += `<div class="grp" style="padding-left:0">${g}</div>`; last = g; }
    const busy = NOTE_STATUS[n.status] && n.status !== "empty" && n.status !== "error";
    html += `<div class="note ${notePlaying === n.id ? "playing" : ""}" data-id="${esc(n.id)}"><span class="mono">${hm(n.created)}</span>
      <div><div class="ttl">${busy ? `<span class="pd run"></span>` : ""}<b>${esc(n.title || NOTE_STATUS[n.status] || "")}</b>
        ${n.kind ? `<span class="st ${n.kind === "待办" ? "need" : "mine"}">${esc(n.kind)}</span>` : ""}
        ${(n.tags || []).map(t => `<span class="tg2">#${esc(t)}</span>`).join(" ")}
        ${n.status === "error" || n.status === "empty" ? `<span class="st bad">${NOTE_STATUS[n.status]}</span>` : ""}</div>
        <p title="${n.orig ? `识别原文：${esc(n.orig)}` : "双击修改"}">${esc(n.text || (busy ? NOTE_STATUS[n.status] + "…" : ""))}</p></div>
      <span class="acts">${n.text && !busy ? '<button class="btn sec sm" data-act="explore">发散</button>' : ""}${n.audio ? `<button class="btn gh sm" data-act="play">${notePlaying === n.id ? "停止" : "播放"}</button>` : ""}<button class="btn gh sm" data-act="copy">复制</button>
        ${n.status === "error" || n.status === "empty" ? `<button class="btn gh sm" data-act="retry">重试</button>` : ""}<button class="btn gh sm" data-act="del">删除</button></span></div>`;
  });
  $("#noteList").innerHTML = html;
  $$("#noteList .note").forEach(row => {
    const id = row.dataset.id, n = items.find(x => x.id === id);
    const explore = row.querySelector('[data-act="explore"]');
    if (explore) {
      explore.before(Studio.noteButton("画布", n.text), Studio.noteButton("讨论", n.text));
      explore.onclick = () => startFromNote(n.text, explore);
    }
    const extra=document.createElement("details");
    extra.className="note-more";
    extra.innerHTML='<summary aria-label="更多操作" title="更多操作">···</summary>';
    extra.append(...$$('[data-act="explore"],[data-act="copy"],[data-act="del"]',row));
    row.querySelector(".acts").append(extra);
    row.querySelector('[data-act="play"]') && (row.querySelector('[data-act="play"]').onclick = () => {
      if (notePlaying === id) { player.pause(); notePlaying = null; return loadNotes(); }
      delete player.dataset.mid;
      notePlaying = id; player.src = `/api/notes/${encodeURIComponent(id)}/audio`; player.play(); loadNotes();
    });
    row.querySelector('[data-act="copy"]').onclick = () => copyText(n.text).then(() => toast("已复制"));
    row.querySelector('[data-act="retry"]')?.addEventListener("click", async () => { await api(`/api/notes/${encodeURIComponent(id)}/retry`, {method: "POST"}); loadNotes(); });
    row.querySelector('[data-act="del"]').onclick = async () => {
      if (!await ask("删除这条想法？", n.title || n.text.slice(0, 30))) return;
      await api(`/api/notes/${encodeURIComponent(id)}`, {method: "DELETE"}); toast("已删除"); loadNotes();
    };
    const p = row.querySelector("p");
    p.ondblclick = () => {
      p.contentEditable = "true"; p.focus();
      const done = async save => {
        p.contentEditable = "false"; p.onblur = p.onkeydown = null;
        if (save && p.textContent.trim() !== n.text) { await api(`/api/notes/${encodeURIComponent(id)}`, {method: "POST", body: {text: p.textContent.trim()}}); toast("已修改"); }
        loadNotes();
      };
      p.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); done(true); } if (e.key === "Escape") done(false); };
      p.onblur = () => done(true);
    };
  });
}
player.addEventListener("ended", () => { if (notePlaying) { notePlaying = null; if (S.page === "notes") loadNotes(); } });

/* ---------------- 声纹 & 设置 ---------------- */
async function loadVoiceprints(silent) {
  S.vp = await api("/api/voiceprints");
  profileFaces.clear();
  for (const v of S.vp) {
    if (Number.isInteger(v.face) && v.face >= 0 && v.face < FACE_COUNT) profileFaces.set(v.name, v.face);
  }
  $$("[data-face-name]").forEach(el => {
    el.style.backgroundPosition = facePosition(faceIndex(el.dataset.faceName));
  });
  $("#vpNames").innerHTML = S.vp.map(v => `<option value="${esc(v.name)}">`).join("");
  $$(".vp-choice").forEach(select => {
    const chosen = select.value;
    select.innerHTML = voiceprintChoices();
    select.value = chosen;
  });
  if (silent && S.page !== "voice") return;
  if(S.page==="voice") await People.open();
}
let provEditing = null;
function hasAI() { return !!(S.settings?.providers || []).find(p => p.id === S.settings.active_provider && p.ready); }
function renderAiSettings(cfg) {
  S.settings = cfg;
  const active = cfg.providers.find(p => p.id === cfg.active_provider);
  $("#processingModel").textContent = active?.ready ? "默认模型 · " + active.name + " / " + active.model : "暂无可用的默认模型";
  const list = $("#provList");
  list.innerHTML = cfg.providers.length ? cfg.providers.map(p => `<div class="prov-row ${p.id === cfg.active_provider ? "active" : ""}" data-pid="${esc(p.id)}">
      <button class="radio" aria-pressed="${p.id === cfg.active_provider}" aria-label="默认服务：${esc(p.name)}" title="设为默认服务"></button>
      <span><span class="nm">${esc(p.name)}</span><span class="mono">${esc(p.model || "未选模型")}${p.models?.length > 1 ? ` · ${p.models.length} 个模型` : ""}</span></span>
      ${p.ready ? `<span class="st ok">${esc(p.key_hint)}</span>` : `<span class="st need">${p.key_hint ? "未选模型" : "未填 Key"}</span>`}
      <button class="btn gh sm" data-edit="${esc(p.id)}">编辑</button></div>`).join("")
    : `<div class="prov-empty">还没有模型服务。点下面「添加模型服务」，选一家填上 API Key。</div>`;
  $$("#provList .prov-row").forEach(r => r.onclick = async e => {
    if (e.target.closest("[data-edit]")) return;
    renderAiSettings(await api("/api/settings", {method: "PUT", body: {active_provider: r.dataset.pid}}));
    toast(`改用 ${cfg.providers.find(p => p.id === r.dataset.pid).name}`);
  });
  $$("#provList [data-edit]").forEach(b => b.onclick = () => openProvEdit(b.dataset.edit));
  $$(".ai-toggles .seg").forEach(sg => sg.querySelectorAll("button").forEach(b =>
    b.setAttribute("aria-pressed", (b.dataset.v === "1") === !!cfg[sg.dataset.flag])));
  if (provEditing && !cfg.providers.find(p => p.id === provEditing)) closeProvEdit();
}
$$(".ai-toggles .seg").forEach(sg => sg.querySelectorAll("button").forEach(b => b.onclick = async () => {
  renderAiSettings(await api("/api/settings", {method: "PUT", body: {[sg.dataset.flag]: b.dataset.v === "1"}}));
}));
$("#provAdd").onclick = e => {
  const menu = $("#spkMenu");
  menu.innerHTML = `<div class="mt">添加哪一家</div>` + S.settings.presets.map(p => `<button data-preset="${p.id}">${esc(p.name)}</button>`).join("");
  const r = e.currentTarget.getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = r.left + "px";
  menu.style.top = Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 12) + "px";
  menu.querySelectorAll("[data-preset]").forEach(b => b.onclick = async () => {
    closeMenu();
    const res = await api("/api/providers", {method: "POST", body: {preset: b.dataset.preset}});
    renderAiSettings(res); openProvEdit(res.id);
  });
  setTimeout(() => window.addEventListener("mousedown", outside, true));
};
function closeProvEdit() { provEditing = null; $("#provEdit").hidden = true; }
function openProvEdit(pid) {
  provEditing = pid;
  const p = S.settings.providers.find(x => x.id === pid);
  const preset = S.settings.presets.find(x => x.id === p.preset) || {};
  const box = $("#provEdit");
  const proxyMode = p.proxy === "system" || p.proxy === "none" ? p.proxy : "custom";
  box.innerHTML = `
    <div class="row2"><label class="field"><span>名称</span><input class="inp" id="peName" value="${esc(p.name)}"></label>
      <div class="field"><span>协议</span><input class="inp mono" value="${p.protocol === "anthropic" ? "Claude（Anthropic）" : "OpenAI 兼容"}" disabled></div></div>
    <label class="field"><span>接口地址</span><input class="inp mono" id="peBase" value="${esc(p.base_url || "")}" placeholder="https://…" spellcheck="false">
      ${preset.custom ? `<span class="hint">第三方中转的地址。文字稿和 Key 都会发给这家服务</span>` : ""}</label>
    <div class="field"><span>API Key</span><input class="inp mono" id="peKey" type="password" autocomplete="off" spellcheck="false"
      placeholder="${p.key_hint ? `已保存（${esc(p.key_hint)}），要换就填新的` : "粘贴 API Key"}">
      ${preset.key_url ? `<span class="hint">在 <span class="mono sel">${esc(preset.key_url)}</span> 创建</span>` : ""}</div>
    <div class="field"><span>此服务的模型</span><div id="peCatalog"></div>
      <div class="row-inline"><input class="inp mono" id="peModel" aria-label="模型 ID" list="peModels" placeholder="${esc(preset.model_hint || "输入模型 ID")}" spellcheck="false">
      <button class="btn sec" id="peAddModel">添加模型</button><button class="btn gh" id="peList">获取模型列表</button></div>
      <datalist id="peModels">${(preset.models || []).map(m => `<option value="${esc(m)}">`).join("")}</datalist>
      <select class="inp" id="peRemote" aria-label="从服务返回的模型中添加" hidden></select></div>
    <details class="provider-more"><summary>高级设置 · 网络与费用</summary>
    <div class="field"><span>网络</span><div class="seg" id="peProxy">
      <button data-v="system">走系统代理</button><button data-v="none">直连</button><button data-v="custom">自定义代理</button></div>
      <input class="inp mono" id="peProxyUrl" placeholder="http://127.0.0.1:10809" value="${proxyMode === "custom" ? esc(p.proxy) : ""}" ${proxyMode === "custom" ? "" : "hidden"}>
      <span class="hint">系统代理：${esc(S.settings.system_proxy || "没检测到")}。国外服务一般要走代理，国内服务直连</span></div>
    <div class="field"><span>价格<em class="opt">（选填，用来算花费；每百万 token）</em></span><div class="price-row">
      <label>输入<input class="inp mono" id="pePin" value="${esc(p.price_in ?? "")}" placeholder="${p.price_auto ? "已内置" : "—"}"></label>
      <label>输出<input class="inp mono" id="pePout" value="${esc(p.price_out ?? "")}" placeholder="${p.price_auto ? "已内置" : "—"}"></label>
      <label>缓存命中<input class="inp mono" id="peHit" value="${esc(p.price_hit ?? "")}" placeholder="输入价的 1/10"></label>
      <div class="seg" id="peCur"><button data-c="¥">¥</button><button data-c="$">$</button></div></div>
      <span class="hint">${p.price_auto ? "Claude 官方的价格已经内置，不用填。" : "在服务商的价格页能查到。"}不填也会记录 token 用量，只是不显示金额</span></div>
    </details>
    <div class="acts"><button class="btn pri" id="peSave">保存</button><button class="btn sec" id="peTest">保存并测试</button>
      <span class="grow"></span><button class="btn gh" id="peDel">删除</button><button class="btn gh" id="peClose">收起</button></div>`;
  box.hidden = false;
  const catalog = (p.models || (p.model ? [{id:p.model, name:p.model}] : [])).map(m => ({...m}));
  let defaultModel = p.model || "";
  const modelInput = $("#peModel"), catalogBox = $("#peCatalog");
  const renderCatalog = () => {
    catalogBox.innerHTML = catalog.map((m,i) => `<div class="pe-model-row" data-index="${i}">
      <code>${esc(m.id)}</code><input class="inp" data-alias aria-label="模型 ${esc(m.id)} 的显示名" placeholder="显示名（可选）" value="${m.name === m.id ? "" : esc(m.name)}">
      <button class="btn gh sm" data-default aria-pressed="${m.id === defaultModel}">${m.id === defaultModel ? "✓ 默认" : "设为默认"}</button>
      <button class="btn gh sm" data-remove aria-label="移除模型 ${esc(m.id)}">移除</button></div>`).join("");
  };
  function addModel(id) {
    id = id.trim();
    if (!id) return;
    if (!catalog.some(m => m.id === id)) catalog.push({id, name:id});
    if (!defaultModel) defaultModel = id;
    modelInput.value = ""; renderCatalog();
  }
  catalogBox.oninput = e => {
    if (e.target.hasAttribute("data-alias")) {
      const m = catalog[Number(e.target.closest("[data-index]").dataset.index)];
      m.name = e.target.value.trim() || m.id;
    }
  };
  catalogBox.onclick = e => {
    const button = e.target.closest("button"); if (!button) return;
    const index = Number(button.closest("[data-index]").dataset.index), id = catalog[index].id;
    if (button.hasAttribute("data-default")) defaultModel = id;
    if (button.hasAttribute("data-remove")) {
      catalog.splice(index,1);
      if (id === defaultModel) defaultModel = catalog[0]?.id || "";
    }
    renderCatalog();
  };
  renderCatalog();
  $("#peAddModel").onclick = () => addModel(modelInput.value);
  modelInput.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addModel(modelInput.value); } };
  $("#peRemote").onchange = e => { addModel(e.target.value); e.target.value = ""; };
  const setMode = v => { $$("#peProxy button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === v)); $("#peProxyUrl").hidden = v !== "custom"; };
  setMode(proxyMode);
  const setCur = c => $$("#peCur button").forEach(b => b.setAttribute("aria-pressed", b.dataset.c === c));
  setCur(p.currency || (p.protocol === "anthropic" || ["openai", "openrouter"].includes(p.preset) ? "$" : "¥"));
  $$("#peCur button").forEach(b => b.onclick = () => setCur(b.dataset.c));
  $$("#peProxy button").forEach(b => b.onclick = () => setMode(b.dataset.v));
  const form = () => {
    if (modelInput.value.trim()) addModel(modelInput.value);
    const mode = $("#peProxy [aria-pressed=true]").dataset.v;
    const body = {name: $("#peName").value, base_url: $("#peBase").value, model: defaultModel, models:catalog,
                  proxy: mode === "custom" ? $("#peProxyUrl").value.trim() : mode,
                  price_in: $("#pePin").value.trim(), price_out: $("#pePout").value.trim(), price_hit: $("#peHit").value.trim(),
                  currency: $("#peCur [aria-pressed=true]").dataset.c};
    if ($("#peKey").value.trim()) body.api_key = $("#peKey").value.trim();
    return body;
  };
  const save = async () => renderAiSettings(await api(`/api/providers/${encodeURIComponent(pid)}`, {method: "PUT", body: form()}));
  $("#peSave").onclick = async () => { await save(); toast("已保存"); openProvEdit(pid); };
  $("#peTest").onclick = async () => {
    const b = $("#peTest"); b.disabled = true; b.textContent = "测试中…";
    try { await save(); const r = await api(`/api/providers/${encodeURIComponent(pid)}/test`, {method: "POST"}); toast(`${r.name} 连接正常（${r.model}）`); }
    catch { /* api() 已提示 */ }
    finally { if ($("#peTest")) { b.disabled = false; b.textContent = "保存并测试"; } }
  };
  $("#peList").onclick = async () => {
    const b = $("#peList"); b.disabled = true; b.textContent = "获取中…";
    try {
      await save();
      const r = await api(`/api/providers/${encodeURIComponent(pid)}/models`, {method: "POST"});
      if (!b.isConnected || provEditing !== pid) return;
      $("#peModels").innerHTML = r.models.map(m => `<option value="${esc(m)}">`).join("");
      const remote = $("#peRemote");
      remote.replaceChildren(new Option("选择模型以添加", ""), ...r.models.map(m => new Option(m,m)));
      remote.hidden = !r.models.length;
      toast(`获取到 ${r.models.length} 个模型`); (r.models.length ? remote : modelInput).focus();
    } catch { /* api() 已提示 */ }
    finally { b.disabled = false; b.textContent = "获取模型列表"; }
  };
  $("#peDel").onclick = async () => {
    if (!await ask(`删除「${p.name}」？`, "这个服务的 API Key 也会一起删掉。")) return;
    renderAiSettings(await api(`/api/providers/${encodeURIComponent(pid)}`, {method: "DELETE"})); closeProvEdit();
  };
  $("#peClose").onclick = closeProvEdit;
}
function renderHotkey() {
  const hk = S.state.hotkey; if (!hk || !$("#hkSeg")) return;
  $("#hkSeg").innerHTML = (hk.choices || []).map(c => `<button data-hk="${esc(c)}" aria-pressed="${c === hk.label}">${esc(c.replaceAll("+", " + "))}</button>`).join("");
  $("#hkHint").textContent = hk.error || (hk.ok ? `现在是 ${hk.label}：在任何窗口按一下开始说，再按一下结束` : "在任何窗口按一下开始说，再按一下结束");
  $$("#hkSeg [data-hk]").forEach(b => b.onclick = async () => {
    const r = await api("/api/hotkey", {method: "PUT", body: {label: b.dataset.hk}});
    S.state.hotkey = {...S.state.hotkey, ...r}; renderHotkey(); renderNoteLive();
    toast(r.error || `快捷键改成了 ${r.label}`, !!r.error && !r.ok);
  });
}
function renderMobile(m) {
  $$("#mobSeg [data-v]").forEach(b => b.setAttribute("aria-pressed", (b.dataset.v === "1") === m.enabled));
  $("#mobCard").hidden = !m.enabled;
  if (m.enabled) { $("#mobQr").src = m.qr; $("#mobUrl").textContent = m.url; }
}
$$("#mobSeg [data-v]").forEach(b => b.onclick = async () => renderMobile(await api("/api/mobile", {method: "PUT", body: {enabled: b.dataset.v === "1"}})));
$("#mobReset").onclick = async () => { renderMobile(await api("/api/mobile/reset", {method: "POST"})); toast("换了新链接，旧二维码作废了"); };
async function loadAgent() {
  const a = await api("/api/agent");
  $("#agCC").textContent = a.claude_code; $("#agJSON").textContent = a.json; $("#agDir").textContent = a.folder;
  $$("[data-copy]").forEach(b => b.onclick = () => copyText($("#" + b.dataset.copy).textContent).then(() => toast("已复制")));
}
let usageDays = 30;
const PURPOSE_NOTE = {"纪要": "生成纪要", "问答": "会后问答", "校对": "AI 校对", "想法": "整理想法"};
async function loadUsage() {
  const u = await api(`/api/usage?days=${usageDays}`), t = u.total;
  $$("#usageSeg [data-d]").forEach(b => b.setAttribute("aria-pressed", +b.dataset.d === usageDays));
  if (!t.calls) { $("#usageBox").innerHTML = `<div class="prov-empty">${usageDays === 0 ? "还没有调用过模型" : "这段时间没有调用过模型"}</div>`; return; }
  const allIn = t.input + t.cache_read + t.cache_write;
  const row = x => `<tr><td>${esc(x.key.includes("|") ? x.key.split("|")[1] : (PURPOSE_NOTE[x.key] || x.key))}${x.key.includes("|") ? `<em>${esc(x.key.split("|")[0])}</em>` : ""}</td>
      <td class="mono">${x.calls}</td><td class="mono">${fmtTok(x.input + x.cache_read + x.cache_write)}</td><td class="mono">${Math.round(x.hit_rate * 100)}%</td>
      <td class="mono">${fmtTok(x.output)}</td><td class="mono">${costText(x.cost) || "—"}</td></tr>`;
  const head = first => `<tr><th>${first}</th><th>次数</th><th>输入</th><th>缓存命中</th><th>输出</th><th>花费</th></tr>`;
  $("#usageBox").innerHTML = `<div class="ustats">
      <div><b class="mono">${t.calls}</b><span>次调用</span></div>
      <div><b class="mono">${fmtTok(allIn)}</b><span>输入 tokens</span></div>
      <div><b class="mono">${Math.round(t.hit_rate * 100)}%</b><span>输入命中缓存</span></div>
      <div><b class="mono">${fmtTok(t.output)}</b><span>输出 tokens</span></div>
      <div><b class="mono">${costText(t.cost) || "—"}</b><span>花费${t.unpriced ? `（${t.unpriced} 次没填价格）` : ""}</span></div></div>
    <table class="utab"><thead>${head("模型")}</thead><tbody>${u.by_model.map(row).join("")}</tbody></table>
    <table class="utab"><thead>${head("用途")}</thead><tbody>${u.by_purpose.map(row).join("")}</tbody></table>
    <details class="urecent"><summary>最近 ${u.recent.length} 次调用</summary>${u.recent.map(r => `<div class="urow"><span class="mono">${esc(r.ts.slice(5, 16).replace("T", " "))}</span>
      <span>${esc(PURPOSE_NOTE[r.purpose] || r.purpose || "其他")}${r.meeting ? ` · ${esc(r.meeting)}` : ""}</span>
      <span class="mono">${fmtTok(r.input_tokens + r.cache_read + r.cache_write)}${r.cache_read ? `（命中 ${fmtTok(r.cache_read)}）` : ""} → ${fmtTok(r.output_tokens)}</span>
      <span class="mono">${r.cost != null ? money(r.cost, r.currency) : "—"}</span></div>`).join("")}</details>`;
}
$$("#usageSeg [data-d]").forEach(b => b.onclick = () => { usageDays = +b.dataset.d; loadUsage(); });
async function loadAccounts() {
  const a = await api("/api/video/accounts");
  $("#accList").innerHTML = a.accounts.map(x => `<div class="acc-row"><b>${esc(x.name)}</b>
      ${x.logged_in ? `<span class="st ok">已登录</span><span class="hint">${esc(x.saved)} 保存</span>` : `<span class="st idle">未登录</span><span class="hint">${x.site === "bilibili" ? "不登录只能下 480p，部分视频看不了" : "不登录时部分视频要求验证"}</span>`}
      <span class="grow"></span>
      ${a.can_login ? `<button class="btn ${x.logged_in ? "gh" : "sec"} sm" data-login="${x.site}">${x.logged_in ? "重新登录" : "登录"}</button>` : ""}
      <label class="btn gh sm">导入 cookies.txt<input type="file" accept=".txt" data-ck="${x.site}" hidden></label>
      ${x.logged_in ? `<button class="btn gh sm" data-logout="${x.site}">退出</button>` : ""}</div>`).join("") +
    (a.can_login ? "" : `<div class="hint" style="padding:10px 14px">在浏览器里打开的会声不能直接登录，请用桌面窗口，或导入 cookies.txt</div>`);
  $$("[data-login]").forEach(b => b.onclick = async () => { await api("/api/video/login", {method: "POST", body: {site: b.dataset.login}}); toast("在弹出的窗口里登录，登录好会自动保存"); });
  $$("[data-logout]").forEach(b => b.onclick = async () => { await api(`/api/video/accounts/${b.dataset.logout}`, {method: "DELETE"}); loadAccounts(); toast("已退出，账号信息删掉了"); });
  $$("[data-ck]").forEach(inp => inp.onchange = async () => {
    const fd = new FormData(); fd.append("file", inp.files[0]);
    const r = await fetch(`/api/video/cookies?site=${inp.dataset.ck}`, {method: "POST", body: fd});
    const j = await r.json();
    if (!r.ok) toast(j.detail || "导入失败", true); else { toast(j.ok ? "导入好了，已登录" : "导入了，但没找到登录信息", !j.ok); loadAccounts(); }
  });
}
const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? Math.round(b / 1e6) + " MB" : Math.round((b || 0) / 1e3) + " KB";
async function loadStorage() {
  const st = await api("/api/storage");
  $("#storeBox").innerHTML = `<div class="ustats" style="grid-template-columns:repeat(3,1fr)">
      <div><b class="mono">${fmtBytes(st.total)}</b><span>会议一共占用</span></div>
      <div><b class="mono">${st.meetings}</b><span>场会议 · 原始录音和视频 ${fmtBytes(st.media)}</span></div>
      <div><b class="mono">${st.favorites}</b><span>场收藏 · ${fmtBytes(st.fav_bytes)}，不参与清理</span></div></div>
    <div class="store-acts">${[7, 30, 90].map(n => `<button class="btn sec sm" data-clean="${n}" ${st.by_age[n] ? "" : "disabled"}>清理 ${n} 天前的（${fmtBytes(st.by_age[n] || 0)}）</button>`).join("")}</div>
    <div class="hint" style="margin-top:8px">只删原始录音和视频文件；文字稿、纪要和用来回放的压缩音频都保留。收藏的会议不会动。数据在 <span class="mono sel">${esc(st.folder)}</span></div>`;
  $$("[data-clean]").forEach(b => b.onclick = async () => {
    if (!await ask(`清理 ${b.dataset.clean} 天前会议的原始录音和视频？`, "文字稿、纪要和回放用的音频会保留，收藏的会议不动。删掉的原始文件不能恢复。", "清理")) return;
    const r = await api("/api/storage/clean", {method: "POST", body: {days: +b.dataset.clean}});
    toast(`清理了 ${r.meetings} 场会议，腾出 ${fmtBytes(r.freed)}`); loadStorage();
  });
}
let savedHotwords, hotSaving=false;
function hotwordStatus(){
  const text=$("#hotwords").value;
  $("#saveHot").disabled=hotSaving || text===savedHotwords;
  $("#hotStatus").textContent=hotSaving?"保存中…":text===savedHotwords?"已保存 · "+text.split("\n").filter(Boolean).length+" 个热词":"尚未保存";
}
$("#hotwords").oninput=hotwordStatus;
async function loadSettings() {
  const key=$("#settingsPane > [data-setting]:not([hidden])")?.dataset.setting;
  if (key==="speech") {
    const st = S.state;
    $("#devInfo").textContent = (st.models === "ready" ? st.device === "GPU" ? "显卡加速（NVIDIA）" : "CPU 运行" : "正在加载识别模型") + (st.version ? ` · 版本 ${st.version}` : "");
    return loadAsrSettings();
  }
  if (key==="hotwords") {
    const box=$("#hotwords");
    if(hotSaving || (savedHotwords!==undefined && box.value!==savedHotwords))return;
    box.disabled=true;
    const h = await api("/api/hotwords");
    savedHotwords=box.value=h.words.join("\n");
    box.disabled=false;
    return hotwordStatus();
  }
  if (key==="skills") return refreshSkillLibrary();
  if (key==="hotkey") return renderHotkey();
  if (key==="storage") return loadStorage();
  if (key==="accounts") return loadAccounts();
  if (key==="usage") return loadUsage();
  if (key==="agent") return loadAgent();
  if (key==="mobile") return renderMobile(await api("/api/mobile"));
  const cfg = await api("/api/settings");
  renderAiSettings(cfg);
  $$("#langSeg [data-lang]").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === cfg.language));
}
$$("#langSeg [data-lang]").forEach(b => b.onclick = async () => {
  S.settings = await api("/api/settings", {method: "PUT", body: {language: b.dataset.lang}});
  $$("#langSeg [data-lang]").forEach(x => x.setAttribute("aria-pressed", x === b));
  toast(`识别语言改成了${b.textContent}，新的会议生效`);
});
$("#saveHot").onclick = async () => {
  const box=$("#hotwords"), text=box.value;
  hotSaving=true; hotwordStatus();
  try{
    const r = await api("/api/hotwords", {method: "PUT", body: {words:text.split("\n")}});
    savedHotwords=r.words.join("\n");
    if(box.value===text)box.value=savedHotwords;
    toast(`已保存 ${r.words.length} 个热词，下次整理时生效`);
  }finally{hotSaving=false;hotwordStatus()}
};

/* ---------------- 导入 ---------------- */
const scrim = $("#scrim");
let impTab = "file";
function setImpTab(t) {
  impTab = t;
  $$("#impTab [data-itab]").forEach(b => b.setAttribute("aria-pressed", b.dataset.itab === t));
  $("#impLink").hidden = t !== "link"; $("#impFile").hidden = t !== "file";
  $("#impHistory").hidden = t !== "history";
  $("#queue").hidden = t === "history";
  if(t==="history") refreshImportHistory();
  if (t === "link") setTimeout(() => $("#vUrl").focus(), 50);
}
$$("#impTab [data-itab]").forEach(b => b.onclick = () => setImpTab(b.dataset.itab));
function setListHide(v) {
  S.listHide = v; localStorage.setItem("listHide", v ? "1" : "");
  $("#page-meet").classList.toggle("nolist", v);
  if (S.detail) renderDetail();
}
$("#listHide").onclick = () => setListHide(true);
setTimeout(() => setListHide(!!localStorage.getItem("listHide")));
const openImport = (tab = "file") => { scrim.classList.add("on"); renderQueue(); setImpTab(typeof tab === "string" ? tab : "file"); };
let vInfo = null, vLang = "auto";
function vLangSeg(guess) {
  vLang = ["zh", "en", "ja", "ko", "yue"].includes(guess) ? guess : "auto";
  $("#vLang").innerHTML = ["auto", "zh", "mixed", "en", "ja", "ko", "yue"].map(l => `<button data-l="${l}" aria-pressed="${l === vLang}">${LANG_NAME[l]}</button>`).join("");
  $$("#vLang [data-l]").forEach(b => b.onclick = () => { vLang = b.dataset.l; $$("#vLang [data-l]").forEach(x => x.setAttribute("aria-pressed", x === b)); });
}
async function probeVideo() {
  const url = $("#vUrl").value.trim(); if (!url) { $("#vUrl").focus(); return; }
  const b = $("#vGo"); b.disabled = true; b.textContent = "读取中…";
  $("#vCard").hidden = true; vInfo = null;
  try {
    vInfo = await api("/api/video/probe", {method: "POST", body: {url}});
    $("#vThumb").src = vInfo.thumbnail || ""; $("#vThumb").hidden = !vInfo.thumbnail;
    $("#vTitle").textContent = vInfo.title;
    $("#vMeta").textContent = [SITE_NAME[vInfo.site] || "视频", vInfo.uploader, vInfo.duration ? durText(vInfo.duration) : ""].filter(Boolean).join(" · ");
    vLangSeg(vInfo.language);
    $("#vCard").hidden = false;
  } catch { /* api() 已提示 */ }
  finally { b.disabled = false; b.textContent = "读取"; }
}
$("#vGo").onclick = probeVideo;
$("#vUrl").onkeydown = e => { if (e.key === "Enter") probeVideo(); };
$("#vStart").onclick = async () => {
  if (!vInfo) return;
  const r = await api("/api/video/import", {method: "POST", body: {info: vInfo, language: vLang}});
  toast(r.duplicate?"该链接已导入，已打开原记录":"开始下载，完成后自动转文字");
  $("#vUrl").value = ""; $("#vCard").hidden = true; vInfo = null;
  closeImport(); go("video"); S.selected = r.id; loadDetail(r.id);
};
const closeImport = () => scrim.classList.remove("on");
$("#openImport").onclick = () => openImport(S.lib === "video" && S.page === "video" ? "link" : "file");
$("#closeImport").onclick = closeImport;
scrim.onclick = e => { if (e.target === scrim) closeImport(); };
$("#pick").onclick = () => $("#fileInput").click();
$("#fileInput").onchange = e => { upload([...e.target.files]); e.target.value = ""; };
const drop = $("#drop");
let uploading = null;
function droppingIntoBrain() {
  return S.page === "brain" && !scrim.classList.contains("on");
}
addEventListener("dragover", e => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  if (droppingIntoBrain()) {
    showBrainDropHint();
    return;
  }
  if (!scrim.classList.contains("on")) openImport();
  drop.classList.add("over");
});
function clearDropHints() {
  drop.classList.remove("over");
  $("#brDropHint").hidden = true;
}
addEventListener("dragleave", e => { if (!e.relatedTarget) clearDropHints(); });
addEventListener("dragend", clearDropHints);
addEventListener("drop", e => {
  const files = [...(e.dataTransfer?.files || [])];
  clearDropHints();
  if (!files.length) return;
  e.preventDefault();
  if (droppingIntoBrain()) importBrainAudio(files, B.sid);
  else upload(files);
});
let impTarget = "meeting";
let impLang = "auto";
const IMP_HINT = {meeting: "会区分发言人、请你给不认识的人起名字，纪要里写决定和待办",
  video: "放进「视频」：外语会翻译成中文，笔记里写分段、要点和金句；视频文件可以边看边对照文字",
  note: "一两分钟内的短语音，转成文字放进「想法」"};
function renderImpTarget() {
  $$("#impTarget [data-t]").forEach(x => x.setAttribute("aria-pressed", x.dataset.t === impTarget));
  $("#impHint").textContent = IMP_HINT[impTarget];
  $("#impLangF").hidden = impTarget !== "video";
  $("#impLang").innerHTML = ["auto", "zh", "en", "ja", "ko", "yue"].map(l => `<button data-l="${l}" aria-pressed="${l === impLang}">${LANG_NAME[l]}</button>`).join("");
  $$("#impLang [data-l]").forEach(b => b.onclick = () => { impLang = b.dataset.l; renderImpTarget(); });
}
$$("#impTarget [data-t]").forEach(b => b.onclick = () => { impTarget = b.dataset.t; renderImpTarget(); });
let historyRows=[], historyTicket=0;
function showImportHistory(){
  const query=$("#historySearch").value.trim().toLowerCase();
  const labels={queued:"排队中",running:"整理中",done:"已完成",error:"失败",empty:"未识别到语音",unprocessed:"待处理",downloading:"下载中",transcribing:"转写中"};
  const types={meet:"会议",video:"视频",notes:"随手记"};
  const rows=historyRows.filter(r=>(r.title+" "+r.original).toLowerCase().includes(query));
  const box=$("#historyRows");
  box.innerHTML=rows.map((r,i)=>'<button data-history="'+i+'" class="'+(r.status==="error"?"failed":"")+'"><b>'+esc(r.title)+'</b><span>'+
    esc(r.status==="running"&&r.stage?r.stage:labels[r.status]||"已导入")+'</span><small>'+types[r.kind]+' · '+esc(r.created.slice(0,16).replace("T"," "))+' · '+esc(r.original)+'</small></button>').join("")||
    '<p class="hint">'+(query?"没有匹配的记录":"暂无导入记录")+'</p>';
  box.onclick=e=>{
    const button=e.target.closest("[data-history]");
    if(!button)return;
    const row=rows[button.dataset.history];
    closeImport();
    Reader.visit({...row,tab:row.kind==="video"?"read":"minutes"});
  };
}
async function refreshImportHistory(){
  const ticket=++historyTicket;
  if(!scrim.classList.contains("on")||impTab!=="history")return;
  const rows=await api("/api/import/history");
  if(ticket!==historyTicket)return;
  historyRows=rows;showImportHistory();
}
$("#historySearch").oninput=showImportHistory;
setInterval(()=>{if(impTab==="history"&&scrim.classList.contains("on"))refreshImportHistory()},4000);
function upload(files) {
  if (!files.length) return;
  if(uploading)return toast("上一次上传尚未完成");
  const target=impTarget;
  const fd = new FormData(); files.forEach(f => fd.append("files", f));
  const xhr = new XMLHttpRequest();
  uploading = {name: files[0].name+(files.length>1?" 等 "+files.length+" 个文件":""), pc: 0};
  setImpTab("file");renderQueue();
  xhr.upload.onprogress = e => { if (e.lengthComputable) { uploading.pc = e.loaded / e.total; renderQueue(); } };
  xhr.responseType="json";
  xhr.onload = () => {
    uploading = null;
    const result=xhr.response||{};
    if (xhr.status === 200) {
      const skipped=result.duplicates?.length||0;
      toast("已导入 "+result.ids.length+" 项"+(skipped?"，跳过 "+skipped+" 项重复内容":""));
      if(skipped)setImpTab("history");
    } else toast(result.detail||"上传失败",true);
    renderQueue(); loadMeetings();refreshImportHistory();
  };
  xhr.onerror = () => { uploading = null; toast("上传失败", true); renderQueue(); };
  xhr.open("POST", "/api/import?target="+target+"&language="+(target==="video"?impLang:"")); xhr.send(fd);
}
const STAGE_PC = [["读取", .08], ["加载", .15], ["精校识别", .45], ["区分", .75], ["匹配", .9], ["完成", 1]];
function stagePc(j) {
  if (j.status === "done") return 1; if (j.status === "queued") return 0;
  const part=/(\d+)\/(\d+)/.exec(j.stage||"");
  if(part && j.stage.includes("精校"))return .18+.52*(+part[1]-1)/+part[2];
  if(j.stage?.includes("降噪"))return .71;
  const hit = STAGE_PC.find(([k]) => (j.stage || "").includes(k)); return hit ? hit[1] : .05;
}
function renderQueue() {
  const rows = [];
  if (uploading) rows.push(`<div class="job"><span class="t">${esc(uploading.name)}</span><span class="bar"><b style="width:${uploading.pc * 100}%"></b></span><span class="pc">上传中 ${Math.round(uploading.pc * 100)}%</span></div>`);
  [...S.state.jobs].reverse().slice(0, 8).forEach(j => {
    const txt = j.status === "error" ? "没整理完" : j.status === "done" ? "整理好了" : j.stage;
    rows.push(`<div class="job"><span class="t">${esc(j.title)}</span><span class="bar"><b style="width:${stagePc(j) * 100}%;${j.status === "error" ? "background:var(--red)" : ""}"></b></span><span class="pc">${esc(txt)}</span></div>`);
  });
  $("#queue").innerHTML = rows.join("");
}

/* ---------------- 快捷键 & 窗口 ---------------- */
addEventListener("keydown", e => {
  const k = e.key.toLowerCase();
  if (e.key === "Escape") { if (!$("#spkMenu").hidden) closeMenu(); else if (scrim.classList.contains("on")) closeImport(); else stopPlay(); }
  if (e.ctrlKey && k === "r") { e.preventDefault(); if (!$("#recBtn").disabled) $("#recBtn").click(); }
  if (e.ctrlKey && k === "i") { e.preventDefault(); openImport(); }
  if (e.ctrlKey && k === "m") { e.preventDefault(); markNow(); }
  if (e.ctrlKey && k === "j" && S.state.recording) { e.preventDefault(); go("rec"); $("#flashInp").focus(); }
  if (e.ctrlKey && k === "f") { e.preventDefault(); if (S.page !== "video") go("meet"); $("#search").focus(); }
});
/* ---------------- 启动 ---------------- */
setMode(mode);
buildLanes();
connect();
loadDevices().catch(() => {});
loadMeetings().catch(() => {});
loadVoiceprints(true).catch(() => {});
api("/api/settings").then(c => { S.settings = c; document.dispatchEvent(new Event("settings:loaded")); renderRecLang(); }).catch(() => {});
renderUpNext(); renderImpTarget();
api("/api/calendar/now").then(xs => { if (xs[0] && !(xs[0].meetings || []).length) showEventBanner(xs[0]); }).catch(() => {});
