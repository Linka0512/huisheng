async function openRevisionHistory(d) {
  const path = "/api/meetings/" + encodeURIComponent(d.id) + "/minutes";
  const versions = await api(path + "/history");
  if (S.selected !== d.id || !versions.length) return;
  const dialog = document.createElement("dialog");
  dialog.className = "idea-dialog revisions";
  dialog.innerHTML = '<header><h2>纪要版本</h2><button class="btn gh" aria-label="关闭">关闭</button></header>' +
    '<select class="inp" aria-label="选择历史版本"></select><div class="rev-columns"></div>' +
    '<footer><span role="status"></span><button class="btn pri" data-restore>恢复为新版本</button></footer>';
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  const select = $("select",dialog), restore = $("[data-restore]",dialog);
  $("header button",dialog).onclick = () => dialog.close();
  const label = v => [v.at?.replace("T"," "), v.kind].filter(Boolean).join(" · ");
  versions.forEach((v,i) => select.add(new Option((i ? "" : "当前 · ") + label(v), i)));
  const sections = {title:"标题", headline:"一句话总结", summary:"摘要", category:"分类",tags:"标签",topics:"议题",
    decisions:"决定", todos:"待办", issues:"问题", key_points:"要点", quotes:"金句", chapters:"章节", diagram:"结构图"};
  function describe(value) {
    if (Array.isArray(value)) return value.map(describe).join("\n");
    if (value && typeof value === "object") return Object.entries(value).map(([k,v]) => {
      if (k === "important") return v ? "★" : "";
      if (k === "start_sec") return clock(v);
      return describe(v);
    }).filter(Boolean).join(" · ");
    return String(value ?? "");
  }
  function render() {
    const selected = versions[+select.value], comparing = selected !== versions[0];
    restore.hidden = !comparing;
    const columns = $(".rev-columns",dialog);
    columns.innerHTML = (comparing ? [selected,versions[0]] : [selected]).map(v => {
      const rows = Object.entries(sections).map(([key,title]) => {
        const text = describe(v.data[key]);
        const changed = comparing && describe(selected.data[key]) !== describe(versions[0].data[key]);
        if (!text && !changed) return "";
        return '<section class="' + (changed ? "changed" : "") + '"><strong>' + title +
          (changed ? " · 有变化" : "") + "</strong><p>" + esc(text || "（空）") + "</p></section>";
      }).join("");
      return "<article><h3>" + (v === versions[0] ? "当前版本" : "所选版本") + "</h3>" + rows + "</article>";
    }).join("");
    columns.scrollTop = 0;
    $("[role=status]",dialog).textContent = versions.length === 1 ? "首次保存，暂无历史版本" : "共 " + versions.length + " 个版本";
  }
  select.selectedIndex = versions.length > 1 ? 1 : 0;
  select.onchange = render;
  restore.onclick = async () => {
    restore.disabled = select.disabled = true;
    try {
      const detail = await api(path,{method:"PUT",body:{revision:versions[0].id,restore:versions[+select.value].id}});
      dialog.close();
      if (S.selected === d.id) { S.detail = detail; renderDetail(); }
      loadMeetings();
      toast("已恢复为新版本");
    } catch (e) { $("[role=status]",dialog).textContent = e.message; }
    finally { restore.disabled = select.disabled = false; }
  };
  render();
  dialog.showModal();
}
