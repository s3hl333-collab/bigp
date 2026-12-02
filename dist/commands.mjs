const names = new Map([
  ['petryk', 'silence'], ['petrik', 'silence'], ['petrick', 'silence'],
  ['petriek', 'silence'], ['petrich', 'silence'], ['petric', 'silence'], ['petrek', 'silence'], ['petruk', 'silence'],
  ['patrick', 'silence'], ['pet rick', 'silence'], ['pet trick', 'silence'], ['peter rick', 'silence'],
  ['петрик', 'silence'], ['петрык', 'silence'], ['петрік', 'silence'], ['петрику', 'silence'],
  ['kapusta', 'cabbage'], ['capusta', 'cabbage'], ['kapoosta', 'cabbage'],
  ['capoosta', 'cabbage'], ['kapousta', 'cabbage'], ['kaposta', 'cabbage'],
  ['ka pusta', 'cabbage'], ['ka poosta', 'cabbage'], ['ka boosta', 'cabbage'], ['ka pasta', 'cabbage'],
  ['ka posta', 'cabbage'], ['ka postura', 'cabbage'],
  ['kapasta', 'cabbage'], ['capasta', 'cabbage'], ['ka boost uh', 'cabbage'],
  ['ka boost ah', 'cabbage'], ['ka poost uh', 'cabbage'],
  ['cabbage', 'cabbage'], ['cab edge', 'cabbage'], ['cab age', 'cabbage'], ['kabbage', 'cabbage'], ['капуста', 'cabbage'], ['капусту', 'cabbage'], ['капусточка', 'cabbage'],
]);

// Keep phonetic matching confined to whole tokens with the name's consonant sounds.
const nameSound = /^p[aeiou]+t+[aeiou]*r[aeiouy]+(?:ck|k|c|q)$/;

export function parseCommand(transcript) {
  const words = transcript.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/\p{L}+/gu) ?? [];
  let heardName = false;
  for (let index = 0; index < words.length; index += 1) {
    const oneWord = names.get(words[index]);
    const splitWord = names.get(words.slice(index, index + 2).join(' '));
    const threeWords = names.get(words.slice(index, index + 3).join(' '));
    const command = oneWord ?? splitWord ?? threeWords;
    if (command === 'cabbage') return command;
    const soundsLikeName = nameSound.test(words[index])
      || nameSound.test(words.slice(index, index + 2).join(''));
    if (command === 'silence' || soundsLikeName) heardName = true;
  }
  return heardName ? 'silence' : null;
}

// Some engines emit the distinctive stem one update before the last vowel.
const snackStem = /(?:^|\s)(?:[kc]apust?|[kc]apoost|капуст)[.!?,]?$/iu;

export function commandFromResult(result) {
  const best = result[0]?.transcript ?? '';
  if (!result.isFinal) {
    if (snackStem.test(best.trim())) return 'cabbage';
    return parseCommand(best);
  }
  let heardName = false;
  for (let option = 0; option < Math.min(result.length, 3); option += 1) {
    const command = parseCommand(result[option].transcript);
    if (command === 'cabbage') return command;
    if (command === 'silence') heardName = true;
  }
  return heardName ? 'silence' : null;
}
