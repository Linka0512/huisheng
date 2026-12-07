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
const grad = i => `linear-gradient(135deg,var(--g${i % 6}a),var(--g${i % 6}b))`;
function initial(name) { const m = /^说话人\s*(\d+)$/.exec(name || ""); return m ? m[1] : (name || "?")[0]; }
function avatar(name, i, cls = "") {
  if (i == null) return `<span class="av unknown ${cls}">?</span>`;
  return `<span class="av ${cls}" style="background:${grad(i)}">${esc(initial(name))}</span>`;
}

/* ---------------- 导航 ---------------- */
function go(page) {
  S.page = page;
  $$(".nav[data-page]").forEach(n => n.setAttribute("aria-current", n.dataset.page === page));
  const recording = !!S.state.recording;
  const map = {rec: recording ? "page-rec-live" : "page-rec-idle", meet: "page-meet", video: "page-meet", cal: "page-cal", notes: "page-notes", voice: "page-voice", settings: "page-settings"};
  if (page === "meet" || page === "video") {
    const lib = page === "meet" ? "meeting" : "video";
    if (S.lib !== lib) { S.lib = lib; S.selected = null; S.detail = null; $("#search").value = ""; }
    $("#search").placeholder = lib === "video" ? "搜视频标题、内容或标签" : "搜会议名、内容、发言人或标签";
  }
  $$(".page").forEach(p => p.classList.toggle("on", p.id === map[page]));
  if (page === "rec" && !recording && typeof renderRecLang === "function" && S.settings) renderRecLang();
  if (page === "rec" && !recording && typeof renderUpNext === "function") renderUpNext();
  if (page === "rec" && recording) requestAnimationFrame(() => { sizeLanes(); drawLanes(); });
  if (page === "meet" || page === "video") loadMeetings();
  if (page === "cal") loadCal();
  if (typeof syncVideo === "function") syncVideo();
  if (page === "voice") loadVoiceprints();
  if (page === "notes") loadNotes();
  if (page === "settings") loadSettings();
}
$$(".nav[data-page]").forEach(n => n.addEventListener("click", () => go(n.dataset.page)));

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
  if (st.models === "loading") el.innerHTML = `<span class="pd idle"></span>正在加载识别模型`;
  else if (st.models === "error") el.innerHTML = `<span class="pd bad"></span>识别模型加载失败，请重启`;
  else if (st.note) el.innerHTML = `<span class="pd rec"></span>正在记想法 <span class="mono" id="tbNoteClock">${clock(st.note.elapsed)}</span><span class="label">再按 ${esc(st.hotkey?.label || "")} 结束</span>`;
  else if (r) el.innerHTML = `<span class="pd rec"></span>正在录「${esc(r.title)}」<span class="mono" id="tbClock">${clock(S.live.t || r.elapsed)}</span>`;
  else if (j) el.innerHTML = `<span class="pd run"></span>正在精校「${esc(j.title)}」<span class="label">${esc(j.stage)}</span>`;
  else el.innerHTML = `<span class="pd ok"></span>就绪 · ${esc(st.device || "")}`;

  const btn = $("#recBtn");
  btn.disabled = st.models !== "ready";
  btn.className = r ? "btn rd" : "btn sec";
  btn.innerHTML = r ? `<span class="sq"></span>停止录音<span class="kbd">Ctrl R</span>` : `<span class="dot"></span>开始录音<span class="kbd">Ctrl R</span>`;
  $("#navRec").hidden = !r;
  $("#navNote").hidden = !st.note;
  renderNoteLive();
  if (S.page === "settings") renderHotkey();
  $("#startBtn").disabled = st.models !== "ready" || !!r;
  $("#startHint").textContent = st.models === "ready" ? "停止后自动整理成文字稿" :
    st.models === "error" ? "识别模型加载失败，请重启程序" : "正在加载识别模型，首次需要半分钟";
}

