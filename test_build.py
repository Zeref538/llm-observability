import json
from datetime import datetime
from pathlib import Path

import pytest

import build
from check_cost import compare


def reply(mid="m1", at="04.000", ref="r1", model="claude-opus-5-5", usage=None, **extra):
    usage = usage or {"input_tokens": 10, "cache_creation_input_tokens": 1000, "output_tokens": 50,
                      "cache_read_input_tokens": 5000, "cache_creation": {"ephemeral_1h_input_tokens": 600}}
    return {"type": "assistant", "timestamp": f"2026-12-20T04:00:{at}Z", "requestRef": ref, "sessionId": "s1",
            "message": {"id": mid, "model": model, "usage": usage, "content": extra.pop("content", [])}, **extra}


SENT = {"type": "api-request", "id": "r1", "timestamp": "2026-12-20T04:00:01.500Z"}


def test_reply_logged_on_three_lines_counts_once():
    replies, _, _ = build.parse([SENT, reply(at="02.000"), reply(at="03.000"), reply()])
    assert len(replies) == 1
    assert replies[0]["lines"] == 3
    assert replies[0]["tokens"] == [10, 400, 600, 5000, 50]


def test_lines_of_one_reply_are_grouped_by_message_id_not_line_id():
    replies, _, _ = build.parse([SENT, reply(uuid="u1"), reply(at="03.000", uuid="u2"), reply(uuid="u3")])
    assert len(replies) == 1 and replies[0]["lines"] == 3


def test_uncached_cost_adds_cache_reads_back_at_input_price():
    usage = {"input_tokens": 1_000_000, "cache_creation_input_tokens": 0, "output_tokens": 1_000_000,
             "cache_read_input_tokens": 1_000_000}
    assert build.summarise(*build.parse([reply(usage=usage)]))["uncached_usd"] == 28


def test_latency_runs_from_request_to_last_line():
    assert build.parse([SENT, reply(at="02.000"), reply()])[0][0]["latency"] == 2.5


def test_latency_is_missing_not_zero_without_a_request():
    assert build.parse([reply()])[0][0]["latency"] is None


def test_cost_uses_the_five_prices():
    million = [1_000_000] * 5
    assert build.cost("opus-5-5", million) == [4, 5, 8, 0.20, 20]


def test_haiku_price_steps_up_over_100k_prompt():
    assert build.cost("haiku-5-5", [100_000, 0, 0, 0, 0])[0] == pytest.approx(0.01)
    assert build.cost("haiku-5-5", [60_000, 0, 0, 40_001, 0])[0] == pytest.approx(0.03)


def test_known_session_matches_claude_codes_own_total():
    """Real numbers from one session: $0.196958 for these tokens."""
    usage = {"input_tokens": 2, "output_tokens": 786, "cache_read_input_tokens": 24788,
             "cache_creation_input_tokens": 22034, "cache_creation": {"ephemeral_1h_input_tokens": 22034}}
    theirs = {"type": "cost-state", "sessionId": "s1", "modelUsage": {"claude-opus-5-5[1m]": {
        "inputTokens": 2, "outputTokens": 786, "cacheReadInputTokens": 24788,
        "cacheCreationInputTokens": 22034, "costUSD": 0.1969576}}}
    [(tokens, ours, their_tokens, cost)] = compare([reply(usage=usage), theirs])
    assert tokens == their_tokens
    assert ours == pytest.approx(cost)


def test_unknown_model_is_reported_not_priced_at_zero():
    data = build.summarise(*build.parse([reply(model="claude-new-9")]))
    assert data["unpriced"] == 1


def test_tool_errors_are_matched_to_their_tool():
    use = reply(content=[{"type": "tool_use", "id": "t1", "name": "Bash"},
                         {"type": "tool_use", "id": "t2", "name": "mcp__private__thing"}])
    done = {"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "t1", "is_error": True},
        {"type": "tool_result", "tool_use_id": "t2"}]}}
    data = build.summarise(*build.parse([use, done, {"type": "user", "message": {"content": "hi"}}]))
    assert {t["tool"]: t["errors"] for t in data["tools"]} == {"Bash": 1, "Connected tools": 0}


def test_tool_result_with_no_matching_call_is_ignored():
    done = {"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "ghost", "is_error": True}]}}
    data = build.summarise(*build.parse([reply(), done]))
    assert (data["tool_calls"], data["tool_errors"]) == (0, 0)


def test_day_is_the_local_day():
    # CI sets a non-UTC TZ, because in UTC this cannot fail
    stamps = ["2026-12-20T00:30:00+00:00", "2026-12-20T23:30:00+00:00"]
    replies, _, _ = build.parse([reply(f"m{i}", timestamp=t) for i, t in enumerate(stamps)])
    local = [datetime.fromtimestamp(datetime.fromisoformat(t).timestamp()).date().isoformat() for t in stamps]
    assert [r["day"] for r in replies] == local


def test_subagent_replies_are_labelled():
    out = build.summarise(*build.parse([reply("m1"), reply("m2", isSidechain=True), reply("m3", isSidechain=True)]))
    assert {r["source"]: r["replies"] for r in out["source"]} == {"main chat": 1, "subagent": 2}


def test_percentile_is_nearest_rank():
    assert build.percentile(range(1, 101), 0.95) == 95
    assert build.percentile([7], 0.95) == 7
    assert build.percentile([], 0.5) is None


def test_broken_lines_are_skipped(tmp_path):
    (tmp_path / "a.jsonl").write_text(json.dumps(SENT) + '\n[1]\n{"half', encoding="utf-8")
    assert list(build.read_logs(tmp_path)) == [SENT]


@pytest.mark.parametrize("leak", ["C:\\Users\\me", "/home/me/app", "a@b.co", "please fix my login page",
                                  "0c0ce7cd-1b7a-4ab6-9c39-8a7a1c5d0000", "0c0ce7cd1b7a4ab69c398a7a1c5d0000",
                                  "9c39-8a7a1c5d0000"])
def test_private_text_stops_the_build(leak):
    with pytest.raises(ValueError):
        build.check_scrubbed({"daily": [{"model": leak}]})


@pytest.mark.parametrize("leak", [{"C:/Users/me": 1}, {"daily": [{"note": Path("C:/Users/me")}]},
                                  {"daily": [{"note": ("C:/Users/me",)}]}])
def test_private_key_or_odd_type_stops_the_build(leak):
    with pytest.raises(ValueError):
        build.check_scrubbed(leak)


def test_empty_folder_says_so(tmp_path):
    with pytest.raises(SystemExit, match="No Claude replies"):
        build.summarise(*build.parse(build.read_logs(tmp_path)))


def test_page_and_csv_are_written(tmp_path):
    use = reply(content=[{"type": "tool_use", "id": "t1", "name": "Bash"}])
    done = {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1"}]}}
    build.write(build.summarise(*build.parse([SENT, use, done])), tmp_path)
    page = (tmp_path / "index.html").read_text(encoding="utf-8")
    assert "/*DATA*/null" not in page and '"replies": 1' in page
    assert (tmp_path / "data" / "daily.csv").read_text().startswith("day,model,replies")
