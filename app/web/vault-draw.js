/* Local read-only Excalidraw preview, including Obsidian's compressed Markdown. */
window.VaultDraw = (() => {
/* lz-string 1.5.0 - https://github.com/pieroxy/lz-string
MIT License

Copyright (c) 2013 pieroxy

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
var LZString=function(){var r=String.fromCharCode,o="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=",n="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$",e={};function t(r,o){if(!e[r]){e[r]={};for(var n=0;n<r.length;n++)e[r][r.charAt(n)]=n}return e[r][o]}var i={compressToBase64:function(r){if(null==r)return"";var n=i._compress(r,6,function(r){return o.charAt(r)});switch(n.length%4){default:case 0:return n;case 1:return n+"===";case 2:return n+"==";case 3:return n+"="}},decompressFromBase64:function(r){return null==r?"":""==r?null:i._decompress(r.length,32,function(n){return t(o,r.charAt(n))})},compressToUTF16:function(o){return null==o?"":i._compress(o,15,function(o){return r(o+32)})+" "},decompressFromUTF16:function(r){return null==r?"":""==r?null:i._decompress(r.length,16384,function(o){return r.charCodeAt(o)-32})},compressToUint8Array:function(r){for(var o=i.compress(r),n=new Uint8Array(2*o.length),e=0,t=o.length;e<t;e++){var s=o.charCodeAt(e);n[2*e]=s>>>8,n[2*e+1]=s%256}return n},decompressFromUint8Array:function(o){if(null==o)return i.decompress(o);for(var n=new Array(o.length/2),e=0,t=n.length;e<t;e++)n[e]=256*o[2*e]+o[2*e+1];var s=[];return n.forEach(function(o){s.push(r(o))}),i.decompress(s.join(""))},compressToEncodedURIComponent:function(r){return null==r?"":i._compress(r,6,function(r){return n.charAt(r)})},decompressFromEncodedURIComponent:function(r){return null==r?"":""==r?null:(r=r.replace(/ /g,"+"),i._decompress(r.length,32,function(o){return t(n,r.charAt(o))}))},compress:function(o){return i._compress(o,16,function(o){return r(o)})},_compress:function(r,o,n){if(null==r)return"";var e,t,i,s={},u={},a="",p="",c="",l=2,f=3,h=2,d=[],m=0,v=0;for(i=0;i<r.length;i+=1)if(a=r.charAt(i),Object.prototype.hasOwnProperty.call(s,a)||(s[a]=f++,u[a]=!0),p=c+a,Object.prototype.hasOwnProperty.call(s,p))c=p;else{if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++),s[p]=f++,c=String(a)}if(""!==c){if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++)}for(t=2,e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;for(;;){if(m<<=1,v==o-1){d.push(n(m));break}v++}return d.join("")},decompress:function(r){return null==r?"":""==r?null:i._decompress(r.length,32768,function(o){return r.charCodeAt(o)})},_decompress:function(o,n,e){var t,i,s,u,a,p,c,l=[],f=4,h=4,d=3,m="",v=[],g={val:e(0),position:n,index:1};for(t=0;t<3;t+=1)l[t]=t;for(s=0,a=Math.pow(2,2),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 2:return""}for(l[3]=c,i=c,v.push(c);;){if(g.index>o)return"";for(s=0,a=Math.pow(2,d),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(c=s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 2:return v.join("")}if(0==f&&(f=Math.pow(2,d),d++),l[c])m=l[c];else{if(c!==h)return null;m=i+i.charAt(0)}v.push(m),l[h++]=i+m.charAt(0),i=m,0==--f&&(f=Math.pow(2,d),d++)}}};return i}();
  // Lucide icons, ISC and MIT notices in reader.js.
  const icons={
  "SquareDashedMousePointer": "<path d=\"M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z\"/><path d=\"M5 3a2 2 0 0 0-2 2\"/><path d=\"M19 3a2 2 0 0 1 2 2\"/><path d=\"M5 21a2 2 0 0 1-2-2\"/><path d=\"M9 3h1\"/><path d=\"M9 21h2\"/><path d=\"M14 3h1\"/><path d=\"M3 9v1\"/><path d=\"M21 9v2\"/><path d=\"M3 14v1\"/>",
  "Hand": "<path d=\"M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2\"/><path d=\"M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2\"/><path d=\"M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8\"/><path d=\"M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15\"/>",
  "Minus": "<path d=\"M5 12h14\"/>",
  "Plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
  "Maximize": "<path d=\"M8 3H5a2 2 0 0 0-2 2v3\"/><path d=\"M21 8V5a2 2 0 0 0-2-2h-3\"/><path d=\"M3 16v3a2 2 0 0 0 2 2h3\"/><path d=\"M16 21h3a2 2 0 0 0 2-2v-3\"/>",
  "X": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>"
};
  const numeric=(v,d=0)=>Number.isFinite(v)?v:d;
  const color=(s,d)=>typeof s==="string"&&CSS.supports("color",s)?s:d;
  const names={rectangle:"矩形",ellipse:"椭圆",diamond:"菱形",image:"图片",frame:"画框",freedraw:"手绘线",line:"连线",arrow:"箭头"};
  const linear=e=>["arrow","line","freedraw"].includes(e.type);
  function parse(source){
    source=source.trim();
    if(source.startsWith("{"))return JSON.parse(source);
    for(const [,type,body] of source.matchAll(/^`{3}(compressed-json|json)[ \t]*\r?\n([\s\S]*?)^`{3}/gmi)){
      const json=type.toLowerCase()==="json"?body:LZString.decompressFromBase64(body.replace(/\s/g,""));
      const doc=JSON.parse(json);
      if(Array.isArray(doc?.elements))return doc;
    }
    throw Error("missing drawing");
  }
  function svg(parent,tag,attrs={},text){
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [name,value] of Object.entries(attrs))el.setAttribute(name,value);
    if(text!=null)el.textContent=text;
    parent.append(el);return el;
  }
  function draw(layer,e,files){
    const {x,y,width:w,height:h}=e,stroke=color(e.strokeColor,"#222");
    const weight=numeric(e.strokeWidth,1.5);
    const group=svg(layer,"g",{
      transform:"translate("+x+" "+y+") rotate("+numeric(e.angle)*180/Math.PI+" "+w/2+" "+h/2+")",
      opacity:numeric(e.opacity,100)/100,stroke,fill:color(e.backgroundColor,"transparent"),
      "stroke-width":weight,"stroke-linecap":"round","stroke-linejoin":"round","data-vd":e.id
    });
    if(e.strokeStyle==="dashed"||e.strokeStyle==="dotted")group.setAttribute("stroke-dasharray",e.strokeStyle==="dotted"?"1 5":"8 6");
    if(linear(e)){
      const pts=e.points?.length?e.points:[[0,0],[w,h]];
      const points=pts.map(([x,y])=>numeric(x)+","+numeric(y)).join(" ");
      svg(group,"polyline",{points,stroke:"transparent","stroke-width":Math.max(12,weight),fill:"none"});
      svg(group,"polyline",{points,fill:"none"});
      const head=(a,b,style)=>{
        if(!style||!b)return;
        const angle=Math.atan2(a[1]-b[1],a[0]-b[0])*180/Math.PI;
        const g=svg(group,"g",{transform:"translate("+a[0]+" "+a[1]+") rotate("+angle+")","stroke-dasharray":"none"});
        if(style==="dot"||style==="circle")svg(g,"circle",{r:4,fill:stroke});
        else svg(g,"path",{d:"M-12 -6 L0 0 L-12 6",fill:style==="triangle"?stroke:"none"});
      };
      head(pts[0],pts[1],e.startArrowhead);
      head(pts.at(-1),pts.at(-2),e.endArrowhead===undefined&&e.type==="arrow"?"arrow":e.endArrowhead);
    }else if(e.type==="text"){
      const font=numeric(e.fontSize,20), align=e.textAlign;
      svg(group,"rect",{width:w,height:h,fill:"transparent",stroke:"none"});
      const x=align==="center"?w/2:align==="right"?w:0;
      const text=svg(group,"text",{x,fill:stroke,stroke:"none","font-size":font,"text-anchor":align==="center"?"middle":align==="right"?"end":"start"});
      String(e.text||e.originalText||"").split("\n").forEach((line,i)=>svg(text,"tspan",{x,y:font*(1+i*numeric(e.lineHeight,1.25))},line));
    }else if(e.type==="ellipse")svg(group,"ellipse",{cx:w/2,cy:h/2,rx:w/2,ry:h/2});
    else if(e.type==="diamond")svg(group,"polygon",{points:[w/2,0,w,h/2,w/2,h,0,h/2].join(" ")});
    else{
      const src=files?.[e.fileId]?.dataURL;
      if(e.type==="image"&&/^data:image\/(png|jpeg|webp|gif);base64,/i.test(src))svg(group,"image",{href:src,width:w,height:h});
      else{
        svg(group,"rect",{width:w,height:h,rx:e.roundness?Math.min(w/5,h/5,16):0,"pointer-events":e.type==="frame"?"stroke":"all"});
        if(e.name||e.type==="image")svg(group,"text",{x:5,y:18,fill:stroke,stroke:"none","font-size":14},e.name||"图片");
      }
    }
    return group;
  }
  function render(container,content,onSelection){
    onSelection("");
    const root=document.createElement("div");root.className="vd-root";
    container.replaceChildren(root);
    let doc,elements;
    try{
      doc=parse(content);
      elements=doc.elements.filter(e=>!e.isDeleted&&e.id&&Number.isFinite(e.x)&&Number.isFinite(e.y));
    }catch{
      root.textContent="未能解析 Excalidraw 图稿，请检查文件是否完整。";return;
    }
    if(!elements.length){root.textContent="图稿为空";return}
    const toolbar=document.createElement("div");
    toolbar.className="vd-tools";root.append(toolbar);
    function tool(name,label){
      const b=document.createElement("button");
      b.type="button";b.title=label;b.className="btn gh sm";b.setAttribute("aria-label",label);
      b.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">'+icons[name]+'</svg>';
      toolbar.append(b);return b;
    }
    const select=tool("SquareDashedMousePointer","框选"),pan=tool("Hand","拖动画布");
    const status=document.createElement("span");toolbar.append(status);
    const clear=tool("X","清空选择"),minus=tool("Minus","缩小");
    const percent=document.createElement("output");toolbar.append(percent);
    const plus=tool("Plus","放大"),fit=tool("Maximize","适应窗口");
    const stage=svg(root,"svg",{class:"vd-stage",tabindex:0,"aria-label":"Excalidraw 图稿"});
    stage.style.backgroundColor=color(doc.appState?.viewBackgroundColor,"white");
    const layer=svg(stage,"g");
    const groups=new Map(),index=new Map(),bound=new Map();
    for(const e of elements){
      groups.set(e.id,draw(layer,e,doc.files));
      index.set(e.id,e);
      if(e.type==="text"&&e.containerId)bound.set(e.containerId,e.id);
      for(const b of e.boundElements||[])if(b.type==="text")bound.set(e.id,b.id);
    }
    const bounds=layer.getBBox();
    const overlay=svg(layer,"g",{class:"vd-selection","pointer-events":"none"});
    const marquee=svg(stage,"rect",{class:"vd-marquee",visibility:"hidden"});
    let dx=0,dy=0,scale=1,auto=true,moving=false,drag=null,chosen=new Set();
    function transform(){
      layer.setAttribute("transform","translate("+dx+" "+dy+") scale("+scale+")");
      percent.textContent=Math.round(scale*100)+"%";
    }
    fit.onclick=()=>{
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w||!h)return;
      auto=true;
      scale=Math.min(2,Math.max(1,w-42)/Math.max(1,bounds.width),Math.max(1,h-42)/Math.max(1,bounds.height));
      dx=w/2-scale*(bounds.x+bounds.width/2);dy=h/2-scale*(bounds.y+bounds.height/2);
      transform();
    };
    const observer=new ResizeObserver(()=>{
      if(!root.isConnected)observer.disconnect();
      else if(auto)fit.onclick();
    });
    observer.observe(stage);fit.onclick();
    function zoom(f,x=stage.clientWidth/2,y=stage.clientHeight/2){
      const k=Math.min(12,Math.max(.001,scale*f))/scale;
      dx=x-(x-dx)*k;dy=y-(y-dy)*k;scale*=k;auto=false;transform();
    }
    minus.onclick=()=>zoom(.8);plus.onclick=()=>zoom(1.25);
    stage.addEventListener("wheel",e=>{
      e.preventDefault();
      const r=stage.getBoundingClientRect();
      zoom(e.deltaY>0?.88:1/.88,e.clientX-r.left,e.clientY-r.top);
    },{passive:false});
    function mode(hand){
      moving=hand;
      stage.classList.toggle("vd-pan",hand);
      pan.setAttribute("aria-pressed",hand);select.setAttribute("aria-pressed",!hand);
    }
    select.onclick=()=>mode(false);pan.onclick=()=>mode(true);mode(false);
    // Bound text belongs to its container. A selected endpoint alone does not
    // silently include a whole neighboring branch in the discussion.
    const owner=id=>index.has(index.get(id)?.containerId)?index.get(id).containerId:id;
    const label=e=>{
      if(!e)return "";
      const t=index.get(bound.get(e.id))||e;
      return String(t.rawText||t.originalText||t.text||e.name||e.link||"").trim();
    };
    function update(ids,clicked){
      chosen=new Set([...ids].map(owner));
      overlay.replaceChildren();
      const lines=[],relations=[];
      for(const e of elements){
        if(!chosen.has(e.id))continue;
        const g=groups.get(e.id),box=g.getBBox();
        svg(overlay,"rect",{x:box.x-3,y:box.y-3,width:box.width+6,height:box.height+6,transform:g.getAttribute("transform")});
        if(e.type!=="arrow"&&e.type!=="line")lines.push(label(e)||names[e.type]||e.type);
      }
      for(const e of elements){
        if(e.type!=="arrow"&&e.type!=="line")continue;
        const start=owner(e.startBinding?.elementId),end=owner(e.endBinding?.elementId);
        if(!chosen.has(e.id))continue;
        const from=index.get(start),to=index.get(end);
        const left=e.startArrowhead, right=e.endArrowhead===undefined?e.type==="arrow":e.endArrowhead;
        const dir=left?(right?" ↔ ":" ← "):(right?" → ":" — ");
        const describe=node=>node&&!chosen.has(node.id)&&e.id!==clicked?"未选节点":label(node)||names[node?.type]||"未绑定";
        if(!from&&!to)relations.push(label(e)||names[e.type]);
        else relations.push(describe(from)+dir+describe(to)+(label(e)?"："+label(e):""));
      }
      status.textContent=chosen.size?"已选 "+chosen.size:"";
      clear.disabled=!chosen.size;
      onSelection([...new Set([...lines,...relations])].join("\n"));
    }
    clear.disabled=true;root.clearSelection=clear.onclick=()=>update([]);
    stage.onkeydown=e=>{if(e.key==="Escape")update([])};
    stage.onpointerdown=e=>{
      if(!e.isPrimary||e.button>1)return;
      stage.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx,dy,pan:moving||e.button===1,
        add:e.shiftKey||e.ctrlKey||e.metaKey,target:e.target.closest("[data-vd]")?.dataset.vd};
    };
    stage.onpointermove=e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const x=e.clientX-drag.x,y=e.clientY-drag.y;
      if(drag.pan){
        dx=drag.dx+x;dy=drag.dy+y;auto=false;transform();return;
      }
      const r=stage.getBoundingClientRect();
      marquee.setAttribute("visibility","visible");
      marquee.setAttribute("x",Math.min(drag.x,e.clientX)-r.left);
      marquee.setAttribute("y",Math.min(drag.y,e.clientY)-r.top);
      marquee.setAttribute("width",Math.abs(x));marquee.setAttribute("height",Math.abs(y));
    };
    stage.onpointercancel=()=>{drag=null;marquee.setAttribute("visibility","hidden")};
    stage.onpointerup=e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const d=drag;stage.onpointercancel();
      if(d.pan)return;
      const ids=d.add?new Set(chosen):new Set();
      const click=Math.hypot(d.x-e.clientX,d.y-e.clientY)<4;
      if(click){
        if(d.target){
          const id=owner(d.target);
          if(ids.has(id))ids.delete(id);else ids.add(id);
        }
      }else{
        const left=Math.min(d.x,e.clientX),right=Math.max(d.x,e.clientX);
        const top=Math.min(d.y,e.clientY),bottom=Math.max(d.y,e.clientY);
        for(const [id,g] of groups){
          const r=g.getBoundingClientRect();
          if(r.left>=left-1&&r.right<=right+1&&r.top>=top-1&&r.bottom<=bottom+1)ids.add(id);
        }
      }
      update(ids,click?owner(d.target):null);
    };
  }
  return {render};
})();
