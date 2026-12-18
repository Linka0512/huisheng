window.People = (() => {
  const list=$("#vlist"), detail=$("#personDetail"), filter=$("#personGroup"), search=$("#personSearch");
  const dialog=$("#personDialog");
  async function confirmEdit(title,body,yes){
    dialog.close();
    if(await ask(title,body,yes))return true;
    dialog.showModal();
    return false;
  }
  let name="", data, serial=0, requested="";
  const avatarFor=person=>avatar(person,S.vp.findIndex(v=>v.name===person));
  const subtitle=v=>[v.organization,v.position].filter(Boolean).join(" · ");
  const option=(s,value=s)=>'<option value="'+esc(value)+'">'+esc(s)+'</option>';
  const endpoint=n=>"/api/voiceprints/"+encodeURIComponent(n);
  const post=(path,body,method="PUT")=>api("/api/people/"+path,{method,body});
  function reset(){filter.value="";search.value=""}
  function focus(person){
    reset();
    requested=person;
    go("voice");
  }
  async function open(){
    data=await api("/api/people");
    const prev=filter.value;
    const orgs=[...new Set(S.vp.map(v=>v.organization).filter(Boolean))].sort();
    filter.innerHTML=option("全部人物 · "+S.vp.length,"")+option("未分组","none")+
      (data.groups.length?'<optgroup label="分组">'+data.groups.map(g=>option(g,"g:"+g)).join("")+'</optgroup>':"")+
      (orgs.length?'<optgroup label="组织">'+orgs.map(g=>option(g,"o:"+g)).join("")+'</optgroup>':"");
    if([...filter.options].some(o=>o.value===prev))filter.value=prev;
    if(requested){
      if(S.vp.some(p=>p.name===requested))name=requested;
      else toast("尚未找到这个人的声纹");
      requested="";
    }
    draw();
    detail.scrollTop=0;
    list.querySelector("[aria-current=true]")?.scrollIntoView({block:"nearest"});
  }
  function draw(){
    const q=search.value.trim().toLowerCase(),f=filter.value;
    const people=S.vp.filter(v=>{
      const groups=v.groups||[];
      return (!f||(f==="none"?!groups.length:f.startsWith("o:")?f.slice(2)===v.organization:groups.includes(f.slice(2))))&&
        [v.name,subtitle(v),...groups].join(" ").toLowerCase().includes(q);
    });
    const v=people.find(p=>p.name===name)||people[0];
    name=v?.name||"";
    list.innerHTML=people.map(p=>'<button data-person="'+esc(p.name)+'" aria-current="'+(p===v)+'">'+avatarFor(p.name)+
      '<span><b>'+esc(p.name)+'</b><small>'+esc(subtitle(p)||p.groups?.join(" · ")||"未分组")+'</small></span></button>').join("");
    if(!v){
      detail.innerHTML='<div class="empty-detail">'+(S.vp.length?'没有匹配的人物':'暂无已命名的声纹')+'</div>';
      return;
    }
    const edges=data.links.filter(e=>e.person===name||e.other===name);
    const links=category=>edges.map((e,i)=>{
      if(e.category!==category)return "";
      const next=e.person===name?e.other:e.person;
      return '<div class="person-link"><button data-target="'+esc(next)+'">'+avatarFor(next)+'<b>'+esc(next)+'</b>'+
        '<span>'+esc(e.person+" · "+e.label+" · "+e.other)+'</span></button><button class="btn gh sm" data-unlink="'+i+'">移除</button></div>';
    }).join("")||'<p class="hint">暂未添加</p>';
    detail.innerHTML='<div class="person-inner"><header class="person-intro">'+avatarFor(name)+'<div><h2>'+esc(name)+'</h2>'+
      '<small>'+esc(subtitle(v)||"尚未填写组织和职务")+' · '+v.count+' 段声音</small></div>'+
      '<button id="personEdit" class="btn sec sm">编辑资料</button><button id="personRename" class="btn gh sm">改名</button></header>'+
      '<div class="person-tags">'+(v.groups||[]).map(g=>'<button data-group-name="'+esc(g)+'">'+esc(g)+'</button>').join("")+'</div>'+
      '<div id="personExtras"></div>'+
      '<div class="pp-settings"><label><input type="checkbox" id="ppMine" '+(data.me===name?"checked":"")+'> 这是我</label>'+
      '<label><input type="checkbox" id="ppEnable" '+(data.analysis?.[name]?.enabled?"checked":"")+'> 本地深度分析</label></div>'+
      '<section id="personPortrait"><header><h3>人物画像</h3></header><small>正在核对发言…</small></section>'+
      '<section><header><h3>人物关系</h3><button class="btn sec sm" id="personLink" '+(S.vp.length<2?"disabled":"")+'>添加关系</button></header>'+
      '<h4>组织关系</h4>'+links("组织")+'<h4>社交关系</h4>'+links("社交")+'</section>'+
      '<section><h3>参加的会议</h3><div id="personHistory" class="hint">正在查找…</div></section>'+
      '<button id="personDelete" class="btn gh sm">删除声纹</button></div>';
    $("#personEdit").onclick=()=>profile(v);
    $("#personRename").onclick=()=>rename(v);
    $("#personLink").onclick=()=>connect(v);
    $("#personDelete").onclick=async()=>{
      if(!await ask("删除「"+v.name+"」的声纹？","同时移除这个人的分组资料和人物关系，保留会议记录。"))return;
      await api(endpoint(v.name),{method:"DELETE"});await loadVoiceprints();
    };
    $$("[data-unlink]",detail).forEach(b=>b.onclick=async()=>{
      const edge=edges[b.dataset.unlink];
      if(!await ask("移除这条关系？",[edge.person,edge.label,edge.other].join(" · "),"移除"))return;
      data=await post("link?remove=true",edge,"POST");draw();
    });
    $$("[data-target]",detail).forEach(b=>b.onclick=()=>{reset();choose(b.dataset.target)});
    $$("[data-group-name]",detail).forEach(b=>b.onclick=()=>{filter.value="g:"+b.dataset.groupName;draw()});
    $("#ppMine").onchange=e=>configure(v.name,"me",e.target);
    $("#ppEnable").onchange=e=>configure(v.name,"enabled",e.target);
    window.dispatchEvent(new CustomEvent("person:shown",{detail:{name,data}}));
    history(v.name,++serial);
  }
  async function configure(person,key,input){
    input.disabled=true;
    const value=input.checked;
    try{
      if(key==="enabled"){
        const ok=await ask((value?"授权分析":"关闭分析")+" · "+person,
          value?"仅在本机分析已确认的会议发言、相邻回应和时间间隔。请确认这是你本人，或你已获得本人授权。":"关闭后停止分析，并删除该人的本地判断修正。会议原文保留。",
          value?"确认授权":"关闭并清除");
        if(!ok){input.checked=!value;return}
      }
      data=await post("analysis",{name:person,[key]:value});
      draw();
    }catch{input.checked=!value}
    finally{input.disabled=false}
  }
  async function history(person,ticket){
    let report;
    try{report=await api("/api/people/portrait?name="+encodeURIComponent(person))}
    catch{
      if(ticket===serial&&name===person){
        $("#personPortrait small").textContent="画像暂时不可用";
        $("#personHistory").textContent="暂无数据";
      }
      return;
    }
    if(ticket!==serial||name!==person)return;
    const rows=report.meetings;
    portrait(report);
    const host=$("#personHistory");
    host.innerHTML=rows.map((r,i)=>'<button data-index="'+i+'"><time>'+esc(r.date.slice(0,10))+'</time>'+esc(r.title)+'</button>').join("")||"暂无相关会议";
    host.onclick=e=>{const b=e.target.closest("button");if(b)Reader.visit(rows[b.dataset.index])};
  }
  function fold(title,body){
    return body?'<details><summary>'+title+'</summary>'+body+'</details>':"";
  }
  function deepView(deep,quote){
    if(!deep)return "";
    const note=key=>data.corrections?.[name]?.[key];
    const revise=key=>'<button class="btn gh sm" data-revise="'+key+'">'+(note(key)?"编辑修正":"修正观察")+'</button>';
    const own=key=>note(key)?'<p class="pp-own"><b>我的修正</b> '+esc(note(key))+'</p>':"";
    const evidence=i=>'<div class="pp-pair">'+quote(i.prompt,undefined,"上一位发言人")+quote(i.answer,undefined,name)+'</div>';
    const replies={
      "追问或澄清":["接着问了问题","还有哪一点需要我先说清楚？"],
      "解释依据":["提到理由、数据或例子","哪个例子最能说明你的判断？"],
      "提出下一步":["提到下一步怎么做","我们先试哪一步，什么时候看结果？"],
      "说明不确定性":["表达了顾虑或不确定","你最担心什么？我们怎么验证？"],
      "确认收到":["先表示收到或认同","我们各自要做的下一步是什么？"]
    };
    const exchanges=Object.entries(deep.responses).map(([key,g])=>{
      const context=key==="challenge"?"有人提出不同意见后":"有人提问后";
      const response=replies[g.label];
      const claim=response?'<p>'+esc(name)+' 有 '+g.count+' 次接着发言，其中 '+g.matching+' 次'+response[0]+'。</p>'+
        '<p><b>可以试着问</b>“'+response[1]+'”</p>':'<p>还看不出固定的回应方式。</p>';
      return '<header><h4>'+context+'</h4>'+revise(key)+'</header>'+(own(key)||claim)+
        fold("对话原文 · "+g.examples.length,g.examples.map(evidence).join(""))+
        fold("也有例外 · "+g.contrasts.length,g.contrasts.map(evidence).join(""));
    }).join("");
    const weeks=Object.entries(deep.weeks||{}).map(([week,w],i)=>
      '<details '+(i?"":"open")+'><summary>'+week+' 起 · '+w.entries.length+' 场会议</summary>'+
      '<p>发言 '+clock(w.seconds)+'，共 '+w.count+' 句。疑问表达 '+w.questions+' 句，跟进措辞 '+w.follow+' 句。</p>'+
      '<p><b>本周回看</b> '+(w.follow?"我提过的后续行动，哪些需要补上时间和交付标准？":w.questions?"哪些提问已有答案，哪些还需要追问？":"下一场我要确认的一个关键问题是什么？")+'</p>'+
      w.entries.map(e=>'<button class="btn gh sm pp-entry" data-week-entry="'+esc(e.id)+'">'+esc(e.text)+' · 提问 '+e.questions+' · 跟进 '+e.follow+'</button>').join("")+'</details>').join("");
    const interval=gap=>gap<0?"重叠 "+Math.abs(gap)+" 秒":"间隔 "+gap+" 秒";
    const timing=(x,title)=>x?fold(title+' <span>'+x.count+' 次 · 中位数：'+interval(x.median)+'</span>',
      x.examples.map(e=>quote({...e,text:e.text+' 〔'+interval(e.gap)+'〕 '+e.following})).join("")):"";
    const rhythm='<header><h4>发言节奏</h4>'+revise("rhythm")+'</header>'+own("rhythm")+
      (timing(deep.pauses,"自己说完一句，再说下一句")+timing(deep.gaps,"从别人说话到自己接话")||'<p>没有连续的时间记录。</p>')+
      '<small>时间根据文字稿估算，不计超过 10 秒的空档。</small>';
    return (exchanges?'<h4>讨论时怎么接话</h4><small>按发言顺序整理，下一句不一定在回答上一句。</small>'+exchanges:
      '<p>暂时没有找到在别人提问或提出不同意见后接话的例子。</p>')+
      fold("我的每周复盘",weeks)+fold("停顿和接话时间",rhythm);
  }
  function portrait({meetings,patterns,phrases,deep}){
    const panel=$("#personPortrait");
    if(!meetings.length){$("small",panel).textContent="还没有确认属于这个人的发言。";return}
    const byId=new Map(meetings.map(m=>[m.id,m]));
    const targets=[];
    const source=m=>esc(m.date.slice(0,10))+' · '+esc(m.title);
    function quote(e,m=byId.get(e.id),speaker="原话",compact=false){
      const index=targets.push({...m,at:e.at})-1;
      return '<button class="pp-quote" data-quote="'+index+'" title="查看对应文字稿"><span>'+esc(speaker)+' · '+clock(e.at)+'</span>'+
        '“'+esc(e.text)+'”'+(compact?"":'<small>'+source(m)+'</small>')+'</button>';
    }
    function reading(m){
      const insight=m.insight;
      const fields=[["stance","关注什么"],["style","怎么说的"],["follow_up","下次可以问"]];
      const [first,...others]=insight.evidence;
      return '<dl class="pp-reading sel">'+fields.map(([key,title])=>insight[key]?
        '<dt>'+title+'</dt><dd>'+esc(insight[key])+'</dd>':"").join("")+'</dl>'+
        quote(first,m,"原话",true)+fold("更多原话 · "+others.length,others.map(e=>quote(e,m,"原话",true)).join(""));
    }
    const [latest,...past]=meetings.filter(m=>m.insight);
    const recentMeeting=meetings.find(m=>m.kind==="meet");
    const focus=latest?'<div class="pp-source">AI 纪要 · '+source(latest)+'</div>'+reading(latest):
      '<p>还没有能对上本人原话的纪要观点。</p>'+
      (recentMeeting?'<button class="btn sec sm" data-open-meeting>查看最近会议的发言人分析</button>':"");
    const traits={
      "确认与核对":["重视准确","会主动核对细节，确认彼此理解一致"],
      "表达保留":["审慎","会说出顾虑，指出还需要验证的地方"],
      "举例说明":["偏好具体说明","会用案例解释抽象的想法"],
      "提建议":["主动提议","会提出可供讨论的方案"],
      "明确跟进":["倾向推进","会谈到接下来自己要做的事"],
      "提问":["主动探询","会用问题展开讨论"]
    };
    const repeated=patterns.filter(p=>p.coverage>=2&&traits[p.label]);
    const sample=meetings[0].sample;
    const chart=repeated.map(p=>{
      const [label,description]=traits[p.label];
      return fold('<div class="trait"><b>'+label+'</b><meter min="0" max="'+meetings.length+'" value="'+p.coverage+'"></meter>'+
        '<span>'+p.coverage+' / '+meetings.length+' 场</span></div>',
        '<p>'+description+'。</p>'+p.evidence.map(e=>quote(e)).join(""));
    }).join("");
    const observed='<h4>性格倾向与沟通习惯</h4>'+(chart?
      '<p class="sel">'+esc(name)+' 在讨论中'+repeated.slice(0,2).map(p=>traits[p.label][1]).join("，也")+'。</p>'+
      '<small>按发言用词估计。条形表示出现相关说法的场次，不能衡量性格强弱。</small>'+chart:
      '<p>还没有在两场以上重复出现的表达，暂不推测性格。</p>'+(!latest&&sample?quote(sample,meetings[0]):""));
    function example(x){
      return '<details><summary>'+esc(x.label)+' <span>'+x.coverage+' 场 · '+x.count+' 句</span></summary>'+x.evidence.map(e=>quote(e)).join("")+'</details>';
    }
    const sum=(rows,key)=>rows.reduce((acc,r)=>acc+r[key],0);
    const mean=rows=>Math.round(sum(rows,"chars")/sum(rows,"count"));
    const rate=rows=>Math.round(100*sum(rows,"questions")/sum(rows,"count"));
    const n=Math.min(3,Math.floor(meetings.length/2));
    const recent=meetings.slice(0,n), earlier=meetings.slice(n,n*2);
    const trend=n?'<h4>近期变化 · 前 '+n+' 场与最近 '+n+' 场</h4><p>单句平均长度 '+mean(earlier)+' → '+mean(recent)+' 字，疑问表达占比 '+rate(earlier)+'% → '+rate(recent)+'%。</p>':"";
    const stats='<div class="pp-stats">'+[[meetings.length,"场记录"],[sum(meetings,"count"),"句发言"],[clock(sum(meetings,"seconds")),"发言时长"],[mean(meetings),"字 / 句"]].map(([v,k])=>'<div><b>'+v+'</b><small>'+k+'</small></div>').join("")+'</div>';
    panel.innerHTML='<header><h3>人物画像</h3><small>共 '+meetings.length+' 场记录</small></header>'+
      focus+observed+deepView(deep,quote)+
      fold("其他会议里的观点 · "+past.length,past.map(m=>fold(source(m),reading(m))).join(""))+
      fold("常用说法和原话", (patterns.length?'<h4>按用词归类</h4>'+patterns.map(example).join(""):"")+
        (phrases.length?'<h4>多场会议里用过的词</h4>'+phrases.map(example).join(""):""))+
      fold("发言统计和变化",stats+trend);
    panel.onclick=e=>{
      if(e.target.closest("[data-open-meeting]"))Reader.visit(recentMeeting);
      const button=e.target.closest("[data-quote]");
      if(button)Reader.visit(targets[button.dataset.quote]);
      const week=e.target.closest("[data-week-entry]");
      if(week){
        const m=byId.get(week.dataset.weekEntry);
        Reader.visit({...m,at:m.first});
      }
      const key=e.target.closest("[data-revise]")?.dataset.revise;
      if(key){
        const who=name;
        form("修正观察 · "+who,'<label>我的观察<textarea class="inp" rows="5" maxlength="500" id="ppComment" placeholder="说明实际的上下文；留空恢复原判断">'+esc(data.corrections?.[who]?.[key]||"")+'</textarea></label>',
          ()=>post("correction",{name:who,key,note:$("#ppComment").value}));
      }
    };
  }
  function choose(value){name=value;draw();detail.scrollTop=0;list.querySelector('[aria-current=true]')?.scrollIntoView({block:"nearest"})}
  list.onclick=e=>{const b=e.target.closest("[data-person]");if(b)choose(b.dataset.person)};
  search.oninput=filter.onchange=draw;
  function form(title,body,submit){
    dialog.innerHTML='<form><h2>'+esc(title)+'</h2>'+body+'<div class="person-actions"><button type="button" class="btn gh">取消</button><button class="btn pri">保存</button></div></form>';
    $(".person-actions .gh",dialog).onclick=()=>dialog.close();
    $("form",dialog).onsubmit=async e=>{
      e.preventDefault();
      const save=$(".pri",dialog);save.disabled=true;
      try{
        if(await submit()===false)return;
        dialog.close();await loadVoiceprints();
      }finally{save.disabled=false}
    };
    if(!dialog.open)dialog.showModal();
  }
  function field(title,id,value="",max=60){
    return '<label>'+esc(title)+'<input class="inp" id="'+id+'" value="'+esc(value)+'" maxlength="'+max+'"></label>';
  }
  function profile(v){
    const current=faceIndex(v.name);
    const faces='<fieldset class="pp-faces"><legend>头像</legend>'+
      Array.from({length:FACE_COUNT},(_,i)=>'<label><input type="radio" name="face" aria-label="头像 '+(i+1)+'" value="'+i+'" '+(i===current?'checked':'')+'>'+
        '<span class="av face" style="background-position:'+facePosition(i)+'"></span></label>').join("")+'</fieldset>';
    form("编辑资料 · "+v.name,faces+field("组织 / 部门","ppOrg",v.organization,80)+field("职务","ppRole",v.position)+
      '<fieldset><legend>所属分组</legend>'+data.groups.map(g=>'<label><input type="checkbox" value="'+esc(g)+'" '+(v.groups?.includes(g)?"checked":"")+'>'+esc(g)+'</label>').join("")+'</fieldset>'+
      field("新建并加入分组（选填）","ppGroup","",32),async()=>{
      const groups=$$("input[type=checkbox]:checked",dialog).map(c=>c.value);
      if($("#ppGroup").value.trim())groups.push($("#ppGroup").value.trim());
      await post("profile",{name:v.name,face:Number($("input[name=face]:checked",dialog).value),organization:$("#ppOrg").value,position:$("#ppRole").value,groups});
      reset();
    });
  }
  function connect(v){
    const others=S.vp.filter(p=>p!==v);
    form("添加关系 · "+v.name,'<label>类型<select class="inp" id="ppType"><option>组织</option><option>社交</option></select></label>'+
      '<label>关联人物<select class="inp" id="ppPerson">'+others.map(p=>option(p.name,p.name)).join("")+'</select></label>'+
      '<label>关系<select class="inp" id="ppRelation"></select></label>'+field("自定义关系","ppCustom","",28)+
      '<p id="ppPreview" class="hint"></p>',async()=>{
      const edge=value();
      if(!edge.label){$("#ppCustom").focus();return false}
      await post("link",edge,"POST");
    });
    const type=$("#ppType"), relation=$("#ppRelation"), custom=$("#ppCustom");
    function value(){
      const inverse=relation.value==="接受汇报";
      const other=$("#ppPerson").value;
      return {person:inverse?other:v.name,other:inverse?v.name:other,category:type.value,
        label:inverse?"汇报给":relation.value==="自定义"?custom.value.trim():relation.value};
    }
    function preview(){
      custom.parentElement.hidden=relation.value!=="自定义";
      const edge=value();
      $("#ppPreview").textContent=[edge.person,edge.label||"…",edge.other].join(" · ");
    }
    function choices(){
      relation.innerHTML=(type.value==="组织"?["同事","汇报给","接受汇报","合作方","客户","自定义"]:["朋友","同学","家人","自定义"]).map(t=>option(t)).join("");
      preview();
    }
    type.onchange=choices;custom.oninput=relation.onchange=$("#ppPerson").onchange=preview;choices();
  }
  function rename(v){
    form("修改姓名",field("姓名","ppName",v.name),async()=>{
      const next=$("#ppName").value.trim();
      if(!next||next===v.name)return false;
      if(/[\\/:*?"<>|]/.test(next)){toast("姓名中不能包含文件路径特殊字符",true);return false}
      const merge=S.vp.some(p=>p.name===next);
      if(merge&&!await confirmEdit("合并到「"+next+"」？","分组和人物关系会合并，组织和职务优先保留目标资料，历史会议同步改名。","合并"))return false;
      const result=await api(endpoint(v.name)+"/rename",{method:"POST",body:{name:next,merge}});
      reset();name=next;toast("已更新 "+result.meetings+" 场会议");
      if(S.selected)loadDetail(S.selected,true);
    });
  }
  $("#personGroups").onclick=()=>{
    const groups=data.groups;
    form("管理分组",'<label>分组<select class="inp" id="ppOriginal">'+option("新建分组","")+groups.map(g=>option(g)).join("")+'</select></label>'+
      field("分组名称","ppGroup","",32)+'<button type="button" class="btn gh sm" id="ppDelete" hidden>删除分组</button>',async()=>{
      if(!$("#ppGroup").value.trim()){$("#ppGroup").focus();return false}
      await post("group",{original:$("#ppOriginal").value,name:$("#ppGroup").value});reset();
    });
    const old=$("#ppOriginal"),del=$("#ppDelete");
    old.onchange=()=>{$("#ppGroup").value=old.value;del.hidden=!old.value};
    del.onclick=async()=>{
      if(!await confirmEdit("删除分组「"+old.value+"」？","组内人物、声纹和关系不会删除。","删除"))return;
      await post("group",{original:old.value,name:""});dialog.close();reset();await loadVoiceprints();
    };
  };
  return {open,focus};
})();
