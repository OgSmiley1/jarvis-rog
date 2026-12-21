import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '@/components/theme';
import { useJarvis } from '@/context/JarvisContext';
import { detectProviderFromKey } from '@/lib/hud/jarvisStrip';
import { buildMessages } from '@/lib/inference/promptBuilder';
import { askCloud, providerById, targetName, type FetchLike } from '@/lib/online/cloudBrain';
import { readCloudKeys } from '@/lib/online/cloudKeys';
import { errorMessage, humanizeError } from '@/lib/utils/errors';

/**
 * One step to a smart brain: paste a free key, tap Activate. The key goes to
 * the Android keystore, cloud-first turns on (the phone still answers if the
 * cloud fails), and a real round trip proves it before the card disappears.
 */
export function BrainSetupCard({ arabic, onLater }: { arabic: boolean; onLater: () => void }) {
  const jarvis = useJarvis();
  const [key, setKey] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string>();

  async function activate() {
    const provider = detectProviderFromKey(key);
    if (!provider) {
      setMessage(
        arabic
          ? 'لم أتعرّف على المفتاح. انسخ مفتاح Groq المجاني كاملاً (يبدأ بـ gsk_).'
          : 'I don’t recognise that key. Copy the whole free Groq key (it starts with gsk_).',
      );
      return;
    }
    if (providerById(provider).trainsOnPrompts && !jarvis.settings.cloudAllowTraining) {
      setMessage(
        arabic
          ? 'مفتاح Gemini المجاني قد يُستخدم في التدريب. استخدم مفتاح Groq، أو فعّله من الإعدادات.'
          : 'Gemini’s free tier may train on what you send. Use a Groq key, or enable Gemini in Settings.',
      );
      return;
    }
    setWorking(true);
    setMessage(arabic ? 'جارٍ الاتصال…' : 'Connecting…');
    try {
      await jarvis.saveCloudKey(provider, key);
      await jarvis.updateSettings({ cloudFallbackEnabled: true, cloudFirst: true });
      const answer = await askCloud({
        messages: buildMessages({
          mode: 'fast',
          language: jarvis.settings.language,
          userMessage: 'Reply with exactly: Online, Sir.',
          spoken: true,
        }),
        mode: 'fast',
        keys: await readCloudKeys(),
        models: jarvis.settings.cloudModels,
        allowTraining: jarvis.settings.cloudAllowTraining,
        fetchImpl: fetch as unknown as FetchLike,
      });
      setKey('');
      setMessage(arabic ? `متصل عبر ${targetName(answer.provider, true)}.` : `Connected through ${targetName(answer.provider)}.`);
    } catch (error) {
      setMessage(humanizeError(errorMessage(error)));
    } finally {
      setWorking(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{arabic ? 'امنح JARVIS عقلاً أذكى — مجاناً' : 'Give JARVIS a smarter brain — free'}</Text>
      <Text style={styles.body}>
        {arabic
          ? 'مفتاح Groq المجاني، بلا بطاقة. يعمل Llama 3.3 70B بسرعة، والهاتف يجيب إن انقطع الإنترنت.'
          : 'A free Groq key, no card. Llama 3.3 70B answers fast, and the phone still answers if the internet drops.'}
      </Text>
      <Pressable accessibilityRole="button" onPress={() => void Linking.openURL(providerById('groq').keyUrl)} style={styles.link}>
        <Text style={styles.linkText}>{arabic ? '١) احصل على المفتاح المجاني' : '1) Get the free key'}</Text>
      </Pressable>
      <TextInput
        value={key}
        onChangeText={setKey}
        placeholder={arabic ? '٢) الصق المفتاح هنا' : '2) Paste it here'}
        placeholderTextColor={colors.muted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          disabled={working || !key.trim()}
          onPress={() => void activate()}
          style={[styles.go, (working || !key.trim()) && styles.disabled]}
        >
          <Text style={styles.goText}>{working ? (arabic ? 'جارٍ…' : 'Working…') : arabic ? '٣) فعّل' : '3) Activate'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onLater} style={styles.later}>
          <Text style={styles.laterText}>{arabic ? 'لاحقاً' : 'Later'}</Text>
        </Pressable>
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 18,
    marginBottom: 28,
    padding: 16,
    gap: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#17485A',
    backgroundColor: 'rgba(7,33,43,0.94)',
  },
  title: { color: colors.accent, fontSize: 16, fontWeight: '800', letterSpacing: 0.4 },
  body: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  link: { paddingVertical: 4 },
  linkText: { color: colors.text, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    color: colors.text,
    backgroundColor: colors.panel,
  },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  go: { flex: 1, borderRadius: 12, backgroundColor: colors.accent, paddingVertical: 12, alignItems: 'center' },
  goText: { color: '#03161C', fontSize: 15, fontWeight: '900' },
  disabled: { opacity: 0.4 },
  later: { paddingVertical: 12, paddingHorizontal: 14 },
  laterText: { color: colors.muted, fontSize: 14 },
  message: { color: colors.text, fontSize: 13, lineHeight: 19 },
});
