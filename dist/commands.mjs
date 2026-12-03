const names = new Map([
  ['petryk', 'silence'], ['petrik', 'silence'], ['petrick', 'silence'],
  ['petriek', 'silence'], ['petrich', 'silence'], ['petric', 'silence'], ['petrek', 'silence'], ['petruk', 'silence'],
  ['patrik', 'silence'], ['patrick', 'silence'], ['pet rick', 'silence'], ['pet trick', 'silence'], ['peter rick', 'silence'],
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
const nameSound = /^p[aeiou]+t+[aeiou]*r+[aeiouy]+(?:ck|k|c|q)$/;

// The English recognizer may split the stressed vowel and the final syllable.
const snackSound = /^[kcq](?:ah?|eh?|uh?|oh?)[pb]{1,2}(?:ooh?|ou|uw|uh?|oh?|ah?|aw)(?:sh|ss?|z)[td](?:ah?|uh?|er|eh?)$/;
const secretSound = /^[kcq](?:ah?|eh?|uh?)[pb]{1,2}[aeiu]?(?:dge|j|tch)$/;

export function normalizePhrase(text) {
  return (text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/\p{L}+/gu) ?? []).join(' ');
}

export function parseCommand(transcript) {
  const words = normalizePhrase(transcript).split(' ');
  let heardName = false;
  for (let index = 0; index < words.length; index += 1) {
    const oneWord = names.get(words[index]);
    const splitWord = names.get(words.slice(index, index + 2).join(' '));
    const threeWords = names.get(words.slice(index, index + 3).join(' '));
    const command = oneWord ?? splitWord ?? threeWords;
    if (command === 'cabbage') return command;
    for (let length = 1; length <= Math.min(3, words.length - index); length += 1) {
      const joined = words.slice(index, index + length).join('');
      if (snackSound.test(joined) || secretSound.test(joined)) return 'cabbage';
      if (nameSound.test(joined)) heardName = true;
    }
    if (command === 'silence') heardName = true;
  }
  return heardName ? 'silence' : null;
}

// Some engines emit the distinctive stem one update before the last vowel.
const snackStem = /(?:^|\s)(?:[kc]apust?|[kc]apoost|капуст)[.!?,]?$/iu;

export function commandFromResult(result, learnedSnack = '') {
  const best = result[0]?.transcript ?? '';
  if (learnedSnack && normalizePhrase(best) === learnedSnack) return 'cabbage';
  if (!result.isFinal) {
    if (snackStem.test(best.trim())) return 'cabbage';
    return parseCommand(best);
  }
  let heardName = false;
  for (let option = 0; option < result.length; option += 1) {
    const command = parseCommand(result[option].transcript);
    if (command === 'cabbage') return command;
    if (command === 'silence') heardName = true;
  }
  return heardName ? 'silence' : null;
}
