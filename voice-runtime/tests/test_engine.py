import asyncio
import time
from types import SimpleNamespace

import numpy as np
import pytest

from offerpilot_voice.engine import TurnEngine, control_intent


class Models:
    def __init__(self, text="我先定位日志再完成回滚并验证修复", complete=True):
        self.text = text
        self.detector = SimpleNamespace(complete=lambda _audio: complete)

    def stream(self):
        return SimpleNamespace(text="")

    def transcribe(self, stream, audio, *, final=False):
        if np.any(audio):
            stream.text = self.text
        return stream.text


def setup(models=None):
    events = []

    async def emit(kind, **payload):
        events.append({"type": kind, **payload})

    async def interrupt():
        events.append({"type": "interrupt"})

    engine = TurnEngine(models or Models(), emit, interrupt)
    engine.begin(1)
    return engine, events


async def audio(engine, seconds, *, speaking=False):
    until = time.monotonic() + seconds
    pcm = (np.ones(320, dtype=np.int16) * (1000 if speaking else 0)).tobytes()
    while time.monotonic() < until:
        await engine.feed(pcm, speaking)
        await asyncio.sleep(0.02)


@pytest.mark.asyncio
async def test_silence_never_submits_and_complete_audio_only_emits_one_candidate():
    engine, events = setup()
    await audio(engine, 0.1)
    assert not any(e["type"] == "candidate" for e in events)
    await audio(engine, 0.1, speaking=True)
    await audio(engine, 1.1)
    candidates = [e for e in events if e["type"] == "candidate"]
    assert len(candidates) == 1
    assert candidates[0]["text"] == "我先定位日志再完成回滚并验证修复"
    assert candidates[0]["turn_no"] == 1
    await engine.close()


@pytest.mark.asyncio
async def test_resumed_speech_withdraws_pending_candidate_without_losing_text():
    engine, events = setup()
    await audio(engine, 0.1, speaking=True)
    await audio(engine, 0.35)
    await audio(engine, 0.15, speaking=True)
    assert not any(e["type"] == "candidate" for e in events)
    assert engine.text == "我先定位日志再完成回滚并验证修复"
    await engine.close()


@pytest.mark.asyncio
async def test_speech_during_endpoint_inference_invalidates_result():
    models = Models()
    models.detector.complete = lambda _audio: time.sleep(0.4) or True
    engine, events = setup(models)
    await audio(engine, 0.1, speaking=True)
    await audio(engine, 0.65)
    await audio(engine, 0.4, speaking=True)
    assert not any(e["type"] == "candidate" for e in events)
    await engine.close()


@pytest.mark.asyncio
async def test_detector_failure_goes_manual_never_auto_submits():
    models = Models()

    def fail(_audio):
        raise TimeoutError("inference deadline")

    models.detector.complete = fail
    engine, events = setup(models)
    await audio(engine, 0.1, speaking=True)
    await audio(engine, 0.8)
    assert engine.phase == "manual"
    assert not any(e["type"] == "candidate" for e in events)
    assert events[-1]["text"] == "我先定位日志再完成回滚并验证修复"
    await engine.close()


@pytest.mark.asyncio
async def test_dropped_audio_is_not_end_of_answer():
    engine, events = setup()
    await audio(engine, 0.1, speaking=True)
    await audio(engine, 0.05)
    await asyncio.sleep(0.7)
    assert engine.phase == "manual"
    assert not any(e["type"] == "candidate" for e in events)
    await engine.close()


@pytest.mark.asyncio
async def test_wait_and_repeat_never_become_answers():
    for text, intent in (
        ("让我想一下", "wait"),
        ("请重复题目", "repeat"),
        ("这是什么意思", "manual"),
    ):
        engine, events = setup(Models(text))
        await audio(engine, 0.1, speaking=True)
        await audio(engine, 1.1)
        assert not any(e["type"] == "candidate" for e in events)
        assert any(e.get("intent") == intent for e in events)
        await engine.close()


@pytest.mark.asyncio
async def test_five_minute_limit_and_supplement_are_manual_only():
    engine, events = setup()
    engine.started -= 301
    await audio(engine, 0.1, speaking=True)
    assert engine.phase == "manual"
    assert not any(e["type"] == "candidate" for e in events)
    await engine.close()
    engine, events = setup()
    engine.phase = "accepted"
    await audio(engine, 0.1, speaking=True)
    assert engine.phase == "manual"
    with pytest.raises(ValueError, match="unhandled"):
        engine.begin(2)
    await engine.close()


@pytest.mark.parametrize("spoken_request", [
    "请再重复一遍题目。",
    "能请您再重复一遍题目吗？",
    "Could you repeat the question?",
    "Could you please repeat the question?",
])
def test_recognizes_explicit_repeat_variants(spoken_request):
    assert control_intent(spoken_request) == "repeat"


def test_controls_do_not_turn_ordinary_repetition_discussion_into_commands():
    assert control_intent("我会重复一次实验来确认结果") is None


@pytest.mark.asyncio
async def test_short_misrecognized_commands_require_manual_review():
    for text in ("但我想一场", "负责我", "好的"):
        engine, events = setup(Models(text))
        await audio(engine, 0.1, speaking=True)
        await audio(engine, 1.1)
        assert engine.phase == "manual"
        assert not any(e["type"] == "candidate" for e in events)
        await engine.close()


