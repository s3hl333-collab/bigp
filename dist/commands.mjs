const names = new Map([
  ['petryk', 'silence'], ['petrik', 'silence'], ['petrick', 'silence'],
  ['petriek', 'silence'], ['petrich', 'silence'], ['petric', 'silence'], ['petrek', 'silence'], ['petruk', 'silence'],
  ['patrick', 'silence'], ['pet rick', 'silence'], ['pet trick', 'silence'], ['peter rick', 'silence'],
  ['петрик', 'silence'], ['петрык', 'silence'], ['петрік', 'silence'], ['петрику', 'silence'],
  ['kapusta', 'cabbage'], ['capusta', 'cabbage'], ['kapoosta', 'cabbage'],
  ['capoosta', 'cabbage'], ['kapousta', 'cabbage'], ['kaposta', 'cabbage'],
  ['ka pusta', 'cabbage'], ['ka poosta', 'cabbage'], ['ka boosta', 'cabbage'], ['ka pasta', 'cabbage'],
  ['капуста', 'cabbage'], ['капусту', 'cabbage'], ['капусточка', 'cabbage'],
]);

export function parseCommand(transcript) {
  const words = transcript.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/\p{L}+/gu) ?? [];
  for (let index = 0; index < words.length; index += 1) {
    const oneWord = names.get(words[index]);
    const splitWord = names.get(words.slice(index, index + 2).join(' '));
    const threeWords = names.get(words.slice(index, index + 3).join(' '));
    if (oneWord || splitWord || threeWords) return oneWord ?? splitWord ?? threeWords;
  }
  return null;
}

export function commandFromResults(event) {
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (!result.isFinal) continue;
    for (let option = 0; option < Math.min(result.length, 3); option += 1) {
      const command = parseCommand(result[option].transcript);
      if (command) return command;
    }
  }
  return null;
}

