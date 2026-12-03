const sampleRateHz = 16000;
const models = ['feat.params', 'mdef', 'means', 'noisedict', 'sendump', 'transition_matrices', 'variances'];
const pronunciations = [
  ['P EH T R IH K', 22], ['P AE T R IH K', 22], ['P IY T R IH K', 20],
  ['P EH T AH R IH K', 22], ['P AE T R IY K', 21], ['P EH T R IY K', 22],
  ['P EH T ER IH K', 22],
];

// The keyword search needs one dictionary entry per pronunciation.
const entries = pronunciations.map(([phones, threshold], index) => ({
  tag: 'PETRYK' + (index || ''), phones, threshold,
}));
const dictionary = entries.map(({ tag, phones }) => tag + ' ' + phones).join('\n') + '\n';
const keywords = entries.map(({ tag, threshold }) => tag + ' /1e-' + threshold + '/').join('\n') + '\n';

function heardPatrik(decoder, segments) {
  if (!decoder.getHyp()) return false;
  decoder.getHypseg(segments);
  for (let index = 0; index < segments.size(); index += 1) {
    const { ascr, start, end } = segments.get(index);
    if (ascr / (end - start + 1) > -58) return true;
  }
  return false;
}

async function readAsset(path) {
  const response = await fetch(new URL(path, self.location.href));
  if (!response.ok) throw new Error('Could not load the voice model');
  return response.arrayBuffer();
}

function attachModel(binary) {
  const sizes = new DataView(binary);
  let offset = 0;
  Module.FS_createPath('/', 'en-us', true, true);
  for (const name of models) {
    const length = sizes.getUint32(offset, true);
    offset += 4;
    Module.FS_createDataFile('/en-us', name, new Uint8Array(binary, offset, length), true, false);
    offset += length;
  }
}

function startDecoder(binary) {
  attachModel(binary);
  const encoder = new TextEncoder();
  Module.FS_createDataFile('/', 'commands.dict', encoder.encode(dictionary), true, false);
  Module.FS_createDataFile('/', 'commands.kws', encoder.encode(keywords), true, false);
  const config = new Module.Config();
  config.push_back(['-hmm', '/en-us']);
  config.push_back(['-dict', '/commands.dict']);
  config.push_back(['-kws', '/commands.kws']);
  config.push_back(['-samprate', String(sampleRateHz)]);
  config.push_back(['-logfn', '/dev/null']);
  const decoder = new Module.Recognizer(config);
  const clipDecoder = new Module.Recognizer(config);
  config.delete();
  const pcm = new Module.AudioBuffer();
  const segments = new Module.Segmentation();
  for (let index = 0; index < 320; index += 1) pcm.push_back(0);
  let elapsed = 0;
  let voiced = false;
  let silentFrames = 0;

  function restart() {
    elapsed = 0;
    voiced = false;
    silentFrames = 0;
    return decoder.start() === Module.ReturnType.SUCCESS;
  }

  if (!restart()) throw new Error('Could not start decoding speech');

  let recentLevel = 155;
  function listen(data) {
    const energy = data.reduce((sum, sample) => sum + sample ** 2, 0) / data.length;
    recentLevel = Math.max(Math.sqrt(energy), recentLevel * .986, 155);
    const gain = Math.max(1, Math.min(6, 1100 / recentLevel));
    for (let index = 0; index < data.length; index += 1) {
      pcm.set(index, Math.round(Math.max(-32768, Math.min(32767, data[index] * gain))));
    }
    decoder.process(pcm);
    elapsed += data.length;

    let heard = heardPatrik(decoder, segments);
    if (energy > 50 ** 2) {
      voiced = true;
      silentFrames = 0;
    } else if (voiced) {
      silentFrames += 1;
    }

    const utteranceEnded = silentFrames >= 20;
    if (heard || utteranceEnded || elapsed >= 45 * sampleRateHz) {
      decoder.stop();
      heard ||= utteranceEnded && heardPatrik(decoder, segments);
      if (!restart()) throw new Error('Could not restart speech decoding');
    }
    return heard ? 'Patrik' : '';
  }

  function recognizeClip(clip) {
    // A fresh utterance keeps earlier room noise out of the keyword search.
    if (clipDecoder.start() !== Module.ReturnType.SUCCESS) throw new Error('Could not start clip recognition');
    let peak = 1;
    for (const sample of clip) peak = Math.max(peak, Math.abs(sample));
    const gain = Math.min(12, 20000 / peak);
    let matched = false;
    // The decoder needs trailing frames to finish the last consonant.
    for (let offset = -4800; offset < clip.length + 6400 && !matched; offset += 320) {
      // The endpoint includes a frame of room tone. Seed noise estimation
      // with that frame before playing the word into the decoder.
      const frame = offset < 0 || offset >= clip.length ? clip.length - 320 : offset;
      for (let i = 0; i < 320; i++) pcm.set(i, Math.round(clip[frame + i] * gain));
      clipDecoder.process(pcm);
      matched = heardPatrik(clipDecoder, segments);
    }
    clipDecoder.stop();
    matched ||= heardPatrik(clipDecoder, segments);
    return matched;
  }
  return { listen, recognizeClip };
}

