window.Vault = (() => {
  const preview=$("#vaultPreview"), files=$("#vaultFiles"), search=$("#vaultSearch");
  const collect=$("#vaultCollect"), discuss=$("#vaultDiscuss"), path=$("#vaultPath"), folder=$("#vaultFolder");
  const board=$("#vaultBoard"), attach=$("#vaultAttach");
  let returnId="";
  let root="", names=[], current="", drawing=false, selected="", tray=[], request=0;
  async function settings(){
    const conf=await api("/api/vault");
    path.value=conf.path;folder.value=conf.folder;
    $("#vaultPick").hidden=!window.pywebview;
    $("#vaultDisconnect").hidden=!conf.path;
  }
  $("#vaultSettings").onclick=()=>{go("settings");selectSettingsPanel("vault")};
  $("#vaultPick").onclick=async()=>{
    const data=await api("/api/vault/pick",{method:"POST"});
    if(data.path)path.value=data.path;
  };
  $("#vaultSave").onclick=async()=>{
    if(!path.value.trim())return path.focus();
    await api("/api/vault",{method:"PUT",body:{path:path.value,folder:folder.value}});
    go("vault");
  };
  $("#vaultDisconnect").onclick=async()=>{
    await api("/api/vault",{method:"PUT",body:{path:""}});
    reset();settings();toast("已断开连接，原文件保留");
  };
  function reset(){
    ++request;
    root=current=search.value="";
    names=[];tray=[];
    files.replaceChildren();
    clearNote();
  }
  function clearNote(){
    drawing=false;current="";
    $("#vaultLink").hidden=true;
    $("#vaultFile").textContent="";
    preview.replaceChildren();preview.className="";
    select("");
  }
  const isDraw=f=>/\.excalidraw(\.md)?$/i.test(f);
  let limit=500;
  function list(){
    const q=search.value.toLowerCase().trim();
    const rows=names.filter(f=>f.toLowerCase().includes(q));
    files.innerHTML=rows.slice(0,limit).map(f=>{
      const i=f.lastIndexOf("/"), name=f.slice(i+1).replace(/(\.excalidraw)?\.md$|\.excalidraw$/i,"");
      return '<button data-file="'+esc(f)+'" aria-current="'+(f===current)+'"><b>'+esc(name)+'</b><small>'+
        (isDraw(f)?"Excalidraw":"Markdown")+(i>0?" · "+esc(f.slice(0,i)):"")+'</small></button>';
    }).join("")+(rows.length>limit?'<button id="vaultMore">加载更多 · 共 '+rows.length+' 项</button>':"")||'<p class="hint">未找到笔记</p>';
    if($("#vaultMore"))$("#vaultMore").onclick=()=>{limit+=500;list()};
  }
  async function open(target){
    const previous=target||current;
    clearNote();
    const ticket=++request;
    returnId=localStorage.getItem("roundtable")||"";
    attach.hidden=!returnId;
    discuss.textContent=returnId?"新建讨论":"发起讨论";
    discuss.classList.toggle("pri",!returnId);
    discuss.classList.toggle("sec",!!returnId);
    const conf=await api("/api/vault");
    if(ticket!==request)return;
    const same=conf.path===root;
    if(!same){reset();redraw()}
    root=conf.path;
    $("#vaultName").textContent=root.split(/[\\/]/).pop()||"Obsidian";
    if(!root){
      preview.innerHTML='<button id="vaultConnect" class="btn pri">连接 Obsidian 知识库</button>';
      $("#vaultConnect").onclick=()=>$("#vaultSettings").click();
      return;
    }
    const pending=++request;
    try{
      const result=await api("/api/vault/files");
      if(pending!==request)return;
      names=result;list();
      if(names.length)await show((target||same)&&names.includes(previous)?previous:names[0]);
      else{clearNote();preview.textContent="知识库暂无笔记"}
    }catch(error){
      if(pending===request){reset();redraw();preview.textContent=error.message}
    }
  }
  async function show(file){
    const ticket=++request;
    clearNote();
    current=file;
    $("#vaultFile").textContent=file;
    $$("button",files).forEach(b=>b.setAttribute("aria-current",String(b.dataset.file===file)));
    try{
      const data=await api("/api/vault/file?path="+encodeURIComponent(file));
      if(ticket!==request)return;
      const link=$("#vaultLink");
      link.href="obsidian://open?path="+encodeURIComponent(root+"/"+file);
      link.hidden=false;
      drawing=data.drawing;
      if(drawing)VaultDraw.render(preview,data.text,select);
      else {
        const md=data.text.replace(/^<!-- huisheng:.*? -->\n/,"").replace(/\n<!-- \/huisheng:.*? -->/,"");
        preview.className="mdv sel";
        preview.innerHTML=roundtableMarkdown(md);
        preview.scrollTop=0;
      }
    }catch(error){if(ticket===request)preview.textContent=error.message}
  }
  files.onclick=e=>{
    const b=e.target.closest("[data-file]");
    if(b)show(b.dataset.file);
  };
  search.oninput=()=>{limit=500;list()};
  $("#vaultRefresh").onclick=open;
  function select(text){
    selected=text.trim();
    collect.disabled=!selected;
    board.disabled=attach.disabled=discuss.disabled=!selected&&!tray.length;
    $("#vaultSelected").textContent=(selected?"选中 "+selected.length+" 字":"")+(tray.length?"  材料 "+tray.length+" 条":"");
  }
  document.addEventListener("selectionchange",()=>{
    if(S.page!=="vault"||drawing)return;
    const sel=getSelection();
    select(sel.rangeCount&&preview.contains(sel.getRangeAt(0).commonAncestorContainer)?sel.toString():"");
  });
  function redraw(){
    $("#vaultTray").innerHTML=tray.map((x,i)=>'<button title="'+esc(x.text)+'" data-drop="'+i+'">'+esc(x.text.slice(0,24))+' ×</button>').join("");
    select(selected);
  }
  $("#vaultTray").onclick=e=>{
    if(e.target.dataset.drop!=null){tray.splice(+e.target.dataset.drop,1);redraw()}
  };
  function push(){
    if(selected&&!tray.some(x=>x.file===current&&x.text===selected))tray.push({text:selected,file:current});
    getSelection().removeAllRanges();
    preview.querySelector(".vd-root")?.clearSelection?.();
    select("");redraw();
  }
  board.onmousedown=attach.onmousedown=collect.onmousedown=discuss.onmousedown=e=>e.preventDefault();
  collect.onclick=push;
  board.onclick=attach.onclick=discuss.onclick=async e=>{
    const action=e.currentTarget;
    push();
    const items=tray.map(x=>x.text+"\n出处：[["+x.file.replace(/\.md$/i,"")+"]]");
    if(!items.length)return;
    if(items.join("").length>48000)return toast("材料超过 48000 字，请删减后再讨论",true);
    board.disabled=attach.disabled=discuss.disabled=true;
    try{
      if(action===board)await Studio.place(items,"知识库");
      else if(action===attach){if(!await Discussion.attachMaterials(items,returnId))return}
      else await Studio.discuss(items,"知识库");
      if(S.page===(action===board?"studio":"roundtable")){tray=[];redraw()}
    }finally{select(selected)}
  };
  async function save(title,text){
    if(!text?.trim())return toast("没有可归档的内容");
    if(!(await api("/api/vault")).path)return toast("请先在设置中连接 Obsidian 知识库");
    const saved=await api("/api/vault/review",{method:"POST",body:{title,text}});
    toast("已存入 "+saved.path);
  }
  return {open,settings,save};
})();
