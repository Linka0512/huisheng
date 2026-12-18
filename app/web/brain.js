/* 会声 · 脑暴：左边说话（语音转文字），右边画布（AI 整理成导图 / 逻辑链，指出漏洞；你可以固定确认过的内容） */
const B = {sid: null, s: null, partial: null, sel: null, view: {x: 40, y: 40, z: 1}, moved: false, level: 0, t: 0};
const NW = 196, GX = 54, GY = 14, IND = 26;

/* ---------- 进入 / 切换 ---------- */
let brainLoad = 0;
const brainDrafts = new Map();
async function openBrain(sid) {
  const request = ++brainLoad;
  if (!sid) {
    const list = await api("/api/brain?kind=brainstorm");
    sid = localStorage.getItem("brain") && list.some(x => x.id === localStorage.getItem("brain")) ? localStorage.getItem("brain") : list[0]?.id;
    if (request !== brainLoad) return;
    if (!sid) sid = (await api("/api/brain", {method: "POST", body: {}})).id;
  }
  const session = await api(`/api/brain/${sid}`);
  if (request !== brainLoad) return;
  if (B.sid) brainDrafts.set(B.sid, $("#brType").value);
  B.sid = sid; localStorage.setItem("brain", sid);
  B.sel = null; B.partial = null; B.moved = false;
  B.s = session;
  $("#brType").value = brainDrafts.get(sid) || "";
  $("#brCheck").disabled = diReview.pending.has(sid);
  brainView = "ideas";
  diReview.mode = "explore";
  $("#brIdeas").scrollTop = 0;
  renderBrainAll();
}
async function newBrain() {
  const s = await api("/api/brain", {method: "POST", body: {}});
  await openBrain(s.id);
  $("#brType").focus();
}
$$("[data-brmode]").forEach(b => b.onclick = () => go(b.dataset.brmode));
$("#brNew").onclick = async () => {
  $("#brNew").disabled = true;
  try { await newBrain(); } finally { $("#brNew").disabled = false; }
};
$("#brHistory").onclick = async e => {
  const anchor = e.currentTarget;
  const list = await api("/api/brain?kind=brainstorm");
  openMenu(anchor, `<div class="mt">脑暴记录</div>` + list.map(x => `<div class="br-hrow"><button data-open="${x.id}" ${x.id === B.sid ? 'aria-current="true"' : ""}>
      <span>${esc(x.title)}</span><em>${x.created.slice(0, 19).replace("T", " ")} · ${x.lines} 条记录 · ${x.ideas ?? x.nodes} 个点子</em></button>
      <button class="del" data-del="${x.id}" title="删除">×</button></div>`).join(""), menu => {
    menu.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { closeMenu(); openBrain(b.dataset.open); });
    menu.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      closeMenu();
      const x = list.find(y => y.id === b.dataset.del);
      if (!await ask(`删除「${x.title}」？`, "将永久删除这次脑暴的录音、文字、画布和所有点子，包括已保留的点子。")) return;
      await api(`/api/brain/${x.id}`, {method: "DELETE"});
      if (x.id === B.sid) { localStorage.removeItem("brain"); await openBrain(); }
      else anchor.click();
    });
  });
};
// 请求返回时，用户可能已经切换到了另一场脑暴。
async function updateBrain(url, options) {
  const session = await api(url, options);
  if (session.id !== B.sid) return false;
  B.s = session;
  return true;
}
$("#brTitle").onchange = async () => { await updateBrain(`/api/brain/${B.sid}`, {method: "PUT", body: {title: $("#brTitle").value}}); };
$("#brTitle").onkeydown = e => { if (e.key === "Enter") e.target.blur(); };

