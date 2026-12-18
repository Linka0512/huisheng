window.Studio = (() => {
  /*ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
  const shapes={"Plus":[["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],"Undo2":[["path",{"d":"M9 14 4 9l5-5"}],["path",{"d":"M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"}]],"Redo2":[["path",{"d":"m15 14 5-5-5-5"}],["path",{"d":"M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"}]],"Hand":[["path",{"d":"M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"}],["path",{"d":"M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"}],["path",{"d":"M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"}],["path",{"d":"M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"}]],"Scan":[["path",{"d":"M3 7V5a2 2 0 0 1 2-2h2"}],["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],["path",{"d":"M21 17v2a2 2 0 0 1-2 2h-2"}],["path",{"d":"M7 21H5a2 2 0 0 1-2-2v-2"}]],"Minus":[["path",{"d":"M5 12h14"}]],"X":[["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]],"Pencil":[["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],"Trash2":[["path",{"d":"M10 11v6"}],["path",{"d":"M14 11v6"}],["path",{"d":"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"}],["path",{"d":"M3 6h18"}],["path",{"d":"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"}]],"SquareDashedMousePointer":[["path",{"d":"M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z"}],["path",{"d":"M5 3a2 2 0 0 0-2 2"}],["path",{"d":"M19 3a2 2 0 0 1 2 2"}],["path",{"d":"M5 21a2 2 0 0 1-2-2"}],["path",{"d":"M9 3h1"}],["path",{"d":"M9 21h2"}],["path",{"d":"M14 3h1"}],["path",{"d":"M3 9v1"}],["path",{"d":"M21 9v2"}],["path",{"d":"M3 14v1"}]]};
  shapes.Inbox=[["polyline",{"points":"22 12 16 12 14 15 10 15 8 12 2 12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}]];
  function icon(name){
    const nodes=shapes[name].map(([tag,attrs])=>"<"+tag+" "+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(" ")+"/>").join("");
    return '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">'+nodes+'</svg>';
  }
  const base = "/api/studio", boards = base + "/boards";
  const paper = $("#wsPaper"), world = $("#wsWorld"), dialog = $("#wsDialog"), draft = $("#wsDraft");
  document.body.append(dialog);
  const views = ["原始画布","逻辑重组","创新组合","矛盾发现","潜在机会","思维盲区"];
  const tabs = {notes:"随手记",studio:"整理画布",roundtable:"AI 讨论",vault:"知识库"};
  for(const seg of $$(".mode-seg")) {
    seg.replaceChildren();
    for(const [key,name] of Object.entries(tabs)) {
      const button = document.createElement("button");
      button.textContent = name;
      button.dataset.brmode = key;
      button.setAttribute("aria-pressed", String(seg.closest(".page").id === "page-"+key));
      button.onclick = () => go(key);
      seg.append(button);
    }
  }
  const tool = (action,name,title) => '<button class="btn gh sm" data-w="'+action+'" aria-label="'+title+'" title="'+title+'">'+icon(name)+'</button>';
  const button = (action,title) => '<button class="btn sec sm" data-w="'+action+'">'+title+'</button>';
  let book, session, mode=0, z=1, x=0, y=0, hand=false, drag, layout=[], loading=0, busy=false;
  let saving=Promise.resolve(), failure=null;
  const selected=new Set(), undo=[], redo=[];
  const target = () => book.notes.filter(n=>!selected.size||selected.has(n.id));
  const find = () => book.results[views[mode]];
  const isDock = () => document.body.classList.contains("ws-dock");
  const error = e => toast(e.message,true);
  const names = ["mint","blue","amber","violet","red"];
  function checkpoint() {
    undo.push(structuredClone(book));
    if(undo.length>32)undo.shift();
    redo.length=0;
  }
  // Serialize writes so drag, undo and AI results always build on the last acknowledged revision.
  function persist() {
    const owner=book, data=structuredClone(owner);
    saving=saving.then(async()=>{
      data.revision=owner.revision;
      try{
        const saved=await api(boards+"/"+owner.id,{method:"PUT",body:data});
        owner.revision=saved.revision;failure=null;
        $("#wsRetry").hidden=true;
      }catch(e){
        failure=e;$("#wsRetry").hidden=false;
      }
    });
    return saving;
  }
  async function flush(){
    await saving;
    if(failure)throw failure;
  }
  function commit(refit=true){
    render(refit);return persist();
  }
  function history(from,to){
    if(!from.length)return;
    to.push(structuredClone(book));
    Object.assign(book,from.pop(),{revision:book.revision});
    selected.clear();mode=0;
    commit();
  }
  async function open(id) {
    const ticket=++loading;
    await flush();
    if(book&&!id){render(true);return}
    const list=await api(boards);
    if(ticket!==loading)return;
    const want=id||localStorage.getItem("wsBook");
    const chosen=list.find(b=>b.id===want)||list[0];
    const next=chosen?await api(boards+"/"+chosen.id):await api(boards,{method:"POST",body:{title:"我的画布"}});
    if(ticket!==loading)return;
    if(!list.length)list.push(next);
    $("#wsBook").replaceChildren(...list.map(b=>new Option(b.title,b.id)));
    $("#wsBook").value=next.id;
    localStorage.setItem("wsBook",next.id);
    book=next;draft.value=localStorage.getItem("wsDraft:"+book.id)||"";
    selected.clear();mode=0;undo.length=redo.length=0;
    render(true);
  }
  function transform(){
    world.style.transform="translate("+x+"px,"+y+"px) scale("+z+")";
    $("#wsZoom").textContent=Math.round(z*100)+"%";
    paper.style.backgroundPosition=x+"px "+y+"px";
  }
  function fit(){
    if(!paper.clientWidth)return;
    const xs=layout.map(n=>n.x), ys=layout.map(n=>n.y);
    const left=Math.min(...xs),top=Math.min(...ys);
    const w=Math.max(...xs)-left+196,h=Math.max(...ys)-top+112;
    z=layout.length?Math.min(1.2,Math.max(.1,Math.min((paper.clientWidth-44)/w,(paper.clientHeight-192)/h))):1;
    x=layout.length?(paper.clientWidth-w*z)/2-left*z:0;
    y=layout.length?(paper.clientHeight-h*z)/2-top*z-12:0;
    transform();
  }
  function zoom(f,cx=paper.clientWidth/2,cy=paper.clientHeight/2){
    const next=Math.max(.1,Math.min(3,z*f));
    x=cx-(cx-x)*next/z;y=cy-(cy-y)*next/z;z=next;transform();
  }
  function card(n,i){
    const tint=names[book.notes.findIndex(a=>a.id===n.id)%names.length];
    return '<div class="ws-note '+(selected.has(n.id)?'picked':'')+'" data-idx="'+i+'" style="--tone:var(--'+tint+');left:'+n.x+'px;top:'+n.y+'px" title="'+esc(n.text)+'"><header><small>'+esc(n.origin||"我的想法")+'</small>'+
      tool("edit:"+i,"Pencil","编辑便签")+'</header><p>'+esc(n.text)+'</p></div>';
  }
  function paint(){
    const f=find(), vertical=paper.clientWidth<580;
    layout=f?f.refs.map((id,i)=>{
      const n=book.notes.find(a=>a.id===id);
      return {...n,x:vertical?0:i*334,y:vertical?i*201:(mode===2||mode===4?i%2*144:0)};
    }):book.notes.map(n=>({...n}));
    let edges="";
    if(f)f.edges.forEach((text,i)=>{
      const a=layout[i],b=layout[i+1];
      const u=a.x+98,v=a.y+56,w=b.x+98,h=b.y+56;
      edges+='<svg class="ws-line"><line x1="'+u+'" y1="'+v+'" x2="'+w+'" y2="'+h+'"/></svg><span class="ws-relation" style="left:'+(u+w)/2+'px;top:'+(v+h)/2+'px">'+esc(text)+'</span>';
    });
    world.innerHTML=edges+layout.map(card).join("");
    $("#wsBlank").hidden=!!layout.length;
    $("#page-studio").classList.toggle("ws-empty",!layout.length);
    $("#wsDiscuss").disabled=!layout.length;
    $("#wsDiscuss").textContent="讨论 "+(f?layout.length:target().length)+" 条";
  }
  function render(refit=false){
    if(!book)return;
    $("#page-studio").classList.toggle("ws-results",!!(Object.keys(book.results).length||book.saved.length));
    $("#wsViews").innerHTML=views.map((v,i)=>i&&!book.results[v]?"":'<button data-w="view:'+i+'" class="btn gh sm" aria-pressed="'+(mode===i)+'">'+v+'</button>').join("");
    $("#wsTools").innerHTML=tool("box","SquareDashedMousePointer","框选")+tool("pan","Hand","平移")+tool("out","Minus","缩小")+'<small id="wsZoom"></small>'+tool("in","Plus","放大")+tool("fit","Scan","适应窗口")+
      (selected.size&&!mode?tool("clear","X","取消选择"):"");
    $('[data-w="'+(hand?"pan":"box")+'"]').setAttribute("aria-pressed","true");
    paper.classList.toggle("pan",hand);
    $('[data-w="undo"]').disabled=!undo.length;
    $('[data-w="redo"]').disabled=!redo.length;
    $("#wsThink").disabled=busy||!book.notes.length;
    $("#wsThink").textContent=busy?"思考中…":Object.keys(book.results).length?"再想一次":"多视角思考";
    let html='<h3>多视角思考</h3>';
    for(const [i,name] of views.entries()){
      const f=book.results[name];
      if(!f)continue;
      const kept=book.saved.some(k=>k.body===f.body);
      html+='<article><small>'+name+'</small><button class="ws-question" data-w="view:'+i+'">'+esc(f.title)+'</button>'+
        (mode===i?'<p>'+esc(f.body)+'</p><p>验证：'+esc(f.test)+'</p>'+button("keep",kept?"取消保留":"保留")+button("seed","放上画布"):"")+'</article>';
    }
    if(!Object.keys(book.results).length)html+='<p class="hint">'+(busy?'正在分析便签…':selected.size?'已选 '+selected.size+' 条':'暂无分析结果')+'</p>';
    html+='<h3>已保留 · '+book.saved.length+'</h3>';
    book.saved.forEach((f,i)=>{html+='<article><strong>'+esc(f.title)+'</strong><p>'+esc(f.body)+'</p>'+button("place:"+i,"放上画布")+tool("forget:"+i,"Trash2","取消保留")+'</article>'});
    $("#wsFindings").innerHTML=html;
    paint();if(refit)fit();else transform();
  }
  function add(texts,origin="我的想法"){
    const items=texts.map(t=>t.trim()).filter(Boolean);
    if(!items.length)return;
    checkpoint();selected.clear();mode=0;
    let k=0;
    const cols=paper.clientWidth<600?2:3;
    for(const text of items){
      let u,v;
      do{u=k%cols*228;v=Math.floor(k/cols)*144;k++}
      while(book.notes.some(n=>Math.abs(n.x-u)<209&&Math.abs(n.y-v)<125));
      book.notes.push({id:crypto.randomUUID(),text,x:u,y:v,origin});
    }
    return commit();
  }
  async function think(view=1){
    if(!book.notes.length||busy)return;
    const owner=book, ids=target().map(n=>n.id);
    const material=JSON.stringify(owner.notes.map(n=>[n.id,n.text]));
    busy=true;render();
    try{
      await flush();
      const avoid=selected.size?[]:Object.values(owner.results).map(f=>f.title);
      const result=await api(boards+"/"+owner.id+"/think",{method:"POST",body:{ids,revision:owner.revision,avoid}});
      if(book!==owner)return;
      if(JSON.stringify(owner.notes.map(n=>[n.id,n.text]))!==material){
        toast("便签已变化，未应用旧结果，请重新思考");return;
      }
      checkpoint();book.results=result;mode=view;selected.clear();await commit();
      $("#page-studio").classList.add("ws-results");
    }catch(e){error(e)}
    finally{busy=false;render()}
  }
  function modal(title,html,handler){
    dialog.innerHTML='<form><h2>'+esc(title)+'</h2>'+html+'<div class="idea-actions"><button type="button" class="btn gh">取消</button><button class="btn pri">确定</button></div></form>';
    $(".idea-actions button",dialog).onclick=()=>dialog.close();
    $("form",dialog).onsubmit=async e=>{
      e.preventDefault();
      const ok=$(".pri",dialog);ok.disabled=true;
      try{if(await handler()!==false)dialog.close()}catch(err){error(err)}
      finally{ok.disabled=false}
    };
    dialog.showModal();
  }
  function rename(create){
    modal(create?"新画布":"重命名",'<input class="inp" maxlength="80" required value="'+(create?'':esc(book.title))+'">',async()=>{
      const title=$("input",dialog).value.trim();
      if(!title)return false;
      await flush();
      if(create){
        const b=await api(boards,{method:"POST",body:{title}});
        await open(b.id);
      }else{
        book.title=title;$("#wsBook").selectedOptions[0].textContent=title;
        await persist();
      }
    });
  }
  function edit(i){
    const n=book.notes.find(p=>p.id===layout[i].id);
    modal("编辑便签",'<textarea class="inp" rows="6" required>'+esc(n.text)+'</textarea><button class="btn gh" type="button" id="wsRemove">删除便签</button>',()=>{
      const text=$("textarea",dialog).value.trim();
      if(!text)return false;
      checkpoint();n.text=text;book.results={};mode=0;commit();
    });
    $(".idea-actions button",dialog).onclick=()=>dialog.close();
    $("#wsRemove").onclick=()=>{
      checkpoint();book.notes=book.notes.filter(x=>x!==n);book.results={};selected.delete(n.id);
      mode=0;commit();dialog.close();
    };
  }
  async function importNotes(){
    const rows=(await api("/api/notes")).filter(n=>n.text);
    if(!rows.length){toast("暂无文字记录");return}
    modal("选择随手记",rows.map((n,i)=>'<label class="ws-source"><input type="checkbox" value="'+i+'">'+esc(n.text)+'</label>').join(""),()=>{
      const chosen=$$("input:checked",dialog);
      if(!chosen.length)return false;
      return add(chosen.map(el=>rows[el.value].text),"随手记");
    });
  }
  $("#wsBooks").innerHTML=tool("new","Plus","新画布")+tool("rename","Pencil","重命名")+tool("undo","Undo2","撤销")+tool("redo","Redo2","重做")+tool("import","Inbox","从随手记导入")+
    '<button class="btn sec sm" id="wsRetry" hidden>保存失败，重试</button>';
  $("#wsRetry").onclick=()=>persist();
  $("#wsImport").onclick=importNotes;
  $("#wsVault").onclick=()=>go("vault");
  $("#wsBook").onchange=e=>open(e.target.value).catch(err=>{$("#wsBook").value=book.id;error(err)});
  $("#wsThink").onclick=()=>think(mode||1);
  $("#page-studio").addEventListener("click",e=>{
    const b=e.target.closest("[data-w]");if(!b||!book)return;
    const [a,k]=b.dataset.w.split(":"), i=Number(k);
    switch(a){
      case "new":return rename(true);
      case "rename":return rename(false);
      case "undo":return history(undo,redo);
      case "redo":return history(redo,undo);
      case "import":return importNotes();
      case "edit":return edit(i);
      case "box":case "pan":hand=a==="pan";return render();
      case "in":return zoom(1.2);
      case "out":return zoom(1/1.2);
      case "clear":selected.clear();return render();
      case "fit":return fit();
      case "view":
        if(i&&!book.results[views[i]])return think(i);
        mode=i;selected.clear();render(true);
        if(i&&isDock())go("studio");
        return;
      case "keep":{
        checkpoint();const f=find(),pos=book.saved.findIndex(r=>r.body===f.body);
        if(pos<0)book.saved.push(f);else book.saved.splice(pos,1);
        return commit(false);
      }
      case "forget":checkpoint();book.saved.splice(i,1);return commit(false);
      case "seed":case "place":return add([(a==="seed"?find():book.saved[i]).body],"AI 发现");
    }
  });
  draft.oninput=()=>localStorage.setItem("wsDraft:"+book.id,draft.value);
  $("#wsForm").onsubmit=e=>{
    e.preventDefault();
    if(!book||!draft.value.trim())return;
    add(draft.value.split($("#wsSplit").checked?/[\n,，、;；]+/:/\n+/));
    draft.value="";draft.oninput();
  };
  draft.onkeydown=e=>{
    if(!e.isComposing&&e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("#wsForm").requestSubmit()}
  };
  const pos=e=>{const r=paper.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
  paper.onwheel=e=>{if(e.target.closest("textarea"))return;e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),...pos(e))};
  paper.onpointerdown=e=>{
    if(drag||!book||e.button>1||e.target.closest("button,form,#wsTools"))return;
    const el=e.target.closest(".ws-note"),[u,v]=pos(e);
    drag={u,v,x,y,p:e.pointerId,n:el?layout[+el.dataset.idx]:null,pan:hand||mode||e.button===1,shift:e.shiftKey};
    paper.setPointerCapture(e.pointerId);
  };
  paper.onpointermove=e=>{
    if(!drag||drag.p!==e.pointerId)return;
    const [u,v]=pos(e),dx=u-drag.u,dy=v-drag.v;
    if(!drag.moved){
      if(Math.hypot(dx,dy)<4)return;
      if(!drag.pan&&drag.n)checkpoint();
      drag.moved=true;
    }
    if(drag.pan){x=drag.x+dx;y=drag.y+dy;return transform()}
    if(!drag.n){
      $("#wsBox").hidden=false;
      Object.assign($("#wsBox").style,{left:Math.min(u,drag.u)+"px",top:Math.min(v,drag.v)+"px",width:Math.abs(dx)+"px",height:Math.abs(dy)+"px"});
      return;
    }
    layout.forEach((n,i)=>{
      if(n!==drag.n&&!(selected.has(n.id)&&selected.has(drag.n.id)))return;
      const data=book.notes[i],el=$('[data-idx="'+i+'"]',world);
      data.x=n.x+dx/z;data.y=n.y+dy/z;
      el.style.left=data.x+"px";el.style.top=data.y+"px";
    });
  };
  paper.onpointerup=paper.onpointercancel=e=>{
    if(!drag||drag.p!==e.pointerId)return;
    const d=drag;drag=null;$("#wsBox").hidden=true;
    if(d.pan)return;
    if(d.n){
      if(d.moved)return commit(false);
      if(selected.has(d.n.id))selected.delete(d.n.id);else selected.add(d.n.id);
    }else{
      if(!d.shift)selected.clear();
      const [u,v]=pos(e);
      if(d.moved)for(const n of layout){
        const a=x+n.x*z,b=y+n.y*z;
        if(a<Math.max(d.u,u)&&a+196*z>Math.min(d.u,u)&&b<Math.max(d.v,v)&&b+112*z>Math.min(d.v,v))selected.add(n.id);
      }
    }
    render();
  };
  new ResizeObserver(()=>{if(book&&paper.clientWidth)fit()}).observe(paper);
  async function jot(){
    const input=$("#noteExplore textarea"), text=input.value.trim();
    if(!text)return;
    const b=$("#noteExplore button");if(b.disabled)return;
    b.disabled=true;
    try{
      await api(base+"/notes",{method:"POST",body:{text}});
      if(input.value.trim()===text){input.value="";$("#noteToStudio").hidden=true}
      await loadNotes();toast("已记下");
    }finally{b.disabled=false}
  }
  $("#noteExplore textarea").onkeydown=e=>{
    if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("#noteExplore").requestSubmit()}
  };
  $("#noteExplore textarea").oninput=e=>$("#noteToStudio").hidden=!e.target.value.trim();
  async function place(text,origin,canvas){
    if(Array.isArray(text)?!text.length:!text?.trim())return;
    if(!isDock()||!book||canvas&&book.id!==canvas)await go("studio",canvas);
    if(!book||canvas&&book.id!==canvas)return;
    await add(Array.isArray(text)?text:[text],origin);await flush();toast("已放上画布");
  }
  $("#noteToStudio").onclick=async()=>{
    const input=$("#noteExplore textarea"), text=input.value;
    await place(text,"随手记");
    if(input.value===text){input.value="";$("#noteToStudio").hidden=true}
  };
  function noteButton(title,text){
    const b=document.createElement("button");
    b.className="btn sec sm";b.textContent=title;
    b.onclick=()=>title==="画布"?place(text,"随手记"):discuss([text],"随手记");
    return b;
  }
  async function dock(){
    if(!session||S.page!=="roundtable")return;
    if(isDock()){
      document.body.classList.remove("ws-dock");
      $("#page-studio").classList.remove("on");
    }else{
      const id=session.id,canvas=session.studio?.canvas;
      if(!book||canvas&&canvas!==book.id)await open(canvas);
      if(S.page!=="roundtable"||session.id!==id)return;
      document.body.classList.add("ws-dock");
      $("#page-studio").classList.add("on");
      requestAnimationFrame(fit);
    }
    $("#wsClose").hidden=!isDock();
    $("#wsDock").textContent=isDock()?"展开讨论":"并排画布";
    context(session);
  }
  $("#wsDock").onclick=dock;
  $("#wsClose").onclick=()=>go("studio");
  async function discuss(items,label,canvas="",parent="",source_line=""){
    const sid=localStorage.getItem("roundtable")||"";
    const title=(parent?"深聊 · ":"")+items[0].slice(0,30);
    const s=await api(base+"/discussion",{method:"POST",body:{items,title,label,canvas,parent,source_line,roster:sid}});
    await go("roundtable",s.id);
    if(session?.id!==s.id)return;
    if(canvas&&!parent)await dock();
    const input=$("#rtInput");
    input.value=parent?"请深入推演这个观点，寻找依据和反例。":"这些信息之间可能有哪些联系？请从各自的角度展开。";
    input.focus();input.select();
  }
  $("#wsDiscuss").onclick=async e=>{
    const b=e.currentTarget;b.disabled=true;
    const f=find(),items=(f?layout:target()).map(n=>n.text);
    if(f)items.push("待验证的 AI 发现："+f.body);
    try{await flush();await discuss(items,book.title,book.id)}
    finally{b.disabled=false}
  };
  function context(s){
    session=s;
    Discussion.render(s);
  }
  return {open,context,jot,noteButton,place,discuss};
})();
