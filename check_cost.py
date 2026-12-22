"""Check the cost math against the totals Claude Code writes at session end.

Compares only sessions whose token counts agree on both sides, so a gap means
a price or a formula is wrong, not that a log is missing lines.
"""
import collections

from build import LOGS, parse, read_logs, short

KEYS = ("inputTokens", "cacheCreationInputTokens", "cacheReadInputTokens", "outputTokens")


def compare(lines):
    theirs = {}
    for line in lines:
        if line.get("type") == "cost-state":
            for model, u in line["modelUsage"].items():
                theirs[line["sessionId"], short(model)] = ([u[k] for k in KEYS], u["costUSD"])
    ours = collections.defaultdict(lambda: [[0] * 4, 0.0])
    for r in parse(lines)[0]:
        if r["cost"]:
            i, w5, w1, read, out = r["tokens"]
            row = ours[r["session"], r["model"]]
            row[0] = [a + b for a, b in zip(row[0], (i, w5 + w1, read, out))]
            row[1] += sum(r["cost"])
    return [(ours[k][0], ours[k][1], t, c) for k, (t, c) in theirs.items() if k in ours]


if __name__ == "__main__":
    pairs = compare(list(read_logs(LOGS)))
    same = [(a, c) for tokens, a, theirs, c in pairs if tokens == theirs]
    off = [abs(a - c) for a, c in same]
    print(f"{len(pairs)} session and model pairs, {len(same)} with identical token counts")
    if same:
        print(f"ours ${sum(a for a, _ in same):.4f}, theirs ${sum(c for _, c in same):.4f}, "
              f"largest gap ${max(off):.6f}")
