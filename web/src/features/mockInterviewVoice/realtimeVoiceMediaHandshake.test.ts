import { afterEach, expect, it, vi } from 'vitest';
import { connectMedia, RealtimeVoiceController } from './realtimeVoiceController';
import { voiceOffer } from '@/services/interviewVoice';

vi.mock('@/services/interviewVoice', async () => {
  const api = await vi.importActual<typeof import('@/services/interviewVoice')>('@/services/interviewVoice');
  return { ...api, voiceOffer: vi.fn() };
});

const grant = { session_id:'session', attempt_id:1, epoch:3, consent_revision:'v1', token:'fixture' };
const input = { context:{kind:'quick_practice' as const,caseId:1}, attemptId:1, turnNo:1, takeover:false, consentRevision:'v1' };
const answer = { type:'answer' as const,sdp:'answer-fixture' };
function setup({holdPermission=false}={}) {
  vi.useFakeTimers();
  let resolveOffer!: (a:typeof answer)=>void;
  const offered=vi.mocked(voiceOffer).mockReturnValueOnce(new Promise(r=>{resolveOffer=r;}));
  let resolvePermission!: (stream:unknown)=>void;
  const track = {stop:vi.fn()};
  const stream = {getTracks:()=>[track]};
  const getUserMedia = holdPermission
    ? vi.fn().mockReturnValue(new Promise(r=>{resolvePermission=r;}))
    : vi.fn().mockResolvedValue(stream);
  const channel = {
    readyState:'connecting', onopen:null as (()=>void)|null, close:vi.fn(),send:vi.fn(),
  };
  const remote = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  const addTrack = vi.fn();
  vi.stubGlobal('navigator', {mediaDevices:{getUserMedia}});
  vi.stubGlobal('RTCPeerConnection', class {
    close=close; addTrack=addTrack; setRemoteDescription=remote;
    iceGatheringState='complete'; localDescription={sdp:'offer-fixture'};
    createDataChannel=()=>channel;
    createOffer=vi.fn().mockResolvedValue(this.localDescription);
    setLocalDescription=vi.fn().mockResolvedValue(undefined);
  });
  const action = vi.fn().mockResolvedValue(undefined);
  const onAnswer = vi.fn();
  const controller = new RealtimeVoiceController({onState:vi.fn(),onAnswer},{
    create:vi.fn().mockResolvedValue(grant),action,key:()=> 'fixture',
  });
  return {track,channel,remote,close,addTrack,controller,action,onAnswer,offered,
    answerOffer:()=>resolveOffer(answer), allowPermission:()=>resolvePermission(stream)};
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();});

it('stops capture and revokes the lease at 15 s even when the SDP HTTP request is pending',async()=>{
  const f=setup();
  const start=f.controller.start(input);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.addTrack).toHaveBeenCalledOnce();
  expect(f.offered).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(14999);
  expect(f.track.stop).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.track.stop).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
  expect(f.channel.close).toHaveBeenCalledOnce();
  expect(f.action).toHaveBeenCalledWith(grant,'close');
  await start;
  expect(f.controller.state).toMatchObject({status:'paused',locked:false});
  expect(f.offered.mock.calls[0][2]?.aborted).toBe(true);
  f.answerOffer();
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.remote).not.toHaveBeenCalled();
  expect(f.onAnswer).not.toHaveBeenCalled();
});

it('accepts a timely offer but does not enter listening or send ready before the channel opens',async()=>{
  const f=setup();
  const start=f.controller.start(input);
  await vi.advanceTimersByTimeAsync(0);
  f.answerOffer();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.remote).toHaveBeenCalledWith(answer);
  expect(f.controller.state.status).toBe('connecting');
  expect(f.channel.send).not.toHaveBeenCalled();
  f.channel.readyState='open';
  f.channel.onopen?.();
  await start;
  expect(f.controller.state.status).toBe('listening');
  expect(f.channel.send).toHaveBeenCalledWith(JSON.stringify({type:'ready',read_questions:false}));
  expect(f.track.stop).not.toHaveBeenCalled();
  await f.controller.pause();
  expect(f.track.stop).toHaveBeenCalledOnce();
});

it('cancels an in-flight handshake on pause and ignores any late answer',async()=>{
  const f=setup();
  const start=f.controller.start(input);
  await vi.advanceTimersByTimeAsync(0);
  await f.controller.pause();
  expect(f.track.stop).toHaveBeenCalledOnce();
  expect(f.action).toHaveBeenCalledWith(grant,'close');
  f.answerOffer();
  await vi.advanceTimersByTimeAsync(15000);
  await start;
  await vi.advanceTimersByTimeAsync(15000);
  expect(f.controller.state).toMatchObject({status:'paused',locked:false});
  expect(f.remote).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledOnce();
});

it('stops a track returned by a permission dialog after cancellation without attaching it',async()=>{
  const f=setup({holdPermission:true});
  const start=f.controller.start(input);
  await vi.advanceTimersByTimeAsync(0);
  await f.controller.pause();
  f.allowPermission();
  await start;
  expect(f.addTrack).not.toHaveBeenCalled();
  expect(f.track.stop).toHaveBeenCalledOnce();
  expect(f.offered).not.toHaveBeenCalled();
});

it('cleans up a peer whose remote description succeeded but whose channel never opened', async () => {
  const f=setup();
  const start=f.controller.start(input);
  await vi.advanceTimersByTimeAsync(0);
  f.answerOffer();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.remote).toHaveBeenCalledOnce();
  expect(f.controller.state.status).toBe('connecting');
  await vi.advanceTimersByTimeAsync(15000);
  await start;
  expect(f.track.stop).toHaveBeenCalledOnce();
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(f.controller.state).toMatchObject({status:'paused',locked:false});
});
