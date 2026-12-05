import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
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

function BrowserWorkosAuthBridge({ children }: { readonly children: ReactNode }) {
  const { isLoading, user, signIn, signOut, getAccessToken } = useAuth();
  const normalizedUser = normalizeUser(user);

  return (
    <WrapperAuthProvider
      value={{
        isConfigured: true,
        isLoaded: !isLoading,
        isSignedIn: normalizedUser !== null,
        user: normalizedUser,
        userId: normalizedUser?.id ?? null,
        error: null,
        signIn: async () => {
          await signIn();
        },
        signOut: async () => {
          await signOut();
        },
        getAccessToken: async () => {
          try {
            return await getAccessToken();
          } catch {
            return null;
          }
        },
      }}
    >
      <WrapperSignInGate>{children}</WrapperSignInGate>
    </WrapperAuthProvider>
  );
}

/** Lazy-loaded in browsers so unconfigured local builds skip WorkOS auth. */
export default function BrowserWorkosAuthShell({
  clientId,
  children,
}: {
  readonly clientId: string;
  readonly children: ReactNode;
}) {
  return (
    <AuthKitProvider clientId={clientId}>
      <BrowserWorkosAuthBridge>{children}</BrowserWorkosAuthBridge>
    </AuthKitProvider>
  );
}