/* ---------- 左边：说话、记录、问题 ---------- */
$("#brMic").onclick = async () => {
  if (!B.s) return;
  if (!B.s.listening && S.state.models !== "ready") { toast("识别模型还在加载，请稍等", true); return; }
  await updateBrain(`/api/brain/${B.sid}/listen`, {method: "POST", body: {on: !B.s.listening}});
  renderBrainLeft();
};
$("#brOrg").onclick = async () => {
  if (await updateBrain(`/api/brain/${B.sid}/organize`, {method: "POST"})) {
    showBrainView("outline");
    renderBrainAll();
  }
};
$("#brAuto").onclick = async () => { await updateBrain(`/api/brain/${B.sid}`, {method: "PUT", body: {auto: !B.s.auto}}); renderBrainLeft(); };
async function brSend() {
  const inp = $("#brType"), text = inp.value.trim(); if (!text) return;
  const sid = B.sid;
  if (!sid || $("#brSend").disabled) return false;
  $("#brSend").disabled = true;
  try {
    const current = await updateBrain(`/api/brain/${sid}/text`, {method: "POST", body: {text}});
    if (current && inp.value.trim() === text) inp.value = "";
    if (brainDrafts.get(sid)?.trim() === text) brainDrafts.delete(sid);
    if (current) renderBrainAll();
    return current;
  } finally { $("#brSend").disabled = false; }
}
$("#brType").onkeydown = e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("#brExplore").click(); } };
$("#brSend").onclick = brSend;

function renderBrainLeft() {
  const s = B.s; if (!s) return;
  renderBrainImport(s);
  refreshConnections(s);
  const on = s.listening;
  $("#brMic").classList.toggle("on", on);
  $("#brMic").innerHTML = on ? `<span class="sq"></span>停` : `<span class="dot"></span>${s.lines.length ? "接着说" : "开始说"}`;
  $("#brMicInfo").hidden = !on;
  $("#brAuto").setAttribute("aria-pressed", !!s.auto);
  const refs = s.meeting_refs || [];
  $("#brSources").textContent = refs.length ? `会议引用 · ${refs.length}` : "引用会议";
  $("#brOrg").disabled = s.organizing || !(s.lines.length || refs.length || s.nodes.length || s.divergence?.ideas.length);
  $("#brOrg").innerHTML = s.organizing ? `<span class="pd run"></span>整理中…` : "整理为大纲";
  $("#brHint").textContent = !hasAI() ? "先在设置里添加 AI 模型，才能整理成图"
    : s.organizing ? "AI 正在整理，你可以接着说"
    : s.pending ? `${s.pending} 字待整理` : "";
  // 记录
  const feed = $("#brFeed"), stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  const upto = s.organized_upto || 0;
  feed.innerHTML = (s.lines.length ? s.lines.map((ln, i) => `<div class="bl-row ${i >= upto ? "fresh" : ""}" data-lid="${ln.id}">
      <span class="mono">${clock(ln.t)}</span><div>${ln.src === "ai" ? `<b class="rt-author">${esc(ln.role)} · ${esc(ln.model)}</b>` : ""}<p title="双击修改">${hiKey(ln.text)}</p></div>${ln.src === "text" ? "<em>打字</em>" : ln.src === "import" ? "<em>导入</em>" : ""}</div>`).join("")
    : "") +
    (B.partial ? `<div class="bl-row partial"><span class="mono">${clock(B.partial.t)}</span><p>${esc(B.partial.text)}</p></div>` : "");
  if (stick) feed.scrollTop = feed.scrollHeight;
  $$("#brFeed .bl-row[data-lid] p").forEach(p => p.ondblclick = () => {
    const lid = p.closest(".bl-row").dataset.lid, ln = s.lines.find(x => x.id === lid);
    p.textContent = ln.text; p.contentEditable = "true"; p.focus();
    const done = async ok => {
      p.contentEditable = "false"; p.onblur = p.onkeydown = null;
      if (ok && p.textContent.trim() !== ln.text) await updateBrain(`/api/brain/${B.sid}/lines/${lid}`, {method: "PUT", body: {text: p.textContent}});
      renderBrainLeft();
    };
    p.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); done(true); } if (e.key === "Escape") done(false); };
    p.onblur = () => done(true);
  });
  // 问题
  const qs = s.questions.filter(q => q.status === "open"), solved = s.questions.filter(q => q.status === "resolved").length;
  $(".br-qs").hidden = !qs.length;
  $("#brQn").textContent = qs.length || "";
  $("#brQs").innerHTML = qs.length ? qs.map(q => `<div class="bq" data-q="${q.id}" data-node="${esc(q.node)}">
      <p>${esc(q.text)}</p>${q.node && nodeOf(q.node) ? `<span class="bq-n">关于「${esc(nodeOf(q.node).label)}」</span>` : ""}
      <span class="bq-a"><button class="btn gh sm" data-qs="resolved" title="已经想清楚了">想清楚了</button><button class="btn gh sm" data-qs="dismissed" title="这条不用管">忽略</button></span></div>`).join("")
    : `<div class="hint">${s.rounds ? "暂时没发现明显的漏洞" : "整理的时候，AI 会把思路里的矛盾、跳步、缺的前提列在这里"}${solved ? `（已想清楚 ${solved} 条）` : ""}</div>`;
  $$("#brQs .bq").forEach(el => {
    el.onmouseenter = () => $(`.bn[data-id="${el.dataset.node}"]`)?.classList.add("qhl");
    el.onmouseleave = () => $$(".bn.qhl").forEach(x => x.classList.remove("qhl"));
    el.onclick = e => { if (e.target.closest("button")) return; if (el.dataset.node) { selectNode(el.dataset.node); centerOn(el.dataset.node); } };
    el.querySelectorAll("[data-qs]").forEach(b => b.onclick = async () => {
      await updateBrain(`/api/brain/${B.sid}/questions/${el.dataset.q}`, {method: "PUT", body: {status: b.dataset.qs}});
      renderBrainLeft(); renderCanvas();
    });
  });
}
function renderBrainStatus() {
  const s = B.s; if (!s) return;
  $("#brStatus").innerHTML = s.organizing ? `<span class="pd run"></span>AI 正在整理…`
    : s.last_round ? `第 ${s.rounds} 轮整理 · ${s.last_round.slice(11, 16)}` : "";
}

