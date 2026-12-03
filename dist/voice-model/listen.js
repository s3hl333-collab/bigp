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
    if (ascr / (end - start + 1) > -52) return true;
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

  self.onmessage = ({ data }) => {
    if (!(data instanceof Int16Array) || data.length !== pcm.size()) return;
    for (let index = 0; index < data.length; index += 1) pcm.set(index, data[index]);
    decoder.process(pcm);
    elapsed += data.length;

    const heard = heardPatrik(decoder, segments);
    const energy = data.reduce((sum, sample) => sum + sample ** 2, 0) / data.length;
    if (energy > 110 ** 2) {
      voiced = true;
      silentFrames = 0;
    } else if (voiced) {
      silentFrames += 1;
    }

    const utteranceEnded = silentFrames >= 20;
    if (heard || utteranceEnded || elapsed >= 45 * sampleRateHz) {
      decoder.stop();
      if (heard || (utteranceEnded && heardPatrik(decoder, segments))) {
        self.postMessage({ heard: 'Patrik' });
      }
      if (!restart()) throw new Error('Could not restart speech decoding');
    }
  };
  self.postMessage({ ready: true });
}

var Module = {};
function reportFailure() {
  self.postMessage({ failed: true });
}

Promise.all([readAsset('./en-us.bin'), readAsset('./pocketsphinx.wasm')])
  .then(([binary, wasmBinary]) => {
    Module.wasmBinary = new Uint8Array(wasmBinary);
    Module.onAbort = reportFailure;
    Module.onRuntimeInitialized = () => {
      try { startDecoder(binary); }
      catch { reportFailure(); }
    };
    importScripts('./pocketsphinx.js');
  })
  .catch(reportFailure);
