// Local, offline bilingual (Arabic + English) keyword heuristics for smart
// caption templates. No network or model is involved: it is a deterministic
// scorer based on stopword lists, word length, digits, ALL-CAPS, hashtags and
// emphasis punctuation.

const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const TOKEN_EDGE_PUNCT = /[^A-Za-z0-9\u0600-\u06FF]+/g;
const HAS_LETTER = /[A-Za-z\u0600-\u06FF]/;
const HAS_DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
const EMPHASIS_PUNCT = /[!?%$#@&*+…]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

const AR_STOPWORDS = new Set([
  "من", "في", "على", "الى", "عن", "ان", "انه", "انها", "انهم", "اننا",
  "هذا", "هذه", "هؤلاء", "ذلك", "تلك", "التي", "الذي", "الذين", "اللذين",
  "ما", "لا", "لم", "لن", "قد", "لقد", "كان", "كانت", "كانوا", "يكون", "تكون",
  "هو", "هي", "هم", "هن", "نحن", "انا", "انت", "انتم", "انتن",
  "و", "او", "ثم", "بل", "لكن", "ولكن", "مع", "عند", "بين", "حتى", "اذا", "إذا",
  "كل", "بعض", "غير", "سوف", "كما", "بعد", "قبل", "فوق", "تحت", "هنا", "هناك",
  "يا", "فيه", "فيها", "فيهم", "به", "بها", "بهم", "له", "لها", "لهم", "لي", "لك",
  "الا", "الان", "اي", "ايه", "كيف", "متى", "اين", "لماذا", "ماذا", "هل",
  "نعم", "كلا", "ايضا", "فقط", "جدا", "اكثر", "اقل", "مثل", "حول", "خلال", "ضد", "نحو",
  "انه", "انك", "لان", "لكي", "كي", "عبر", "دون", "سوى", "ذات", "ذو", "ذي",
]);

const EN_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "then", "than", "that", "this",
  "these", "those", "is", "are", "was", "were", "be", "been", "being", "am",
  "do", "does", "did", "done", "have", "has", "had", "i", "you", "he", "she",
  "it", "we", "they", "me", "him", "her", "us", "them", "my", "your", "his",
  "its", "our", "their", "of", "in", "on", "at", "to", "for", "from", "by",
  "with", "as", "about", "into", "over", "after", "before", "up", "down", "out",
  "off", "so", "no", "not", "just", "very", "really", "can", "will", "would",
  "should", "could", "may", "might", "must", "there", "here", "when", "where",
  "why", "how", "what", "who", "whom", "which", "all", "any", "both", "each",
  "few", "more", "most", "other", "some", "such", "only", "own", "same", "too",
  "also", "get", "got", "make", "made", "like", "dont", "cant", "wont", "im",
  "ive", "id", "ill", "youre", "its", "thats", "isnt", "arent", "wasnt", "were",
  "hasnt", "havent", "hadnt", "doesnt", "didnt", "because", "while", "though",
  "although", "yet", "still", "even", "ever", "never", "always", "one", "two",
  "about", "again", "against", "between", "through", "during", "without", "within",
  "upon", "onto", "per", "via", "etc", "etc.", "lets", "let", "gonna", "wanna",
]);

/** Strips diacritics/punctuation and applies light Arabic normalization. */
export function normalizeCaptionToken(raw: string): string {
  return String(raw ?? "")
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ى]/g, "ي")
    .replace(/[ة]/g, "ه")
    .replace(/[ؤ]/g, "و")
    .replace(/[ئ]/g, "ي")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(TOKEN_EDGE_PUNCT, "");
}

function isStopword(clean: string): boolean {
  if (!clean) return true;
  if (AR_STOPWORDS.has(clean) || EN_STOPWORDS.has(clean)) return true;
  // Arabic proclitics: و + word, ف + word, ب + word, ل + word (e.g. "ومن", "فيها").
  if (clean.length >= 3) {
    const first = clean[0];
    if (
      (first === "و" || first === "ف" || first === "ب" || first === "ل" || first === "ك") &&
      (AR_STOPWORDS.has(clean.slice(1)) || EN_STOPWORDS.has(clean.slice(1)))
    ) {
      return true;
    }
  }
  return false;
}

