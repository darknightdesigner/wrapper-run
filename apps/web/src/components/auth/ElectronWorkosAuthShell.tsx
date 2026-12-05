import { AuthKitProvider, useAuth } from "@workos/authkit-electron/react";
import type { ReactNode } from "react";

import { WrapperAuthProvider, type WrapperAuthUser } from "./WrapperAuthContext";
import { WrapperSignInGate } from "./WrapperSignInGate";

function normalizeUser(user: ReturnType<typeof useAuth>["user"]): WrapperAuthUser | null {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
    profilePictureUrl: user.profilePictureUrl ?? null,
  };
}

function ElectronWorkosAuthBridge({ children }: { readonly children: ReactNode }) {
  const { isLoading, user, error, signIn, signOut, getAccessToken } = useAuth();
  const normalizedUser = normalizeUser(user);

  return (
    <WrapperAuthProvider
      value={{
        isConfigured: true,
        isLoaded: !isLoading,
        isSignedIn: normalizedUser !== null,
        user: normalizedUser,
        userId: normalizedUser?.id ?? null,
        error: error?.message ?? null,
        signIn: () => signIn(),
        signOut: () => signOut(),
        getAccessToken: () => getAccessToken(),
      }}
    >
      <WrapperSignInGate>{children}</WrapperSignInGate>
    </WrapperAuthProvider>
  );
}

/** Lazy-loaded inside Electron so unconfigured local builds skip WorkOS auth. */
export default function ElectronWorkosAuthShell({
  children,
}: {
  readonly clientId: string;
  readonly children: ReactNode;
}) {
  return (
    <AuthKitProvider>
      <ElectronWorkosAuthBridge>{children}</ElectronWorkosAuthBridge>
    </AuthKitProvider>
  );
}
