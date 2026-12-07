import { Redirect } from 'expo-router';
import { useState } from 'react';

import { readDevDefaults } from '@/core/config/devDefaults';
import { useAuth } from '@/core/services';
import { BerryText, Button, Screen, TextField } from '@/design/components';
import { t } from '@/i18n';
import { AuthPane, Gap } from './authPane';

/**
 * Screen 1 of the inventory: point the client at a server (`DESIGN.md` §4, §5.1).
 *
 * A word, one field and one action. No subtitle, no explainer, no welcome: the connect copy
 * budget is R1/R5, and the failure line underneath is the only sentence the screen may show.
 *
 * The screen never navigates by itself. It calls `connect` and lets `Redirect` follow the auth
 * phase, so there is exactly one description of "where is the user" — the store.
 */
export function ConnectScreen() {
  const phase = useAuth((state) => state.phase);
  const server = useAuth((state) => state.server);
  const busy = useAuth((state) => state.busy);
  const failure = useAuth((state) => state.failure);
  const connect = useAuth((state) => state.connect);
  // A dev build arrives with the address from `.env` already written and, once the effect in the
  // root layout has run, already probed (`readDevDefaults` explains why that exists).
  const [address, setAddress] = useState(readDevDefaults()?.server ?? '');

  // A signed-in user must never see the connect form; a cold-starting one belongs on the splash,
  // which owns the word and the route decision (`app/index.tsx`).
  if (phase === 'signedIn') return <Redirect href="/library" />;
  if (phase === 'restoring') return <Redirect href="/" />;
  // Success is "signed out, with a server": `probe` has been persisted, so the next question is
  // credentials, not another address.
  if (server) return <Redirect href="/login" />;

  const submit = () => {
    void connect(address);
  };

  return (
    <Screen>
      <AuthPane>
        <BerryText variant="displayMd" center>
          {t('common.appName')}
        </BerryText>
        <Gap size={8} />
        <TextField
          label={t('common.server')}
          placeholder={t('connect.addressPlaceholder')}
          value={address}
          onChangeText={setAddress}
          disabled={busy}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={submit}
        />
        {failure ? (
          <>
            <Gap size={2} />
            <BerryText variant="bodySm" tone="danger" numberOfLines={2}>
              {failure}
            </BerryText>
          </>
        ) : null}
        <Gap size={4} />
        <Button label={t('connect.submit')} busy={busy} onPress={submit} fullWidth />
      </AuthPane>
    </Screen>
  );
}
