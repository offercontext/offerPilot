import {
  automaticAcceptance, createVoiceSession, voiceOffer, voiceSessionAction,
  type VoiceGrant,
} from '@/services/interviewVoice';
import type { InterviewStudioContext } from '@/services/mockInterviews';
import type { AnswerAcceptance } from '@/types/mockInterview';

export type PlaybackIssue = 'unavailable' | 'failed' | 'browser';

export interface RealtimeState {
  status: 'idle' | 'connecting' | 'listening' | 'waiting' | 'submitting' | 'paused' | 'manual';
  locked: boolean;
  transcript: string;
  turnNo?: number;
  supplemental: boolean;
  message: string;
  revocationPending?: boolean;
  readQuestions: boolean;
  playbackIssue?: PlaybackIssue;
}
export interface RealtimeAnswer {
  text: string; turnNo: number; turnKey: string; acceptance: AnswerAcceptance;
}
export interface MediaConnection { send(data: object): void; mute(): void; close(): void }
interface Dependencies {
  create: typeof createVoiceSession;
  action: typeof voiceSessionAction;
  connect: typeof connectMedia;
  key: () => string;
}
interface Options {
  onState: (state: RealtimeState) => void;
  onAnswer: (answer: RealtimeAnswer) => Promise<'saved' | 'unknown' | 'failed'>;
}
export const initialRealtimeState: RealtimeState = {
  status: 'idle', locked: false, transcript: '', supplemental: false, message: '', readQuestions: false,
};

export class RealtimeVoiceController {
  state = { ...initialRealtimeState };
  private generation = 0;
  private grant?: VoiceGrant;
  private media?: MediaConnection;
  private abort?: AbortController;
  private heartbeat?: ReturnType<typeof setInterval>;
  private turnNo = 0;
  private sealedTurn = 0;
  private lastRevision = -1;
  private lastRepeatRevision = -1;
  private businessPending = false;
  private deps: Dependencies;

