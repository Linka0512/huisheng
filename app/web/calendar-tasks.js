/* Time blocks for minute items share the week grid but never trigger recording. */
window.CalendarTasks = (() => {
  const side = $("#calSide");
  const statuses = ["待安排", "已排期", "已完成"];
  const status = t => t.done ? 2 : t.start ? 1 : 0;
  const uid = t => "task:" + t.id + ":" + t.key;
  const meta = t => '<span class="ct-meta"><span>负责人 <strong>'+esc(t.owner||"待定")+'</strong></span><span>截止 <strong>'+esc(t.due||"未指定")+'</strong></span></span>';
  let tasks = [], pending = null, filter = null;
  const find = id => tasks.find(t => uid(t) === id);
  const dayHours = Array.from({length:24},(_,i)=>i);
  let visible = dayHours, all = localStorage.getItem("calendarFullDay")==="true";
  function hours(days, events) {
    const occupied = new Set();
    const dates = new Set(days.map(d=>isoLocal(d).slice(0,10)));
    for(const item of [...events,...tasks]) {
      if(!item.start || !dates.has(item.start.slice(0,10))) continue;
      const a=new Date(item.start), b=new Date(new Date(item.end)-1);
      const last=a.toDateString()===b.toDateString()?b.getHours():23;
      for(let h=a.getHours();h<=last;h++) occupied.add(h);
    }
    visible=dayHours.filter(h=>all || h===0 || h>=6 || occupied.has(h));
    $("#ctHours").textContent=all?"折叠凌晨":"显示全天";
    $("#ctHours").setAttribute("aria-pressed",String(all));
    return visible;
  }
  $("#ctHours").onclick=()=>{
    all=!all;
    localStorage.setItem("calendarFullDay",all);
    renderCal();
    $("#calScroll").scrollTop=0;
  };
  const position = d => (visible.indexOf(d.getHours())+d.getMinutes()/60)*HOUR_H;
  function slot(col,y) {
    const index=Math.min(visible.length*2-1,Math.max(0,Math.floor((y-col.getBoundingClientRect().top)*2/HOUR_H)));
    const d=new Date(col.dataset.day+"T00:00");
    d.setHours(visible[Math.floor(index/2)],index%2*30);
    return d;
  }

  function open(id, key) {
    calSel = null;
    pending = uid({id, key});
    go("cal");
  }
  function load(rows) {
    tasks = rows;
    if (pending) {
      const t = find(pending);
      pending = null;
      if (t) edit(uid(t));
      else toast("待办已变更，请重新打开纪要");
    } else if (calSel?.startsWith("task:") && !find(calSel)) calSel = null;
  }
  function layout(events, day) {
    const blocks = tasks.filter(t => t.start?.startsWith(day)).map(t => ({
      id:uid(t), mode:"task" + (t.done ? " complete" : ""), start:t.start, end:t.end, title:t.text
    }));
    const sorted = events.filter(e => e.start.startsWith(day)).concat(blocks).sort((a,b) => a.start.localeCompare(b.start));
    // Partition overlapping visual intervals into columns, including minimum button height.
    let group = [], ends = [], until = 0;
    function finish() { for (const e of group) e.width = 100 / ends.length; }
    const result = [];
    for (const event of sorted) {
      const a = new Date(event.start), b = new Date(event.end);
      const top = position(a);
      const hgt = Math.max(22, (b-a)/3600000*HOUR_H-2);
      if (top >= until) { finish(); group = []; ends = []; }
      let lane = ends.findIndex(y => y <= top);
      if (lane < 0) lane = ends.length;
      ends[lane] = top+hgt;
      until = Math.max(until, ends[lane]);
      const entry = {...event, top, hgt, lane};
      group.push(entry); result.push(entry);
    }
    finish();
    return result;
  }
  async function toggle(t, input) {
    input.disabled = true;
    try {
      await Reader.checkTask(t.id, t.key, input.checked);
      t.done = input.checked;
      if (S.page === "cal" && (!calSel || calSel === uid(t))) {
        renderCal();
      }
    } catch {
      input.checked = !input.checked;
    } finally { input.disabled = false; }
  }
  function list() {
    const counts = statuses.map((_, i) => tasks.filter(t => status(t) === i).length);
    if (filter == null) filter = counts[0] ? 0 : counts[1] ? 1 : counts[2] ? 2 : 0;
    const items = tasks.filter(t => status(t) === filter)
      .sort((a,b) => (a.start || "").localeCompare(b.start || "") || b.date.localeCompare(a.date));
    const tabs = statuses.map((s,i) => '<button data-filter="'+i+'" aria-pressed="'+(filter===i)+'">'+s+' '+counts[i]+'</button>').join("");
    const rows = items.map(t =>
      '<div class="ct-row" draggable="true"><input type="checkbox" aria-label="完成 '+esc(t.text)+'" '+(t.done?"checked":"")+'>'+
      '<button title="查看与排期"><b>'+esc(t.text)+'</b>'+
      (t.start?'<time>'+esc(t.start.replace("T"," "))+' – '+t.end.slice(11)+'</time>':"")+
      meta(t)+'<small>来源 · '+esc(t.title)+'</small></button></div>'
    ).join("");
    side.insertAdjacentHTML("afterbegin",'<section class="ct-list"><h3>会议待办</h3><div class="seg">'+tabs+'</div>'+
      (rows||'<p class="hint">暂无'+statuses[filter]+'的待办</p>')+'</section>');
    $$("[data-filter]",side).forEach(b => b.onclick = () => { filter = +b.dataset.filter; renderCalSide(); });
    $$(".ct-row",side).forEach((el,i) => {
      $("input",el).onchange = e => toggle(items[i],e.target);
      $("button",el).onclick = () => edit(uid(items[i]));
      el.ondragstart = e => beginDrag(e,uid(items[i]));
    });
  }
  const type="application/x-huisheng-task", nav=$('[data-page="cal"]');
  const ghost=document.createElement("div");
  ghost.className="ct-drop";
  function beginDrag(e,id) {
    e.dataTransfer.setData(type,id);
    e.dataTransfer.effectAllowed="move";
    if(S.page!=="cal")nav.classList.add("ct-target");
  }
  document.addEventListener("dragstart",e=>{
    const row=e.target.closest(".read-task");
    if(!row || !e.target.matches(".read-task"))return;
    const d=S.detail, state=d?.task_state?.[$("[data-task]",row).dataset.task];
    if(state)beginDrag(e,uid({id:d.id,key:state.key}));
  });
  document.addEventListener("dragend",()=>{ghost.remove();nav.classList.remove("ct-target")});
  nav.ondragenter=nav.ondragover=e=>{
    if(!e.dataTransfer.types.includes(type)) return;
    e.preventDefault();
    if(S.page!=="cal") {
      calSel=null;
      go("cal");
    }
  };
  nav.ondrop=e=>{
    const id=e.dataTransfer.getData(type);
    if(!id)return;
    e.preventDefault();
    if(find(id))edit(id);
    else pending=id;
  };
  function range(t,start) {
    const length=t.start?new Date(t.end)-new Date(t.start):3600000;
    return new Date(Math.min(+start+length,new Date(start).setHours(23,59,0,0)));
  }
  function bindGrid() {
    $$("#calGrid .cal-ev.task").forEach(el=>{
      el.draggable=true;
      el.ondragstart=e=>beginDrag(e,el.dataset.eid);
    });
    $$("#calGrid [data-day]").forEach(col => {
      col.ondragover = e => {
        if(!e.dataTransfer.types.includes(type))return;
        e.preventDefault();
        const d=slot(col,e.clientY);
        ghost.style.top=position(d)+"px";
        ghost.textContent=isoLocal(d).slice(11);
        if(ghost.parentNode!==col)col.append(ghost);
      };
      col.ondragleave=e=>{if(!col.contains(e.relatedTarget)&&ghost.parentNode===col)ghost.remove()};
      col.ondrop = e => {
        const id = e.dataTransfer.getData(type), t=find(id);
        ghost.remove();
        if (!t) return;
        e.preventDefault();
        const start=slot(col,e.clientY);
        calSel=id;
        update(t,isoLocal(start),isoLocal(range(t,start)));
      };
    });
  }
  function edit(id) {
    const t = find(id);
    if (!t) return;
    calSel = id;
    const today = new Date();
    const day = weekStart(today).getTime() === calWeek.getTime() ? today : new Date(calWeek);
    day.setHours(9,0,0,0);
    const start = t.start ? new Date(t.start) : day;
    const end = range(t,start);
    const stamp = isoLocal(start);
    side.innerHTML = '<h3>安排待办</h3><label class="ct-check"><input type="checkbox" '+(t.done?"checked":"")+'>'+esc(t.text)+'</label>'+
      meta(t)+'<button id="ctSource">来源：'+esc(t.title)+'</button>'+
      '<label class="field"><span>日期</span><input id="ctDate" class="inp" type="date" value="'+stamp.slice(0,10)+'"></label>'+
      '<div class="row2"><label class="field"><span>开始</span><input id="ctStart" class="inp" type="time" value="'+stamp.slice(11)+'"></label>'+
      '<label class="field"><span>结束</span><input id="ctEnd" class="inp" type="time" value="'+isoLocal(end).slice(11)+'"></label></div>'+
      '<div class="acts"><button class="btn pri" id="ctSave">保存排期</button>'+
      (t.start?'<button class="btn gh" id="ctClear">取消排期</button>':"")+'<button class="btn gh" id="ctCancel">返回</button></div>';
    side.scrollTop = 0;
    $(".ct-check input").onchange = e => toggle(t,e.target);
    $("#ctSource").onclick = () => { calSel = null; Reader.visit(t); };
    $("#ctCancel").onclick = () => { calSel = null; renderCal(); };
    $("#ctSave").onclick = () => {
      const d = $("#ctDate").value, a = $("#ctStart").value, b = $("#ctEnd").value;
      if (!d || !a || !b || b <= a) return toast("请填完整日期，结束时间须晚于开始时间",true);
      return update(t, d+"T"+a, d+"T"+b);
    };
    if (t.start) $("#ctClear").onclick = () => update(t,"","");
    if (weekStart(start).getTime() !== calWeek.getTime()) {
      calWeek = weekStart(start);
      loadCal().then(() => { if (calSel === id) reveal(start); });
    } else {
      renderCal();
      reveal(start);
    }
  }
  function reveal(start) {
    $("#calScroll").scrollTop = Math.max(0, position(start)-HOUR_H);
    const day = $("#calGrid [data-day='"+isoLocal(start).slice(0,10)+"']");
    if (day) $("#calScroll").scrollLeft = day.offsetLeft-100;
  }
  async function update(t,start,end,undo=false) {
    const id = uid(t);
    const controls = $$(".acts button",side);
    controls.forEach(b=>b.disabled=true);
    try {
      await api("/api/reader/task/"+encodeURIComponent(t.id), {method:"PUT",body:{key:t.key,start,end}});
      const button=$("#ctUndo");
      button.hidden=undo;
      button.title="撤销排期："+t.text;
      button.onclick=()=>{
        const current=find(id);
        if(!current || (current.start||"")!==start || (current.end||"")!==end) {
          button.hidden=true;
          return toast("待办已更改，无法撤销");
        }
        calSel=id;
        return update(current,t.start||"",t.end||"",true);
      };
      if (calSel !== id) return;
      calSel = null;
      filter = t.done ? 2 : start ? 1 : 0;
      if (start) calWeek = weekStart(new Date(start));
      await loadCal();
      if (start) reveal(new Date(start));
      toast(undo?"已撤销排期":start?"已安排待办":"已取消排期");
    } catch {
      if(calSel===id&&!$("#ctSave"))calSel=null;
    } finally { controls.forEach(b=>b.disabled=false); }
  }
  return {open,load,layout,list,edit,bindGrid,meta,hours,position,slot};
})();
