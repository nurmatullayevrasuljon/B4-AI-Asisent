(function () {
  var KEY = "";
  var current = null;
  var $ = function (id) { return document.getElementById(id); };

  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ "x-api-key": KEY, "Content-Type": "application/json" }, opts.headers || {});
    return fetch("/admin/api" + path, opts).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; });
    });
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function when(ms) { return new Date(ms).toLocaleString(); }
  function title(c) { return c.name || (c.username ? "@" + c.username : "chat " + c.chatId); }

  function loadList() {
    api("/customers?limit=100&sort=lead&level=" + encodeURIComponent($("lvl").value) + "&q=" + encodeURIComponent($("q").value)).then(function (d) {
      var box = $("list"); box.textContent = "";
      d.customers.forEach(function (c) {
        var row = el("div", "cust" + (current === c.id ? " sel" : ""));
        var t = el("div", "", title(c) + " ");
        var icon = { HOT: "🔥", WARM: "🌤", COLD: "❄️" }[c.lead.level] || "";
        t.insertBefore(document.createTextNode(icon + " "), t.firstChild);
        t.appendChild(el("span", "badge lead-" + c.lead.level, c.lead.score + "/100"));
        t.appendChild(document.createTextNode(" "));
        t.appendChild(el("span", "badge" + (c.mode === "OWNER_MODE" ? " owner" : ""), c.mode === "OWNER_MODE" ? "EGASI" : "BOT"));
        t.appendChild(document.createTextNode(" "));
        t.appendChild(el("span", "badge", c.channel === "business" ? "Business" : "Telegram"));
        row.appendChild(t);
        row.appendChild(el("small", "", when(c.lastMessageAt) + " · " + (c.lastText || "")));
        row.onclick = function () { open(c.id); };
        box.appendChild(row);
      });
      if (!d.customers.length) box.appendChild(el("div", "cust", "Mijozlar yo'q"));
    }).catch(function (e) { $("err").textContent = e.message; });
  }

  function open(id) {
    current = id;
    api("/customers/" + id + "/messages?limit=200").then(function (d) {
      var bar = $("bar"); bar.textContent = "";
      bar.appendChild(el("b", "", title(d.customer)));
      bar.appendChild(el("span", "badge", "Rejim: " + d.customer.mode));
      var next = d.customer.mode === "OWNER_MODE" ? "BOT_ACTIVE" : "OWNER_MODE";
      var b = el("button", "primary", next === "OWNER_MODE" ? "Men o'zim yozaman (bot jim)" : "Botni yoqish");
      b.onclick = function () { api("/customers/" + id + "/mode", { method: "POST", body: JSON.stringify({ mode: next }) }).then(function () { open(id); loadList(); }); };
      bar.appendChild(b);
      var r = el("button", "", "Yangilash"); r.onclick = function () { open(id); }; bar.appendChild(r);
      var L = d.customer.lead;
      var info = el("div", "", "Ehtimol: " + L.level + " (" + L.score + "/100)" + (L.interest && L.interest.title ? " · " + L.interest.title + (L.interest.storageGb ? " " + L.interest.storageGb + "GB" : "") : "") + (L.reasons.length ? " · " + L.reasons.join("; ") : ""));
      info.style.cssText = "font-size:12px;color:var(--muted);flex-basis:100%";
      bar.style.flexWrap = "wrap"; bar.appendChild(info);
      var box = $("msgs"); box.textContent = "";
      d.messages.forEach(function (m) {
        if (m.type === "silent") return;
        var who = { customer: "Mijoz", bot: "Bot", owner: "Egasi" }[m.sender];
        var x = el("div", "m " + m.sender);
        x.appendChild(el("small", "", who + " · " + when(m.at) + " · " + m.channel + (m.type !== "text" ? " · " + m.type : "") + (m.note ? " · " + m.note : "")));
        x.appendChild(document.createTextNode(m.text || "[" + m.type + "]"));
        box.appendChild(x);
      });
      box.scrollTop = box.scrollHeight;
    }).catch(function (e) { $("err").textContent = e.message; });
  }

  $("go").onclick = function () {
    KEY = $("key").value;
    api("/customers?limit=1").then(function () {
      $("login").hidden = true; $("app").hidden = false; $("q").hidden = false; $("lvl").hidden = false; $("out").hidden = false;
      loadList(); setInterval(loadList, 15000);
    }).catch(function () { $("err").textContent = "Kalit noto'g'ri yoki panel o'chiq."; });
  };
  $("key").onkeydown = function (e) { if (e.key === "Enter") $("go").onclick(); };
  $("q").oninput = loadList;
  $("lvl").onchange = loadList;
  $("out").onclick = function () { KEY = ""; location.reload(); };
})();
