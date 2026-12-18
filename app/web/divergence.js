/* 每个点子都是独立入口；点击关联可在不同主题之间跳转。 */
const di = {sid:"", selected:"", generating:new Set()};
const diDialog = document.createElement("dialog");
diDialog.className = "idea-dialog";
document.body.append(diDialog);
const diGraph = () => B.s?.divergence || {ideas:[], links:[], round:0};
const diSelected = () => diGraph().ideas.find(n => n.id === di.selected);
const failedExplorations = new Map();

async function startFromNote(text, button) {
  if (!text.trim() || button.disabled) return;
  button.disabled = true;
  try {
    const session = await api("/api/brain", {method:"POST", body:{seed:text}});
    if (S.page !== "notes") return;
    const draft = $("#noteExplore textarea");
    if (button.form && draft.value === text) draft.value = "";
    await go("brain", session.id);
    if (B.sid === session.id && S.page === "brain") await exploreIdeas();
  } finally { button.disabled = false; }
}
$("#noteExplore").onsubmit = event => {
  event.preventDefault();
  Studio.jot();
};
$("#brExplore").onclick = () => exploreIdeas();

async function exploreIdeas(focus = "") {
  const sid = B.sid;
  if (!sid || di.generating.has(sid) || B.s.diverging || $("#brSend").disabled) return;
  if (!focus && !$("#brType").value.trim() && !B.s.lines.length && !B.s.meeting_refs?.length && !diGraph().ideas.length) {
    $("#brType").focus();
    toast("先写下一个想法，或引用会议");
    return;
  }
  di.generating.add(sid);
  failedExplorations.delete(sid);
  showBrainView("explore");
  try {
    if ($("#brType").value.trim() && !await brSend()) return;
    await diUpdate(sid, {op:"explore", focus});
    if (B.sid === sid && diReview.mode === "explore") $("#brIdeas").scrollTop = 0;
  } catch (err) {
    failedExplorations.set(sid, {message:err.message, focus});
  } finally {
    di.generating.delete(sid);
    if (B.sid === sid) renderBrainOutline();
  }
}

