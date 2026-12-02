import { commandFromResults, parseCommand } from './commands.mjs';

const blocked = new Set(['not-allowed', 'service-not-allowed']);
const unavailable = new Set(['audio-capture', 'language-not-supported']);
const permissionErrors = new Set(['NotAllowedError', 'PermissionDeniedError', 'SecurityError']);
const defaultLanguage = 'en-US';

export class VoiceControl {
  enabled = false;
  status = 'off';
  #engine = null;
  #restart = null;
  #deadline = null;
  #paused = false;
  #networkFailures = 0;
  #earlyEnds = 0;
  #localAvailable = false;

  constructor({ Recognition, onStatus, onCommand, secure = true, clock = globalThis }) {
    this.Recognition = secure ? Recognition : null;
    this.onStatus = onStatus;
    this.onCommand = onCommand;
    this.clock = clock;

    if (!this.Recognition) this.status = 'unsupported';
    else if (typeof this.Recognition.available === 'function') {
      this.Recognition.available({ langs: [defaultLanguage], processLocally: true })
        .then(availability => { this.#localAvailable = availability === 'available'; })
        .catch(() => {});
    }
  }

  toggle() {
    if (!this.Recognition) return;
    if (this.enabled) {
      this.stop();
      return;
    }
    this.enabled = true;
    this.#networkFailures = 0;
    this.#earlyEnds = 0;
    if (this.#paused) this.#setStatus('paused');
    else this.#start();
  }

  setPaused(paused) {
    if (this.#paused === paused) return;
    this.#paused = paused;
    if (!this.enabled) return;
    if (paused) {
      this.#release();
      this.#setStatus('paused');
    } else {
      this.#start();
    }
  }

  stop(status = 'off') {
    this.enabled = false;
    this.#release();
    this.#setStatus(this.Recognition ? status : 'unsupported');
  }

  #setStatus(status) {
    this.status = status;
    this.onStatus(status, this.enabled);
  }

  #clearDeadline() {
    if (this.#deadline !== null) this.clock.clearTimeout(this.#deadline);
    this.#deadline = null;
  }

  #release(abort = true) {
    this.#clearDeadline();
    if (this.#restart !== null) {
      this.clock.clearTimeout(this.#restart);
      this.#restart = null;
    }
    const engine = this.#engine;
    this.#engine = null;
    if (!engine) return;
    engine.onstart = engine.onaudiostart = engine.onresult = engine.onerror = engine.onend = null;
    if (abort) {
      try { engine.abort(); } catch { /* Browser already closed the session. */ }
    }
  }

  #retry(delay = 360) {
    if (!this.enabled || this.#paused) return;
    this.#setStatus('starting');
    this.#restart = this.clock.setTimeout(() => {
      this.#restart = null;
      this.#start();
    }, delay);
  }

  #start() {
    if (!this.enabled || this.#paused || this.#engine) return;
    this.#setStatus('starting');

    try {
      const engine = new this.Recognition();
      this.#engine = engine;
      engine.lang = defaultLanguage;
      engine.continuous = true;
      engine.interimResults = true;
      engine.maxAlternatives = 3;
      if (this.#localAvailable && 'processLocally' in engine) engine.processLocally = true;

      let capturing = false;
      const earlySnacks = new Set();
      const hasAudioEvent = 'onaudiostart' in engine;
      const listening = () => {
        if (this.#engine !== engine || capturing) return;
        capturing = true;
        this.#earlyEnds = 0;
        this.#clearDeadline();
        this.#setStatus('listening');
      };
      engine.onaudiostart = listening;
      engine.onstart = () => { if (!hasAudioEvent) listening(); };
      engine.onresult = event => {
        if (this.#engine !== engine) return;
        listening();
        this.#networkFailures = 0;
        const finalCommand = commandFromResults(event, earlySnacks);
        let finalReceived = false;
        let snackHeard = finalCommand === 'cabbage';
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (result.isFinal) {
            if (!earlySnacks.delete(index)) finalReceived = true;
          } else if (!earlySnacks.has(index) && parseCommand(result[0]?.transcript ?? '') === 'cabbage') {
            earlySnacks.add(index);
            snackHeard = true;
          }
        }
        // A recognizer can retract the last interim result without finalizing it.
        for (const index of earlySnacks) {
          if (index >= event.results.length) earlySnacks.delete(index);
        }

        const command = snackHeard ? 'cabbage' : finalCommand;
        if (command) {
          this.#setStatus('listening');
          this.onCommand(command);
        } else if (finalReceived) {
          this.#setStatus('unmatched');
        }
      };
      engine.onerror = ({ error }) => {
        if (this.#engine !== engine) return;
        if (error === 'not-allowed') this.stop('blocked');
        else if ((error === 'service-not-allowed' || error === 'language-not-supported') && engine.processLocally) {
          this.#localAvailable = false;
          this.#release();
          this.#retry();
        } else if (blocked.has(error)) this.stop('stalled');
        else if (unavailable.has(error)) this.stop('unavailable');
        else if (error === 'network') {
          this.#networkFailures += 1;
          if (this.#networkFailures >= 3) this.stop('network');
        } else if (error !== 'no-speech' && error !== 'aborted') {
          this.stop('unavailable');
        }
      };
      engine.onend = () => {
        if (this.#engine !== engine) return;
        this.#release(false);
        if (!capturing && !this.#networkFailures && ++this.#earlyEnds >= 2) {
          this.stop('stalled');
          return;
        }
        this.#retry(this.#networkFailures ? 800 * this.#networkFailures : 360);
      };
      this.#deadline = this.clock.setTimeout(() => this.stop('stalled'), 20000);
      engine.start();
    } catch (error) {
      this.stop(permissionErrors.has(error.name) ? 'blocked' : 'unavailable');
    }
  }
}
