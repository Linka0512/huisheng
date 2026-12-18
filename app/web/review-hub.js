window.ReviewHub = (() => {
  const base="/api/review-hub";
  const names={insights:"跨会议洞察",decisions:"决策档案",promises:"承诺追踪",issues:"问题池"};
  const dlg=document.createElement("dialog");
  dlg.className="idea-dialog review-hub";
  dlg.setAttribute("aria-label","会议复盘");
  dlg.innerHTML=`<header><div id="rhTabs" class="tabs"></div><button id="rhClose" class="btn gh sm">关闭</button></header>
    <div class="rh-tools"><input type="search" class="inp" id="rhQuery" placeholder="查找内容、来源或负责人" aria-label="查找复盘">
    <select id="rhFilter" class="inp" aria-label="跟进状态"></select><button class="btn sec sm" id="rhAdd">新增问题</button></div>
    <div class="rh-main"><div id="rhList"></div><section id="rhDetails"></section></div>
    <p id="rhError" role="alert" hidden></p>`;
  document.body.append(dlg);
  const list=$("#rhList"), pane=$("#rhDetails"), query=$("#rhQuery"), filter=$("#rhFilter"), error=$("#rhError");
  let active="insights", selected="", rows=[], statuses={}, ticket=0;
  const drafts=new Map();
  const fail=e=>{error.hidden=false;error.textContent=e.message};
  const opts=choices=>choices.map(v=>'<option>'+esc(v)+'</option>').join("");
  async function open(view="insights", id=""){
    const key=++ticket;
    if(!dlg.open)dlg.showModal();
    error.hidden=true;
    list.textContent="正在整理…";pane.textContent="";
    try{
      const data=await api(base);
      if(key!==ticket||!dlg.open)return;
      rows=data.rows;statuses=data.statuses;
      selectTab(view,id);
    }catch(e){fail(e)}
  }
  function selectTab(view,id=""){
    active=view;selected=id;query.value="";
    $("#rhAdd").hidden=view!=="issues";
    $("#rhTabs").innerHTML=Object.entries(names).map(([k,title])=>'<button data-kind="'+k+'" aria-selected="'+(active===k)+'">'+title+'</button>').join("");
    filter.innerHTML='<option value="">全部状态</option>'+opts(statuses[active]);
    draw();
  }
  function draw(){
    error.hidden=true;
    const q=query.value.trim().toLowerCase();
    const shown=rows.filter(r=>r.kind===active&&(!filter.value||filter.value===r.status)&&
      [r.text,r.source,r.owner,r.note,...(r.evidence||[]).map(e=>e.text)].join(" ").toLowerCase().includes(q));
    const current=shown.find(r=>r.id===selected)||shown[0];
    selected=current?.id||"";
    list.innerHTML=shown.map(r=>'<button data-review="'+r.id+'" aria-current="'+(r===current)+'"><small><span>'+esc(r.status)+'</span> '+esc(r.date.slice(0,10))+'</small>'+
      '<b>'+esc(r.evidence?.[1].text||r.text)+'</b><small>'+esc([r.owner,r.source].filter(Boolean).join(" · "))+'</small></button>').join("");
    if(!current){
      pane.innerHTML='<p class="hint">'+(q||filter.value?"没有匹配的记录":"暂无"+names[active])+'</p>';
      return;
    }
    detail(current);
  }
  function detail(r){
    const sources=r.evidence||[r], draft=drafts.get(r.id)||r;
    const meta=s=>[s.date.slice(0,10),s.source,s.label,s.speaker].filter(Boolean).join(" · ");
    pane.innerHTML='<h3>'+esc(r.text)+'</h3>'+
      sources.map((s,i)=>'<article><small>'+esc(meta(s))+'</small>'+
      (r.evidence?'<p class="sel">'+esc(s.text)+'</p>':"")+
      (s.mid?'<button class="btn gh sm" data-from="'+i+'">'+(s.at==null?"查看会议":"查看原话 "+clock(s.at))+'</button>':"")+'</article>').join("")+
      '<form><div class="rh-line"><label>跟进状态<select class="inp" name="status">'+opts(statuses[active])+'</select></label>'+
      (r.key?'<span>'+esc([r.owner,r.due,r.scheduled?.replace("T"," ")].filter(Boolean).join(" · "))+'</span><button type="button" id="rhPlan" class="btn sec sm">日历排期</button>':
        '<label>负责人<input class="inp" name="owner" maxlength="80"></label><label>跟进日期<input class="inp" name="due" type="date"></label>')+
      '</div><label>依据与复盘<textarea class="inp" name="note" maxlength="6000" rows="4"></textarea></label>'+
      '<footer><button class="btn pri sm">保存跟进</button><button type="button" class="btn sec sm" id="rhDiscuss">发起讨论</button>'+
      (r.label==="手动收录"?'<button type="button" class="btn gh sm" id="rhRemove">删除</button>':"")+'</footer></form>';
    pane.scrollTop=0;
    const form=$("form",pane);
    for(const field of ["status","note","owner","due"]){
      if(form.elements[field])form.elements[field].value=draft[field]||"";
    }
    const body=()=>Object.fromEntries(new FormData(form));
    form.oninput=()=>drafts.set(r.id,body());
    form.onsubmit=async e=>{
      e.preventDefault();
      const values=body();
      const save=$("footer button",form);
      save.disabled=true;
      try{
        const patch=await api(base+"/"+r.id,{method:"PUT",body:values});
        Object.assign(r,patch);
        drafts.delete(r.id);
        if(r.key&&S.detail?.id===r.mid){
          const task=S.detail.task_state?.find(t=>t.key===r.key);
          if(task){task.done=r.status==="已完成";renderDetail()}
        }
        if(form.isConnected){filter.value="";draw();toast("已保存跟进")}
      }catch(err){fail(err)}
      finally{save.disabled=false}
    };
    $$("[data-from]",pane).forEach(b=>b.onclick=()=>{
      const source=sources[+b.dataset.from];
      dlg.close();Reader.visit({kind:"meet",id:source.mid,at:source.at,tab:"minutes"});
    });
    $("#rhDiscuss").onclick=()=>{
      const lines=sources.map(src=>meta(src)+"："+src.text);
      if(r.evidence)lines.unshift("待核对的关联："+r.text);
      if(r.note)lines.push("已保存的复盘："+r.note);
      dlg.close();Studio.discuss(lines,names[active]);
    };
    if(r.key)$("#rhPlan").onclick=()=>{dlg.close();CalendarTasks.open(r.mid,r.key)};
    if($("#rhRemove"))$("#rhRemove").onclick=async e=>{
      const b=e.currentTarget;
      if(!b.dataset.confirm){b.dataset.confirm="yes";b.textContent="确认删除";return}
      try{
        await api(base+"/issues/"+r.id,{method:"DELETE"});
        rows=rows.filter(x=>x!==r);drafts.delete(r.id);draw();
      }catch(err){fail(err)}
    };
  }
  $("#rhAdd").onclick=()=>{
    pane.innerHTML=`<h3>新增问题</h3><form>
      <label>问题<textarea class="inp" name="text" rows="4" maxlength="3000" required></textarea></label>
      <label>来源<select class="inp" name="type">${opts(["随手记","AI 讨论","知识库","其他"])}</select></label>
      <label>来源名称或链接<input class="inp" name="source" maxlength="260" required></label>
      <footer><button class="btn pri sm">收录问题</button><button type="button" id="rhCancel" class="btn gh sm">取消</button></footer></form>`;
    $("#rhCancel").onclick=draw;
    $("textarea",pane).focus();
    $("form",pane).onsubmit=async e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(e.target));
      if(!data.source.trim())return;
      try{
        const created=await api(base+"/issues",{method:"POST",body:{text:data.text,source:data.type+" · "+data.source}});
        rows.unshift({...created,status:"未解决",note:""});
        selectTab("issues",created.id);
      }catch(err){fail(err)}
    };
  };
  $("#rhTabs").onclick=e=>{if(e.target.dataset.kind)selectTab(e.target.dataset.kind)};
  list.onclick=e=>{const id=e.target.closest("[data-review]")?.dataset.review;if(id){selected=id;draw()}};
  query.oninput=filter.onchange=draw;
  $("#rhClose").onclick=()=>dlg.close();
  $("#reviewOpen").onclick=()=>open(active,selected);
  return {open};
})();
