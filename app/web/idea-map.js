/* 将关系图放在二维平面上。相连节点互相靠近，再落到错列网格避免标签遮挡。 */
const ideaMap = {sid:"", key:null, points:new Map(), width:1, height:1, x:0, y:0, z:1, auto:true};
const mapBoard = $("#diBoard");
function layoutIdeas(graph) {
  const signature = JSON.stringify([graph.ideas.map(n => n.id),graph.links.map(e => [e.source,e.target])]);
  if (ideaMap.sid === B.sid && ideaMap.key === signature) return;
  ideaMap.auto = true;
  ideaMap.sid = B.sid;
  ideaMap.key = signature;
  const points = new Map(graph.ideas.map((n,i) => {
    const radius = Math.sqrt(i) * 1.15, angle = i * 2.4;
    return [n.id,{x:radius*Math.cos(angle),y:radius*Math.sin(angle)}];
  }));
  const nodes = [...points.values()];
  if (nodes.length < 180) {
    for (let iter = 0; iter < 40; iter++) {
      for (const edge of graph.links) {
        const a = points.get(edge.source), b = points.get(edge.target);
        if (!a || !b) continue;
        const dx = (b.x-a.x)*.045, dy = (b.y-a.y)*.045;
        a.x += dx; a.y += dy; b.x -= dx; b.y -= dy;
      }
      for (let i=0; i<nodes.length; i++) for (let j=0; j<i; j++) {
        const a=nodes[i], b=nodes[j], dx=a.x-b.x, dy=a.y-b.y;
        const dist=Math.max(.001, Math.hypot(dx,dy)), push=Math.max(0,2-dist)*.18/dist;
        a.x+=dx*push; a.y+=dy*push; b.x-=dx*push; b.y-=dy*push;
      }
    }
  }
  const occupied = new Set();
  for (const p of nodes) {
    let col = Math.round(p.x), row = Math.round(p.y);
    while (occupied.has(`${col},${row}`)) col++;
    occupied.add(`${col},${row}`);
    p.x = col*204 + (Math.abs(row)%2)*60; p.y = row*108;
  }
  const left = nodes.reduce((v,p)=>Math.min(v,p.x),0), top = nodes.reduce((v,p)=>Math.min(v,p.y),0);
  let w=0, h=0;
  for (const p of nodes) {
    p.x+=112-left; p.y+=60-top;
    w=Math.max(w,p.x+112); h=Math.max(h,p.y+60);
  }
  Object.assign(ideaMap,{points,width:Math.max(w,1),height:Math.max(h,1)});
}
const diMeasure = document.createElement("canvas").getContext("2d");
function wrapIdeaText(text, width, font) {
  diMeasure.font = font;
  const rows = [];
  for (const paragraph of String(text || "").split("\n")) {
    let row="";
    for (const ch of paragraph) {
      if (row && diMeasure.measureText(row + ch).width > width) { rows.push(row); row=""; }
      row+=ch;
    }
    rows.push(row);
  }
  return rows;
}
function mapMarkup(graph, exporting=false) {
  const selected = exporting ? "" : di.selected;
  const neighbors = new Set();
  const marker = exporting ? "diArrowExport" : "diArrow";
  const edges = graph.links.map(e => {
    const a=ideaMap.points.get(e.source), b=ideaMap.points.get(e.target);
    if (!a || !b) return "";
    const active = selected === e.source || selected === e.target;
    if (active) neighbors.add(e.source === selected ? e.target : e.source);
    const dx=b.x-a.x, dy=b.y-a.y;
    const inset=Math.min(82/(Math.abs(dx)||.001),31/(Math.abs(dy)||.001));
    const color = css(active ? "--mint" : e.kind==="before" ? "--amber" : "--fg3");
    return `<path class="di-edge ${e.kind === "before" ? "before" : ""}" stroke="${color}" stroke-width="${active ? 3 : 2}" fill="none" d="M${a.x+dx*inset},${a.y+dy*inset} L${b.x-dx*inset},${b.y-dy*inset}" ${e.kind==="before" ? `stroke-dasharray="6 3" marker-end="url(#${marker})"` : ""}><title>${esc(e.note)}</title></path>`;
  }).join("");
  const nodes = graph.ideas.map(n => {
    const p=ideaMap.points.get(n.id);
    const rows=wrapIdeaText(n.label,140,"500 13px sans-serif");
    const theme=wrapIdeaText(n.theme || "点子",138,"10px sans-serif");
    const stroke=css(n.id===selected ? "--mint" : neighbors.has(n.id) ? "--fg3" : "--line2");
    return `<g class="di-vertex" ${exporting ? "" : `role="button" tabindex="0" aria-label="${esc(n.label)}" data-di-focus="${esc(n.id)}" aria-pressed="${n.id===selected}"`} transform="translate(${p.x-82} ${p.y-31})"><title>${esc(n.label)}</title>
      <rect width="164" height="62" rx="8" stroke="${stroke}" stroke-width="${n.id===selected ? 2 : 1}" fill="${css("--panel2")}"/>
      <text x="10" y="16" font-size="10" fill="${css("--fg2")}">${esc(theme[0])}${theme.length>1 ? "…" : ""}</text>
      <text x="10" y="35" font-size="13" font-weight="500" fill="${css("--fg")}">${esc(rows[0])}<tspan x="10" dy="17">${esc(rows[1]||"")}${rows.length>2 ? "…" : ""}</tspan></text></g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ideaMap.width}" height="${ideaMap.height}" font-family="sans-serif"><defs><marker id="${marker}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8z" fill="${css("--amber")}"/></marker></defs>${edges}${nodes}</svg>`;
}
function applyMapView() {
  const stage = $("#diStage");
  if (!stage) return;
  stage.style.transform = `translate(${ideaMap.x}px,${ideaMap.y}px) scale(${ideaMap.z})`;
  $("#diZoom").textContent = Math.round(ideaMap.z*100)+"%";
}
function fitIdeaMap() {
  if (!mapBoard.clientWidth || !mapBoard.clientHeight) return;
  ideaMap.auto=true;
  ideaMap.z=Math.min(1.15,mapBoard.clientWidth/ideaMap.width,mapBoard.clientHeight/ideaMap.height);
  ideaMap.x=(mapBoard.clientWidth-ideaMap.width*ideaMap.z)/2;
  ideaMap.y=(mapBoard.clientHeight-ideaMap.height*ideaMap.z)/2;
  applyMapView();
}
function centerIdea(id) {
  const p = ideaMap.points.get(id);
  if (!p) return;
  ideaMap.auto=false;
  ideaMap.z=Math.max(.8,ideaMap.z);
  ideaMap.x=mapBoard.clientWidth/2-p.x*ideaMap.z;
  ideaMap.y=mapBoard.clientHeight/2-p.y*ideaMap.z;
  applyMapView();
}
function zoomIdeaMap(f, x=mapBoard.clientWidth/2, y=mapBoard.clientHeight/2) {
  const old=ideaMap.z, z=Math.max(.04,Math.min(3,old*f));
  ideaMap.auto=false; ideaMap.z=z;
  ideaMap.x=x-(x-ideaMap.x)*z/old; ideaMap.y=y-(y-ideaMap.y)*z/old;
  applyMapView();
}
function drawIdeaMap(graph) {
  layoutIdeas(graph);
  if (!graph.ideas.length) {
    mapBoard.innerHTML='<p class="di-empty">添加点子，或输入方向开始发散。</p>';
    $("#diZoom").textContent="—";
    return;
  }
  mapBoard.innerHTML = `<div id="diStage" class="di-stage">${mapMarkup(graph)}</div>`;
  if (ideaMap.auto) fitIdeaMap(); else applyMapView();
}
mapBoard.addEventListener("wheel", e => {
  e.preventDefault();
  const r=mapBoard.getBoundingClientRect();
  zoomIdeaMap(e.deltaY<0 ? 1.12 : 1/1.12,e.clientX-r.left,e.clientY-r.top);
}, {passive:false});
let mapPan;
mapBoard.onpointerdown = e => {
  if (e.button!==0 || e.target.closest("[data-di-focus]")) return;
  mapPan={x:e.clientX-ideaMap.x,y:e.clientY-ideaMap.y};
  mapBoard.setPointerCapture(e.pointerId);
};
mapBoard.onpointermove = e => {
  if (!mapPan || !mapBoard.hasPointerCapture(e.pointerId)) return;
  ideaMap.auto=false; ideaMap.x=e.clientX-mapPan.x; ideaMap.y=e.clientY-mapPan.y;
  applyMapView();
};
mapBoard.onlostpointercapture = () => {mapPan=null;};
mapBoard.onkeydown = e => {
  const node=e.target.closest("[data-di-focus]");
  if (node && (e.key==="Enter" || e.key===" ")) {
    e.preventDefault();node.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  }
};
new ResizeObserver(() => {if(ideaMap.auto) fitIdeaMap();}).observe(mapBoard);
