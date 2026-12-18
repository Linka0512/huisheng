/* 按原始句子编辑，每个输入对应一段独立的回放时间。 */
function editTranscript(mid, detail, paragraph) {
  const dialog = $("#transcriptEditor"), form = dialog.querySelector("form");
  const rows = $("#transcriptEditRows"), error = $("#transcriptEditError");
  error.textContent = "";
  rows.replaceChildren();
  const inputs = [];
  for (let index = paragraph.first; index <= paragraph.last; index++) {
    const [start, end, before] = detail.subs[index];
    const label = document.createElement("label");
    label.className = "field";
    const time = document.createElement("span");
    time.textContent = `${clock(start)} – ${clock(end)}`;
    const input = document.createElement("textarea");
    input.className = "inp";
    input.rows = 2;
    input.value = before;
    label.append(time, input);
    rows.append(label);
    inputs.push({input, index, start, end, before});
  }
  const save = form.querySelector("[type=submit]");
  const cancel = form.querySelector("[type=button]");
  save.disabled = cancel.disabled = false;
  cancel.onclick = () => dialog.close();
  dialog.oncancel = e => { if (save.disabled) e.preventDefault(); };
  form.onsubmit = async e => {
    e.preventDefault();
    const edits = inputs.map(({input, ...row}) => ({...row, text: input.value.trim()}))
      .filter(row => row.text !== row.before);
    if (!edits.length) { dialog.close(); return; }
    save.disabled = cancel.disabled = true;
    try {
      const updated = await api(`/api/meetings/${encodeURIComponent(mid)}/edit`, {method: "POST", body: {edits}});
      dialog.close();
      if (S.selected === mid) { S.detail = updated; renderDetail(); }
      toast("文字稿修改已保存");
    } catch (err) {
      error.textContent = err.message;
    } finally {
      save.disabled = cancel.disabled = false;
    }
  };
  dialog.showModal();
}
