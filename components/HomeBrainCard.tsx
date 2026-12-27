import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { AppText, Button, Card, Row } from '@/components/Ui';
import { colors } from '@/components/theme';
import { useJarvis } from '@/context/JarvisContext';
import { buildMessages } from '@/lib/inference/promptBuilder';
import { askCloud, type FetchLike } from '@/lib/online/cloudBrain';
import { parseHomeBrainUrl } from '@/lib/online/homeBrain';
import { errorMessage, humanizeError } from '@/lib/utils/errors';

/**
 * The home brain: a model running on a computer you own, reached over
 * Tailscale or your home network. Free, private, and fast on a GPU. Only
 * private addresses are accepted, so a typo can never send your voice to a
 * server you do not run.
 */
export function HomeBrainCard() {
  const jarvis = useJarvis();
  const [url, setUrl] = useState(jarvis.settings.homeBrainUrl ?? '');
  const [model, setModel] = useState(jarvis.settings.homeBrainModel ?? '');
  const [message, setMessage] = useState<string>();
  const [working, setWorking] = useState(false);

  async function connect() {
    const address = parseHomeBrainUrl(url);
    if (!address.ok) {
      setMessage(address.reason);
      return;
    }
    setWorking(true);
    setMessage('Connecting…');
    try {
      const chosen = model.trim() || 'llama3.2';
      const answer = await askCloud({
        messages: buildMessages({ mode: 'fast', language: jarvis.settings.language, userMessage: 'Reply with exactly: Home brain online, Sir.', spoken: true }),
        mode: 'fast',
        keys: {},
        home: { endpoint: address.endpoint, model: chosen },
        fetchImpl: fetch as unknown as FetchLike,
        timeoutMs: 20_000,
      });
      await jarvis.updateSettings({
        homeBrainUrl: url.trim(),
        homeBrainModel: chosen,
        cloudFallbackEnabled: true,
        cloudFirst: true,
      });
      setMessage(`Connected: “${answer.text}” (${answer.attempts[0]?.ms ?? 0} ms)`);
    } catch (error) {
      setMessage(`Could not reach it. ${humanizeError(errorMessage(error))} Check Tailscale is on, the address and port, and that the model name exists on that computer.`);
    } finally {
      setWorking(false);
    }
  }

  async function disconnect() {
    await jarvis.updateSettings({ homeBrainUrl: undefined, homeBrainModel: undefined });
    setUrl('');
    setModel('');
    setMessage('Home brain removed.');
  }

  return (
    <Card title="Home brain (your own computer)">
      <AppText muted>
        Free and private. Run a model on a computer you own (Ollama or LM Studio), turn on Tailscale on both, and enter its
        address here. JARVIS tries it first, then the free cloud, then the phone. Only Tailscale (100.x or .ts.net) and
        home-network addresses are accepted.
      </AppText>
      <AppText muted>
        Status: {jarvis.settings.homeBrainUrl ? `set · ${jarvis.settings.homeBrainUrl} · ${jarvis.settings.homeBrainModel ?? 'llama3.2'}` : 'not set'}
      </AppText>
      <TextInput
        value={url}
        onChangeText={setUrl}
        placeholder="100.101.102.103:11434"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={styles.input}
      />
      <TextInput
        value={model}
        onChangeText={setModel}
        placeholder="Model name on that computer, e.g. llama3.2 or qwen3:8b"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <Row>
        <Button title={working ? 'Testing…' : 'Connect and test'} disabled={working || !url.trim()} onPress={() => void connect()} />
        {jarvis.settings.homeBrainUrl ? <Button title="Remove" danger onPress={() => void disconnect()} /> : null}
      </Row>
      {message ? <AppText>{message}</AppText> : <View />}
    </Card>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    color: colors.text,
    backgroundColor: colors.panel,
  },
});
