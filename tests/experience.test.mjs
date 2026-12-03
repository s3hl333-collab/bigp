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

test('matches normalized English and Ukrainian transcripts and likely alternatives', () => {
  for (const phrase of ['Petryk!', 'Patrick', 'Hey Petrick', 'Pet Rick', 'Pat Rick', 'Patryk', 'Patterick', 'Петрику']) assert.equal(parseCommand(phrase), 'silence');
  for (const phrase of ['Kapusta!', 'a Capoosta, please', 'каПуста!', 'Ka pusta', 'cabbage']) assert.equal(parseCommand(phrase), 'cabbage');
  assert.equal(parseCommand('Please go to the post office'), null);
  assert.equal(parseCommand('Petryk kapusta'), 'cabbage');
  assert.equal(commandFromResult(result(true, 'Patrick', 'Kapusta')), 'cabbage');
  assert.equal(commandFromResult(result(true, 'ka posture', 'kapusta')), 'cabbage');
});

test('reacts before finalization and handles a snack request after an early name', () => {
  const { voice, instances, commands, clock } = fixture();
  voice.toggle();
  const emit = (final, ...words) => instances[0].onresult({ resultIndex: 0, results: [result(final, ...words)] });
  emit(false, 'pet', 'Petryk');
  assert.deepEqual(commands, []);
  emit(false, 'Petryk');
  assert.deepEqual(commands, ['silence']);
  clock.advance(3000);
  emit(false, 'Petryk');
  emit(false, 'Petryk kapust');
  assert.deepEqual(commands, ['silence', 'cabbage']);
  clock.advance(5000);
  emit(true, 'Petryk Kapusta');
  assert.deepEqual(commands, ['silence', 'cabbage']);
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
  first.onresult({ resultIndex: 0, results: [result(true, 'Kapusta')] });
  assert.deepEqual(commands, ['silence', 'cabbage']);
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
  assert.deepEqual(commands, ['silence', 'cabbage']);
  clock.advance(2000);
  assert.equal(instances.length, 2);
  assert.equal(voice.status, 'off');
});

test('serves a spoken snack after the shush animation', () => {
  const clock = fakeClock();
  const pet = new PetActions({ onPose() {}, onSound() {}, stopSounds() {}, clock });
  pet.hear('silence');
  pet.hear('cabbage');
  assert.equal(pet.pose, 'silence');
  clock.advance(2260);
  assert.equal(pet.pose, 'cabbage');
  clock.advance(4800);
  assert.equal(pet.pose, 'idle');
});

test('spoken snacks animate from interim speech and are not repeated on the final result', () => {
  for (const phrase of ['Kapusta', 'ka poost uh', 'cabbage', 'cab edge']) {
    const { voice, instances, clock } = fixture();
    const poses = [];
    const pet = new PetActions({ onPose: pose => poses.push(pose), onSound() {}, stopSounds() {}, clock });
    voice.onCommand = command => pet.hear(command);
    voice.toggle();
    const [engine] = instances;
    assert.equal(engine.interimResults, true);
    engine.onresult({ resultIndex: 0, results: [result(false, phrase)] });
    assert.equal(pet.pose, 'cabbage', phrase);
    clock.advance(4800);
    engine.onresult({ resultIndex: 0, results: [result(false, phrase)] });
    engine.onresult({ resultIndex: 0, results: [result(true, phrase)] });
    assert.equal(pet.pose, 'idle');
    engine.onresult({ resultIndex: 1, results: [result(true, phrase), result(true, phrase)] });
    assert.deepEqual(poses, ['cabbage', 'idle', 'cabbage']);
  }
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
  assert.equal(pet.play('cabbage'), false);
  clock.advance(2260);
  assert.deepEqual(sounds, ['chime', 'shush', 'rustle']);
  assert.equal(pet.play('silence'), true);
  clock.advance(2260);
  assert.equal(pet.play('cabbage'), true);
  clock.advance(4800);
  assert.equal(sounds.filter(name => name.startsWith('crunch')).length, 8);
  assert.equal(pet.play('cabbage'), true);
  pet.reset();
  assert.equal(clock.tasks.size, 0);
  assert.equal(pet.pose, 'idle');
  assert.equal(stops, 4);
  assert.deepEqual(poses, ['silence', 'idle', 'silence', 'idle', 'cabbage', 'idle', 'cabbage', 'idle']);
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
  await sound.play('crunch-a');
  const pending = sound.play('crunch-b');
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

test('recognizes Kapusta across syllable splits and lower-ranked final transcripts', () => {
  for (const phrase of ['kuh poo stuh', 'cah booster', 'ka pooh sta', 'Капуста']) {
    assert.equal(commandFromResult(result(false, phrase)), 'cabbage', phrase);
  }
  assert.equal(commandFromResult(result(true, 'other', 'filler', 'unrelated', 'Kapusta')), 'cabbage');
  for (const phrase of ['kah poosh ta', 'ka pooz da', 'kuppoosta', 'ca badge', 'kab idge', 'ka baj']) {
    assert.equal(parseCommand(phrase), 'cabbage', phrase);
  }
  for (const phrase of ['Patrik', 'Pet er Rick']) assert.equal(parseCommand(phrase), 'silence', phrase);
  for (const phrase of ['pasta', 'booster', 'can you post a letter']) {
    assert.equal(parseCommand(phrase), null, phrase);
  }
});

test('learns a missed transcript only after confirmation and uses it on the next visit', () => {
  const { voice, instances, commands } = fixture();
  voice.toggle();
  instances[0].onresult({ resultIndex: 0, results: [result(true, 'Car poster')] });
  assert.deepEqual(commands, []);
  assert.equal(voice.unmatchedPhrase, 'Car poster');
  const learnedSnack = voice.teachKapusta();
  assert.equal(learnedSnack, 'car poster');
  assert.equal(voice.unmatchedPhrase, '');
  assert.equal(commands.at(-1), 'cabbage');
  const next = fixture({ learnedSnack });
  next.voice.toggle();
  next.instances[0].onresult({ resultIndex: 0, results: [result(false, 'CAR POSTER!')] });
  assert.deepEqual(next.commands, ['cabbage']);
  next.instances[0].onresult({ resultIndex: 0, results: [result(true, 'car poster')] });
  assert.deepEqual(next.commands, ['cabbage']);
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
