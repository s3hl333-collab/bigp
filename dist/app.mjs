import { PetActions, poses } from './pet.mjs';
import { Soundscape } from './sound.mjs';
import { LocalVoiceRecognition, localVoiceAvailable } from './local-voice.mjs';
import { VoiceControl } from './voice.mjs';

const scene = document.querySelector('#scene');
const label = document.querySelector('#pose-label');
const voiceButton = document.querySelector('#voice-toggle');
const voiceTabLink = document.querySelector('#voice-tab-link');
voiceTabLink.hidden = window.self === window.top;
const teachSnack = document.querySelector('#teach-snack');
const voiceTitle = document.querySelector('#voice-title');
const voiceHint = document.querySelector('#voice-hint');
const soundButton = document.querySelector('#sound-toggle');
const actions = document.querySelectorAll('[data-command]');
let practiceState = 'idle';
let modelState = 'loading';
const practiceCopy = {
  first: 'Say “Kapusta” once, then pause.',
  second: 'Say “Kapusta” one more time.',
  retry: 'That sounded different. Say “Kapusta” once more.',
  timeout: 'No clear word heard. Tap Teach Kapusta to try again.',
  saved: 'Learned your pronunciation. Say “Kapusta” to try it.',
};
const recordingPractice = () => ['first', 'second', 'retry'].includes(practiceState);

const voiceCopy = {
  off: ['Voice is off', 'Turn on the mic and say “Petryk” or “Kapusta”.'],
  starting: ['Starting voice…', 'Allow the microphone if your browser asks.'],
  stalled: ['Speech service unavailable', 'Try Big P in Chrome or Safari. You can still use the buttons.'],
  listening: ['Listening', 'Say “Petryk” or “Kapusta”.'],
  unmatched: ['Listening', 'Try saying “Petryk” or “Kapusta” again.'],
  paused: ['Voice paused', 'Listening resumes when you return.'],
  blocked: ['Microphone blocked', 'Allow the mic in browser settings, or use the buttons.'],
  unavailable: ['Microphone unavailable', 'You can still play using the buttons.'],
  unsupported: ['Voice unavailable here', 'Use Silence or Kapusta to play.'],
  network: ['Voice connection lost', 'Tap the mic to retry, or use the buttons.'],
};

function renderVoice(status, enabled) {
  const [title, hint] = voiceCopy[status];
  if (status !== 'listening') {
    practiceState = 'idle';
    modelState = 'loading';
  }
  const practiceAvailable = voice.canPractice;
  const missed = enabled && status !== 'paused' && voice.unmatchedPhrase;
  teachSnack.hidden = !(practiceAvailable || missed);
  teachSnack.textContent = practiceAvailable
    ? recordingPractice() ? 'Cancel practice' : 'Teach Kapusta'
    : 'Use that pronunciation for Kapusta';
  voiceTitle.textContent = recordingPractice() ? 'Learning your voice' : title;
  voiceHint.textContent = practiceCopy[practiceState]
    ?? (practiceAvailable && modelState === 'unavailable' ? 'Teach Big P how you say “Kapusta”.' : hint);
  voiceButton.disabled = status === 'unsupported';
  voiceButton.dataset.status = status === 'unmatched' ? 'listening' : status;
  voiceButton.setAttribute('aria-pressed', String(enabled));
  voiceButton.setAttribute('aria-label', enabled ? 'Turn off voice control' : 'Turn on voice control');
  voiceButton.querySelector('use').setAttribute('href',
    ['blocked', 'unavailable', 'unsupported', 'network', 'stalled'].includes(status) ? '#voice-off' : '#mic');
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

const browserSpeech = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const voice = new VoiceControl({
  learnedSnack: (() => {
    try { return localStorage.getItem('big-p-kapusta') ?? ''; }
    catch { return ''; }
  })(),
  Recognition: localVoiceAvailable ? LocalVoiceRecognition : browserSpeech,
  fallbackRecognition: localVoiceAvailable ? browserSpeech : undefined,
  secure: window.isSecureContext,
  onStatus: renderVoice,
  onCommand: command => {
    if (practiceState === 'saved') {
      practiceState = 'idle';
      renderVoice(voice.status, voice.enabled);
    }
    pet.hear(command);
  },
  onPractice: status => {
    practiceState = status;
    renderVoice(voice.status, voice.enabled);
  },
  onModel: status => {
    modelState = status;
    if (voice.status === 'listening') renderVoice(voice.status, voice.enabled);
  },
});

teachSnack.addEventListener('click', () => {
  sound.unlock();
  if (voice.canPractice) {
    voice.practice(!recordingPractice());
    return;
  }
  const phrase = voice.teachKapusta();
  if (!phrase) return;
  try { localStorage.setItem('big-p-kapusta', phrase); } catch { /* Remember for this visit. */ }
});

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
