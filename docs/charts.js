// Small bar charts out of plain elements: hover and keyboard focus show a tooltip.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || "", textContent: text ?? "" });

function tip(node, text) {
  const box = $("tip");
  const show = (x, y) => {
    box.textContent = text;
    box.style.display = "block";
    box.style.left = Math.max(8, Math.min(x + 14, innerWidth - box.offsetWidth - 8)) + "px";
    box.style.top = Math.max(8, Math.min(y + 14, innerHeight - box.offsetHeight - 8)) + "px";
  };
  node.tabIndex = 0;
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", text.replaceAll("\n", ", "));
  node.onpointermove = (e) => show(e.clientX, e.clientY);
  node.onfocus = () => { const r = node.getBoundingClientRect(); show(r.left, r.bottom - 8); };
  node.onpointerleave = node.onblur = () => { box.style.display = "none"; };
}

// rows: {label, sub, value, text, tip, to}. With `to`, draws value -> to as a dot range.
function bars(id, rows) {
  const max = Math.max(...rows.map((r) => r.to ?? r.value)) || 1;
  for (const r of rows) {
    const row = el("div", "row"), name = el("div", "", r.label), plot = el("div", "plot"), at = (v) => (v / max) * 98 + "%";
    if (r.sub) name.append(el("small", "", r.sub));
    if (r.to === undefined) {
      const bar = el("div", "bar"); bar.style.width = at(r.value); plot.append(bar);
    } else {
      const line = el("div", "span"), a = el("div", "dot"), b = el("div", "dot open");
      line.style.left = a.style.left = at(r.value);
      line.style.width = ((r.to - r.value) / max) * 98 + "%";
      b.style.left = at(r.to);
      plot.append(line, a, b);
    }
    row.append(name, plot, el("div", "v", r.text));
    tip(row, r.tip);
    $(id).append(row);
  }
}

function columns(id, rows) {
  const max = Math.max(...rows.map((r) => r.value)) || 1, plot = el("div", "cols"), ticks = el("div", "ticks");
  for (const r of rows) {
    const col = el("div", "col", r.text), bar = el("i");
    bar.style.height = (r.value / max) * 86 + "%";
    col.append(bar);
    tip(col, r.tip);
    plot.append(col);
    ticks.append(el("span", "", r.label));
  }
  $(id).append(plot, ticks);
}

function table(id, rows, heads) {
  const d = el("details"), wrap = el("div", "scroll"), t = el("table"), head = t.createTHead().insertRow(), body = t.createTBody();
  for (const h of Object.values(heads)) head.append(el("th", "", h));
  for (const r of rows) {
    const tr = body.insertRow();
    for (const k of Object.keys(heads)) tr.insertCell().textContent = typeof r[k] === "number" ? r[k].toLocaleString("en-US", { maximumFractionDigits: 3 }) : r[k] ?? "";
  }
  wrap.append(t);
  d.append(el("summary", "", "Show the numbers"), wrap);
  $(id).append(d);
}
