const diReview = {mode:"explore", pending:new Set()};
const reviewDialog = document.createElement("dialog");
reviewDialog.className = "idea-dialog review-source";
reviewDialog.setAttribute("aria-label","引用原话");
document.body.append(reviewDialog);

function reviewLabel(row) {
  return row.label + (row.t == null ? "" : " · " + clock(row.t));
}

function renderIdeaReview() {
  const visible = diReview.mode === "review";
  $("#diReview").hidden = !visible;
  $("#diGraphPane").hidden = diReview.mode !== "graph";
  $("#diExplore").hidden = visible || diReview.mode === "graph";
  if (!$("#diExplore").hidden) {
    renderExploration();
    return true;
  }
  if (!visible) return false;
  const report=B.s.idea_review, busy=diReview.pending.has(B.sid);
  const action=$("#diAnalyze");
  action.disabled=busy;
  $("#brCheck").disabled=busy;
  action.textContent=busy ? "分析中…" : report ? "重新分析原话" : "分析原话";
  $("#diReviewInfo").textContent=report
    ? `${report.at.replace("T"," ")} · ${report.sampled ? "节选" : "分析"} ${report.analyzed} / ${report.available} 段原话`
    : "从录音、手记和关联会议的文字稿中寻找联系和待验证的问题。";
  const box=$("#diFindings");
  if (!report) {
    box.textContent = busy ? "正在核对原话与会议发言…" : "";
    return true;
  }
  if (!report.findings.length) {
    box.innerHTML='<p class="hint">这次分析没有找到依据充分的关联或待验证问题。补充具体事例后可以重新分析。</p>';
    return true;
  }
  const groups=[["原话之间的联系",["关联"]],["需要检查的推断",["可能矛盾","缺少前提","证据不足","遗漏视角","反例"]],["可以继续探索",["追问","验证"]]];
  box.innerHTML=groups.map(([title,kinds])=>{
    const cards=report.findings.map((f,i)=>kinds.includes(f.kind) ? `<article><small>${esc(f.kind)}</small>
      <h4>${esc(f.title)}</h4><p>${esc(f.reason)}</p>
      <div class="di-citations">${f.citations.map((c,j)=>`<button data-review-finding="${i}" data-review-citation="${j}" title="定位原话">
        <span>${esc(reviewLabel(c))} ↗</span><q>${esc(c.quote)}</q></button>`).join("")}</div></article>` : "").join("");
    return cards ? `<section><h3>${title}</h3>${cards}</section>` : "";
  }).join("");
  return true;
}
$("#brCheck").onclick=()=>{
  showBrainView("review");
  $("#diAnalyze").click();
};
$("#diAnalyze").onclick=async ()=>{
  const sid=B.sid;
  if (!sid || diReview.pending.has(sid)) return;
  diReview.pending.add(sid);
  renderIdeaReview();
  try {
    if ($("#brType").value.trim() && !await brSend()) return;
    await diUpdate(sid,{op:"review"});
  }
  catch (err) { toast(err.message,true); }
  finally {
    diReview.pending.delete(sid);
    $("#brCheck").disabled=diReview.pending.has(B.sid);
    if (B.sid===sid && brainView==="ideas") renderDivergence(true);
  }
};
$("#diFindings").onclick=async event=>{
  const button=event.target.closest("[data-review-citation]");
  if (!button) return;
  const sid=B.sid;
  const finding=button.dataset.reviewFinding, citation=button.dataset.reviewCitation;
  let context;
  try { context=await api(`/api/brain/${sid}/review/source?finding=${finding}&citation=${citation}`); }
  catch { return; }
  if (B.sid!==sid || S.page!=="brain") return;
  const {source,quote,before,after}=context, at=source.text.indexOf(quote);
  reviewDialog.innerHTML=`<h2>${esc(reviewLabel(source))}</h2>
    ${before ? `<p class="hint">${esc(before)}</p>` : ""}
    <p>${esc(source.text.slice(0,at))}<mark>${esc(quote)}</mark>${esc(source.text.slice(at+quote.length))}</p>
    ${after ? `<p class="hint">${esc(after)}</p>` : ""}
    <div class="idea-actions">${source.line || source.t!=null ? '<button class="btn sec" data-review-jump>定位到原文</button>' : ""}
    <button class="btn gh" data-review-close>关闭</button></div>`;
  reviewDialog.querySelector("[data-review-close]").onclick=()=>reviewDialog.close();
  const jump=reviewDialog.querySelector("[data-review-jump]");
  if (jump) jump.onclick=async()=>{
    reviewDialog.close();
    if (source.line) {
      const row=$$("#brFeed [data-lid]").find(r=>r.dataset.lid===source.line);
      if (row) highlightReviewRow(row);
    } else {
      go("meet");
      await loadDetail(source.meeting);
      if (S.detail?.id!==source.meeting) return;
      S.tab="read"; S.showOrig=false; renderDetail();
      const k=S.detail.paragraphs.findIndex(p=>p.first<=source.index && p.last>=source.index);
      const row=$(`.read .trow[data-k="${k}"]`);
      if (row) highlightReviewRow(row);
    }
  };
  reviewDialog.showModal();
};
function highlightReviewRow(row) {
  row.scrollIntoView({block:"center",behavior:"smooth"});
  row.classList.add("di-located");
  setTimeout(()=>row.classList.remove("di-located"),3500);
}

