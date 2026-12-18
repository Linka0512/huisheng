window.Insights = (() => {
  const running = new Set();
  function action(d) {
    if (!d.minutes || d.ai?.status==="running") return "";
    const title = running.has(d.id) ? "正在分析…" : d.minutes.data.speaker_insights ? "更新观察" : "补充分析";
    return '<button class="btn sec sm" data-analyze '+(running.has(d.id)?"disabled":"")+'>'+title+'</button>';
  }
  function evidence(row) {
    return '<details class="insight-evidence"><summary>原话依据 · '+row.evidence.length+'</summary>'+
      row.evidence.map(e=>'<button data-evidence="'+Number(e.start)+'"><time>'+clock(e.start)+'</time><span>'+esc(e.name)+'：'+esc(e.text)+'</span></button>').join("")+'</details>';
  }
  function findings(d){
    const data=d.minutes.data;
    const rows=d.analysis_stale?[]:data.findings||[];
    const status=d.analysis_stale?"文字稿已变更，需重新核对发现。":data.findings?"未提取到可核对的发现。":"本场尚未分析。";
    return '<section class="sec meeting-findings"><header><h3>值得关注的发现'+(rows.length?'<em>'+rows.length+'</em>':"")+'</h3>'+action(d)+'</header>'+
      (rows.map(r=>'<article><h4>'+esc(r.title)+'</h4><p>'+esc(r.insight)+'</p>'+
        '<dl><dt>影响</dt><dd>'+esc(r.impact)+'</dd><dt>验证</dt><dd>'+esc(r.verify)+'</dd></dl>'+evidence(r)+'</article>').join("")||'<p class="hint">'+status+'</p>')+'</section>';
  }
  function header(d){
    return '<header class="insight-heading"><h3>本场发言观察</h3>'+action(d)+'</header>';
  }
  function speaker(d,p,i){
    const row=!d.analysis_stale && d.minutes?.data.speaker_insights?.find(r=>r.name===p.label);
    const status=d.analysis_stale?"发言或归属已更新，需重新分析。":!d.minutes?"尚未生成纪要。":d.minutes.data.speaker_insights?"可核对的内容不足，暂不判断。":"本场尚未分析。";
    return '<section class="speaker-reading">'+(row?
      '<dl><dt>关注什么</dt><dd>'+esc(row.stance)+'</dd><dt>怎么说的</dt><dd>'+esc(row.style)+'</dd><dt>下次可以问</dt><dd>'+esc(row.follow_up)+'</dd></dl>'+evidence(row)
      :'<p class="hint">'+status+'</p>')+
      (p.known&&S.vp.some(v=>v.name===p.label)?'<button class="btn gh sm" data-portrait="'+i+'">查看跨会议画像</button>':"")+'</section>';
  }
  function bind(d){
    const box=$("#dbody");
    if(!box)return;
    $$("[data-evidence]",box).forEach(b=>b.onclick=()=>Reader.evidence(+b.dataset.evidence));
    $$("[data-portrait]",box).forEach(b=>b.onclick=()=>People.focus(d.people[b.dataset.portrait].label));
    $$("[data-analyze]",box).forEach(b=>b.onclick=async()=>{
      if(running.has(d.id))return;
      if(!hasAI()){go("settings");selectSettingsPanel("providers");return}
      if(!await ask("分析本场发现与发言？","将本场文字稿发送给当前模型，仅更新这两项观察，保留原纪要正文。","分析"))return;
      running.add(d.id);
      b.disabled=true;b.textContent="正在分析…";
      try{
        const updated=await api("/api/meetings/"+encodeURIComponent(d.id)+"/insights",{method:"POST"});
        if(S.detail?.id===d.id) S.detail=updated;
        toast("本场观察已更新");
      }catch{ /* api already reports the error */ }
      finally{
        running.delete(d.id);
        if(S.detail?.id===d.id&&["minutes","people"].includes(S.tab)&&!S.minEdit) renderDetail();
      }
    });
  }
  return {findings,header,speaker,bind};
})();
