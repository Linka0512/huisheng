let asrState = null, asrFetching = false, asrWriting = false, asrPoll, asrRevision = 0;
const whisperModelId = "whisper-large-v3";

function renderAsrSettings(state) {
  asrState = state;
  const basic = $("#asrDefault"), large = $("#asrWhisper"), status = $("#asrStatus");
  const {download, installed, selected} = state;
  const downloading = download.status === "downloading";
  const active = selected === whisperModelId;
  basic.textContent = active ? "使用默认模型" : "使用中";
  basic.disabled = !active || asrWriting;
  basic.setAttribute("aria-pressed", !active);
  if (installed) large.textContent = active ? "使用中" : "启用大模型";
  else if (downloading) large.textContent = "正在下载";
  else large.textContent = download.status === "error" ? "重试下载" : "下载模型";
  large.disabled = asrWriting || downloading || (active && installed);
  large.setAttribute("aria-pressed", active && installed);
  if (downloading) {
    const percent = download.total ? Math.min(100, Math.floor(download.done * 100 / download.total)) : null;
    status.textContent = ["下载中", download.file, percent == null ? "" : percent + "%"].filter(Boolean).join(" · ");
  } else if (download.status === "error") {
    status.textContent = "下载失败。" + download.error;
  } else {
    status.textContent = installed && !active ? "大模型已下载，可以启用。"
      : "选择的模型用于接下来开始的会后转写。";
  }
  clearTimeout(asrPoll);
  if (downloading) asrPoll = setTimeout(loadAsrSettings, 1000);
}

async function loadAsrSettings() {
  if (asrFetching || asrWriting || S.page !== "settings" || $("#settingsPane [data-setting=speech]").hidden) return;
  asrFetching = true;
  const revision = asrRevision;
  try {
    const state = await api("/api/asr-models");
    if (revision === asrRevision) renderAsrSettings(state);
  } catch (error) {
    if (revision === asrRevision) {
      $("#asrStatus").textContent = "读取模型状态失败。" + error.message;
      clearTimeout(asrPoll);
      asrPoll = setTimeout(loadAsrSettings, 3000);
    }
  } finally {
    asrFetching = false;
  }
}

async function changeAsrModel(id) {
  if (!asrState || asrWriting) return;
  clearTimeout(asrPoll);
  ++asrRevision;
  asrWriting = true;
  $("#asrDefault").disabled = $("#asrWhisper").disabled = true;
  const download = id === whisperModelId && !asrState.installed;
  try {
    asrState = download ? await api("/api/asr-models/download", {method:"POST"})
      : await api("/api/asr-models", {method:"PUT", body:{model:id}});
  } catch (error) {
    toast(error.message, true);
  } finally {
    asrWriting = false;
    renderAsrSettings(asrState);
    loadAsrSettings();
  }
}
$("#asrDefault").onclick = () => changeAsrModel("default");
$("#asrWhisper").onclick = () => changeAsrModel(whisperModelId);
