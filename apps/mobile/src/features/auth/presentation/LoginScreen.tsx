import { Redirect } from 'expo-router';
import { useState } from 'react';

import { useAuth } from '@/core/services';
import { AppBar, BerryText, Button, Screen, TextField, icons } from '@/design/components';
import { AuthPane, Gap } from './authPane';
import { useSecureWindow } from '@/core/platform/useSecureWindow';

/**
 * Screen 2 of the inventory: credentials against the known server (`DESIGN.md` §4, §5.2).
 *
 * The origin is data and is shown once, in `numeric-md`; the failure is one line under the
 * fields; the action is the button. Nothing here pushes a route: `Redirect` reads the phase.
 *
 * `useSecureWindow` raises `FLAG_SECURE` for the lifetime of this screen (`SECURITY.md` §4.2
 * M8), exactly as the Flutter client did: this is the only screen with a password field.
 */
export function LoginScreen() {
  // SECURITY.md §4.2 M8: no screenshots or screen recording of the credential form.
  useSecureWindow();
  const phase = useAuth((state) => state.phase);
  const server = useAuth((state) => state.server);
  const busy = useAuth((state) => state.busy);
  const failure = useAuth((state) => state.failure);
  const signIn = useAuth((state) => state.signIn);
  const changeServer = useAuth((state) => state.changeServer);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  if (phase === 'signedIn') return <Redirect href="/library" />;
  if (phase === 'restoring') return <Redirect href="/" />;
  if (!server) return <Redirect href="/connect" />;

  const submit = () => {
    void signIn(email, password);
  };

  return (
    <Screen>
      <AppBar
        title="Sign in"
        actions={[
          {
            icon: icons.server,
            label: 'Change server',
            onPress: () => {
              void changeServer();
            },
            disabled: busy,
          },
        ]}
      />
      <AuthPane>
        <BerryText variant="numericMd" tone="secondary" center numberOfLines={1}>
          {server}
        </BerryText>
        <Gap size={6} />
        <TextField
          label="Email"
          value={email}
          onChangeText={setEmail}
          disabled={busy}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
        />
        <Gap size={3} />
        <TextField
          label="Password"
          value={password}
          onChangeText={setPassword}
          disabled={busy}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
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
        <Button label="Sign in" busy={busy} onPress={submit} fullWidth />
      </AuthPane>
    </Screen>
  );
}
