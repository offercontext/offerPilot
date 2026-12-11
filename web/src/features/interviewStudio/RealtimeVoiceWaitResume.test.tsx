// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import RealtimeVoicePanel from './RealtimeVoicePanel';
import {
  initialRealtimeState, RealtimeVoiceController, type RealtimeState,
} from '@/features/mockInterviewVoice/realtimeVoiceController';

vi.mock('@/services/interviewVoice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/interviewVoice')>();
  return { ...actual, voiceCapabilities: vi.fn().mockResolvedValue({ available: true, consent_revision: 'v1' }) };
});

const opening = '先核对订单与失败日志。';
const fullAnswer = opening + '然后检查回调是否重复。';
const grant = { session_id: 'session', attempt_id: 1, epoch: 1, token: 'fixture', consent_revision: 'v1' };
const input = { context: { kind: 'quick_practice' as const, caseId: 1 }, attemptId: 1, turnNo: 1, takeover: false, consentRevision: 'v1' };

function mountWaitPanel() {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const media = { send: vi.fn(), mute: vi.fn(), close: vi.fn() };
  const copy = vi.fn();
  let acknowledge!: () => void;
  const ack = new Promise<void>(resolve => { acknowledge = resolve; });
  const save = vi.fn(async (): Promise<'saved'> => {
    await ack;
    controller.questionReady(2);
    return 'saved';
  });
  const controller = new RealtimeVoiceController({ onState: render, onAnswer: save }, {
    create: vi.fn().mockResolvedValue(grant), action: vi.fn().mockResolvedValue(undefined),
    connect: vi.fn().mockResolvedValue(media), key: () => 'immutable-test-key',
  });
  function render(state: RealtimeState = initialRealtimeState) {
    root.render(<RealtimeVoicePanel state={state} turnNo={state.turnNo ?? 1} disabled={false}
      onStart={vi.fn()} onPause={() => void controller.pause()}
      onStop={() => controller.stopForReview()} onRepeat={vi.fn()} onManual={copy} onDiscard={vi.fn()} />);
  }
  const send = async (payload: object) => { await act(async () => { await controller.receive(payload); }); };
  const wait = async () => {
    await act(async () => { render(); await controller.start(input); });
    await send({ type: 'transcript', revision: 5, turn_no: 1, text: opening + '等一下' });
    await send({ type: 'control', intent: 'wait', revision: 5, turn_no: 1, retained_text: opening });
  };
  const finish = async () => {
    acknowledge();
    await act(async () => { await controller.pause(); root.unmount(); });
    host.remove();
  };
  return { host, media, copy, acknowledge, save, controller, send, wait, finish };
}

it('shows actual same-turn speech resumption without advancing before one acknowledged answer', async () => {
  const f = mountWaitPanel();
  const status = () => f.host.querySelector('p[role=status][aria-live=polite][aria-atomic=true]')?.textContent;
  try {
    await f.wait();
    expect(status()).toContain('继续思考');
    expect(f.host.textContent).toContain(opening);
    await f.send({ type: 'transcript', revision: 5, turn_no: 1, text: opening });
    await f.send({ type: 'speech_resumed', revision: 7, turn_no: 2 });
    await f.send({ type: 'speech_resumed', revision: 4, turn_no: 1 });
    expect(status()).toContain('继续思考');
    expect(f.save).not.toHaveBeenCalled();

    await f.send({ type: 'speech_resumed', revision: 6, turn_no: 1 });
    expect(status()).toContain('正在听取回答');
    expect(f.host.textContent).toContain(opening);
    expect(f.save).not.toHaveBeenCalled();
    await f.send({ type: 'control', intent: 'wait', revision: 5, turn_no: 1, retained_text: opening });
    expect(status()).toContain('正在听取回答');
    const candidate = { type: 'candidate', revision: 7, turn_no: 1, text: fullAnswer };
    let business!: Promise<void>;
    await act(async () => { business = f.controller.receive(candidate); });
    await f.send(candidate);
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ text: fullAnswer, turnNo: 1, turnKey: 'immutable-test-key' }));
    expect(f.media.send).not.toHaveBeenCalled();
    await act(async () => { f.acknowledge(); await business; });
    expect(f.media.send).toHaveBeenCalledOnce();
    expect(f.media.send).toHaveBeenCalledWith({ type: 'sync', turn_no: 2, read_questions: false });
    expect(f.host.textContent).not.toContain(fullAnswer);
  } finally { await f.finish(); }
});

it('offers the retained answer for manual review if the user stops while waiting', async () => {
  const f = mountWaitPanel();
  const button = (label: string) => [...f.host.querySelectorAll('button')].find(b => b.textContent === label);
  try {
    await f.wait();
    await act(async () => button('结束收音并核对文字')?.click());
    expect(f.media.close).toHaveBeenCalledOnce();
    await f.send({ type: 'speech_resumed', revision: 7, turn_no: 1 });
    expect(f.controller.state.status).toBe('manual');
    const copy = button('带入文字框手动核对');
    expect(copy).toBeDefined();
    await act(async () => copy?.click());
    expect(f.copy).toHaveBeenCalledWith(opening);
    expect(f.save).not.toHaveBeenCalled();
  } finally { await f.finish(); }
});
