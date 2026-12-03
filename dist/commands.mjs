const names = new Set([
  'patrik', 'patrick', 'petryk', 'petrik', 'petrick', 'petriek', 'petrich',
  'petric', 'petrek', 'petruk', 'pet rick', 'pet trick', 'peter rick',
  'петрик', 'петрык', 'петрік', 'петрику',
]);

const nameSound = /^p[aeiou]+t+[aeiou]*r+[aeiouy]+(?:ck|k|c|q)$/;

export function parseCommand(transcript) {
  const words = transcript.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/\p{L}+/gu) ?? [];
  for (let index = 0; index < words.length; index += 1) {
    for (let length = 1; length <= Math.min(3, words.length - index); length += 1) {
      const part = words.slice(index, index + length);
      if (names.has(part.join(' ')) || nameSound.test(part.join(''))) return 'silence';
    }
  }
  return null;
}

export function commandFromResult(result) {
  const alternatives = result.isFinal ? result.length : Math.min(result.length, 1);
  for (let index = 0; index < alternatives; index += 1) {
    const command = parseCommand(result[index].transcript);
    if (command) return command;
  }
  return null;
}
