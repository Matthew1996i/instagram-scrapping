export const normalizeTerm = (text: string): string =>
  text.normalize('NFKC').toLocaleLowerCase('pt-BR').replace(/\s+/gu, ' ').trim();
