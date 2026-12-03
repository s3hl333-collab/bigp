(() => {
  const fftSize = 512;
  const frameSize = 400;
  const hop = 160;
  const bandCount = 20;
  const featureCount = 12;
  const templateLength = 32;
  const maxCaptureFrames = 110;
  const quietFrames = 9;
  const mel = frequency => 2595 * Math.log10(1 + frequency / 700);
  const hertz = value => 700 * (10 ** (value / 2595) - 1);
  const lowest = mel(160);
  const highest = mel(6800);
  const bandEdges = Array.from({ length: bandCount + 2 }, (_, index) =>
    Math.round(hertz(lowest + (highest - lowest) * index / (bandCount + 1)) * fftSize / 16000),
  );
  const window = Array.from({ length: frameSize }, (_, index) =>
    .54 - .46 * Math.cos(2 * Math.PI * index / (frameSize - 1)),
  );
  const dct = Array.from({ length: featureCount }, (_, coefficient) =>
    Array.from({ length: bandCount }, (_, band) =>
      Math.cos(Math.PI * (coefficient + 1) * (band + .5) / bandCount),
    ),
  );
  const reversed = Array.from({ length: fftSize }, (_, index) => {
    let result = 0;
    for (let bit = 0; bit < 9; bit += 1) result = (result << 1) | ((index >> bit) & 1);
    return result;
  });

  function extractFeatures(samples) {
    const features = [];
    const real = new Float64Array(fftSize);
    const imaginary = new Float64Array(fftSize);
    const bands = new Float64Array(bandCount);

    for (let offset = 0; offset + frameSize <= samples.length; offset += hop) {
      real.fill(0);
      imaginary.fill(0);
      for (let index = 0; index < frameSize; index += 1) {
        const sample = samples[offset + index];
        const previous = samples[offset + index - 1] ?? 0;
        real[reversed[index]] = (sample - .95 * previous) * window[index];
      }

      for (let width = 2; width <= fftSize; width *= 2) {
        const half = width / 2;
        for (let index = 0; index < half; index += 1) {
          const angle = -2 * Math.PI * index / width;
          const cosine = Math.cos(angle);
          const sine = Math.sin(angle);
          for (let left = index; left < fftSize; left += width) {
            const right = left + half;
            const a = real[right] * cosine - imaginary[right] * sine;
            const b = real[right] * sine + imaginary[right] * cosine;
            real[right] = real[left] - a;
            imaginary[right] = imaginary[left] - b;
            real[left] += a;
            imaginary[left] += b;
          }
        }
      }

      for (let index = 0; index <= fftSize / 2; index += 1) {
        real[index] = real[index] ** 2 + imaginary[index] ** 2;
      }
      for (let band = 0; band < bandCount; band += 1) {
        const [left, middle, right] = bandEdges.slice(band, band + 3);
        let energy = 0;
        for (let index = left; index < middle; index += 1) {
          energy += real[index] * (index - left) / (middle - left);
        }
        for (let index = middle; index < right; index += 1) {
          energy += real[index] * (right - index) / (right - middle);
        }
        bands[band] = Math.log(1 + energy);
      }
      features.push(dct.map(row => row.reduce((sum, weight, index) => sum + bands[index] * weight, 0)));
    }

    const mean = dct.map((_, index) =>
      features.reduce((sum, row) => sum + row[index], 0) / features.length,
    );
    const scale = Math.max(5, Math.sqrt(features.reduce((total, row) =>
      total + row.reduce((sum, value, index) => sum + (value - mean[index]) ** 2, 0),
    0) / (features.length * featureCount)));

    return Array.from({ length: templateLength }, (_, frame) => {
      const position = frame * (features.length - 1) / (templateLength - 1);
      const left = Math.floor(position);
      const right = Math.min(left + 1, features.length - 1);
      const fraction = position - left;
      return features[left].map((value, coefficient) => {
        const interpolated = value + fraction * (features[right][coefficient] - value);
        return Math.round(Math.max(-126, Math.min(126, (interpolated - mean[coefficient]) * 30 / scale)));
      });
    }).flat();
  }

  function voiceDistance(first, second) {
    // Compare spectral shapes while tolerating syllables spoken at different speeds.
    let previous = Array(templateLength + 1).fill(Infinity);
    previous[0] = 0;
    for (let row = 1; row <= templateLength; row += 1) {
      const current = Array(templateLength + 1).fill(Infinity);
      for (let column = Math.max(1, row - 7); column <= Math.min(templateLength, row + 7); column += 1) {
        let difference = 0;
        for (let index = 0; index < featureCount; index += 1) {
          const delta = first[(row - 1) * featureCount + index] - second[(column - 1) * featureCount + index];
          difference += delta ** 2;
        }
        current[column] = Math.min(previous[column - 1], previous[column], current[column - 1]) + difference;
      }
      previous = current;
    }
    return Math.sqrt(previous[templateLength] / (templateLength * featureCount)) / 30;
  }

  class SpeechFrames {
    noise = 26;
    preRoll = [];
    active = [];
    aboveNoise = 0;
    quiet = 0;
    overlong = false;
    levels = [];
    levelIndex = 0;

    reset() {
      this.preRoll = [];
      this.active = [];
      this.aboveNoise = 0;
      this.quiet = 0;
      this.overlong = false;
    }

    add(samples) {
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
      // Follow the room's quietest frames even during a long burst of sound.
      // Updating only below the old threshold could lock capture in "overlong".
      this.levels[this.levelIndex] = rms;
      this.levelIndex = (this.levelIndex + 1) % 60;
      if (this.levelIndex % 10 === 0 && this.levels.length >= 30) {
        const sorted = this.levels.slice().sort((a, b) => a - b);
        this.noise = sorted[Math.floor(sorted.length * .15)];
      }
      const voiced = rms > Math.max(35, this.noise * 2.8);
      if (this.overlong) {
        this.quiet = voiced ? 0 : this.quiet + 1;
        if (this.quiet >= quietFrames) this.reset();
        return null;
      }
      if (!this.active.length) {
        if (!voiced) this.noise = .94 * this.noise + .06 * rms;
        this.preRoll.push(samples);
        if (this.preRoll.length > 4) this.preRoll.shift();
        this.aboveNoise = voiced ? this.aboveNoise + 1 : 0;
        if (this.aboveNoise >= 2) this.active = this.preRoll.splice(0);
        return null;
      }

      this.active.push(samples);
      this.quiet = voiced ? 0 : this.quiet + 1;
      if (this.active.length > maxCaptureFrames) {
        this.overlong = true;
        this.active = [];
        return null;
      }
      if (this.quiet < quietFrames) return null;

      const frames = this.active.slice(0, -(quietFrames - 1));
      this.reset();
      if (frames.length < 14) return null;
      const pcm = new Int16Array(frames.length * samples.length);
      frames.forEach((frame, index) => pcm.set(frame, index * samples.length));
      return pcm;
    }
  }

  globalThis.BigPVoiceFeatures = { extractFeatures, voiceDistance, SpeechFrames };
})();