  constructor(private options: Options, deps: Partial<Dependencies> = {}) {
    this.deps = {
      create: createVoiceSession, action: voiceSessionAction, connect: connectMedia,
      key: () => crypto.randomUUID(), ...deps,
    };
  }
  private patch(data: Partial<RealtimeState>) {
    this.state = { ...this.state, ...data };
    this.options.onState(this.state);
  }
  async start({ readQuestions = false, ...input }: {
    context: InterviewStudioContext; attemptId: number; turnNo: number;
    consentRevision: string; takeover: boolean; readQuestions?: boolean;
  }) {
    if (this.state.locked || this.businessPending || this.state.transcript.trim()) return;
    const generation = ++this.generation;
    this.turnNo = input.turnNo;
    this.sealedTurn = 0;
    this.lastRevision = -1;
    this.lastRepeatRevision = -1;
    this.patch({ status: 'connecting', locked: true, message: '', transcript: '', turnNo: input.turnNo, supplemental: false, revocationPending: false, readQuestions, playbackIssue: undefined });
    try {
      const grant = await this.deps.create({ ...input, requestKey: this.deps.key() });
      if (generation !== this.generation) {
        await this.deps.action(grant, 'close');
        return;
      }
      this.grant = grant;
      this.abort = new AbortController();
      this.heartbeat = setInterval(() => {
        void this.deps.action(grant, 'heartbeat').catch(() => {
          if (generation === this.generation) void this.pause('语音授权已失效，请恢复后重新开启。');
        });
      }, 10000);
      const media = await this.deps.connect(grant,
        (data) => { if (generation === this.generation) void this.receive(data); },
        () => { if (generation === this.generation) void this.pause('媒体连接中断，已停止麦克风。'); },
        this.abort.signal, { readQuestions, turnNo: input.turnNo },
      );
      if (generation !== this.generation) { media.close(); return; }
      this.media = media;
      this.patch({ status: 'listening', message: '正在听取回答，可随时暂停或切换人工核对。' });
    } catch (error) {
      if (generation !== this.generation) return;
      const code = (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
      await this.pause(code === 'voice_session_owned'
        ? '其他页面正在实时对话。确认接管后可以重新开启。'
        : '实时语音未能连接，请检查模型、麦克风权限和本地服务。');
    }
  }
  async receive(raw: unknown) {
    if (!this.grant || !this.state.locked || typeof raw !== 'object' || !raw) return;
    const data = raw as Record<string, unknown>;
    if (data.type === 'expired') { await this.pause('语音授权已失效，请主动重新开启。'); return; }
    if (data.type === 'browser_playback_issue') {
      if (this.state.readQuestions && this.state.playbackIssue !== 'browser') this.patch({ playbackIssue: 'browser' });
      return;
    }
    if (data.turn_no !== this.turnNo) return;
    if (data.type === 'playback_issue') {
      if (this.state.readQuestions && !this.state.playbackIssue
          && (data.reason === 'unavailable' || data.reason === 'failed')) {
        this.patch({ playbackIssue: data.reason });
      }
      return;
    }
    if (data.type === 'manual' || (data.type === 'control' && data.intent === 'manual')) {
      const supplemental = this.businessPending || this.sealedTurn === this.turnNo;
      this.patch({ transcript: typeof data.text === 'string' ? data.text : this.state.transcript, supplemental });
      await this.pause(typeof data.reason === 'string' ? data.reason : '请核对文字并手动处理。', true);
      return;
    }
    if (data.type === 'transcript') {
      if (typeof data.revision !== 'number' || data.revision < this.lastRevision) return;
      this.lastRevision = data.revision;
      this.patch({ transcript: typeof data.text === 'string' ? data.text : '',
        supplemental: data.supplemental === true });
    } else if (data.type === 'speech_resumed') {
      const revision = data.revision;
      if (this.state.status !== 'waiting' || typeof revision !== 'number'
          || !Number.isSafeInteger(revision) || revision <= this.lastRevision) return;
      this.lastRevision = revision;
      this.patch({ status: 'listening', message: '正在听取回答，可随时暂停或切换人工核对。' });
    } else if (data.type === 'control') {
      const revision = data.revision;
      if (typeof revision === 'number' && Number.isSafeInteger(revision)) {
        if (revision < this.lastRevision
            || (data.intent === 'repeat' && revision <= this.lastRepeatRevision)) return;
        this.lastRevision = revision;
        if (data.intent === 'repeat') this.lastRepeatRevision = revision;
      }
      const transcript = (data.intent === 'wait' || data.intent === 'repeat')
        && typeof data.retained_text === 'string' ? data.retained_text : '';
      this.patch({ status: 'waiting', transcript, message: '继续思考，准备好后直接开口。' });
      if (data.intent === 'repeat') this.repeat();
    } else if (data.type === 'candidate') {
      if (this.businessPending || this.sealedTurn === this.turnNo || !['listening', 'waiting'].includes(this.state.status)) return;
      if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 30000) {
        await this.pause('未取得有效文字，请手动核对。', true); return;
      }
      this.sealedTurn = this.turnNo;
      this.businessPending = true;
      const generation = this.generation;
      this.patch({ status: 'submitting', transcript: data.text, message: '正在保存回答并准备下一题…' });
      try {
        const result = await this.options.onAnswer({ text: data.text, turnNo: this.turnNo,
          turnKey: this.deps.key(), acceptance: automaticAcceptance(this.grant) });
        if (generation !== this.generation) return;
        if (result !== 'saved') await this.pause(result === 'unknown'
          ? '提交结果待确认。请使用原尝试恢复，不能把续说当作新回答。'
          : '回答未保存，请恢复业务状态后手动处理。', true);
      } catch {
        if (generation === this.generation) await this.pause('提交结果待确认，请使用原尝试恢复。', true);
      } finally { this.businessPending = false; }
    }
  }
  questionReady(turnNo: number) {
    if (turnNo === this.turnNo) return;
    if (!this.media || !this.grant || !this.state.locked) {
      // Saving can advance the Studio after the user has already closed media.
      // This is no longer a draft for the current question; keep only true supplements.
      if (this.state.transcript && !this.state.supplemental) this.patch({ transcript: '' });
      return;
    }
    if (this.state.supplemental && this.state.transcript) {
      void this.pause('有待处理的补充文字，请先人工处理。', true); return;
    }
    this.turnNo = turnNo;
    this.lastRevision = -1;
    this.lastRepeatRevision = -1;
    this.patch({ status: 'listening', transcript: '', turnNo, supplemental: false, message: '正在听取回答。',
      playbackIssue: this.state.playbackIssue === 'browser' ? 'browser' : undefined });
    this.media.send({ type: 'sync', turn_no: turnNo, read_questions: this.state.readQuestions && this.state.playbackIssue !== 'browser' });
  }
  repeat() {
    if (this.state.readQuestions && this.state.playbackIssue !== 'browser') {
      this.media?.send({ type: 'repeat', read_questions: true });
    }
  }
  stopForReview() { void this.pause('已停止收音，请核对现有转写；末尾可能尚未识别完整。', true); }
  discardTranscript() {
    if (this.state.locked || this.businessPending) return;
    this.patch({ transcript: '', supplemental: false });
  }
  async pause(message = '已暂停。重新开启需要再次授权本场自动记录。', manual = false) {
    const generation = ++this.generation;
    this.abort?.abort();
    this.abort = undefined;
    this.media?.close();
    this.media = undefined;
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.patch({ status: manual ? 'manual' : 'paused', message, revocationPending: false });
    const grant = this.grant;
    if (grant) {
      try { await this.deps.action(grant, 'close'); }
      catch {
        if (generation === this.generation) this.patch({ locked: true, revocationPending: true });
        return;
      }
      if (generation !== this.generation) return;
      if (this.grant === grant) this.grant = undefined;
    }
    this.patch({ locked: false });
  }
}

