(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const app = $("#app");
  const ROOT = new URL(document.body.dataset.root || "./", location.href);
  // Android can draw pages under its navigation buttons without reporting the inset, which hides a
  // bottom bar, so Android gets the tabs stuck to the top instead. Only iOS needs viewport-fit=cover.
  if (/Android/i.test(navigator.userAgent)) {
    document.documentElement.classList.add("android");
    const vp = $('meta[name="viewport"]');
    if (vp) vp.content = vp.content.replace(/,\s*viewport-fit=cover/, "");
  }

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v == null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
    del(k) {
      try {
        localStorage.removeItem(k);
      } catch {}
    },
  };

  if ("serviceWorker" in navigator) navigator.serviceWorker.register(new URL("sw.js", ROOT)).catch(() => {});

  const SIZES = [17, 19, 22];
  const SIZE_NAMES = ["Normal", "Large", "Extra large"];
  const sizeIdx = () => store.get("trips:size", 0) % SIZES.length;
  const applySize = () => (document.documentElement.style.fontSize = SIZES[sizeIdx()] + "px");
  applySize();

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // Small markdown: paragraphs, "- " bullets, **bold**, [text](url).
  function md(text) {
    const inline = (s) =>
      esc(s)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const out = [];
    let list = null;
    for (const raw of String(text || "").split("\n")) {
      const line = raw.trim();
      if (line.startsWith("- ")) {
        if (!list) list = [];
        list.push(`<li>${inline(line.slice(2))}</li>`);
        continue;
      }
      if (list) {
        out.push(`<ul>${list.join("")}</ul>`);
        list = null;
      }
      if (line) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`<ul>${list.join("")}</ul>`);
    return out.join("");
  }
  const mdInline = (text) => md(text).replace(/^<p>|<\/p>$/g, "");

  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICON = {
    plan: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    bookings: svg('<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M15 7v2M15 11v2M15 15v2"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>'),
    checklist: svg('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 12l3 3 5-6"/>'),
    more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
    pin: svg('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    phone: svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'),
    moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>'),
    chevron: svg('<path d="M6 9l6 6 6-6"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    trips: svg('<path d="M4 7h16M4 12h16M4 17h10"/>'),
    text: svg('<path d="M4 18L9 6l5 12M5.5 14h7M16 18l2.5-6 2.5 6M16.8 16h3.4"/>'),
    print: svg('<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>'),
    lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    sparkle: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
  };

  const payloadEl = $("#payload");
  if (!payloadEl) return launcher();

  // ---------- Trip page ----------
  const payload = JSON.parse(payloadEl.textContent);
  const slug = payload.slug;
  // Pages built before 14 Dec link the site-wide manifest; point them at the trip's own one.
  const manifestLink = $('link[rel="manifest"]');
  if (manifestLink) manifestLink.href = new URL(`t/${slug}/manifest.webmanifest`, ROOT).href;
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u8) => btoa(String.fromCharCode(...u8));
  const keyStoreName = `trip:key:${slug}`;

  async function deriveBits(password) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: b64d(payload.salt), iterations: payload.iter },
      base,
      256
    );
    return new Uint8Array(bits);
  }

  async function decrypt(bits) {
    const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(payload.iv) }, key, b64d(payload.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  function remember(trip) {
    const list = store.get("trips:list", []).filter((t) => t.slug !== slug);
    list.unshift({ slug, title: trip.title, subtitle: trip.subtitle || "" });
    store.set("trips:list", list);
    store.set("trips:last", slug);
  }

  async function start() {
    if (!window.crypto || !crypto.subtle) {
      app.innerHTML = `<div class="welcome"><p>This page needs a secure (https) link. Open the link your organiser sent.</p></div>`;
      return;
    }
    const saved = store.get(keyStoreName, null);
    if (saved && saved.salt === payload.salt) {
      try {
        const trip = await decrypt(b64d(saved.k));
        remember(trip);
        return renderTrip(trip);
      } catch {
        store.del(keyStoreName);
      }
    }
    lockScreen();
  }

  function lockScreen(error) {
    app.innerHTML = `
      <form class="welcome" id="unlock">
        <img class="app-icon" src="${new URL("icons/icon-192.png", ROOT).href}" alt="">
        <h1>Welcome</h1>
        <p class="muted">Enter the trip password shared in the family WhatsApp group.</p>
        <input type="password" id="pw" autocomplete="current-password" placeholder="Trip password" required autofocus>
        <label class="remember"><input type="checkbox" id="rem" checked> Remember on this phone</label>
        <button type="submit" class="primary">Open trip</button>
        <p class="error" id="err">${esc(error || "")}</p>
        <a class="quiet-link" href="${ROOT.href}?list=1">My trips</a>
      </form>`;
    $("#unlock").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("#unlock button");
      btn.disabled = true;
      btn.textContent = "Opening…";
      try {
        const bits = await deriveBits($("#pw").value);
        const trip = await decrypt(bits);
        if ($("#rem").checked) store.set(keyStoreName, { salt: payload.salt, k: b64e(bits) });
        remember(trip);
        renderTrip(trip);
      } catch {
        lockScreen("That password didn't work. Check it in the family WhatsApp group.");
      }
    });
  }

  const STATUS = {
    booked: "Booked",
    todo: "To book",
    arrange: "To arrange",
    tbd: "To decide",
    optional: "Optional",
    cancelled: "Cancelled",
  };

  // Today's date and minutes in the trip's own time zone, so "Now" is right wherever the phone is set.
  function tripNow(tz) {
    const opts = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    let parts;
    try {
      parts = new Intl.DateTimeFormat("en-CA", { ...opts, timeZone: tz || undefined }).formatToParts(new Date());
    } catch {
      parts = new Intl.DateTimeFormat("en-CA", opts).formatToParts(new Date());
    }
    const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, mins: +p.hour * 60 + +p.minute };
  }

  function renderTrip(trip) {
    document.title = trip.title;
    const people = Object.fromEntries((trip.people || []).map((p) => [p.id, p]));
    const groups = Object.fromEntries((trip.groups || []).map((g) => [g.id, g]));
    const places = trip.places || {};
    const days = trip.days || [];
    const prefKey = `trip:prefs:${slug}`;
    const checkKey = `trip:checks:${slug}`;
    const seenKey = `trip:seen:${slug}`;
    const today = tripNow(trip.timezone).date;
    const todayIdx = days.findIndex((d) => d.date === today);
    const prefs = Object.assign({ tab: "plan", person: "", showAll: false, day: 0, asked: false }, store.get(prefKey, {}));
    if (todayIdx >= 0) prefs.day = todayIdx;
    if (prefs.day >= days.length) prefs.day = 0;
    // Groups offered in "Whose plan": those marked pick:true, else the largest groups that split everyone with no overlap.
    const pickGroups = (() => {
      const all = trip.groups || [];
      const marked = all.filter((g) => g.pick);
      if (marked.length) return marked;
      const left = new Set((trip.people || []).map((p) => p.id));
      const out = [];
      for (const g of [...all].sort((a, b) => b.members.length - a.members.length)) {
        if (g.members.length && g.members.every((m) => left.has(m))) {
          out.push(g);
          g.members.forEach((m) => left.delete(m));
        }
      }
      return out.length > 1 && !left.size ? out : [];
    })();
    const groupPick = (v) => (String(v).startsWith("g:") ? pickGroups.find((g) => "g:" + g.id === v) : null);
    if (prefs.person && !people[prefs.person] && !groupPick(prefs.person)) prefs.person = "";
    const ui = { sheet: !prefs.asked && (trip.people || []).length ? "who" : null, open: new Set(), printing: false };
    const save = () => store.set(prefKey, prefs);

    const selected = () => (groupPick(prefs.person) ? groupPick(prefs.person).members : [prefs.person]);
    const forPerson = (who) => {
      if (!prefs.person || !who || !who.length) return true;
      const sel = selected();
      return who.some((w) => sel.includes(w) || (groups[w] && groups[w].members.some((m) => sel.includes(m))));
    };
    const visible = (who) => prefs.showAll || forPerson(who);
    const mine = (who) => prefs.person && who && who.length && forPerson(who);
    const whoLabel = (who) =>
      !who || !who.length ? "" : who.map((w) => (groups[w] ? groups[w].name : people[w] ? people[w].name : w)).join(", ");
    const mapUrl = (id) =>
      places[id] ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(places[id].q || places[id].name)}` : "";
    const mins = (t) => {
      const m = String(t || "").match(/(\d{1,2}):(\d{2})/);
      return m ? +m[1] * 60 + +m[2] : null;
    };
    const tel = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");
    const status = (s) => (s && STATUS[s] ? `<span class="st st-${s}">${STATUS[s]}</span>` : "");
    const planName = () => {
      if (!prefs.person) return "Everyone's plan";
      const g = groupPick(prefs.person);
      return g ? `${g.name} plan` : `${people[prefs.person].name}'s plan`;
    };

    function filterNote(hidden) {
      if (!prefs.person) return "";
      if (prefs.showAll) return `<button class="soft-link" data-act="toggle-all">Show only ${esc(planName())}</button>`;
      return hidden ? `<button class="soft-link" data-act="toggle-all">Show everyone's plan (${hidden} more)</button>` : "";
    }

    const changeKey = (c) => [c.date].concat(c.items || []).join("\n");
    function newsBanner() {
      const latest = (trip.changes || [])[0];
      if (!latest || store.get(seenKey, "") === changeKey(latest)) return "";
      return `<div class="news">
        <span class="news-ic">${ICON.sparkle}</span>
        <div class="news-body"><b>What's new</b> <span class="muted">· ${esc(latest.date)}</span>
          ${(latest.items || []).map((t) => `<div>${mdInline(t)}</div>`).join("")}</div>
        <button class="icon-btn small" data-act="seen" aria-label="Dismiss">${ICON.close}</button>
      </div>`;
    }

    function planView() {
      const d = days[prefs.day];
      if (!d) return `<p class="muted">No days yet.</p>`;
      const items = d.items || [];
      const shown = items.map((it, i) => ({ it, key: `${prefs.day}:${i}` })).filter(({ it }) => visible(it.who));
      let nowIdx = -1, nextIdx = -1;
      if (d.date === today) {
        const nowM = tripNow(trip.timezone).mins;
        shown.forEach(({ it }, i) => {
          const s = mins(it.time), e = mins(it.end);
          const nextStart = i < shown.length - 1 ? mins(shown[i + 1].it.time) : null;
          if (s != null && s <= nowM && (e != null ? nowM < e : nextStart == null || nextStart > nowM)) nowIdx = i;
          if (nextIdx < 0 && s != null && s > nowM) nextIdx = i;
        });
      }
      const chips = days
        .map((x, i) => {
          const [dow, ...rest] = String(x.label).split(" ");
          return `<button class="day ${i === prefs.day ? "on" : ""} ${x.date === today ? "today" : ""}" data-day="${i}">
            <span>${esc(dow)}</span><b>${esc(rest.join(" "))}</b></button>`;
        })
        .join("");
      const parts = String(d.title || "").split(": ");
      const kicker = parts.length > 1 ? parts[0] : "";
      let heading = parts.length > 1 ? parts.slice(1).join(": ") : parts[0];
      heading = heading.charAt(0).toUpperCase() + heading.slice(1);
      const rows = shown
        .map(({ it, key }, i) => {
          const open = ui.open.has(key);
          const hasMore = !!(it.notes || it.place);
          const flag = i === nowIdx ? "now" : i === nextIdx && nowIdx < 0 ? "next" : "";
          const who = whoLabel(it.who);
          const meta = [
            flag ? `<span class="st st-now">${flag === "now" ? "Now" : "Next"}</span>` : "",
            status(it.status),
            who ? `<span class="who">${esc(who)}</span>` : "",
          ].join("");
          return `<li class="tl ${flag} ${mine(it.who) ? "mine" : ""} ${it.status ? "s-" + it.status : ""}">
            <div class="tl-time">${esc(it.time || "")}${it.end ? `<small>${esc(it.end)}</small>` : ""}</div>
            <div class="tl-rail"><span></span></div>
            <div class="tl-card ${hasMore ? "tappable" : ""} ${open ? "open" : ""}" ${hasMore ? `data-toggle="${key}"` : ""}>
              <div class="tl-title">${esc(it.title)}</div>
              ${meta.trim() ? `<div class="tl-meta">${meta}</div>` : ""}
              ${open ? `${it.notes ? `<div class="notes">${md(it.notes)}</div>` : ""}
                ${it.place ? `<a class="map-btn" href="${mapUrl(it.place)}" target="_blank" rel="noopener">${ICON.pin}<span>${esc(places[it.place].name)}</span></a>` : ""}` : ""}
              ${hasMore ? `<span class="chev">${ICON.chevron}</span>` : ""}
            </div>
          </li>`;
        })
        .join("");
      return `
        ${newsBanner()}
        <div class="days">${chips}</div>
        <section class="day-head">
          ${kicker ? `<div class="kicker">${esc(kicker)}</div>` : ""}
          <h2>${esc(heading)}</h2>
          ${d.summary ? `<div class="muted summary">${md(d.summary)}</div>` : ""}
        </section>
        <ol class="timeline">${rows}</ol>
        ${filterNote(items.length - shown.length)}
        ${d.night ? `<div class="night">${ICON.moon}<div><small>Tonight</small><b>${esc(d.night)}</b></div></div>` : ""}`;
    }

    const b64 = (s) => /^[A-Za-z0-9+/]+={0,2}$/.test(s || "");
    const qrImg = (b) => {
      const list = [];
      if (b64(b.qr)) list.push({ qr: b.qr, wide: !!b.qrWide });
      for (const c of b.codes || []) if (c && b64(c.qr)) list.push(c);
      if (!list.length) return "";
      const imgs = list
        .map(
          (c) =>
            `${c.label ? `<p class="qr-label">${esc(c.label)}</p>` : ""}<img class="qr${c.wide ? " bar" : ""}" alt="Ticket code" src="data:image/png;base64,${c.qr}">`
        )
        .join("");
      return `${imgs}<p class="muted small qr-note">At the counter. Carry the printed ticket too.</p>`;
    };

    function bookingsView() {
      const all = (trip.bookings || []).map((b, i) => ({ b, key: `b:${i}` }));
      const shown = all.filter(({ b }) => visible(b.who));
      const card = ({ b, key }) => {
        const open = ui.open.has(key);
        return `<article class="bk tappable ${open ? "open" : ""} ${mine(b.who) ? "mine" : ""}" data-toggle="${key}">
          <div class="bk-head"><div><div class="bk-title">${esc(b.title)}</div>${b.when ? `<div class="muted small">${esc(b.when)}</div>` : ""}</div>${status(b.status)}</div>
          ${open ? `<dl>
              ${b.who && b.who.length ? `<dt>Who</dt><dd>${esc(whoLabel(b.who))}</dd>` : ""}
              ${b.ref ? `<dt>Ref</dt><dd>${esc(b.ref)}</dd>` : ""}
              ${b.ticket ? `<dt>Ticket</dt><dd>${esc(b.ticket)}</dd>` : ""}
            </dl>${b.notes ? `<div class="notes">${md(b.notes)}</div>` : ""}${qrImg(b)}` : ""}
          <span class="chev">${ICON.chevron}</span>
        </article>`;
      };
      const done = shown.filter(({ b }) => b.status === "booked");
      const pending = shown.filter(({ b }) => b.status !== "booked");
      return `
        ${done.length ? `<h2 class="section">Booked</h2>${done.map(card).join("")}` : ""}
        ${pending.length ? `<h2 class="section">Still being arranged</h2>${pending.map(card).join("")}` : ""}
        <p class="muted small center">Tap a booking for its QR code. Carry the printed ticket too: phones are not allowed inside the temple.</p>
        ${filterNote(all.length - shown.length)}`;
    }

    function infoView() {
      const contacts = (trip.contacts || [])
        .map(
          (c) => `<a class="contact" href="${tel(c.phone)}">
            <span class="call-ic">${ICON.phone}</span>
            <span class="contact-text"><b>${esc(c.name)}</b><small>${esc([c.role, c.phone].filter(Boolean).join(" · "))}</small></span></a>`
        )
        .join("");
      const sections = (trip.info || [])
        .map((s) => `<details class="acc"><summary>${esc(s.title)}<span class="chev">${ICON.chevron}</span></summary><div class="notes">${md(s.body)}</div></details>`)
        .join("");
      const history = (trip.changes || []).length
        ? `<details class="acc"><summary>All updates<span class="chev">${ICON.chevron}</span></summary><div class="notes">${trip.changes
            .map((c) => `<p><b>${esc(c.date)}</b></p><ul>${(c.items || []).map((t) => `<li>${mdInline(t)}</li>`).join("")}</ul>`)
            .join("")}</div></details>`
        : "";
      const placeList = Object.entries(places)
        .map(([id, p]) => `<li><a href="${mapUrl(id)}" target="_blank" rel="noopener">${esc(p.name)}</a></li>`)
        .join("");
      return `
        ${contacts ? `<h2 class="section">Phone numbers</h2><div class="group">${contacts}</div>` : ""}
        <h2 class="section">Good to know</h2>
        <div class="group">${sections}${history}
          ${placeList ? `<details class="acc"><summary>All places on the map<span class="chev">${ICON.chevron}</span></summary><ul class="places">${placeList}</ul></details>` : ""}
        </div>`;
    }

    function checklistView() {
      const checks = store.get(checkKey, {});
      const hidden = (trip.checklists || []).reduce((n, l) => n + l.items.filter((it) => !visible(it.who)).length, 0);
      const lists = (trip.checklists || [])
        .map((l) => {
          const items = l.items.filter((it) => visible(it.who));
          if (!items.length) return "";
          const done = items.filter((it) => checks[`${l.id}|${it.text}`]).length;
          const rows = items
            .map((it) => {
              const k = `${l.id}|${it.text}`;
              const sub = [it.due, whoLabel(it.who)].filter(Boolean).join(" · ");
              return `<label class="ck ${checks[k] ? "done" : ""}"><input type="checkbox" data-check="${esc(k)}" ${checks[k] ? "checked" : ""}>
                <span class="box"></span><span class="ck-text">${esc(it.text)}${sub ? `<small>${esc(sub)}</small>` : ""}</span></label>`;
            })
            .join("");
          return `<section class="list">
            <div class="list-head"><h2>${esc(l.title)}</h2><span class="muted small">${done} of ${items.length}</span></div>
            <div class="progress"><span style="width:${Math.round((100 * done) / items.length)}%"></span></div>
            ${rows}</section>`;
        })
        .join("");
      return `${lists}<p class="muted small center">Ticks are saved on this phone only.</p>${filterNote(hidden)}`;
    }

    // Everything on one page for printing or saving as PDF; follows the "whose plan" choice.
    function printView() {
      const who = prefs.person ? ` · ${esc(planName())}` : "";
      const dayHtml = days
        .map((d) => {
          const rows = (d.items || [])
            .filter((it) => forPerson(it.who))
            .map(
              (it) => `<tr class="${it.status === "cancelled" ? "cancelled" : ""}">
                <td class="t">${esc(it.time || "")}${it.end ? `-${esc(it.end)}` : ""}</td>
                <td><strong>${esc(it.title)}</strong>${it.who && it.who.length ? ` <span class="small">(${esc(whoLabel(it.who))})</span>` : ""}
                ${it.status && it.status !== "booked" ? ` <span class="small">[${STATUS[it.status] || it.status}]</span>` : ""}
                ${it.notes ? `<div class="notes">${md(it.notes)}</div>` : ""}</td></tr>`
            )
            .join("");
          return `<section class="pday"><h2>${esc(d.title)}</h2><table>${rows}</table>${d.night ? `<p class="small"><strong>Night:</strong> ${esc(d.night)}</p>` : ""}</section>`;
        })
        .join("");
      const contacts = (trip.contacts || []).map((c) => `<li>${esc(c.name)}: <strong>${esc(c.phone)}</strong></li>`).join("");
      const qrCards = (trip.bookings || [])
        .filter((b) => forPerson(b.who) && qrImg(b))
        .map((b) => `<div class="pqr">${qrImg(b)}<div><strong>${esc(b.title)}</strong>${b.who && b.who.length ? `<div class="small">${esc(whoLabel(b.who))}</div>` : ""}</div></div>`)
        .join("");
      return `
        <div class="noprint print-bar">
          <button class="primary" data-act="do-print">Print / Save as PDF</button>
          <button class="ghost" data-act="print-exit">Back</button>
        </div>
        <article class="printout">
          <h1>${esc(trip.title)}</h1>
          <p class="small">${esc(trip.subtitle || "")}${who}${trip.updated ? ` · updated ${esc(trip.updated)}` : ""}</p>
          ${dayHtml}
          ${qrCards ? `<section class="pday"><h2>Ticket QR codes</h2><p class="small">Show these at the gate, and still carry the printed ticket. Phones are not allowed inside the temple.</p>${qrCards}</section>` : ""}
          ${contacts ? `<section class="pday"><h2>Phone numbers</h2><ul>${contacts}</ul></section>` : ""}
        </article>`;
    }

    function sheet() {
      if (ui.sheet === "who") {
        const btn = (id, label, cls = "") =>
          `<button class="name ${cls} ${id === prefs.person ? "on" : ""}" data-person="${esc(id)}">${esc(label)}</button>`;
        const names = [btn("", "Everyone")]
          .concat(pickGroups.map((g) => btn("g:" + g.id, g.name, "grp")))
          .concat(pickGroups.length ? [`<p class="names-label">Or one person</p>`] : [])
          .concat((trip.people || []).map((p) => btn(p.id, p.name)))
          .join("");
        return `<div class="sheet-bg" data-act="close"></div>
          <div class="sheet" role="dialog" aria-label="Whose plan">
            <div class="grab"></div>
            <h2>Whose plan should we show?</h2>
            <p class="muted">Pick a group or one person. Change it any time from the top.</p>
            <div class="names">${names}</div>
          </div>`;
      }
      if (ui.sheet === "menu") {
        return `<div class="sheet-bg" data-act="close"></div>
          <div class="sheet" role="dialog" aria-label="Menu">
            <div class="grab"></div>
            <a class="menu-row" href="${ROOT.href}?list=1">${ICON.trips}<span>My trips</span></a>
            <button class="menu-row" data-act="size">${ICON.text}<span>Text size</span><em>${SIZE_NAMES[sizeIdx()]}</em></button>
            <button class="menu-row" data-act="print">${ICON.print}<span>Print or save as PDF</span></button>
            <button class="menu-row" data-act="lock">${ICON.lock}<span>Lock this trip on this phone</span></button>
          </div>`;
      }
      return "";
    }

    function draw() {
      if (ui.printing) {
        app.innerHTML = printView();
        return;
      }
      const tabs = [
        ["plan", "Plan"],
        ["bookings", "Bookings"],
        ["info", "Info"],
        ["checklist", "Checklist"],
      ];
      const view = { plan: planView, bookings: bookingsView, info: infoView, checklist: checklistView }[prefs.tab] || planView;
      app.innerHTML = `
        <header class="hero">
          <div class="hero-row">
            <div><h1>${esc(trip.title)}</h1><div class="sub">${esc(trip.subtitle || "")}</div></div>
            <button class="icon-btn" data-act="menu" aria-label="Menu">${ICON.more}</button>
          </div>
          <button class="who-pill" data-act="who">${ICON.user}<span>${esc(planName())}</span>${ICON.chevron}</button>
        </header>
        <nav class="tabbar">${tabs
          .map(([id, name]) => `<button data-tab="${id}" class="${prefs.tab === id ? "on" : ""}">${ICON[id]}<span>${name}</span></button>`)
          .join("")}</nav>
        <main>${view()}</main>
        <p class="foot">Times are estimates${trip.updated ? ` · updated ${esc(trip.updated)}` : ""}</p>
        ${sheet()}`;
    }

    app.onclick = (e) => {
      if (e.target.closest("a")) return;
      const t = e.target.closest("[data-tab],[data-day],[data-act],[data-person],[data-toggle]");
      if (!t) return;
      let scroll = false;
      if (t.dataset.tab) {
        prefs.tab = t.dataset.tab;
        scroll = true;
      } else if (t.dataset.day) {
        prefs.day = +t.dataset.day;
        scroll = true;
      } else if (t.dataset.toggle) {
        ui.open.has(t.dataset.toggle) ? ui.open.delete(t.dataset.toggle) : ui.open.add(t.dataset.toggle);
      } else if (t.dataset.person !== undefined) {
        prefs.person = t.dataset.person;
        prefs.showAll = false;
        prefs.asked = true;
        ui.sheet = null;
      } else {
        const act = t.dataset.act;
        if (act === "toggle-all") prefs.showAll = !prefs.showAll;
        else if (act === "seen") store.set(seenKey, changeKey(trip.changes[0]));
        else if (act === "who") ui.sheet = "who";
        else if (act === "menu") ui.sheet = "menu";
        else if (act === "close") {
          ui.sheet = null;
          prefs.asked = true;
        } else if (act === "size") {
          store.set("trips:size", (sizeIdx() + 1) % SIZES.length);
          applySize();
        } else if (act === "print") {
          ui.printing = true;
          ui.sheet = null;
          scroll = true;
        } else if (act === "print-exit") {
          ui.printing = false;
          scroll = true;
        } else if (act === "do-print") return window.print();
        else if (act === "lock") {
          store.del(keyStoreName);
          return lockScreen();
        }
      }
      save();
      draw();
      if (scroll) window.scrollTo({ top: 0 });
    };
    app.onchange = (e) => {
      if (!e.target.dataset.check) return;
      const checks = store.get(checkKey, {});
      if (e.target.checked) checks[e.target.dataset.check] = true;
      else delete checks[e.target.dataset.check];
      store.set(checkKey, checks);
      draw();
    };
    draw();
  }

  start();

  // ---------- Launcher (site root) ----------
  function launcher() {
    const list = store.get("trips:list", []);
    const last = store.get("trips:last", null);
    if (!new URLSearchParams(location.search).has("list") && last && list.some((t) => t.slug === last)) {
      location.replace(new URL(`t/${last}/`, ROOT));
      return;
    }
    const cards = list
      .map(
        (t) => `<li class="trip-card">
          <a href="${new URL(`t/${t.slug}/`, ROOT).href}"><b>${esc(t.title)}</b><small>${esc(t.subtitle)}</small></a>
          <button class="ghost small" data-remove="${esc(t.slug)}">Remove</button></li>`
      )
      .join("");
    app.innerHTML = `
      <div class="welcome wide">
        <img class="app-icon" src="${new URL("icons/icon-192.png", ROOT).href}" alt="">
        <h1>My trips</h1>
        <p class="muted">Trips you've opened on this phone.</p>
        ${cards ? `<ul class="trip-list">${cards}</ul>` : `<p class="muted">No trips here yet.</p>`}
        <form class="open-link" id="open">
          <label for="link"><b>Open a trip</b><small>Paste the trip link from WhatsApp.</small></label>
          <input id="link" type="url" inputmode="url" autocomplete="off" placeholder="https://…/t/…" required>
          <button type="submit" class="primary">Open</button>
          <p class="error" id="linkerr"></p>
        </form>
      </div>`;
    $("#open").addEventListener("submit", (e) => {
      e.preventDefault();
      const text = $("#link").value.trim();
      const m = text.match(/\/t\/([a-z0-9]{6,})/i) || text.match(/^([a-z0-9]{6,})$/i);
      if (!m) {
        $("#linkerr").textContent = "That doesn't look like a trip link. Copy the whole link from WhatsApp.";
        return;
      }
      location.href = new URL(`t/${m[1].toLowerCase()}/`, ROOT).href;
    });
    app.onclick = (e) => {
      const s = e.target.dataset.remove;
      if (!s || !confirm("Remove this trip from this phone? You'll need the link and password to open it again.")) return;
      store.set("trips:list", store.get("trips:list", []).filter((t) => t.slug !== s));
      ["key", "prefs", "checks", "seen"].forEach((k) => store.del(`trip:${k}:${s}`));
      if (store.get("trips:last", null) === s) store.del("trips:last");
      launcher();
    };
  }
})();
