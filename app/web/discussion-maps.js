/* 观点和引用来自原讨论；自定义文字和连线只覆盖地图，不改写原话。 */
window.DiscussionMaps = (() => {
  // Lucide, ISC / MIT; full notices in reader.js.
  const icons = {
  "Plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
  "Search": "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
  "MessagesSquare": "<path d=\"M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z\"/><path d=\"M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1\"/>",
  "Link2": "<path d=\"M9 17H7A5 5 0 0 1 7 7h2\"/><path d=\"M15 7h2a5 5 0 1 1 0 10h-2\"/><line x1=\"8\" x2=\"16\" y1=\"12\" y2=\"12\"/>",
  "Quote": "<path d=\"M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/><path d=\"M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/>",
  "Pencil": "<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/><path d=\"m15 5 4 4\"/>",
  "Trash2": "<path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>",
  "Compass": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z\"/>",
  "X": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>"
};
  const kinds = ["换个视角","反驳","假设","验证","线索","行动"];
  const relations = ["因果","矛盾","依赖","互补"];
  const colors = {反驳:"red",矛盾:"red",假设:"violet",依赖:"violet",行动:"amber",验证:"blue",互补:"blue"};
  const short = (s,n=36) => s.length>n ? s.slice(0,n)+"…" : s;
  const option = (value,label,selected) => '<option value="'+esc(value)+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>';
  function tool(action,icon,title,label="",id=""){
    return '<button type="button" class="btn sm '+(label?'sec':'gh')+'" data-action="'+action+'" data-point="'+esc(id)+'" title="'+title+'" aria-label="'+title+'">'+
      '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">'+icons[icon]+'</svg>'+label+'</button>';
  }
  const sessions = new Map();
  function render(container,view,ctx,force=false) {
    const key = "discussion-map:"+ctx.id;
    const active=container.firstElementChild;
    const same=active?.mapContext?.id===ctx.id && active?.mapView===view;
    const signature=JSON.stringify([ctx.title,ctx.points]);
    // Polling may deliver a new answer while a map edit is in progress.
    if(!force && same){
      active.mapContext=ctx;
      if(signature===active.mapSignature||$("dialog[open]",active))return;
    }
    if(!sessions.has(key)){
      let saved;
      try {saved=JSON.parse(localStorage.getItem(key))} catch {}
      sessions.set(key,{focus:"",page:0,selected:0,leaf:"",draft:"",kind:kinds[0],data:saved||{notes:[],edits:{},links:[]}});
    }
    const state=sessions.get(key), data=state.data;
    const root={id:"",text:ctx.title||"本次讨论",kind:"核心问题",role:""};
    const points=new Map([[root.id,root]]);
    for(const p of [...ctx.points,...data.notes]) {
      if(!p.id) continue;
      points.set(p.id,{...p,...data.edits[p.id]});
    }
    const list=[...points.values()].slice(1);
    for(const p of list) if(!points.has(p.parent))p.parent="";
    function trail(p){
      const chain=[],seen=new Set();
      while(p && !seen.has(p)){
        seen.add(p); chain.push(p); p=points.get(p.parent);
      }
      return chain.reverse();
    }
    const children=new Map(), edges=[];
    for(const p of list){
      if(!children.has(p.parent)) children.set(p.parent,[]);
      children.get(p.parent).push(p);
      for(const id of new Set(p.refs||[])){
        if(id && points.has(id) && id!==p.parent && id!==p.id)
          edges.push({a:p.id,b:id,kind:"引用",reason:(p.role||"这条发言")+"引用了另一条讨论原话。"});
      }
    }
    edges.push(...data.links.filter(e=>points.has(e.a)&&points.has(e.b)));
    const focus=points.get(state.focus)||root;
    const kids=children.get(focus.id)||[];
    const nearby=edges.filter(e=>e.a===focus.id||e.b===focus.id);
    const map=view==="思维地图", chain=view==="推理链";
    const surface=document.createElement("div");
    surface.className="dm-view";
    surface.mapContext=ctx;
    surface.mapSignature=signature;
    surface.mapView=view;
    const picker=(p,chosen)=>option(p.id,(p.role?p.role+" · ":"")+short(p.text,60),chosen===p.id);
    const kindOptions=kind=>[...new Set([kind,...kinds])].map(k=>option(k,k,k===kind)).join("");
    function label(p){
      return '<small style="color:var(--'+(colors[p.kind]||"mint")+')">'+esc([p.kind,p.role].filter(Boolean).join(" · "))+'</small>';
    }
    function actions(p){
      return '<div class="dm-row">'+
        (p===root && !list.length ? "" : tool("deepen","MessagesSquare","从这里深聊","深聊",p.id))+
        (p.id&&!p.manual?tool("jump","Quote","回到原话","原话",p.id):"")+
        (p.id?tool("pin","Plus","放回画布","放回画布",p.id)+tool("edit","Pencil","编辑观点","",p.id):"")+
        (p.manual&&!children.has(p.id)?tool("remove","Trash2","删除补充点","",p.id):"")+'</div>';
    }
    function summary(p){
      return '<div class="dm-summary">'+label(p)+'<div class="dm-text sel">'+esc(p.text)+'</div>'+actions(p)+'</div>';
    }
    function node(p,styles=""){
      const count=children.get(p.id)?.length;
      return '<button class="dm-node" data-action="'+(map&&p===focus?"deepen":"focus")+'" data-point="'+esc(p.id)+'" title="'+esc(p.text)+'" style="'+styles+'">'+label(p)+
        '<span>'+esc(p.text)+'</span>'+(count?'<small>'+count+' 条延伸</small>':'')+'</button>';
    }
    function tree(){
      const branches=kids.map(p=>'<div class="dm-twig">'+node(p)+tool("deepen","MessagesSquare","从这里深聊","",p.id)+'</div>').join("");
      return '<div class="dm-tree">'+summary(focus)+(branches?'<div class="dm-twigs">'+branches+'</div>':"")+'</div>';
    }
    function reasoning(){
      const leaves=list.filter(p=>!children.has(p.id));
      let path=trail(points.get(state.leaf));
      if(!path.includes(focus)||!path.length||children.has(state.leaf)){
        const target=leaves.find(p=>trail(p).includes(focus))||focus;
        path=trail(target); state.leaf=target.id;
      }
      return (leaves.length?'<label class="dm-row">追到<select class="inp" aria-label="推理终点" data-field="leaf">'+leaves.map(p=>picker(p,state.leaf)).join("")+'</select></label>':"")+
        '<div class="dm-trail">'+path.map(p=>'<div class="dm-step">'+(focus===p?summary(p):node(p))+'</div>').join("")+'</div>';
    }
    function atlas(){
      if(!list.length) return summary(root);
      const related=nearby.map(e=>points.get(e.a===focus.id?e.b:e.a));
      const around=[...new Set([...kids,...related])];
      const pages=Math.max(1,Math.ceil(around.length/6));
      const page=state.page=Math.min(state.page,pages-1);
      const items=around.slice(page*6,page*6+6);
      if(!items.length) return summary(focus);
      const slots=[[0],[0,2],[0,2,4],[1,2,5,4],[0,1,2,4,5],[0,1,2,3,4,5]][items.length-1];
      const positions=[[50,14],[84,30],[84,70],[50,86],[16,70],[16,30]];
      const coords=new Map([[focus.id,[50,50]]]);
      items.forEach((p,i)=>coords.set(p.id,positions[slots[i]]));
      function line(a,b,link){
        const [x,y]=coords.get(a),[u,v]=coords.get(b);
        const opposite=link && x+u===100 && y+v===100;
        const route=opposite?'Q '+(50+y-v)+' '+(50+u-x):'L';
        return '<path fill="none" d="M '+x+' '+y+' '+route+' '+u+' '+v+'" vector-effect="non-scaling-stroke" '+(link?'stroke-dasharray="5 4" stroke="var(--'+(colors[link.kind]||"mint")+')"':'')+'/>';
      }
      const rays=items.filter(p=>p.parent===focus.id).map(p=>line(focus.id,p.id)).join("")+
        edges.filter(e=>coords.has(e.a)&&coords.has(e.b)).map(e=>line(e.a,e.b,e)).join("");
      return (pages>1?'<select class="inp" data-field="page" aria-label="方向分页">'+Array.from({length:pages},(_,i)=>option(i,"第 "+(i+1)+" / "+pages+" 组",page===i)).join("")+'</select>':"")+
        '<div class="dm-atlas'+(items.length<=3?' dm-compact':'')+'"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+rays+'</svg>'+
        [...coords].map(([id,[x,y]])=>node(points.get(id),"left:"+x+"%;top:"+y+"%")).join("")+'</div>'+summary(focus);
    }
    function network(){
      if(!edges.length)return "";
      const e=edges[state.selected]||edges[0];
      const choices=edges.map((link,i)=>option(i,link.kind+" · "+short(points.get(link.a).text,18)+" / "+short(points.get(link.b).text,18),link===e));
      const endpoint=id=>'<button data-action="focus" data-point="'+esc(id)+'">'+esc(short(points.get(id).text))+'</button>';
      return '<div class="dm-network"><div class="dm-row"><b>关联网络</b><select aria-label="关联列表" class="inp" data-field="link">'+choices.join("")+'</select>'+
        tool("explore","MessagesSquare","深聊这条关系","深聊")+(e.manual?tool("unlink","Trash2","删除关联"):"")+'</div>'+
        '<p class="sel"><b>'+esc(e.kind)+(e.manual?" · 手动":" · 原话")+'</b> '+esc(e.reason)+'</p>'+
        '<div class="dm-endpoints">'+endpoint(e.a)+'<span>→</span>'+endpoint(e.b)+'</div></div>';
    }
    const crumbs=trail(focus).slice(1,-1).map(p=>'<button data-action="focus" data-point="'+esc(p.id)+'" title="'+esc(p.text)+'">'+esc(short(p.text,10))+'</button>').join(" / ");
    surface.innerHTML='<div class="dm-main"><div class="dm-row dm-header">'+
      (focus===root?'<b>'+list.length+' 个观点</b>':tool("focus","Compass","返回全局","全局")+'<div class="dm-crumb">'+crumbs+'</div>')+
      '<span>'+edges.length+' 条关联</span>'+tool("find","Search","查找观点")+(list.length>1?tool("link","Link2","手动连接","连接"):"")+'</div>'+
      (chain?reasoning():map?atlas():tree())+
      '<form class="dm-row dm-grow"><select class="inp" aria-label="关系" name="kind">'+kindOptions(state.kind)+'</select>'+
      '<input class="inp" aria-label="添加思路" name="idea" placeholder="沿着这个点，补一条思路…" value="'+esc(state.draft)+'" required>'+
      '<button class="btn sec sm" title="添加思路" aria-label="添加思路"><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">'+icons.Plus+'</svg></button></form>'+
      network()+'</div>';
    const typing=same&&!force&&document.activeElement===$(".dm-grow input",active);
    const cursor=typing?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
    const top=same&&!force?active.scrollTop:0;
    container.replaceChildren(surface);
    surface.scrollTop=top;
    if(typing){
      const input=$(".dm-grow input",surface);
      input.focus({preventScroll:true});input.setSelectionRange(...cursor);
    }
    function redraw(){render(container,view,surface.mapContext,true)}
    function save(){
      try{localStorage.setItem(key,JSON.stringify(data))}
      catch{toast("本地空间不足，地图改动仅在本次打开时有效",true)}
    }
    function select(id){
      state.focus=id;
      state.page=0;
      const index=edges.findIndex(e=>e.a===id||e.b===id);
      if(index>=0)state.selected=index;
      redraw();
      if(chain)$(".dm-step .dm-summary",container)?.scrollIntoView({block:"nearest"});
    }
    function form(title,body,submit){
      const dialog=document.createElement("dialog");
      dialog.className="dm-dialog";
      dialog.innerHTML='<form><div class="dm-row"><b>'+title+'</b>'+tool("close","X","关闭")+'</div>'+body+
        (submit?'<div role="alert"></div><button class="btn pri">保存</button>':"")+'</form>';
      surface.append(dialog);
      dialog.onclose=()=>{
        dialog.remove();
        if(surface.isConnected)render(container,view,surface.mapContext);
      };
      $('[data-action="close"]',dialog).onclick=()=>dialog.close();
      $("form",dialog).onsubmit=e=>{
        e.preventDefault();
        if(!submit)return;
        const values=Object.fromEntries(new FormData(e.target));
        const error=submit(values);
        if(error){$('[role="alert"]',dialog).textContent=error;return}
        dialog.close(); save(); redraw();
      };
      dialog.showModal();
      return dialog;
    }
    function search(){
      const dialog=form("查找观点",'<input class="inp" type="search" autofocus placeholder="搜索全部分支"><div class="dm-results"></div>');
      const field=$("input",dialog);
      field.oninput=()=>{
        const filter=field.value.toLowerCase().trim();
        $(".dm-results",dialog).innerHTML=list.filter(p=>(p.text+" "+p.role).toLowerCase().includes(filter)).map(p=>
          '<button type="button" data-action="focus" data-point="'+esc(p.id)+'">'+label(p)+esc(short(p.text,100))+'</button>').join("")||"没有匹配的观点";
      };
      field.oninput();
    }
    function link(){
      const begin=focus.id||list[0].id, end=list.find(p=>p.id!==begin).id;
      const choose=(name,id)=>'<select name="'+name+'" class="inp">'+list.map(p=>picker(p,id)).join("")+'</select>';
      form("连接思路",'<label>起点'+choose("a",begin)+'</label><label>关联类型<select class="inp" name="kind">'+relations.map(r=>option(r,r)).join("")+
        '</select></label><label>终点'+choose("b",end)+'</label><textarea name="reason" required rows="3" class="inp" placeholder="它们为什么有关？"></textarea>',v=>{
        if(v.a===v.b)return "请选择不同的观点";
        if(!v.reason.trim())return "请写出关联理由";
        data.links.push({...v,manual:true});state.selected=edges.length;
        state.focus=v.a;state.page=0;
      });
    }
    function edit(p){
      form("编辑地图观点",'<select name="kind" aria-label="观点类型" class="inp">'+kindOptions(p.kind||"观点")+'</select>'+
        '<textarea name="text" required autofocus rows="6" class="inp">'+esc(p.text)+'</textarea>',v=>{
        if(!v.text.trim())return "请输入观点";
        data.edits[p.id]={text:v.text.trim(),kind:v.kind};
      });
    }
    const grow=$(".dm-grow",surface);
    grow.idea.oninput=()=>state.draft=grow.idea.value;
    grow.kind.onchange=()=>state.kind=grow.kind.value;
    grow.onsubmit=e=>{
      e.preventDefault();
      const text=grow.idea.value.trim();if(!text)return;
      const id="map:"+crypto.randomUUID();
      data.notes.push({id,text,parent:focus.id,kind:grow.kind.value,role:"我",manual:true,refs:[]});
      state.draft="";save();select(id);
    };
    surface.onchange=e=>{
      const {field}=e.target.dataset,value=e.target.value;
      if(field==="leaf"){state.leaf=value;select(value)}
      if(field==="page"){state.page=+value;redraw()}
      if(field==="link"){
        state.selected=+value;
        state.focus=edges[state.selected].a;state.page=0;
        redraw();$(".dm-network",container).scrollIntoView({block:"nearest"});
      }
    };
    surface.onclick=e=>{
      const b=e.target.closest("[data-action]");if(!b)return;
      const p=points.get(b.dataset.point), edge=edges[state.selected]||edges[0];
      const current=surface.mapContext;
      switch(b.dataset.action){
        case "focus":return select(p.id);
        case "jump":return current.jump(current.points.find(n=>n.id===p.id));
        case "deepen":return current.deepen(p);
        case "pin":return current.pin(p);
        case "edit":return edit(p);
        case "find":return search();
        case "link":return link();
        case "unlink":
          data.links=data.links.filter(e=>e!==edge);state.selected=0;save();return redraw();
        case "remove":
          data.notes=data.notes.filter(n=>n.id!==p.id);
          data.links=data.links.filter(e=>e.a!==p.id&&e.b!==p.id);
          delete data.edits[p.id]; save();return select(p.parent);
        case "explore":
          return current.deepen({id:"map:"+edge.a+":"+edge.b,parent:edge.a,refs:[edge.a,edge.b],kind:"关系",role:"我",
            text:"「"+points.get(edge.a).text+"」和「"+points.get(edge.b).text+"」之间的"+edge.kind+"关系是否成立？"+edge.reason});
      }
    };
  }
  function forget(root,id){
    const key="discussion-map:"+root;
    sessions.delete(key);
    try{
      localStorage.removeItem("discussion-map:"+id);
      if(root===id)return;
      const data=JSON.parse(localStorage.getItem(key));
      if(!data)return;
      const removed=k=>k?.startsWith(id+":");
      for(const k of Object.keys(data.edits))if(removed(k))delete data.edits[k];
      data.links=data.links.filter(e=>!removed(e.a)&&!removed(e.b));
      // Manual additions belong to the shared map, not to the deleted reply.
      for(const n of data.notes)if(removed(n.parent))n.parent="";
      localStorage.setItem(key,JSON.stringify(data));
    }catch{toast("无法更新本机地图缓存",true)}
  }
  return {render,forget,trashIcon:icons.Trash2};
})();