/* ---------------- WebSocket ---------------- */
function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => setTimeout(connect, 1000);
}
let meetTimer;
function refreshMeetingsSoon() { clearTimeout(meetTimer); meetTimer = setTimeout(() => { loadMeetings(); if (S.selected) loadDetail(S.selected, true); }, 200); }
function handle(m) {
  switch (m.type) {
    case "state": {
      const was = !!S.state.recording;
      S.state = m.state;
      const scrCard = $('[data-new="screen"]'); if (scrCard) scrCard.hidden = m.state.platform === "darwin";   // macOS 版暂不支持录屏
      const r = m.state.recording;
      if (r && S.live.id !== r.id) {
        S.live = {id: r.id, finals: r.finals || [], partial: r.partial, levels: [], order: [], t: r.elapsed,
                  marks: r.marks || [], paused: r.paused};
        r.finals.forEach(f => { if (!S.live.order.includes(f.speaker)) S.live.order.push(f.speaker); });
        buildLanes(); renderFeed(); renderShares();
      }
      if (r) { S.live.paused = r.paused; renderLiveHead(); $("#liveSub").textContent = r.screen ? "正在录屏和录音。停止后整理成文字稿，画面和文字一一对应" : "实时字幕，停止后自动整理成文字稿"; }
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
        const j = S.state.jobs.find(x => x.id === S.detail.id);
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
      if (m.status === "running" && S.detail?.id === m.id) { S.detail.ai = {status: "running", stage: m.stage}; renderDetail(); break; }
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
  box.innerHTML = evs.length ? `<div class="h4">今天的日程</div>` + evs.map(e => `<button class="up-row" data-ev="${e.id}">
      <span class="mono">${e.start.slice(11, 16)}</span><span class="t">${esc(e.title)}</span><span class="hint">${MODE_NAME[e.mode]}${e.num_speakers ? ` · ${e.num_speakers} 人` : ""}</span><span class="go">开始 →</span></button>`).join("") : "";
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
  if (S.state.recording || S.state.models !== "ready") return;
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
async function loadMeetings() {
  S.meetings = await api(`/api/meetings?kind=${S.lib}&q=${encodeURIComponent($("#search").value)}`);
  renderMeetings();
  const needs = S.meetings.reduce((a, m) => a + (m.needs || 0), 0);
  const inLib = S.page === "meet" || S.page === "video";
  if (inLib && !S.selected && S.meetings.length) loadDetail(S.meetings[0].id);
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
  const need = S.meetings.filter(m => m.status === "done" && m.needs);
  const rest = S.meetings.filter(m => !(m.status === "done" && m.needs));
  const row = m => `<button class="mrow ${m.status === "done" && !m.needs ? "quiet" : ""}" data-id="${esc(m.id)}" ${m.id === S.selected ? 'aria-current="true"' : ""}>
      <span class="pd ${rowDot(m)}"></span>
      <span style="min-width:0"><span class="t">${m.favorite ? `<i class="ico-fav" title="已收藏">★</i>` : ""}${m.screen ? `<i class="ico-scr" title="录了屏幕"></i>` : ""}${esc(m.title)}</span><span class="s">${hm(m.created)} · ${m.status === "recording" ? "录音中" : durText(m.duration)}${m.category ? ` · ${esc(m.category)}` : ""}${m.site ? ` · ${SITE_NAME[m.site] || "视频"}` : ""}</span>${
        (m.tags || []).length ? `<span class="rtags">${m.tags.slice(0, 3).map(t => `<i>${esc(t)}</i>`).join("")}</span>` : ""}</span>${rowLabel(m)}</button>`;
  let html = "";
  if (need.length) html += `<div class="grp">等你起名字</div>` + need.map(row).join("") + `<div class="mdiv"></div>`;
  let last = "";
  rest.forEach(m => { const g = dayLabel(m.created); if (g !== last) { html += `<div class="grp">${g}</div>`; last = g; } html += row(m); });
  box.innerHTML = html;
}
$("#mscroll").addEventListener("click", e => { const b = e.target.closest(".mrow"); if (b) loadDetail(b.dataset.id); });

/* ---------------- 会议详情 ---------------- */
async function loadDetail(id, quiet = false) {
  if (S.selected !== id) { stopPlay(); S.tab = "read"; }
  S.selected = id;
  $$(".mrow").forEach(r => r.toggleAttribute("aria-current", r.dataset.id === id));
  const fresh = S.detail?.id !== id;
  try { S.detail = await api(`/api/meetings/${encodeURIComponent(id)}`); }
  catch { if (!quiet) S.detail = null; else return; }
  if (fresh && S.detail?.minutes) S.tab = "minutes";
  renderDetail();
}
function renderDetail() {
  const d = S.detail, box = $("#detail");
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
    ${done ? `<button class="btn sec" data-open="md">打开 Markdown</button><button class="btn sec" data-open="docx">打开 Word</button><button class="btn gh" id="copyAll">复制全文</button>` : ""}
    <button class="btn gh" data-open="folder">文件夹</button>${busy ? "" : `<button class="btn gh" id="delMeeting">删除</button>`}</div>${info}`;

  if (d.status === "recording") {
    html += `<div class="dbody"><div class="card state-card"><h3><span class="pd rec"></span>这场会还在录</h3><p>实时字幕在录音页，停止后会自动整理。</p><div class="acts"><button class="btn pri" id="goLive">看实时字幕</button></div></div></div>`;
  } else if (d.status === "processing") {
    const j = S.state.jobs.find(x => x.id === d.id);
    const dl = j?.status === "downloading";
    html += `<div class="dbody"><div class="card state-card"><h3><span class="pd run"></span>${dl ? "正在下载视频" : "正在整理文字稿"}</h3><p id="stageText">${esc(j ? j.stage : "排队中")}</p></div>
      ${d.live ? `<div class="h4" style="margin-bottom:8px">录音时的实时字幕</div><div class="live-log">${esc(d.live)}</div>` : ""}</div>`;
  } else if (!done) {
    html += d.video_url && !d.video
      ? `<div class="dbody"><div class="card state-card"><h3><span class="pd bad"></span>视频没有下载下来</h3><p>${esc(d.error || "下载中途停止了")}</p><div class="acts"><button class="btn pri" id="reprocess">重新下载</button><button class="btn gh" data-go-settings>视频网站账号</button></div></div>`
      : `<div class="dbody"><div class="card state-card"><h3><span class="pd bad"></span>文字稿没有整理完</h3><p>${esc(d.error || "可能是程序中途被关闭，录音文件还在。")}</p><div class="acts"><button class="btn pri" id="reprocess">重新整理</button></div></div>`;
    html += `
      ${d.live ? `<div class="h4" style="margin-bottom:8px">录音时的实时字幕</div><div class="live-log">${esc(d.live)}</div>` : ""}</div>`;
  } else {
    const D = d.duration || (d.segments.at(-1) || [0, 0, 1])[2] || 1;
    const ticks = [0, .25, .5, .75, 1].map(f => `<span>${clock(D * f)}</span>`).join("");
    const pending = d.people.filter(p => p.pending).length;
    const marks = d.marks || [];
    const ch = d.chapters || [];
    const chapRail = ch.length ? `<div class="chap-rail">${ch.map((c, i) => {
      const end = i + 1 < ch.length ? ch[i + 1].start : D;
      return `<button class="chap" data-ch="${i}" style="left:${c.start / D * 100}%;width:${Math.max(end - c.start, 0) / D * 100}%" title="${clock(c.start)} ${esc(c.label)}"><span>${esc(c.label)}</span></button>`;
    }).join("")}</div>` : "";
    html += `<div class="timeline">${chapRail}<div class="marks-rail">${marks.map(m =>
      `<button class="mk ${m.status === "on" ? "" : "sug"}" data-mk="${m.id}" style="left:${m.start / D * 100}%" title="${clock(m.start)} ${esc(m.text.slice(0, 40))}"></button>`).join("")}</div>
    <div class="strip" id="strip" title="点一下从这里开始播放">${
      d.segments.map(([p, s, e]) => `<span style="left:${s / D * 100}%;width:${(e - s) / D * 100}%;background:var(--g${p % 6}a)"></span>`).join("")
    }<div class="now" id="playhead" hidden></div></div><div class="axis">${ticks}</div>
    <div class="legend">${d.people.map((p, i) => `<span>${avatar(p.label, i, "s")}${esc(p.label)}<em>${Math.round(p.share * 100)}%</em></span>`).join("")}</div></div>
    <div class="dtabs"><div class="tabs" role="tablist">
      <button role="tab" data-tab="minutes" aria-selected="${S.tab === "minutes"}">${d.kind === "video" ? "笔记" : "纪要"}${d.ai?.status === "running" ? ` <span class="pd run"></span>` : ""}</button>
      <button role="tab" data-tab="chat" aria-selected="${S.tab === "chat"}">问答${d.chat?.length ? ` <span class="mono" style="color:var(--fg3)">${d.chat.length}</span>` : ""}</button>
      <button role="tab" data-tab="read" aria-selected="${S.tab === "read"}">文字稿</button>
      <button role="tab" data-tab="marks" aria-selected="${S.tab === "marks"}">重点${marks.length ? ` <span class="mono" style="color:var(--fg3)">${marks.length}</span>` : ""}</button>
      <button role="tab" data-tab="raw" aria-selected="${S.tab === "raw"}">Markdown</button>
      ${d.kind === "video" ? "" : `<button role="tab" data-tab="people" aria-selected="${S.tab === "people"}">发言人${pending ? `<span class="cap">${pending}</span>` : ""}</button>`}
    </div></div>
    <div class="dbody" id="dbody">${tabBody(d)}</div>`;
  }
  const draft = $("#chatInp")?.value, focused = document.activeElement?.id === "chatInp";
  const keep = box.dataset.view === `${d.id}|${S.tab}` ? box.scrollTop : null;
  box.dataset.view = `${d.id}|${S.tab}`;
  box.innerHTML = html;
  box.scrollTop = keep != null ? keep : Math.min(box.scrollTop, $(".dtabs") ? $(".dtabs").offsetTop : 0);
  syncVideo();
  if (draft && $("#chatInp")) { $("#chatInp").value = draft; if (focused) $("#chatInp").focus(); }
  bindDetail();
}
function markOf(d, p) {
  return (d.marks || []).find(m => m.start < p.end - 0.05 && m.end > p.start + 0.05 && m.status === "on") ||
         (d.marks || []).find(m => m.start < p.end - 0.05 && m.end > p.start + 0.05);
}
S.hi = localStorage.getItem("hi") !== "0";
S.follow = localStorage.getItem("follow") !== "0";
S.hotwords = [];
const KW_WORDS = "决定|确定|定了|定下来|结论|截止|之前完成|负责|必须|一定要|务必|重点|关键|风险|问题是|下一步|待办|跟进|预算|报价|合同|上线|交付|延期|目标|deadline|KPI";
const KW_TIME = "下{0,2}(?:周|星期|礼拜)[一二三四五六日天]|(?:这|本|下|上)(?:周|个月|月|季度)|月底|月初|年底|季度末|明天|后天|今天|今晚|[一二三四五六七八九十\\d]{1,3}月(?:[一二三四五六七八九十\\d]{1,3}[号日])?|\\d{1,2}[:：]\\d{2}";
const KW_NUM = "\\d+(?:[.,]\\d+)?\\s*(?:%|％|万|亿|千|百|元|块|美元|美金|个|人|天|周|月|年|号|点|小时|分钟|倍|台|套|家|次|w|k|K|M)?";
let kwRe = null;
function buildKw() {
  const hot = S.hotwords.filter(w => w.length >= 2).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  kwRe = new RegExp(`(${[KW_TIME, KW_WORDS, ...hot, KW_NUM].join("|")})`, "g");
}
api("/api/hotwords").then(h => { S.hotwords = h.words || []; buildKw(); }).catch(buildKw);
buildKw();
function hiKey(text) {           // 数字、时间、人名术语（热词）、“决定 / 截止 / 负责”这类词加亮
  if (!S.hi || !text) return esc(text);
  let out = "", last = 0;
  text.replace(kwRe, (m, _g, i) => {
    if (!m.trim() || /^\d$/.test(m)) return m;          // 单个数字不算
    out += esc(text.slice(last, i)) + `<b class="kw">${esc(m)}</b>`; last = i + m.length; return m;
  });
  return out + esc(text.slice(last));
}
function hl(text) {
  const q = $("#search").value.trim();
  if (!q) return hiKey(text);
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
function minutesBody(d) {
  const ai = d.ai || {status: "none"};
  if (ai.status === "running")
    return `<div class="card state-card"><h3><span class="pd run"></span>${esc(ai.stage || "AI 处理中")}</h3><p>一小时的会议大约要一两分钟。</p></div>`;
  const hasKey = hasAI();
  let html = "";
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
    return html;
  }
  if (S.minEdit?.id === d.id) return html + minutesEditor(d);
  const x = m.data, t = s => `<span class="mono" data-t="${s}" title="播放">${clock(s)}</span>`;
  const sorted = items => [...items].sort((a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0));
  const sec = (title, items, row) => items.length ? `<div class="sec"><h3>${title}<em>${items.length}</em></h3>${sorted(items).map(i => row(i).replace('<div class="mi">', `<div class="mi${i.important ? " imp" : ""}">`)).join("")}</div>` : "";
  html += `<div class="mins">${x.headline ? `<div class="headline">${esc(x.headline)}</div>` : ""}<div class="sum">${boldMd(x.summary)}</div>` +
    (x.diagram ? `<div class="sec"><h3>结构图<em>${x.diagram.branches.some(b => b.kind === "chain") ? "并列的分支是导图，箭头是逻辑链路" : "导图"}</em></h3>${diagramHtml(x.diagram)}</div>` : "") +
    sec("要点", x.key_points || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) +
    sec("金句", x.quotes || [], i => `<div class="mi">${t(i.start_sec)}<p class="quote">“${esc(i.text)}”</p></div>`) +
    sec("待办", x.todos || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.task)}${i.owner ? `<span class="st mine who">${esc(i.owner)}</span>` : ""}${i.due ? `<span class="st need who">${esc(i.due)}</span>` : ""}</p></div>`) +
    sec("决定", x.decisions || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) +
    sec("待解决的问题", x.issues || [], i => `<div class="mi">${t(i.start_sec)}<p>${esc(i.text)}</p></div>`) +
    sec("议题", x.topics || [], i => `<div class="mi">${t(i.start_sec)}<p><b>${esc(i.title)}</b>　${esc(i.summary)}</p></div>`) +
    `<div class="mins-foot"><button class="btn sec sm" id="exportBtn2">导出纪要 ▾</button><button class="btn gh sm" id="minEdit">编辑</button><span class="src-note">由 ${esc(m.provider ? m.provider + " · " : "")}${esc(MODEL_NAME[m.model] || m.model)} 生成 · ${usageLine(m.usage, m.cost ?? m.cost_usd, m.currency || "$")} · ${esc(m.created.replace("T", " ").slice(0, 16))}${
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
function boldMd(t) { return esc(t || "").replace(/\*\*(.+?)\*\*/g, "<mark>$1</mark>"); }
function diagramHtml(dg) {
  return `<div class="dg"><div class="root">${esc(dg.root)}</div><div class="brs">${dg.branches.map(b => `<div class="br ${b.kind}"><div class="bl">${esc(b.label)}</div>${
    b.kind === "chain" ? `<div class="chain">${b.items.map(i => `<span>${esc(i)}</span>`).join("<i>→</i>")}</div>`
      : `<div class="leaves">${b.items.map(i => `<span>${esc(i)}</span>`).join("")}</div>`}</div>`).join("")}</div></div>`;
}
const MIN_SECS = [["decisions", "决定", "text"], ["todos", "待办", "task"], ["issues", "待解决的问题", "text"], ["key_points", "要点", "text"], ["quotes", "金句", "text"]];
function minutesEditor(d) {
  const x = S.minEdit.data, isV = d.kind === "video";
  const secs = MIN_SECS.filter(([k]) => isV ? ["key_points", "quotes"].includes(k) : !["key_points", "quotes"].includes(k));
  return `<div class="mins med">
    <label class="field"><span>一句话结论</span><input class="inp" data-f="headline" value="${esc(x.headline || "")}"></label>
    <label class="field"><span>摘要（用 **两个星号** 包住的词会加亮）</span><textarea class="inp" rows="6" data-f="summary">${esc(x.summary || "")}</textarea></label>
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
    S.detail = await api(`/api/meetings/${encodeURIComponent(d.id)}/minutes`, {method: "PUT", body: {data: x}});
    S.minEdit = null; renderDetail(); toast("纪要已保存");
  };
}
function tabBody(d) {
  if (S.tab === "minutes") return minutesBody(d);
  if (S.tab === "chat") return chatBody(d);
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
  if (S.tab === "people") return d.people.map((p, i) => `<div class="prow">${avatar(p.label, i)}
      <div><span class="nm">${esc(p.label)}</span> ${p.known ? `<span class="st ok">已存声纹</span>` : p.pending ? `<span class="st need">待命名</span>` : ""}</div>
      <span class="mono">${p.minutes} 分钟 · ${Math.round(p.share * 100)}%</span>
      <input class="inp" list="vpNames" placeholder="改成…" data-person="${i}">
      <button class="btn sec sm" data-rename="${i}">改名</button></div>`).join("") +
    `<div class="hint" style="margin-top:12px">改成同一个名字，会把两个人合并成一个。改名后会存进声纹库。</div>`;
  let html = "";
  if (d.naming.length) {
    html += `<div class="card needcard" id="needCard"><h3>有 ${d.naming.length} 个人我还不认识</h3>
      <div class="one">听一下，填上名字。以后的会议我会自动认出来</div>
      ${d.naming.map(n => `<div class="nrow" data-spk="${esc(n.spk)}">${avatar(n.label, n.p)}
        <span class="who">${esc(n.label)}<span class="mono">${n.minutes} 分钟</span></span>
        <span class="q" title="${esc(n.sample_text)}">“${esc(n.sample_text)}”</span>
        <input class="inp" list="vpNames" placeholder="填名字">
        <span class="acts"><button class="btn sec sm" data-act="listen">试听</button><button class="btn pri sm" data-act="save">保存</button><button class="btn gh sm" data-act="skip">跳过</button></span></div>`).join("")}
    </div>`;
  }
  const hasZh = d.paragraphs.some(p => p.zh);
  if (hasZh || (d.foreign && hasAI())) html += `<div class="pr-bar">${hasZh ? `<span>${d.translated?.missing ? `还有 ${d.translated.missing} 句没翻译` : d.ai?.status === "running" ? esc(d.ai.stage || "翻译中") + "…" : "已翻译成中文"}</span><span class="grow"></span>
      <div class="seg" id="trSeg"><button data-tr="both" aria-pressed="${S.trView === "both"}">双语</button><button data-tr="src" aria-pressed="${S.trView === "src"}">原文</button><button data-tr="zh" aria-pressed="${S.trView === "zh"}">中文</button></div>` :
      `<span>这是${LANG_NAME[d.language] || "外语"}内容</span><span class="grow"></span>${d.ai?.status === "running" ? `<span class="pd run"></span><span>${esc(d.ai.stage || "")}</span>` : `<button class="btn sec sm" data-translate>翻译成中文</button>`}`}
      ${hasZh && d.translated?.missing && d.ai?.status !== "running" ? `<button class="btn gh sm" data-translate>补全翻译</button>` : ""}</div>`;
  const pr = d.foreign ? null : d.proofread;
  if (pr) html += `<div class="pr-bar"><span>AI 校对改了 ${pr.changed} 处${pr.model ? `（${esc(pr.model)}）` : ""}</span><span class="grow"></span>
      <div class="seg" id="origSeg"><button data-o="0" aria-pressed="${!S.showOrig}">校对后</button><button data-o="1" aria-pressed="${!!S.showOrig}">识别原文</button></div>
      <button class="btn gh sm" id="prRevert">撤销校对</button>${hasAI() ? `<button class="btn gh sm" data-proof>重新校对</button>` : ""}</div>`;
  else if (d.foreign) { /* 外语：上面是翻译栏 */ }
  else if (hasAI() && d.ai?.status !== "running") html += `<div class="pr-bar"><span>识别有错字？让 AI 结合上下文改一遍，原文会保留</span><span class="grow"></span><button class="btn sec sm" data-proof>AI 校对</button></div>`;
  else if (d.ai?.status === "running") html += `<div class="pr-bar"><span class="pd run"></span><span>${esc(d.ai.stage || "AI 处理中")}…</span></div>`;
  const chs = d.chapters || [];
  let ci = 0;
  html += `<div class="rd-bar"><button class="tgl" id="followBtn" aria-pressed="${S.follow}" title="播放时标出正在讲的那句，并自动滚动">跟读</button>
    <button class="tgl" id="hiBtn" aria-pressed="${S.hi}" title="加亮数字、时间、人名术语和“决定、截止、负责”这类词">重点词</button>
    <span class="hint">${d.video ? "点任意一段，视频跳过去" : "点任意一段播放"}${S.follow ? "；正在讲的那句会标出来" : ""}</span></div>`;
  const subsOf = p => (d.subs || []).map((x, i) => [i, x]).filter(([, x]) => x[0] >= p.start - 0.01 && x[1] <= p.end + 0.01);
  const spans = (list, f) => list.map(([i, x]) => `<span class="s" data-si="${i}">${f(x)}</span>`).join("");
  html += `<div class="read">${d.paragraphs.map((p, k) => {
    let head = "";
    while (ci < chs.length && chs[ci].start <= p.start + 1) { head += `<div class="chap-head" data-t="${chs[ci].start}"><span class="mono">${clock(chs[ci].start)}</span>${esc(chs[ci].label)}</div>`; ci++; }
    const person = d.people[p.p], mk = markOf(d, p), on = mk && mk.status === "on";
    const shown = S.showOrig ? p.orig : p.text;
    const ss = S.follow && !S.showOrig ? subsOf(p) : [];
    const zh = hasZh && S.trView !== "src" && p.zh ? `<p class="zh">${ss.length ? spans(ss, x => hl(x[3] || "")) : hl(p.zh)}</p>` : "";
    const src = hasZh && S.trView === "zh" && p.zh ? "" : null;
    return head + `<div class="trow ${on ? "keyp" : mk ? "sugp" : ""} ${p.fixed && !S.showOrig ? "fixed" : ""}" tabindex="0" data-k="${k}">${avatar(person.label, p.p)}<div><div class="hd"><span class="nm">${esc(person.label)}</span><span class="tm">${clock(p.start)}</span></div>${src === "" ? "" : `<p title="${p.fixed ? `识别原文：${esc(p.orig)}` : "双击修改文字"}">${ss.length ? spans(ss, x => hl(x[2]) + (/[a-z0-9.,?!]$/i.test(x[2]) ? " " : "")) : hl(shown)}</p>`}${zh}</div>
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
  $$("[data-open]").forEach(b => b.onclick = () => api(`/api/meetings/${encodeURIComponent(id)}/open`, {method: "POST", body: {what: b.dataset.open}}));
  $("#copyAll") && ($("#copyAll").onclick = () => copyText(d.plain).then(() => toast("已复制全文")));
  $("#delMeeting") && ($("#delMeeting").onclick = async () => {
    if (!await ask(`删除「${d.title}」？`, "录音和文字稿都会删掉，不能恢复。")) return;
    await api(`/api/meetings/${encodeURIComponent(id)}`, {method: "DELETE"});
    toast(`已删除「${d.title}」`); S.selected = null; S.detail = null; renderDetail(); loadMeetings();
  });
  $("#goLive") && ($("#goLive").onclick = () => go("rec"));
  $("#reprocess") && ($("#reprocess").onclick = async () => { await api(`/api/meetings/${encodeURIComponent(id)}/process`, {method: "POST"}); toast(d.video_url && !d.video ? "重新开始下载" : "已重新加入整理队列"); });
  $$("[data-go-settings]").forEach(b => b.onclick = () => go("settings"));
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
    S.tab = b.dataset.tab; renderDetail();
    const box = $("#detail"), top = $(".dtabs")?.offsetTop || 0;
    if (S.tab === "chat") { box.scrollTop = box.scrollHeight; $("#chatInp")?.focus(); }
    else if (box.scrollTop > top) box.scrollTop = top;
  });
  $$("#mdMode [data-md]").forEach(b => b.onclick = () => { S.mdSource = b.dataset.md === "src"; renderDetail(); });
  $("#strip").onclick = e => {
    const r = e.currentTarget.getBoundingClientRect(), D = d.duration || 1;
    const at = (e.clientX - r.left) / r.width * D;
    const k = d.paragraphs.findIndex(p => at < p.end);
    play(at, at + 60, k);
  };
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
  $("#prRevert") && ($("#prRevert").onclick = async () => {
    if (!await ask("撤销 AI 校对？", "文字稿会恢复成语音识别的原文。纪要不会自动重新生成。", "撤销")) return;
    S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/proofread/revert`, {method: "POST"}); renderDetail(); toast("已恢复识别原文");
  });
  $$("[data-proof]").forEach(b => b.onclick = async () => {
    await api(`/api/meetings/${encodeURIComponent(id)}/proofread`, {method: "POST"});
    S.detail.ai = {status: "running", stage: "AI 校对文字稿"}; renderDetail();
  });
  $$("[data-gen]").forEach(b => b.onclick = async () => {
    await api(`/api/meetings/${encodeURIComponent(id)}/minutes`, {method: "POST"});
    S.detail.ai = {status: "running", error: ""}; renderDetail();
  });
  $$("[data-go-settings]").forEach(b => b.onclick = () => go("settings"));
  $("#exportBtn2") && ($("#exportBtn2").onclick = e => openExport(e.currentTarget, id));
  $("#minEdit") && ($("#minEdit").onclick = () => { S.minEdit = {id, data: JSON.parse(JSON.stringify(d.minutes.data))}; renderDetail(); });
  if ($(".med")) bindMinutesEditor(d);
  $$(".mins [data-t]").forEach(b => b.onclick = () => {
    const at = +b.dataset.t, k = d.paragraphs.findIndex(p => at < p.end);
    play(at, at + 30, k);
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
  $$(".read .trow p").forEach(el => el.ondblclick = e => {
    e.stopPropagation();
    const k = +el.closest(".trow").dataset.k, p = d.paragraphs[k];
    stopPlay(); el.textContent = p.text; el.contentEditable = "true"; el.focus();
    getSelection().selectAllChildren(el); getSelection().collapseToEnd();
    const finish = async save => {
      el.contentEditable = "false"; el.onblur = el.onkeydown = null;
      const text = el.textContent.trim();
      if (save && text !== p.text) {
        S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/edit`, {method: "POST", body: {start: p.start, end: p.end, text}});
        toast(text ? "已修改" : "已删除这段");
      }
      renderDetail();
    };
    el.onkeydown = ev => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); finish(true); } if (ev.key === "Escape") finish(false); };
    el.onblur = () => finish(true);
    el.onclick = ev => ev.stopPropagation();
  });
  $$(".read .trow").forEach(row => {
    const k = +row.dataset.k, p = d.paragraphs[k];
    const fn = () => d.video ? play(p.start, p.end, k) : playing === k ? stopPlay() : play(p.start, p.end, k);
    const nm = row.querySelector(".nm");
    nm.title = "点一下改成别人说的";
    nm.onclick = e => { e.stopPropagation(); openSpeakerMenu(e.currentTarget, p); };
    row.onclick = fn; row.onkeydown = e => { if (e.key === "Enter") fn(); };
  });
  // 起名字
  $$(".nrow").forEach(row => {
    const spk = row.dataset.spk, n = d.naming.find(x => x.spk === spk), inp = row.querySelector("input");
    const save = async skip => {
      const name = inp.value.trim();
      if (!skip && !name) { inp.focus(); return; }
      row.classList.add("gone");
      const body = skip ? {skip: [spk]} : {names: {[spk]: name}};
      const merged = !skip && d.people.some(p => p.label === name);
      S.detail = await api(`/api/meetings/${encodeURIComponent(id)}/speakers`, {method: "POST", body});
      if (!skip) toast(merged ? `已和「${name}」合并，并记住了声音` : `已记住 ${name}，以后会自动认出`);
      setTimeout(() => { renderDetail(); $(".nrow input")?.focus(); loadVoiceprints(true); loadMeetings(); }, 300);
    };
    row.querySelector('[data-act="listen"]').onclick = () => n.sample && play(n.sample[0] / 1000, Math.min(n.sample[1] / 1000, n.sample[0] / 1000 + 15), -1);
    row.querySelector('[data-act="save"]').onclick = () => save(false);
    row.querySelector('[data-act="skip"]').onclick = () => save(true);
    inp.onkeydown = e => { if (e.key === "Enter") save(false); };
  });
  // 发言人页签：改名
  $$("[data-rename]").forEach(b => {
    const i = +b.dataset.rename, inp = $(`input[data-person="${i}"]`);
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
  openMenu(anchor, `<div class="mt">导出纪要</div>
    <button data-x="copy_image">复制成图片<span class="mhint">直接粘贴到微信、飞书</span></button>
    <button data-x="image">保存长图（PNG）</button>
    <button data-x="md">保存 Markdown 文件</button>
    <button data-x="md_text">复制 Markdown 文本</button>`, menu => menu.querySelectorAll("[data-x]").forEach(b => b.onclick = async () => {
      const kind = b.dataset.x; closeMenu();
      if (kind.includes("image")) toast("正在生成图片…");
      const r = await api(`/api/meetings/${encodeURIComponent(id)}/export`, {method: "POST", body: {kind}});
      if (kind === "md_text") { await copyText(r.text); toast("已复制 Markdown"); }
      else if (kind === "copy_image") toast("图片已复制，可以直接粘贴");
      else toast(`已保存：${r.path.split(/[\\/]/).pop()}`);
    }));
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
  const pick = async label => {
    closeMenu();
    if (!label || label === cur) return;
    S.detail = await api(`/api/meetings/${encodeURIComponent(d.id)}/reassign`, {method: "POST", body: {start: para.start, end: para.end, label}});
    toast(`已改成 ${label} 说的`); renderDetail(); loadMeetings();
  };
  menu.querySelectorAll("button").forEach(b => b.onclick = () => pick(b.dataset.label));
  const inp = menu.querySelector("input");
  inp.onkeydown = e => { if (e.key === "Enter") pick(inp.value.trim()); if (e.key === "Escape") closeMenu(); };
  setTimeout(() => window.addEventListener("mousedown", outside, true));
}
function outside(e) { if (!$("#spkMenu").contains(e.target)) closeMenu(); }
function closeMenu() { $("#spkMenu").hidden = true; window.removeEventListener("mousedown", outside, true); }

/* 播放 */
const player = $("#player");
let playing = null, playFrom = 0;
function a2v(t) {        // 文字的时间 → 视频的时间（录屏暂停过时按锚点换算）
  const m = S.detail?.vmap || []; if (!m.length) return t;
  let [a, v] = m[0]; for (const x of m) if (x[0] <= t) [a, v] = x; return v + (t - a);
}
function v2a(t) {
  const m = S.detail?.vmap || []; if (!m.length) return t;
  let [a, v] = m[0]; for (const x of m) if (x[1] <= t) [a, v] = x; return a + (t - v);
}
function play(start, end, k) {
  lastFollow = -1;
  if (S.follow && !(S.detail?.video)) end = Math.max(end, start + 120);
  if (S.detail?.video && S.detail.id === S.selected) {
    playing = k; playFrom = 0;
    player.pause();
    if (S.vhide) { S.vhide = false; localStorage.removeItem("vhide"); syncVideo(); }
    vplayer.currentTime = a2v(start); vplayer.play().catch(() => {});
    return;
  }
  playing = k; playFrom = start;
  player.src = `/api/meetings/${encodeURIComponent(S.selected)}/clip?start=${start.toFixed(2)}&end=${end.toFixed(2)}`;
  player.play().catch(() => toast("播放失败", true));
  $$(".read .trow").forEach(r => r.classList.toggle("playing", +r.dataset.k === k));
  const ph = $("#playhead"); if (ph) ph.hidden = false;
}
function stopPlay() {
  player.pause(); playing = null;
  if (!vplayer.paused) vplayer.pause();
  $$(".read .trow").forEach(r => r.classList.remove("playing"));
  const ph = $("#playhead"); if (ph) ph.hidden = true;
}
player.ontimeupdate = () => {
  const ph = $("#playhead"), D = S.detail?.duration, t = playFrom + player.currentTime;
  if (ph && D) ph.style.left = t / D * 100 + "%";
  followAt(t, !player.paused);
};
player.onended = () => {           // 跟读时一段接一段播下去
  const d = S.detail, next = playFrom + (player.duration || 0);
  if (S.follow && d && next < (d.duration || 0) - 0.5) play(next, next + 120, -1);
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
  if (playing && el && Date.now() - followScroll > 800) {
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 90 || r.bottom > b.bottom - 60) { followScroll = Date.now(); el.scrollIntoView({block: "center", behavior: "smooth"}); }
  }
}

