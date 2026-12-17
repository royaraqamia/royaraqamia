'use client';

import { User } from 'lucide-react';

import { useAccountGate } from '@/frontend/state/use-account-list';
import { useSession } from '@/frontend/state/session-provider';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { UsageCard } from '@/frontend/ui/account/usage-card';
import { UsernameEditor } from '@/frontend/ui/account/username-editor';
import { ProfileEditor } from '@/frontend/ui/account/profile-editor';
import { InstallSection } from '@/frontend/ui/account/install-section';
import { KeyboardSection } from '@/frontend/ui/account/keyboard-section';
import { AccountRows } from '@/frontend/ui/account/account-rows';

function AccountSkeleton() {
  return (
    <div
      data-visual="account-loading"
      className="space-y-6"
      aria-busy="true"
      aria-label="جاري التَّحميل..."
    >
      <div className="h-8 w-32 rounded-lg bg-muted/60 animate-pulse" />
      <div className="h-28 rounded-2xl bg-muted/40 animate-pulse border border-border/40" />
      <div className="h-16 rounded-2xl bg-muted/40 animate-pulse border border-border/40" />
      <div className="h-16 rounded-2xl bg-muted/40 animate-pulse border border-border/40" />
    </div>
  );
}

export function AccountView() {
  const gate = useAccountGate();
  const { user, profileName, profileEmail, profileAvatarUrl, profileBio, profileGender, signOut } =
    useSession();

  const metadata = user?.user_metadata ?? {};
  const metadataName =
    typeof metadata.name === 'string' && metadata.name.trim()
      ? metadata.name
      : typeof metadata.full_name === 'string' && metadata.full_name.trim()
        ? metadata.full_name
        : null;
  const userName = profileName?.trim() || metadataName;
  const userEmail = profileEmail ?? (typeof user?.email === 'string' ? user.email : null);
  // The profile row is the source of truth: the editor writes it and can clear
  // it, so we must not fall back to auth metadata or "delete avatar" could not
  // take effect for OAuth accounts.
  const avatarUrl = profileAvatarUrl?.trim() || null;

  // A skeleton is only for no copy at all (ADR-0268). A profile this device
  // painted is the answer to "whose account is this", so the page draws it while
  // the session check runs; only a first visit with nothing remembered waits.
  const painted = Boolean(profileName || profileEmail || profileAvatarUrl || profileBio);
  if (gate === 'loading' && !painted) {
    return <AccountSkeleton />;
  }

  // The cached paint stays the same screen offline: the edit controls open and
  // the server still decides every write (ADR-0031, #2399). A resolved visitor
  // is the guest face even if the device kept the last account's copy.
  const signedIn = gate === 'member';
  const guest = gate === 'guest';

  return (
    <div className="space-y-6">
      {/* Profile card — or the sign-in prompt that stands in for it for guests */}
      {guest ? (
        <section
          data-visual="account-guest"
          className="flex flex-col items-center gap-3 rounded-2xl border border-border/50 bg-card/60 p-6 text-center"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-border/40 bg-muted/60 text-muted-foreground/80 shadow-inner">
            <User size={24} aria-hidden="true" />
          </div>
          <p className="text-base font-bold text-foreground sm:text-lg">سجِّل الدُّخول إلى حسابك</p>
          <SignInCta href="/auth/login?redirect=/account" className="mt-1 w-full sm:w-auto" />
        </section>
      ) : (
        <ProfileEditor
          userName={userName}
          userEmail={userEmail}
          avatarUrl={avatarUrl}
          bio={profileBio}
          gender={profileGender}
        />
      )}

      {/* Public handle editor — signed-in members, cached or confirmed */}
      {signedIn && <UsernameEditor />}

      {/* The allowance is the account's own data, so the card draws nothing at
          all for a visitor — `/pricing` is where a guest learns what it offers. */}
      <UsageCard />

      {/* Account actions — every row is public; the ones behind a session open the
          sign-in prompt instead of navigating. */}
      <AccountRows
        onSignOut={() => {
          signOut().then(() => {
            window.location.href = '/';
          });
        }}
      >
        <InstallSection />
        {/* The IME row is native-only and resolves the bridge after mount; in a
            browser it draws nothing beside the install row. */}
        <KeyboardSection />
      </AccountRows>
    </div>
  );
}
