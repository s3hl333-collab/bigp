const clipNames = ['chime', 'rustle', 'shush', 'crunch-a', 'crunch-b', 'crunch-c'];
const levels = { chime: .54, rustle: .36, shush: .66 };

export class Soundscape {
  #context = null;
  #master = null;
  #active = new Set();
  #clips = new Map();
  #controller = null;
  #revision = 0;

  constructor({ AudioContext, fetchClip = (...args) => fetch(...args), muted = false }) {
    this.AudioContext = AudioContext;
    this.fetchClip = fetchClip;
    this.muted = muted;
  }

  unlock() {
    if (this.muted || !this.AudioContext) return;
    try {
      if (!this.#context) {
        this.#context = new this.AudioContext();
        this.#controller = new AbortController();
        this.#master = this.#context.createGain();
        this.#master.connect(this.#context.destination);
        for (const name of clipNames) {
          this.#clips.set(name, this.#load(name, this.#context, this.#controller.signal));
        }
      }
      if (this.#context.state !== 'running') this.#context.resume().catch(() => {});
    } catch {
      this.close();
    }
  }

  async #load(name, context, signal) {
    try {
      const source = new URL('./assets/' + name + '.wav', import.meta.url);
      const file = await this.fetchClip(source, { signal });
      if (!file.ok) return null;
      return await context.decodeAudioData(await file.arrayBuffer());
    } catch {
      return null;
    }
  }

  async play(name) {
    const context = this.#context;
    if (this.muted || !context) return;
    const revision = this.#revision;
    const clip = await this.#clips.get(name);
    if (!clip || this.muted || context.state !== 'running' || revision !== this.#revision) return;

    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = clip;
    gain.gain.value = levels[name] ?? .87;
    source.connect(gain);
    gain.connect(this.#master);
    const remove = () => {
      this.#active.delete(source);
      source.onended = null;
      source.disconnect();
      gain.disconnect();
    };
    this.#active.add(source);
    source.onended = remove;
    try { source.start(); } catch { remove(); }
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted) this.stop();
    else this.unlock();
  }

  stop() {
    this.#revision += 1;
    for (const source of this.#active) {
      try { source.stop(); } catch { /* The clip already ended. */ }
      source.onended?.();
    }
  }

  pause() {
    this.stop();
    this.#context?.suspend().catch(() => {});
  }

  close() {
    this.stop();
    this.#controller?.abort();
    this.#controller = null;
    this.#master?.disconnect();
    this.#master = null;
    this.#context?.close().catch(() => {});
    this.#context = null;
    this.#clips.clear();
  }
}
