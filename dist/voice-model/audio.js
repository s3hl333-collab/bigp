class CommandAudio extends AudioWorkletProcessor {
  chunk = new Int16Array(320);
  position = 0;
  phase = 0;
  sum = 0;
  count = 0;

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (const sample of channel) {
      this.phase += 16000;
      this.sum += sample;
      this.count += 1;
      if (this.phase < sampleRate) continue;

      this.phase -= sampleRate;
      const average = this.sum / this.count;
      this.sum = 0;
      this.count = 0;
      this.chunk[this.position++] = Math.round(Math.max(-1, Math.min(1, average)) * 32767);
      if (this.position === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Int16Array(320);
        this.position = 0;
      }
    }
    return true;
  }
}

registerProcessor('command-audio', CommandAudio);
