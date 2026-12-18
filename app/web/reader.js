window.Reader = (() => {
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
  const shapes={"Ellipsis":[["circle",{"cx":"12","cy":"12","r":"1"}],["circle",{"cx":"19","cy":"12","r":"1"}],["circle",{"cx":"5","cy":"12","r":"1"}]],"Play":[["path",{"d":"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"}]],"Pause":[["rect",{"x":"14","y":"3","width":"5","height":"18","rx":"1"}],["rect",{"x":"5","y":"3","width":"5","height":"18","rx":"1"}]],"RotateCcw":[["path",{"d":"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"}],["path",{"d":"M3 3v5h5"}]],"RotateCw":[["path",{"d":"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"}],["path",{"d":"M21 3v5h-5"}]],"PanelLeft":[["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2"}],["path",{"d":"M9 3v18"}]],"Star":[["path",{"d":"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"}]],"Bookmark":[["path",{"d":"M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"}]],"BookmarkCheck":[["path",{"d":"M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"}],["path",{"d":"m9 10 2 2 4-4"}]],"Search":[["path",{"d":"m21 21-4.34-4.34"}],["circle",{"cx":"11","cy":"11","r":"8"}]],"X":[["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]],"ListTree":[["path",{"d":"M8 5h13"}],["path",{"d":"M13 12h8"}],["path",{"d":"M13 19h8"}],["path",{"d":"M3 10a2 2 0 0 0 2 2h3"}],["path",{"d":"M3 5v12a2 2 0 0 0 2 2h3"}]],"ArrowLeft":[["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]],"Maximize2":[["path",{"d":"M15 3h6v6"}],["path",{"d":"m21 3-7 7"}],["path",{"d":"m3 21 7-7"}],["path",{"d":"M9 21H3v-6"}]],"Minimize2":[["path",{"d":"m14 10 7-7"}],["path",{"d":"M20 10h-6V4"}],["path",{"d":"m3 21 7-7"}],["path",{"d":"M4 14h6v6"}]],"Settings2":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]],"Headphones":[["path",{"d":"M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"}]]};
  function icon(name) {
    const nodes=shapes[name].map(([tag,attrs])=>"<"+tag+" "+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(" ")+"/>").join("");
    return '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">'+nodes+'</svg>';
  }
  const tool=(id,img,title)=>'<button class="btn gh sm" id="'+id+'" aria-label="'+title+'" title="'+title+'">'+icon(img)+'</button>';
  const page=$("#page-meet"),box=$("#detail"),side=$("#readEvidence"),directory=$("#readDirectory"),dock=$("#readPlayer");
  let currentId,previous,origin,rate=Number(localStorage.getItem("readerRate"))||1;
  const more=()=>'<details class="reader-more"><summary class="btn gh" aria-label="更多操作" title="更多操作">'+icon("Ellipsis")+'</summary><div>';
  function cite(t) {
    const at=Math.max(0,Number(t)||0);
    return '<button class="mono read-cite" data-t="'+at+'" title="核对原话">'+icon("Headphones")+clock(at)+'</button>';
  }
  const rows=d=>d.minutes?.data?.todos||[];
  let reviewing=null, full=false;
  const canArchive=d=>S.tab==="minutes" && S.minEdit?.id!==d.id && d.archive_choices?.length && d.ai?.status!=="running";
  const archiveTabs=new ResizeObserver(([entry])=>{
    if(entry.target.isConnected)box.style.setProperty("--tab-height",entry.target.offsetHeight+"px");
  });
  function archiveBody(d){
    if(!canArchive(d))return "";
    if(reviewing && reviewing.revision!==d.minutes_revision)reviewing=null;
    if(!reviewing&&(!d.archive||full))return "";
    const items=reviewing?d.archive_choices:d.archive.selected;
    const bar=reviewing?
      '<strong id="keepCount"></strong><button id="keepAll" class="btn gh sm">全选</button><button id="keepCancel" class="btn gh sm">取消</button><button id="keepSave" class="btn pri sm">完成归档</button>':
      '<strong>已归档 · '+items.length+' 条</strong><button id="keepFull" class="btn gh sm">完整纪要</button><button id="keepEdit" class="btn sec sm">调整标注</button><button id="keepUndo" class="btn gh sm">移回列表</button>';
    let html='<div class="archive-bar">'+bar+'</div>';
    if(!reviewing&&d.archive.revision!==d.minutes_revision)html+='<p class="hint">归档后纪要有更新</p>';
    if(!reviewing&&d.archive.vault_path)html+='<p class="hint archive-path">Obsidian · '+esc(d.archive.vault_path)+'</p>';
    let title="";
    html+='<div class="mins archive-rows">';
    for(const item of items){
      if(item.title!==title){title=item.title;html+='<h3>'+esc(title)+'</h3>'}
      const pick=reviewing?'<input type="checkbox" data-keep="'+esc(item.key)+'" '+(reviewing.keys.has(item.key)?'checked':'')+'>':"";
      const meta=[item.owner,item.due].filter(Boolean).map(t=>'<span class="st mine who">'+esc(t)+'</span>').join("");
      const row=pick+'<span>'+esc(item.text)+meta+'</span>';
      html+='<div class="mi">'+(reviewing?'<label>'+row+'</label>':row)+(item.start_sec!=null?cite(item.start_sec):"")+'</div>';
    }
    return html+'</div>';
  }
  function bindArchive(d){
    if(!canArchive(d))return;
    if($(".archive-bar",box))archiveTabs.observe($(".dtabs",box));
    const endpoint="/api/meetings/"+encodeURIComponent(d.id)+"/archive";
    function redraw(){renderDetail();box.scrollTop=0}
    function review(){
      const available=new Set(d.archive_choices.map(v=>v.key));
      const keys=new Set((d.archive?.selected||[]).map(v=>v.key).filter(key=>available.has(key)));
      reviewing={revision:d.minutes_revision,keys};
      redraw();
    }
    async function finish(archived){
      if(S.detail?.id===d.id){
        reviewing=null;full=false;
        S.detail.archive=archived;
        S.detail.archived=!!archived;
        redraw();
      }
      await loadMeetings();
    }
    if(!$(".archive-bar",box)){
      const bar=document.createElement("div");
      bar.className="keep-tools";
      if(d.archive)bar.innerHTML='<button id="keepBrief" class="btn gh sm">返回归档</button>';
      bar.insertAdjacentHTML("beforeend",'<button id="saveObsidian" class="btn sec sm">导出到 Obsidian</button>');
      $("#saveObsidian",bar).onclick=async e=>{
        const button=e.currentTarget;
        button.disabled=true;
        try{
          if(!(await api("/api/vault")).path){
            go("settings");selectSettingsPanel("vault");toast("请先连接 Obsidian 知识库");return;
          }
          const saved=await api("/api/meetings/"+encodeURIComponent(d.id)+"/obsidian",
            {method:"POST",body:{revision:d.minutes_revision}});
          toast("纪要已保存 · "+saved.path);
        }finally{button.disabled=false}
      };
      bar.insertAdjacentHTML("beforeend",'<button id="keepEdit" class="btn sec sm">'+icon("Bookmark")+'标注归档</button>');
      const settings=$(".reading-options",box);
      $("#dbody").prepend(bar);
      if(settings)bar.prepend(settings);
      if(d.archive)$("#keepBrief").onclick=()=>{full=false;redraw()};
    }
    if($("#keepEdit"))$("#keepEdit").onclick=review;
    if($("#keepFull")){
      $("#keepFull").onclick=()=>{full=true;redraw()};
      $("#keepUndo").onclick=async()=>{
        if(!await ask("移回会议列表？","移除本地归档标注，Obsidian 中的笔记不变。","移回列表"))return;
        await api(endpoint,{method:"DELETE"});
        await finish(null);
      };
    }
    if(!reviewing)return;
    const inputs=$$("[data-keep]",box), keys=reviewing.keys, save=$("#keepSave"), all=$("#keepAll");
    const update=()=>{
      $("#keepCount").textContent=keys.size?"已标注 "+keys.size+" 条":"勾选要保留的内容";
      all.textContent=keys.size===inputs.length?"清空":"全选";
      save.disabled=!keys.size;
    };
    for(const el of inputs)el.onchange=()=>{keys[el.checked?"add":"delete"](el.dataset.keep);update()};
    all.onclick=()=>{
      const check=keys.size!==inputs.length;
      for(const el of inputs){el.checked=check;keys[check?"add":"delete"](el.dataset.keep)}
      update();
    };
    $("#keepCancel").onclick=()=>{reviewing=null;redraw()};
    save.onclick=async()=>{
      save.disabled=true;
      try{
        const vault=await api("/api/vault");
        if(!save.isConnected)return;
        const destination=vault.path?"写入 Obsidian · "+(vault.folder||vault.path):"未连接 Obsidian，本次仅在会声中归档。";
        if(!await ask("归档这 "+keys.size+" 条标注？",destination+" 原始纪要和录音保留。","确认归档"))return;
        if(!save.isConnected)return;
        const result=await api(endpoint,{method:"POST",body:{revision:d.minutes_revision,selected:[...keys]}});
        await finish(result);
        toast(result.vault_path?"已归档至 Obsidian · "+result.vault_path:"已归档");
      }catch(err){toast(err.message,true)}
      finally{if(save.isConnected)update()}
    };
    update();
  }
  const taskTitle=d=>"待办 "+(rows(d).length-(d.task_state||[]).filter(t=>t.done).length);
  const taskTab=d=>rows(d).length||S.tab==="tasks"?'<button role="tab" data-tab="tasks" aria-selected="'+(S.tab==="tasks")+'">'+taskTitle(d)+'</button>':"";
  function todos(d) {
    const items=rows(d);
    if(!items.length)return "";
    return '<div class="sec"><h3>待办<em>'+items.length+'</em></h3>'+items.map((t,i)=>
      '<div class="mi read-task" draggable="true"><input type="checkbox" aria-label="完成 '+esc(t.task)+'" data-task="'+i+'" '+(d.task_state?.[i]?.done?'checked':'')+'><p>'+esc(t.task)+
      CalendarTasks.meta(t)+'</p>'+
      '<button class="task-calendar" title="在日历中安排" aria-label="在日历中安排" data-plan="'+i+'">'+$('[data-page="cal"] svg').outerHTML+'</button>'+cite(t.start_sec)+'</div>'
    ).join("")+'</div>';
  }
  async function checkTask(id,key,done) {
    await api("/api/reader/task/"+encodeURIComponent(id),{method:"POST",body:{key,done}});
    if(S.detail?.id!==id)return;
    const state=S.detail.task_state?.find(t=>t.key===key);
    if(!state)return;
    if(state)state.done=done;
    const input=$('[data-task="'+S.detail.task_state.indexOf(state)+'"]',box);
    if(input)input.checked=done;
    const tab=$('[data-tab="tasks"]');
    if(tab)tab.textContent=taskTitle(S.detail);
  }
  function prepare(d){
    archiveTabs.disconnect();
    dock.hidden=true;
    dock.replaceChildren();
    directory.replaceChildren();
    side.hidden=true;
    side.replaceChildren();
    if(d?.id!==currentId||d?.status!=="done"){
      reviewing=null;full=false;
      previous=origin=null;
      currentId=d?.id;
      page.classList.remove("reading-focus");
      directory.hidden=true;
    }
  }
  function remember(){
    if(S.tab!=="read")previous=origin||{tab:S.tab,top:box.scrollTop};
  }
  function locate(k){
    if(k<0)return;
    remember();
    S.tab="read";renderDetail();
    const el=$('.read .trow[data-k="'+k+'"]');
    if(!el)return;
    el.classList.add("evidence-row");
    el.focus({preventScroll:true});
    el.scrollIntoView({block:"center"});
  }
  function evidence(t){
    const d=S.detail;
    if(!d?.paragraphs.length){toast("没有对应文字稿");return}
    const k=paragraphAt(d,t);
    if(side.hidden)origin={tab:S.tab,top:box.scrollTop};
    side.hidden=false;
    side.innerHTML='<header><h3>核对原话</h3>'+tool("readerDismiss","X","关闭")+'</header>'+
      '<div class="ev-text sel">'+d.paragraphs.slice(Math.max(0,k-1),k+2).map(p=>{
        const who=d.people[p.p]?.label||"发言人";
        return '<article class="'+(p===d.paragraphs[k]?'ev-current':'')+'"><header><b>'+esc(who)+'</b>'+cite(p.start)+'</header><p>'+esc(p.text)+'</p>'+(p.zh?'<p>'+esc(p.zh)+'</p>':'')+'</article>';
      }).join("")+'</div><footer><button id="readerJump" class="btn pri sm">定位到文字稿</button>'+tool("readerMark","Bookmark","标记重点")+'</footer>';
    $$(".read-cite",side).forEach(el=>el.onclick=()=>evidence(+el.dataset.t));
    $("#readerDismiss").onclick=closeEvidence;
    $("#readerJump").onclick=()=>locate(k);
    const p=d.paragraphs[k];
    $("#readerMark").onclick=async()=>{
      const mk=markOf(d,p);
      const body=mk?.status==="on"?{action:"remove",id:mk.id}:mk?{action:"accept",id:mk.id}:{action:"add",start:p.start,end:p.end,text:p.text.slice(0,120)};
      const updated=await api("/api/meetings/"+encodeURIComponent(d.id)+"/marks",{method:"POST",body});
      if(S.detail!==d)return;
      closeEvidence();S.detail=updated;renderDetail();toast(body.action==="remove"?"已取消重点":"已标记重点");
    };
    if(markOf(d,p)?.status==="on"){
      const b=$("#readerMark");
      b.innerHTML=icon("BookmarkCheck");b.title="取消重点";b.setAttribute("aria-label",b.title);
    }
    const ev=$(".ev-current",side);
    $(".ev-text",side).scrollTop=Math.max(0,ev.offsetTop-110);
    play(t,t+30,k);
  }
  function closeEvidence(){
    side.hidden=true;
    if(origin)box.scrollTop=origin.top;
    origin=null;
  }
  function paragraphAt(d,t){
    const i=d.paragraphs.findIndex(p=>t<p.end);
    return i<0?d.paragraphs.length-1:i;
  }
  let sections=[], activeIndex=-1;
  function position(t){
    const time=$("#readerTime");
    if(!time)return;
    time.textContent=clock(t)+" / "+clock(S.detail.duration);
    const index=sections.findLastIndex(s=>s.start<=t);
    if(activeIndex===index)return;
    for(const i of [activeIndex,index]){
      sections[i]?.button.classList.toggle("active",i===index);
      sections[i]?.label.classList.toggle("active",i===index);
    }
    activeIndex=index;
  }
  function playButton(b,playing){
    b.innerHTML=icon(playing?"Pause":"Play");
    b.title=playing?"暂停":"播放";b.setAttribute("aria-label",b.title);
  }
  function jumpSeconds(n){
    const d=S.detail, t=Math.max(0,Math.min(+$("#strip").getAttribute("aria-valuenow")+n,d.duration-.1));
    play(t,t+120,paragraphAt(d,t));
  }
  function playback(d){
    const bar=$(".timeline",box),toggle=$("#mediaToggle",box);
    dock.hidden=false;
    dock.innerHTML=tool("readPrev","RotateCcw","后退 10 秒")+'<span id="readerTime" class="mono"></span><select class="inp" id="readerRate" aria-label="播放倍速">'+
      [.5,.75,1,1.25,1.5,1.75,2].map(n=>'<option value="'+n+'" '+(n===rate?'selected':'')+'>'+n+'×</option>').join("")+'</select>';
    $("#readPrev").after(toggle);
    toggle.insertAdjacentHTML("afterend",tool("readNext","RotateCw","前进 10 秒"));
    $("#readerRate").before(bar);
    $("#readPrev").onclick=()=>jumpSeconds(-10);
    $("#readNext").onclick=()=>jumpSeconds(10);
    $("#readerRate").onchange=e=>{
      rate=+e.target.value;localStorage.setItem("readerRate",rate);
      const media=meetingMedia();if(media)media.playbackRate=rate;
    };
    $(".chap-rail",bar)?.remove();
    directory.innerHTML='<header><b>章节目录</b>'+tool("readerList","PanelLeft","返回会议列表")+'</header>'+
      timelineParts(d,d.duration).map(p=>'<button class="reader-section" data-section="'+p.start+'"><time>'+clock(p.start)+'</time>'+esc(p.label)+'</button>').join("")+
      '<h4>发言人</h4>';
    directory.append($(".legend",bar));
    $("#readerList").onclick=()=>directory.hidden=true;
    const labels=$$(".seek-part",bar);
    activeIndex=-1;
    sections=$$("[data-section]",directory).map((button,i)=>({button,label:labels[i],start:+button.dataset.section}));
    sections.forEach(({button:el})=>el.onclick=()=>{
      const at=+el.dataset.section;
      locate(paragraphAt(d,at));
      play(at,at+120,paragraphAt(d,at));
    });
  }
  for(const el of [player,vplayer])el.addEventListener("loadedmetadata",()=>{
    el.playbackRate=el===meetingMedia()?rate:1;
  });
  function mount(d){
    origin=null;
    playback(d);
    const tabs=$(".dtabs",box);
    tabs.insertAdjacentHTML("afterbegin",tool("readerToc","ListTree","章节目录"));
    tabs.insertAdjacentHTML("beforeend",tool("readerFocus",page.classList.contains("reading-focus")?"Minimize2":"Maximize2","切换专注阅读"));
    $("#readerToc").onclick=()=>{
      page.classList.remove("reading-focus");
      const show=directory.hidden||S.listHide;
      if(S.listHide)setListHide(false);
      directory.hidden=!show;
    };
    $("#readerFocus").onclick=()=>{
      const active=page.classList.toggle("reading-focus");
      if(active)closeEvidence();
      $("#readerFocus").innerHTML=icon(active?"Minimize2":"Maximize2");
    };
    if(previous&&S.tab==="read"){
      tabs.insertAdjacentHTML("afterbegin",tool("readerBack","ArrowLeft","返回刚才的阅读位置"));
      $("#readerBack").onclick=()=>{
        const target=previous;
        previous=null;S.tab=target.tab;renderDetail();box.scrollTop=target.top;
      };
    }else previous=null;
    const menu=$(".reader-more>div");
    const favorite=$("#favBtn");
    favorite.innerHTML=icon("Star");
    favorite.setAttribute("aria-label",favorite.title);
    const labels=$$(".dinfo [data-tag]");
    if(labels.length>2){
      const expand=document.createElement("button");
      expand.className="btn gh sm";
      function show(open){
        labels.slice(2).forEach(l=>l.hidden=!open);
        expand.textContent=open?"收起":"+"+(labels.length-2)+" 标签";
        expand.onclick=()=>show(!open);
      }
      labels.at(-1).after(expand);show(false);
    }
    const rev=$("#revisionHistory");
    if(rev)menu.prepend(rev);
    const settings=$$("#dbody > skill-picker,#dbody > .pr-bar:not(:has(.pd)),#dbody .min-feedback");
    if(settings.length){
      const actions=document.createElement("details");
      actions.className="reading-options";
      actions.open=S.tab==="read"?box.classList.contains("proof-mode"):!!minutesFeedback.get(d.id);
      actions.innerHTML='<summary>'+(S.tab==="read"?"校对与翻译":"修改纪要与 Skill")+'</summary>';
      $("#dbody").prepend(actions);
      actions.append(...settings);
    }
    bindArchive(d);
    if(S.tab==="read"){
      const toolbar=$(".rd-bar");
      if(toolbar){
        toolbar.insertAdjacentHTML("afterbegin",tool("readerEdit","Settings2","校对模式"));
        $("#readerEdit").onclick=()=>{
          const on=box.classList.toggle("proof-mode");
          $("#readerEdit").setAttribute("aria-pressed",String(on));
          if($(".reading-options"))$(".reading-options").open=on;
        };
      }
    }else box.classList.remove("proof-mode");
    $$("[data-plan]",box).forEach(el=>el.onclick=()=>CalendarTasks.open(d.id,d.task_state[el.dataset.plan].key));
    $$("[data-task]",box).forEach(el=>el.onchange=async()=>{
      el.disabled=true;
      try{await checkTask(d.id,d.task_state[el.dataset.task].key,el.checked)}
      catch{el.checked=!el.checked}
      finally{el.disabled=false}
    });
  }
  document.addEventListener("click",e=>{
    const menu=$(".reader-more[open]");
    if(menu&&!e.target.closest(".reader-more summary"))menu.open=false;
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!$("dialog[open]")){
      if(!side.hidden)closeEvidence();
      else if(page.classList.contains("reading-focus"))$("#readerFocus")?.click();
      $(".reader-more")?.removeAttribute("open");
    }
  });
  const grip=$("#listGrip");
  const resize=w=>page.style.setProperty("--lib-width",Math.min(460,Math.max(210,w))+"px");
  resize(+localStorage.getItem("readerWidth")||250);
  grip.onpointerdown=e=>grip.setPointerCapture(e.pointerId);
  grip.onpointermove=e=>{
    if(!grip.hasPointerCapture(e.pointerId))return;
    const w=e.clientX-page.getBoundingClientRect().left;
    resize(w);localStorage.setItem("readerWidth",w);
  };
  grip.ondblclick=()=>{resize(250);localStorage.removeItem("readerWidth")};
  const search=document.createElement("dialog"), home=document.createElement("section");
  search.className="idea-dialog library-finder";
  search.innerHTML='<header><input class="inp" placeholder="搜索会议、视频、随手记、讨论和画布" aria-label="全局搜索">'+tool("findClose","X","关闭")+'</header><div class="find-list"></div>';
  document.body.append(search);
  home.id="readingHome";$("#hub").after(home);
  const field=$("input",search),results=$(".find-list",search);
  let timer, seq=0;
  const types={meet:"会议",video:"视频",notes:"随手记",brain:"脑暴",studio:"画布",roundtable:"AI 讨论"};
  async function visit(row){
    search.close();
    if(row.kind==="notes"){
      $("#noteSearch").value="";noteTag="";go("notes");
      await loadNotes();
      const el=$$("#noteList .note").find(n=>n.dataset.id===row.id);
      if(el)highlightReviewRow(el);
    }else if(row.kind==="meet"||row.kind==="video"){
      $("#search").value="";$("#setFilter").value="";
      go(row.kind);await loadDetail(row.id);
      if(S.detail?.id!==row.id)return;
      if(row.at!=null)locate(paragraphAt(S.detail,row.at));
      else if(row.tab){
        S.tab=row.tab;renderDetail();
        const i=S.detail.task_state?.findIndex(t=>t.key===row.key);
        if(i>=0)$('[data-task="'+i+'"]',box)?.focus();
      }
    }else{
      await go(row.kind,row.id);
      if(row.line){
        const el=$$("[data-line],[data-lid]").find(e=>row.line===(e.dataset.line||e.dataset.lid));
        if(el)highlightReviewRow(el);
      }
    }
  }
  function showRows(parent,list){
    parent.innerHTML=list.map((r,i)=>'<div class="find-row">'+(r.key?'<input type="checkbox" aria-label="完成待办">':'')+
      '<button data-result="'+i+'"><small>'+types[r.kind]+' · '+esc(r.date.slice(0,10))+(r.at==null?"":" · "+clock(r.at))+'</small><b>'+esc(r.title)+'</b>'+
      (r.text?'<span>'+esc([r.text,r.owner,r.due].filter(Boolean).join(" · "))+'</span>':'')+'</button></div>').join("")||'<p class="hint">没有匹配结果</p>';
    $$(".find-row",parent).forEach((el,i)=>{
      const row=list[i],check=$("input",el);
      $("button",el).onclick=()=>visit(row);
      if(check)check.onchange=async()=>{
        check.disabled=true;
        try{await checkTask(row.id,row.key,true);refreshHome()}
        catch{check.checked=false;check.disabled=false}
      };
    });
  }
  field.oninput=()=>{
    const ticket=++seq,q=field.value.trim();
    clearTimeout(timer);
    results.textContent=q?"正在查找…":"";
    if(q)timer=setTimeout(async()=>{
      try{
        const list=await api("/api/reader/search?q="+encodeURIComponent(q));
        if(seq===ticket)showRows(results,list);
      }catch(err){if(seq===ticket)results.textContent=err.message}
    },280);
  };
  $("#globalFind").innerHTML=icon("Search");
  $("#globalFind").onclick=()=>{search.showModal();field.select();field.oninput()};
  $("#findClose").onclick=()=>search.close();
  async function refreshHome(){
    if(S.page!=="rec"||S.state.recording)return;
    const data=await api("/api/reader/home");
    if(S.page!=="rec")return;
    const groups={attention:"处理进度",recent:"最近会议与视频",tasks:"待办",ideas:"最近随手记"};
    const names=Object.keys(groups).filter(k=>data[k].length);
    const selected=names.includes(home.dataset.active)?home.dataset.active:names[0];
    home.hidden=!names.length;
    home.innerHTML='<div class="seg">'+names.map(k=>'<button data-group="'+k+'">'+groups[k]+(k==="tasks"?" "+data[k].length:"")+'</button>').join("")+'</div><div class="home-content"></div>';
    const buttons=$$("button",home);
    buttons.forEach(b=>b.onclick=()=>{
      home.dataset.active=b.dataset.group;
      buttons.forEach(v=>v.setAttribute("aria-pressed",String(v===b)));
      showRows($(".home-content",home),data[home.dataset.active]);
    });
    buttons.find(b=>b.dataset.group===selected)?.click();
  }
  refreshHome().catch(()=>{});
  const actions=document.createElement("div");
  actions.id="readSelection";actions.hidden=true;
  actions.innerHTML='<button class="btn gh sm" data-action="canvas">放上画布</button><button class="btn gh sm" data-action="talk">发起讨论</button><button class="btn gh sm" data-action="note">随手记</button>';
  document.body.append(actions);
  let fragment="";
  document.addEventListener("selectionchange",()=>{
    const sel=getSelection();
    actions.hidden=true;
    if(!sel.rangeCount||sel.isCollapsed||!page.classList.contains("on"))return;
    const range=sel.getRangeAt(0);
    const root=range.commonAncestorContainer;
    if(!($("#dbody")?.contains(root)||side.contains(root)))return;
    if(document.activeElement?.matches("textarea,input,[contenteditable=true]"))return;
    fragment=sel.toString().trim();
    if(!fragment)return;
    const r=range.getBoundingClientRect();
    actions.hidden=false;
    actions.style.left=Math.max(4,Math.min(r.left,innerWidth-actions.offsetWidth-6))+"px";
    actions.style.top=Math.max(5,r.top-actions.offsetHeight-4)+"px";
  });
  actions.onmousedown=e=>e.preventDefault();
  actions.onclick=async e=>{
    const a=e.target.dataset.action;
    if(!a)return;
    const text=fragment;
    actions.hidden=true;getSelection().removeAllRanges();
    if(a==="canvas")await Studio.place(text,S.detail.title);
    if(a==="talk")await Studio.discuss([text],S.detail.title);
    if(a==="note"){await api("/api/studio/notes",{method:"POST",body:{text}});toast("已存入随手记")}
  };
  return {prepare,mount,cite,taskTab,todos,remember,evidence,position,playButton,more,refreshHome,checkTask,visit,archiveBody};
})();
