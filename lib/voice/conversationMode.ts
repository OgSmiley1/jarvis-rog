/**
 * Conversation mode: after JARVIS speaks, the microphone stays open for a long
 * follow-up window with no wake word, and a closing phrase ends it. Pure.
 */

export const FOLLOW_UP_SHORT_MS = 8_000;
export const FOLLOW_UP_CONVERSATION_MS = 25_000;

export function followUpWindowMs(conversationMode: boolean): number {
  return conversationMode ? FOLLOW_UP_CONVERSATION_MS : FOLLOW_UP_SHORT_MS;
}

const END_PHRASES = [
  "that's all", 'that is all', 'that will be all', "that'll be all", 'thanks jarvis', 'thank you jarvis',
  'goodbye', 'good night', 'stand down', 'we are done', "we're done", 'stop listening',
  'كفاية', 'خلاص', 'شكرا جارفس', 'شكرا يا جارفس', 'مع السلامة', 'تصبح على خير', 'انتهينا',
];

const normalise = (text: string) =>
  text.toLowerCase().replace(/[\p{P}\p{S}]/gu, ' ').replace(/[\u064b-\u065f]/g, '').replace(/\s+/g, ' ').trim();

/**
 * True when the whole utterance is a short goodbye. Long sentences that merely
 * contain such words ("that's all I know about it, so what next?") never end a chat.
 */
export function isConversationEnd(text: string): boolean {
  const spoken = normalise(text);
  if (!spoken || spoken.split(' ').length > 6) return false;
  return END_PHRASES.some((phrase) => spoken.includes(normalise(phrase)));
}

export function conversationEndReply(lang: 'en' | 'ar'): string {
  return lang === 'ar' ? 'حاضر يا سيدي.' : 'Very good, Sir.';
}
