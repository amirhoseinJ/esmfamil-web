import { normalizePersianText } from '../shared/game.js';

const ROOM_ADJECTIVES = [
  'amber', 'brisk', 'calm', 'daring', 'fancy', 'gentle', 'golden', 'hidden', 'jolly', 'kind',
  'lively', 'misty', 'mellow', 'noble', 'polite', 'rapid', 'silver', 'sunny', 'tidy', 'vivid',
  'wild', 'young', 'zesty', 'royal', 'blue', 'quiet', 'spark', 'sweet', 'dreamy', 'pearl',
];

const ROOM_NOUNS = [
  'butter', 'smoke', 'river', 'garden', 'lantern', 'thunder', 'forest', 'orbit', 'meadow', 'harbor',
  'shadow', 'breeze', 'ember', 'planet', 'feather', 'copper', 'marble', 'comet', 'crystal', 'sunrise',
  'valley', 'violet', 'canyon', 'echo', 'saffron', 'lotus', 'almond', 'wave', 'signal', 'voyage',
];

const DISPLAY_NOUNS = [
  'ماه', 'باران', 'صبا', 'دریا', 'ابر', 'ستاره', 'لاله', 'نیلو', 'نقره', 'سپهر',
  'آوا', 'موج', 'نگین', 'یاس', 'شبنم', 'خورشید', 'سایه', 'شکوفه', 'رویا', 'آذر',
];

const DISPLAY_ADJECTIVES = [
  'آرام', 'تابان', 'خندان', 'تیز', 'دلنشین', 'روشن', 'مخملی', 'طلایی', 'شاد', 'صبور',
  'جسور', 'خوش‌ذوق', 'پرنور', 'نازنین', 'براق', 'مهربان', 'چابک', 'دلگرم', 'دقیق', 'لطیف',
];

const AI_NAMES = ['هوشیار', 'رایان', 'هوشمند', 'سپهرک', 'یارک'];

function randomFrom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

export function generateRoomCode(existingCodes = new Set()) {
  let attempt = 0;
  while (attempt < 1000) {
    const code = `${randomFrom(ROOM_ADJECTIVES)}-${randomFrom(ROOM_NOUNS)}-${randomFrom(ROOM_NOUNS)}`;
    if (!existingCodes.has(code)) return code;
    attempt += 1;
  }
  return `room-${Date.now().toString(36)}`;
}

export function generateDisplayName(existingNames = []) {
  const normalizedExisting = new Set(existingNames.map((item) => normalizePersianText(item)));
  let attempt = 0;
  while (attempt < 120) {
    const candidate = `${randomFrom(DISPLAY_NOUNS)} ${randomFrom(DISPLAY_ADJECTIVES)}`;
    if (!normalizedExisting.has(normalizePersianText(candidate))) return candidate;
    attempt += 1;
  }
  return `بازیکن ${Math.floor(Math.random() * 999) + 1}`;
}

export function generateAiName(existingNames = []) {
  const normalizedExisting = new Set(existingNames.map((item) => normalizePersianText(item)));
  let attempt = 0;
  while (attempt < 60) {
    const candidate = `${randomFrom(AI_NAMES)} ${randomFrom(DISPLAY_NOUNS)}`;
    if (!normalizedExisting.has(normalizePersianText(candidate))) return candidate;
    attempt += 1;
  }
  return 'هوش مصنوعی';
}
