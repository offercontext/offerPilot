// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import { createVoiceSession, voiceCapabilities, voiceOffer, voiceSessionAction } from '@/services/interviewVoice';
import ContinuousVoiceModePanel from './ContinuousVoiceModePanel';
import InterviewStudio from './InterviewStudio';
import { RealtimeVoiceController } from '@/features/mockInterviewVoice/realtimeVoiceController';

const serviceSpies = vi.hoisted(() => ({
  start: vi.fn(),
  answer: vi.fn(),
  nextQuestion: vi.fn(),
  finish: vi.fn(),
  discard: vi.fn(),
  saveVoiceReview: vi.fn(),
}));

vi.mock('@/services/mockInterviews', () => ({
  startInterviewStudioAttempt: serviceSpies.start,
  submitInterviewStudioAnswer: serviceSpies.answer,
  generateInterviewStudioQuestion: serviceSpies.nextQuestion,
  finishInterviewStudio: serviceSpies.finish,
  discardInterviewStudioAttempt: serviceSpies.discard,
}));

vi.mock('@/services/voiceCoaching', () => ({
  saveInterviewStudioVoiceCoachingSnapshot: serviceSpies.saveVoiceReview,
}));

vi.mock('@/services/interviewVoice', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/interviewVoice')>(),
  voiceCapabilities: vi.fn().mockResolvedValue({ available: false, reason: '测试未启用语音进程' }),
  createVoiceSession: vi.fn(),
  voiceOffer: vi.fn(),
  voiceSessionAction: vi.fn(),
}));

vi.mock('@/features/mockInterviewVoice/VoiceAnswerComposer', () => ({
  default: (props: {
    textValue: string;
    continuousCommand?: { id: number; type: string };
    onContinuousEvent?: (event: { type: string; commandId: number; message?: string }) => void;
    onVoiceReviewConfirmed?: (text: string, summary: unknown) => void;
  }) => {
    React.useEffect(() => {
      const command = props.continuousCommand;
      if (!command) return;
      if (command.type === 'preflight') props.onContinuousEvent?.({ type: 'preflight_succeeded', commandId: command.id });
      if (command.type === 'read_question') props.onContinuousEvent?.({ type: 'question_read_finished', commandId: command.id });
      if (command.type === 'start_recording') props.onContinuousEvent?.({ type: 'recording_started', commandId: command.id });
      if (command.type === 'stop_recording') {
        props.onContinuousEvent?.({ type: 'recording_stopped', commandId: command.id });
        props.onContinuousEvent?.({ type: 'review_available', commandId: command.id });
      }
    }, [props.continuousCommand, props.onContinuousEvent]);
    return <button type="button" data-test-composer-value={props.textValue} onClick={() => props.onVoiceReviewConfirmed?.('我先定位日志，再完成回滚。', {
      totalDurationMs: 1000,
      voicedDurationMs: 800,
      pauseCount: 1,
      longestPauseMs: 200,
      speechRateCpm: 120,
      fillerOccurrences: [],
    } as never)}>确认录音文字</button>;
  },
}));

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function renderPanel(props: Partial<React.ComponentProps<typeof ContinuousVoiceModePanel>> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<ContinuousVoiceModePanel status="disabled" onEnable={vi.fn()} {...props} />);
  });
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(host!.querySelectorAll<HTMLButtonElement>('button'))
    .find((item) => item.textContent?.includes(label));
  if (!match) throw new Error(`missing button: ${label}`);
  return match;
}

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  host?.remove();
  root = undefined;
  host = undefined;
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  setLocale('zh-CN');
});

describe('ContinuousVoiceModePanel', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('requires an explicit user click before enabling continuous voice', async () => {
    const onEnable = vi.fn();
    await renderPanel({ onEnable });

    expect(host!.textContent).toContain('连续语音模式');
    expect(onEnable).not.toHaveBeenCalled();
    await act(async () => { button('开启连续语音模式').click(); });
    expect(onEnable).toHaveBeenCalledTimes(1);
  });

  it('exposes countdown cancellation and fallback actions as text controls', async () => {
    const onCancelCountdown = vi.fn();
    const onDisable = vi.fn();
    await renderPanel({ status: 'end_candidate', countdownSeconds: 3, onCancelCountdown, onDisable });

    expect(host!.textContent).toContain('3 秒后停止录音');
    await act(async () => { button('继续补充').click(); });
    expect(onCancelCountdown).toHaveBeenCalledTimes(1);
    await act(async () => { button('切换标准模式').click(); });
    expect(onDisable).toHaveBeenCalledTimes(1);
  });

  it('allows leaving a pending preflight before the microphone promise resolves', async () => {
    const onDisable = vi.fn();
    await renderPanel({ status: 'preflight', onDisable });

    await act(async () => { button('切换标准模式').click(); });
    expect(onDisable).toHaveBeenCalledTimes(1);
  });
});

