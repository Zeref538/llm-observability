"""Turn Claude Code's local logs into a scrubbed usage dashboard.

Reads   ~/.claude/projects/**/*.jsonl  (override with CLAUDE_LOGS)
Writes  docs/index.html and docs/data/*.csv, totals only: no prompts, paths,
        project names or session ids.
"""
import collections
import csv
import datetime as dt
import json
import math
import os
import pathlib
import re

HERE = pathlib.Path(__file__).parent
LOGS = pathlib.Path(os.environ.get("CLAUDE_LOGS") or "~/.claude/projects").expanduser()

# USD per million tokens, from platform.claude.com pricing, read 2026-12-22.
# input, 5-minute cache write, 1-hour cache write, cache read, output
PRICES = {
    "fable-5-2": (8, 10, 16, 0.20, 40),
    "opus-5-6": (4, 5, 8, 0.20, 20),
    "opus-5-5": (4, 5, 8, 0.20, 20),
    "opus-5": (5, 6.25, 10, 0.50, 25),
    "sonnet-5-6": (2, 2.50, 4, 0.10, 10),
    "sonnet-5-5": (2, 2.50, 4, 0.10, 10),
    "sonnet-5": (2, 2.50, 4, 0.20, 10),
    "haiku-5-5": (0.10, 0.125, 0.20, 0.01, 0.50),
    "haiku-4-5": (1, 1.25, 2, 0.10, 5),
}
HAIKU_55_LONG = (0.50, 0.625, 1, 0.05, 2.50)  # prompts over 100,000 tokens
KINDS = ("input", "write_5m", "write_1h", "cache_read", "output")


def short(model):
    """claude-haiku-4-5-20251001[1m] -> haiku-4-5"""
    return re.sub(r"(-\d{8})?(\[1m\])?$", "", model.removeprefix("claude-"))


def cost(model, tokens):
    """List-price dollars for one reply, split by kind of token."""
    price = PRICES[model]
    if model == "haiku-5-5" and sum(tokens[:4]) > 100_000:
        price = HAIKU_55_LONG
    return [n * p / 1e6 for n, p in zip(tokens, price)]


def when(line):
    return dt.datetime.fromisoformat(line["timestamp"].replace("Z", "+00:00"))


def percentile(values, q):
    """Nearest rank: always a latency that really happened."""
    values = sorted(values)
    return values[max(0, math.ceil(q * len(values)) - 1)] if values else None


def read_logs(root):
    for path in sorted(pathlib.Path(root).rglob("*.jsonl")):
        with open(path, encoding="utf-8") as f:
            for raw in f:
                try:
                    line = json.loads(raw)
                except json.JSONDecodeError:  # half-written last line
                    continue
                if isinstance(line, dict):
                    yield line


