/* Reuse the existing source lookup for AI branches. Older minutes can
   still be navigated via timestamped chapters, topics or decisions. */
function meetingMapHtml(d){
  const data=d.minutes?.data||{};
  const diagram=data.diagram?.branches?.length?data.diagram:null;
  const timed=[];
  if(!diagram){
    for(const [key,name] of [["topics","议题"],["decisions","决定"],["issues","待解决"],["todos","待办"],["key_points","要点"]]){
      for(const row of data[key]||[]){
        const text=row.title||row.task||row.text||row.summary;
        if(text&&Number.isFinite(row.start_sec))timed.push({name,text,start:row.start_sec});
      }
    }
    if(!timed.length)for(const c of d.chapters||[])timed.push({name:"章节",text:c.label,start:c.start});
    timed.sort((a,b)=>a.start-b.start);
  }
  const flow=diagram ? diagramHtml(diagram,d.paragraphs)+'<details class="map-settings"><summary>原话定位设置</summary><skill-picker purpose="原话定位"></skill-picker></details>' :
    timed.map(t=>'<button class="map-event" data-t="'+t.start+'"><time>'+clock(t.start)+'</time><b>'+t.name+'</b><span>'+esc(t.text)+'</span></button>').join("");
  return '<meeting-map class="sec"><div class="map-switch"><h3>'+(d.kind==="video"?"内容脉络":"会议脉络")+'</h3>'+
    (flow?'<div class="seg"><button aria-pressed="true">'+(diagram?"结构图":"时间线")+'</button><button aria-pressed="false">词云</button></div>':'<span>文字稿词云</span>')+
    '</div><div class="map-outline">'+flow+'</div><div class="map-cloud" hidden></div></meeting-map>';
}

class MeetingMap extends HTMLElement{
  connectedCallback(){
    const toggles=$$(".map-switch button",this);
    this.cloud=$(".map-cloud",this);
    this.detail=S.detail;
    toggles.forEach((b,i)=>b.onclick=()=>{
      toggles.forEach(btn=>btn.setAttribute("aria-pressed",String(b===btn)));
      $(".map-outline",this).hidden=!!i;
      this.cloud.hidden=!i;
      if(i)this.load();
    });
    if(!toggles.length){this.cloud.hidden=false;this.load()}
  }
  disconnectedCallback(){
    this.observer?.disconnect();
    this.controller?.abort();
  }
  async load(){
    if(this.controller)return;
    const controller=this.controller=new AbortController();
    this.cloud.textContent="正在统计文字稿…";
    try{
      const terms=await api("/api/meetings/"+encodeURIComponent(this.detail.id)+"/terms",{signal:controller.signal});
      if(!this.isConnected||controller.signal.aborted)return;
      if(!terms.length){this.cloud.textContent="文字稿中暂无可展示的词。";return}
      this.cloud.innerHTML='<div class="map-words"></div><div class="map-hits"></div>';
      const field=$(".map-words",this);
      let selected=0;
      const show=i=>{
        selected=i;
        const term=terms[i];
        $$("button",field).forEach((b,n)=>b.setAttribute("aria-pressed",String(n===selected)));
        const panel=$(".map-hits",this);
        panel.innerHTML='<b>'+esc(term.word)+'</b><span>'+term.count+' 次 · '+term.starts.length+' 处</span><div>'+
          term.starts.map(at=>Reader.cite(at)).join("")+'</div>';
        for(const b of $$("[data-t]",panel))b.onclick=()=>Reader.evidence(+b.dataset.t);
      };
      let width=0;
      this.observer=new ResizeObserver(()=>{
        if(!field.clientWidth||width===field.clientWidth)return;
        width=field.clientWidth;
        this.layout(field,terms,show);
        show(selected);
      });
      this.observer.observe(this.cloud);
    }catch(err){
      if(controller.signal.aborted)return;
      this.controller=null;
      this.cloud.innerHTML='<button class="btn sec sm">重新统计词云</button>';
      $("button",this.cloud).onclick=()=>this.load();
    }
  }
  layout(field,terms,show){
    const width=field.clientWidth;
    const colors=["mint","blue","fg","violet","amber","fg2"];
    field.replaceChildren();
    const nodes=terms.map(({word,count},i)=>{
      const b=document.createElement("button");
      b.textContent=word;
      b.title=word+" · "+count+" 次";
      b.setAttribute("aria-label",b.title);
      b.onclick=()=>show(i);
      const ratio=terms[0].count===1 ? .25 : Math.sqrt((count-1)/(terms[0].count-1));
      b.style.fontSize=(14+Math.round(26*ratio))+"px";
      b.style.fontWeight=ratio>.6?"650":"500";
      b.style.color="var(--"+colors[i%colors.length]+")";
      field.append(b);return b;
    });
    // Place measured text boxes on an expanding elliptical spiral.
    const placed=[];
    const boxes=nodes.map(b=>({w:b.offsetWidth,h:b.offsetHeight}));
    let top=0,bottom=0;
    boxes.forEach(({w,h},i)=>{
      let x=Math.max(0,(width-w)/2),y=bottom+4;
      for(let k=0;k<1500;k++){
        const angle=k*.43,r=6*Math.sqrt(k);
        const left=Math.round((width-w)/2+r*Math.cos(angle)*Math.min(2,width/300));
        const up=Math.round(-h/2+r*Math.sin(angle));
        if(left<0||left+w>width)continue;
        if(placed.some(rect=>left<rect.x+rect.w+6&&left+w+6>rect.x&&up<rect.y+rect.h+3&&up+h+3>rect.y))continue;
        x=left;y=up;break;
      }
      placed.push({x,y,w,h});
      top=Math.min(top,y);bottom=Math.max(bottom,y+h);
    });
    field.style.height=(bottom-top+24)+"px";
    placed.forEach(({x,y},i)=>{nodes[i].style.left=x+"px";nodes[i].style.top=(y-top+12)+"px"});
  }
}
customElements.define("meeting-map",MeetingMap);
