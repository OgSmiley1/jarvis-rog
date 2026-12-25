import type { InstalledApp, Lang } from '@/lib/device/phoneSpeech';

/**
 * Muse, through the owner's own Meta AI app. Meta's developer API is paid, so
 * JARVIS hands the question to the installed app instead: free, and the owner
 * sees and sends it there. The answer comes back when the owner copies it.
 */
const EXACT = ['meta ai', 'muse', 'meta muse', 'muse spark'];

/** Matched by its name on this phone, so "MuseScore" is never mistaken for it. */
export function findMuse(apps: InstalledApp[]): InstalledApp | null {
  const label = (app: InstalledApp) => app.label.trim().toLowerCase();
  const isMeta = (app: InstalledApp) => /^com\.(facebook|meta)\./.test(app.package);
  return (
    apps.find((app) => isMeta(app) && EXACT.includes(label(app))) ??
    apps.find((app) => isMeta(app) && /\bmuse\b|^meta ai\b/.test(label(app))) ??
    apps.find((app) => EXACT.includes(label(app))) ??
    null
  );
}

export type MuseRequest = { kind: 'ask'; question: string } | { kind: 'read' };

const NAME = '(?:meta\\s+(?:ai|muse)|muse|muze)';
const NAME_AR = '(?:ميوز|ميتا(?:\\s+(?:اي\\s+اي|ميوز))?)';
const READ = new RegExp(`^(?:what\\s+did\\s+${NAME}\\s+say|read\\s+(?:me\\s+)?(?:what\\s+)?${NAME}(?:['’]?s)?(?:\\s+(?:said|answer|reply|response))?)$`, 'i');
const READ_AR = new RegExp(`^(?:(?:ماذا|شو|وش|ايش|إيش)\\s+قال\\s+${NAME_AR}|(?:اقرأ|اقرا)\\s+(?:لي\\s+)?(?:(?:رد|جواب|إجابة|اجابة)\\s+)?${NAME_AR})$`, 'u');
const ASK = new RegExp(`^(?:ask|tell)\\s+${NAME}\\b[\\s,:]*(?:(?:to|about)\\s+)?(.+)$`, 'iu');
const ASK_AR = new RegExp(`^(?:اسأل|اسال|إسأل|قل\\s+ل)\\s*${NAME_AR}[\\s،,:]+(?:عن\\s+)?(.+)$`, 'u');

export function parseMuseRequest(text: string): MuseRequest | null {
  if (READ.test(text) || READ_AR.test(text)) return { kind: 'read' };
  const question = (text.match(ASK) ?? text.match(ASK_AR))?.[1]?.trim();
  return question ? { kind: 'ask', question } : null;
}

export function askedMuseSpeech(result: 'shared' | 'opened', lang: Lang): string {
  if (lang === 'ar') {
    return result === 'shared'
      ? 'سلّمت سؤالك إلى ميوز. إن لم يظهر، الصقه فهو منسوخ. انسخ الجواب وارجع وقل: اقرأ رد ميوز.'
      : 'فتحت ميوز وسؤالك منسوخ. الصقه وأرسله، ثم انسخ الجواب وارجع وقل: اقرأ رد ميوز.';
  }
  return result === 'shared'
    ? "I handed your question to Muse. If it isn't in the box, paste it; it's copied. Copy the answer, come back and say: read Muse."
    : 'Muse is open and your question is copied. Paste it and send, copy the answer, then come back and say: read Muse.';
}

/** What to say for "read Muse": the copied text, unless it is still the question. */
export function museAnswerSpeech(copied: string | null, question: string | null, lang: Lang): string {
  const answer = copied?.trim();
  if (!answer || answer === question?.trim()) {
    return lang === 'ar' ? 'لم أجد جوابًا منسوخًا. انسخ جواب ميوز أولاً.' : "I don't see a copied answer. Copy Muse's answer first.";
  }
  return answer.slice(0, 4_000);
}
