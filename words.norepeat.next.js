import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORD_LIBRARY_PATH = path.resolve(__dirname, "../../word-library.json");

function cloneValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function uniqueWords(items) {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

function normalizeWordCategories(rawCategories) {
  if (!rawCategories || typeof rawCategories !== "object" || Array.isArray(rawCategories)) {
    return {};
  }

  const normalizedCategories = {};

  for (const [categoryName, difficultyMap] of Object.entries(rawCategories)) {
    const normalizedCategoryName = String(categoryName || "").trim();
    if (!normalizedCategoryName || !difficultyMap || typeof difficultyMap !== "object" || Array.isArray(difficultyMap)) {
      continue;
    }

    const normalizedDifficulties = {};

    for (const [difficultyName, words] of Object.entries(difficultyMap)) {
      const normalizedDifficultyName = String(difficultyName || "").trim();
      if (!normalizedDifficultyName || !Array.isArray(words)) {
        continue;
      }

      const normalizedWords = uniqueWords(words.map((item) => String(item || "")));
      if (normalizedWords.length > 0) {
        normalizedDifficulties[normalizedDifficultyName] = normalizedWords;
      }
    }

    if (Object.keys(normalizedDifficulties).length > 0) {
      normalizedCategories[normalizedCategoryName] = normalizedDifficulties;
    }
  }

  return normalizedCategories;
}

function ensureWordCategories(categories) {
  const normalizedCategories = normalizeWordCategories(categories);
  const categoryNames = Object.keys(normalizedCategories);

  if (categoryNames.length === 0) {
    throw new Error("词库不能为空，至少需要一个分类。");
  }

  for (const categoryName of categoryNames) {
    const difficultyNames = Object.keys(normalizedCategories[categoryName]);
    if (difficultyNames.length === 0) {
      throw new Error(`分类“${categoryName}”至少需要一个难度。`);
    }

    for (const difficultyName of difficultyNames) {
      if (normalizedCategories[categoryName][difficultyName].length === 0) {
        throw new Error(`分类“${categoryName}”下的难度“${difficultyName}”不能为空。`);
      }
    }
  }

  return normalizedCategories;
}

function readWordLibraryFromDisk() {
  const rawContent = fs.readFileSync(WORD_LIBRARY_PATH, "utf8");
  return ensureWordCategories(JSON.parse(rawContent));
}

let wordCategories = readWordLibraryFromDisk();
let activeCategories = [];
let words = [];

function buildHint(category, word) {
  const count = Array.from(word).length;
  return `共${count}个字，类别：${category}`;
}

function createEntry(category, difficulty, word) {
  return {
    word,
    category,
    difficulty,
    hint: buildHint(category, word)
  };
}

function getCategoryEntries(category) {
  return Object.entries(wordCategories[category] || {}).flatMap(([difficulty, items]) =>
    items.map((word) => createEntry(category, difficulty, word))
  );
}

function syncDerivedWords() {
  activeCategories = Object.keys(wordCategories);
  words = activeCategories.flatMap((category) => getCategoryEntries(category));
}

syncDerivedWords();

export function getWordLibraryPath() {
  return WORD_LIBRARY_PATH;
}

export function getWordLibrary() {
  return cloneValue(wordCategories);
}

export function getActiveCategories() {
  return [...activeCategories];
}

export function getAllWordEntries() {
  return cloneValue(words);
}

export function reloadWordLibrary() {
  wordCategories = readWordLibraryFromDisk();
  syncDerivedWords();
  return getWordLibrary();
}

export function saveWordLibrary(nextCategories) {
  const normalizedCategories = ensureWordCategories(nextCategories);
  fs.writeFileSync(WORD_LIBRARY_PATH, `${JSON.stringify(normalizedCategories, null, 2)}\n`, "utf8");
  wordCategories = normalizedCategories;
  syncDerivedWords();
  return getWordLibrary();
}

export function getWordLibraryStats() {
  const stats = activeCategories.map((category) => ({
    category,
    difficultyCount: Object.keys(wordCategories[category] || {}).length,
    wordCount: Object.values(wordCategories[category] || {}).reduce((total, items) => total + items.length, 0)
  }));

  return {
    categoryCount: activeCategories.length,
    totalWordCount: words.length,
    categories: stats
  };
}

export function pickBalancedWord(options = {}) {
  const excludedWords = new Set((options.excludedWords || []).map((word) => String(word)));
  const availableCategories = activeCategories.filter((category) =>
    getCategoryEntries(category).some((entry) => !excludedWords.has(entry.word))
  );
  const categoryPool = availableCategories.length > 0 ? availableCategories : activeCategories;
  const category = categoryPool[Math.floor(Math.random() * categoryPool.length)];
  const availableEntries = getCategoryEntries(category).filter((entry) => !excludedWords.has(entry.word));
  const candidateEntries = availableEntries.length > 0 ? availableEntries : getCategoryEntries(category);

  if (!candidateEntries.length) {
    return null;
  }

  return candidateEntries[Math.floor(Math.random() * candidateEntries.length)];
}