def parse(lines):
    """Group log lines into replies and tool calls.

    One reply is logged as several lines that repeat the same id and usage, so
    adding lines up counts it several times. The last line per id wins.
    """
    sent, replies, tools, failed, errors = {}, {}, {}, {}, set()
    for line in lines:
        kind = line.get("type")
        if kind == "api-request":
            sent.setdefault(line["id"], when(line))
        elif kind == "assistant":
            message = line["message"]
            if line.get("isApiErrorMessage"):
                errors.add(line.get("uuid"))
                continue
            if message.get("model") == "<synthetic>" or not message.get("usage"):
                continue
            u = message["usage"]
            write = u.get("cache_creation_input_tokens") or 0
            hour = (u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0
            r = replies.setdefault(message["id"], {"lines": 0, "end": when(line), "ref": None})
            r.update(
                model=short(message["model"]),
                session=line.get("sessionId"),
                subagent=bool(line.get("isSidechain")),
                ref=line.get("requestRef") or r["ref"],
                end=max(r["end"], when(line)),
                lines=r["lines"] + 1,
                tokens=[u.get("input_tokens") or 0, write - hour, hour,
                        u.get("cache_read_input_tokens") or 0, u.get("output_tokens") or 0],
            )
            for block in message.get("content") or []:
                if isinstance(block, dict) and block.get("type") == "tool_use":
                    tools[block["id"]] = block["name"]
        elif kind == "user":
            content = line["message"].get("content")
            for block in content if isinstance(content, list) else []:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    failed[block["tool_use_id"]] = bool(block.get("is_error"))
    for r in replies.values():
        start = sent.get(r["ref"])
        r["latency"] = (r["end"] - start).total_seconds() if start else None
        r["day"] = r["end"].astimezone().date().isoformat()
        r["cost"] = cost(r["model"], r["tokens"]) if r["model"] in PRICES else None
    calls = [(tools[i], bad) for i, bad in failed.items() if i in tools]
    return list(replies.values()), calls, len(errors)


def summarise(replies, calls, api_errors):
    if not replies:
        raise SystemExit(f"No Claude replies found under {LOGS}")

    def group(rows):
        waits = [r["latency"] for r in rows if r["latency"] is not None]
        return {
            "replies": len(rows),
            **{k: sum(r["tokens"][i] for r in rows) for i, k in enumerate(KINDS)},
            "cost_usd": round(sum(sum(r["cost"]) for r in rows if r["cost"]), 4),
            "timed": len(waits),
            "p50_s": percentile(waits, 0.5),
            "p95_s": percentile(waits, 0.95),
        }

    def by(key):
        groups = collections.defaultdict(list)
        for r in replies:
            groups[key(r)].append(r)
        return groups

    tools = collections.defaultdict(lambda: [0, 0])
    for name, bad in calls:
        # tools from a connected server can carry private names, so fold them
        name = "Connected tools" if name.startswith("mcp__") else name
        tools[name][0] += 1
        tools[name][1] += bad
    waits = [r["latency"] for r in replies if r["latency"] is not None]
    edges = [0, 2, 4, 6, 8, 10, 15, 20, 30, 60, 120, math.inf]
    split = [sum(r["cost"][i] for r in replies if r["cost"]) for i in range(5)]
    # the same tokens with caching off: every prompt token at the input price
    uncached = sum(
        sum(cost(r["model"], [sum(r["tokens"][:4]), 0, 0, 0, r["tokens"][4]]))
        for r in replies if r["cost"])
    return {
        "total": group(replies),
        "log_lines": sum(r["lines"] for r in replies),
        "line_sum_tokens": sum(r["lines"] * sum(r["tokens"]) for r in replies),
        "uncached_usd": round(uncached, 2),
        "unpriced": sum(r["cost"] is None for r in replies),
        "api_errors": api_errors,
        "tool_calls": len(calls),
        "tool_errors": sum(bad for _, bad in calls),
        "daily": [{"day": d, "model": m, **group(rows)}
                  for (d, m), rows in sorted(by(lambda r: (r["day"], r["model"])).items())],
        "models": sorted(({"model": m, **group(rows)} for m, rows in by(lambda r: r["model"]).items()),
                         key=lambda x: -x["cost_usd"]),
        "source": [{"source": s, **group(rows)} for s, rows in
                   sorted(by(lambda r: "subagent" if r["subagent"] else "main chat").items())],
        "tools": [{"tool": t, "calls": n, "errors": e, "error_rate": round(e / n, 4)}
                  for t, (n, e) in sorted(tools.items(), key=lambda x: -x[1][0])],
        "cost_split": [{"kind": k, "cost_usd": round(c, 4)} for k, c in zip(KINDS, split)],
        "latency": [{"from_s": a, "to_s": None if b == math.inf else b,
                     "replies": sum(a <= w < b for w in waits)} for a, b in zip(edges, edges[1:])],
    }


def check_scrubbed(data):
    """Refuse to write anything that looks like a path, an id or a sentence."""
    if isinstance(data, dict):
        for key, value in data.items():
            check_scrubbed(key)
            check_scrubbed(value)
    elif isinstance(data, list):
        for item in data:
            check_scrubbed(item)
    elif isinstance(data, str):
        # 12+ hex digits in a row catches a session id written without hyphens
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,32}|main chat|Connected tools", data) or re.search(r"[0-9a-fA-F]{12}", data):
            raise ValueError(f"unexpected text in output: {data!r}")
    elif data is not None and not isinstance(data, (bool, int, float)):
        # a Path or tuple would be written with str() by csv, so refuse it here
        raise ValueError(f"unexpected type in output: {type(data).__name__}")


def write(data, out):
    check_scrubbed(data)
    (out / "data").mkdir(parents=True, exist_ok=True)
    for name in ("daily", "models", "source", "tools", "cost_split", "latency"):
        with open(out / "data" / f"{name}.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, data[name][0].keys())
            w.writeheader()
            w.writerows(data[name])
    page = (HERE / "template.html").read_text(encoding="utf-8")
    (out / "index.html").write_text(page.replace("/*DATA*/null", json.dumps(data)), encoding="utf-8")


def main():
    data = summarise(*parse(read_logs(LOGS)))
    write(data, HERE / "docs")
    t = data["total"]
    print(f"{t['replies']:,} replies, {data['log_lines']:,} log lines")
    print(f"tokens   {sum(t[k] for k in KINDS):,}  (adding up raw lines says {data['line_sum_tokens']:,})")
    print(f"cost     ${t['cost_usd']:,.2f} at API list price, ${data['uncached_usd']:,.2f} without caching")
    print(f"latency  p50 {t['p50_s']:.1f}s  p95 {t['p95_s']:.1f}s  (n={t['timed']:,})")
    print(f"failures {data['tool_errors']}/{data['tool_calls']} tool calls, {data['api_errors']} API errors")
    if data["unpriced"]:
        print(f"WARNING  {data['unpriced']} replies use a model with no price in PRICES")


if __name__ == "__main__":
    main()
