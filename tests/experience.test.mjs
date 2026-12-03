import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCommand, commandFromResult } from '../dist/commands.mjs';
import { PetActions } from '../dist/pet.mjs';
import { Soundscape } from '../dist/sound.mjs';
import { VoiceControl } from '../dist/voice.mjs';

function fakeClock() {
  const tasks = new Map();
  let next = 0;
  let now = 0;
  return {
    tasks,
    setTimeout(callback, delay) {
      const id = next++;
      tasks.set(id, { callback, time: now + delay });
      return id;
    },
    clearTimeout(id) { tasks.delete(id); },
    advance(delta) {
      const end = now + delta;
      while (true) {
        const entry = [...tasks.entries()].sort((a, b) => a[1].time - b[1].time)[0];
        if (!entry || entry[1].time > end) break;
        const [id, task] = entry;
        tasks.delete(id);
        now = task.time;
        task.callback();
      }
      now = end;
    },
  };
}

function result(isFinal, ...transcripts) {
  return Object.assign(transcripts.map(transcript => ({ transcript })), { isFinal });
}

function fixture(options = {}) {
  const instances = [];
  const updates = [];
  const commands = [];
  const clock = fakeClock();
  const voice = new VoiceControl({
    Recognition: class {
      constructor() { instances.push(this); }
      start() { this.onstart(); }
      abort() { this.aborted = true; }
    },
    onStatus: (...update) => updates.push(update),
    onCommand: command => commands.push(command),
    clock,
    ...options,
  });
  return { voice, instances, updates, commands, clock };
}

test('matches Patrik and alternate transcripts as one command', () => {
  for (const phrase of ['Patrik!', 'Patrick', 'Petryk', 'Hey Petrick', 'Pat Rick', 'Петрику']) {
    assert.equal(parseCommand(phrase), 'silence', phrase);
  }
  for (const phrase of ['Kapusta', 'cabbage', 'ka pusta', 'Please go to the post office']) {
    assert.equal(parseCommand(phrase), null, phrase);
  }
  assert.equal(commandFromResult(result(true, 'paper trick', 'Patrik')), 'silence');
  assert.equal(commandFromResult(result(false, 'paper trick', 'Patrik')), null);
});

test('reacts before finalization and ignores revisions of the same name', () => {
  const { voice, instances, commands, clock } = fixture();
  voice.toggle();
  const emit = (final, ...words) => instances[0].onresult({ resultIndex: 0, results: [result(final, ...words)] });
  emit(false, 'pat', 'Patrik');
  assert.deepEqual(commands, []);
  emit(false, 'Patrik');
  assert.deepEqual(commands, ['silence']);
  clock.advance(3000);
  emit(false, 'Patrik, please');
  emit(true, 'Patrick, please');
  assert.deepEqual(commands, ['silence']);
});

test('listens continuously, restarts a dropped session, and tears down once toggled off', () => {
  const { voice, instances, commands, clock } = fixture();
  assert.equal(voice.status, 'off');
  voice.toggle();
  const [first] = instances;
  assert.equal(first.continuous, true);
  assert.equal(voice.status, 'listening');
  first.onresult({ resultIndex: 0, results: [result(true, 'good afternoon')] });
  assert.equal(voice.status, 'unmatched');
  assert.deepEqual(commands, []);
  first.onresult({ resultIndex: 0, results: [result(true, 'Petryk')] });
  assert.equal(voice.status, 'listening');
  first.onresult({ resultIndex: 0, results: [result(true, 'Patrik')] });
  assert.deepEqual(commands, ['silence', 'silence']);
  first.onend();
  assert.equal(first.onresult, null);
  assert.equal(clock.tasks.size, 1);
  clock.advance(80);
  const second = instances[1];
  const stale = second.onresult;
  voice.toggle();
  assert.equal(second.aborted, true);
  assert.equal(second.onresult, null);
  stale({ resultIndex: 0, results: [result(true, 'Petryk')] });
  assert.deepEqual(commands, ['silence', 'silence']);
  clock.advance(2000);
  assert.equal(instances.length, 2);
  assert.equal(voice.status, 'off');
});

test('handles permission denial, unsupported browsers and insecure hosts', () => {
  const { voice, instances, clock } = fixture();
  voice.toggle();
  instances[0].onerror({ error: 'not-allowed' });
  assert.equal(voice.status, 'blocked');
  assert.equal(voice.enabled, false);
  assert.equal(instances[0].aborted, true);
  assert.equal(clock.tasks.size, 0);
  for (const options of [{ Recognition: undefined }, { secure: false }]) {
    const { voice: unavailable, instances: engines } = fixture(options);
    unavailable.toggle();
    assert.equal(unavailable.status, 'unsupported');
    assert.equal(engines.length, 0);
  }
});