/* ---------------- 日历 ---------------- */
const MODE_NAME = {offline: "线下会议", online: "线上会议", screen: "录屏会议"};
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const HOUR_H = 48;
let calWeek = null, calSel = null;
function weekStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
async function loadCal() {
  if (!calWeek) calWeek = weekStart(new Date());
  const end = new Date(calWeek); end.setDate(end.getDate() + 7);
  S.cal = await api(`/api/calendar?start=${isoLocal(calWeek)}&end=${isoLocal(end)}`);
  renderCal();
}
function renderCal() {
  const days = [...Array(7)].map((_, i) => { const d = new Date(calWeek); d.setDate(d.getDate() + i); return d; });
  const today = new Date().toDateString();
  $("#calTitle").textContent = `${days[0].getMonth() + 1} 月 ${days[0].getDate()} 日 – ${days[6].getMonth() + 1} 月 ${days[6].getDate()} 日`;
  $("#calDays").innerHTML = `<span></span>` + days.map(d => `<div class="${d.toDateString() === today ? "today" : ""}">周${WEEK[d.getDay()]}<b>${d.getDate()}</b></div>`).join("");
  let html = `<div class="cal-hours">${[...Array(24)].map((_, h) => `<div style="top:${h * HOUR_H}px">${pad(h)}:00</div>`).join("")}</div>`;
  days.forEach((d, i) => {
    const key = isoLocal(d).slice(0, 10);
    const evs = S.cal.filter(e => e.start.slice(0, 10) === key);
    html += `<div class="cal-col ${d.toDateString() === today ? "today" : ""}" data-day="${key}">` + evs.map(e => {
      const s = new Date(e.start), en = new Date(e.end);
      const top = (s.getHours() + s.getMinutes() / 60) * HOUR_H, hgt = Math.max(22, (en - s) / 3600000 * HOUR_H - 2);
      const done = (e.recorded || []).length;
      return `<button class="cal-ev ${e.mode} ${done ? "done" : ""} ${calSel === e.id ? "sel" : ""}" data-eid="${e.id}" style="top:${top}px;height:${hgt}px">
        <b>${esc(e.title)}</b><span>${e.start.slice(11, 16)}–${e.end.slice(11, 16)}${done ? " · 已录" : ""}</span></button>`;
    }).join("") + `</div>`;
  });
  const now = new Date();
  if (days.some(d => d.toDateString() === now.toDateString())) {
    const i = days.findIndex(d => d.toDateString() === now.toDateString());
    html += `<div class="cal-now" style="top:${(now.getHours() + now.getMinutes() / 60) * HOUR_H}px;left:calc(56px + (100% - 56px) / 7 * ${i});width:calc((100% - 56px) / 7)"></div>`;
  }
  const grid = $("#calGrid"); grid.innerHTML = html;
  if (!grid.dataset.scrolled) { $("#calScroll").scrollTop = 8 * HOUR_H; grid.dataset.scrolled = 1; }
  $$("#calGrid .cal-col").forEach(col => col.onclick = e => {
    if (e.target.closest(".cal-ev")) return;
    const r = col.getBoundingClientRect(), h = Math.floor((e.clientY - r.top) / HOUR_H * 2) / 2;
    const s = new Date(col.dataset.day + "T00:00"); s.setMinutes(h * 60);
    editEvent(null, s);
  });
  $$("#calGrid .cal-ev").forEach(b => b.onclick = () => editEvent(S.cal.find(e => e.id === b.dataset.eid)));
  if (!calSel) renderCalSide();
}
function renderCalSide() {
  const up = S.cal.filter(e => e.end >= isoLocal(new Date())).slice(0, 6);
  $("#calSide").innerHTML = `<div class="h4">这周接下来</div>` + (up.length ? up.map(e => `<button class="up-row" data-eid="${e.id}">
      <span class="mono">${dayLabel(e.start)} ${e.start.slice(11, 16)}</span><span class="t">${esc(e.title)}</span><span class="hint">${MODE_NAME[e.mode]}</span></button>`).join("")
    : `<div class="hint" style="margin-top:8px">这周没有安排。点左边的空白时间，或右上角「安排会议」。</div>`) +
    `<div class="hint" style="margin-top:18px">到时间前会提醒你，点一下就用安排好的名称、人数、语言开始录，不用再临时填。</div>`;
  $$("#calSide [data-eid]").forEach(b => b.onclick = () => editEvent(S.cal.find(e => e.id === b.dataset.eid)));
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
  pick("#ceMode"); pick("#ceLang");
  const body = () => ({title: $("#ceTitle").value, start: `${$("#ceDate").value}T${$("#ceStart").value}`, end: `${$("#ceDate").value}T${$("#ceEnd").value}`,
    num_speakers: $("#ceNum").value, mode: $("#ceMode [aria-pressed=true]").dataset.m, language: $("#ceLang [aria-pressed=true]").dataset.l,
    translate: $("#ceTr").checked, remind: +$("#ceRemind").value, location: $("#ceLoc").value, note: $("#ceNote").value});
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
  const d = S.detail; if (!d?.subs) return;
  const t = v2a(vplayer.currentTime), i = subAt(t);
  if (i !== lastSub) {
    lastSub = i;
    const x = i >= 0 ? d.subs[i] : null;
    $("#vsSrc").textContent = x ? x[2] : "";
    $("#vsZh").textContent = x && x[3] && x[3] !== x[2] ? x[3] : "";
    $("#vsMeta").textContent = x ? clock(x[0]) : "";
  }
  const ph = $("#playhead"), D = d.duration;
  if (ph && D) { ph.hidden = false; ph.style.left = t / D * 100 + "%"; }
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
  $("#notesSub").textContent = hk?.ok === false ? `冒出个想法就说两句。常用快捷键都被别的程序占用了，只能点按钮` :
    `冒出个想法就说两句，我来记、起标题、打标签。在任何窗口按 ${hk?.label || "Ctrl+Alt+Space"} 开始 / 结束`;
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
      <span class="acts">${n.audio ? `<button class="btn gh sm" data-act="play">${notePlaying === n.id ? "停止" : "播放"}</button>` : ""}<button class="btn gh sm" data-act="copy">复制</button>
        ${n.status === "error" || n.status === "empty" ? `<button class="btn gh sm" data-act="retry">重试</button>` : ""}<button class="btn gh sm" data-act="del">删除</button></span></div>`;
  });
  $("#noteList").innerHTML = html;
  $$("#noteList .note").forEach(row => {
    const id = row.dataset.id, n = items.find(x => x.id === id);
    row.querySelector('[data-act="play"]') && (row.querySelector('[data-act="play"]').onclick = () => {
      if (notePlaying === id) { player.pause(); notePlaying = null; return loadNotes(); }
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
  $("#vpNames").innerHTML = S.vp.map(v => `<option value="${esc(v.name)}">`).join("");
  if (silent && S.page !== "voice") return;
  $("#vlist").innerHTML = S.vp.length ? `<div class="card">${S.vp.map((v, i) => `<div class="vrow">${avatar(v.name, i)}<span>${esc(v.name)}</span>
      <span class="mono">${v.count} 段声音</span><span class="acts"><button class="btn gh sm" data-vren="${esc(v.name)}">改名</button><button class="btn gh sm" data-del="${esc(v.name)}">删除</button></span></div>`).join("")}</div>
      <div class="src-note" style="margin-top:12px">同一个人在越多场会议里被确认，认得越准</div>`
    : `<div class="card state-card"><h3>还没有声纹</h3><p>会议整理完后，给发言人填上名字，声音就会存进来。</p></div>`;
  $$("[data-vren]").forEach(b => b.onclick = () => {
    const old = b.dataset.vren, span = b.closest(".vrow").children[1];
    const inp = document.createElement("input"); inp.className = "inp"; inp.value = old; inp.maxLength = 30;
    span.replaceWith(inp); inp.focus(); inp.select();
    let done = false;
    const commit = async ok => {
      if (done) return; done = true;
      const name = inp.value.trim();
      if (!ok || !name || name === old) { loadVoiceprints(); return; }
      const merge = S.vp.some(v => v.name === name);
      if (merge && !await ask(`把「${old}」合并到「${name}」？`, "两个声纹会合成一个人，过去会议里的名字也会一起改。", "合并")) { loadVoiceprints(); return; }
      try {
        const r = await api(`/api/voiceprints/${encodeURIComponent(old)}/rename`, {method: "POST", body: {name}});
        toast(`${r.merged ? `已合并到 ${name}` : `已改成 ${name}`}${r.meetings ? `，${r.meetings} 场会议里的名字也一起改了` : ""}`);
        loadMeetings(); if (S.selected) loadDetail(S.selected, true);
      } finally { loadVoiceprints(); }
    };
    inp.onkeydown = e => { if (e.key === "Enter") commit(true); if (e.key === "Escape") commit(false); };
    inp.onblur = () => commit(true);
  });
  $$("[data-del]").forEach(b => b.onclick = async () => {
    if (!await ask(`删除「${b.dataset.del}」的声纹？`, "以后的会议里不会再自动认出这个人，会显示成“说话人 N”。")) return;
    await api(`/api/voiceprints/${encodeURIComponent(b.dataset.del)}`, {method: "DELETE"});
    toast(`已删除 ${b.dataset.del} 的声纹`); loadVoiceprints();
  });
}
let provEditing = null;
function hasAI() { return !!(S.settings?.providers || []).find(p => p.id === S.settings.active_provider && p.ready); }
function renderAiSettings(cfg) {
  S.settings = cfg;
  const list = $("#provList");
  list.innerHTML = cfg.providers.length ? cfg.providers.map(p => `<div class="prov-row ${p.id === cfg.active_provider ? "active" : ""}" data-pid="${esc(p.id)}">
      <span class="radio" title="用这个"></span>
      <span><span class="nm">${esc(p.name)}</span><span class="mono">${esc(p.model || "未选模型")}</span></span>
      ${p.ready ? `<span class="st ok">${esc(p.key_hint)}</span>` : `<span class="st need">未填 Key</span>`}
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
    <div class="field"><span>模型</span><div class="row-inline"><input class="inp mono" id="peModel" list="peModels" value="${esc(p.model || "")}" placeholder="${esc(preset.model_hint || "模型名")}" spellcheck="false">
      <button class="btn sec" id="peList">获取模型列表</button></div><datalist id="peModels">${(preset.models || []).map(m => `<option value="${esc(m)}">`).join("")}</datalist></div>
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
    <div class="acts"><button class="btn pri" id="peSave">保存</button><button class="btn sec" id="peTest">保存并测试</button>
      <span class="grow"></span><button class="btn gh" id="peDel">删除</button><button class="btn gh" id="peClose">收起</button></div>`;
  box.hidden = false;
  const setMode = v => { $$("#peProxy button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === v)); $("#peProxyUrl").hidden = v !== "custom"; };
  setMode(proxyMode);
  const setCur = c => $$("#peCur button").forEach(b => b.setAttribute("aria-pressed", b.dataset.c === c));
  setCur(p.currency || (p.protocol === "anthropic" || ["openai", "openrouter"].includes(p.preset) ? "$" : "¥"));
  $$("#peCur button").forEach(b => b.onclick = () => setCur(b.dataset.c));
  $$("#peProxy button").forEach(b => b.onclick = () => setMode(b.dataset.v));
  const form = () => {
    const mode = $("#peProxy [aria-pressed=true]").dataset.v;
    const body = {name: $("#peName").value, base_url: $("#peBase").value, model: $("#peModel").value,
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
      $("#peModels").innerHTML = r.models.map(m => `<option value="${esc(m)}">`).join("");
      toast(`拿到 ${r.models.length} 个模型，点模型框选择`); $("#peModel").focus();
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
async function loadSettings() {
  renderHotkey();
  loadStorage().catch(() => {});
  loadAccounts().catch(() => {});
  loadUsage().catch(() => {});
  loadAgent().catch(() => {});
  api("/api/mobile").then(renderMobile).catch(() => {});
  const cfg = await api("/api/settings");
  renderAiSettings(cfg);
  $$("#langSeg [data-lang]").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === cfg.language));
  const h = await api("/api/hotwords");
  if (document.activeElement !== $("#hotwords")) $("#hotwords").value = h.words.join("\n");
  const st = S.state;
  $("#devInfo").textContent = (st.models === "ready" ? `${st.device === "GPU" ? "显卡加速（NVIDIA）" : "CPU（没有检测到可用显卡，会慢一些）"}` : "正在加载识别模型") + (st.version ? ` · 版本 ${st.version}` : "");
}
$$("#langSeg [data-lang]").forEach(b => b.onclick = async () => {
  await api("/api/settings", {method: "PUT", body: {language: b.dataset.lang}});
  $$("#langSeg [data-lang]").forEach(x => x.setAttribute("aria-pressed", x === b));
  toast(`识别语言改成了${b.textContent}，新的会议生效`);
});
$("#saveHot").onclick = async () => {
  const words = $("#hotwords").value.split("\n");
  const r = await api("/api/hotwords", {method: "PUT", body: {words}});
  toast(`已保存 ${r.words.length} 个热词，下次整理时生效`);
};

/* ---------------- 导入 ---------------- */
const scrim = $("#scrim");
let impTab = "file";
function setImpTab(t) {
  impTab = t;
  $$("#impTab [data-itab]").forEach(b => b.setAttribute("aria-pressed", b.dataset.itab === t));
  $("#impLink").hidden = t !== "link"; $("#impFile").hidden = t !== "file";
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
  toast(`开始下载「${vInfo.title}」，下完自动转文字${["en", "ja", "ko"].includes(vLang) || vLang === "auto" ? "，外语会翻译成中文" : ""}`);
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
addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); if (!scrim.classList.contains("on")) openImport(); drop.classList.add("over"); } });
addEventListener("dragleave", e => { if (!e.relatedTarget) drop.classList.remove("over"); });
addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files.length) upload([...e.dataTransfer.files]); });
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
function upload(files) {
  if (!files.length) return;
  const fd = new FormData(); files.forEach(f => fd.append("files", f));
  const xhr = new XMLHttpRequest();
  uploading = {name: files.length > 1 ? `${files[0].name} 等 ${files.length} 个文件` : files[0].name, pc: 0};
  renderQueue();
  xhr.upload.onprogress = e => { if (e.lengthComputable) { uploading.pc = e.loaded / e.total; renderQueue(); } };
  xhr.onload = () => {
    uploading = null;
    if (xhr.status === 200) toast(impTarget === "note" ? `已导入 ${files.length} 条想法，正在转文字` : `已加入整理队列：${files.length} 个文件`);
    else toast("上传失败：" + (JSON.parse(xhr.responseText || "{}").detail || xhr.status), true);
    renderQueue(); loadMeetings();
  };
  xhr.onerror = () => { uploading = null; toast("上传失败", true); renderQueue(); };
  xhr.open("POST", `/api/import?target=${impTarget}&language=${impTarget === "video" ? impLang : ""}`); xhr.send(fd);
}
const STAGE_PC = [["读取", .08], ["加载", .15], ["精校识别", .45], ["区分", .75], ["匹配", .9], ["完成", 1]];
function stagePc(j) {
  if (j.status === "done") return 1; if (j.status === "queued") return 0;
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
addEventListener("pywebviewready", () => {
  $("#wc").hidden = false;
  $$(".drag").forEach(el => { el.classList.add("pywebview-drag-region"); el.ondblclick = () => window.pywebview.api.toggle_maximize(); });
  $$("#wc [data-w]").forEach(b => b.onclick = () => window.pywebview.api[b.dataset.w]());
});

/* ---------------- 启动 ---------------- */
setMode(mode);
buildLanes();
connect();
loadDevices().catch(() => {});
loadMeetings().catch(() => {});
loadVoiceprints(true).catch(() => {});
api("/api/settings").then(c => { S.settings = c; renderRecLang(); }).catch(() => {});
renderUpNext(); renderImpTarget();
api("/api/calendar/now").then(xs => { if (xs[0] && !(xs[0].meetings || []).length) showEventBanner(xs[0]); }).catch(() => {});
