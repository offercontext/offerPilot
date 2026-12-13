"""Bounded turn aggregation, independent of transport and business writes."""

from __future__ import annotations

import asyncio
import re
import time
from collections import deque

import numpy as np

WAIT_PHRASES = ("让我想一下", "等一下", "等一等", "letmethink")
# Keep normalized requests exact. A quoted request embedded in an answer
# must not become a replay command.
REPEAT_PHRASES = {
    "请重复题目", "再说一遍", "重复一下",
    "请再重复一遍题目", "能请您再重复一遍题目吗", "不好意思能请您再重复一遍题目吗",
    "repeat", "repeatthequestion",
    "couldyourepeatthequestion", "couldyoupleaserepeatthequestion", "sorrycouldyoupleaserepeatthequestion",
}


def normalize_control(text: str) -> str:
    return re.sub(r"[\s，。！？,.!?]", "", text).lower()


def control_intent(text: str) -> str | None:
    clean = normalize_control(text)
    if clean in REPEAT_PHRASES:
        return "repeat"
    if any(value in clean for value in WAIT_PHRASES):
        return "wait"
    if any(value in clean for value in ("解释题意", "什么意思", "没听懂", "纠正刚才", "修改刚才")):
        return "manual"
    return None


def join_transcript(left: str, right: str) -> str:
    # ASR trims each finalized stream; keep Latin words separate without
    # adding spaces inside Mandarin or changing existing punctuation.
    if left and right and all(char.isascii() and char.isalnum() for char in (left[-1], right[0])):
        return left + " " + right
    return left + right


class TurnEngine:
    def __init__(self, models, emit, interrupt):
        self.models, self.emit, self.interrupt = models, emit, interrupt
        self.stream = models.stream()
        self.audio = deque(maxlen=400)  # 8 seconds at transport's 20 ms frame size
        self.prefix = ""
        self.partial = ""
        self.revision = 0
        self.turn_no = 0
        self.phase = "idle"
        self.started = 0.0
        self.spoke = False
        self.was_speaking = False
        self.lock = asyncio.Lock()
        self.candidate: asyncio.Task | None = None
        self.last_caption = 0.0
        self.last_audio = 0.0

    @property
    def text(self):
        return join_transcript(self.prefix, self.partial).strip()

    def begin(self, turn_no: int):
        if self.text or (self.phase == "accepted" and self.spoke):
            raise ValueError("unhandled transcript")
        self.revision += 1
        self.turn_no, self.phase = turn_no, "listening"
        self.stream = self.models.stream()
        self.prefix = self.partial = ""
        self.audio.clear()
        self.started = time.monotonic()
        self.last_audio = self.started
        self.spoke = self.was_speaking = False

    async def feed(self, pcm: bytes, speaking: bool):
        if self.phase not in {"listening", "waiting", "accepted"}:
            return
        self.last_audio = time.monotonic()
        samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        self.audio.append(samples)
        if speaking:
            self.revision += 1
            if not self.was_speaking:
                await self.interrupt()
            self.spoke = True
            if self.phase == "waiting":
                self.phase = "listening"
                await self.emit("speech_resumed", turn_no=self.turn_no, revision=self.revision)
        self.was_speaking = speaking
        async with self.lock:
            self.partial = await asyncio.to_thread(self.models.transcribe, self.stream, samples)
        now = time.monotonic()
        if now - self.last_caption > 0.2:
            self.last_caption = now
            await self.emit(
                "transcript",
                text=self.text,
                turn_no=self.turn_no,
                revision=self.revision,
                supplemental=self.phase == "accepted",
            )
        if self.phase == "accepted" and self.partial:
            await self.manual("回答已发出，续说内容需人工处理；不会追加到下一题。")
        elif now - self.started >= 300:
            await self.manual("已达到五分钟，请核对文字后手动提交。")
        elif (
            self.spoke
            and not speaking
            and self.phase == "listening"
            and (self.candidate is None or self.candidate.done())
        ):
            self.candidate = asyncio.create_task(self.evaluate())

    async def evaluate(self):
        revision = self.revision
        try:
            await asyncio.sleep(0.55)
            if revision != self.revision or self.phase != "listening":
                return
            if time.monotonic() - self.last_audio > 0.2:
                await self.manual("媒体数据中断，请核对文字后手动提交。")
                return
            audio = np.concatenate(tuple(self.audio))[-128000:]
            complete = await asyncio.wait_for(
                asyncio.to_thread(self.models.detector.complete, audio),
                timeout=3,
            )
            if revision != self.revision or self.phase != "listening" or not complete:
                return
            async with self.lock:
                final = await asyncio.to_thread(
                    self.models.transcribe,
                    self.stream,
                    np.zeros(0, dtype=np.float32),
                    final=True,
                )
                previous_prefix = self.prefix
                self.prefix = join_transcript(previous_prefix, final)
                self.partial = ""
                self.stream = self.models.stream()
            await asyncio.sleep(0.25)
            if revision != self.revision or self.phase != "listening":
                return
            if time.monotonic() - self.last_audio > 0.2:
                await self.manual("媒体数据中断，请核对文字后手动提交。")
                return
            text = self.text
            if not text:
                await self.manual("未取得最终文字，请使用手动输入。")
                return
            # Only a command occupying its entire finalized ASR chunk is safe
            # to discard. Never delete answer text using a length heuristic.
            final_command = normalize_control(final)
            if final_command in WAIT_PHRASES or final_command in REPEAT_PHRASES:
                self.prefix = previous_prefix
                self.spoke = False
                self.phase = "waiting"
                await self.emit(
                    "control", intent="wait" if final_command in WAIT_PHRASES else "repeat",
                    text=final.strip(),
                    retained_text=self.text, turn_no=self.turn_no, revision=revision,
                )
                return
            intent = control_intent(text)
            if intent == "wait":
                await self.manual("识别到等待指令与回答混在一起，请核对文字后手动处理。")
                return
            if intent:
                if intent == "repeat":
                    self.prefix = self.partial = ""
                    self.spoke = False
                    self.phase = "waiting"
                    await self.emit(
                        "control", intent=intent, text=text, retained_text="",
                        turn_no=self.turn_no, revision=revision,
                    )
                else:
                    self.phase = "manual"
                    await self.emit("control", intent=intent, text=text, turn_no=self.turn_no)
                return
            if len(re.sub(r"[\W_]", "", text)) < 10:
                await self.manual("回答较短，可能是等待或重播指令，请核对文字后手动处理。")
                return
            self.phase = "accepted"
            self.prefix = self.partial = ""  # New speech is a separate supplement.
            self.spoke = False
            await self.emit("candidate", text=text, turn_no=self.turn_no, revision=revision)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 -- native inference failures must fail closed
            await self.manual("结束检测或识别失败，请核对文字；不会自动提交。")

    async def manual(self, reason: str):
        self.phase = "manual"
        self.revision += 1
        await self.emit("manual", reason=reason, text=self.text, turn_no=self.turn_no)

    async def close(self):
        self.phase = "closed"
        self.revision += 1
        if self.candidate:
            self.candidate.cancel()
            await asyncio.gather(self.candidate, return_exceptions=True)
