import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import MagicBento from "./magic-bento/MagicBento.jsx";
import { days, tokens, within } from "./stats.js";

const T = D.total;
const KIND = { input: "Fresh input", write_5m: "Cache write, 5 min", write_1h: "Cache write, 1 hour", cache_read: "Cache read", output: "Output" };
const int = (n) => n.toLocaleString("en-US");
const usd = (n) => "$" + (n && n < 0.1 ? n.toFixed(3) : n.toFixed(2));
const pct = (n) => (n && n < 0.1 ? (n * 100).toFixed(1) : Math.round(n * 100)) + "%";
const mil = (n) => (n < 1e5 ? int(n) : (n / 1e6).toFixed(1) + "M");
const sec = (n) => n.toFixed(1) + " s";
const date = (day) => new Date(day + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

const useMedia = (query) =>
  useSyncExternalStore(
    (changed) => { const m = matchMedia(query); m.addEventListener("change", changed); return () => m.removeEventListener("change", changed); },
    () => matchMedia(query).matches,
  );

// Hover text for a mark. Every value is also printed on the card or in the table below.
const hide = () => { document.getElementById("tip").style.display = "none"; };
const tip = (text) => ({
  onPointerMove: (e) => {
    const box = document.getElementById("tip");
    box.textContent = text;
    box.style.display = "block";
    box.style.left = Math.max(8, Math.min(e.clientX + 14, innerWidth - box.offsetWidth - 8)) + "px";
    box.style.top = Math.max(8, Math.min(e.clientY + 14, innerHeight - box.offsetHeight - 8)) + "px";
  },
  onPointerLeave: hide,
});

function Choice({ label, options, value, onChange }) {
  return (
    <fieldset className="choice">
      <legend className="sr">{label}</legend>
      {options.map((o) => (
        <label key={o}>
          <input type="radio" name={label} checked={o === value} onChange={() => onChange(o)} />
          <span>{o}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Bar({ label, sub, share, value, text }) {
  return (
    <li className="bar" {...tip(text)}>
      <span className="name">{label}{sub && <small>{sub}</small>}</span>
      <span className="track"><i style={{ width: share * 100 + "%" }} /></span>
      <span className="value">{value}</span>
    </li>
  );
}

function useTween(target) {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [value, setValue] = useState(target);
  const now = useRef(target);
  useEffect(() => {
    const from = now.current;
    if (from === target) return;
    let frame;
    const start = performance.now();
    const step = (t) => {
      const k = still ? 1 : Math.min(1, Math.max(0, (t - start) / 700));
      now.current = k === 1 ? target : from + (target - from) * (1 - (1 - k) ** 4);
      setValue(now.current);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, still]);
  return value;
}

function Caching() {
  const [on, setOn] = useState(true);
  const target = on ? T.cost_usd : D.uncached_usd;
  const shown = useTween(target);
  return (
    <div className="caching" data-on={on || undefined}>
      <h1>Prompt caching cuts the API price of my AI work by {pct(1 - T.cost_usd / D.uncached_usd)}</h1>
      <button type="button" role="switch" aria-checked={on} className="switch" onClick={() => setOn(!on)}>
        <i aria-hidden="true" />Caching {on ? "on" : "off"}
      </button>
      <p className="price" aria-hidden="true">{usd(shown)}</p>
      <p className="sr" role="status">{usd(target)} with caching {on ? "on" : "off"}</p>
      <div className="meter" aria-hidden="true"><i style={{ width: (shown / D.uncached_usd) * 100 + "%" }} /></div>
      <p className="note">List price for the same {int(T.replies)} replies. I pay a flat subscription, so nobody billed me this.</p>
    </div>
  );
}

function Counting() {
  const [how, setHow] = useState("Once");
  const once = tokens(T), n = how === "Once" ? once : D.line_sum_tokens;
  return (
    <>
      <h2>Tokens</h2>
      <Choice label="Count each reply" options={["Once", "Every line"]} value={how} onChange={setHow} />
      <p className="figure" aria-live="polite">{mil(n)}</p>
      <p className="note">
        {how === "Once" ? "Each reply counted one time." : `The log repeats a reply on several lines, so this is ${(n / once).toFixed(1)} times too high.`}
      </p>
    </>
  );
}

function Helpers() {
  const s = D.source.find((r) => r.source === "subagent");
  const rows = [["of the replies", s.replies / T.replies], ["of the cost", s.cost_usd / T.cost_usd]];
  return (
    <>
      <h2>Helper agents</h2>
      <ul className="pairs">
        {rows.map(([label, share]) => (
          <li key={label} {...tip(`${int(s.replies)} replies, ${usd(s.cost_usd)}`)}>
            <b>{Math.round(share * 100)}%</b> {label}
            <span className="track"><i style={{ width: share * 100 + "%" }} /></span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Waits() {
  const [i, setI] = useState(2);
  const bins = D.latency, stop = bins[i].to_s, done = within(bins, stop), top = Math.max(...bins.map((b) => b.replies));
  const said = `${pct(done / T.timed)} of replies are finished within ${stop} seconds`;
  return (
    <>
      <h2>How long replies take</h2>
      <p className="said"><b>{pct(done / T.timed)}</b> of replies are finished within <b>{stop} s</b></p>
      <div className="hist" style={{ "--bins": bins.length }}>
        <div className="cols" aria-hidden="true">
          {bins.map((b, k) => (
            <div key={k} data-in={k <= i || undefined} {...tip(`${b.to_s ? `${b.from_s} to ${b.to_s}` : `Over ${b.from_s}`} seconds\n${int(b.replies)} replies, ${pct(b.replies / T.timed)}`)}>
              {b.replies}<i style={{ height: (b.replies / top) * 86 + "%" }} />
            </div>
          ))}
        </div>
        <input type="range" min="0" max={bins.length - 2} value={i} onChange={(e) => setI(+e.target.value)} aria-label="Seconds you are willing to wait" aria-valuetext={said} />
        <div className="stops" aria-hidden="true">
          {bins.slice(0, -1).map((b, k) => <span key={k} data-in={k === i || undefined} style={{ left: ((k + 1) / bins.length) * 100 + "%" }}>{b.to_s}</span>)}
        </div>
      </div>
      <p className="note">Drag to set how many seconds you would wait. {int(T.timed)} of {int(T.replies)} replies could be timed.</p>
    </>
  );
}

function Money() {
  const [by, setBy] = useState("Cost");
  const all = by === "Cost" ? T.cost_usd : tokens(T);
  const rows = D.cost_split.map((r) => ({ ...r, n: by === "Cost" ? r.cost_usd : T[r.kind] }));
  const top = Math.max(...rows.map((r) => r.n));
  return (
    <>
      <div className="head"><h2>Where the money goes</h2><Choice label="Show kinds by" options={["Cost", "Tokens"]} value={by} onChange={setBy} /></div>
      <ul className="bars">
        {rows.map((r) => (
          <Bar key={r.kind} label={KIND[r.kind]} share={r.n / top} value={by === "Cost" ? usd(r.n) : mil(r.n)}
            text={`${KIND[r.kind]}\n${usd(r.cost_usd)}, ${pct(r.cost_usd / T.cost_usd)} of cost\n${int(T[r.kind])} tokens, ${pct(T[r.kind] / tokens(T))} of tokens`} />
        ))}
      </ul>
    </>
  );
}

function Models({ model, pick }) {
  const rows = [{ ...T, model: null }, ...D.models];
  return (
    <>
      <h2>Cost by model</h2>
      <p className="note">Pick one to see it on the days chart.</p>
      <div className="models" role="group" aria-label="Model to show per day">
        {rows.map((r) => (
          <button type="button" key={r.model} aria-pressed={model === r.model} onClick={() => pick(r.model)}>
            <span className="name">{r.model ?? "All models"}</span>
            <span className="track"><i style={{ width: (r.cost_usd / T.cost_usd) * 100 + "%" }} /></span>
            <span className="value">{usd(r.cost_usd)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Days({ model }) {
  const r = D.models.find((m) => m.model === model) ?? T, list = days(D.daily, model), top = Math.max(...list.map((d) => d.all));
  const facts = [
    ["Replies", int(r.replies)],
    ["Tokens", mil(tokens(r))],
    ["Half finish within", r.timed ? sec(r.p50_s) : "not timed"],
    ["95% finish within", r.timed ? sec(r.p95_s) : "not timed"],
  ];
  return (
    <>
      <div className="head"><h2>Cost per day</h2><span className="who" aria-live="polite">{model ?? "All models"}, {usd(r.cost_usd)}</span></div>
      <div className="days" role="img" aria-label={list.map((d) => `${date(d.day)}: ${usd(d.part)}${model ? ` of ${usd(d.all)}` : ""}`).join(", ")}>
        {list.map((d) => (
          <div key={d.day} {...tip(`${date(d.day)}\n${model ? `${model}: ${usd(d.part)}\nAll models: ` : ""}${usd(d.all)}`)}>
            <div className="well">
              <div className="day" style={{ height: (d.all / top) * 100 + "%" }}><i style={{ height: (d.part / d.all) * 100 + "%" }} /></div>
            </div>
            <b>{usd(d.part)}</b>{date(d.day)}
          </div>
        ))}
      </div>
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </>
  );
}

function Tools() {
  const [by, setBy] = useState("Share");
  const of = (r) => (by === "Share" ? r.error_rate : r.errors);
  const rows = D.tools.filter((r) => r.calls >= 20).sort((a, b) => of(b) - of(a) || b.calls - a.calls), top = of(rows[0]) || 1;
  return (
    <>
      <div className="head"><h2>Tool calls that failed</h2><Choice label="Show failures by" options={["Share", "Count"]} value={by} onChange={setBy} /></div>
      <ul className="bars tools">
        {rows.map((r) => (
          <Bar key={r.tool} label={r.tool} sub={`${int(r.calls)} calls`} share={of(r) / top} value={by === "Share" ? pct(r.error_rate) : int(r.errors)}
            text={`${r.tool}\n${r.errors} of ${int(r.calls)} calls failed`} />
        ))}
      </ul>
      <p className="note">{int(D.tool_errors)} of {int(D.tool_calls)} calls failed. Tools with fewer than 20 calls are only in the table.</p>
    </>
  );
}

function Speed({ model }) {
  const rows = D.models.filter((r) => r.timed), top = Math.max(...rows.map((r) => r.p95_s)), at = (s) => (s / top) * 100 + "%";
  return (
    <>
      <div className="head"><h2>Wait per reply, by model</h2><span className="key"><i />half <i className="open" />95%</span></div>
      <ul className="bars">
        {rows.map((r) => (
          <li className="bar" key={r.model} data-dim={(model && model !== r.model) || undefined} {...tip(`${r.model}, ${int(r.timed)} timed replies\nHalf finish within ${sec(r.p50_s)}\n95% finish within ${sec(r.p95_s)}`)}>
            <span className="name">{r.model}</span>
            <span className="range"><s style={{ left: at(r.p50_s), right: `calc(100% - ${at(r.p95_s)})` }} /><i style={{ left: at(r.p50_s) }} /><i className="open" style={{ left: at(r.p95_s) }} /></span>
            <span className="value">{r.p50_s.toFixed(1)} / {sec(r.p95_s)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const TABLES = {
  Days: { rows: D.daily, csv: "daily", cols: { day: "Day", model: "Model", replies: "Replies", cache_read: "Cache read", output: "Output", cost_usd: "Cost $" } },
  Models: { rows: D.models, csv: "models", cols: { model: "Model", replies: "Replies", input: "Input", cache_read: "Cache read", output: "Output", cost_usd: "Cost $", timed: "Timed", p50_s: "p50 s", p95_s: "p95 s" } },
  Money: { rows: D.cost_split.map((r) => ({ kind: KIND[r.kind], tokens: T[r.kind], cost_usd: r.cost_usd })), csv: "cost_split", cols: { kind: "Kind", tokens: "Tokens", cost_usd: "Cost $" } },
  Waits: { rows: D.latency.map((r) => ({ span: r.to_s ? `${r.from_s} to ${r.to_s}` : `over ${r.from_s}`, replies: r.replies })), csv: "latency", cols: { span: "Seconds", replies: "Replies" } },
  Tools: { rows: D.tools, csv: "tools", cols: { tool: "Tool", calls: "Calls", errors: "Failed", error_rate: "Failed share" } },
};

function Numbers() {
  const [name, setName] = useState("Days");
  const { rows, csv, cols } = TABLES[name];
  const show = (key, v) => (v == null ? "not timed" : typeof v !== "number" ? v : key === "error_rate" ? pct(v) : key === "cost_usd" ? v.toFixed(2) : int(v));
  return (
    <section className="numbers">
      <div className="head"><h2>The same numbers as a table</h2><Choice label="Table to show" options={Object.keys(TABLES)} value={name} onChange={setName} /></div>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${name} table`}>
        <table>
          <thead><tr>{Object.values(cols).map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{Object.keys(cols).map((k) => <td key={k}>{show(k, r[k])}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <a href={`data/${csv}.csv`} download>Download this table (CSV)</a>
    </section>
  );
}

function App() {
  const [model, pick] = useState(null);
  const dark = useMedia("(prefers-color-scheme: dark)"), wide = useMedia("(min-width: 900px)");
  const study = (
    <>
      <h2>How I measured this</h2>
      <p className="note">The case study covers the double counting, the price check and what three days of one person's work cannot tell you.</p>
      <span className="go">Read the case study
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
      </span>
    </>
  );
  const items = [
    { id: "caching", colSpan: 2, rowSpan: 2, content: <Caching /> },
    { id: "tokens", content: <Counting /> },
    { id: "helpers", content: <Helpers /> },
    { id: "waits", colSpan: 2, rowSpan: 2, content: <Waits /> },
    { id: "money", colSpan: 2, content: <Money /> },
    { id: "models", colSpan: 2, rowSpan: 2, content: <Models model={model} pick={pick} /> },
    { id: "days", colSpan: 2, rowSpan: 2, content: <Days model={model} /> },
    { id: "tools", colSpan: 2, rowSpan: 2, content: <Tools /> },
    { id: "speed", colSpan: 2, content: <Speed model={model} /> },
    { id: "study", colSpan: 2, href: "case-study.html", content: study },
  ];
  return (
    <>
      <MagicBento items={items} rowHeight={212} gap={12} radius={16} theme={dark ? "dark" : "light"} glowColor={dark ? "#7da2ff" : "#1d4ed8"} textAutoHide={false} intro={wide}
        style={{ "--mb-surface": "var(--card)", "--mb-edge": "var(--rule)", "--mb-ink": "var(--ink)", "--mb-muted": "var(--ink-2)", "--mb-shadow": "none", "--mb-highlight": "transparent", "--mb-focus": "var(--proj)" }} />
      <Numbers />
    </>
  );
}

const range = [D.daily[0].day, D.daily.at(-1).day].map(date).join(" to ");
document.getElementById("spec").textContent = `${int(T.replies)} replies from my coding assistant, ${range}`;
createRoot(document.getElementById("root")).render(<App />);
