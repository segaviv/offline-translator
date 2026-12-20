import { RATE } from './whisper.js';
const MAX_SECONDS = 120, SILENCE_SECONDS = 1.8, PAUSE_SECONDS = 0.5;

/**
 * Records the microphone at 16 kHz. Ends on stop(), or after a pause in speech.
 * onPause gets the audio so far at the first short pause, so it can be worked on
 * early; onResume says that speech went on and that work is out of date.
 */
export async function record({ onLevel, onPause, onResume, onEnd }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, noiseSuppression: true, autoGainControl: true, echoCancellation: false },
  });
  const ctx = new AudioContext({ sampleRate: RATE });
  let node;
  try {
    await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
    await ctx.resume();
    node = new AudioWorkletNode(ctx, 'recorder', { numberOfOutputs: 0 });
    ctx.createMediaStreamSource(stream).connect(node);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    throw e;
  }
  const chunks = [];
  let floor = 0.02, spoke = 0, quiet = 0, ended = false;

  const joined = () => {
    const audio = new Float32Array(chunks.length * 1600);
    chunks.forEach((c, i) => audio.set(c, i * 1600));
    return audio;
  };
  const stop = (cancelled = false) => {
    if (ended) return;
    ended = true;
    node.port.onmessage = null;
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    onEnd({ audio: joined(), heard: spoke >= 2, cancelled });
  };

  node.port.onmessage = ({ data }) => {
    chunks.push(data);
    let e = 0;
    for (const v of data) e += v * v;
    const rms = Math.sqrt(e / data.length);
    floor = rms < floor ? rms * 0.5 + floor * 0.5 : Math.min(floor * 1.01, 0.03);
    const loud = rms > Math.max(0.004, floor * 2.5);
    if (loud) {
      if (quiet >= PAUSE_SECONDS * 10) onResume();
      spoke++; quiet = 0;
    } else quiet++;
    if (quiet === PAUSE_SECONDS * 10 && spoke >= 3) onPause(joined());
    onLevel(Math.min(1, rms * 9));
    if ((spoke >= 3 && quiet >= SILENCE_SECONDS * 10) || chunks.length >= MAX_SECONDS * 10) stop();
  };
  return { stop };
}
