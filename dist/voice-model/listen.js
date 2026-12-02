const sampleRateHz = 16000;
const models = ['feat.params', 'mdef', 'means', 'noisedict', 'sendump', 'transition_matrices', 'variances'];
const dictionary = `KAPUSTA K AH P UW S T AH
KAPUSTA(2) K AA P UW S T AH
KAPUSTA(3) K AE P AH S T AH
KAPUSTA(4) K AH P AH S T AH
KAPUSTA(5) K UH P UW S T AA
CABBAGE K AE B AH JH
CABBAGE(2) K AE B IH JH
PETRYK P EH T R IH K
PETRYK(2) P AE T R IH K
PETRYK(3) P IY T R IH K
`;
const keywords = 'KAPUSTA /1e-25/\nCABBAGE /1e-25/\nPETRYK /1e-25/\n';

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
  for (let index = 0; index < 320; index += 1) pcm.push_back(0);
  let elapsed = 0;

  function restart() {
    elapsed = 0;
    return decoder.start() === Module.ReturnType.SUCCESS;
  }

  if (!restart()) throw new Error('Could not start decoding speech');

  self.onmessage = ({ data }) => {
    if (!(data instanceof Int16Array) || data.length !== pcm.size()) return;
    for (let index = 0; index < data.length; index += 1) pcm.set(index, data[index]);
    decoder.process(pcm);
    elapsed += data.length;

    const heard = decoder.getHyp().trim();
    if (heard) self.postMessage({ heard });
    if (heard || elapsed >= 45 * sampleRateHz) {
      decoder.stop();
      if (!restart()) self.postMessage({ failed: true });
    }
  };
  self.postMessage({ ready: true });
}

var Module = {};
Promise.all([readAsset('./en-us.bin'), readAsset('./pocketsphinx.wasm')])
  .then(([binary, wasmBinary]) => {
    Module.wasmBinary = new Uint8Array(wasmBinary);
    Module.onRuntimeInitialized = () => startDecoder(binary);
    importScripts('./pocketsphinx.js');
  })
  .catch(() => self.postMessage({ failed: true }));
