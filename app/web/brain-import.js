/* 导入目标在打开文件选择器时确定。导入期间可以切换到其他脑暴。 */
const uploadingBrainAudio = new Set();
let brainAudioTarget = null;

function renderBrainImport(session) {
  const busy = session.importing || uploadingBrainAudio.has(session.id);
  const button = $("#brImport");
  button.disabled = busy || session.listening;
  button.textContent = busy ? "转写音频中…" : "导入音频";
  button.title = session.listening ? "先停止录音，再导入音频" : "选择音频或拖到脑暴页，转写后追加到当前记录";
  $("#brMic").disabled = busy;
}

$("#brImport").onclick = () => {
  if (!B.s || B.s.id !== B.sid) return;
  brainAudioTarget = B.sid;
  $("#brAudioFile").click();
};

$("#brAudioFile").onchange = async e => {
  const files = [...e.target.files], sid = brainAudioTarget;
  e.target.value = "";
  await importBrainAudio(files, sid);
};

function importBlockReason(sid) {
  if (!sid) return "正在打开脑暴记录，请稍后导入";
  const session = B.s?.id === sid ? B.s : null;
  if (session?.listening) return "请先停止这次脑暴的录音，再导入音频";
  if (session?.importing || uploadingBrainAudio.has(sid)) return "这次脑暴正在转写音频，请稍后再导入";
  return "";
}

function showBrainDropHint() {
  const hint = $("#brDropHint");
  hint.textContent = importBlockReason(B.sid) || "松开以导入音频，转写后追加到当前脑暴";
  hint.hidden = false;
}

async function importBrainAudio(files, sid) {
  if (!files.length) return;
  const blocked = importBlockReason(sid);
  if (blocked) { toast(blocked, true); return; }
  const failed = [];
  let lines = 0;
  uploadingBrainAudio.add(sid);
  if (B.s?.id === sid) renderBrainImport(B.s);
  try {
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      try {
        const result = await api(`/api/brain/${sid}/import`, {method: "POST", body: form});
        lines += result.lines;
      } catch (err) {
        failed.push(`${file.name}（${err.message}）`);
      }
    }
    if (lines && B.sid === sid) {
      const session = await api(`/api/brain/${sid}`);
      if (B.sid === sid) { B.s = session; renderBrainAll(); }
    }
    const imported = files.length - failed.length;
    const message = imported ? `已导入 ${imported} 个音频，共 ${lines} 段原话` : "";
    toast([message, failed.length ? `导入失败：${failed.join("、")}` : ""].filter(Boolean).join("。"), !!failed.length);
  } catch (err) {
    toast(err.message, true);
  } finally {
    uploadingBrainAudio.delete(sid);
    if (B.s?.id === sid) renderBrainImport(B.s);
  }
}
