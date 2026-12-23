import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { days, tokens, within } from "./stats.js";

const bins = [{ to_s: 2, replies: 5 }, { to_s: 4, replies: 3 }, { to_s: null, replies: 2 }];

test("within counts whole bins and never the open last one", () => {
  assert.equal(within(bins, 2), 5);
  assert.equal(within(bins, 4), 8);
  assert.equal(within(bins, 1), 0);
});

test("days splits each day into the picked model and the rest", () => {
  const daily = [
    { day: "a", model: "x", cost_usd: 1 },
    { day: "a", model: "y", cost_usd: 2 },
    { day: "b", model: "y", cost_usd: 4 },
  ];
  assert.deepEqual(days(daily, "x"), [{ day: "a", all: 3, part: 1 }, { day: "b", all: 4, part: 0 }]);
  assert.deepEqual(days(daily, null).map((d) => d.part), [3, 4]);
});

test("the published data adds up", () => {
  const page = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  const D = JSON.parse(page.match(/^const D = (\{.*\});$/m)[1]);
  const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
  assert.equal(sum(D.latency, (b) => b.replies), D.total.timed);
  assert.equal(sum(D.models, tokens), tokens(D.total));
  for (const m of D.models) assert.ok(Math.abs(sum(days(D.daily, m.model), (d) => d.part) - m.cost_usd) < 0.001, m.model);
});

// The case study runs these two in the browser, so take them out of the page and check them here.
const study = readFileSync(new URL("../docs/case-study.html", import.meta.url), "utf8");
const fromStudy = (name) => new Function(`${study.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, "m"))[0]}; return ${name};`)();

test("the case study prices a chat the way build.py does", () => {
  const chatCost = fromStudy("chatCost"), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  // [messages, cached for 5 minutes, cached for 1 hour, no cache], from build.cost with opus-5-6
  for (const [n, five, hour, plain] of [[1, 0.1144, 0.1744, 0.0944], [2, 0.1578, 0.2328, 0.2088], [20, 1.11, 1.455, 5.688], [40, 2.548, 3.193, 19.376]]) {
    near(chatCost(n, 5).cached, five);
    near(chatCost(n, 8).cached, hour);
    near(chatCost(n, 5).plain, plain);
  }
});

test("the case study's privacy check refuses what build.py refuses", () => {
  const allowed = fromStudy("allowed");
  for (const ok of ["sonnet-5-5", "main chat", "Connected tools", "secret-project"]) assert.ok(allowed(ok), ok);
  for (const no of ["C:\\Users\\me", "/home/me/app", "a@b.co", "please fix my login page", "0f8fad5b-d9cb-469f-a165-70867728950e", "0f8fad5bd9cb469fa16570867728950e", ""])
    assert.ok(!allowed(no), no);
});
