/**
 * What the main screen says around the Core: the opening greeting, the one
 * action line, and a clipped copy of the latest exchange. Pure, so the wording
 * is tested rather than trusted to a component.
 */

type Lang = 'en' | 'ar';

/** "Good evening, Sir." — the greeting shown for a few seconds when the app opens. */
export function openingGreeting(hour: number, lang: Lang): string {
  const part = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 23 ? 'evening' : 'night';
  if (lang === 'ar') return part === 'morning' ? 'صباح الخير يا سيدي' : part === 'night' ? 'أهلاً بك يا سيدي' : 'مساء الخير يا سيدي';
  return part === 'night' ? 'Welcome back, Sir.' : `Good ${part}, Sir.`;
}

/** What a tool run is called on screen: "Opened map search". Honest about screens that only open. */
export function actionLine(tool: string, outcome: 'opens-screen' | 'reads' | 'acts', lang: Lang): string {
  const name = tool.split('.').pop()?.replace(/^(open_|get_|read_|set_|start_|stop_)/, '').replace(/_/g, ' ') ?? tool;
  if (lang === 'ar') return outcome === 'opens-screen' ? `فتحتُ: ${name}` : outcome === 'reads' ? `راجعتُ: ${name}` : `نفّذتُ: ${name}`;
  return outcome === 'opens-screen' ? `Opened ${name}` : outcome === 'reads' ? `Checked ${name}` : `Done: ${name}`;
}

/** Keep the tail of a long answer: the screen is a glance, History holds the rest. */
export function clipForScreen(text: string, max = 260): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(clean.length - max);
  const space = cut.indexOf(' ');
  return `…${space > 0 && space < 24 ? cut.slice(space + 1) : cut}`;
}

/**
 * Which free provider a pasted key belongs to, by its published prefix. The
 * owner should never have to say; an unrecognised key is reported, not guessed.
 */
export function detectProviderFromKey(key: string): 'groq' | 'cerebras' | 'gemini' | null {
  const clean = key.trim();
  if (/^gsk_[A-Za-z0-9]{20,}$/.test(clean)) return 'groq';
  if (/^csk-[A-Za-z0-9]{20,}$/.test(clean)) return 'cerebras';
  if (/^AIza[0-9A-Za-z_-]{30,}$/.test(clean)) return 'gemini';
  return null;
}

/** "1.1 s to first word": the speed meter, so tuning uses real numbers, not guesses. */
export function formatFirstWord(ms: number, lang: Lang): string {
  const seconds = (Math.max(0, ms) / 1000).toFixed(1);
  return lang === 'ar' ? `${seconds} ث حتى أول كلمة` : `${seconds} s to first word`;
}
