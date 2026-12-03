const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const modelPath = name => new URL('./voice-model/' + name, import.meta.url);
const profileKey = 'big-p-voice-profile-v1';
let savedProfile;
try { savedProfile = JSON.parse(globalThis.localStorage?.getItem(profileKey) ?? 'null'); }
catch { savedProfile = null; }

export const localVoiceAvailable = Boolean(
  globalThis.navigator?.mediaDevices?.getUserMedia && AudioEngine
  && globalThis.Worker && globalThis.AudioWorkletNode && globalThis.WebAssembly
);

export class LocalVoiceRecognition {
  onaudiostart = null;
  #context;
  #stream;
  #worker;
  #input;
  #processor;
  #closed = false;

  async start() {
    try {
      this.#context = new AudioEngine();
      await Promise.all([this.#context.resume(), this.#connectMicrophone(), this.#startWorker()]);
      if (this.#closed) return;

      this.#processor = new AudioWorkletNode(this.#context, 'command-audio');
      this.#input = this.#context.createMediaStreamSource(this.#stream);
      this.#processor.port.onmessage = ({ data }) => {
        this.#worker?.postMessage(data, [data.buffer]);
      };
      this.#input.connect(this.#processor).connect(this.#context.destination);
      this.onaudiostart?.();
    } catch (error) {
      if (this.#closed) return;
      const code = error.name === 'NotAllowedError' || error.name === 'SecurityError' ? 'not-allowed'
        : error.name === 'NotFoundError' ? 'audio-capture' : 'local-engine';
      this.#fail(code);
    }
  }

  async #connectMicrophone() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true } });
    if (this.#closed) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.#stream = stream;
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => this.#fail('audio-capture'), { once: true });
    }
    await this.#context.audioWorklet.addModule(modelPath('audio.js'));
  }

  #startWorker() {
    return new Promise((resolve, reject) => {
      this.#worker = new Worker(modelPath('listen.js?v=3'));
      const fail = () => {
        reject(new Error('Local voice recognition failed'));
        this.#fail('local-engine');
      };
      this.#worker.onerror = fail;
      this.#worker.onmessage = ({ data }) => {
        if (this.#closed) return;
        if (data.failed) fail();
        else if (data.ready) {
          this.#worker.postMessage({ kind: 'profile', profile: savedProfile });
          resolve();
        } else if (data.practice) {
          if (data.profile) {
            savedProfile = data.profile;
            try { globalThis.localStorage?.setItem(profileKey, JSON.stringify(savedProfile)); }
            catch { /* Keep the voice profile for this visit. */ }
          }
          this.onpractice?.(data.practice);
        } else if (data.modelReady || data.modelUnavailable) {
          this.onmodel?.(data.modelReady ? 'ready' : 'unavailable');
        } else if (data.heard) {
          const result = Object.assign([{ transcript: data.heard }], { isFinal: true });
          this.onresult?.({ resultIndex: 0, results: [result] });
        }
      };
    });
  }

  practice(start) {
    this.#worker?.postMessage({ kind: start ? 'practice' : 'cancel-practice' });
  }

  #fail(error) {
    if (this.#closed) return;
    this.abort();
    this.onerror?.({ error });
  }

  abort() {
    if (this.#closed) return;
    this.#closed = true;
    this.#worker?.terminate();
    this.#worker = null;
    this.#input?.disconnect();
    this.#processor?.port.close();
    this.#processor?.disconnect();
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#context?.close().catch(() => {});
  }
}
