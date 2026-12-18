/* 会议集合可从左侧筛选重开，问答历史按实际勾选的会议集合读取。 */
function fillMeetingSetSelect(select, collections, first, value) {
  select.replaceChildren(new Option(first, ""));
  for (const kind of ["group", "relation"]) {
    const section = document.createElement("optgroup");
    section.label = kind === "group" ? "分组" : "关联会议";
    for (const group of collections.filter(x => x.kind === kind)) {
      section.append(new Option(group.name + " · " + group.ids.length, group.id));
    }
    if (section.children.length) select.append(section);
  }
  select.value = collections.some(x => x.id === value) ? value : "";
}
function filterMeetingSets(rows, collections) {
  S.meetingSets = collections;
  const select = $("#setFilter");
  fillMeetingSetSelect(select, collections, "全部会议", select.value);
  const active = collections.find(x => x.id === select.value);
  return active ? rows.filter(x => active.ids.includes(x.id)) : rows;
}
function meetingMemberships(id) {
  const memberOf = (S.meetingSets || []).filter(x => x.ids.includes(id));
  if (!memberOf.length) return "";
  return `<div class="sets-memberships">${memberOf.map(x =>
    `<button class="btn gh sm" data-meeting-set="${esc(x.id)}">${x.kind === "group" ? "分组" : "关联"} · ${esc(x.name)}</button>`).join("")}</div>`;
}
$("#setFilter").onchange = () => { S.selected = null; S.detail = null; loadMeetings(); };