let connectionKey = "", connectionTimer;
function refreshConnections(session) {
  const sid = session.id, box = $("#brRelated");
  const key = JSON.stringify([sid, session.lines.slice(-8).map(x => x.text), session.meeting_refs,
    session.divergence?.ideas.filter(n => n.kept).map(n => n.label)]);
  if (key === connectionKey) return;
  connectionKey = key;
  clearTimeout(connectionTimer);
  box.hidden = true;
  connectionTimer = setTimeout(async () => {
    try {
      const matches = await api("/api/brain/" + sid + "/connections");
      if (key !== connectionKey || B.sid !== sid || !matches.length) return;
      box.hidden = false;
      box.innerHTML = "<strong>相关历史 · " + matches.length + "</strong>" + matches.map((r,i) =>
        '<details><summary>' + esc(r.title) + '</summary><small>' + esc(r.date) +
        (r.t == null ? "" : " · " + clock(r.t)) + '</small><p>' + esc(r.text) +
        '</p><button class="btn sec sm" data-use="' + i + '">' + (r.kind === "meeting" ? "引用这场会议" : "引用这段话") +
        '</button>' + (r.kind === "meeting" ? '<button class="btn gh sm" data-open-source="' + i + '">回听</button>' : "") + '</details>'
      ).join("");
      box.onclick = async e => {
        const b = e.target.closest("button");
        if (!b || B.sid !== sid || connectionKey !== key) return;
        const row = matches[b.dataset.use ?? b.dataset.openSource];
        if (b.hasAttribute("data-open-source")) {
          go("meet");
          await loadDetail(row.id);
          if (S.selected !== row.id || S.page !== "meet") return;
          S.tab = "read"; renderDetail();
          const k = S.detail.paragraphs.findIndex(p => p.end > row.t);
          play(row.t, row.t + 20, k);
          const para = $$('.read .trow')[k];
          if (para) highlightReviewRow(para);
          return;
        }
        b.disabled = true;
        try {
          if (row.kind === "meeting") {
            await api("/api/meeting-sets/brain",{method:"POST",body:{sid,ids:[row.id]}});
            if (B.sid === sid && await updateBrain("/api/brain/" + sid)) renderBrainAll();
          } else {
            const text = "引用《" + row.title + "》 " + row.date + "：" + row.text;
            if (await updateBrain("/api/brain/" + sid + "/text", {method:"POST",body:{text}})) renderBrainAll();
          }
        } finally { b.disabled = false; }
      };
    } catch { if (connectionKey === key) connectionKey = ""; }
  }, 700);
}
