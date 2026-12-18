/* 大纲直接读取当前脑暴的节点与问题，编辑复用画布的表单。 */
let brainView = "ideas";
let outlineSession = null;
const outlineClosed = new Set();
const outline = $("#brOutline");

function renderBrainOutline() {
  $("#brCanvas").dataset.view = brainView;
  renderDivergence(brainView === "ideas");
  outline.hidden = brainView !== "outline";
  const mode = brainView === "ideas" ? diReview.mode : brainView;
  $("[data-brview=ideas]").setAttribute("aria-pressed", mode === "explore");
  $("#brKept").setAttribute("aria-pressed", mode === "kept");
  $("#brMore").value = ["explore","kept"].includes(mode) ? "" : mode;
  if (outline.hidden || !B.s) return;
  if (outlineSession !== B.sid) {
    outlineSession = B.sid;
    outlineClosed.clear();
    outline.scrollTop = 0;
  }
  const nodes = B.s.nodes, branches = new Map(), questions = new Map();
  const nodeIds = new Set(nodes.map(n => n.id));
  for (const n of nodes) {
    const parent = nodeIds.has(n.parent) ? n.parent : "";
    if (!branches.has(parent)) branches.set(parent, []);
    branches.get(parent).push(n);
  }
  for (const q of B.s.questions.filter(q => q.status === "open")) {
    const id = nodeIds.has(q.node) ? q.node : "";
    if (!questions.has(id)) questions.set(id, []);
    questions.get(id).push(q.text);
  }
  function questionList(id) {
    const qs = questions.get(id) || [];
    return qs.length ? `<ul class="bo-questions" aria-label="待解决问题">${qs.map(q => `<li><b>待讨论</b> ${esc(q)}</li>`).join("")}</ul>` : "";
  }
  function row(n) {
    const children = branches.get(n.id) || [], closed = outlineClosed.has(n.id);
    const label = esc(n.label);
    const toggle = children.length ? `<button data-bo="toggle" aria-expanded="${!closed}" aria-label="${closed ? "展开" : "收起"}${label}">${closed ? "▸" : "▾"}</button>` : '<span class="bo-leaf">·</span>';
    return `<li data-bo-node="${esc(n.id)}"><div class="bo-line">${toggle}<strong>${label}</strong>
      <span class="bo-actions"><button data-bo="edit">编辑</button><button data-bo="add">＋ 子项</button></span></div>
      ${n.note ? `<p class="bo-note">${esc(n.note)}</p>` : ""}${questionList(n.id)}
      ${children.length && !closed ? `<div class="bo-relation">${n.mode === "chain" ? "逻辑链" : "并列想法"}</div>
        <ul class="${n.mode === "chain" ? "bo-chain" : "bo-children"}">${children.map(row).join("")}</ul>` : ""}</li>`;
  }
  const focused = outline.contains(document.activeElement) && document.activeElement;
  const prevNode = focused?.closest?.("[data-bo-node]")?.dataset.boNode, prevAction = focused?.dataset?.bo;
  const top = outline.scrollTop;
  const roots = branches.get("") || [];
  outline.innerHTML = (roots.length ? `<ul class="bo-roots">${roots.map(row).join("")}</ul>` :
    '<div class="bo-empty"><button class="btn pri" data-bo="first">添加第一个想法</button></div>') + questionList("");
  if (prevNode && prevAction) outline.querySelector(`[data-bo-node="${CSS.escape(prevNode)}"] > .bo-line [data-bo="${CSS.escape(prevAction)}"]`)?.focus({preventScroll:true});
  outline.scrollTop = top;
}
function revealOutlineNode(id) {
  let parent = nodeOf(id)?.parent;
  while (parent) { outlineClosed.delete(parent); parent = nodeOf(parent)?.parent; }
  renderBrainOutline();
  const row = outline.querySelector(`[data-bo-node="${CSS.escape(id)}"] > .bo-line`);
  row?.querySelector('[data-bo="edit"]')?.focus({preventScroll:true});
  row?.scrollIntoView({block:"nearest"});
}
outline.onclick = event => {
  const button = event.target.closest("[data-bo]");
  if (!button) return;
  const id = button.closest("[data-bo-node]")?.dataset.boNode;
  if (button.dataset.bo === "first") { addChild(""); return; }
  B.sel = id;
  if (button.dataset.bo === "edit") editNode(id);
  if (button.dataset.bo === "add") addChild(id);
  if (button.dataset.bo === "toggle") {
    if (outlineClosed.has(id)) outlineClosed.delete(id); else outlineClosed.add(id);
    renderBrainOutline();
  }
};
function showBrainView(mode) {
  brainView = ["outline","canvas"].includes(mode) ? mode : "ideas";
  diReview.mode = mode;
  $("#brIdeas").scrollTop = 0;
  if (B.s) renderCanvas();
}
$("[data-brview=ideas]").onclick = () => showBrainView("explore");
$("#brKept").onclick = () => showBrainView("kept");
$("#brMore").onchange = e => showBrainView(e.target.value || "explore");
renderBrainOutline();
