/* 独立圆桌工作区，讨论记录按圆桌保存。 */
(function roundtableWorkspace() {
  const rt = {session:null, models:[], skills:[], dirty:false, host:null, seats:[], selected:"", ticket:0, pager:0, saving:false, sending:false};
  const drafts = new Map();
  document.addEventListener("roundtable:deleted",e=>{
    const id=e.detail;
    drafts.delete(id);
    if(retry?.sid===id)retry=null;
    if(rt.session?.id===id){clearTimeout(poll);rt.session=null}
    if(localStorage.getItem("roundtable")===id)localStorage.removeItem("roundtable");
    if(localStorage.getItem("brain")===id)localStorage.removeItem("brain");
    for(const o of [...$("#rtHistory").options])if(o.value===id)o.remove();
  });
  window.roundtableSeats = () => rt.seats.filter(x => x.enabled);
  window.toggleSeat = id => {
    const seat = rt.seats.find(x => x.id === id);
    if (!seat || rt.session.table_running || rt.saving) return;
    seat.speak = !seat.speak;
    rt.dirty = true;
    drawTable(); drawEditor(); showStatus();
    Studio.context(rt.session);
  };
  let poll, retry;
  function newSeat(role, choice, skillId = "") {
    return {id:crypto.randomUUID(),provider:choice?.provider || "",model:choice?.model || "",role,skill_id:skillId,enabled:true,speak:true};
  }
  function selectModel(select, member) {
    const choices = [...rt.models];
    const index = choices.findIndex(x => x.provider === member.provider && x.model === member.model);
    if (index < 0 && member.model) choices.push({...member,name:member.model,legacy:true});
    select.replaceChildren(...choices.map((x,i) => {
      const duplicate = choices.some(other => other !== x && other.name === x.name);
      const label = (x.name || x.model) + (duplicate ? ` · ${x.provider_name || x.provider}` : "") + (x.legacy ? "（原已配置）" : "");
      return new Option(label,String(i));
    }));
    select.selectedIndex = index >= 0 ? index : member.model ? choices.length - 1 : -1;
    select.onchange = () => {
      const chosen = choices[select.selectedIndex];
      member.provider = chosen.provider; member.model = chosen.model; rt.dirty = true;
      drawTable();
    };
  }
  function selectSkill(select, member) {
    select.replaceChildren(new Option("不使用 Skill",""),...rt.skills.map(x => new Option(x.name,x.id)));
    if (member.skill_id && !rt.skills.some(x => x.id === member.skill_id)) {
      select.add(new Option("已移除的 Skill（使用当前席位保存的版本）",member.skill_id));
    } else if (!member.skill_id && member.skill) {
      select.add(new Option("此席位原有提示词","__previous__"));
    }
    select.value = member.skill_id || (member.skill ? "__previous__" : "");
    select.onchange = () => {
      if (select.value === "__previous__") return;
      member.skill_id = select.value; member.skill = rt.skills.find(x => x.id === select.value)?.instructions || "";
      rt.dirty = true; drawEditor();
    };
  }
  function closeConfig() {
    $("#rtConfig").hidden = true;
    $("#rtConfigure").setAttribute("aria-expanded","false");
    $("#rtConfigure").textContent = "席位设置";
    if (rt.session) drawTable();
  }
  function openConfig(id) {
    rt.selected = id; $("#rtConfig").hidden = false;
    $("#rtConfigure").setAttribute("aria-expanded","true");
    $("#rtConfigure").textContent = "收起设置";
    drawTable(); drawEditor();
  }
  $("#rtConfigure").onclick = () => {
    if ($("#rtConfig").hidden) return openConfig(rt.selected || "host");
    if (rt.dirty) return submit(false);
    closeConfig();
  };
  $("#rtTarget").onchange = e => openConfig(e.target.value);
  function activity(agent) {
    if (agent?.status === "thinking") return {independent:"独立思考中",review:"评议同伴中",synthesis:"正在梳理"}[agent.phase] || "思考中";
    return {waiting:"等待中",done:"已完成",failed:"失败",listening:"旁听",off:"离席",interrupted:"已中断"}[agent?.status] || "";
  }
  function showStatus() {
    const s = rt.session;
    if (!s) return;
    const busy = s.table_running || rt.saving;
    const speakers = rt.seats.filter(x => x.enabled && x.speak);
    $("#rtStart").disabled = busy || rt.sending || !speakers.length || !rt.models.length;
    $("#rtSave").disabled = busy;
    $("#rtSend").disabled = rt.sending || rt.saving || (!s.table_running && (!speakers.length || !rt.models.length));
    $("#rtSend").textContent = s.table_running ? "补充" : "发送";
    $("#rtMemory").disabled = $("#rtAdd").disabled = !!busy;
    const pending = s.lines.filter(x => x.table_seen === false).length;
    $("#rtStart").hidden = !!busy || (!pending && !s.table_round);
    $("#rtStart").textContent = pending ? "回应补充" : "下一轮";
    $("#rtRound").textContent = s.table_round ? `第 ${s.table_round} 轮` : "";
    $("#rtSources").textContent = s.meeting_refs?.length ? `会议引用 · ${s.meeting_refs.length}` : "引用会议";
    $("#rtStatus").replaceChildren();
    if (!rt.models.length) {
      const button = document.createElement("button"); button.className = "btn sec sm"; button.textContent = "去设置添加模型服务";
      button.onclick = () => { go("settings"); selectSettingsPanel("providers"); }; $("#rtStatus").append(button);
    } else {
      $("#rtStatus").textContent = (s.table_errors || []).join("\n") || (!speakers.length ? "请选中本轮参与者" : "");
    }
    for (const el of $$("#rtSeatEditor input,#rtSeatEditor select,#rtSeatEditor textarea,#rtSeatEditor button")) el.disabled = !!busy;
    const speak = $("#rtSpeak"); if (speak && !rt.seats.find(x => x.id === rt.selected)?.enabled) speak.disabled = true;
  }
  function seatLabel(seat) { return seat.role || seat.model || "新席位"; }
  function drawTable() {
    const seated = rt.seats.filter(x => x.enabled), bench = rt.seats.filter(x => !x.enabled);
    const pages = Math.max(1, Math.ceil(seated.length / 6)); rt.pager = Math.min(rt.pager, pages - 1);
    const shown = seated.slice(rt.pager * 6, rt.pager * 6 + 6);
    const run = rt.session?.table_rounds?.[rt.session.table_round];
    const hostState = activity({...run?.host,phase:"synthesis"});
    $("#rtMap").innerHTML = `<button class="rt-disc" title="设置主持人模型">主持人<small>${esc(hostState || "设置模型")}</small></button>` + shown.map((seat,i) => {
      const a = Math.PI * 2 * i / shown.length - Math.PI / 2;
      const agent = run?.agents?.[seat.id], label = activity(agent) || (seat.speak ? "准备发言" : "旁听");
      return `<button class="rt-chair ${seat.speak ? "speaks" : ""}" style="left:${50+33*Math.cos(a)}%;top:${50+36*Math.sin(a)}%" data-seat="${esc(seat.id)}" aria-pressed="${seat.id === rt.selected}" title="${esc(agent?.error || seat.model + ' · ' + seat.role)}"><span class="rt-progress" data-status="${esc(agent?.status || "ready")}">${esc(label)}</span><small>${esc(seatLabel(seat))}</small><small class="rt-model-name">${esc(seat.model)}</small></button>`;
    }).join("");
    $("#rtBench").innerHTML = (pages > 1 ? `<button class="btn sec sm" id="rtNextPage">更多席位 · ${rt.pager+1}/${pages}</button>` : "")
      + (!$("#rtConfig").hidden && bench.length ? "离席 " + bench.map(seat => `<button class="btn sec sm" data-seat="${esc(seat.id)}" aria-pressed="${seat.id===rt.selected}">${esc(seatLabel(seat))}</button>`).join("") : "");
    $(".rt-disc").onclick = () => openConfig("host");
    if ($("#rtNextPage")) $("#rtNextPage").onclick = () => { rt.pager = (rt.pager + 1) % pages; drawTable(); };
    for (const b of $$("#rtMap [data-seat],#rtBench [data-seat]")) b.onclick = () => openConfig(b.dataset.seat);
    showStatus();
  }
  function drawEditor() {
    const target = $("#rtTarget");
    target.replaceChildren(new Option("主持人","host"),...rt.seats.map(seat => new Option(seatLabel(seat) + (seat.enabled ? "" : " · 离席"),seat.id)));
    const seat = rt.seats.find(x => x.id === rt.selected);
    const member = seat || rt.host;
    if (!member) return;
    target.value = seat ? seat.id : "host";
    const box = $("#rtSeatEditor");
    box.innerHTML = `<div class="rt-editor">
      ${seat ? '<label>席位名称<input class="inp" id="rtRole"></label>' : ""}
      <label>模型<select class="inp" id="rtModel"></select></label>
      <label>Skill<select class="inp" id="rtSkill"></select></label>
      ${seat ? '<label class="rt-choice"><input type="checkbox" id="rtSpeak">本轮发言</label><div class="rt-actions"><button class="btn sec sm" id="rtToggleSeat"></button><button class="btn gh sm" id="rtRemove">移除席位</button></div>' : ""}
    </div>`;
    selectModel($("#rtModel"),member); selectSkill($("#rtSkill"),member);
    if (seat) {
      $("#rtRole").value = seat.role;
      $("#rtRole").oninput = e => { seat.role = e.target.value; rt.dirty = true; target.selectedOptions[0].textContent = seatLabel(seat); drawTable(); };
      $("#rtSpeak").checked = seat.speak;
      $("#rtSpeak").onchange = e => { seat.speak = e.target.checked; rt.dirty = true; drawTable(); };
      $("#rtToggleSeat").textContent = seat.enabled ? "下桌" : "上桌";
      $("#rtToggleSeat").onclick = () => { seat.enabled = !seat.enabled; rt.dirty = true; revealSeat(); drawTable(); drawEditor(); };
      $("#rtRemove").onclick = () => { rt.seats = rt.seats.filter(x => x !== seat); rt.dirty = true; openConfig(rt.seats[0]?.id || "host"); };
    }
    showStatus();
  }
  function revealSeat() {
    const i = rt.seats.filter(x => x.enabled).findIndex(x => x.id === rt.selected);
    if (i >= 0) rt.pager = Math.floor(i / 6);
  }
  function apply(session) {
    if (session.id !== rt.session?.id) return;
    rt.session = session;
    drawTable();
    renderRoundtableFeed(session);
    window.Studio?.context(session);
    clearTimeout(poll);
    if (session.table_running && S.page === "roundtable") poll = setTimeout(() => refresh(session.id).catch(() => {}), 850);
  }
  async function refresh(id) {
    const s = await api(`/api/brain/${id}`);
    if (S.page === "roundtable") apply(s);
  }
  window.updateRoundtable = async (path, body, method="POST") => {
    const id = rt.session.id;
    const session = await api(`/api/brain/${id}${path}`, {method,body});
    apply(session);
    return session;
  };
  window.openRoundtable = async (want, create = false) => {
    const ticket = ++rt.ticket;
    const valid = () => ticket === rt.ticket && S.page === "roundtable";
    $("#rtInput").disabled = true;
    try {
    if (rt.session) drafts.set(rt.session.id, {seats:rt.seats, host:rt.host, dirty:rt.dirty, hadProviders:!!rt.models.length,
      selected:rt.selected, text:$("#rtInput").value,memory:$("#rtMemory").value});
    const [settings, rows, library] = await Promise.all([api("/api/settings"),api("/api/brain?kind=roundtable"),api("/api/skills")]);
    if (!valid()) return;
    let sid = want || localStorage.getItem("roundtable");
    if (!rows.some(x => x.id === sid)) sid = rows[0]?.id;
    let s;
    if (!sid || create) {
      s = await api("/api/brain",{method:"POST",body:{kind:"roundtable",title:"新讨论",roster_from:sid}});
      rows.unshift(s);
    } else s = await api(`/api/brain/${sid}`);
    if (!valid()) return;
    rt.models = settings.models.filter(x => x.ready);
    rt.skills = library.skills;
    const preferred = rt.models.find(x => x.provider === settings.active_provider && x.default) || rt.models[0];
    const draft = drafts.get(s.id);
    const defaults = rt.models.length ? ["创意策划","审慎评审"].map((role,i) => newSeat(role,rt.models[i] || preferred,i ? "roundtable-critic" : "roundtable-creative")) : [];
    let previousSeats = draft?.seats ?? s.table_seats ?? defaults;
    if (!previousSeats.length && !s.table_seats && !draft?.hadProviders) previousSeats = defaults;
    rt.seats = previousSeats.map((x,i) => ({...x,skill:x.skill || "",id:x.id || `seat-${i+1}`, enabled:x.enabled !== false,speak:x.speak !== false}));
    const savedHost = draft?.host?.provider ? draft.host : s.table_host_config;
    rt.host = savedHost?.provider ? {...savedHost} : {provider:preferred?.provider || "",model:preferred?.model || ""};
    rt.selected = draft?.selected || rt.seats[0]?.id || ""; rt.pager = 0; revealSeat();
    rt.session = s; localStorage.setItem("roundtable",s.id);
    const history = $("#rtHistory"); history.replaceChildren();
    for (const row of rows) history.add(new Option(`${row.title || "未命名圆桌"} · ${(row.created || "").slice(5,16).replace("T"," ")}`,row.id));
    history.value = s.id; $("#rtTitle").value = s.title; $("#rtInput").value = draft?.text || ""; $("#rtMemory").value = draft?.memory || "keep";
    Discussion.rooms(rows,s);
    rt.dirty = !!draft?.dirty; closeConfig(); drawEditor(); apply(s);
    } finally {
      if(ticket === rt.ticket) $("#rtInput").disabled = false;
    }
  };
  $("#rtHistory").onchange = e => openRoundtable(e.target.value);
  $("#rtNew").onclick = async () => {
    $("#rtNew").disabled = true;
    try { await openRoundtable(null,true); $("#rtTitle").focus(); $("#rtTitle").select(); } finally { $("#rtNew").disabled = false; }
  };
  $("#rtTitle").onchange = async e => {
    if (!rt.session) return;
    const s = await updateRoundtable("",{title:e.target.value},"PUT");
    const opt = [...$("#rtHistory").options].find(o => o.value === s.id);
    if (opt) opt.textContent = `${s.title || "未命名圆桌"} · ${(s.created||"").slice(5,16).replace("T"," ")}`;
  };
  $("#rtAdd").onclick = () => {
    const seat = newSeat("新席位",rt.models[0]); rt.seats.push(seat); rt.dirty = true; rt.selected = seat.id;
    revealSeat(); drawTable(); drawEditor(); $("#rtRole").focus();
  };
  async function submit(start) {
    if (rt.saving || !rt.session) return;
    const id = rt.session.id, input = $("#rtInput"), topic = input.value.trim();
    if (start && !topic && $("#rtMemory").value === "fresh" && !Discussion.options().materials.length &&
        !rt.session.lines.some(l => l.table_seen === false)) {
      toast("仅本轮不读取历史材料，请输入问题或加入本轮材料。");
      input.focus();
      return;
    }
    if (start && !rt.seats.some(x => x.enabled && x.speak)) { toast("先选择一个在桌席位，并勾选本轮发言。",true); return; }
    if (rt.seats.some(x => !x.role.trim() || !x.model.trim() || !x.provider)) {
      toast("请在席位设置里为每个席位填写名称，并选择已配置的模型。",true); return;
    }
    rt.saving = true; showStatus();
    try {
      const saved = await updateRoundtable("/roundtable",{seats:rt.seats,host:rt.host,start,...Discussion.options(),topic:start ? topic : ""});
      if (rt.session.id !== id) return;
      rt.seats = saved.table_seats ?? rt.seats;
      rt.host = saved.table_host_config?.provider ? saved.table_host_config : rt.host;
      drawEditor();
      if (start) {
        if (input.value.trim() === topic) input.value = "";
        Discussion.sent();
      } else { closeConfig(); $("#dcConfig").close(); toast("席位设置已保存"); }
      rt.dirty = false;
      await refresh(id);
    } catch (err) { toast(err.message,true); }
    finally { rt.saving = false; showStatus(); }
  }
  $("#rtSave").onclick = () => submit(false); $("#rtStart").onclick = () => submit(true);
  $("#rtSources").onclick = () => {
    const id = rt.session?.id;
    return openMeetingReferences(id, () => rt.session?.id === id && S.page === "roundtable", () => refresh(id));
  };
  async function send() {
    const input = $("#rtInput"), text = input.value.trim(), id = rt.session?.id;
    if (!id || rt.sending || rt.saving) return;
    if (!text && rt.session.table_running) return;
    if (!text && !Discussion.options().materials.length && !rt.session.studio?.items?.length &&
        !rt.session.meeting_refs?.length && !rt.session.lines.length) {
      input.focus();toast("请先输入问题或引用材料");return;
    }
    if (!rt.session.table_running) return submit(true);
    rt.sending = true; showStatus();
    if (retry?.sid !== id || retry.text !== text) retry = {sid:id,text,id:crypto.randomUUID()};
    try {
      await updateRoundtable("/roundtable/messages",{text,request_id:retry.id});
      if (rt.session.id === id && input.value.trim() === text) input.value = "";
      retry = null;
    } finally { rt.sending = false; showStatus(); }
  }
  $("#rtSend").onclick = send;
  $("#rtInput").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
  document.addEventListener("roundtable:session", e => { if (S.page === "roundtable") apply(e.detail); });
})();
