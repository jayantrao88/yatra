(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const app = $("#app");
  const ROOT = new URL(document.body.dataset.root || "./", location.href);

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
  const applySize = () => (document.documentElement.style.fontSize = SIZES[store.get("trips:size", 0) % SIZES.length] + "px");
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
      app.innerHTML = `<div class="lock"><p>This page needs a secure (https) link. Open the link your organiser sent.</p></div>`;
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
      <form class="lock" id="unlock">
        <h1>Family trip</h1>
        <p>Enter the trip password your organiser shared.</p>
        <input type="password" id="pw" autocomplete="current-password" placeholder="Password" required autofocus>
        <label class="check"><input type="checkbox" id="rem" checked> Remember on this phone</label>
        <button type="submit" class="primary">Open trip</button>
        <p class="error" id="err">${esc(error || "")}</p>
        <p class="small"><a href="${ROOT.href}?list=1">My trips</a></p>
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
    const prefKey = `trip:prefs:${slug}`;
    const checkKey = `trip:checks:${slug}`;
    const seenKey = `trip:seen:${slug}`;
    const now = tripNow(trip.timezone);
    const today = now.date;
    let printing = false;
    const todayIdx = (trip.days || []).findIndex((d) => d.date === today);
    const prefs = Object.assign({ tab: "plan", person: "", showAll: false, day: 0 }, store.get(prefKey, {}));
    if (todayIdx >= 0) prefs.day = todayIdx;
    if (prefs.day >= (trip.days || []).length) prefs.day = 0;
    const save = () => store.set(prefKey, { tab: prefs.tab, person: prefs.person, showAll: prefs.showAll, day: prefs.day });

    const forPerson = (who) => {
      if (!prefs.person || !who || !who.length) return true;
      return who.includes(prefs.person) || who.some((g) => groups[g] && groups[g].members.includes(prefs.person));
    };
    const whoLabel = (who) =>
      !who || !who.length ? "" : who.map((w) => (groups[w] ? groups[w].name : people[w] ? people[w].name : w)).join(", ");
    const mapUrl = (id) =>
      places[id] ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(places[id].q || places[id].name)}` : "";
    const mins = (t) => {
      const m = String(t || "").match(/(\d{1,2}):(\d{2})/);
      return m ? +m[1] * 60 + +m[2] : null;
    };
    const badge = (s) => (s && STATUS[s] ? `<span class="badge s-${s}">${STATUS[s]}</span>` : "");
    const tel = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");

    function hiddenNote(hidden) {
      if (!prefs.person) return "";
      if (prefs.showAll) return `<p class="hidden-note"><button class="link" data-act="toggle-all">Show only ${esc(people[prefs.person].name)}'s plan</button></p>`;
      return hidden ? `<p class="hidden-note">${hidden} item${hidden > 1 ? "s" : ""} for others hidden. <button class="link" data-act="toggle-all">Show all</button></p>` : "";
    }
    const visible = (who) => prefs.showAll || forPerson(who);
    const mine = (who) => prefs.person && who && who.length && forPerson(who);

    function planView() {
      const days = trip.days || [];
      const d = days[prefs.day];
      if (!d) return "<p>No days yet.</p>";
      const items = d.items || [];
      const shown = items.filter((it) => visible(it.who));
      const hidden = items.length - shown.length;
      let nowIdx = -1, nextIdx = -1;
      if (d.date === today) {
        const nowM = tripNow(trip.timezone).mins;
        shown.forEach((it, i) => {
          const s = mins(it.time), e = mins(it.end);
          if (s != null && s <= nowM && (e != null ? nowM < e : i === shown.length - 1 || mins(shown[i + 1].time) > nowM)) nowIdx = i;
          if (nextIdx < 0 && s != null && s > nowM) nextIdx = i;
        });
      }
      const chips = days
        .map((x, i) => `<button class="chip ${i === prefs.day ? "on" : ""} ${x.date === today ? "today" : ""}" data-day="${i}">${esc(x.label)}</button>`)
        .join("");
      const rows = shown
        .map((it, i) => {
          const cls = [i === nowIdx ? "now" : "", i === nextIdx && nowIdx < 0 ? "next" : "", mine(it.who) ? "mine" : "", it.status === "optional" ? "opt" : "", it.status === "cancelled" ? "cancelled" : ""].join(" ");
          const tag = i === nowIdx ? `<span class="badge s-now">Now</span>` : i === nextIdx && nowIdx < 0 ? `<span class="badge s-now">Next</span>` : "";
          const who = whoLabel(it.who);
          const map = it.place ? `<a class="maplink" href="${mapUrl(it.place)}" target="_blank" rel="noopener">Map: ${esc(places[it.place].name)}</a>` : "";
          return `<li class="item ${cls}">
            <div class="time">${esc(it.time || "")}${it.end ? `<span>${esc(it.end)}</span>` : ""}</div>
            <div class="body">
              <div class="title">${esc(it.title)}</div>
              <div class="meta">${tag}${who ? `<span class="who">${esc(who)}</span>` : ""}${badge(it.status)}</div>
              ${it.notes ? `<div class="notes">${md(it.notes)}</div>` : ""}
              ${map}
            </div></li>`;
        })
        .join("");
      return `
        ${changesBanner()}
        <div class="chips">${chips}</div>
        <section class="day">
          <h2>${esc(d.title)}</h2>
          ${d.summary ? `<div class="summary">${md(d.summary)}</div>` : ""}
          <ol class="items">${rows}</ol>
          ${hiddenNote(hidden)}
          ${d.night ? `<p class="night"><strong>Night:</strong> ${esc(d.night)}</p>` : ""}
        </section>`;
    }

    function bookingsView() {
      const all = trip.bookings || [];
      const shown = all.filter((b) => visible(b.who));
      const cards = shown
        .map(
          (b) => `<article class="card ${mine(b.who) ? "mine" : ""}">
            <div class="card-head"><h3>${esc(b.title)}</h3>${badge(b.status)}</div>
            ${b.when ? `<div class="when">${esc(b.when)}</div>` : ""}
            <dl>
              ${b.who && b.who.length ? `<dt>Who</dt><dd>${esc(whoLabel(b.who))}</dd>` : ""}
              ${b.ref ? `<dt>Ref</dt><dd>${esc(b.ref)}</dd>` : ""}
              ${b.ticket ? `<dt>Ticket</dt><dd>${esc(b.ticket)}</dd>` : ""}
            </dl>
            ${b.notes ? `<div class="notes">${md(b.notes)}</div>` : ""}
          </article>`
        )
        .join("");
      return `<p class="small">Reference numbers are partly hidden on purpose. The full tickets are with the person named under "Ticket".</p>${cards}${hiddenNote(all.length - shown.length)}`;
    }

    function infoView() {
      const contacts = (trip.contacts || [])
        .map((c) => `<li><a class="call" href="${tel(c.phone)}">${esc(c.phone)}</a><div><strong>${esc(c.name)}</strong>${c.role ? `<span class="small"> · ${esc(c.role)}</span>` : ""}</div></li>`)
        .join("");
      const sections = (trip.info || [])
        .map((s, i) => `<details ${i === 0 ? "open" : ""}><summary>${esc(s.title)}</summary><div class="notes">${md(s.body)}</div></details>`)
        .join("");
      const placeList = Object.entries(places)
        .map(([id, p]) => `<li><a href="${mapUrl(id)}" target="_blank" rel="noopener">${esc(p.name)}</a></li>`)
        .join("");
      return `
        ${contacts ? `<section><h2>Phone numbers</h2><ul class="contacts">${contacts}</ul></section>` : ""}
        <section><h2>Good to know</h2>${sections}${historyView()}</section>
        ${placeList ? `<details><summary>All places (open in Maps)</summary><ul class="places">${placeList}</ul></details>` : ""}`;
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
              return `<li><label class="check ${checks[k] ? "done" : ""}"><input type="checkbox" data-check="${esc(k)}" ${checks[k] ? "checked" : ""}>
                <span>${esc(it.text)}${it.due || it.who ? `<span class="small"> ${[it.due, whoLabel(it.who)].filter(Boolean).map(esc).join(" · ")}</span>` : ""}</span></label></li>`;
            })
            .join("");
          return `<section><h2>${esc(l.title)} <span class="small">${done}/${items.length}</span></h2><ul class="checklist">${rows}</ul></section>`;
        })
        .join("");
      return `<p class="small">Ticks are saved on this phone only.</p>${lists}${hiddenNote(hidden)}`;
    }

    // trip.changes is newest first: [{ date, items: [...] }]. The banner shows the newest until dismissed.
    function changesBanner() {
      const latest = (trip.changes || [])[0];
      if (!latest || store.get(seenKey, "") === latest.date) return "";
      return `<div class="changes"><strong>What changed (${esc(latest.date)})</strong>
        <ul>${(latest.items || []).map((t) => `<li>${md(t).replace(/^<p>|<\/p>$/g, "")}</li>`).join("")}</ul>
        <button class="link" data-act="seen">Got it</button></div>`;
    }

    function historyView() {
      const all = trip.changes || [];
      if (!all.length) return "";
      return `<details><summary>All changes</summary>${all
        .map((c) => `<p><strong>${esc(c.date)}</strong></p><ul>${(c.items || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`)
        .join("")}</details>`;
    }

    // Everything on one page for printing or saving as PDF; follows the "Show plan for" choice.
    function printView() {
      const who = prefs.person ? ` · plan for ${esc(people[prefs.person].name)}` : "";
      const days = (trip.days || [])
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
      return `
        <div class="noprint print-bar">
          <button class="primary" data-act="do-print">Print / Save as PDF</button>
          <button class="ghost" data-act="print-exit">Back</button>
        </div>
        <article class="printout">
          <h1>${esc(trip.title)}</h1>
          <p class="small">${esc(trip.subtitle || "")}${who}${trip.updated ? ` · updated ${esc(trip.updated)}` : ""}</p>
          ${days}
          ${contacts ? `<section class="pday"><h2>Phone numbers</h2><ul>${contacts}</ul></section>` : ""}
        </article>`;
    }

    function draw() {
      if (printing) {
        app.innerHTML = printView();
        return;
      }
      const tabs = [
        ["plan", "Plan"],
        ["bookings", "Bookings"],
        ["info", "Info"],
        ["checklist", "Checklist"],
      ];
      const personOpts = [`<option value="">Everyone</option>`]
        .concat((trip.people || []).map((p) => `<option value="${esc(p.id)}" ${p.id === prefs.person ? "selected" : ""}>${esc(p.name)}</option>`))
        .join("");
      const view = { plan: planView, bookings: bookingsView, info: infoView, checklist: checklistView }[prefs.tab] || planView;
      app.innerHTML = `
        <header class="top">
          <div class="top-row">
            <a class="ghost" href="${ROOT.href}?list=1">My trips</a>
            <span class="top-actions">
              <button class="ghost" data-act="size" aria-label="Text size">A+</button>
              <button class="ghost" data-act="print">Print</button>
              <button class="ghost" data-act="lock">Lock</button>
            </span>
          </div>
          <h1>${esc(trip.title)}</h1>
          <div class="sub">${esc(trip.subtitle || "")}${trip.updated ? ` · updated ${esc(trip.updated)}` : ""}</div>
          <label class="person">Show plan for <select id="person">${personOpts}</select></label>
        </header>
        <nav class="tabs">${tabs.map(([id, name]) => `<button data-tab="${id}" class="${prefs.tab === id ? "on" : ""}">${name}</button>`).join("")}</nav>
        <main>${view()}</main>
        <footer>Times are estimates. Changes are announced in the family WhatsApp group.</footer>`;
    }

    app.onclick = (e) => {
      const t = e.target.closest("[data-tab],[data-day],[data-act]");
      if (!t) return;
      if (t.dataset.tab) prefs.tab = t.dataset.tab;
      else if (t.dataset.day) prefs.day = +t.dataset.day;
      else if (t.dataset.act === "toggle-all") prefs.showAll = !prefs.showAll;
      else if (t.dataset.act === "seen") store.set(seenKey, trip.changes[0].date);
      else if (t.dataset.act === "size") {
        store.set("trips:size", (store.get("trips:size", 0) + 1) % SIZES.length);
        applySize();
      } else if (t.dataset.act === "print") printing = true;
      else if (t.dataset.act === "print-exit") printing = false;
      else if (t.dataset.act === "do-print") return window.print();
      else if (t.dataset.act === "lock") {
        store.del(keyStoreName);
        return lockScreen();
      }
      save();
      draw();
      if (t.dataset.tab || t.dataset.day || t.dataset.act === "print" || t.dataset.act === "print-exit") window.scrollTo({ top: 0 });
    };
    app.onchange = (e) => {
      if (e.target.id === "person") {
        prefs.person = e.target.value;
        prefs.showAll = false;
      } else if (e.target.dataset.check) {
        const checks = store.get(checkKey, {});
        if (e.target.checked) checks[e.target.dataset.check] = true;
        else delete checks[e.target.dataset.check];
        store.set(checkKey, checks);
      }
      save();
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
        (t) => `<li class="card trip">
          <a href="${new URL(`t/${t.slug}/`, ROOT).href}"><h3>${esc(t.title)}</h3><div class="small">${esc(t.subtitle)}</div></a>
          <button class="ghost" data-remove="${esc(t.slug)}">Remove</button></li>`
      )
      .join("");
    app.innerHTML = `
      <header class="top"><h1>My trips</h1><div class="sub">Only trips opened on this phone are listed.</div></header>
      <main>
        ${cards ? `<ul class="trips">${cards}</ul>` : `<p>No trips here yet.</p>`}
        <form class="card open-link" id="open">
          <label for="link"><strong>Open a trip</strong><br><span class="small">Paste the trip link from WhatsApp.</span></label>
          <input id="link" type="url" inputmode="url" autocomplete="off" placeholder="https://…/t/…" required>
          <button type="submit" class="primary">Open</button>
          <p class="error" id="linkerr"></p>
        </form>
      </main>`;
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