async function openMeetingReferences(sid, stillOpen, onSaved) {
  if (!sid) return;
  const [meetings, groups, session] = await Promise.all([api("/api/meetings?kind=meeting"), api("/api/meeting-sets"), api(`/api/brain/${sid}`)]);
  if (!stillOpen() || document.querySelector("#brSourcesDialog")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "sets-dialog";
  dialog.id = "brSourcesDialog";
  dialog.setAttribute("aria-label", "引用会议背景");
  const list = [...groups.map(g => ({kind:"group", id:g.id, title:g.name})), ...meetings.map(m => ({kind:"meeting", id:m.id, title:m.title}))];
  const key = r => r.kind + ":" + r.id;
  const before = new Set((session.meeting_refs || []).map(key));
  const chosen = new Set(before);
  const present = new Set(list.map(key));
  for (const ref of session.meeting_refs || []) if (!present.has(key(ref))) list.push({...ref, missing:true});
  dialog.innerHTML = `<header><h2>引用会议背景</h2><button class="btn gh" data-close>取消</button></header>
    <p class="hint">整理画布、圆桌讨论和发散时会读取最新会议资料。引用分组会跟随分组成员变化。</p>
    <input type="search" class="inp" aria-label="搜索会议或分组" placeholder="搜索会议或分组">
    <div data-list></div><button class="btn pri" data-save>保存引用</button>`;
  document.body.append(dialog);
  const search = dialog.querySelector("input[type=search]"), rows = dialog.querySelector("[data-list]");
  function render() {
    const query = search.value.trim().toLowerCase();
    rows.innerHTML = list.map((ref, i) => {
      if (!ref.title.toLowerCase().includes(query)) return "";
      return `<label><input type="checkbox" data-i="${i}" ${chosen.has(key(ref)) ? "checked" : ""}>
        <span>${esc(ref.title)}<small>${ref.kind === "group" ? "分组或关联" : "会议"}${ref.missing ? " · 来源已删除" : ""}</small></span></label>`;
    }).join("") || '<p class="hint">没有符合条件的会议或分组。</p>';
  }
  rows.onchange = e => { const k = key(list[Number(e.target.dataset.i)]); if (e.target.checked) chosen.add(k); else chosen.delete(k); };
  search.oninput = render;
  dialog.onclose = () => dialog.remove();
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.querySelector("[data-save]").onclick = async e => {
    const button = e.currentTarget; button.disabled = true;
    const add = list.filter(r => chosen.has(key(r)) && !before.has(key(r)));
    const remove = list.filter(r => !chosen.has(key(r)) && before.has(key(r)));
    try {
      if (add.length || remove.length) {
        await api("/api/meeting-sets/brain", {method:"POST", body:{sid,
          ids:add.filter(r => r.kind === "meeting").map(r => r.id), groups:add.filter(r => r.kind === "group").map(r => r.id),
          remove:remove.map(({kind,id}) => ({kind,id}))}});
        if (stillOpen()) await onSaved();
      }
      dialog.close();
    } finally { button.disabled = false; }
  };
  render(); dialog.showModal();
}
$("#brSources").onclick = () => {
  const sid = B.sid;
  return openMeetingReferences(sid, () => B.sid === sid && S.page === "brain", async () => {
    if (await updateBrain(`/api/brain/${sid}`)) renderBrainLeft();
  });
};

(() => {
  const dialog = document.createElement("dialog");
  dialog.className = "sets-dialog";
  dialog.setAttribute("aria-label", "会议分组与关联");
  dialog.innerHTML = `<header><h2>会议分组与关联</h2><button class="btn gh sm" data-close>关闭</button></header>
  <div class="sets-columns"><section>
    <label>打开分组或关联<select class="inp" data-collection></select></label>
    <label>选择会议<input class="inp" data-search placeholder="查找会议"></label><div data-list></div>
    <label>名称<input class="inp" data-name placeholder="例如：产品周会"></label>
    <div class="sets-actions"><select class="inp" data-kind aria-label="集合类型"><option value="group">分组</option><option value="relation">关联会议</option></select>
    <button class="btn sec" data-save>保存</button><button class="btn gh" data-remove>删除集合</button></div>
    </section><section>
    <h3 data-count></h3><skill-picker purpose="关联会议问答"></skill-picker><div data-history></div>
    <label>针对所选会议提问<textarea class="inp" data-question rows="2"></textarea></label>
    <button class="btn pri" data-ask>提问</button>
    <label>选择要引用这些资料的脑暴<select class="inp" data-target></select></label>
    <button class="btn sec" data-send>在脑暴中引用</button><p data-msg class="hint" aria-live="polite"></p>
    </section></div>`;
  document.body.append(dialog);
  const el = s => dialog.querySelector(s);
  let collections = [], meetings = [], chosen = new Set(), historyVersion = 0, opening = 0;
  const ids = () => [...chosen];
  const post = (path, body) => api("/api/meeting-sets" + path, {method:"POST", body});
  function list() {
    const q = el("[data-search]").value.trim().toLowerCase();
    el("[data-list]").innerHTML = meetings.filter(x => x.title.toLowerCase().includes(q)).map(x =>
      `<label><input type="checkbox" value="${esc(x.id)}" ${chosen.has(x.id) ? "checked" : ""}><span>${esc(x.title)}<small>${esc(x.created.slice(0,16).replace("T"," "))}</small></span></label>`).join("");
  }
  function renderHistory(chat) {
    el("[data-history]").innerHTML = chat.turns.map(t => `<article><b>${esc(t.q)}</b><p>${esc(t.a)}</p></article>`).join("");
  }
  async function history() {
    const v = ++historyVersion;
    el("[data-count]").textContent = `已选 ${chosen.size} 场会议`;
    el("[data-history]").replaceChildren();
    el("[data-msg]").textContent = "";
    if (!chosen.size) return;
    try {
      const chat = await post("/history", {ids:ids()});
      if (v === historyVersion) renderHistory(chat);
    } catch (err) { if (v === historyVersion) el("[data-msg]").textContent = err.message; }
  }
  function selectGroup(id) {
    const g = collections.find(x => x.id === id);
    el("[data-collection]").value = g?.id || "";
    el("[data-name]").value = g?.name || "";
    el("[data-kind]").value = g?.kind || "group";
    el("[data-remove]").hidden = !g;
    chosen = new Set(g ? g.ids : []);
    el("[data-search]").value = ""; el("[data-question]").value = "";
    list(); history();
  }
  async function open() {
    const v = ++opening;
    const [c, m, b] = await Promise.all([api("/api/meeting-sets"), api("/api/meetings?kind=meeting"), api("/api/brain?kind=brainstorm")]);
    if (v !== opening || S.page !== "meet" || dialog.open) return;
    collections = c; meetings = m;
    fillMeetingSetSelect(el("[data-collection]"), c, "新建或临时选择", $("#setFilter").value);
    el("[data-target]").replaceChildren(new Option("新建脑暴", ""));
    for (const session of b) el("[data-target]").add(new Option(session.title, session.id));
    selectGroup($("#setFilter").value);
    if (!$("#setFilter").value && S.selected) {
      chosen = new Set([S.selected]); list(); history();
    }
    dialog.showModal();
  }
  $("#setOpen").onclick = open;
  el("[data-close]").onclick = () => dialog.close();
  el("[data-collection]").onchange = event => selectGroup(event.target.value);
  el("[data-search]").oninput = list;
  el("[data-list]").onchange = event => {
    const box = event.target;
    if (box.checked) chosen.add(box.value); else chosen.delete(box.value);
    history();
  };
  function action(button, run) {
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      try { await run(); } catch (err) { el("[data-msg]").textContent = err.message; }
      finally { button.disabled = false; }
    };
  }
  action(el("[data-save]"), async () => {
    const g = await post("", {id:el("[data-collection]").value, name:el("[data-name]").value,
      kind:el("[data-kind]").value, ids:ids()});
    collections = await api("/api/meeting-sets");
    fillMeetingSetSelect(el("[data-collection]"), collections, "新建或临时选择", g.id);
    selectGroup(g.id);
    fillMeetingSetSelect($("#setFilter"), collections, "全部会议", g.id);
    await loadMeetings(); el("[data-msg]").textContent = "已保存";
  });
  action(el("[data-remove]"), async () => {
    const id = el("[data-collection]").value;
    if (!id || !window.confirm("删除这个集合？会议资料会保留。")) return;
    await api("/api/meeting-sets/" + id, {method:"DELETE"});
    collections = await api("/api/meeting-sets");
    fillMeetingSetSelect(el("[data-collection]"), collections, "新建或临时选择", "");
    selectGroup(""); await loadMeetings();
  });
  action(el("[data-ask]"), async () => {
    const question = el("[data-question]").value.trim(), version = historyVersion;
    if (!chosen.size || !question) { el("[data-msg]").textContent = "请选择会议并填写问题"; return; }
    el("[data-msg]").textContent = "正在阅读所选会议…";
    const chat = await post("/ask", {ids:ids(), question});
    if (version !== historyVersion) { await history(); return; }
    if (el("[data-question]").value.trim() === question) el("[data-question]").value = "";
    renderHistory(chat); el("[data-msg]").textContent = "";
  });
  async function transfer(selected, sid, title, groups = []) {
    const s = await post("/brain", {ids:selected, groups, sid, title});
    if (dialog.open) dialog.close();
    await go("brain", s.id);
  }
  action(el("[data-send]"), async () => {
    const g = collections.find(x => x.id === el("[data-collection]").value);
    const whole = g && g.ids.length === chosen.size && g.ids.every(id => chosen.has(id));
    if (!chosen.size && !whole) { el("[data-msg]").textContent = "请先选择会议"; return; }
    await transfer(whole ? [] : ids(), el("[data-target]").value, el("[data-name]").value.trim(), whole ? [g.id] : []);
  });
  $("#detail").addEventListener("click", async event => {
    const membership = event.target.closest("[data-meeting-set]");
    if (membership) {
      $("#setFilter").value = membership.dataset.meetingSet;
      await loadMeetings();
      await open();
      return;
    }
    const button = event.target.closest("[data-brain-meeting]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try { await transfer([button.dataset.brainMeeting], "", ""); }
    finally { button.disabled = false; }
  });
})();
