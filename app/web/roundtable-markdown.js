/* Emit only known formatting tags. Every visible run retains its UTF-16 position in the original message. */
function roundtableMarkdown(raw, marks = []) {
  const valid = marks.filter(m => !m.detached && raw.slice(m.start,m.end) === m.quote);
  function leaf(start, end) {
    if (start >= end) return "";
    const edges = new Set([start,end]);
    for (const m of valid) {
      if (m.start > start && m.start < end) edges.add(m.start);
      if (m.end > start && m.end < end) edges.add(m.end);
    }
    const points = [...edges].sort((a,b) => a-b);
    return points.slice(1).map((b,i) => {
      const a = points[i], mark = valid.filter(m => a >= m.start && b <= m.end).at(-1);
      const tag = mark ? "mark" : "span";
      const kind = mark ? ' data-kind="'+esc(mark.kind)+'"' : "";
      return `<${tag} data-raw-start="${a}"${kind}>${esc(raw.slice(a,b))}</${tag}>`;
    }).join("");
  }
  // Lexer tokens inside a block quote, list item, or table may have stripped prefixes.
  // Track the remaining characters through those transformations instead of counting rendered DOM text.
  function reader(text, offsets) {
    let pos = 0;
    return function take(piece) {
      const direct = text.indexOf(piece,pos);
      if (direct >= 0) {
        pos = direct + piece.length;
        return offsets.slice(direct,pos);
      }
      const selected = [];
      for (let i = 0; i < piece.length; i++) {
        const at = text.indexOf(piece[i],pos);
        if (at < 0) throw new Error("unmapped markdown");
        pos = at + 1; selected.push(offsets[at]);
      }
      return selected;
    };
  }
  function runs(offsets) {
    let out = "", begin = 0;
    for (let i=1; i<=offsets.length; i++) {
      if (i === offsets.length || offsets[i] !== offsets[i-1]+1) {
        out += leaf(offsets[begin],offsets[i-1]+1); begin = i;
      }
    }
    return out;
  }
  const wrap = (tag, value) => "<"+tag+">"+value+"</"+tag+">";
  function renderTokens(tokens, text, map) {
    const take = reader(text,map);
    return tokens.map(t => {
      const token = t.raw, positions = take(token);
      const rendered = () => {
        let skip = 0;
        if (t.type === "heading") skip = token.match(/^ {0,3}#{1,6}[ \t]+/)?.[0].length || 0;
        if (["strong","del"].includes(t.type)) skip = 2;
        if (t.type === "em" || t.type === "escape") skip = 1;
        if (t.type === "link" || t.type === "image") skip = token.startsWith("![") ? 2 : /^[<[]/.test(token) ? 1 : 0;
        if (t.type === "list_item") skip = token.match(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/)?.[0].length || 0;
        if (t.type === "code") skip = token.match(/^ {0,3}(?:\x60{3,}|~{3,})[^\n]*\n/)?.[0].length || 0;
        const content = t.text ?? token;
        const inner = reader(token.slice(skip),positions.slice(skip))(content);
        return t.tokens ? renderTokens(t.tokens,content,inner) : runs(inner);
      };
      switch (t.type) {
        case "space": case "def": return "";
        case "hr": return "<hr>";
        case "br": return "<br>";
        case "heading": return wrap("h"+Math.min(6,Math.max(1,t.depth)),rendered());
        case "paragraph": return wrap("p",rendered());
        case "list": {
          const items = renderTokens(t.items,token,positions);
          return t.ordered ? `<ol start="${Number(t.start)}">${items}</ol>` : wrap("ul",items);
        }
        case "list_item": return t.task ? `<li data-checked="${!!t.checked}">${rendered()}</li>` : wrap("li",rendered());
        case "strong": case "em": case "del": case "blockquote": return wrap(t.type,rendered());
        case "code": return wrap("pre",wrap("code",rendered()));
        case "codespan": {
          const fence = token.match(/^\x60+/)[0].length;
          const content = token.slice(fence,-fence).replace(/\n/g," ");
          const start = fence + (content.startsWith(" ") && content.endsWith(" ") && content.trim() ? 1 : 0);
          return wrap("code",runs(positions.slice(start,start+t.text.length)));
        }
        case "table": {
          const lines = token.split("\n");
          let pos = 0;
          function row(cells,line,tag) {
            const next = reader(line,positions.slice(pos,pos+line.length));
            pos += line.length+1;
            return wrap("tr",cells.map(c=>wrap(tag,renderTokens(c.tokens,c.text,next(c.text)))).join(""));
          }
          const header = row(t.header,lines[0],"th");
          pos += lines[1].length+1;
          return "<div class='rt-table'>"+wrap("table",wrap("thead",header)+wrap("tbody",t.rows.map((cells,i)=>row(cells,lines[i+2],"td")).join("")))+"</div>";
        }
        case "html": return runs(positions);
        case "escape": case "text": case "image": case "link": return rendered();
        default: return runs(positions);
      }
    }).join("");
  }
  try {
    const text = raw.replace(/\r\n?/g,"\n");
    const offsets = [];
    for (let i=0; i<raw.length; i++) {
      if (raw[i]==="\r" && raw[i+1]==="\n") continue;
      offsets.push(i);
    }
    return renderTokens(marked.lexer(text,{gfm:true}),text,offsets);
  } catch {
    return wrap("p",leaf(0,raw.length));
  }
}