function letterCount(text: string): number {
  const m = text.match(/[a-z\u0600-\u06FF]/g);
  return m ? m.length : 0;
}

function scoreToken(raw: string): number {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return 0;

  const clean = normalizeCaptionToken(trimmed);
  const letters = letterCount(clean);
  const hasDigit = HAS_DIGIT.test(trimmed);
  const hasLetters = HAS_LETTER.test(trimmed);
  const isHashtagOrMention = /^[#@]/.test(trimmed);

  // Pure emoji/symbol token: keep it neutral instead of guessing importance.
  if (!hasLetters && !hasDigit && !isHashtagOrMention) return 0;

  const stop = isStopword(clean) && !hasDigit && !isHashtagOrMention;
  let score = 0;

  if (stop) {
    score -= 100;
  } else {
    score += 0.7;
    if (letters >= 4) score += 0.7;
    if (letters >= 6) score += 0.8;
    if (letters >= 8) score += 0.4;
  }

  if (hasDigit) score += 2.2;
  if (isHashtagOrMention) score += 2.2;
  if (EMPHASIS_PUNCT.test(trimmed)) score += 0.9;

  // ALL-CAPS Latin words (at least 3 letters) read as emphatic in captions.
  const latinOnly = clean.replace(/[^a-z]/g, "");
  if (latinOnly.length >= 3 && !/[a-z]/.test(trimmed.replace(/[^A-Za-z]/g, ""))) {
    score += 1.5;
  }

  // A single-letter Arabic/Latin token is rarely a keyword unless it carries a digit.
  if (letters === 1 && !hasDigit) score = Math.min(score, 0.5);

  return score;
}

const KEYWORD_CACHE = new Map<string, boolean[]>();
const KEYWORD_CACHE_LIMIT = 128;

/**
 * Returns a boolean flag per word indicating whether it should be treated as an
 * important keyword. Deterministic for the same word list.
 */
export function analyzeCaptionKeywords(words: string[]): boolean[] {
  const safeWords = Array.isArray(words) ? words : [];
  if (safeWords.length === 0) return [];

  const cacheKey = safeWords.join("\u0001");
  const cached = KEYWORD_CACHE.get(cacheKey);
  if (cached && cached.length === safeWords.length) return cached;

  const scores = safeWords.map(scoreToken);
  const minScore = 1.3;
  const maxKeywords = Math.max(1, Math.min(4, Math.ceil(safeWords.length * 0.45)));

  const candidates: Array<{ index: number; score: number }> = [];
  scores.forEach((score, index) => {
    if (score >= minScore) candidates.push({ index, score });
  });

  // Rank by score, tie-break by earlier position, then cap the number of
  // highlighted words so a sentence does not become a rainbow.
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen = new Set(candidates.slice(0, maxKeywords).map((c) => c.index));

  // Fallback: if nothing crossed the threshold, highlight the longest content
  // word (length >= 3 letters) so smart templates still show emphasis.
  if (chosen.size === 0) {
    let bestIndex = -1;
    let bestLength = 0;
    safeWords.forEach((word, index) => {
      const clean = normalizeCaptionToken(word);
      if (isStopword(clean) && !HAS_DIGIT.test(word)) return;
      const len = letterCount(clean);
      if (len > bestLength && len >= 3) {
        bestLength = len;
        bestIndex = index;
      }
    });
    if (bestIndex >= 0) chosen.add(bestIndex);
  }

  const result = safeWords.map((_, index) => chosen.has(index));
  if (KEYWORD_CACHE.size >= KEYWORD_CACHE_LIMIT) {
    const firstKey = KEYWORD_CACHE.keys().next().value;
    if (firstKey !== undefined) KEYWORD_CACHE.delete(firstKey);
  }
  KEYWORD_CACHE.set(cacheKey, result);
  return result;
}

/** Clears the small memo cache (used by tests). */
export function resetCaptionKeywordCache(): void {
  KEYWORD_CACHE.clear();
}
