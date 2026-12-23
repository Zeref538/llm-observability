// The page's arithmetic, kept apart from the drawing so it can be tested without a browser.
export const tokens = (r) => r.input + r.write_5m + r.write_1h + r.cache_read + r.output;

// Replies finished before `stop` seconds. `stop` must be the end of one of the bins.
export const within = (bins, stop) => bins.reduce((n, b) => n + (b.to_s && b.to_s <= stop ? b.replies : 0), 0);

// One entry per day: what everything cost, and the part that `model` cost (null means all models).
export function days(daily, model) {
  const out = new Map();
  for (const r of daily) {
    const d = out.get(r.day) ?? { day: r.day, all: 0, part: 0 };
    d.all += r.cost_usd;
    if (!model || r.model === model) d.part += r.cost_usd;
    out.set(r.day, d);
  }
  return [...out.values()];
}
