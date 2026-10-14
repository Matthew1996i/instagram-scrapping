const ignored = new Set('a o as os de da do das dos em no na nos nas um uma uns umas e ou que se com por para pra pro ao aos à às é foi são ser estar está estou eu você voce vocês meu minha seu sua ele ela eles elas nós nos isso esse essa esta este aqui ali sim não nao muito mais mas como qual quando onde já ja tem tenho ter vai vou pode posso porque sobre até ainda também tambem tudo todos toda pelo pela pelos pelas'.split(' '));
export const wordKey = (word: string) => word.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');
export const commentWords = (text: string) => text.toLocaleLowerCase('pt-BR').replace(/https?:\/\/\S+|@[\w.]+/g, ' ').match(/\p{L}{3,}/gu) ?? [];
export const containsWord = (text: string, word: string) => commentWords(text).some(token => wordKey(token) === wordKey(word));
export const wordFrequency = (comments: Array<{ text: string }>) => {
  const counts = new Map<string, { word: string; count: number }>();
  for (const comment of comments) {
    for (const word of commentWords(comment.text)) {
      const key = wordKey(word);
      if (ignored.has(word) || ignored.has(key)) continue;
      const previous = counts.get(key); counts.set(key, { word: previous?.word ?? word, count: (previous?.count ?? 0) + 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'pt-BR')).slice(0, 60);
};