/* ---------- 画布 ---------- */
function nodeOf(id) { return B.s?.nodes.find(n => n.id === id); }
function kidsOf(id) { return B.s.nodes.filter(n => (n.parent || "") === id); }
function renderCanvas() {
  const s = B.s, stage = $("#brNodes"); if (!s) return;
  $("#brEmpty").hidden = !!s.nodes.length;
  $("#brEmpty").innerHTML = `<b>从一个想法开始</b><button class="btn pri sm" id="brFirstIdea">添加第一个想法</button>`;
  $("#brFirstIdea").onclick = () => addChild("");
  const qn = {};
  s.questions.filter(q => q.status === "open").forEach(q => { qn[q.node] = (qn[q.node] || 0) + 1; });
  stage.innerHTML = s.nodes.map(n => `<div class="bn ${n.pinned ? "pin" : ""} ${!n.parent ? "root" : ""} ${n.round === s.rounds && s.rounds && n.by !== "user" ? "new" : ""} ${B.sel === n.id ? "sel" : ""}" data-id="${n.id}">
      <div class="bn-l">${esc(n.label)}</div>${n.note ? `<div class="bn-n">${esc(n.note)}</div>` : ""}
      ${n.pinned ? `<i class="bn-pin" title="已固定：AI 不会再改它">📌</i>` : ""}${qn[n.id] ? `<i class="bn-q" title="AI 对这里有疑问">?</i>` : ""}</div>`).join("");
  layout();
  bindNodes();
  if (!B.moved) fitView(); else applyView();
  renderNodeBar();
  renderBrainOutline();
}
function layout() {
  const s = B.s, el = {}, sz = {};
  $$("#brNodes .bn").forEach(x => { el[x.dataset.id] = x; });
  const h = id => el[id].offsetHeight;
  const chainItem = new Set();
  s.nodes.forEach(n => { if (n.parent && nodeOf(n.parent)?.mode === "chain") chainItem.add(n.id); });
  const size = n => {
    if (sz[n.id]) return sz[n.id];
    const ks = kidsOf(n.id), h0 = h(n.id);
    let r;
    if (!ks.length) r = {w: NW, h: h0};
    else if (n.mode === "chain") {
      const ss = ks.map(size);
      r = {w: NW + GX + ss.reduce((a, b) => a + b.w, 0) + GX * (ks.length - 1), h: Math.max(h0, ...ss.map(x => x.h))};
    } else if (chainItem.has(n.id)) {
      const ss = ks.map(size);
      r = {w: Math.max(NW, IND + Math.max(...ss.map(x => x.w))), h: h0 + GY + ss.reduce((a, b) => a + b.h, 0) + GY * (ks.length - 1)};
    } else {
      const ss = ks.map(size), kh = ss.reduce((a, b) => a + b.h, 0) + GY * (ks.length - 1);
      r = {w: NW + GX + Math.max(...ss.map(x => x.w)), h: Math.max(h0, kh)};
    }
    return (sz[n.id] = r);
  };
  const pos = {}, edges = [];
  const place = (n, x, y) => {
    const ks = kidsOf(n.id), h0 = h(n.id);
    if (!ks.length) { pos[n.id] = {x, y}; return; }
    if (n.mode === "chain") {
      pos[n.id] = {x, y};
      let cx = x + NW + GX, prev = n;
      ks.forEach(k => { place(k, cx, y); edges.push({a: prev.id, b: k.id, t: "chain"}); prev = k; cx += size(k).w + GX; });
    } else if (chainItem.has(n.id)) {
      pos[n.id] = {x, y};
      let cy = y + h0 + GY;
      ks.forEach(k => { place(k, x + IND, cy); edges.push({a: n.id, b: k.id, t: "down"}); cy += size(k).h + GY; });
    } else {
      const kh = ks.map(size).reduce((a, b) => a + b.h, 0) + GY * (ks.length - 1);
      pos[n.id] = {x, y: y + Math.max(0, (kh - h0) / 2)};
      let cy = y + Math.max(0, (h0 - kh) / 2);
      ks.forEach(k => { place(k, x + NW + GX, cy); edges.push({a: n.id, b: k.id, t: "list"}); cy += size(k).h + GY; });
    }
  };
  let oy = 0;
  s.nodes.filter(n => !n.parent).forEach(r => { place(r, 0, oy); oy += size(r).h + 40; });
  let W = 0, H = 0;
  Object.entries(pos).forEach(([id, p]) => { el[id].style.transform = `translate(${p.x}px,${p.y}px)`; W = Math.max(W, p.x + NW); H = Math.max(H, p.y + h(id)); });
  B.box = {w: W, h: H}; B.pos = pos;
  const anchor = id => Math.min(h(id), 46) / 2;
  const paths = edges.map(e => {
    const a = pos[e.a], b = pos[e.b]; if (!a || !b) return "";
    if (e.t === "down") {
      const x0 = a.x + 14, y0 = a.y + h(e.a), y1 = b.y + anchor(e.b);
      return `<path class="e down" d="M${x0},${y0} V${y1 - 6} Q${x0},${y1} ${x0 + 6},${y1} H${b.x}"/>`;
    }
    const x0 = a.x + NW, y0 = a.y + anchor(e.a), x1 = b.x, y1 = b.y + anchor(e.b);
    if (e.t === "chain") return `<path class="e chain" d="M${x0},${y0} L${x1 - 2},${y1}" marker-end="url(#brArrow)"/>`;
    const mx = (x0 + x1) / 2;
    return `<path class="e" d="M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}"/>`;
  }).join("");
  $("#brEdges").setAttribute("width", W + 40); $("#brEdges").setAttribute("height", H + 40);
  $("#brEdges").innerHTML = `<defs><marker id="brArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="ah"/></marker></defs>${paths}`;
}
function applyView() { const v = B.view; $("#brStage").style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`; $("#brZoom").textContent = Math.round(v.z * 100) + "%"; }
function fitView() {
  const c = $("#brCanvas").getBoundingClientRect(), b = B.box || {w: 1, h: 1};
  if (!b.w) { B.view = {x: 40, y: 40, z: 1}; applyView(); return; }
  const z = Math.min(1.1, Math.max(0.3, Math.min((c.width - 80) / b.w, (c.height - 110) / b.h)));
  B.view = {z, x: Math.max(40, (c.width - b.w * z) / 2), y: Math.max(60, (c.height - b.h * z) / 2)};
  applyView();
}
function centerOn(id) {
  if ($("#brCanvas").dataset.view === "ideas") showBrainView("outline");
  if ($("#brCanvas").dataset.view === "outline") { revealOutlineNode(id); return; }
  const p = B.pos?.[id]; if (!p) return;
  const c = $("#brCanvas").getBoundingClientRect(), z = B.view.z;
  B.view.x = c.width / 2 - (p.x + NW / 2) * z; B.view.y = c.height / 2 - (p.y + 20) * z; B.moved = true; applyView(); renderNodeBar();
}
$("#brFit").onclick = () => { B.moved = false; fitView(); renderNodeBar(); };
$("#brZin").onclick = () => zoomAt(1.2);
$("#brZout").onclick = () => zoomAt(1 / 1.2);
function zoomAt(f, cx, cy) {
  const c = $("#brCanvas").getBoundingClientRect(), v = B.view;
  cx = cx ?? c.width / 2; cy = cy ?? c.height / 2;
  const z = Math.min(2.5, Math.max(0.2, v.z * f));
  v.x = cx - (cx - v.x) * z / v.z; v.y = cy - (cy - v.y) * z / v.z; v.z = z; B.moved = true; applyView(); renderNodeBar();
}
$("#brCanvas").addEventListener("wheel", e => {
  if ($("#brCanvas").dataset.view !== "canvas" || e.target.closest("dialog,.br-view-switch")) return;
  e.preventDefault();
  const c = $("#brCanvas").getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - c.left, e.clientY - c.top);
  else { B.view.x -= e.deltaX; B.view.y -= e.deltaY; B.moved = true; applyView(); renderNodeBar(); }
}, {passive: false});
$("#brCanvas").addEventListener("mousedown", e => {        // 拖空白处平移
  if ($("#brCanvas").dataset.view !== "canvas" || e.target.closest("dialog,.br-view-switch,.bn,.br-tools,.br-nodebar,.br-empty button")) return;
  const sx = e.clientX, sy = e.clientY, v0 = {...B.view};
  let moved = false;
  const mv = ev => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true; B.view.x = v0.x + ev.clientX - sx; B.view.y = v0.y + ev.clientY - sy; if (moved) { B.moved = true; applyView(); renderNodeBar(); } };
  const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); if (!moved) { B.sel = null; renderCanvasSel(); } };
  addEventListener("mousemove", mv); addEventListener("mouseup", up);
});

/* ---------- 节点：选中、固定、改字、拖到别的节点下面 ---------- */
function selectNode(id) { B.sel = id; renderCanvasSel(); }
function renderCanvasSel() { $$("#brNodes .bn").forEach(x => x.classList.toggle("sel", x.dataset.id === B.sel)); renderNodeBar(); }
function bindNodes() {
  $$("#brNodes .bn").forEach(el => {
    const id = el.dataset.id;
    el.onmousedown = e => {
      if (e.button !== 0 || el.querySelector("[contenteditable=true]")) return;
      e.stopPropagation();
      const sx = e.clientX, sy = e.clientY; let drag = null, target = null;
      const mv = ev => {
        if (!drag && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 6) {
          drag = el.cloneNode(true); drag.classList.add("ghost"); document.body.appendChild(drag); el.classList.add("dragging");
        }
        if (!drag) return;
        drag.style.left = ev.clientX + 8 + "px"; drag.style.top = ev.clientY + 8 + "px";
        const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".bn:not(.ghost)");
        $$(".bn.drop").forEach(x => x.classList.remove("drop"));
        target = over && over.dataset.id !== id && !isAncestor(id, over.dataset.id) ? over.dataset.id : null;
        if (target) over.classList.add("drop");
      };
      const up = async () => {
        removeEventListener("mousemove", mv); removeEventListener("mouseup", up);
        if (!drag) { selectNode(id); return; }
        drag.remove(); el.classList.remove("dragging"); $$(".bn.drop").forEach(x => x.classList.remove("drop"));
        if (target && nodeOf(id).parent !== target) {
          if (!await updateBrain(`/api/brain/${B.sid}/nodes/${id}`, {method: "PUT", body: {parent: target}})) return;
          toast(`挪到了「${nodeOf(target).label}」下面`); renderCanvas();
        }
      };
      addEventListener("mousemove", mv); addEventListener("mouseup", up);
    };
    el.ondblclick = e => { e.stopPropagation(); editNode(id); };
  });
}
function isAncestor(a, b) {      // a 是不是 b 的祖先
  let p = nodeOf(b)?.parent;
  while (p) { if (p === a) return true; p = nodeOf(p)?.parent; }
  return false;
}
function renderNodeBar() {
  const bar = $("#brNodeBar"), n = B.sel && nodeOf(B.sel);
  if (!n || !B.pos?.[n.id]) { bar.hidden = true; return; }
  const p = B.pos[n.id], v = B.view;
  bar.hidden = false;
  bar.innerHTML = `<button data-a="pin" class="${n.pinned ? "on" : ""}" title="${n.pinned ? "取消固定" : "固定：确认过的内容，AI 之后不会再改"}">📌 ${n.pinned ? "已固定" : "固定"}</button>
    <button data-a="edit">编辑</button><button data-a="add">＋ 子项</button>
    <button data-a="mode" title="子项怎么排">${n.mode === "chain" ? "→ 链路" : "⋮ 并列"}</button>
    <button data-a="del" class="d">删除</button>`;
  const canvas = $("#brCanvas");
  bar.style.left = Math.max(8, Math.min(canvas.clientWidth - bar.offsetWidth - 8, v.x + p.x * v.z)) + "px";
  bar.style.top = Math.max(8, Math.min(canvas.clientHeight - bar.offsetHeight - 48, v.y + p.y * v.z - 40)) + "px";
  bar.querySelectorAll("[data-a]").forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const a = b.dataset.a, url = `/api/brain/${B.sid}/nodes/${n.id}`;
    if (a === "pin") { await updateBrain(url, {method: "PUT", body: {pinned: !n.pinned}}); toast(n.pinned ? "取消固定了" : "固定了，AI 之后不会再改它"); }
    if (a === "mode") await updateBrain(url, {method: "PUT", body: {mode: n.mode === "chain" ? "list" : "chain"}});
    if (a === "del") { if (!await updateBrain(url, {method: "DELETE"})) return; B.sel = null; toast("删掉了，它下面的内容挂到了上一级"); }
    if (a === "edit") return editNode(n.id);
    if (a === "add") return addChild(n.id);
    renderCanvas(); renderBrainLeft();
  });
}
const ideaDialog = $("#brIdeaDialog");
function showIdeaEditor(parent, node = null) {
  if (!B.s) return;
  const sid = B.sid, form = $("#brIdeaForm");
  $("#brIdeaHeading").textContent = node ? "编辑想法" : "添加想法";
  $("#brIdeaLabel").value = node?.label || "";
  $("#brIdeaNote").value = node?.note || "";
  const submit = form.querySelector("[type=submit]");
  submit.disabled = false;
  form.onsubmit = async e => {
    e.preventDefault();
    const label = $("#brIdeaLabel").value.trim(), note = $("#brIdeaNote").value.trim();
    if (!label || submit.disabled) return;
    submit.disabled = true;
    try {
      const base = `/api/brain/${sid}/nodes`;
      const session = await api(node ? `${base}/${node.id}` : base, {
        method: node ? "PUT" : "POST", body: node ? {label, note, pinned: true} : {label, note, parent}
      });
      if (sid === B.sid) {
        B.s = session;
        B.sel = node?.id || session.nodes.at(-1)?.id;
        renderBrainAll();
        if (B.sel) centerOn(B.sel);
      }
      ideaDialog.close();
    } finally {
      submit.disabled = false;
    }
  };
  ideaDialog.showModal();
  $("#brIdeaLabel").focus();
}
function editNode(id) { const n = nodeOf(id); if (n) showIdeaEditor(n.parent, n); }
function addChild(parent) { showIdeaEditor(parent || ""); }
$("#brAddIdea").onclick = () => addChild(B.sel);
$("#brIdeaCancel").onclick = () => ideaDialog.close();

/* ---------- 导出 ---------- */
$("#brExport").onclick = e => openMenu(e.currentTarget, `<div class="mt">导出脑暴</div>
    <button data-x="copy_image">复制成图片<span class="mhint">直接粘贴到微信、飞书</span></button>
    <button data-x="image">保存图片（PNG）</button><button data-x="md">保存 Markdown 文件</button><button data-x="md_text">复制 Markdown 大纲</button>`,
  menu => menu.querySelectorAll("[data-x]").forEach(b => b.onclick = async () => {
    const kind = b.dataset.x; closeMenu();
    const sid = B.sid;
    const ideasView = $("#brCanvas").dataset.view === "ideas";
    if (kind.includes("image")) {
      if (ideasView && diReview.mode === "review" && !B.s.idea_review) { toast("请先分析原话",true); return; }
      if ((!ideasView || diReview.mode !== "review") && !(ideasView ? B.s.divergence?.ideas : B.s.nodes)?.length) { toast("这里还没有想法",true); return; }
    }
    const body = {kind};
    if (kind.includes("image") && ideasView) {
      Object.assign(body, await divergenceImage());
    } else if (kind.includes("image")) {
      toast("正在生成图片…");
      const pad = 40, bx = B.box;
      body.html = `<div style="position:absolute;left:${pad}px;top:${pad}px">${$("#brStage").innerHTML}</div>`;
      body.width = Math.ceil(bx.w + pad * 2); body.height = Math.ceil(bx.h + pad * 2);
    }
    const r = await api(`/api/brain/${sid}/export`, {method: "POST", body});
    if (kind === "md_text") { await copyText(r.text); toast("已复制 Markdown 大纲"); }
    else if (kind === "copy_image") toast("图片已复制，可以直接粘贴");
    else toast(`已保存：${r.path.split(/[\\/]/).pop()}`);
  }));

/* ---------- 事件 ---------- */
function renderBrainAll() {
  if (!B.s) return;
  if (document.activeElement !== $("#brTitle")) $("#brTitle").value = B.s.title || "";
  $("#brTitle").placeholder = "未命名脑暴";
  renderBrainLeft(); renderCanvas(); renderBrainStatus();
}
const _handleBase = handle;
handle = m => {
  if (!m.type?.startsWith("brain")) return _handleBase(m);
  if (m.type === "brain" && m.session && S.page === "roundtable") {
    document.dispatchEvent(new CustomEvent("roundtable:session", {detail:m.session}));
  }
  if (m.type === "brain_tick") {
    if (m.id !== B.sid) return;
    $("#brClock").textContent = clock(m.t);
    $("#brMeter").style.width = Math.min(100, Math.sqrt(m.level) * 260) + "%";
    return;
  }
  if ((m.session?.id || m.id) !== B.sid) return;
  if (m.type === "brain_partial") { B.partial = m.partial; if (S.page === "brain") renderBrainLeft(); }
  if (m.type === "brain_line") {
    B.partial = null;
    if (B.s && !B.s.lines.some(x => x.id === m.line.id)) { B.s.lines.push(m.line); B.s.pending = (B.s.pending || 0) + m.line.text.length; }
    if (S.page === "brain") renderBrainLeft();
  }
  if (m.type === "brain") {
    const before = B.s?.rounds;
    B.s = {...m.session, lines: m.session.lines};
    if (S.page === "brain") { renderBrainLeft(); renderBrainStatus(); renderCanvas(); }
    if (before != null && B.s.rounds > before) {
      const nq = B.s.questions.filter(q => q.status === "open" && q.round === B.s.rounds).length;
      if (S.page === "brain" && nq) toast(`整理好了，AI 有 ${nq} 个问题想问你`);
    }
  }
  if (m.type === "brain_error") toast(m.error, true);
};
addEventListener("resize", () => { if (S.page === "brain" && !B.moved) fitView(); });