export async function connectMedia(
  grant: VoiceGrant, message: (data: unknown) => void, disconnected: () => void,
  signal: AbortSignal, playbackOptions?: { readQuestions: boolean; turnNo: number },
): Promise<MediaConnection> {
  const readQuestions = playbackOptions?.readQuestions === true;
  let currentTurn = playbackOptions?.turnNo;
  const peer = new RTCPeerConnection({ iceServers: [] });
  let stream: MediaStream | undefined;
  let audio: HTMLAudioElement | undefined;
  let channel: RTCDataChannel;
  try {
    channel = peer.createDataChannel('pipecat');
  } catch (error) { peer.close(); throw error; }
  let browserPlaybackFailed = false;
  const playbackFailed = () => {
    if (closed || browserPlaybackFailed) return;
    browserPlaybackFailed = true;
    if (audio) audio.muted = true;
    message({ type: 'browser_playback_issue' });
  };
  let closed = false;
  const handshake = new AbortController();
  let playback = -1;
  let playbackStart = -1;
  let questionId: unknown;
  let ping: ReturnType<typeof setInterval> | undefined;
  const playAudio = () => {
    if (!audio?.srcObject || closed || browserPlaybackFailed) return;
    const requestedTurn = currentTurn;
    const requestedPlayback = playback;
    try {
      void audio.play().catch(() => {
        if (requestedTurn === currentTurn && requestedPlayback === playback) playbackFailed();
      });
    } catch { playbackFailed(); }
  };
  const media: MediaConnection = {
    send: (data) => {
      if ('type' in data && data.type === 'sync' && 'turn_no' in data && typeof data.turn_no === 'number') {
        currentTurn = data.turn_no;
        if (audio) audio.muted = true;
      }
      if (!closed && channel.readyState === 'open') channel.send(JSON.stringify(data));
    },
    mute: () => {
      if (!audio) return;
      audio.muted = true;
      media.send({ type: 'interrupt', playback_id: playback, question_id: questionId,
        position_seconds: Math.max(0, audio.currentTime - playbackStart) });
    },
    close: () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', media.close);
      handshake.abort(new Error('Voice connection cancelled'));
      clearInterval(ping);
      stream?.getTracks().forEach((track) => track.stop());
      if (audio) { audio.pause(); audio.srcObject = null; }
      channel.close(); peer.close();
    },
  };
  signal.addEventListener('abort', media.close, { once: true });
  if (signal.aborted) { media.close(); throw new Error('Voice connection cancelled'); }
  try {
    if (readQuestions) {
      try {
        audio = new Audio();
        audio.muted = true;
        audio.onerror = playbackFailed;
      } catch { playbackFailed(); }
    }
    const opened = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    } });
    // getUserMedia cannot be aborted while a native permission dialog is open.
    if (closed) {
      opened.getTracks().forEach((track) => track.stop());
      throw new Error('Voice connection cancelled');
    }
    stream = opened;
    opened.getTracks().forEach((track) => {
      peer.addTrack(track, opened);
      track.onended = () => { if (!closed) disconnected(); };
    });
    peer.ontrack = (event) => {
      if (!audio || closed || browserPlaybackFailed) return;
      try {
        audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        if (playbackStart >= 0 && !audio.muted) playAudio();
      } catch { playbackFailed(); }
    };
    peer.onconnectionstatechange = () => {
      if (!closed && ['failed', 'disconnected', 'closed'].includes(peer.connectionState)) disconnected();
    };
    channel.onclose = () => { if (!closed) disconnected(); };
    channel.onmessage = (event) => {
      if (closed) return;
      try {
        const data = JSON.parse(event.data);
        if (audio && data.type === 'interrupted') {
          audio.muted = true;
          media.send({ type: 'playback_receipt', playback_id: playback, question_id: questionId,
            position_seconds: Math.max(0, audio.currentTime - playbackStart) });
          playback = data.playback_id;
          playbackStart = -1;
        }
        if (audio && !browserPlaybackFailed && data.type === 'playback' && data.turn_no === currentTurn && data.playback_id >= playback) {
          const newPlayback = playbackStart < 0 || data.playback_id !== playback || questionId !== data.question_id;
          if (newPlayback) playbackStart = audio.currentTime;
          questionId = data.question_id;
          playback = data.playback_id;
          audio.muted = false;
          if (newPlayback) playAudio();
        }
        message(data);
      } catch { /* malformed data is never a business command */ }
    };
    // The deadline covers negotiation and channel readiness, not just the final await.
    const timer = setTimeout(() => handshake.abort(new Error('Media connection timeout')), 15000);
    let iceTimer: ReturnType<typeof setTimeout> | undefined;
    let rejectOnAbort: () => void = () => undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectOnAbort = () => reject(handshake.signal.reason);
      handshake.signal.addEventListener('abort', rejectOnAbort, { once: true });
    });
    const open = new Promise<void>((resolve) => {
      if (channel.readyState === 'open') resolve();
      else channel.onopen = () => resolve();
    });
    const negotiate = async () => {
      const offer = await peer.createOffer();
      handshake.signal.throwIfAborted();
      await peer.setLocalDescription(offer);
      handshake.signal.throwIfAborted();
      if (peer.iceGatheringState !== 'complete') await new Promise<void>((resolve, reject) => {
        iceTimer = setTimeout(() => reject(new Error('ICE gathering timeout')), 6000);
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === 'complete') { clearTimeout(iceTimer); resolve(); }
        };
      });
      handshake.signal.throwIfAborted();
      const answer = await voiceOffer(grant, peer.localDescription!.sdp, handshake.signal);
      handshake.signal.throwIfAborted();
      await peer.setRemoteDescription(answer);
    };
    try {
      await Promise.race([Promise.all([negotiate(), open]), cancelled]);
      handshake.signal.throwIfAborted();
      media.send({ type: 'ready', read_questions: readQuestions && !browserPlaybackFailed });
      ping = setInterval(() => { if (!closed && channel.readyState === 'open') channel.send('ping'); }, 1000);
    } finally {
      clearTimeout(timer);
      clearTimeout(iceTimer);
      peer.onicegatheringstatechange = null;
      channel.onopen = null;
      handshake.signal.removeEventListener('abort', rejectOnAbort);
    }
    return media;
  } catch (error) { signal.removeEventListener('abort', media.close); media.close(); throw error; }
}