importScripts('./features.js?v=2', './stock.js?v=2', './pronunciations.js');
const templates = [...BigPStockVoice, ...BigPHumanVoice];
const { extractFeatures, voiceDistance, SpeechFrames } = BigPVoiceFeatures;
const speech = new SpeechFrames();
let keywordsProcess = null;
let samplesSeen = 0;
let lastMatch = -Infinity;
let pendingClip = null;
let loading = true;

function signalMatch() {
  pendingClip = null;
  // Both searches can report the same word a few frames apart.
  if (samplesSeen - lastMatch < sampleRateHz * .65) return;
  lastMatch = samplesSeen;
  self.postMessage({ heard: 'Patrik' });
}

function matchClip(clip) {
  try {
    if (keywordsProcess?.recognizeClip(clip)) return true;
  } catch {
    modelUnavailable();
  }
  const feature = extractFeatures(clip);
  return templates.some(template => voiceDistance(template, feature) < .57);
}

self.onmessage = ({ data }) => {
  if (!(data instanceof Int16Array) || data.length !== 320) return;
  samplesSeen += data.length;
  let heard = '';
  try {
    if (keywordsProcess) heard = keywordsProcess.listen(data);
  } catch {
    modelUnavailable();
  }
  if (heard) signalMatch();

  const clip = speech.add(data);
  if (!clip) return;
  if (lastMatch < samplesSeen - clip.length - 320 * 9) {
    if (matchClip(clip)) {
      signalMatch();
    } else {
      if (loading) pendingClip = { clip, time: performance.now() };
      self.postMessage({ missed: true });
    }
  }
};
self.postMessage({ ready: true });

function modelUnavailable() {
  loading = false;
  pendingClip = null;
  keywordsProcess = null;
  self.postMessage({ modelUnavailable: true });
}

var Module = {};
Promise.all([readAsset('./en-us.bin'), readAsset('./pocketsphinx.wasm')])
  .then(([binary, wasmBinary]) => {
    Module.wasmBinary = new Uint8Array(wasmBinary);
    Module.onAbort = modelUnavailable;
    Module.onRuntimeInitialized = () => {
      try {
        keywordsProcess = startDecoder(binary);
        loading = false;
        if (pendingClip && performance.now() - pendingClip.time < 1800 && matchClip(pendingClip.clip)) {
          signalMatch();
        }
        pendingClip = null;
        self.postMessage({ modelReady: true });
      } catch {
        modelUnavailable();
      }
    };
    importScripts('./pocketsphinx.js');
  })
  .catch(modelUnavailable);
