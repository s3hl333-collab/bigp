import { PetActions, poses } from './pet.mjs';
import { Soundscape } from './sound.mjs';
import { VoiceControl } from './voice.mjs';

const scene = document.querySelector('#scene');
const label = document.querySelector('#pose-label');
const voiceButton = document.querySelector('#voice-toggle');
const voiceLanguage = document.querySelector('#voice-language');
const voiceTitle = document.querySelector('#voice-title');
const voiceHint = document.querySelector('#voice-hint');
const soundButton = document.querySelector('#sound-toggle');
const actions = document.querySelectorAll('[data-command]');

const voiceCopy = {
  off: ['Voice is off', 'Turn on the mic and say “Petryk” or “Kapusta”.'],
  permission: ['Allow microphone', 'Choose Allow in your browser’s microphone prompt.'],
  'permission-timeout': ['Microphone permission needed', 'Open Big P in your browser and allow the mic, or use the buttons.'],
  starting: ['Starting voice…', 'Waiting for your browser’s speech service.'],
  stalled: ['Speech service unavailable', 'Try Big P in Chrome or Safari. You can still use the buttons.'],
  listening: ['Listening', 'Say “Petryk” or “Kapusta”.'],
  paused: ['Voice paused', 'Listening resumes when you return.'],
  blocked: ['Microphone blocked', 'Allow the mic in browser settings, or use the buttons.'],
  unavailable: ['Microphone unavailable', 'You can still play using the buttons.'],
  unsupported: ['Voice unavailable here', 'Use Silence or Kapusta to play.'],
  network: ['Voice connection lost', 'Tap the mic to retry, or use the buttons.'],
};

function renderVoice(status, enabled) {
  const [title, hint] = voiceCopy[status];
  voiceTitle.textContent = title;
  voiceHint.textContent = hint;
  voiceButton.disabled = status === 'unsupported';
  voiceLanguage.disabled = voiceButton.disabled;
  voiceButton.dataset.status = status;
  voiceButton.setAttribute('aria-pressed', String(enabled));
  voiceButton.setAttribute('aria-label', enabled ? 'Turn off voice control' : 'Turn on voice control');
  voiceButton.querySelector('use').setAttribute('href',
    ['blocked', 'unavailable', 'unsupported', 'network', 'stalled', 'permission-timeout'].includes(status) ? '#voice-off' : '#mic');
}

function renderPose(pose) {
  scene.dataset.pose = pose;
  label.textContent = poses[pose].label;
  for (const button of actions) {
    button.setAttribute('aria-disabled', String(pose !== 'idle'));
    button.classList.toggle('is-active', button.dataset.command === pose);
  }
}

function readMute() {
  try { return localStorage.getItem('big-p-muted') === 'yes'; }
  catch { return false; }
}

function renderSound(muted) {
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  soundButton.querySelector('span').textContent = muted ? 'Sound off' : 'Sound on';
  soundButton.querySelector('use').setAttribute('href', muted ? '#muted' : '#speaker');
}

const sound = new Soundscape({
  AudioContext: window.AudioContext ?? window.webkitAudioContext,
  muted: readMute(),
});

const pet = new PetActions({
  onPose: renderPose,
  onSound: name => sound.play(name),
  stopSounds: () => sound.stop(),
});

const voice = new VoiceControl({
  Recognition: window.SpeechRecognition ?? window.webkitSpeechRecognition,
  secure: window.isSecureContext,
  requestMicrophone: navigator.mediaDevices?.getUserMedia
    ? () => navigator.mediaDevices.getUserMedia({ audio: true })
    : undefined,
  onStatus: renderVoice,
  onCommand: command => pet.hear(command),
});

voice.setLanguage(voiceLanguage.value);
voiceLanguage.addEventListener('change', () => voice.setLanguage(voiceLanguage.value));

voiceButton.addEventListener('click', () => {
  sound.unlock();
  voice.toggle();
});

soundButton.addEventListener('click', () => {
  const muted = !sound.muted;
  sound.setMuted(muted);
  renderSound(muted);
  try { localStorage.setItem('big-p-muted', muted ? 'yes' : 'no'); } catch { /* Storage may be disabled. */ }
});

for (const button of actions) {
  button.addEventListener('click', () => {
    if (pet.pose !== 'idle') return;
    sound.unlock();
    pet.play(button.dataset.command);
  });
}

document.addEventListener('visibilitychange', () => {
  voice.setPaused(document.hidden);
  if (document.hidden) {
    pet.reset();
    sound.pause();
  } else if (voice.enabled) {
    sound.unlock();
  }
});

window.addEventListener('pagehide', event => {
  pet.reset();
  if (event.persisted) {
    voice.setPaused(true);
    sound.pause();
  } else {
    voice.stop();
    sound.close();
  }
});
window.addEventListener('pageshow', () => {
  voice.setPaused(document.hidden);
  if (!document.hidden && voice.enabled) sound.unlock();
});

renderPose(pet.pose);
renderSound(sound.muted);
renderVoice(voice.status, voice.enabled);

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }, { once: true });
}
