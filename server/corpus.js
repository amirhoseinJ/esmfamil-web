import { createRequire } from 'node:module';
import { CATEGORIES, LETTER_POOL, normalizePersianText } from '../shared/game.js';

const require = createRequire(import.meta.url);
const corporaData = require('./data/corpora.json');

export const CORPORA = corporaData;

const categoryMaps = CATEGORIES.reduce((acc, category) => {
  const valueMap = new Map();
  const letterMap = new Map();

  const entries = CORPORA[category.key] || {};

  Object.entries(entries).forEach(([letter, values]) => {
    const canonicals = [];

    values.forEach((entry) => {
      const normalized = normalizePersianText(entry.value);
      if (!normalized) return;
      canonicals.push(entry.value);
      valueMap.set(normalized, { canonical: entry.value, letter });

      if (Array.isArray(entry.aliases)) {
        entry.aliases.forEach((alias) => {
          const aliasNormalized = normalizePersianText(alias);
          if (!aliasNormalized) return;
          valueMap.set(aliasNormalized, { canonical: entry.value, letter });
        });
      }
    });

    letterMap.set(letter, canonicals);
  });

  acc[category.key] = { valueMap, letterMap };
  return acc;
}, {});

export function matchCorpus(category, value) {
  const normalized = normalizePersianText(value);
  if (!normalized) return null;
  return categoryMaps[category]?.valueMap.get(normalized) ?? null;
}

export function getWordsByLetter(category, letter) {
  return categoryMaps[category]?.letterMap.get(letter) ?? [];
}

export function getCorpusStats() {
  const byCategory = CATEGORIES.reduce((acc, category) => {
    const count = Object.values(CORPORA[category.key] || {}).reduce((sum, entries) => sum + entries.length, 0);
    acc[category.key] = count;
    return acc;
  }, {});

  const totalEntries = Object.values(byCategory).reduce((sum, value) => sum + value, 0);

  return {
    totalEntries,
    byCategory,
    supportedLetters: [...LETTER_POOL],
  };
}

export function getBalancedLetterPool() {
  return [...LETTER_POOL].filter((letter) =>
    CATEGORIES.every((category) => (categoryMaps[category.key]?.letterMap.get(letter)?.length ?? 0) > 0),
  );
}
