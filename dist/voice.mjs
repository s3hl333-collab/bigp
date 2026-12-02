import { commandFromResults } from './commands.mjs';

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
  #requestId = 0;
  #hasPermission = false;
  #localAvailable = false;
  #language = defaultLanguage;

  constructor({ Recognition, requestMicrophone, onStatus, onCommand, secure = true, clock = globalThis }) {
    this.Recognition = secure ? Recognition : null;
    this.requestMicrophone = requestMicrophone;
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
    else this.#ensurePermission();
  }

  setLanguage(language) {
    if (language === this.#language) return;
    this.#language = language;
    if (!this.enabled || this.#paused) return;
    this.#release();
    this.#networkFailures = 0;
    this.#earlyEnds = 0;
    this.#ensurePermission();
  }

  setPaused(paused) {
    if (this.#paused === paused) return;
    this.#paused = paused;
    if (!this.enabled) return;
    if (paused) {
      this.#release();
      this.#setStatus('paused');
    } else {
      this.#ensurePermission();
    }
  }

  stop(status = 'off') {
    this.enabled = false;
    this.#hasPermission = false;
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
    this.#requestId += 1;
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

  async #ensurePermission() {
    if (this.#hasPermission || !this.requestMicrophone) {
      this.#start();
      return;
    }
    const requestId = ++this.#requestId;
    this.#setStatus('permission');
    this.#deadline = this.clock.setTimeout(() => this.stop('permission-timeout'), 20000);
    try {
      const stream = await this.requestMicrophone();
      for (const track of stream.getTracks()) track.stop();
      if (requestId !== this.#requestId || !this.enabled || this.#paused) return;
      this.#clearDeadline();
      this.#hasPermission = true;
      this.#start();
    } catch (error) {
      if (requestId === this.#requestId) this.stop(permissionErrors.has(error.name) ? 'blocked' : 'unavailable');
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
      engine.lang = this.#language;
      engine.continuous = true;
      engine.interimResults = false;
      engine.maxAlternatives = 3;
      if (this.#language === defaultLanguage && this.#localAvailable && 'processLocally' in engine) engine.processLocally = true;

      let capturing = false;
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
        const command = commandFromResults(event);
        if (command) this.onCommand(command);
      };
      engine.onerror = ({ error }) => {
        if (this.#engine !== engine) return;
        if (error === 'not-allowed') this.stop('blocked');
        else if (error === 'service-not-allowed' && engine.processLocally) {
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
      this.#deadline = this.clock.setTimeout(() => this.stop('stalled'), 8000);
      engine.start();
    } catch (error) {
      this.stop(permissionErrors.has(error.name) ? 'blocked' : 'unavailable');
    }
  }
}
