/* Local relationship graph. Stored connections and recorded interactions are
   independent: a meeting never creates or changes a personal relationship. */
(() => {
  const dialog=document.createElement("dialog");
  dialog.id="personNetwork";dialog.setAttribute("aria-label","人物关系网络");
  document.body.append(dialog);
  let controller;
  dialog.onclose=()=>controller?.abort();
  window.addEventListener("person:shown",e=>{
    const {name,data}=e.detail, extra=$("#personExtras");
    if(!extra)return;
    const button=document.createElement("button");
    button.className="btn sec sm";button.textContent="关系网络";button.id="personNetworkOpen";
    button.onclick=()=>open(name,data);
    extra.append(button);
  });
  async function open(name,data){
    controller?.abort();
    const task=controller=new AbortController();
    dialog.innerHTML='<div class="pn-head"><h2>关系网络</h2><button class="btn gh sm" id="pnClose">关闭</button></div><div class="pn-body"><div class="pn-main">正在核对会议记录…</div><aside></aside></div>';
    $("#pnClose").onclick=()=>dialog.close();
    if(!dialog.open)dialog.showModal();
    const main=$(".pn-main",dialog);
    let records;
    try{
      records=await api("/api/people/network?name="+encodeURIComponent(name),{signal:task.signal});
    }catch(error){
      if(task.signal.aborted)return;
      main.innerHTML='<p class="hint">'+esc(error.message)+'</p><button class="btn sec sm">重试</button>';
      $("button",main).onclick=()=>open(name,data);return;
    }
    if(task.signal.aborted)return;
    const pairs=new Map();
    function pair(other){
      if(!pairs.has(other))pairs.set(other,{name:other,meetings:[],links:[],count:0});
      return pairs.get(other);
    }
    for(const row of records){
      const p=pair(row.name);
      p.meetings=row.meetings;
      p.count=p.meetings.reduce((sum,m)=>sum+m.turns.length,0);
    }
    for(const link of data.links){
      if(link.person===name||link.other===name)pair(link.person===name?link.other:link.person).links.push(link);
    }
    const all=[...pairs.values()].sort((a,b)=>b.meetings.length-a.meetings.length||b.count-a.count);
    if(!all.length){main.textContent="暂无手动关系或共同参会记录。";return}
    main.innerHTML='<div class="pn-tools"><div class="seg">'+["全部","组织","社交","共同参会"].map(v=>'<button>'+v+'</button>').join("")+'</div><select id="pnList" class="inp" aria-label="选择关联人物"></select></div><div class="pn-graph"></div>';
    const filters=$$(".pn-tools button",main), list=$("#pnList"), graph=$(".pn-graph",main), side=$("aside",dialog);
    let shown,mode,active;
    const person=(n,x,y)=>'<button class="pn-node" title="查看人物：'+esc(n)+'" data-person-name="'+esc(n)+'" style="left:'+x+'%;top:'+y+'%">'+
      avatar(n,Math.max(0,S.vp.findIndex(p=>p.name===n)))+'<b>'+esc(n)+'</b></button>';
    function filter(button){
      mode=button.textContent;
      filters.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
      shown=all.filter(p=>mode==="全部"||(mode==="共同参会"?p.meetings.length:p.links.some(l=>l.category===mode)));
      list.hidden=!shown.length;
      list.replaceChildren(...shown.map((p,i)=>new Option(p.name,String(i))));
      draw(Math.max(0,shown.indexOf(active)));
    }
    function draw(index){
      active=shown[index];
      if(!active){graph.textContent="暂无对应记录";side.replaceChildren();return}
      list.value=String(index);
      const first=Math.floor(index/6)*6, group=shown.slice(first,first+6);
      const slots=[[0],[0,3],[0,2,4],[1,2,4,5],[0,1,2,4,5],[0,1,2,3,4,5]][group.length-1];
      const positions=[[50,10],[88,24],[88,76],[50,90],[12,76],[12,24]];
      let nodes=person(name,50,50), lines="";
      group.forEach((p,i)=>{
        const [x,y]=positions[slots[i]],selected=p===active;
        const manual=p.links.find(l=>mode==="全部"||l.category===mode);
        const label=manual?manual.label:p.meetings.length+" 场";
        const hint=p.name+" · "+p.meetings.length+" 场共同参会 · "+p.count+" 次相邻发言";
        lines+='<line x1="50" y1="50" x2="'+x+'" y2="'+y+'" stroke="'+(selected?'var(--mint)':'var(--line2)')+'" stroke-width="'+(selected?2.6:1.4)+'" vector-effect="non-scaling-stroke" '+(manual?"":'stroke-dasharray="5 3"')+'/>'+
          '<line x1="50" y1="50" x2="'+x+'" y2="'+y+'" stroke="transparent" stroke-width="14" vector-effect="non-scaling-stroke" data-edge="'+(i+first)+'"/>';
        nodes+=person(p.name,x,y)+'<button title="'+esc(hint)+'" aria-pressed="'+selected+'" data-edge="'+(i+first)+'" style="left:'+(x+50)/2+'%;top:'+(y+50)/2+'%">'+esc(label)+'</button>';
      });
      graph.innerHTML='<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+lines+'</svg>'+nodes;
      details(active);
    }
    function details(p){
      const links=p.links.map(l=>'<p>'+esc(l.category+" · "+l.person+" "+l.label+" "+l.other)+'</p>').join("");
      side.innerHTML='<h3>'+esc(name)+' 与 '+esc(p.name)+'</h3><p class="hint">共同参会 '+p.meetings.length+' 场 · 相邻发言 '+p.count+' 次</p>'+
        (links?'<h4>手动关系</h4>'+links:"")+'<h4>共同记录</h4>'+
        '<div class="seg">'+["全部","赞同原话","分歧原话"].map(t=>'<button>'+t+'</button>').join("")+'</div><section></section>';
      const tabs=$$("button",side),body=$("section",side);
      function show(tab){
        tabs.forEach(b=>b.setAttribute("aria-pressed",String(tab===b)));
        const hits=[];
        function quote(m,line){
          const n=hits.push({kind:"meet",id:m.id,at:line.at})-1;
          return '<button class="pn-quote" data-hit="'+n+'"><small>'+esc(line.who)+' · '+clock(line.at)+'</small>'+esc(line.text)+'</button>';
        }
        body.innerHTML=p.meetings.map((m,i)=>{
          const turns=tab===tabs[0]?m.turns:m.turns.filter(t=>t.cue===tab.textContent);
          if(tab!==tabs[0]&&!turns.length)return "";
          return '<details '+(!i||tab!==tabs[0]?"open":"")+'><summary>'+esc(m.title)+'<small>'+esc(m.date.slice(0,10))+' · '+turns.length+' 次</small></summary>'+
            (turns.length?turns.map(t=>'<div>'+(t.cue?'<strong>'+t.cue+'</strong>':"")+quote(m,t.before)+quote(m,t.after)+'</div>').join(""):m.first.map(l=>quote(m,l)).join(""))+'</details>';
        }).join("")||'<p class="hint">暂无对应原话</p>';
        body.onclick=e=>{
          const b=e.target.closest("[data-hit]");if(!b)return;
          dialog.close();Reader.visit(hits[b.dataset.hit]);
        };
      }
      tabs.forEach(b=>b.onclick=()=>show(b));show(tabs[0]);
      side.scrollTop=0;
    }
    graph.onclick=e=>{
      const b=e.target.closest("[data-person-name],[data-edge]");if(!b)return;
      if(b.dataset.personName){dialog.close();People.focus(b.dataset.personName)}
      else draw(+b.dataset.edge);
    };
    list.onchange=()=>draw(+list.value);
    filters.forEach(b=>b.onclick=()=>filter(b));filter(filters[0]);
  }
})();