test('releases the microphone on hide and resumes once when returning', () => {
  const { voice, instances, clock } = fixture();
  voice.toggle();
  instances[0].onend();
  voice.setPaused(true);
  assert.equal(clock.tasks.size, 0);
  assert.equal(voice.status, 'paused');
  voice.setPaused(false);
  assert.equal(instances.length, 2);
  voice.setPaused(true);
  assert.equal(instances[1].aborted, true);
  voice.stop();
  voice.setPaused(false);
  assert.equal(instances.length, 2);
});

test('backs off on network failures and stops retrying an unavailable service', () => {
  const { voice, instances, clock } = fixture();
  voice.toggle();
  for (let index = 0; index < 3; index++) {
    const engine = instances[index];
    engine.onerror({ error: 'network' });
    engine.onend?.();
    clock.advance(800 * (index + 1));
  }
  assert.equal(voice.status, 'network');
  assert.equal(instances.length, 3);
  assert.equal(clock.tasks.size, 0);
});

test('returns to idle, rejects overlaps, accepts repeats, and cancels pending sounds on reset', () => {
  const clock = fakeClock();
  const sounds = [];
  const poses = [];
  let stops = 0;
  const pet = new PetActions({
    onPose: pose => poses.push(pose),
    onSound: name => sounds.push(name),
    stopSounds: () => stops++,
    clock,
  });
  assert.equal(pet.play('silence'), true);
  assert.equal(pet.play('silence'), false);
  clock.advance(2260);
  assert.deepEqual(sounds, ['chime', 'shush', 'rustle']);
  assert.equal(pet.play('cabbage'), false);
  assert.equal(pet.play('silence'), true);
  pet.reset();
  assert.equal(clock.tasks.size, 0);
  assert.equal(pet.pose, 'idle');
  assert.equal(stops, 2);
  assert.deepEqual(poses, ['silence', 'idle', 'silence', 'idle']);
});

test('reuses one audio context, cleans up nodes, and discards pending playback when muted', async () => {
  const sources = [];
  const contexts = [];
  const gains = [];
  let signal;
  class AudioContext {
    state = 'suspended';
    constructor() { contexts.push(this); }
    createGain() {
      const gain = { gain: {}, connect() {}, disconnect() { this.disconnected = true; } };
      gains.push(gain);
      return gain;
    }
    createBufferSource() {
      const source = {
        connect() {}, disconnect() { this.disconnected = true; },
        start() { this.started = true; }, stop() { this.stopped = true; },
      };
      sources.push(source);
      return source;
    }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
    async decodeAudioData() { return {}; }
  }
  const sound = new Soundscape({
    AudioContext,
    fetchClip: async (_, options) => {
      signal = options.signal;
      return { ok: true, arrayBuffer: () => new ArrayBuffer(1) };
    },
  });
  sound.unlock();
  sound.unlock();
  assert.equal(contexts.length, 1);
  await sound.play('shush');
  assert.equal(sources[0].started, true);
  sources[0].onended();
  assert.equal(sources[0].disconnected, true);
  assert.equal(gains[1].disconnected, true);
  await sound.play('chime');
  const pending = sound.play('rustle');
  sound.setMuted(true);
  await pending;
  assert.equal(sources[1].stopped, true);
  assert.equal(sources[1].disconnected, true);
  assert.equal(sources.length, 2);
  sound.setMuted(false);
  sound.pause();
  assert.equal(contexts[0].state, 'suspended');
  sound.close();
  assert.equal(contexts[0].state, 'closed');
  assert.equal(gains[0].disconnected, true);
  assert.equal(signal.aborted, true);
});

test('falls back to browser speech when the local recognizer cannot start', () => {
  const { voice, instances, clock, commands } = fixture({
    fallbackRecognition: class {
      start() { this.onstart(); }
      abort() {}
    },
  });
  voice.toggle();
  instances[0].onerror({ error: 'local-engine' });
  assert.ok(instances[0].aborted);
  clock.advance(0);
  assert.equal(voice.status, 'listening');
  assert.deepEqual(commands, []);
});

test('reports missed local audio and releases the listener with the microphone', () => {
  const { voice, instances } = fixture({
    Recognition: class {
      onmissed = null;
      constructor() { instances.push(this); }
      start() { this.onstart(); }
      abort() { this.aborted = true; }
    },
  });
  voice.toggle();
  const [engine] = instances;
  engine.onmissed();
  assert.equal(voice.status, 'unmatched');
  voice.toggle();
  assert.equal(engine.onmissed, null);
  assert.ok(engine.aborted);
});

test('captures a short name after continuous room noise', async () => {
  await import('../dist/voice-model/features.js');
  const capture = new globalThis.BigPVoiceFeatures.SpeechFrames();
  const frame = amplitude => Int16Array.from({ length: 320 }, (_, i) => i % 2 ? amplitude : -amplitude);
  const room = frame(160);
  for (let i = 0; i < 180; i++) capture.add(room);
  for (let i = 0; i < 18; i++) capture.add(frame(750));
  const clips = Array.from({ length: 15 }, () => capture.add(room)).filter(Boolean);
  assert.equal(clips.length, 1);
  assert.ok(clips[0].includes(750));
});
