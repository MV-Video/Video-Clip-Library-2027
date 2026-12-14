/* Demo video kiosk: navigation, IndexedDB video storage, playback, offline. */
(() => {
  "use strict";
  const CFG = window.KIOSK_CONFIG;
  const IDLE_MS = 120000;          // return to Home after 2 minutes with no touches
  const UNLOCK_HOLD_MS = 3000;     // hold the title this long to show admin buttons again

  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };

  /* ---------- IndexedDB ---------- */
  // "meta" holds small records for listing; "blobs" holds the video files keyed by the same id.
  let dbp;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open("kiosk", 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        const m = d.createObjectStore("meta", { keyPath: "id" });
        m.createIndex("byCat", ["payloadId", "categoryId"]);
        d.createObjectStore("blobs");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function allMeta() { const d = await db(); return req(d.transaction("meta").objectStore("meta").getAll()); }
  async function getBlob(id) { const d = await db(); return req(d.transaction("blobs").objectStore("blobs").get(id)); }
  async function putVideo(meta, blob) {
    const d = await db(); const tx = d.transaction(["meta", "blobs"], "readwrite");
    tx.objectStore("blobs").put(blob, meta.id); tx.objectStore("meta").put(meta); return done(tx);
  }
  async function deleteVideo(id) {
    const d = await db(); const tx = d.transaction(["meta", "blobs"], "readwrite");
    tx.objectStore("blobs").delete(id); tx.objectStore("meta").delete(id); return done(tx);
  }

  /* ---------- State + navigation ---------- */
  let state = { payloadId: null, categoryId: null };
  let videos = [];
  const payload = (id) => CFG.payloads.find((p) => p.id === id);
  const category = (p, id) => p && p.categories.find((c) => c.id === id);
  const vidsFor = (pid, cid) => videos.filter((v) => v.payloadId === pid && (cid == null || v.categoryId === cid))
                                      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));

  function go(next) { state = { payloadId: null, categoryId: null, ...next }; render(); $("#view").scrollTop = 0; }

  function render() {
    const view = $("#view"); view.replaceChildren();
    const p = payload(state.payloadId), c = category(p, state.categoryId);
    if (!p) renderHome(view); else if (!c) renderPayload(view, p); else renderCategory(view, p, c);
    renderCrumbs($("#crumbs"), p, c, null);
  }

  // Home is split into sections (S&R, Medical, Kinetic...). Payloads with no known section go under "More" at the end.
  function homeSections() {
    const secs = (CFG.sections || []).map((s) => ({ ...s, payloads: CFG.payloads.filter((p) => p.section === s.id) }));
    const known = new Set(secs.map((s) => s.id));
    const rest = CFG.payloads.filter((p) => !known.has(p.section));
    if (rest.length) secs.push({ id: "more", name: secs.length ? "More" : "Choose a payload", payloads: rest });
    return secs;
  }

  // Home is one row of payload squares that runs off the right edge and scrolls sideways.
  // Each section (S&R, Medical...) is a group in that row, with its name above its squares.
  function renderHome(view) {
    const row = el("div", { class: "strip home-row" });
    for (const s of homeSections()) {
      const cards = el("div", { class: "group-cards" });
      for (const p of s.payloads) {
        const n = vidsFor(p.id).length;
        // More than one video: the payload image sits in front of up to two of its clips, stepped like a pile of cards.
        const vs = vidsFor(p.id);
        cards.append(el("button", { class: "card", type: "button", onclick: () => openPayload(p) },
          vs.length > 1 ? stack([p.image, ...vs.map((v) => v.thumb)]) : el("img", { src: p.image, alt: "" }),
          el("div", { class: "label" }, p.name),
          el("div", { class: "sub" }, n === 1 ? "1 video" : `${n} videos`)));
      }
      if (!s.payloads.length) cards.append(el("div", { class: "empty" }, "Nothing here yet."));
      row.append(el("section", { class: "group", id: `sec-${s.id}` }, el("h2", { class: "section-h" }, s.name), cards));
    }
    row.addEventListener("scroll", spySection, { passive: true });
    view.append(row);
  }

  // Bottom menu: Home goes back to the start of the row; a section button slides the row to that section.
  function jumpTo(sectionId) {
    closePlayer();
    if (state.payloadId) go({});
    const row = $("#view .home-row");
    const g = sectionId && document.getElementById(`sec-${sectionId}`);
    jumping = Date.now();
    if (row) row.scrollTo({ left: g ? g.offsetLeft - row.offsetLeft - 28 : 0, behavior: "smooth" });
    markSection(sectionId || "home");
  }
  function markSection(id) {
    document.querySelectorAll("#crumbs .menu .chip").forEach((b) => {
      const on = b.dataset.sec === id;
      b.classList.toggle("on", on); b.setAttribute("aria-current", on ? "true" : "false");
    });
  }
  // While someone swipes the row sideways, light up the section that is at the left edge.
  let jumping = 0;
  function spySection(e) {
    if (state.payloadId || Date.now() - jumping < 1000) return;
    const row = e.currentTarget; let cur = "home";
    for (const g of row.querySelectorAll(".group")) if (g.offsetLeft - row.offsetLeft - row.scrollLeft < row.clientWidth / 3) cur = g.id.slice(4);
    if (row.scrollLeft < 20) cur = "home";
    markSection(cur);
  }

  // A "direct" payload has few clips, so tapping it plays its first video instead of opening the category menu.
  function firstVideo(p) {
    for (const c of p.categories) { const vs = vidsFor(p.id, c.id); if (vs.length) return vs[0]; }
    return vidsFor(p.id)[0];
  }
  function openPayload(p) {
    const v = p.direct && firstVideo(p);
    if (v) play(v); else go({ payloadId: p.id });
  }

  function renderPayload(view, p) {
    if (p.direct) {
      view.append(el("h2", {}, p.name));
      view.append(el("div", { class: "empty" }, "No video here yet.",
        document.body.classList.contains("locked") ? null : el("div", {}, "Tap Upload at the top to add an MP4 clip for this payload.")));
      return;
    }
    view.append(el("h2", {}, `${p.name}: choose a category`));
    const list = el("div", { class: "list" });
    for (const c of p.categories) {
      const vs = vidsFor(p.id, c.id), n = vs.length;
      // One clip shows its thumbnail; more than one shows up to three thumbnails stepped like a pile of cards.
      const pic = n > 1 ? stack(vs.map((v) => v.thumb), "small")
                : n === 1 ? (vs[0].thumb ? el("img", { class: "thumb", src: vs[0].thumb, alt: "" }) : el("span", { class: "ph" }, "▶"))
                : null;
      list.append(el("button", { class: "row", type: "button", onclick: () => go({ payloadId: p.id, categoryId: c.id }) },
        pic, c.name, el("span", { class: "count" }, n === 1 ? "1 video" : `${n} videos`), el("span", { class: "chev" }, "›")));
    }
    view.append(list);
  }

  // Up to three pictures piled up, each one stepped slightly right and down from the one behind it.
  // srcs[0] is the front picture. Never more than three, however many videos there are.
  const STACK_MAX = 3;
  function stack(srcs, size) {
    const pics = srcs.slice(0, STACK_MAX), n = pics.length;
    // Each picture behind shows about one sixth of its width at the left and one sixth of its height at the top
    // of the one in front. Every layer is the same size, and the whole pile fills the box:
    // layer = 6 / (5 + n) of the box, step = 1 / (5 + n) of the box (so step = layer / 6).
    const size100 = 600 / (5 + n), step100 = 100 / (5 + n);
    const box = el("span", { class: size ? `stack ${size}` : "stack", "aria-hidden": "true" });
    // Back to front, so the first picture is drawn last and sits on top, lowest and furthest right.
    for (let i = n - 1; i >= 0; i--) {
      const layer = pics[i] ? el("img", { src: pics[i], alt: "" }) : el("span", { class: "blank" }, "▶");
      const off = (n - 1 - i) * step100;
      Object.assign(layer.style, { left: `${off}%`, top: `${off}%`, width: `${size100}%`, height: `${size100}%` });
      box.append(layer);
    }
    return box;
  }

  function renderCategory(view, p, c) {
    view.append(el("h2", {}, `${p.name} · ${c.name}`));
    const vs = vidsFor(p.id, c.id);
    if (!vs.length) {
      view.append(el("div", { class: "empty" }, "No videos here yet.",
        document.body.classList.contains("locked") ? null : el("div", {}, "Tap Upload at the top to add MP4 clips to this category.")));
      return;
    }
    // Clips run off the right edge in one sideways-scrolling row of thumbnail cards.
    const strip = el("div", { class: "strip clips" });
    for (const v of vs) {
      strip.append(el("button", { class: "card clip", type: "button", onclick: () => play(v) },
        v.thumb ? el("img", { class: "thumb16", src: v.thumb, alt: "" }) : el("span", { class: "ph16" }, "▶"),
        el("div", { class: "label" }, v.title),
        el("div", { class: "dur" }, fmtDur(v.duration) || "\u00a0")));
    }
    view.append(strip);
  }

  function renderCrumbs(nav, p, c, v) {
    nav.replaceChildren();
    const menu = el("div", { class: "menu" });
    const btn = (id, label) => el("button", { class: "chip", type: "button", "data-sec": id, onclick: () => jumpTo(id === "home" ? null : id) }, label);
    menu.append(btn("home", "Home"));
    for (const s of homeSections()) if (s.id !== "more" || (CFG.sections || []).length) menu.append(btn(s.id, s.name));
    nav.append(menu);
    if (p) {
      const parts = [[p.name, () => (p.direct ? go({}) : go({ payloadId: p.id }))]];
      if (c && !p.direct) parts.push([c.name, () => go({ payloadId: p.id, categoryId: c.id })]);
      if (v) parts.push([v.title, null]);
      const trail = el("div", { class: "trail" });
      parts.forEach(([label, fn], i) => {
        if (i) trail.append(el("span", { class: "sep" }, "›"));
        const last = i === parts.length - 1;
        trail.append(last ? el("span", { class: "current" }, label)
                          : el("button", { type: "button", onclick: () => { closePlayer(); fn(); } }, label));
      });
      nav.append(trail);
      // Every category of the open payload stays one tap away.
      const cats = el("div", { class: "cats" }, el("span", { class: "lbl" }, "Categories"));
      for (const cat of p.categories) {
        const on = c && cat.id === c.id;
        cats.append(el("button", { class: on ? "chip on" : "chip", type: "button", "aria-current": on ? "page" : "false",
          onclick: () => { closePlayer(); go({ payloadId: p.id, categoryId: cat.id }); } }, cat.name));
      }
      if (!p.direct) nav.append(cats);
      markSection(p.section || "more");
    } else {
      markSection("home");
    }
  }

  /* ---------- Playback ---------- */
  let currentUrl = null;
  async function play(v) {
    const blob = await getBlob(v.id);
    if (!blob) { alert("This video file is missing. Please upload it again."); return; }
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = URL.createObjectURL(blob);
    const video = $("#video");
    video.src = currentUrl;
    $("#vtitle").textContent = v.title;
    $("#player").classList.add("open");
    // The player takes the screen above the bottom bar, so the bar stays visible and visitors can always get back.
    document.body.classList.add("playing");
    renderCrumbs($("#crumbs"), payload(v.payloadId), category(payload(v.payloadId), v.categoryId), v);
    try { await video.play(); } catch { /* user can press play */ }
  }
  function closePlayer() {
    const video = $("#video");
    if (!$("#player").classList.contains("open")) return;
    video.pause(); video.removeAttribute("src"); video.load();
    if (currentUrl) { URL.revokeObjectURL(currentUrl); currentUrl = null; }
    $("#player").classList.remove("open");
    document.body.classList.remove("playing");
    render();
  }
  $("#closePlayer").addEventListener("click", closePlayer);
  // Full screen would hide the bottom bar, so if someone taps the video's full-screen button, come straight back out.
  $("#video").addEventListener("webkitbeginfullscreen", () => {
    const v = $("#video"); setTimeout(() => { try { v.webkitExitFullscreen(); } catch { /* ignore */ } }, 0);
  });
  document.addEventListener("fullscreenchange", () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
  document.addEventListener("webkitfullscreenchange", () => {
    if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
  });
  $("#video").addEventListener("ended", () => setTimeout(closePlayer, 1500));

  /* ---------- Upload ---------- */
  function fillSelects() {
    const ps = $("#upPayload"), cs = $("#upCategory");
    ps.replaceChildren(...CFG.payloads.map((p) => el("option", { value: p.id }, p.name)));
    if (state.payloadId) ps.value = state.payloadId;
    const fillCats = () => {
      const p = payload(ps.value);
      cs.replaceChildren(...p.categories.map((c) => el("option", { value: c.id }, c.name)));
      if (p.id === state.payloadId && state.categoryId) cs.value = state.categoryId;
    };
    ps.onchange = fillCats; fillCats();
  }

  // Read duration and grab a thumbnail frame. Never blocks the upload if it fails.
  function probe(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      let duration = 0;
      const finish = (thumb) => { URL.revokeObjectURL(url); resolve({ duration, thumb }); };
      const timer = setTimeout(() => finish(null), 8000);
      v.onloadedmetadata = () => { duration = v.duration || 0; v.currentTime = Math.min(1, duration / 2); };
      v.onseeked = () => {
        clearTimeout(timer);
        try {
          const c = document.createElement("canvas"); c.width = 320; c.height = 180;
          const ctx = c.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 320, 180);
          const r = Math.min(320 / v.videoWidth, 180 / v.videoHeight) || 1;
          const w = v.videoWidth * r, h = v.videoHeight * r;
          ctx.drawImage(v, (320 - w) / 2, (180 - h) / 2, w, h);
          finish(c.toDataURL("image/jpeg", 0.7));
        } catch { finish(null); }
      };
      v.onerror = () => { clearTimeout(timer); finish(null); };
    });
  }

  $("#pickBtn").addEventListener("click", () => $("#upFile").click());
  $("#upFile").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    const status = $("#status"), pid = $("#upPayload").value, cid = $("#upCategory").value;
    const customTitle = $("#upTitle").value.trim();
    let ok = 0;
    for (const [i, f] of files.entries()) {
      status.textContent = `Saving ${i + 1} of ${files.length}: ${f.name}…`;
      try {
        const { duration, thumb } = await probe(f);
        const meta = {
          id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
          payloadId: pid, categoryId: cid,
          title: (files.length === 1 && customTitle) || f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
          type: f.type || "video/mp4", size: f.size, duration, thumb, added: Date.now()
        };
        await putVideo(meta, f);
        ok++;
      } catch (err) {
        status.textContent = `Could not save ${f.name}: ${err && err.message ? err.message : err}. The iPad may be out of space.`;
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
    videos = await allMeta();
    status.textContent = `Saved ${ok} of ${files.length} video${files.length > 1 ? "s" : ""}. They play offline from now on.`;
    $("#upTitle").value = "";
    render();
  });
  $("#uploadBtn").addEventListener("click", () => { fillSelects(); $("#status").textContent = ""; $("#uploadDlg").showModal(); });

  /* ---------- Manage ---------- */
  async function renderManage() {
    const box = $("#manageList"); box.replaceChildren();
    if (!videos.length) box.append(el("div", { class: "empty" }, "No videos stored yet."));
    for (const v of [...videos].sort((a, b) => a.payloadId.localeCompare(b.payloadId) || a.categoryId.localeCompare(b.categoryId))) {
      const p = payload(v.payloadId), c = category(p, v.categoryId);
      box.append(el("div", { class: "mrow" },
        el("div", { class: "meta" }, v.title, el("small", {}, `${p ? p.name : "?"} › ${c ? c.name : "?"} · ${fmtSize(v.size)} · ${fmtDur(v.duration)}`)),
        el("button", { type: "button", onclick: async () => {
          if (!confirm(`Delete "${v.title}" from this iPad?`)) return;
          await deleteVideo(v.id); videos = await allMeta(); renderManage(); render();
        } }, "Delete")));
    }
    const info = $("#storageInfo");
    if (navigator.storage && navigator.storage.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      info.textContent = `Using ${fmtSize(usage)} of about ${fmtSize(quota)} available to this app.` +
        (persisted ? " Storage is marked persistent." : "");
    }
  }
  $("#manageBtn").addEventListener("click", async () => { await renderManage(); $("#manageDlg").showModal(); });
  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

  /* ---------- Lock (kiosk mode) ---------- */
  const setLocked = (on) => { document.body.classList.toggle("locked", on); localStorage.setItem("kioskLocked", on ? "1" : "0"); render(); };
  $("#lockBtn").addEventListener("click", () => setLocked(true));
  let holdTimer = null;
  const title = $("#title");
  const startHold = () => { holdTimer = setTimeout(() => setLocked(false), UNLOCK_HOLD_MS); };
  const endHold = () => clearTimeout(holdTimer);
  title.addEventListener("pointerdown", startHold);
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => title.addEventListener(ev, endHold));

  /* ---------- Idle reset ---------- */
  let idleTimer;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const playing = $("#player").classList.contains("open") && !$("#video").paused;
      if (playing || document.querySelector("dialog[open]")) return resetIdle();
      closePlayer(); go({});
    }, IDLE_MS);
  };
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));
  $("#video").addEventListener("ended", resetIdle);

  /* ---------- Helpers ---------- */
  function fmtDur(s) { if (!s || !isFinite(s)) return ""; s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
  function fmtSize(b) { if (!b) return "0 MB"; const gb = b / 1e9; return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`; }

  /* ---------- Start ---------- */
  async function start() {
    document.title = CFG.title; title.textContent = CFG.title;
    document.body.classList.toggle("locked", localStorage.getItem("kioskLocked") === "1");
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    try { videos = await allMeta(); } catch (e) { console.error(e); videos = []; }
    render(); resetIdle();
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch((e) => console.warn("Service worker failed", e));
      // When a newer version takes over from an older one, reload once so the iPad shows it straight away.
      if (navigator.serviceWorker.controller) {
        let reloaded = false;
        navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
      }
    }
  }
  start();
})();
