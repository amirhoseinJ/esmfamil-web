export const CATEGORIES = [
  { key: 'firstName', label: 'اسم' },
  { key: 'lastName', label: 'فامیل' },
  { key: 'city', label: 'شهر' },
  { key: 'country', label: 'کشور' },
  { key: 'animal', label: 'حیوان' },
  { key: 'object', label: 'اشیا' },
  { key: 'fruit', label: 'میوه' },
  { key: 'job', label: 'شغل' },
  { key: 'bodyPart', label: 'اعضای بدن' },
  { key: 'flower', label: 'گل' },
];

export const CATEGORY_BY_KEY = Object.fromEntries(CATEGORIES.map((item) => [item.key, item]));

export const DEFAULT_SETTINGS = {
  roundsCount: 5,
  roundDurationSec: 90,
  manualLetterChoice: true,
  chatEnabled: true,
  aiMode: true,
  soundEnabled: true,
  maxPlayers: 4,
};

export const MIN_ROUNDS = 3;
export const MAX_ROUNDS = 8;
export const ROUND_OPTIONS = [3, 4, 5, 6, 7, 8];
export const ROUND_DURATION_OPTIONS = [45, 60, 90, 120];
export const MAX_PLAYERS_OPTIONS = [1, 2, 3, 4];
export const MAX_CHAT_MESSAGES = 120;
export const MAX_CHAT_LENGTH = 220;
export const MAX_NAME_LENGTH = 24;
export const LETTER_POOL = [
  'ا', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ', 'ح',
  'خ', 'د', 'ذ', 'ر', 'ز', 'ژ', 'س', 'ش',
  'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق',
  'ک', 'گ', 'ل', 'م', 'ن', 'و', 'ه', 'ی',
];
export const STORAGE_PREFIX = 'esmfamil';

export const COMMON_EMOJIS = [
  '😀', '😎', '🥳', '🔥', '💫', '👏', '😍', '🤝', '😅', '😮',
  '🤔', '🎉', '🎯', '⏱️', '💡', '🌟', '❤️', '💙', '🧠', '✌️',
  '🙌', '🚀', '🍉', '🌷', '🐯', '🦋', '🎲', '✨', '😄', '🤩',
];

export const COLOR_PALETTE = [
  'cyan',
  'purple',
  'amber',
  'emerald',
  'rose',
  'indigo',
];

export const STATUS_LABELS = {
  valid: 'معتبر',
  duplicate: 'مشترک',
  invalid: 'نامعتبر',
  empty: 'خالی',
};

export const STATUS_POINTS = {
  valid: 10,
  duplicate: 5,
  invalid: 0,
  empty: 0,
};

export function createEmptyAnswers() {
  return CATEGORIES.reduce((acc, category) => {
    acc[category.key] = '';
    return acc;
  }, {});
}

const ARABIC_TO_PERSIAN_MAP = {
  'ك': 'ک',
  'ي': 'ی',
  'ى': 'ی',
  'ة': 'ه',
  'ؤ': 'و',
  'أ': 'ا',
  'إ': 'ا',
  'آ': 'ا',
  'ۀ': 'ه',
  'ئ': 'ی',
  '‌': ' ',
  'ـ': '',
};

const DIACRITICS_REGEX = /[\u064B-\u065F\u0670]/g;
const PUNCTUATION_REGEX = /["'«»،؛,.!؟?()\[\]{}:]/g;

export function normalizePersianText(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';

  return Array.from(trimmed)
    .map((char) => ARABIC_TO_PERSIAN_MAP[char] ?? char)
    .join('')
    .replace(DIACRITICS_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLetter(letter) {
  return normalizePersianText(letter).charAt(0) || '';
}

export function startsWithLetter(value, letter) {
  const normalized = normalizePersianText(value);
  if (!normalized) return false;
  return normalizeLetter(normalized.charAt(0)) === normalizeLetter(letter);
}

export function pickAvatarLetter(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '؟';
  const normalized = normalizePersianText(trimmed);
  return normalized.charAt(0) || trimmed.charAt(0) || '؟';
}

const faFormatter = new Intl.NumberFormat('fa-IR');

export function toFaDigits(value) {
  if (typeof value === 'number') return faFormatter.format(value);
  return String(value).replace(/\d/g, (digit) => faFormatter.format(Number(digit)));
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function extractRoomCode(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';

  try {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const url = new URL(raw);
      return (url.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '').trim();
    }
  } catch {
    // ignore malformed URL and continue
  }

  const withoutSlashes = raw.replace(/^\/+|\/+$/g, '');
  if (withoutSlashes.includes('/')) {
    return withoutSlashes.split('/').filter(Boolean).pop() || '';
  }

  return withoutSlashes;
}

export function formatSecondsLabel(seconds) {
  if (seconds <= 0) return 'وقت تمام شد';
  return `${toFaDigits(seconds)} ثانیه مونده...`;
}

export function findCategoryLabel(key) {
  return CATEGORY_BY_KEY[key]?.label ?? key;
}

export function scoreLabel(score) {
  return `${toFaDigits(score)} امتیاز`;
}

export function parseBoolean(value, fallback = false) {
  if (value === true || value === 'true' || value === '1' || value === 1) return true;
  if (value === false || value === 'false' || value === '0' || value === 0) return false;
  return fallback;
}

export function countFilled(values) {
  return CATEGORIES.reduce((count, category) => count + (normalizePersianText(values?.[category.key] || '') ? 1 : 0), 0);
}

export function orderedPlayers(players) {
  return [...players].sort((left, right) => left.joinedAt - right.joinedAt);
}
