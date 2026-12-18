/* 圆桌讨论记录和主持人面板。每条发言的选区使用 DOM 的 UTF-16 偏移。 */
window.renderRoundtableFeed = (() => {
  const feed = $("#rtFeed"), host = $("#rtHost"), scroll = $("#rtScroll"), bar = $("#rtMarkBar");
  const summary = $("#rtSummary"), clips = $("#rtClips"), summarize = $("#rtSummarize");
  const verdicts = {agree:"同意", disagree:"不同意", unsure:"不确定"};
  let session = null, selected = null, lastHTML = "", chosenTurn = null, markSaving = false;
  const phases = {independent:"独立判断", review:"交叉评议", synthesis:"主持人综合", done:"已完成", failed:"失败", interrupted:"已中断"};
  const generating = new Set(), drafts = new Map();
  const previews = new Map();
  const key = (sid, turn) => JSON.stringify([sid,turn]);
  document.addEventListener("roundtable:deleted",e=>{
    for(const k of drafts.keys())if(JSON.parse(k)[0]===e.detail)drafts.delete(k);
  });

  function preview(line, marks) {
    const state = JSON.stringify(marks);
    const saved = previews.get(line.id);
    if (saved?.text === line.text && saved.state === state) return saved.html;
    const html = roundtableMarkdown(line.text, marks);
    previews.set(line.id, {text:line.text,state,html});
    return html;
  }

  const filter = document.createElement("label");
  filter.className = "rt-host-filter";
  filter.innerHTML = '查看到 <select class="inp" data-host-turn></select>';
  summary.before(filter);
  summary.innerHTML = `
    <div data-host-model class="hint"></div><div data-host-result></div><div data-host-sources></div>
    <details data-synthesis hidden><summary>查看本轮最初的综合意见</summary><div data-synthesis-text></div><div data-synthesis-sources></div></details>
    <label>我的主持人手记<span class="hint">记下你的判断、疑问或下一步。按标记梳理时，主持人会参考已保存的手记。</span><textarea class="inp" rows="2" data-host-note></textarea></label>
    <button class="btn sec sm" data-save-host>保存手记</button>
    <button class="btn sec sm" data-board-summary>小结放上画布</button>
    <button class="btn sec sm" data-vault-summary>小结存入 Obsidian</button>`;
  summary.querySelector("[data-vault-summary]").onclick = () =>
    Vault.save(session.title+" · 主持人小结",session.table_host?.[turn()]?.summary);
  summary.querySelector("[data-board-summary]").onclick = () => {
    const item=session.table_host?.[turn()];
    const text=item?.summary || note.value;
    if(!text) return toast("暂无可放入画布的小结");
    return Studio.place(text,"主持人 · 第 "+turn()+" 轮",session.studio?.canvas);
  };
  feed.addEventListener("click",e=>{
    const b=e.target.closest("[data-studio-line]");
    if(!b)return;
    const l=session.lines.find(x=>x.id===b.dataset.studioLine);
    if(!l)return;
    if(b.dataset.fork)return Discussion.deepen(l);
    if(b.dataset.save)return Discussion.save(l.text);
    return Studio.place(l.text,author(l),session.studio?.canvas);
  });
  const turnSelect = filter.querySelector("select"), note = summary.querySelector("textarea");
  function availableTurns() {
    const turns = new Set(Object.keys(session?.table_host || {}).map(Number));
    for (const line of session?.lines || []) if (line.turn) turns.add(line.turn);
    for (let i = 1; i <= (session?.table_round || 0); ++i) turns.add(i);
    return [...turns].sort((a,b) => b-a);
  }
  function turn() { return Number(turnSelect.value || 0); }
  function author(line) { return line.src === "ai" ? line.role || "AI" : "我"; }

  function showTab(name) {
    $("#dcLog").hidden = name !== "records";
    filter.hidden = name === "records";
    summary.hidden = name !== "notes";
    clips.hidden = name !== "marks";
    for (const button of host.querySelectorAll("[data-host-tab]")) {
      button.setAttribute("aria-pressed", String(button.dataset.hostTab === name));
    }
  }
  host.querySelector(".rt-host-tabs").onclick = e => {
    const button = e.target.closest("[data-host-tab]");
    if (button) showTab(button.dataset.hostTab);
  };
  function lineRow(id) {
    return feed.querySelector(`.rt-answer[data-line="${CSS.escape(id)}"]`);
  }
  function mappedRange(row, start, end) {
    if (!row) return null;
    const dom = document.createRange();
    let found = false;
    for (const el of row.querySelectorAll("[data-raw-start]")) {
      const at = Number(el.dataset.rawStart), node = el.firstChild;
      if (at >= end) break;
      if (at + node.length <= start) continue;
      if (!found) dom.setStart(node, Math.max(0, start-at));
      dom.setEnd(node, Math.min(node.length, end-at));
      found = true;
    }
    return found ? dom : null;
  }
  function visibleQuote(mark) {
    if (mark.detached) return mark.quote;
    const selectedRange = mappedRange(lineRow(mark.line_id),mark.start,mark.end);
    if (!selectedRange) return mark.quote;
    const copy = selectedRange.cloneContents();
    // Range.toString() drops the breaks between list entries, paragraphs and table cells.
    for (const el of copy.querySelectorAll("br,p,li,blockquote,tr,h1,h2,h3,h4,h5,h6,th,td")) {
      el.after(el.matches("th,td") ? "\t" : "\n");
    }
    return copy.textContent.trim() || mark.quote;
  }
  function capture() {
    const sel = getSelection();
    if (!session || !sel.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const parent = n => (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement)?.closest(".rt-answer");
    const row = parent(range.startContainer);
    if (!row || row !== parent(range.endContainer) || !feed.contains(row)) return null;
    const before = document.createRange();
    before.selectNodeContents(row);
    before.setEnd(range.startContainer, range.startOffset);
    const from = before.toString().length, visible = range.toString();
    if (!visible.trim()) return null;
    const to = from + visible.length;
    let cursor = 0, start, end;
    for (const el of row.querySelectorAll("[data-raw-start]")) {
      const next = cursor + el.textContent.length;
      if (cursor >= to) break;
      if (next > from) {
        const at = Number(el.dataset.rawStart);
        start ??= at + Math.max(0,from-cursor);
        end = at + Math.min(next,to)-cursor;
      }
      cursor = next;
    }
    const line = session.lines.find(l => l.id === row.dataset.line);
    if (!line || start === undefined || end <= start) return null;
    return {sid:session.id, line_id:line.id, start,end, quote:line.text.slice(start,end)};
  }
  function updateSelection() {
    selected = capture();
    bar.hidden = !selected;
  }
  function restoreSelection(range) {
    if (!range || range.sid !== session?.id) return;
    const line = session.lines.find(l => l.id === range.line_id);
    if (!line || line.text.slice(range.start,range.end) !== range.quote) return;
    const dom = mappedRange(lineRow(range.line_id),range.start,range.end);
    if (dom) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(dom); }
  }
  document.addEventListener("selectionchange", updateSelection);
  const toBoard=document.createElement("button");
  toBoard.className="btn sec sm";
  toBoard.textContent="摘录到画布";
  toBoard.onclick=()=>{
    if(!selected||selected.sid!==session?.id)return;
    const text=getSelection().toString().trim()||selected.quote;
    getSelection().removeAllRanges();
    Studio.place(text,"讨论摘录",session.studio?.canvas);
  };
  bar.append(toBoard);
  $("#dcQuote").onclick=()=>selected&&Discussion.save(getSelection().toString().trim()||selected.quote);
  $("#dcDeep").onclick=()=>selected&&Discussion.deepen({id:selected.line_id,text:getSelection().toString().trim()||selected.quote});
  bar.addEventListener("mousedown", e => e.preventDefault());
  bar.onclick = async e => {
    const button = e.target.closest("[data-verdict]");
    if (!button || !selected || selected.sid !== session?.id || markSaving) return;
    const {line_id,start,end,quote,sid} = selected;
    markSaving = true;
    try {
      await updateRoundtable("/roundtable/marks", {line_id,start,end,quote,kind:button.dataset.verdict});
      if (session?.id === sid) { getSelection().removeAllRanges(); updateSelection(); }
    } catch (err) { toast(err.message,true); }
    finally { markSaving = false; }
  };
  function sources(ids, byId) {
    const links = [...new Set(ids || [])].map(id => {
      const l = byId.get(id);
      if (!l) return "";
      return `<button data-rt-source="${esc(id)}" title="${esc(l.text.slice(0,160))}">第 ${esc(l.turn)} 轮 · ${esc(author(l))}${l.phase ? " · " + esc(phases[l.phase] || l.phase) : ""}</button>`;
    }).join("");
    return links ? `<div class="rt-sources"><span>参考发言</span>${links}</div>` : "";
  }
  function jump(event) {
    const source = event.target.closest("[data-rt-source]");
    if (!source) return;
    const row = lineRow(source.dataset.rtSource);
    if (!row) return;
    row.focus({preventScroll:true});
    const dom = source.hasAttribute("data-start") && mappedRange(row,Number(source.dataset.start),Number(source.dataset.end));
    if (dom) {
      dom.startContainer.parentElement.scrollIntoView({block:"nearest"});
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(dom);
    } else row.scrollIntoView({block:"nearest"});
  }
  feed.addEventListener("click", jump);
  host.addEventListener("click", jump);
  function talk(switched) {
    const groups = new Map(), marks = session.table_marks || [];
    const byId = new Map(session.lines.map(line => [line.id, line]));
    for (const l of session.lines || []) {
      if (!l.turn && l.src !== "ai") continue;
      const t = l.turn || 1;
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(l);
    }
    const html = [...groups].sort(([a],[b]) => a-b).map(([t,lines]) =>
      `<section class="rt-turn"><h3>第 ${esc(t)} 轮${phases[session.table_rounds?.[t]?.phase] ? " · " + esc(phases[session.table_rounds[t].phase]) : ""}${session.table_rounds?.[t]?.memory === false ? " · 从本轮重新开始" : ""}</h3>${lines.map(l =>
        `<article><div class="rt-byline"><b>${esc(author(l))}</b><small>${[l.src === "ai" ? phases[l.phase] || "席位发言" : "用户发言",l.model,l.table_seen === false ? "待回应" : ""].filter(Boolean).map(esc).join(" · ")}</small></div>
        <div class="rt-answer mdv" tabindex="-1" data-line="${esc(l.id)}">${preview(l,marks.filter(m => m.line_id === l.id))}</div>${sources(l.source_ids,byId)}
        <button class="btn gh sm" data-studio-line="${esc(l.id)}">画布</button><button class="btn gh sm" data-studio-line="${esc(l.id)}" data-fork="1">深聊</button><button class="btn gh sm" data-studio-line="${esc(l.id)}" data-save="1">摘录</button></article>`).join("")}</section>`).join("") ||
      '<h2 class="rt-placeholder">想聊点什么？</h2>';
    if (html === lastHTML && !switched) return;
    const keep = switched ? null : capture();
    const stick = switched || scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 60;
    feed.innerHTML = lastHTML = html;
    restoreSelection(keep);
    if (stick && !keep) scroll.scrollTop = scroll.scrollHeight;
  }
  function hostView() {
    const turns = availableTurns();
    if (!turns.length) turns.push(0);
    if (!turns.includes(chosenTurn)) chosenTurn = null;
    const current = chosenTurn ?? turns[0];
    turnSelect.replaceChildren(...turns.map(n => new Option(n ? `第 ${n} 轮` : "尚未开始",n)));
    turnSelect.value = String(current);
    const entry = session.table_host?.[current] || {}, active = key(session.id,current);
    const round = session.table_rounds?.[current] || {};
    const who = [entry.provider || round.host?.provider, entry.model || round.host?.model].filter(Boolean);
    const type = entry.summary ? (entry.summary === entry.synthesis ? "本轮综合" : "主持人梳理") : "";
    summary.querySelector("[data-host-model]").textContent = [type,phases[round.phase],...who].filter(Boolean).join(" · ");
    const byId = new Map(session.lines.map(l => [l.id,l]));
    summary.querySelector("[data-host-sources]").innerHTML = sources(entry.source_ids, byId);
    const original = summary.querySelector("[data-synthesis]");
    original.hidden = !entry.synthesis || entry.synthesis === entry.summary;
    original.querySelector("[data-synthesis-text]").textContent = original.hidden ? "" : entry.synthesis;
    original.querySelector("[data-synthesis-sources]").innerHTML = original.hidden ? "" : sources(entry.synthesis_source_ids, byId);
    const draft = drafts.get(active) ?? entry.note ?? "";
    if (note.value !== draft) note.value = draft;
    const result = summary.querySelector("[data-host-result]");
    if (result.dataset.value !== (entry.summary || "")) {
      result.dataset.value = entry.summary || "";
      result.innerHTML = roundtableMarkdown(entry.summary || "");
      if (!entry.summary) result.textContent = "还没有这轮的主持人梳理。";
    }
    summarize.disabled = generating.has(active) || (session.table_running && current === session.table_round) || (!current && !entry.note && !session.records?.length);
    summarize.textContent = generating.has(active) ? "主持人正在梳理…" : entry.summary ? "重新梳理" : "根据标记梳理";
    const marks = (session.table_marks || []).filter(m => m.turn <= current);
    clips.innerHTML = marks.map(m => `<article><span class="rt-verdict" data-kind="${esc(m.kind)}">${esc(verdicts[m.kind])}</span>
      <small>第 ${esc(m.turn)} 轮 · ${esc(m.speaker || "")}${m.detached ? " · 原话已修订" : ""}</small><blockquote>${esc(visibleQuote(m))}</blockquote>
      ${!m.detached && byId.has(m.line_id) ? `<button class="btn gh sm" data-rt-source="${esc(m.line_id)}" data-start="${Number(m.start)}" data-end="${Number(m.end)}">定位原话</button>` : ""}
      <button class="btn gh sm" data-remove-mark="${esc(m.id)}">删除标记</button></article>`).join("") || '<p class="hint">这个范围内还没有标记。</p>';
  }

  turnSelect.onchange = () => { chosenTurn = turn(); hostView(); };
  note.oninput = () => { if (session) { chosenTurn = turn(); drafts.set(key(session.id,turn()), note.value); } };
  summary.querySelector("[data-save-host]").onclick = async e => {
    if (!session) return;
    const t = turn(), k = key(session.id,t), value = note.value, button = e.currentTarget;
    button.disabled = true;
    try {
      await updateRoundtable("/roundtable/host", {turn:t,note:value});
      if (drafts.get(k) === value) drafts.delete(k);
      toast("手记已保存");
    } catch (err) { toast(err.message,true); }
    finally { button.disabled = false; }
  };
  clips.onclick = async e => {
    const button = e.target.closest("[data-remove-mark]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try { await updateRoundtable("/roundtable/marks/" + encodeURIComponent(button.dataset.removeMark), undefined, "DELETE"); }
    catch (err) { toast(err.message,true); }
    finally { button.disabled = false; }
  };
  summarize.onclick = async () => {
    if (!session) return;
    const t = turn(), k = key(session.id,t);
    if (generating.has(k)) return;
    generating.add(k); hostView();
    try { await updateRoundtable("/roundtable/summary", {turn:t}); if (session && key(session.id,turn()) === k) showTab("notes"); }
    catch (err) { toast(err.message,true); }
    finally { generating.delete(k); if (session) hostView(); }
  };
  return function render(sessionData) {
    const switched = session?.id !== sessionData?.id;
    session = sessionData;
    if (switched) { previews.clear(); chosenTurn = null; selected = null; lastHTML = ""; showTab("records"); }
    bar.hidden = !selected;
    if (!session) { feed.replaceChildren(); return; }
    talk(switched); hostView();
  };
})();
