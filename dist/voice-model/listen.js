const sampleRateHz = 16000;
const models = ['feat.params', 'mdef', 'means', 'noisedict', 'sendump', 'transition_matrices', 'variances'];
const pronunciations = {
  Kapusta: [
    ['K AH P UW S T AH', 29], ['K AA P UW S T AH', 28], ['K AA P UW S T AA', 26],
    ['K AE P UW S T AH', 23], ['K UH P UW S T AH', 23], ['K AH P UW S T AA', 23],
    ['K AA P AA S T AH', 21], ['K AH P AH S T AH', 22], ['K AH P OW S T AH', 22],
    ['K AH B UW S T AH', 22], ['K AH P UW Z D AH', 23], ['K AA P UW SH T AH', 24],
  ],
  Cabbage: [
    ['K AE B AH JH', 16], ['K AE B IH JH', 16], ['K AH B AE JH', 22], ['K AH B IH JH', 16],
  ],
  Petryk: [
    ['P EH T R IH K', 22], ['P AE T R IH K', 22], ['P IY T R IH K', 20],
    ['P EH T AH R IH K', 22], ['P AE T R IY K', 21], ['P EH T R IY K', 22],
    ['P EH T ER IH K', 22],
  ],
};

// Keyword search uses one pronunciation per dictionary entry.
const entries = Object.entries(pronunciations).flatMap(([command, sounds]) =>
  sounds.map(([phones, threshold], index) => ({
    tag: command.toUpperCase() + (index || ''), command, phones, threshold,
  })),
);
const commandByTag = new Map(entries.map(({ tag, command }) => [tag, command]));
const dictionary = entries.map(({ tag, phones }) => tag + ' ' + phones).join('\n') + '\n';
const keywords = entries.map(({ tag, threshold }) => tag + ' /1e-' + threshold + '/').join('\n') + '\n';

function matchedCommand(decoder, segments) {
  if (!decoder.getHyp()) return '';
  decoder.getHypseg(segments);
  let bestScore = -52;
  let heard = '';
  for (let index = 0; index < segments.size(); index += 1) {
    const segment = segments.get(index);
    // Compare candidates per frame so longer pronunciations can compete.
    const score = segment.ascr / (segment.end - segment.start + 1);
    if (score <= bestScore) continue;
    const command = commandByTag.get(segment.word.trim());
    if (!command) continue;
    bestScore = score;
    heard = command;
  }
  return heard;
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
  config.delete();
  const pcm = new Module.AudioBuffer();
  const segments = new Module.Segmentation();
  for (let index = 0; index < 320; index += 1) pcm.push_back(0);
  let elapsed = 0;

  function restart() {
    elapsed = 0;
    return decoder.start() === Module.ReturnType.SUCCESS;
  }

  if (!restart()) throw new Error('Could not start decoding speech');

  return data => {
    if (data.length !== pcm.size()) return '';
    for (let index = 0; index < data.length; index += 1) pcm.set(index, data[index]);
    decoder.process(pcm);
    elapsed += data.length;

    const heard = matchedCommand(decoder, segments);

    if (heard || elapsed >= 45 * sampleRateHz) {
      decoder.stop();
      if (!restart()) throw new Error('Could not restart speech decoding');
    }
    return heard;
  };
}

importScripts('./practice.js?v=1', './stock.js?v=1');
const { extractFeatures, voiceDistance, validProfile, SpeechFrames } = BigPVoicePractice;
const speech = new SpeechFrames();
let profile = null;
let threshold = 0;
let examples = null;
let practiceTimeout;
let keywordsProcess = null;
let defaultMatched = false;
let suppressKeywords = 0;

function useProfile(templates) {
  if (!validProfile(templates)) return;
  profile = templates;
  threshold = Math.max(.68, Math.min(1, voiceDistance(...profile) * 1.20 + .17));
}

function practiceStatus(practice) {
  self.postMessage({ practice });
}

function waitForExample() {
  clearTimeout(practiceTimeout);
  practiceTimeout = setTimeout(() => {
    examples = null;
    speech.reset();
    practiceStatus('timeout');
  }, 10000);
}

function processPractice(data) {
  const clip = speech.add(data);
  if (!clip) return;
  if (!examples && defaultMatched) {
    defaultMatched = false;
    return;
  }
  const feature = extractFeatures(clip);
  if (examples) {
    if (!examples.length) {
      examples.push(feature);
      waitForExample();
      practiceStatus('second');
      return;
    }
    if (voiceDistance(examples[0], feature) > .92) {
      waitForExample();
      practiceStatus('retry');
      return;
    }
    clearTimeout(practiceTimeout);
    useProfile([examples[0], feature]);
    examples = null;
    suppressKeywords = 12;
    // Only the normalized features are kept. Audio stays in this worker.
    self.postMessage({ practice: 'saved', profile });
  } else if (profile?.some(template => voiceDistance(template, feature) < threshold)
    || BigPStockVoice.some(template => voiceDistance(template, feature) < .57)) {
    self.postMessage({ heard: 'Kapusta' });
  }
  defaultMatched = false;
}

self.onmessage = ({ data }) => {
  if (data instanceof Int16Array) {
    let heard = '';
    try {
      if (keywordsProcess) heard = keywordsProcess(data);
    } catch {
      modelUnavailable();
    }
    if (heard && !examples && !suppressKeywords) {
      defaultMatched = true;
      self.postMessage({ heard });
    }
    if (suppressKeywords) suppressKeywords -= 1;
    processPractice(data);
  } else if (data?.kind === 'profile') {
    useProfile(data.profile);
  } else if (data?.kind === 'practice') {
    examples = [];
    defaultMatched = false;
    speech.reset();
    waitForExample();
    practiceStatus('first');
  } else if (data?.kind === 'cancel-practice') {
    clearTimeout(practiceTimeout);
    examples = null;
    suppressKeywords = 12;
    speech.reset();
    practiceStatus('idle');
  }
};
self.postMessage({ ready: true });

function modelUnavailable() {
  keywordsProcess = null;
  self.postMessage({ modelUnavailable: true });
}

var Module = {};
Promise.all([readAsset('./en-us.bin'), readAsset('./pocketsphinx.wasm')])
  .then(([binary, wasmBinary]) => {
    Module.wasmBinary = new Uint8Array(wasmBinary);
    Module.onRuntimeInitialized = () => {
      try {
        keywordsProcess = startDecoder(binary);
        self.postMessage({ modelReady: true });
      } catch {
        modelUnavailable();
      }
    };
    importScripts('./pocketsphinx.js');
  })
  .catch(modelUnavailable);
