import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/components/theme';

/**
 * The words around the Core: a greeting when the app opens, then what JARVIS
 * is doing, what you said, what it answered, and the action it took.
 *
 * Read-only on purpose: `pointerEvents="none"`, so every tap, long-press and
 * swipe still lands on the Core underneath. There are no tabs, buttons or
 * panels here — it is text that fades in and out around the same Core.
 */
export interface ConversationOverlayProps {
  /** One word for what JARVIS is doing now (LISTENING, THINKING, SPEAKING…). */
  status: string;
  /** The opening greeting; shown while `greetingVisible`. */
  greeting: string;
  greetingVisible: boolean;
  /** What you said, as heard or typed. */
  heard?: string;
  /** What JARVIS answered (already clipped for the screen). */
  reply?: string;
  /** The action taken, e.g. "Opened map search". */
  action?: string;
  /** Where the answer came from, e.g. "Via Groq". */
  source?: string;
  /** How long until the first word, e.g. "1.1 s to first word". */
  speed?: string;
  arabic: boolean;
}

export function ConversationOverlay(props: ConversationOverlayProps) {
  const { status, greeting, greetingVisible, heard, reply, action, source, speed, arabic } = props;
  const greetOpacity = useRef(new Animated.Value(0)).current;
  const talkOpacity = useRef(new Animated.Value(0)).current;
  const hasTalk = Boolean(heard || reply || action);

  useEffect(() => {
    Animated.timing(greetOpacity, { toValue: greetingVisible ? 1 : 0, duration: greetingVisible ? 900 : 1400, useNativeDriver: true }).start();
  }, [greetingVisible, greetOpacity]);

  useEffect(() => {
    Animated.timing(talkOpacity, { toValue: hasTalk ? 1 : 0, duration: 350, useNativeDriver: true }).start();
  }, [hasTalk, talkOpacity]);

  const align = arabic ? 'right' : 'left';
  return (
    <View pointerEvents="none" style={styles.fill}>
      <View style={styles.top}>
        <Animated.Text style={[styles.greeting, { opacity: greetOpacity }]}>{greeting}</Animated.Text>
        <Text style={styles.status}>{status}</Text>
      </View>

      <Animated.View style={[styles.bottom, { opacity: talkOpacity }]}>
        {heard ? (
          <Text style={[styles.heard, { textAlign: align }]} numberOfLines={2}>
            {heard}
          </Text>
        ) : null}
        {reply ? (
          <Text style={[styles.reply, { textAlign: align }]} numberOfLines={5}>
            {reply}
          </Text>
        ) : null}
        {action || source || speed ? (
          <View style={styles.chips}>
            {action ? <Text style={styles.chip}>{action}</Text> : null}
            {source ? <Text style={[styles.chip, styles.chipMuted]}>{source}</Text> : null}
            {speed ? <Text style={[styles.chip, styles.chipMuted]}>{speed}</Text> : null}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFillObject, justifyContent: 'space-between' },
  top: { alignItems: 'center', paddingTop: 64, gap: 6 },
  greeting: { color: colors.text, fontSize: 24, fontWeight: '300', letterSpacing: 0.6, textAlign: 'center' },
  status: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 3, textAlign: 'center' },
  bottom: { paddingHorizontal: 26, paddingBottom: 34, gap: 10 },
  heard: { color: colors.muted, fontSize: 15, fontStyle: 'italic' },
  reply: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '300' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  chip: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    borderWidth: 1,
    borderColor: '#17485A',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  chipMuted: { color: colors.muted, borderColor: colors.border },
});
