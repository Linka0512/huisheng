window.Briefing=(()=>{
  const dialog=document.createElement("dialog");
  dialog.className="idea-dialog prep-dialog";
  document.body.append(dialog);
  let version=0;
  const assist=$("#liveAssist"), hints=$("#liveHints");
  let refs=[], saved=new Set(), ignored=new Set(), liveTicket=0;
  window.addEventListener("person:shown",e=>{
    const button=document.createElement("button");
    button.className="btn sec sm";
    button.id="personPrep";button.textContent="会前简报";
    button.onclick=()=>show({attendees:[e.detail.name]});
    $("#personExtras").append(button);
  });
  function picker(names){
    const selected=[...names], wrap=document.createElement("div");
    wrap.className="prep-field";
    wrap.innerHTML='<label for="prepWho">参会人</label><div class="prep-input"><input class="inp" list="vpNames" id="prepWho" maxlength="60" placeholder="姓名"><button class="btn sec sm">添加</button></div><div class="prep-names"></div><button id="cePrepare" class="btn sec sm">会前简报</button>';
    $("#ceNote").closest("label").after(wrap);
    const field=$("input",wrap), tags=$(".prep-names",wrap);
    function draw(){
      tags.innerHTML=selected.map((name,i)=>'<button class="btn gh sm" title="移除参会人" data-at="'+i+'">'+esc(name)+' ×</button>').join("");
    }
    function add(){
      const value=field.value.trim();
      if(!value)return;
      if(!selected.includes(value))selected.push(value);
      field.value="";draw();
    }
    field.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();add()}};
    field.onchange=add;
    $("button",wrap).onclick=add;
    tags.onclick=e=>{if(e.target.dataset.at!=null){selected.splice(+e.target.dataset.at,1);draw()}};
    $("#cePrepare").onclick=()=>{add();show({title:$("#ceTitle").value,attendees:selected,note:$("#ceNote").value})};
    draw();
    return selected;
  }
  async function show(event){
    const attendees=event.attendees||[], title=event.title||attendees.join("、");
    const seq=++version;
    dialog.innerHTML='<header><div><small>会前简报</small><h2>'+esc(title||"准备会议")+'</h2></div><button class="btn gh sm">关闭</button></header><main>整理中…</main>';
    $("button",dialog).onclick=()=>dialog.close();
    if(!dialog.open)dialog.showModal();
    const main=$("main",dialog);
    let report;
    try{
      report=await api("/api/briefing",{method:"POST",body:{topic:[event.title,event.note].filter(Boolean).join(" ").slice(0,1000),attendees}});
    }catch(err){main.textContent=err.message;return}
    if(seq!==version||!dialog.open)return;
    const actions=[];
    function row(text,meta,action){
      const id=actions.push(action)-1;
      return '<button class="prep-item" data-item="'+id+'"><span>'+esc(text)+'</span><small>'+esc(meta)+'</small></button>';
    }
    const source=r=>[r.date?.slice(0,10),r.title].filter(Boolean).join(" · ");
    const section=(title,items,view)=>items.length?'<section><h3>'+title+'</h3>'+items.map(view).join("")+'</section>':"";
    const tasks=report.tasks;
    const visitTask=t=>row(t.text,[t.owner||"负责人未定",t.due,t.start?.replace("T"," "),source(t)].filter(Boolean).join(" · "),()=>Reader.visit(t));
    const body=section("上次讨论与决定",report.recent.slice(0,3),m=>row(
      [m.text,...m.agreed.map(d=>"决定："+d.text)].filter(Boolean).join("\n")||m.title,
      [source(m),m.speakers.join("、")].filter(Boolean).join(" · "),()=>Reader.visit({...m,tab:"minutes"})))+
      section("参会人待办",tasks.filter(t=>attendees.includes(t.owner)),visitTask)+
      section("相关会议的其他待办",tasks.filter(t=>!attendees.includes(t.owner)),visitTask)+
      section("未解决问题",report.issues,x=>row(x.text,[x.status,x.source,x.owner].filter(Boolean).join(" · "),()=>ReviewHub.open("issues",x.id)))+
      section("本次可追问",report.ask,x=>row(x.person+"："+x.text,source(x)+" · "+clock(x.at),()=>Reader.visit(x)))+
      section("近期表述对照",report.changes,x=>row(x.person+"："+x.stance+"\n“"+x.quote+"”",source(x)+" · "+clock(x.at),()=>Reader.visit(x)))+
      section("相关笔记 · 按路径匹配",report.notes,path=>row(path,"Obsidian",()=>go("vault",path)));
    main.innerHTML=(attendees.length?'<p class="hint">参会人：'+esc(attendees.join("、"))+'</p>':"")+
      (body||'<p class="hint">暂无可关联的记录。</p>');
    main.onclick=e=>{
      const b=e.target.closest("[data-item]");
      if(b){dialog.close();actions[b.dataset.item]()}
    };
  }
  // Compare only final captions. These are leads for the user, not automatic changes to the minutes.
  function terms(text){
    return new Set((text.toLowerCase().match(/[\u3400-\u9fff]+|[a-z]{2,}/g)||[]).flatMap(w=>
      /^[a-z]/.test(w)?[w]:Array.from(w.slice(1),(_,i)=>w.slice(i,i+2))).filter(t=>!["我们","这个","需要","可以","今天","现在","还是","一下","一个","明天","应该","没有","决定","就是","大家","上次","本周","确认","下周"].includes(t)));
  }
  function compare(text){
    const words=terms(text);
    if(words.size<2)return null;
    let best,maximum=0;
    for(const r of refs){
      const shared=r.words.filter(w=>words.has(w)).length;
      const score=shared/Math.sqrt(words.size*r.words.length);
      if(shared>=2&&score>.26&&score>maximum){best=r;maximum=score}
    }
    return best;
  }
  function mismatch(a,b){
    function values(s){
      const units=new Map();
      for(const [,v,scale,u] of s.replaceAll("％","%").matchAll(/(\d+(?:\.\d+)?)\s*(百万|万|千)?\s*(%|元|人|台|天|小时|次)/g)){
        if(!units.has(u))units.set(u,new Set());
        units.get(u).add(+v*({百万:1000000,万:10000,千:1000}[scale]||1));
      }
      return units;
    }
    const previous=values(b);
    return [...values(a)].some(([unit,nums])=>previous.has(unit)&&[...nums].some(n=>!previous.get(unit).has(n)));
  }
  function live(){
    if(!assist.open)return;
    const candidates=[];
    const lines=S.live.finals.slice(-12);
    lines.forEach((line,i)=>{
      const text=line.text||"", key=String(line.start);
      if(!text||ignored.has(key))return;
      const next=lines.slice(i+1,i+4);
      const reason=[];
      if(/决定|定下|确定要|就按|安排一下/.test(text)&&!(/负责|我来|交给|由.+做/.test(text)||next.some(n=>/负责|我来|交给/.test(n.text))))reason.push("待确认负责人");
      if(/[?？]|谁来|怎么做|是否需要/.test(text)&&next.length&&!next.some(n=>n.speaker!==line.speaker))reason.push("待确认是否已回应");
      const ref=compare(text);
      if(ref)reason.push(mismatch(text,ref.text)?"核对数字与口径":"相关历史记录");
      if(reason.length)candidates.unshift({line,key,ref,reason:reason.join(" · ")});
    });
    const cards=candidates.slice(0,5);
    hints.innerHTML=cards.map((x,i)=>'<article data-hint="'+i+'"><strong>'+x.reason+'</strong><p>'+clock(x.line.start)+' · '+esc(x.line.text)+'</p>'+
      (x.ref?'<blockquote>'+esc(x.ref.text)+'<small>'+esc(x.ref.title)+' · '+esc(x.ref.date.slice(0,10))+'</small></blockquote>':"")+
      '<button class="btn sec sm" data-save '+(saved.has(x.key)?"disabled":"")+'>'+(saved.has(x.key)?"已记下":"记为闪念")+'</button><button class="btn gh sm" data-dismiss>忽略</button></article>').join("")||'<p class="hint">最近发言暂无待核对事项</p>';
    hints.onclick=async e=>{
      const b=e.target.closest("button");if(!b)return;
      const x=cards[+b.closest("article").dataset.hint];
      if(b.hasAttribute("data-dismiss"))ignored.add(x.key);
      else{
        b.disabled=true;
        const mid=S.live.id;
        try{await api("/api/record/flash",{method:"POST",body:{mid,line:x.line.i,text:(x.reason+"："+x.line.text+(x.ref?" / "+x.ref.title+"："+x.ref.text:"")).slice(0,500)}});
          if(mid===S.live.id)saved.add(x.key)
        }finally{b.disabled=false}
      }
      live();
    };
  }
  assist.ontoggle=async()=>{
    const seq=++liveTicket;
    if(!assist.open)return;
    live();
    const data=await api("/api/briefing/references");
    if(seq!==liveTicket)return;
    refs=data.map(r=>({...r,words:[...terms(r.text)]}));
    live();
  };
  function reset(){
    ++liveTicket;assist.open=false;hints.replaceChildren();refs=[];saved.clear();ignored.clear();
  }
  return {show,picker,reset,live};
})();