@pytest.mark.asyncio
async def test_mixed_wait_keeps_the_entire_final_chunk_for_manual_review():
    for text in (
        "先检查日志，等一下",
        "我先核对订单号再比较支付回调的时间和错误原因，等一下",
        "我会在界面显示等一下，然后检查后台任务是否已经完成",
    ):
        models = Models(text)
        engine, events = setup(models)
        try:
            await audio(engine, 0.08, speaking=True)
            await audio(engine, 1.0)
            assert engine.phase == "manual"
            assert engine.text == text
            assert [(e["type"], e["text"]) for e in events if e["type"] == "manual"] == [
                ("manual", text),
            ]
            models.text = "然后我还会检查订单有没有被重复扣款"
            await audio(engine, 0.08, speaking=True)
            await audio(engine, 1.0)
            assert not any(e["type"] in {"candidate", "control"} for e in events)
        finally:
            await engine.close()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("opening", "command", "expected_intent", "continuation", "answer"),
    [
        (
            "我先核对订单号和回调。",
            "等一下",
            "wait",
            "然后我还会检查订单有没有被重复扣款",
            "我先核对订单号和回调。然后我还会检查订单有没有被重复扣款",
        ),
        ("I would inspect the logs", "let me think", "wait", "then retry once", "I would inspect the logs then retry once"),
        ("我会先检查 Redis", "等一下", "wait", "cache metrics，再核对日志", "我会先检查 Redis cache metrics，再核对日志"),
        (
            "我先核对订单号和回调。",
            "请重复题目",
            "repeat",
            "然后我还会检查订单有没有被重复扣款",
            "我先核对订单号和回调。然后我还会检查订单有没有被重复扣款",
        ),
        (
            "我先核对订单号和回调。",
            "不好意思，能请您再重复一遍题目吗？",
            "repeat",
            "然后我还会检查订单有没有被重复扣款",
            "我先核对订单号和回调。然后我还会检查订单有没有被重复扣款",
        ),
        (
            "I would inspect the logs",
            "Sorry, could you please repeat the question?",
            "repeat",
            "then check for a duplicate charge",
            "I would inspect the logs then check for a duplicate charge",
        ),
        (
            "I would inspect the logs",
            "repeat the question",
            "repeat",
            "then repeat the experiment to verify the result",
            "I would inspect the logs then repeat the experiment to verify the result",
        ),
    ],
)
async def test_isolated_control_preserves_answer_finalized_before_speech_resumed(
    opening, command, expected_intent, continuation, answer,
):
    models = Models(opening)
    engine, events = setup(models)
    try:
        original_stream = engine.stream
        await audio(engine, 0.08, speaking=True)
        async with asyncio.timeout(3):
            while engine.stream is original_stream:
                await audio(engine, 0.02)
        # Resume during the candidate's settle window, after that ASR stream finalized.
        models.text = command
        await audio(engine, 0.32, speaking=True)
        await audio(engine, 1.0)
        assert engine.phase == "waiting"
        assert engine.text == opening
        assert [
            (e["intent"], e["text"], e["retained_text"]) for e in events if e["type"] == "control"
        ] == [
            (expected_intent, command, opening),
        ]
        assert not any(e["type"] == "candidate" for e in events)

        models.text = continuation
        engine.last_caption = 0
        await audio(engine, 0.08, speaking=True)
        assert [e["text"] for e in events if e["type"] == "transcript"][-1] == answer
        await audio(engine, 1.0)
        assert [e["text"] for e in events if e["type"] == "candidate"] == [answer]
    finally:
        await engine.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("answer", [
    "我听见用户说‘不好意思，能请您再重复一遍题目吗？’，所以我让他再试了一次。",
    'The client asked "Sorry, could you please repeat the question?" so I checked our call logs.',
    "我检查了麦克风，不好意思，能请您再重复一遍题目吗，这句话也出现在日志里。",
])
async def test_quoted_repeat_request_is_kept_in_real_answer(answer):
    engine, events = setup(Models(answer))
    try:
        await audio(engine, 0.08, speaking=True)
        await audio(engine, 1.0)
        assert [e["text"] for e in events if e["type"] == "candidate"] == [answer]
        assert not any(e["type"] == "control" for e in events)
    finally:
        await engine.close()


@pytest.mark.asyncio
async def test_wait_status_resumes_once_on_speech_not_silent_captions():
    models = Models("让我想一下")
    engine, events = setup(models)
    try:
        await audio(engine, 0.08, speaking=True)
        await audio(engine, 1.0)
        wait = next(event for event in events if event.get("intent") == "wait")
        assert engine.phase == "waiting"
        await audio(engine, 0.25)
        assert all(event["type"] != "speech_resumed" for event in events)

        models.text = "我先核对订单号，再去看支付回调的参数"
        await audio(engine, 0.13, speaking=True)
        resumed = [event for event in events if event["type"] == "speech_resumed"]
        assert len(resumed) == 1
        assert resumed[0]["turn_no"] == wait["turn_no"] == 1
        assert resumed[0]["revision"] > wait["revision"]
        assert all(event["type"] != "candidate" for event in events)
        await audio(engine, 1.0)
        assert [event["text"] for event in events if event["type"] == "candidate"] == [models.text]
    finally:
        await engine.close()