function renderExploration() {
  const kept = diReview.mode === "kept";
  const busy = di.generating.has(B.sid) || B.s.diverging;
  const failure = failedExplorations.get(B.sid);
  const notice = $("#diNotice");
  notice.innerHTML = busy ? '<span class="pd run"></span>正在从四个角度寻找新方向…'
    : failure ? `<span>${esc(failure.message)}</span><button class="btn sec sm" data-ex="retry">重试</button>${hasAI() ? "" : '<button class="btn gh sm" data-ex="settings">配置模型</button>'}` : "";
  const groups = new Map();
  for (const idea of diGraph().ideas) {
    if (kept && !idea.kept) continue;
    const round = idea.round || 0;
    if (!groups.has(round)) groups.set(round, []);
    groups.get(round).push(idea);
  }
  const box = $("#diRounds");
  if (!groups.size) {
    box.innerHTML = kept ? '<p class="hint">这一场脑暴还没有保留的点子。</p>'
      : busy || failure ? "" : `<div class="ex-empty"><h2>换个角度想一想</h2>
        <dl><dt>换位思考</dt><dd>谁的需求容易被忽略？</dd>
        <dt>反过来想</dt><dd>哪个假设一旦不成立，结论就会变？</dd>
        <dt>连接线索</dt><dd>哪两件看似无关的事，可以合在一起？</dd>
        <dt>最小实验</dt><dd>今天能做什么，来验证这个想法？</dd></dl></div>`;
    return;
  }
  const open = new Set($$("#diRounds details[open]").map(el => el.dataset.round));
  const latest = Math.max(...groups.keys());
  if (box.dataset.sid !== B.sid || box.dataset.latest !== String(latest)) open.clear();
  box.dataset.sid = B.sid;
  box.dataset.latest = latest;
  box.innerHTML = [...groups].sort(([a],[b]) => b-a).map(([round, ideas], i) => {
    const title = round ? `第 ${round} 轮` : "已有点子";
    const origin = ideas[0].origin;
    return `<details data-round="${round}" ${i === 0 || kept || open.has(String(round)) ? "open" : ""}>
      <summary>${title}${origin ? " · " + esc(origin) : ""}</summary>
      ${ideas.map(n => `<article data-idea="${esc(n.id)}">
        <div class="ex-angle">${esc(n.theme || "点子")}</div>
        <div><h3>${esc(n.label)}</h3><p>${esc(n.note)}</p>
        ${n.question ? `<p class="ex-question">${esc(n.question)}</p>` : ""}
        <footer><button class="btn sec sm" data-ex="branch" ${busy ? "disabled" : ""}>沿这条继续</button>
        <button class="btn gh sm" data-ex="keep" aria-pressed="${!!n.kept}">${n.kept ? "已保留" : "保留"}</button>
        <button class="btn gh sm" data-ex="copy">复制</button>
        <button class="btn gh sm" data-ex="edit">编辑</button></footer></div></article>`).join("")}</details>`;
  }).join("");
}
$("#diExplore").onclick = async event => {
  const button = event.target.closest("[data-ex]");
  if (!button) return;
  const op = button.dataset.ex;
  if (op === "settings") { go("settings"); selectSettingsPanel("providers"); return; }
  if (op === "retry") return exploreIdeas(failedExplorations.get(B.sid)?.focus);
  const id = button.closest("[data-idea]").dataset.idea;
  const n = diGraph().ideas.find(idea => idea.id === id);
  if (!n) return;
  if (op === "branch") return exploreIdeas(id);
  if (op === "edit") { di.selected = id; diEditor("edit"); }
  if (op === "copy") {
    await copyText([n.label, n.note, n.question].filter(Boolean).join("\n"));
    toast("已复制点子");
  }
  if (op === "keep") {
    button.disabled = true;
    try { await diUpdate(B.sid, {op:"keep", id, kept:!n.kept}); }
    finally { button.disabled = false; }
  }
};
function edgeText(edge, id) {
  return edge.kind === "related" ? "关联" : edge.source === id ? "后续" : "前置";
}
function renderDivergence(visible) {
  $("#brIdeas").hidden = !visible;
  if (!B.s) return;
  if (di.sid !== B.sid) {
    di.sid = B.sid; di.selected = "";
    diReview.mode = "explore";
    $("#diDirection").value = "";
    $("#brIdeas").scrollTop = 0;
  }
  const waiting = di.generating.has(B.sid) || B.s.diverging;
  $("#brExplore").disabled = !!waiting;
  $("#brExplore").textContent = waiting ? "发散中…" : diGraph().round ? "再发散一轮" : "发散想法";
  $("#brKept").textContent = "已保留 " + diGraph().ideas.filter(n => n.kept).length;
  if (!visible) return;
  if (renderIdeaReview()) return;
  const graph = diGraph(), n = diSelected();
  if (!n) di.selected = "";
  const busy = di.generating.has(B.sid) || B.s.diverging;
  $("#brIdeas [data-di=generate]").disabled = !!busy;
  $("#brIdeas [data-di=generate]").textContent = n ? "围绕此点发散" : "AI 发散";
  $("#diStatus").textContent = busy ? "正在提出新点子与关联…" : n ? "本轮焦点 · " + n.label : graph.round ? `已发散 ${graph.round} 轮` : "";
  drawIdeaMap(graph);
  if (!n) { $("#diInspector").replaceChildren(); return; }
  const byId = new Map(graph.ideas.map(x => [x.id,x]));
  const links = graph.links.filter(e => e.source === n.id || e.target === n.id);
  $("#diInspector").innerHTML = `<header><h3>${esc(n.label)}</h3><button class="btn gh sm" data-di="unfocus">取消焦点</button></header>
    <p>${esc(n.note)}</p><div class="di-actions"><button class="btn sec sm" data-di="comment">补充讨论</button>
    <button class="btn sec sm" data-di="link" ${graph.ideas.length < 2 ? "disabled" : ""}>连接其他点子</button>
    <button class="btn gh sm" data-di="edit">编辑</button><button class="btn gh sm" data-di="remove">删除</button></div>
    ${links.map(e => {
      const other=byId.get(e.source === n.id ? e.target : e.source);
      return other ? `<div class="di-connection"><button class="di-jump" data-di-focus="${esc(other.id)}">${edgeText(e,n.id)} · ${esc(other.label)} ↗</button>
      <p>${esc(e.note || "尚未填写关联理由")}</p><button class="btn gh sm" data-di-unlink="${esc(e.id)}">解除连接</button></div>` : "";
    }).join("")}
    ${n.comments.map(t => `<p class="di-comment">我的讨论 · ${esc(t)}</p>`).join("")}`;
}
async function diUpdate(sid, body) {
  const session = await api(`/api/brain/${sid}/divergence`, {method:"POST",body});
  if (B.sid === sid) { B.s = session; renderBrainAll(); }
}
function diEditor(op) {
  const n = diSelected(), sid = B.sid, graph = diGraph();
  const title = {add:"添加点子", edit:"编辑点子", comment:"补充讨论", link:"连接其他点子"}[op];
  const fields = op === "link"
    ? `<label>关系<select class="inp" name="kind"><option value="related">互相关联</option><option value="before">本点子先于对方</option><option value="after">对方是本点子的前置条件</option></select></label>
      <label>另一个点子<select class="inp" name="other">${graph.ideas.filter(x=>x.id!==n.id).map(x=>`<option value="${esc(x.id)}">${esc(x.label)}</option>`).join("")}</select></label>
      <label>连接的理由<textarea class="inp" name="note" rows="2"></textarea></label>`
    : op === "comment" ? '<label>想补充什么<textarea class="inp" name="text" rows="4" required></textarea></label>'
    : `<label>点子<input class="inp" name="label" value="${esc(op === "edit" ? n.label : "")}" required></label>
       <label>主题<input class="inp" name="theme" value="${esc(op === "edit" ? n.theme : "")}"></label>
       <label>说明<textarea class="inp" name="note" rows="3">${esc(op === "edit" ? n.note : "")}</textarea></label>`;
  diDialog.innerHTML = `<form><h2>${title}</h2>${fields}<p class="hint" role="status"></p><div class="idea-actions">
    <button class="btn gh" type="button">取消</button><button class="btn pri" type="submit">保存</button></div></form>`;
  diDialog.querySelector("[type=button]").onclick = () => diDialog.close();
  diDialog.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const form = e.target, submit = form.querySelector("[type=submit]");
    if (submit.disabled) return;
    submit.disabled = true;
    const body = {...Object.fromEntries(new FormData(form)), op, id:n?.id};
    if (op === "link") {
      body.source = body.kind === "after" ? body.other : n.id;
      body.target = body.kind === "after" ? n.id : body.other;
      if (body.kind === "after") body.kind = "before";
    }
    try { await diUpdate(sid, body);diDialog.close(); }
    catch (err) { form.querySelector("[role=status]").textContent = err.message; }
    finally { submit.disabled = false; }
  };
  diDialog.showModal();
}
$("#brIdeas").onclick = async event => {
  const button = event.target.closest("button,[data-di-focus]");
  if (!button || !B.s) return;
  if (button.closest("#diExplore")) return;
  const action = button.dataset.di, sid = B.sid;
  if (button.dataset.diFocus) {
    const jump = button.closest("#diInspector");
    di.selected = button.dataset.diFocus; renderDivergence(true);
    if (jump) centerIdea(di.selected);
    $("#diInspector").scrollIntoView({block:"nearest"});
  } else if (action === "fit") { fitIdeaMap();
  } else if (action === "in" || action === "out") { zoomIdeaMap(action === "in" ? 1.25 : .8);
  } else if (action === "unfocus") { di.selected = ""; renderDivergence(true); }
  else if (["add","edit","link","comment"].includes(action)) diEditor(action);
  else if (action === "generate") {
    if (di.generating.has(sid)) return;
    di.generating.add(sid); renderDivergence(true);
    try { await diUpdate(sid, {op:"generate", direction:$("#diDirection").value, focus:di.selected}); }
    catch (err) { toast(err.message,true); }
    finally { di.generating.delete(sid); if (B.sid === sid) renderDivergence(brainView === "ideas"); }
  } else if (action === "remove" && await ask("删除这个点子？","与它相关的讨论和连接也会删除。")) {
    await diUpdate(sid,{op:"remove",id:di.selected});
  } else if (button.dataset.diUnlink) await diUpdate(sid,{op:"unlink",id:button.dataset.diUnlink});
};
async function divergenceImage() {
  const graph=diGraph();
  layoutIdeas(graph);
  const report=diReview.mode==="review" && B.s.idea_review;
  const list = diReview.mode !== "graph";
  const width=list ? 1000 : Math.max(900,Math.min(2200,ideaMap.width+50));
  const scale=Math.min(1,(width-50)/ideaMap.width);
  const title=esc(B.s.title || "发散脑暴");
  let y=list ? 55 : 70+ideaMap.height*scale;
  const rows=[];
  function line(text,size=15) {
    for (const row of wrapIdeaText(text,width-60,size+"px sans-serif")) {
      y+=size+6;
      rows.push(`<text x="25" y="${y}" font-size="${size}">${esc(row)}</text>`);
    }
  }
  const names=new Map(graph.ideas.map(n=>[n.id,n.label]));
  if (report) {
    line("原话分析",20);
    if (!report.findings.length) line("未找到依据充分的结论。");
    for (const f of report.findings) {
      y+=12;line(f.kind+" · "+f.title,18);line(f.reason);
      for (const c of f.citations) line(reviewLabel(c)+"  「"+c.quote+"」",14);
    }
  }
  for (const n of report ? [] : graph.ideas) {
    if (diReview.mode === "kept" && !n.kept) continue;
    y+=10; line((n.theme ? n.theme+" · " : "")+n.label,18);
    if(n.note) line(n.note);
    if(n.question) line(n.question);
    for(const note of n.comments) line("讨论 · "+note);
  }
  for(const edge of list ? [] : graph.links) {
    y+=7;
    line(names.get(edge.source)+(edge.kind==="before" ? " → " : " ↔ ")+names.get(edge.target));
    if(edge.note) line(edge.note);
  }
  const height=Math.ceil(y+25);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="sans-serif" fill="${css("--fg")}"><rect width="100%" height="100%" fill="${css("--bg")}"/><text x="25" y="35" font-size="22">${title}</text><g transform="translate(25 50) scale(${scale})">${list ? "" : mapMarkup(graph,true)}</g>${rows.join("")}</svg>`;
  const ratio=Math.min(2,12000/height,Math.sqrt(20000000/(width*height)));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.floor(width*ratio));
  canvas.height=Math.max(1,Math.floor(height*ratio));
  const url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
  try {
    const img=new Image();
    img.src=url; await img.decode();
    canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
    return {graph_png:canvas.toDataURL("image/png").split(",")[1]};
  } finally { URL.revokeObjectURL(url); }
}
