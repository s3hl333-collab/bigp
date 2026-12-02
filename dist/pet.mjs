export const poses = Object.freeze({
  idle: { label: 'Just chilling' },
  silence: {
    label: 'Shhh…',
    duration: 2260,
    sounds: [[0, 'chime'], [190, 'shush'], [1830, 'rustle']],
  },
  cabbage: {
    label: 'Snack time!',
    duration: 4800,
    sounds: [[0, 'chime'], [180, 'rustle'], [880, 'crunch-a'], [1250, 'crunch-b'],
      [1590, 'crunch-c'], [1990, 'crunch-a'], [2490, 'crunch-b'], [2850, 'crunch-c'],
      [3260, 'crunch-a'], [3670, 'crunch-b'], [4200, 'rustle']],
  },
});

export class PetActions {
  pose = 'idle';
  #timers = [];
  #snackPending = false;

  constructor({ onPose, onSound, stopSounds, clock = globalThis }) {
    this.onPose = onPose;
    this.onSound = onSound;
    this.stopSounds = stopSounds;
    this.clock = clock;
  }

  hear(command) {
    if (command === 'cabbage' && this.pose === 'silence') {
      this.#snackPending = true;
      return;
    }
    this.play(command);
  }

  play(command) {
    if (this.pose !== 'idle' || (command !== 'silence' && command !== 'cabbage')) return false;

    this.pose = command;
    this.onPose(command);
    const action = poses[command];

    for (const [delay, sound] of action.sounds) {
      if (delay === 0) this.onSound(sound);
      else this.#timers.push(this.clock.setTimeout(() => this.onSound(sound), delay));
    }
    this.#timers.push(this.clock.setTimeout(() => {
      const snackPending = this.#snackPending;
      this.reset();
      if (snackPending) this.play('cabbage');
    }, action.duration));
    return true;
  }

  reset() {
    this.#snackPending = false;
    for (const timer of this.#timers) this.clock.clearTimeout(timer);
    this.#timers = [];
    this.stopSounds();
    if (this.pose === 'idle') return;
    this.pose = 'idle';
    this.onPose('idle');
  }
}