describe('InterviewStudio continuous voice integration', () => {
  it.each(['依据', '关闭回答工作台', 'Escape'])('revokes realtime voice when hiding the answer panel through %s', async (label) => {
    const ready = vi.spyOn(RealtimeVoiceController.prototype, 'questionReady');
    const pause = vi.spyOn(RealtimeVoiceController.prototype, 'pause');
    try {
      await act(async () => {
        root = createRoot(host = document.createElement('div'));
        document.body.appendChild(host);
        root.render(<InterviewStudio context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '排障' }} onClose={vi.fn()} />);
      });
      await act(async () => { await Promise.resolve(); });
      const controller = ready.mock.contexts[0] as RealtimeVoiceController;
      expect(controller).toBeDefined();
      await act(async () => { button('打开回答工作台').click(); });
      controller.state.locked = true;
      await act(async () => {
        if (label === 'Escape') host!.querySelector('[data-interview-studio]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else button(label).click();
      });
      expect(pause).toHaveBeenCalled();
      expect(controller.state.locked).toBe(false);
    } finally { ready.mockRestore(); pause.mockRestore(); }
  });
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    serviceSpies.start.mockResolvedValue({
      attempt_id: 41,
      turn: { turn_no: 1, question: '请介绍一次排障经历。', answer: '', question_kind: 'new_topic', basis_refs: [] },
    });
    serviceSpies.answer.mockResolvedValue({ ok: true });
    serviceSpies.nextQuestion.mockResolvedValue({
      attempt_id: 41,
      turn: { turn_no: 2, question: '你如何验证修复？', answer: '', question_kind: 'follow_up', parent_turn_no: 1, basis_refs: [] },
    });
    serviceSpies.finish.mockReset();
    serviceSpies.discard.mockResolvedValue(undefined);
    serviceSpies.saveVoiceReview.mockResolvedValue({ ok: true });
    serviceSpies.start.mockClear();
    serviceSpies.answer.mockClear();
    serviceSpies.nextQuestion.mockClear();
    serviceSpies.discard.mockClear();
    serviceSpies.saveVoiceReview.mockClear();
  });

  it.each(['off', 'blocked', 'audible', 'leave while audible', 'pause before save ack', 'stop before save ack', 'stop before candidate', 'pause before unknown save', 'close before save', 'takeover before save'])('keeps questions visible and advances exactly once with %s playback', async (playbackMode) => {
    const unknownSave = playbackMode === 'pause before unknown save';
    const closeWins = playbackMode === 'close before save';
    const takeover = playbackMode === 'takeover before save';
    const pauseBeforeAck = closeWins || takeover || playbackMode === 'pause before save ack' || playbackMode === 'stop before save ack' || unknownSave;
    const stopBeforeCandidate = playbackMode === 'stop before candidate';
    const readQuestions = playbackMode !== 'off' && !pauseBeforeAck && !stopBeforeCandidate;
    const audible = playbackMode === 'audible' || playbackMode === 'leave while audible';
    const revision = 'interview-realtime-v1';
    const availableVoice = {
      available: true, reason: '', consent_revision: revision, audio_processing: 'offerpilot_host',
      third_party_speech: false, stores_audio: false,
    } as const;
    const capability = vi.mocked(voiceCapabilities).mockResolvedValueOnce(availableVoice);
    if (playbackMode === 'leave while audible') capability.mockResolvedValueOnce(availableVoice);
    const grant = { session_id: 'session', attempt_id: 41, epoch: 3, token: 't'.repeat(64), consent_revision: revision };
    vi.mocked(createVoiceSession).mockResolvedValueOnce(grant);
    vi.mocked(voiceOffer).mockResolvedValueOnce({ type: 'answer', sdp: 'synthetic' });
    vi.mocked(voiceSessionAction).mockResolvedValue(undefined).mockClear();
    const channel = {
      readyState: 'open', send: vi.fn(), close: vi.fn(),
      onopen: undefined as (() => void) | undefined,
      onmessage: undefined as ((event: { data: string }) => void) | undefined,
    };
    const stop = vi.fn();
    const capture = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    const originalMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: capture } });
    const play = playbackMode === 'blocked' ? vi.fn().mockRejectedValue(new Error('autoplay denied')) : vi.fn().mockResolvedValue(undefined);
    const pauseAudio = vi.fn();
    const closePeer = vi.fn();
    const makeAudio = vi.fn<(node: { muted: boolean; srcObject: object | null }) => void>();
    vi.stubGlobal('Audio', class {
      play = play;
      pause = pauseAudio;
      muted = false;
      srcObject: object | null = null;
      currentTime = 0;
      constructor() { makeAudio(this); }
    });
    vi.stubGlobal('RTCPeerConnection', class {
      iceGatheringState = 'complete';
      localDescription = { sdp: 'synthetic' };
      ontrack?: (event: { streams: Array<object> }) => void;
      addTrack = vi.fn();
      createDataChannel() { return channel; }
      async createOffer() { return {}; }
      async setLocalDescription() { /* fake transport */ }
      async setRemoteDescription() { this.ontrack?.({ streams: [{}] }); channel.onopen?.(); }
      close = closePeer;
    });
    const receive = (data: object) => channel.onmessage?.({ data: JSON.stringify(data) });
    try {
      await act(async () => {
        root = createRoot(host = document.createElement('div'));
        document.body.appendChild(host);
        root.render(<InterviewStudio context={{ kind: 'application_event', applicationId: 7, eventId: 8,
          resumeId: 9, jdVersionId: 10, jdText: '排障' }} onClose={vi.fn()} />);
      });
      expect(capability).toHaveBeenCalled();
      const conversation = host!.querySelector('[data-interview-conversation-scroll]');
      expect(conversation?.textContent).toContain('请介绍一次排障经历。');
      const check = (label: string) => Array.from(host!.querySelectorAll('label'))
        .find((item) => item.textContent?.includes(label))!.querySelector('input')!;
      const read = check('朗读面试题');
      expect(read.checked).toBe(false);
      await act(async () => {
        check('授权本次连接自动记录回答').click();
        if (readQuestions) read.click();
      });
      await act(async () => { button('开启实时对话').click(); });
      expect(capture).toHaveBeenCalledOnce();
      expect(channel.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ready', read_questions: readQuestions }));
      expect(makeAudio).toHaveBeenCalledTimes(Number(readQuestions));

      await act(async () => {
        receive({ type: 'playback', turn_no: 1, playback_id: 1, question_id: 'first' });
        if (playbackMode === 'blocked') {
          receive({ type: 'playback_issue', reason: 'failed', turn_no: 1 });
          receive({ type: 'playback_issue', reason: 'unavailable', turn_no: 1 });
        }
      });
      expect(play).toHaveBeenCalledTimes(Number(readQuestions));
      expect(host!.textContent!.split('题目无法朗读，请阅读文字。').length - 1).toBe(Number(playbackMode === 'blocked'));
      if (audible) {
        const audio = makeAudio.mock.calls[0][0];
        expect(audio.muted).toBe(false);
        await act(async () => { receive({ type: 'interrupted', playback_id: 2 }); });
        expect(audio.muted).toBe(true);
        expect(channel.send).toHaveBeenCalledWith(JSON.stringify({
          type: 'playback_receipt', playback_id: 1, question_id: 'first', position_seconds: 0,
        }));
      }
      expect(conversation?.textContent).toContain('请介绍一次排障经历。');
      expect(stop).not.toHaveBeenCalled();
      expect(voiceSessionAction).not.toHaveBeenCalled();
      expect(serviceSpies.answer).not.toHaveBeenCalled();

      const original = '我先定位日志，再完成回滚。';
      if (stopBeforeCandidate) {
        await act(async () => { receive({ type: 'transcript', turn_no: 1, revision: 1, text: original }); });
        await act(async () => { button('结束收音并核对文字').click(); });
        expect(stop).toHaveBeenCalled();
        await act(async () => { button('带入文字框手动核对').click(); });
        expect(conversation?.textContent).toContain('请介绍一次排障经历。');
        expect(host!.querySelector('[data-test-composer-value]')?.getAttribute('data-test-composer-value')).toBe(original);
        expect(serviceSpies.answer).not.toHaveBeenCalled();
        expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
        return;
      }
      let acknowledge!: (value: { ok: boolean }) => void;
      let rejectSave!: (error: unknown) => void;
      if (pauseBeforeAck) {
        serviceSpies.answer.mockImplementationOnce(() => new Promise((resolve, reject) => { acknowledge = resolve; rejectSave = reject; }));
      }
      await act(async () => {
        receive({ type: 'candidate', turn_no: 1, text: original });
        receive({ type: 'candidate', turn_no: 1, text: '重复消息不得保存' });
      });
      expect(serviceSpies.answer).toHaveBeenCalledOnce();
      if (pauseBeforeAck) {
        expect(serviceSpies.answer).toHaveBeenCalledWith(expect.objectContaining({ turnNo: 1, answerText: original }));
        expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
        await act(async () => { button(playbackMode === 'stop before save ack' ? '结束收音并核对文字' : '暂停并撤销自动记录').click(); });
        expect(stop).toHaveBeenCalled();
        expect(voiceSessionAction).toHaveBeenCalledWith(grant, 'close');
        expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
        expect(conversation?.textContent).not.toContain('你如何验证修复？');
        if (closeWins || takeover) {
          const firstRequest = serviceSpies.answer.mock.calls[0][0];
          await act(async () => {
            rejectSave({ response: { status: 409, data: {
              error_code: 'voice_session_inactive',
              ...(closeWins ? { manual_review_allowed: true } : {}),
            } } });
          });
          const submit = button('确认并提交回答');
          expect(submit.disabled).toBe(takeover);
          expect(serviceSpies.answer).toHaveBeenCalledOnce();
          expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
          expect(conversation?.textContent).toContain('请介绍一次排障经历。');
          if (takeover) {
            await act(async () => { submit.click(); });
            expect(serviceSpies.answer).toHaveBeenCalledOnce();
            return;
          }
          expect(host!.querySelector('[data-test-composer-value]')?.getAttribute('data-test-composer-value')).toBe(original);
          let manualAck!: (value: { ok: boolean }) => void;
          serviceSpies.answer.mockImplementationOnce(() => new Promise((resolve) => { manualAck = resolve; }));
          await act(async () => { submit.click(); submit.click(); });
          expect(serviceSpies.answer).toHaveBeenCalledTimes(2);
          const manual = serviceSpies.answer.mock.calls[1][0];
          expect(manual.turnKey).not.toBe(firstRequest.turnKey);
          expect(manual.acceptance).toEqual({ input_source: 'voice', acceptance_method: 'manual' });
          expect(manual).toMatchObject({ turnNo: 1, answerText: original });
          expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
          expect(capture).toHaveBeenCalledOnce();
          await act(async () => { manualAck({ ok: true }); });
          expect(serviceSpies.nextQuestion).toHaveBeenCalledOnce();
          expect(conversation?.textContent).toContain('你如何验证修复？');
          return;
        }
        if (unknownSave) {
          await act(async () => { rejectSave(new Error('synthetic connection loss')); });
          expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
          expect(conversation?.textContent).not.toContain('你如何验证修复？');
          const firstRequest = serviceSpies.answer.mock.calls[0][0];
          const recovery = JSON.parse(sessionStorage.getItem('offerpilot:interview-studio:business-recovery:real:7:8')!);
          expect(recovery.state).toMatchObject({ turnNo: 1, turnKey: firstRequest.turnKey, answer: original, answerAcceptance: firstRequest.acceptance });
          await act(async () => { button('使用原尝试恢复').click(); });
          expect(serviceSpies.answer).toHaveBeenCalledTimes(2);
          expect(serviceSpies.answer.mock.calls[1][0]).toEqual(firstRequest);
          expect(serviceSpies.nextQuestion).toHaveBeenCalledOnce();
          expect(conversation?.textContent).toContain('你如何验证修复？');
          expect(host!.querySelector('[data-test-composer-value]')?.getAttribute('data-test-composer-value')).toBe('');
          return;
        }
        await act(async () => { acknowledge({ ok: true }); });
      }
      expect(serviceSpies.answer).toHaveBeenCalledOnce();
      expect(serviceSpies.nextQuestion).toHaveBeenCalledOnce();
      expect(conversation?.textContent).toContain('你如何验证修复？');
      if (pauseBeforeAck) {
        expect(Array.from(host!.querySelectorAll('button')).some((item) => item.textContent?.includes('带入文字框手动核对'))).toBe(false);
        expect(host!.querySelector('[data-test-composer-value]')?.getAttribute('data-test-composer-value')).toBe('');
        expect(channel.send).not.toHaveBeenCalledWith(expect.stringContaining('"type":"sync"'));
        expect(capture).toHaveBeenCalledOnce();
        return;
      }
      expect(stop).not.toHaveBeenCalled();
      if (audible) {
        await act(async () => {
          receive({ type: 'playback', turn_no: 1, playback_id: 4, question_id: 'stale-first' });
          receive({ type: 'playback_issue', reason: 'failed', turn_no: 1 });
        });
        expect(play).toHaveBeenCalledOnce();
        expect(host!.textContent).not.toContain('题目无法朗读');
        await act(async () => { receive({ type: 'playback', turn_no: 2, playback_id: 3, question_id: 'second' }); });
        expect(play).toHaveBeenCalledTimes(2);
      }

      if (playbackMode === 'leave while audible') {
        const lateMessage = channel.onmessage!;
        const audio = makeAudio.mock.calls[0][0];
        expect(audio.muted).toBe(false);
        expect(audio.srcObject).not.toBeNull();
        pauseAudio.mockClear();
        await act(async () => { host!.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="interview-evidence-panel"]')!.click(); });
        expect(host!.querySelector('[aria-label="本轮依据"]')).not.toBeNull();
        expect(stop).toHaveBeenCalled();
        expect(pauseAudio).toHaveBeenCalled();
        expect(audio.srcObject).toBeNull();
        expect(channel.close).toHaveBeenCalled();
        expect(closePeer).toHaveBeenCalled();
        expect(voiceSessionAction).toHaveBeenCalledWith(grant, 'close');

        await act(async () => {
          lateMessage({ data: JSON.stringify({ type: 'candidate', turn_no: 2, text: '退出后到达的转写' }) });
          lateMessage({ data: JSON.stringify({ type: 'playback', turn_no: 2, playback_id: 4, question_id: 'second' }) });
          button('返回回答').click();
        });
        expect(serviceSpies.answer).toHaveBeenCalledOnce();
        expect(serviceSpies.nextQuestion).toHaveBeenCalledOnce();
        expect(play).toHaveBeenCalledTimes(2);
        expect(capture).toHaveBeenCalledOnce();
        expect(host!.textContent).toContain('你如何验证修复？');
        expect(host!.textContent).not.toContain('退出后到达的转写');
        expect(button('开启实时对话').disabled).toBe(true);
        await act(async () => { check('授权本次连接自动记录回答').click(); });
        expect(button('开启实时对话').disabled).toBe(false);
        expect(capture).toHaveBeenCalledOnce();
        return;
      }

      await act(async () => {
        receive({ type: 'manual', turn_no: 2, text: '可核对转写', reason: '识别失败' });
      });
      expect(stop).toHaveBeenCalled();
      expect(voiceSessionAction).toHaveBeenCalledWith(grant, 'close');
      expect(button('带入文字框手动核对')).toBeDefined();
    } finally {
      if (originalMedia) Object.defineProperty(navigator, 'mediaDevices', originalMedia);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it('switches workspace labels without restarting the attempt or translating source content', async () => {
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio
        context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
        onClose={vi.fn()}
      />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.start).toHaveBeenCalledOnce();
    const answerArea = host!.querySelector('[data-interview-studio-answer]');
    expect(answerArea).not.toBeNull();
    expect(host!.textContent).toContain('请介绍一次排障经历。');

    await act(async () => setLocale('en-US'));
    expect(host!.textContent).toContain('Interview conversation');
    expect(host!.textContent).toContain('Round 1 / 5');
    expect(host!.textContent).toContain('请介绍一次排障经历。');
    expect(host!.querySelector('[data-interview-studio-answer]')).toBe(answerArea);
    expect(answerArea?.getAttribute('aria-label')).toBe('Answer workspace');
    expect(serviceSpies.start).toHaveBeenCalledOnce();
    expect(serviceSpies.answer).not.toHaveBeenCalled();
    expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
    expect(serviceSpies.finish).not.toHaveBeenCalled();
    expect(serviceSpies.discard).not.toHaveBeenCalled();
  });

  it('shows a persistent top-level progress state while feedback is being generated', async () => {
    serviceSpies.finish.mockImplementationOnce(() => new Promise(() => undefined));
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });

    const status = host!.querySelector<HTMLElement>('[data-interview-studio-status]');
    expect(status?.textContent).toContain('正在生成复盘，通常需要几十秒');
    expect(status?.closest('[data-interview-conversation-scroll]')).toBeNull();
    const generatingButton = button('正在生成复盘…');
    expect(generatingButton.getAttribute('aria-busy')).toBe('true');
    generatingButton.click();
    expect(serviceSpies.finish).toHaveBeenCalledTimes(1);
  });

  it('announces completed feedback and moves focus to the result', async () => {
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      serviceSpies.finish.mockResolvedValueOnce({
        proposal_id: 91,
        proposal_status: 'normal',
        proposal_hash: 'feedback-hash',
        proposal: {
          schema_version: 'mock-interview-feedback-v1',
          proposal_status: 'normal',
          strengths: [{ id: 'strength-1', text: '定位过程清晰。', evidence_refs: [] }],
          practice_points: [],
          follow_up_questions: [],
          next_practice_steps: [],
        },
      });
      serviceSpies.nextQuestion.mockImplementation(async (input: { turnNo: number }) => ({
        attempt_id: 41,
        turn: { turn_no: input.turnNo, question: `第 ${input.turnNo} 轮追问`, answer: '', question_kind: 'follow_up', parent_turn_no: input.turnNo - 1, basis_refs: [] },
      }));
      await act(async () => {
        root = createRoot(host = document.createElement('div'));
        document.body.appendChild(host);
        root.render(
          <InterviewStudio
            context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
            onClose={vi.fn()}
          />,
        );
        await Promise.resolve();
      });
      await act(async () => { await Promise.resolve(); });
      await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
      for (let round = 0; round < 5; round += 1) {
        await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
        await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
        await act(async () => { await Promise.resolve(); });
      }

      await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
      await act(async () => { await Promise.resolve(); });
      await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });

      const status = host!.querySelector<HTMLElement>('[data-interview-studio-status]');
      const result = host!.querySelector<HTMLElement>('[data-interview-feedback-result]');
      expect(host!.querySelectorAll('[data-interview-speaker="candidate"]')).toHaveLength(5);
      expect(status?.textContent).toContain('复盘已生成');
      expect(status?.closest('[data-interview-conversation-scroll]')).toBeNull();
      expect(result?.textContent).toContain('定位过程清晰');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      expect(document.activeElement).toBe(result);
      scrollIntoView.mockClear();
      await act(async () => { button('查看复盘').click(); });
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      expect(document.activeElement).toBe(result);
    } finally {
      if (originalScrollIntoView) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
      } else {
        delete (HTMLElement.prototype as { scrollIntoView?: typeof HTMLElement.prototype.scrollIntoView }).scrollIntoView;
      }
    }
  });

  it('explains when completed feedback contains no verifiable suggestions', async () => {
    serviceSpies.finish.mockResolvedValueOnce({
      proposal_id: 92,
      proposal_status: 'safe_empty',
      proposal_hash: 'safe-empty-hash',
      proposal: {
        schema_version: 'mock-interview-feedback-v1',
        proposal_status: 'safe_empty',
        strengths: [],
        practice_points: [],
        follow_up_questions: [],
        next_practice_steps: [],
      },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
          onContinueStandalonePractice={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(host!.querySelector('[data-interview-studio-status]')?.textContent).toContain('复盘已完成，暂无可验证建议');
    expect(host!.querySelector('[data-interview-feedback-result]')?.textContent).toContain('本轮没有生成可验证的复盘建议');
    expect(host!.textContent).not.toContain('继续专项学习');
  });

  it.each(['normal', 'safe_empty'])('offers a neutral standalone link for quick %s feedback', async (status) => {
    const continueLearning = vi.fn();
    const close = vi.fn();
    serviceSpies.finish.mockResolvedValueOnce({
      proposal_id: 101,
      proposal_status: status,
      proposal_hash: 'test-feedback',
      proposal: {
        schema_version: 'mock-interview-feedback-v1',
        proposal_status: status,
        strengths: [], practice_points: [], follow_up_questions: [], next_practice_steps: [],
      },
    });
    const context = { kind: 'quick_practice', caseId: 19, resumeId: 9, jdText: 'Synthetic', positionName: 'Synthetic' } as const;
    const renderStudio = (suspended = false) => root!.render(<InterviewStudio
      context={context}
      onClose={close}
      onContinueStandalonePractice={continueLearning}
      suspended={suspended}
    />);
    const background = document.createElement('button');
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      renderStudio();
    });
    expect(host!.textContent).not.toContain('继续专项学习');
    await act(async () => button('结束并生成复盘').click());
    await act(async () => button('继续专项学习').click());
    expect(continueLearning).toHaveBeenCalledOnce();
    const studio = host!.querySelector<HTMLElement>('[data-interview-studio]')!;
    const feedback = studio.querySelector<HTMLElement>('[data-interview-feedback-result]')!;
    host!.prepend(background);
    await act(async () => renderStudio(true));
    expect(studio.style.display).toBe('none');
    background.focus();
    expect(document.activeElement).toBe(background);
    await act(async () => renderStudio());
    expect(studio.style.display).toBe('');
    expect(host!.querySelector('[data-interview-feedback-result]')).toBe(feedback);
    expect(document.activeElement).toBe(feedback);
    expect(background.inert).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(serviceSpies.start).toHaveBeenCalledOnce();
    expect(serviceSpies.finish).toHaveBeenCalledOnce();
    expect(serviceSpies.answer).not.toHaveBeenCalled();
  });

  it('surfaces terminal feedback failures above the scroller and focuses recovery', async () => {
    serviceSpies.finish.mockRejectedValueOnce({
      response: { status: 502, data: { error_code: 'mock_interview_unverifiable', attempt_id: 41 } },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });

    const status = host!.querySelector<HTMLElement>('[data-interview-studio-status]');
    expect(status?.textContent).toContain('AI 输出未通过证据验证');
    expect(status?.closest('[data-interview-conversation-scroll]')).toBeNull();
    expect(document.activeElement).toBe(status);
    expect(host!.textContent).toContain('重新开始练习');
  });

  it('surfaces unknown feedback results above the scroller with the original-key recovery', async () => {
    serviceSpies.finish.mockRejectedValueOnce({
      response: { status: 502, data: { error_code: 'mock_interview_feedback_result_unknown', attempt_id: 41 } },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });

    const status = host!.querySelector<HTMLElement>('[data-interview-studio-status]');
    expect(status?.textContent).toContain('复盘结果待确认，已保留原 feedback key');
    expect(status?.closest('[data-interview-conversation-scroll]')).toBeNull();
    expect(document.activeElement).toBe(status);
    expect(host!.textContent).toContain('使用原尝试恢复');
    expect(serviceSpies.finish).toHaveBeenCalledTimes(1);
  });

  it('treats provider_error as a same-key reconciliation, never a restart', async () => {
    serviceSpies.nextQuestion.mockRejectedValueOnce({
      response: { status: 502, data: { error_code: 'mock_interview_provider_error', attempt_id: 41 } },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(host!.textContent).toContain('下一题结果待确认，已保留原 question key');
    expect(host!.textContent).toContain('使用原尝试恢复');
    expect(host!.textContent).not.toContain('重新开始练习');
    expect(serviceSpies.discard).not.toHaveBeenCalled();
  });

  it('treats idempotency conflicts as a restart with fresh keys, not a same-key retry', async () => {
    serviceSpies.nextQuestion.mockRejectedValueOnce({
      response: { status: 409, data: { error_code: 'mock_interview_turn_idempotency_conflict', attempt_id: 41 } },
    });
    const context = { kind: 'application_event' as const, applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' };
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={context} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    const firstStart = serviceSpies.start.mock.calls[0]?.[0] as { attemptKey: string; questionKey: string };

    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(host!.textContent).not.toContain('使用原尝试恢复');
    expect(host!.textContent).toContain('重新开始练习');
    await act(async () => { button('重新开始练习').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(serviceSpies.discard).not.toHaveBeenCalled();
    const restarted = serviceSpies.start.mock.calls[1]?.[0] as { attemptKey: string; questionKey: string };
    expect(restarted.attemptKey).not.toBe(firstStart.attemptKey);
    expect(restarted.questionKey).not.toBe(firstStart.questionKey);
  });

  it('restarts a terminally unverifiable question with fresh keys instead of retrying the failed key', async () => {
    serviceSpies.nextQuestion.mockRejectedValueOnce({
      response: {
        status: 502,
        data: { error_code: 'mock_interview_unverifiable', attempt_id: 41 },
      },
    });
    const context = { kind: 'application_event' as const, applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' };
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={context} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    const firstStart = serviceSpies.start.mock.calls[0]?.[0] as { attemptKey: string; questionKey: string };

    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(host!.textContent).toContain('AI 输出未通过证据验证');
    expect(host!.textContent).not.toContain('使用原尝试恢复');
    await act(async () => { button('重新开始练习').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(serviceSpies.discard).not.toHaveBeenCalled();
    expect(serviceSpies.start).toHaveBeenCalledTimes(2);
    const restarted = serviceSpies.start.mock.calls[1]?.[0] as { attemptKey: string; questionKey: string };
    expect(restarted.attemptKey).not.toBe(firstStart.attemptKey);
    expect(restarted.questionKey).not.toBe(firstStart.questionKey);
  });

  it('does not call business services during media stages and submits confirmed text once', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。', companyName: '示例公司', positionName: '平台工程师' }}
          onClose={onClose}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.start).toHaveBeenCalledTimes(1);

    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.answer).not.toHaveBeenCalled();
    expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();

    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.answer).not.toHaveBeenCalled();

    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.answer).toHaveBeenCalledTimes(1);
    expect(serviceSpies.answer).toHaveBeenCalledWith(expect.objectContaining({ answerText: '我先定位日志，再完成回滚。' }));
    expect(serviceSpies.saveVoiceReview).toHaveBeenCalledTimes(1);
    expect(serviceSpies.nextQuestion).toHaveBeenCalledTimes(1);
  });

  it('uses a new question key for each successful round', async () => {
    serviceSpies.nextQuestion.mockImplementation(async (input: { turnNo: number }) => ({
      attempt_id: 41,
      turn: { turn_no: input.turnNo, question: `第 ${input.turnNo} 轮追问`, answer: '', question_kind: 'follow_up', parent_turn_no: input.turnNo - 1, basis_refs: [] },
    }));
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });

    for (let round = 0; round < 2; round += 1) {
      await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
      await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
      await act(async () => { await Promise.resolve(); });
    }

    const firstKey = (serviceSpies.nextQuestion.mock.calls[0]?.[0] as { questionKey: string }).questionKey;
    const secondKey = (serviceSpies.nextQuestion.mock.calls[1]?.[0] as { questionKey: string }).questionKey;
    expect(firstKey).toMatch(/^question-/);
    expect(secondKey).toMatch(/^question-/);
    expect(secondKey).not.toBe(firstKey);
  });

  it('switches between answer and evidence without calling business services', async () => {
    serviceSpies.start.mockResolvedValueOnce({
      attempt_id: 41,
      turn: {
        turn_no: 1,
        question: '请介绍一次排障经历。',
        answer: '',
        question_kind: 'new_topic',
        basis_refs: [{ source: 'jd', path: '/jd/text', excerpt: '需要排障与回滚能力。' }],
      },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。', companyName: '示例公司', positionName: '平台工程师' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    const tabs = Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'));
    expect(tabs.map((tab) => tab.textContent)).toEqual(['回答', '依据']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(host!.querySelector('[aria-label="回答工作台"]')).not.toBeNull();
    const startCalls = serviceSpies.start.mock.calls.length;

    await act(async () => { button('岗位描述 · 本次练习快照').click(); });
    expect(host!.querySelectorAll<HTMLElement>('[role="tab"]')[1]?.getAttribute('aria-selected')).toBe('true');
    expect(host!.querySelector('[aria-label="本轮依据"]')).not.toBeNull();
    await act(async () => { host!.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]?.click(); });
    expect(host!.querySelectorAll<HTMLElement>('[role="tab"]')[0]?.getAttribute('aria-selected')).toBe('true');
    expect(serviceSpies.start).toHaveBeenCalledTimes(startCalls);
    expect(serviceSpies.answer).not.toHaveBeenCalled();
    expect(serviceSpies.nextQuestion).not.toHaveBeenCalled();
  });

  it('renders a confirmed answer as a candidate chat message', async () => {
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    const candidateMessage = host!.querySelector('[data-interview-speaker="candidate"]');
    expect(candidateMessage?.textContent).toContain('你');
    expect(candidateMessage?.textContent).toContain('我先定位日志，再完成回滚。');
  });

  it('exposes a mobile answer-workspace trigger', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。' }}
          onClose={onClose}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    const trigger = button('打开回答工作台');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe('interview-answer-workspace');
    await act(async () => {
      trigger.click();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(host!.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]);
    await act(async () => {
      host!.querySelector('[data-interview-studio]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('restores a business result-unknown with the original attempt and turn key', async () => {
    window.sessionStorage.setItem('offerpilot:interview-studio:business-recovery:real:7:8', JSON.stringify({
      attemptKey: 'attempt-original',
      attemptId: 41,
      state: {
        phase: 'result_unknown',
        answerMode: 'text',
        turnNo: 1,
        maxTurns: 5,
        question: 'Describe a debugging incident.',
        answer: 'I located the logs and completed a rollback.',
        turnKey: 'turn-original',
        questionKey: null,
        feedbackKey: null,
        pendingOperation: 'answer',
        resultUnknown: true,
        error: 'Result needs confirmation',
      },
      timeline: [{
        turn_no: 1,
        question: 'Describe a debugging incident.',
        answer: 'I located the logs and completed a rollback.',
        question_kind: 'new_topic',
        basis_refs: [],
        confirmed: false,
      }],
    }));
    const onClose = vi.fn();
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'Debugging and rollback.', companyName: 'Example', positionName: 'Platform Engineer' }}
          onClose={onClose}
        />,
      );
      await Promise.resolve();
    });
    expect(serviceSpies.start).not.toHaveBeenCalled();
    await act(async () => { button('使用原尝试恢复').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.answer).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: 41,
      turnKey: 'turn-original',
      answerText: 'I located the logs and completed a rollback.',
    }));
    expect(window.sessionStorage.getItem('offerpilot:interview-studio:business-recovery:real:7:8')).toBeNull();
  });

  it('persists an initial result-unknown attempt key until the user retries it', async () => {
    serviceSpies.start.mockRejectedValueOnce({
      response: { status: 502, data: { error_code: 'mock_interview_provider_error' } },
    });
    const context = { kind: 'application_event' as const, applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'Debugging and rollback.', companyName: 'Example', positionName: 'Platform Engineer' };
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={context} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    const stored = JSON.parse(window.sessionStorage.getItem('offerpilot:interview-studio:start-recovery:real:7:8') ?? 'null') as { attemptKey: string; questionKey: string };
    expect(stored.attemptKey).toMatch(/^attempt-/);
    expect(stored.questionKey).toMatch(/^question-/);

    await act(async () => {
      root?.unmount();
      host?.remove();
      root = undefined;
      host = undefined;
    });
    serviceSpies.start.mockResolvedValueOnce({
      attempt_id: 41,
      turn: { turn_no: 1, question: '请介绍一次排障经历。', answer: '', question_kind: 'new_topic', basis_refs: [] },
    });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={context} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    expect(serviceSpies.start).toHaveBeenCalledTimes(1);
    await act(async () => { button('使用原尝试恢复').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(serviceSpies.start).toHaveBeenCalledWith(expect.objectContaining({ attemptKey: stored.attemptKey, questionKey: stored.questionKey }));
    expect(window.sessionStorage.getItem('offerpilot:interview-studio:start-recovery:real:7:8')).toBeNull();
  });

  it('does not start two attempts during a React StrictMode effect probe', async () => {
    const context = { kind: 'application_event' as const, applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'Debugging and rollback.', companyName: 'Example', positionName: 'Platform Engineer' };
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<React.StrictMode><InterviewStudio context={context} onClose={vi.fn()} /></React.StrictMode>);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });

    expect(serviceSpies.start).toHaveBeenCalledTimes(1);
  });

  it('cleans the initial retry timer when StrictMode Studio unmounts', async () => {
    vi.useFakeTimers();
    try {
      serviceSpies.start.mockResolvedValueOnce({ status: 'pending', retry_after_ms: 1000 });
      const context = { kind: 'application_event' as const, applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'Debugging and rollback.', companyName: 'Example', positionName: 'Platform Engineer' };
      await act(async () => {
        root = createRoot(host = document.createElement('div'));
        document.body.appendChild(host);
        root.render(<React.StrictMode><InterviewStudio context={context} onClose={vi.fn()} /></React.StrictMode>);
        await Promise.resolve();
      });
      await act(async () => { await Promise.resolve(); });
      expect(serviceSpies.start).toHaveBeenCalledTimes(1);

      await act(async () => {
        root?.unmount();
        host?.remove();
        root = undefined;
        host = undefined;
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(serviceSpies.start).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues to the next question when voice review persistence is still pending', async () => {
    let releaseReview!: (value: unknown) => void;
    serviceSpies.saveVoiceReview.mockImplementationOnce(() => new Promise((resolve) => { releaseReview = resolve; }));
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。', companyName: '示例公司', positionName: '平台工程师' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(serviceSpies.answer).toHaveBeenCalledTimes(1);
    expect(serviceSpies.nextQuestion).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem('offerpilot:interview-studio:voice-recovery:real:7:8')).not.toBeNull();
    releaseReview({ ok: true });
    await act(async () => { await Promise.resolve(); });
    expect(window.sessionStorage.getItem('offerpilot:interview-studio:voice-recovery:real:7:8')).toBeNull();
  });

  it('keeps deterministic voice review validation failures distinct from unknown results', async () => {
    serviceSpies.saveVoiceReview.mockRejectedValueOnce({ response: { status: 422 } });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(
        <InterviewStudio
          context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: '需要排障与回滚能力。', companyName: '示例公司', positionName: '平台工程师' }}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { button('开启连续语音模式').click(); await Promise.resolve(); });
    await act(async () => { button('结束本轮录音').click(); await Promise.resolve(); });
    await act(async () => { button('确认录音文字').click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(serviceSpies.nextQuestion).toHaveBeenCalledTimes(1);
    expect(host!.textContent).toContain('表达复盘数据未通过校验');
  });

  // Safety cases retained from the retired MockInterviewDrawer on the active owner.
  it('does not render raw provider details or delete an attempt for a pre-attempt 422', async () => {
    serviceSpies.start.mockRejectedValueOnce({ response: { status: 422, data: { error_code: 'mock_interview_invalid_payload', error: 'secret-provider-detail' } } });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'JD' }} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    expect(host!.textContent).not.toContain('secret-provider-detail');
    expect(serviceSpies.discard).not.toHaveBeenCalled();
    expect(serviceSpies.start).toHaveBeenCalledTimes(1);
  });

  it('keeps a confirmed attempt read-only without exposing destructive retry', async () => {
    serviceSpies.finish.mockRejectedValueOnce({ response: { status: 409, data: { error_code: 'mock_interview_attempt_confirmed', attempt_id: 41, error: 'secret-provider-detail' } } });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'JD' }} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
    expect(host!.textContent).toContain('本次练习已有确认结果');
    expect(host!.textContent).not.toContain('secret-provider-detail');
    expect(host!.textContent).not.toContain('重新开始练习');
    expect(host!.textContent).not.toContain('使用原尝试恢复');
    expect(serviceSpies.discard).not.toHaveBeenCalled();
  });

  it.each([404, 503])('does not start a replacement before cleanup is resolved (%s)', async (status) => {
    serviceSpies.finish.mockRejectedValueOnce({ response: { status: 404, data: { error_code: 'mock_interview_attempt_not_found', attempt_id: 41 } } });
    serviceSpies.discard.mockRejectedValueOnce({ response: { status } });
    await act(async () => {
      root = createRoot(host = document.createElement('div'));
      document.body.appendChild(host);
      root.render(<InterviewStudio context={{ kind: 'application_event', applicationId: 7, eventId: 8, resumeId: 9, jdVersionId: 10, jdText: 'JD' }} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    await act(async () => { await Promise.resolve(); });
    const original = serviceSpies.start.mock.calls[0][0];
    await act(async () => { button('结束并生成复盘').click(); await Promise.resolve(); });
    await act(async () => { button('重新开始练习').click(); await Promise.resolve(); });
    expect(serviceSpies.discard.mock.calls[0][0].attemptId).toBe(41);
    if (status === 503) {
      expect(serviceSpies.start).toHaveBeenCalledTimes(1);
      expect(host!.textContent).toContain('旧练习清理结果待确认');
      await act(async () => { button('重新开始练习').click(); await Promise.resolve(); });
      expect(serviceSpies.discard.mock.calls[1][0].attemptId).toBe(41);
    }
    expect(serviceSpies.start).toHaveBeenCalledTimes(2);
    expect(serviceSpies.start.mock.calls[1][0].attemptKey).not.toBe(original.attemptKey);
  });

});
