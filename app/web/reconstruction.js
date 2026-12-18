/* 讲稿和 Skill 均写在本机。离开窗口时，已提交的生成仍会保存到对应会议。 */
async function openReconstruction(detail) {
  if (document.querySelector("dialog.reconstruction")) return;
  const path = `/api/meetings/${encodeURIComponent(detail.id)}/reconstruction`;
  const dialog = document.createElement("dialog");
  dialog.className = "sets-dialog reconstruction";
  dialog.setAttribute("aria-labelledby", "reconTitle");
  dialog.innerHTML = `<header><h2 id="reconTitle">重构讲稿 · ${esc(detail.title)}</h2>
    <button class="btn gh sm" data-close>关闭</button></header>
    <div class="recon-tools"><label>重构 Skill<select class="inp" data-skill></select></label>
      <button class="btn pri" data-run disabled>根据文字稿生成</button></div>
    <p class="recon-message" role="status">正在读取讲稿…</p><article></article>`;
  document.body.append(dialog);
  const get = s => dialog.querySelector(s);
  const select = get("[data-skill]"), run = get("[data-run]");
  const status = get("[role=status]");
  let skills = [], draft = null, timer;
  dialog.onclose = () => { clearTimeout(timer); dialog.remove(); };
  get("[data-close]").onclick = () => dialog.close();
  function controls(busy) {
    select.disabled = busy;
    run.disabled = busy || !select.value;
  }
  function choices(choice) {
    select.replaceChildren(...skills.map(s => new Option(s.name, s.id)));
    select.value = skills.some(s => s.id === choice) ? choice : "default";
  }
  function showDraft(stale) {
    const article = get("article");
    article.replaceChildren();
    if (!draft) {
      status.textContent = "选择 Skill 后生成讲稿，内容来自当前文字稿。";
      return;
    }
    for (const line of draft.text.split(/\n+/)) {
      const title = line.match(/^#{1,6}\s+(.+)/);
      const p = document.createElement(title ? "h3" : "p");
      p.textContent = title ? title[1] : line;
      article.append(p);
    }
    status.textContent = [stale ? "文字稿已更新，可以重新生成。" : "", draft.skill.name, draft.model,
      draft.created.replace("T", " ")].filter(Boolean).join(" · ");
    run.textContent = "重新生成讲稿";
  }
  async function load() {
    try {
      const state = await api(path);
      if (!dialog.open) return;
      skills = state.skills; draft = state.draft;
      choices(state.default_skill); showDraft(state.stale);
      controls(state.running);
      if (state.running) {
        status.textContent = "正在重构全文，完成后将自动保存。";
        timer = setTimeout(load, 1500);
      }
    } catch (err) { status.textContent = err.message; }
  }
  run.onclick = async () => {
    controls(true); status.textContent = "正在重构全文，完成后将自动保存。";
    try {
      draft = await api(path, {method:"POST", body:{skill:select.value}});
      if (dialog.open) showDraft(false);
    } catch (err) {
      status.textContent = err.message;
      run.textContent = "重试重构";
    } finally { controls(false); }
  };
  dialog.showModal(); controls(true); await load();
}
