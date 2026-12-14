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
  async function putVideo(meta, file) {
    // Copy the video's bytes into memory first. On iPad, a file picked from Photos or Files can be a link to a
    // temporary copy that iPadOS later deletes; storing the bytes themselves keeps the video for good.
    const blob = new Blob([await file.arrayBuffer()], { type: meta.type || file.type || "video/mp4" });
    const d = await db(); const tx = d.transaction(["meta", "blobs"], "readwrite");
    tx.objectStore("blobs").put(blob, meta.id); tx.objectStore("meta").put(meta); await done(tx);
    // Read it back to be sure it was really saved.
    const back = await getBlob(meta.id);
    if (!back || back.size !== blob.size) throw new Error("the video did not save completely");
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
  // Videos visitors can see, in display order: by the payload's category order, then the order set in Settings,
  // then by title. Videos switched off in Settings (hidden: true) never show or play anywhere.
  // Older videos have no "order" yet; they sort after numbered ones, by title, as before.
  const ord = (v) => (Number.isFinite(v.order) ? v.order : Infinity);
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });
  const catIndex = (v) => { const p = payload(v.payloadId); const i = p ? p.categories.findIndex((c) => c.id === v.categoryId) : -1; return i < 0 ? 1e6 : i; };
  const byPlace = (a, b) => (catIndex(a) - catIndex(b)) || ((ord(a) - ord(b)) || 0) || byTitle(a, b);
  const vidsFor = (pid, cid) => videos.filter((v) => !v.hidden && v.payloadId === pid && (cid == null || v.categoryId === cid)).sort(byPlace);

  // Payload descriptions: config.js gives the default; Settings can change it, saved on this iPad only.
  const DESC_KEY = "kioskPayloadDesc";
  const descEdits = () => { try { return JSON.parse(localStorage.getItem(DESC_KEY)) || {}; } catch { return {}; } };
  const payloadDesc = (p) => { const d = descEdits(); return (p.id in d ? d[p.id] : p.description) || ""; };
  function setPayloadDesc(p, text) {
    const d = descEdits(); text = text.trim();
    if (text === (p.description || "")) delete d[p.id]; else d[p.id] = text;
    localStorage.setItem(DESC_KEY, JSON.stringify(d));
  }

  // Payload ("title") and category names: config.js gives the defaults; Upload can rename them, saved on this iPad only.
  // Only the shown name changes. Ids stay the same, so stored videos keep their place.
  const NAMES_KEY = "kioskNames";
  const nameEdits = () => { try { const n = JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; return { p: n.p || {}, c: n.c || {} }; } catch { return { p: {}, c: {} }; } };
  function applyNames() {
    const n = nameEdits();
    for (const p of CFG.payloads) {
      if (p.baseName == null) p.baseName = p.name;
      p.name = n.p[p.id] || p.baseName;
      for (const c of p.categories) {
        if (c.baseName == null) c.baseName = c.name;
        c.name = n.c[`${p.id}|${c.id}`] || c.baseName;
      }
    }
  }
  function renameItems(p, c, pName, cName) {
    const n = nameEdits(); pName = pName.trim(); cName = cName.trim();
    // An empty box, or the config.js name, goes back to the config.js name.
    if (pName && pName !== p.baseName) n.p[p.id] = pName; else delete n.p[p.id];
    if (c) { const k = `${p.id}|${c.id}`; if (cName && cName !== c.baseName) n.c[k] = cName; else delete n.c[k]; }
    localStorage.setItem(NAMES_KEY, JSON.stringify(n));
    applyNames();
  }
  applyNames();

  function go(next) { state = { payloadId: null, categoryId: null, ...next }; render(); $("#view").scrollTop = 0; }

  function render() {
    const view = $("#view"); view.replaceChildren();
    const p = payload(state.payloadId), c = category(p, state.categoryId);
    if (!p) renderHome(view); else if (!c) renderPayload(view, p); else renderCategory(view, p, c);
    // Home and a category's clips are one sideways row: those screens never move up or down.
    view.classList.toggle("sideways", !p || !!c || !!p.direct);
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
          // Description and count belong to the card as a whole, so they show once, under the front picture only.
          payloadDesc(p) ? el("div", { class: "desc" }, payloadDesc(p)) : null,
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

  // A "direct" payload skips its category menu. With exactly one video, tapping it plays that video;
  // with more (or none), it opens one row of all its videos, so a second upload is never out of reach.
  function firstVideo(p) {
    for (const c of p.categories) { const vs = vidsFor(p.id, c.id); if (vs.length) return vs[0]; }
    return vidsFor(p.id)[0];
  }
  function openPayload(p) {
    const v = p.direct && vidsFor(p.id).length === 1 && firstVideo(p);
    if (v) play(v); else go({ payloadId: p.id });
  }

  function renderPayload(view, p) {
    if (p.direct) {
      // All of a direct payload's videos in one row, then empty slots up to three.
      view.append(el("h2", {}, p.name));
      view.append(clipRow(p, p.categories[0], vidsFor(p.id)));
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
    view.append(clipRow(p, c, vidsFor(p.id, c.id)));
  }

  // Every category shows at least this many places: its videos first, then empty slots until there are three.
  const MIN_SLOTS = 3;
  function clipRow(p, c, vs) {
    // Clips run off the right edge in one sideways-scrolling row of thumbnail cards.
    const strip = el("div", { class: "strip clips" });
    for (const v of vs) {
      strip.append(el("button", { class: "card clip", type: "button", onclick: () => play(v) },
        v.thumb ? el("img", { class: "thumb16", src: v.thumb, alt: "" }) : el("span", { class: "ph16" }, "▶"),
        el("div", { class: "label" }, v.title),
        v.description ? el("div", { class: "desc" }, v.description) : null,
        el("div", { class: "dur" }, fmtDur(v.duration) || "\u00a0")));
    }
    // Empty slots never play. Unlocked, tapping one opens Upload for this category; locked, they do nothing.
    const locked = document.body.classList.contains("locked");
    for (let i = vs.length; i < MIN_SLOTS; i++) {
      const kids = [el("span", { class: "ph16" }, locked ? "" : "+"),
        el("div", { class: "label" }, `Video ${i + 1}`),
        el("div", { class: "dur" }, locked ? "Coming soon" : "Empty slot: tap to upload")];
      strip.append(locked
        ? el("div", { class: "card clip slot", "aria-disabled": "true" }, ...kids)
        : el("button", { class: "card clip slot", type: "button", onclick: () => openUpload(p.id, c && c.id) }, ...kids));
    }
    return strip;
  }

  function renderCrumbs(nav, p, c, v) {
    nav.replaceChildren();
    const menu = el("div", { class: "menu" });
    const btn = (id, label) => el("button", { class: "chip", type: "button", "data-sec": id, onclick: () => jumpTo(id === "home" ? null : id) }, label);
    menu.append(btn("home", "Home"));
    // A light gray line between every pair of buttons.
    for (const s of homeSections()) if (s.id !== "more" || (CFG.sections || []).length) menu.append(el("span", { class: "bar", "aria-hidden": "true" }), btn(s.id, s.name));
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
    if (!v || v.hidden) return;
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
  // Upload opens on the category on screen; from Home, on the one used last (not always the first payload).
  const lastUpload = () => { try { return JSON.parse(localStorage.getItem("kioskLastUpload")) || {}; } catch { return {}; } };
  function fillSelects(pid = state.payloadId || lastUpload().pid, cid = state.payloadId ? state.categoryId : lastUpload().cid) {
    const ps = $("#upPayload"), cs = $("#upCategory");
    ps.replaceChildren(...CFG.payloads.map((p) => el("option", { value: p.id }, p.name)));
    if (pid) ps.value = pid;
    // The text boxes beside each list hold the chosen item's current name, ready to edit.
    const fillCatName = () => { const c = category(payload(ps.value), cs.value); $("#upCategoryName").value = c ? c.name : ""; };
    const fillCats = () => {
      const p = payload(ps.value);
      cs.replaceChildren(...p.categories.map((c) => el("option", { value: c.id }, c.name)));
      if (p.id === pid && cid) cs.value = cid;
      $("#upPayloadName").value = p.name;
      $("#upDesc").value = payloadDesc(p);
      fillCatName();
    };
    ps.onchange = fillCats; cs.onchange = fillCatName; fillCats();
    document.querySelectorAll("#uploadDlg .pair").forEach((pair) => setRenaming(pair, false));
  }
  // Rename swaps the list for a text box holding the current name; Done swaps back (the new name is kept).
  function setRenaming(pair, on) {
    pair.classList.toggle("renaming", on);
    pair.querySelector(".ren").textContent = on ? "Done" : "Rename";
    if (on) { const i = pair.querySelector("input"); i.focus(); i.select(); }
  }
  document.querySelectorAll("#uploadDlg .pair .ren").forEach((b) => b.addEventListener("click", () => {
    const pair = b.closest(".pair"), on = !pair.classList.contains("renaming");
    if (!on) saveUploadNames(); else setRenaming(pair, true);
  }));
  // Save the Title and Category names and the Description typed in the Upload panel.
  function saveUploadNames() {
    const p = payload($("#upPayload").value), c = category(p, $("#upCategory").value);
    const pid = p.id, cid = c && c.id;
    renameItems(p, c, $("#upPayloadName").value, $("#upCategoryName").value);
    setPayloadDesc(p, $("#upDesc").value);
    fillSelects(pid, cid);
    render();
  }
  $("#upSaveNames").addEventListener("click", () => { saveUploadNames(); $("#status").textContent = "Names and description saved on this iPad."; });

  // Read duration and grab a thumbnail frame. Never blocks the upload if it fails.
  // Thumbnails are stored with each video's record on this iPad as 640x360 JPEG data (sharp on the iPad's screen).
  const TW = 640, TH = 360;
  // Draw a picture or video frame into a 16:9 thumbnail. fit "contain" keeps the whole frame (black bars if needed);
  // "cover" fills the box and trims the edges, which suits photos.
  function toThumb(src, sw, sh, fit) {
    const c = document.createElement("canvas"); c.width = TW; c.height = TH;
    const ctx = c.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, TW, TH);
    const r = (fit === "cover" ? Math.max : Math.min)(TW / sw, TH / sh) || 1;
    const w = sw * r, h = sh * r;
    ctx.drawImage(src, (TW - w) / 2, (TH - h) / 2, w, h);
    return c.toDataURL("image/jpeg", 0.8);
  }
  // A picture from the Photo Library (or Files) made into a thumbnail.
  function imageThumb(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { try { resolve(toThumb(img, img.naturalWidth, img.naturalHeight, "cover")); } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); } };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That picture could not be opened.")); };
      img.src = url;
    });
  }

  // Read duration and grab the video's first frame as its thumbnail. Never blocks the upload if it fails.
  function probe(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      let duration = 0;
      const finish = (thumb) => { URL.revokeObjectURL(url); resolve({ duration, thumb }); };
      const timer = setTimeout(() => finish(null), 8000);
      // Seek a hair past 0 so the browser decodes and shows the very first frame.
      v.onloadedmetadata = () => { duration = v.duration || 0; v.currentTime = Math.min(0.01, duration / 2); };
      v.onseeked = () => {
        clearTimeout(timer);
        try { finish(toThumb(v, v.videoWidth, v.videoHeight, "contain")); } catch { finish(null); }
      };
      v.onerror = () => { clearTimeout(timer); finish(null); };
    });
  }

  $("#pickBtn").addEventListener("click", () => $("#upFile").click());
  $("#upFile").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    saveUploadNames();
    const status = $("#status"), pid = $("#upPayload").value, cid = $("#upCategory").value;
    localStorage.setItem("kioskLastUpload", JSON.stringify({ pid, cid }));
    const customTitle = $("#upTitle").value.trim();
    let ok = 0;
    // New clips go to the end of their category's order.
    let nextOrder = videos.filter((v) => v.payloadId === pid && v.categoryId === cid).reduce((m, v) => Math.max(m, Number.isFinite(v.order) ? v.order : 0), 0)
                    || videos.filter((v) => v.payloadId === pid && v.categoryId === cid).length;
    for (const [i, f] of files.entries()) {
      status.textContent = `Saving ${i + 1} of ${files.length}: ${f.name}…`;
      try {
        const { duration, thumb } = await probe(f);
        const meta = {
          id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
          payloadId: pid, categoryId: cid,
          title: (files.length === 1 && customTitle) || f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
          type: f.type || "video/mp4", size: f.size, duration, thumb, firstFrame: !!thumb, added: Date.now(), order: ++nextOrder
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
  function openUpload(pid, cid) { fillSelects(pid, cid); $("#status").textContent = ""; $("#uploadDlg").showModal(); }
  $("#uploadBtn").addEventListener("click", () => openUpload());

  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

  /* ---------- Settings ---------- */
  // Edits a copy of every video's details; Save writes them to this iPad, Cancel throws the copy away.
  // Video records keep all their old fields and gain three optional ones: description, order and hidden.
  // Delete is part of the same edit: a video marked for deletion is removed from this iPad only when Save is tapped.
  let draft = null;
  const placeKey = (v) => `${v.payloadId}|${v.categoryId}`;
  function openSettings() {
    // Number each category's videos 1, 2, 3... in the order visitors see them now.
    const sorted = [...videos].sort((a, b) => {
      const pa = CFG.payloads.findIndex((p) => p.id === a.payloadId), pb = CFG.payloads.findIndex((p) => p.id === b.payloadId);
      return ((pa < 0 ? 1e6 : pa) - (pb < 0 ? 1e6 : pb)) || a.payloadId.localeCompare(b.payloadId) || byPlace(a, b);
    });
    const seen = {};
    draft = {
      videos: sorted.map((v) => { const k = placeKey(v); seen[k] = (seen[k] || 0) + 1;
        return { v, title: v.title, description: v.description || "", place: k, order: seen[k], startOrder: seen[k], show: !v.hidden, del: false,
          thumb: v.thumb || null, customThumb: !!v.customThumb, firstFrame: !!v.firstFrame && !v.customThumb }; }),
      desc: Object.fromEntries(CFG.payloads.map((p) => [p.id, payloadDesc(p)]))
    };
    renderSettings(); showStorage();
    $("#settingsBody").scrollTop = 0;
    $("#settingsDlg").showModal();
  }

  function renderSettings() {
    const body = $("#settingsBody"); body.replaceChildren();
    if (!draft.videos.length) body.append(el("h4", {}, "Videos"), el("div", { class: "empty" }, "No videos stored yet. Tap Upload to add some."));
    const places = [];
    for (const p of CFG.payloads) for (const c of p.categories) places.push([`${p.id}|${c.id}`, p.direct ? p.name : `${p.name} › ${c.name}`]);
    let group = null;
    for (const d of draft.videos) {
      if (d.v.payloadId + "|" + d.v.categoryId !== group) {
        group = placeKey(d.v);
        const p = payload(d.v.payloadId), c = category(p, d.v.categoryId);
        body.append(el("h4", {}, p ? (p.direct ? p.name : `${p.name} › ${c ? c.name : "?"}`) : "Unknown payload"));
      }
      const order = el("input", { type: "number", min: "1", step: "1", inputmode: "numeric", "aria-label": "Order" });
      order.value = d.order; order.addEventListener("input", () => { d.order = parseInt(order.value, 10); });
      const title = el("input", { type: "text", maxlength: "120", "aria-label": "Title" });
      title.value = d.title; title.addEventListener("input", () => { d.title = title.value; });
      const desc = el("input", { type: "text", maxlength: "160", placeholder: "Short description (optional)", "aria-label": "Description" });
      desc.value = d.description; desc.addEventListener("input", () => { d.description = desc.value; });
      const place = el("select", { "aria-label": "Category" });
      const opts = places.some(([k]) => k === d.place) ? places : [[d.place, "(not in config)"], ...places];
      place.replaceChildren(...opts.map(([k, label]) => el("option", { value: k }, label)));
      place.value = d.place; place.addEventListener("change", () => { d.place = place.value; });
      const show = el("input", { type: "checkbox", "aria-label": "Show this video" });
      show.checked = d.show;
      const showLbl = el("span", {}, d.show ? "Shown" : "Hidden");
      const gone = el("div", { class: "s-gone" }, "Deleted from this iPad when you tap Save.");
      const del = el("button", { type: "button", class: "s-del" }, "Delete");
      // Thumbnail: Change picks a picture (the iPad offers the Photo Library); First frame goes back to the video's own.
      const pic = el("span", { class: "s-thumb" });
      const picFile = el("input", { type: "file", accept: "image/*", hidden: "" });
      const changePic = el("button", { type: "button", class: "s-mini" }, "Change");
      const resetPic = el("button", { type: "button", class: "s-mini" }, "First frame");
      const picNote = el("small", { class: "s-note" });
      const showPic = () => {
        pic.replaceChildren(d.thumb ? el("img", { src: d.thumb, alt: "" }) : "▶");
        // Offered for a picked picture, and for older videos whose thumbnail was taken a second into the clip.
        resetPic.hidden = d.firstFrame;
      };
      changePic.addEventListener("click", () => picFile.click());
      picFile.addEventListener("change", async () => {
        const f = picFile.files[0]; picFile.value = ""; if (!f) return;
        picNote.textContent = "";
        try { d.thumb = await imageThumb(f); d.customThumb = true; d.firstFrame = false; showPic(); }
        catch (e) { picNote.textContent = e.message || "That picture could not be used."; }
      });
      resetPic.addEventListener("click", async () => {
        picNote.textContent = "";
        const blob = await getBlob(d.v.id);
        const t = blob ? (await probe(blob)).thumb : null;
        if (!t) { picNote.textContent = "Could not read the video's first frame."; return; }
        d.thumb = t; d.customThumb = false; d.firstFrame = true; showPic();
      });
      showPic();
      const row = el("div", { class: "srow" + (d.show ? "" : " off") + (d.del ? " del" : "") },
        el("div", {}, el("span", { class: "s-small" }, "Order"), order),
        el("div", { class: "s-pic" }, pic, el("div", { class: "s-picbtns" }, changePic, resetPic), picFile, picNote,
          el("small", {}, [fmtSize(d.v.size), fmtDur(d.v.duration)].filter(Boolean).join(" · "))),
        el("div", { class: "s-text" }, title, desc, gone),
        el("div", { class: "s-place" }, el("span", { class: "s-small" }, "Category"), place),
        el("label", { class: "show" }, el("span", { class: "switch" }, show, el("span")), showLbl),
        del);
      const sync = () => {
        row.classList.toggle("off", !d.show); row.classList.toggle("del", d.del); showLbl.textContent = d.show ? "Shown" : "Hidden";
        del.textContent = d.del ? "Undo" : "Delete";
        for (const f of [order, title, desc, place, show, changePic, resetPic]) f.disabled = d.del;
      };
      show.addEventListener("change", () => { d.show = show.checked; sync(); });
      del.addEventListener("click", () => { d.del = !d.del; sync(); });
      sync();
      body.append(row);
    }
    // After the videos: the short line under each payload's name on Home.
    body.append(el("h4", {}, "Home card descriptions"));
    for (const p of CFG.payloads) {
      const inp = el("input", { type: "text", maxlength: "140", placeholder: "Short description", "aria-label": `${p.name} description` });
      inp.value = draft.desc[p.id]; inp.addEventListener("input", () => { draft.desc[p.id] = inp.value; });
      body.append(el("div", { class: "prow" }, el("b", {}, p.name), inp));
    }
  }

  async function saveSettings() {
    const btn = $("#settingsSave"); btn.disabled = true;
    try {
      // Renumber each category 1, 2, 3... by the numbers typed in. On a tie, a video whose number was just changed goes first.
      const groups = {};
      for (const d of draft.videos) if (!d.del) (groups[d.place] ||= []).push(d);
      const removed = draft.videos.filter((d) => d.del);
      if (removed.length && !confirm(`Delete ${removed.length === 1 ? `"${removed[0].v.title}"` : `${removed.length} videos`} from this iPad? This cannot be undone.`)) return;
      const out = [];
      for (const list of Object.values(groups)) {
        list.map((d, i) => ({ d, i, n: Number.isFinite(d.order) ? d.order : Infinity, moved: d.order !== d.startOrder || placeKey(d.v) !== d.place }))
          .sort((a, b) => ((a.n - b.n) || 0) || (b.moved - a.moved) || (a.i - b.i))
          .forEach(({ d }, i) => {
            const [payloadId, categoryId] = d.place.split("|");
            const rec = { ...d.v, payloadId, categoryId, title: d.title.trim() || d.v.title, order: i + 1, hidden: !d.show,
                          thumb: d.thumb, customThumb: d.customThumb, firstFrame: d.firstFrame };
            const text = d.description.trim();
            if (text) rec.description = text; else delete rec.description;
            out.push(rec);
          });
      }
      const dbh = await db(); const tx = dbh.transaction("meta", "readwrite");
      for (const rec of out) tx.objectStore("meta").put(rec);
      await done(tx);
      for (const d of removed) await deleteVideo(d.v.id);
      const edits = {};
      for (const p of CFG.payloads) { const t = (draft.desc[p.id] || "").trim(); if (t !== (p.description || "")) edits[p.id] = t; }
      localStorage.setItem(DESC_KEY, JSON.stringify(edits));
      videos = await allMeta();
      draft = null;
      $("#settingsDlg").close();
      render();
    } catch (err) {
      alert(`Could not save: ${err && err.message ? err.message : err}`);
    } finally { btn.disabled = false; }
  }
  // Space used, shown at the bottom of Settings.
  async function showStorage() {
    const info = $("#storageInfo"); info.textContent = "";
    if (!(navigator.storage && navigator.storage.estimate)) return;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const total = videos.reduce((t, v) => t + (v.size || 0), 0);
    info.textContent = `${videos.length} video${videos.length === 1 ? "" : "s"} (${fmtSize(total)}). Using ${fmtSize(usage)} of about ${fmtSize(quota)} available to this app.` +
      (persisted ? " Storage is marked persistent." : "");
  }
  $("#settingsBtn").addEventListener("click", openSettings);
  $("#settingsSave").addEventListener("click", saveSettings);
  $("#settingsCancel").addEventListener("click", () => { draft = null; $("#settingsDlg").close(); });
  $("#settingsDlg").addEventListener("cancel", () => { draft = null; });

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
