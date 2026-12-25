import { describe, expect, it } from 'vitest';
import { conversationEndReply, followUpWindowMs, isConversationEnd } from '@/lib/voice/conversationMode';

describe('conversation mode', () => {
  it('keeps the mic open much longer in conversation mode', () => {
    expect(followUpWindowMs(true)).toBeGreaterThan(followUpWindowMs(false) * 2);
  });
  it('a short goodbye ends the chat, in English and Arabic', () => {
    for (const text of ["That's all.", 'Thanks, Jarvis!', 'good night', 'Stand down', 'كفاية', 'مع السلامة', 'شكراً يا جارفس'.replace('شكراً', 'شكرا')]) {
      expect(isConversationEnd(text), text).toBe(true);
    }
  });
  it('a long sentence that merely contains those words never ends it', () => {
    expect(isConversationEnd("that's all I know about the weather in Dubai, so what should I wear tomorrow")).toBe(false);
    expect(isConversationEnd('what is the weather tomorrow')).toBe(false);
    expect(isConversationEnd('')).toBe(false);
  });
  it('answers in the language of the chat', () => {
    expect(conversationEndReply('en')).toBe('Very good, Sir.');
    expect(conversationEndReply('ar')).toContain('سيدي');
  });
});
