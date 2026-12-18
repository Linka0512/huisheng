/* 同一主桌下的深聊独立保存；回主桌时只共享明确选择的内容。 */
window.Discussion=(()=>{
  const page=$("#page-roundtable"), dlg=$("#dcDialog"), mode=$("#dcMode"), memory=$("#rtMemory"), map=$("#dcMap");
  const memo=$("#dcMemo"), input=$("#rtInput");
  const state=new Map();
  let s,rows=[],view="讨论",drawing=0;
  const prefs=()=>state.get(s.id);
  const label=x=>x.title||"未命名讨论";
  const parent=id=>{
    const pid=rows.find(r=>r.id===id)?.parent;
    return pid&&rows.some(r=>r.id===pid)?pid:"";
  };
  const root=id=>{
    const seen=new Set();
    while(parent(id)&&!seen.has(id)){seen.add(id);id=parent(id)}
    return id;
  };
  const docked=()=>document.body.classList.contains("ws-dock");
  const btn=(id,text)=>'<button class="btn gh sm" id="'+id+'">'+esc(text)+'</button>';
  function modal(title,html){
    dlg.innerHTML='<header class="rt-head"><h2>'+esc(title)+'</h2>'+btn('dcCancel','关闭')+'</header>'+html;
    $("#dcCancel").onclick=()=>dlg.close();
    dlg.showModal();
  }
  function rooms(all,current){
    if(s&&prefs())prefs().memo=memo.value;
    rows=all;
    if(!state.has(current.id))state.set(current.id,{memo:"",mode:"自由发散",materials:[]});
    const saved=state.get(current.id);
    memo.value=saved.memo;mode.value=saved.mode;
    page.classList.remove("dc-list");
    setView("讨论");
  }
  function showRooms(){
    const row=(r,branch)=>{
      const title=esc(label(r.id===s.id?s:r));
      return '<div class="dc-room"><button data-room="'+esc(r.id)+'" title="'+title+'" aria-current="'+(r.id===s.id)+'" class="'+(branch?'dc-child':'')+'">'+title+'</button>'+
        '<button data-delete-room="'+esc(r.id)+'" title="删除讨论" aria-label="删除讨论：'+title+'"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+DiscussionMaps.trashIcon+'</svg></button></div>';
    };
    const family=root(s.id);
    $("#dcRooms").innerHTML=rows.filter(r=>!r.parent||!rows.some(p=>p.id===r.parent)).map(r=>row(r,false)+
      (family===r.id?rows.filter(x=>x.parent&&root(x.id)===family).map(x=>row(x,true)).join(""):"")).join("");
  }
  $("#dcRooms").onclick=e=>{
    if(e.target.dataset.room)openRoundtable(e.target.dataset.room);
    const id=e.target.closest("[data-delete-room]")?.dataset.deleteRoom;
    if(id)confirmDelete(id);
  };
  function confirmDelete(id){
    const row=rows.find(r=>r.id===id);
    if(!row)return;
    const title=esc(label(id===s.id?s:row));
    const children=rows.filter(r=>r.parent===id);
    if(children.length){
      modal("暂时无法删除",'<p>「'+title+'」下还有 '+children.length+' 个深聊分支，请先处理分支。</p>'+btn("dcReveal","查看分支"));
      $("#dcReveal").onclick=async()=>{dlg.close();await openRoundtable(id);page.classList.add("dc-list")};
      return;
    }
    if(id===s.id&&s.table_running)return modal("暂时无法删除","<p>AI 正在讨论，结束后才能删除。</p>");
    const related=row.kind==="brainstorm"?"这场讨论和原脑暴共用一份数据，原脑暴也会删除。":"";
    modal("删除"+(parent(id)?"深聊分支":"讨论")+"？",'<p><b>'+title+'</b><br>'+esc((row.created||"").replace("T"," "))+'</p>'+
      '<p>'+related+'本场发言、标记和关键记录将永久删除，无法恢复。</p><div class="idea-actions">'+btn("dcKeep","取消")+
      '<button class="btn sec sm" id="dcDelete">确认删除</button></div>');
    $("#dcKeep").onclick=()=>dlg.close();
    $("#dcKeep").focus();
    $("#dcDelete").onclick=async e=>{
      const b=e.currentTarget;b.disabled=true;
      try{
        await api("/api/brain/"+encodeURIComponent(id),{method:"DELETE"});
      }catch(err){b.disabled=false;if(b.isConnected)modalError(err.message);return}
      dlg.close();
      const family=root(id),next=parent(id);
      rows=rows.filter(r=>r.id!==id);state.delete(id);
      DiscussionMaps.forget(family,id);
      document.dispatchEvent(new CustomEvent("roundtable:deleted",{detail:id}));
      if(id===s.id)await openRoundtable(next);
      else{
        showRooms();
        if(view!=="讨论"&&family===root(s.id))await diagram();
      }
      toast("已删除讨论");
    };
    function modalError(message){
      let error=$('[role="alert"]',dlg);
      if(!error){error=document.createElement("p");error.role="alert";dlg.append(error)}
      error.textContent=message;
    }
  }
  $("#dcMenu").onclick=()=>{page.classList.remove("dc-overlay");page.classList.toggle("dc-list")};
  $("#dcPeople").onclick=()=>{
    $("#dcConfig").showModal();
    if($("#rtConfig").hidden)$("#rtConfigure").click();
  };
  $("#dcDone").onclick=()=>$("#dcConfig").close();
  page.classList.toggle("dc-hide",localStorage.getItem("discussionPanel")!=="open");
  function records(open){
    localStorage.setItem("discussionPanel",open?"open":"closed");
    page.classList.remove("dc-list");
    page.classList.toggle("dc-overlay",open&&(docked()||matchMedia("(max-width:1110px)").matches));
    page.classList.toggle("dc-hide",!open);
  }
  $("#dcRecords").onclick=()=>records(!$(".rt-host-pane").offsetWidth);
  $("#dcHide").onclick=()=>records(false);
  async function jot(el){
    const text=el.value.trim();if(!text)return;
    await api("/api/studio/notes",{method:"POST",body:{text}});
    if(el.value.trim()===text)el.value="";
    toast("已存入随手记");
  }
  function stashState(){$("#dcStash").hidden=!input.value.trim()}
  input.addEventListener("input",stashState);
  $("#dcStash").onclick=async()=>{await jot(input);stashState()};
  async function save(text){
    const id=s.id;
    if(!text.trim())return;
    getSelection().removeAllRanges();
    await updateRoundtable("/records",{text:text.trim()});
    if(id!==s.id)return;
    $('[data-host-tab="records"]').click();
    $("#rtHost").scrollTop=0;
    toast("已记下");
  }
  $("#dcSave").onclick=async()=>{
    const text=memo.value,id=s.id;
    await save(text);
    if(s.id===id&&memo.value===text)memo.value="";
  };
  memo.onkeydown=e=>{
    if(e.key==="Enter"&&!e.isComposing&&!e.shiftKey){e.preventDefault();$("#dcSave").click()}
  };
  const pin=p=>Studio.place(p.text,p.role||"讨论",s.studio?.canvas);
  async function deepen(point){
    const owner=point.room||s.id,source=point.localId||point.id;
    const existing=rows.find(r=>r.parent===owner&&r.source_line===source);
    if(existing){
      const branch=await api("/api/brain/"+existing.id);
      if(branch.studio?.items?.[0]===point.text)return openRoundtable(existing.id);
    }
    return Studio.discuss([point.text],point.role||"讨论原话",s.studio?.canvas,owner,source);
  }
  function log(){
    const list=s.records||[];
    const html=list.slice().reverse().map(r=>'<article data-record="'+esc(r.id)+'"><p class="sel">'+esc(r.text)+'</p><button data-a="pin">画布</button><button data-a="deep">深聊</button><button data-a="vault">存入 Obsidian</button><button data-a="remove">删除</button></article>').join("")||'<p class="hint">暂无记录</p>';
    if($("#dcLog").innerHTML!==html)$("#dcLog").innerHTML=html;
  }
  $("#dcLog").onclick=e=>{
    const a=e.target.dataset.a;
    if(!a)return;
    const r=s.records.find(x=>x.id===e.target.closest("article").dataset.record);
    if(a==="pin")return pin(r);
    if(a==="vault")return Vault.save(s.title+" · 关键记录",r.text);
    if(a==="deep")return deepen(r);
    return updateRoundtable("/records",{remove:r.id});
  };
  function bring(){
    const host=s.table_host?.[s.table_round||0];
    const list=[host?.summary,host?.note,...(s.records||[]).map(x=>x.text),...(s.table_marks||[]).map(x=>x.quote)].filter(Boolean);
    const id=root(s.id),request_id=crypto.randomUUID();
    modal("带回主桌",'<p>'+esc(s.title)+'</p>'+list.map((x,i)=>'<label><input type="checkbox" value="'+i+'"> '+esc(x)+'</label>').join("")+
      '<textarea class="inp" rows="4" placeholder="补充结论…" aria-label="补充结论"></textarea><button class="btn pri" id="dcMerge">带回主桌</button>');
    $("#dcMerge").onclick=async e=>{
      const text=[...$$("input:checked",dlg).map(x=>list[x.value]),$("textarea",dlg).value.trim()].filter(Boolean).join("\n");
      if(!text)return toast("请选择或写下一条结论");
      const b=e.currentTarget;b.disabled=true;
      try{
        await api("/api/brain/"+id+"/roundtable/messages",{method:"POST",body:{text:"深聊带回：\n"+text,request_id}});
        dlg.close();await openRoundtable(id);input.focus();
      }finally{b.disabled=false}
    };
  }
  function options(){
    return {scope:memory.selectedOptions[0].text,mode:mode.value,materials:prefs().materials,memory:memory.value!=="fresh"};
  }
  mode.onchange=()=>prefs().mode=mode.value;
  function tools(){
    stashState();
    $("#dcPreview").textContent=options().scope;
    const count=prefs().materials.length+(s.meeting_refs?.length||0);
    $("#dcMaterials").textContent="引用材料"+(count?" · "+count:"");
    for(const el of [mode,$("#dcPreview"),$("#dcMaterials")])el.disabled=!!s.table_running;
  }
  $("#dcPreview").onclick=()=>{
    modal("讨论者可见范围",'<select class="inp" aria-label="范围">'+memory.innerHTML+'</select><p class="sel" id="dcVisible"></p><button class="btn pri" id="dcUse">使用此范围</button>');
    const pick=$("select",dlg),out=$("#dcVisible"),use=$("#dcUse");
    pick.value=memory.value;
    let ticket=0;
    pick.onchange=async()=>{
      const t=++ticket;use.disabled=true;out.textContent="正在预览…";
      try{
        const data=await api("/api/brain/"+s.id+"/preview",{method:"POST",body:{...options(),scope:pick.selectedOptions[0].text,memory:pick.value!=="fresh",topic:input.value.trim()}});
        if(t===ticket){out.textContent=data.text;use.disabled=false}
      }catch(err){if(t===ticket)out.textContent=err.message}
    };
    pick.onchange();
    use.onclick=()=>{memory.value=pick.value;tools();dlg.close()};
  };
  $("#dcMaterials").onclick=async()=>{
    const id=s.id,notes=await api("/api/notes?q=&tag=");
    if(id!==s.id)return;
    const list=[...new Set([...prefs().materials,...notes.map(n=>n.text).filter(Boolean)])];
    modal("引用材料",btn("dcMeet",$("#rtSources").textContent)+btn("dcVault","从知识库选择")+'<h3>随手记</h3>'+list.map((x,i)=>'<label><input type="checkbox" value="'+i+'" '+(prefs().materials.includes(x)?"checked":"")+'> '+esc(x)+'</label>').join("")+
      '<textarea class="inp" rows="3" placeholder="补充一条材料…"></textarea><button class="btn pri" id="dcAttach">加入本轮</button>');
    function attach(){
      prefs().materials=[...$$("input:checked",dlg).map(x=>list[x.value]),$("textarea",dlg).value.trim()].filter(Boolean);
      dlg.close();tools();
    }
    $("#dcAttach").onclick=attach;
    $("#dcMeet").onclick=()=>{attach();$("#rtSources").click()};
    $("#dcVault").onclick=()=>{attach();go("vault")};
  };
  async function diagram(){
    const ticket=++drawing,id=root(s.id);
    const sessions=await Promise.all(rows.filter(r=>root(r.id)===id).map(r=>r.id===s.id?s:api("/api/brain/"+r.id)));
    if(ticket!==drawing)return;
    const points=[];
    for(const room of sessions){
      const data=room.studio;
      // Line and record IDs are only unique within their own discussion.
      const key=local=>room.id+":"+local;
      let base=data?.source_line?(data.source_line.startsWith("map:")?data.source_line:data.parent+":"+data.source_line):"";
      if(data?.items?.length&&!base){
        data.items.forEach((text,i)=>points.push({id:key("item"+i),localId:"item"+i,text,parent:"",kind:"材料",role:data.label,refs:[],room:room.id}));
        base=key("item0");
      }
      let focus=base;
      for(const l of room.lines){
        const ai=l.src==="ai";
        const refs=(l.source_ids||[]).map(key);
        points.push({id:key(l.id),localId:l.id,text:l.text,role:l.role||(ai?"AI":"我"),kind:ai?(l.phase==="review"?"反驳":"换个视角"):"核心问题",
          parent:ai?refs[0]||focus:base,refs,room:room.id,line:true});
        if(!ai)focus=key(l.id);
      }
      for(const r of room.records||[])points.push({id:key(r.id),localId:r.id,text:r.text,kind:"关键记录",role:"我",parent:base,refs:[],room:room.id});
    }
    const jump=async p=>{
      if(p.room!==s.id)await openRoundtable(p.room);
      setView("讨论");
      if(p.line){
        const el=$$('.rt-answer').find(x=>x.dataset.line===p.localId);
        if(el){el.focus();el.scrollIntoView({block:"center"})}
      }else modal(p.kind,'<p class="sel">'+esc(p.text)+'</p>');
    };
    DiscussionMaps.render(map,view,{id,title:sessions.find(x=>x.id===id)?.title||s.title,points,jump,deepen,pin});
  }
  function setView(name){
    view=name;drawing++;
    $("#dcViews").value=view;
    const talk=view==="讨论";
    $(".rt-panels .rt-pane").hidden=!talk;
    map.hidden=talk;
    $(".dc-compose").hidden=!talk;
    if(!talk)diagram();
  }
  $("#dcViews").onchange=e=>setView(e.target.value);
  function render(next){
    const changed=s?.lines.length!==next.lines.length||s?.records?.length!==next.records?.length;
    s=next;
    showRooms();tools();log();
    const run=s.table_rounds?.[s.table_round];
    const seated=roundtableSeats();
    $("#dcSeats").innerHTML='<small>本轮</small>'+seated.map(p=>{
      const status=run?.agents?.[p.id]?.status;
      const active=s.table_running&&p.speak;
      const suffix=active?({thinking:"思考中",done:"完成",failed:"失败"}[status]||"等待"):"";
      return '<button aria-pressed="'+!!p.speak+'" data-seat="'+esc(p.id)+'" '+(s.table_running?'disabled':'')+' title="'+esc(p.model)+'">'+esc(p.role)+(suffix?" · "+suffix:"")+'</button>';
    }).join("")+(s.table_running&&run?.phase==="synthesis"?"<small>主持人整理中</small>":"");
    const items=s.studio?.items||[];
    const parentId=parent(s.id);
    $("#wsContext").innerHTML=(items.length?btn("dcContext",(parentId?"深聊 · "+items[0].slice(0,24):s.studio.label+" · "+items.length+" 条")):"")+
      (parentId?btn("dcMain","回主桌")+btn("dcBring","带回主桌"):"");
    if(items.length)$("#dcContext").onclick=()=>modal("讨论材料",items.map(x=>'<p class="sel">'+esc(x)+'</p>').join(""));
    if(parentId){
      $("#dcMain").onclick=()=>openRoundtable(root(s.id));
      $("#dcBring").onclick=bring;
    }
    if(changed&&view!=="讨论")diagram();
  }
  $("#dcSeats").onclick=e=>{if(e.target.dataset.seat)toggleSeat(e.target.dataset.seat)};
  async function attachMaterials(items,id){
    await go("roundtable",id);
    if(s?.id!==id||S.page!=="roundtable")return false;
    prefs().materials=[...new Set([...prefs().materials,...items])];
    tools();input.focus();toast("已加入讨论材料，尚未发送");
    return true;
  }
  return {rooms,render,save,deepen,options,attachMaterials,sent(){prefs().materials=[];tools()}};
})();
