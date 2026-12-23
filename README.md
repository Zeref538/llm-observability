# llm-observability

I use an AI coding assistant every day and could not see what it costs, how long it makes me wait, or how often its tools fail. This reads the logs it already keeps on my machine and turns them into one dashboard.

**Live dashboard:** https://zeref538.github.io/llm-observability/

**Case study:** https://zeref538.github.io/llm-observability/case-study.html

## Result

1,619 replies from 2026-12-20 to 2026-12-22:

| Measure | Value | Sample |
|---|---|---|
| Cost at API list price | $99.15 | 1,619 replies |
| Same tokens with no prompt caching | $641.79 | 1,619 replies |
| Wait per reply, p50 / p95 | 3.8 s / 17.3 s | 1,484 timed replies |
| Tool calls that failed | 4.5% | 88 of 1,940 calls |
| API errors | 0 | |

I pay a flat subscription, so the dollars are what the same work would have cost on the API, not a bill.

Two things I did not expect:

- Writing to the cache cost $50.55. The answers themselves cost $18.59.
- PowerShell calls failed 38.1% of the time (n = 42) against 5.4% for Bash (n = 1,040).

## Run it

```
pip install -r requirements.txt
python build.py
python -m pytest
```

`build.py` itself uses only the Python standard library (3.11 or newer). It reads `~/.claude/projects`; set `CLAUDE_LOGS` to read another folder. Open `docs/index.html` to see your own numbers.

You only need Node to change how the page looks. The cards are React, in `web/`:

```
cd web
npm ci
npm test
npm run build
```

The last command writes `docs/app.js` and `docs/app.css`.

## Architecture

```mermaid
flowchart LR
  A[Local JSONL logs] --> B[parse: one row per reply]
  B --> C[summarise: tokens, cost, wait, failures]
  C --> D{check_scrubbed}
  D -->|totals only| E[docs/index.html]
  D -->|totals only| F[docs/data/*.csv]
  D -->|path, id or sentence found| G[build stops]
  F --> H[Power BI or Tableau]
  W[web/: React cards] -->|npm run build| E
```

- **Tokens and cost:** a reply is logged as several lines that repeat the same usage. The last line per reply id wins.
- **Wait:** time from the request line to the last line of its reply.
- **Failures:** tool results flagged as errors, matched back to the tool that was called.
- **Privacy:** only totals are written. The build stops if a path, an email, a session id or a sentence reaches the output.

## Evaluation

**Baseline: add up every log line.** It reports 408,266,085 tokens. Counting each reply once gives 176,561,473, so the obvious method is 2.3 times too high.

**Cost check against an independent total.** The assistant writes its own cost at the end of a session. `python check_cost.py` compares the two wherever both sides saw the same tokens: 36 of 46 session and model pairs, $13.5977 on both sides, largest gap under $0.000001. The other 10 pairs have different token counts, because the totals line covers a different part of the session than the log does, so they cannot test the price math.

27 Python tests cover double counting, the price table, missing timings, broken log lines, local days and the privacy check. I also broke the code on purpose in 10 small ways: 8 were caught by the first 25 tests, and the last 2 tests close the other 2.

5 JavaScript tests check that the published numbers add up, and that the price slider and the privacy box in the case study give the same answers as `build.py`.

## Limitations

- Three days of one person's work. The averages will move.
- 135 replies have no request line, so they have no wait time. They are left out, not counted as zero.
- The wait covers the whole reply. Time to first token is not in the logs.
- "No caching" assumes I would have sent the same prompts, which I might not have.
- A failed tool call includes a test run that failed on purpose and calls stopped by a safety rule.
- The privacy check spots paths, emails, ids and sentences. It cannot spot a plain word, such as a project name. No published file has a project column.
- Prices are typed in from the public price page on 2026-12-22. A model that is not in the table is reported, not guessed.

## What I would do next

- Rebuild it on a schedule and keep history, so a slow week shows up as a trend.
- Alert when a day's cost or p95 wait doubles.

## Card summary

I could not see what my AI tools cost or how often they fail, so I built a dashboard from their raw logs: 1,619 replies, $99 at list price, 85% saved by caching.
Teams running LLMs need this number to be right; adding up the logs directly overstates tokens 2.3 times, and my cost math matches the vendor's own totals.

## License

MIT, with two exceptions. Fonts in `docs/fonts` are under the SIL Open Font License. The card grid in `web/magic-bento` is MagicBento from [React Bits](https://github.com/DavidHDev/react-bits), changed for this page, under MIT with the Commons Clause: use it in a site, do not sell or share the component on its own.
