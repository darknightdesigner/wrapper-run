import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { WrapperAuthProvider, type WrapperAuthState } from "./WrapperAuthContext";
import { WrapperSignInGate } from "./WrapperSignInGate";

function makeAuthState(overrides: Partial<WrapperAuthState> = {}): WrapperAuthState {
  return {
    isConfigured: true,
    isLoaded: true,
    isSignedIn: false,
    user: null,
    userId: null,
    error: null,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    getAccessToken: vi.fn(async () => null),
    ...overrides,
  };
}

describe("WrapperSignInGate", () => {
  it("renders children immediately when WorkOS auth is not configured", async () => {
    const screen = await render(
      <WrapperAuthProvider value={makeAuthState({ isConfigured: false })}>
        <WrapperSignInGate>
          <div>App workspace</div>
        </WrapperSignInGate>
      </WrapperAuthProvider>,
    );

    await expect.element(screen.getByText("App workspace")).toBeVisible();
  });

  it("blocks app entry until signed in when WorkOS auth is configured", async () => {
    const signIn = vi.fn(async () => {});
    const screen = await render(
      <WrapperAuthProvider value={makeAuthState({ isConfigured: true, isSignedIn: false, signIn })}>
        <WrapperSignInGate>
          <div>App workspace</div>
        </WrapperSignInGate>
      </WrapperAuthProvider>,
    );

    await expect.element(screen.getByRole("heading", { name: /Sign in to/ })).toBeVisible();
    expect(screen.getByText("App workspace").query()).toBeNull();

    await screen.getByRole("button", { name: "Sign in" }).click();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it("renders children once signed in", async () => {
    const screen = await render(
      <WrapperAuthProvider
        value={makeAuthState({
          isConfigured: true,
          isSignedIn: true,
          userId: "user_1",
          user: {
            id: "user_1",
            email: "andres@wrapper.run",
            firstName: "Andres",
            lastName: null,
            profilePictureUrl: null,
          },
        })}
      >
        <WrapperSignInGate>
          <div>App workspace</div>
        </WrapperSignInGate>
      </WrapperAuthProvider>,
    );

    await expect.element(screen.getByText("App workspace")).toBeVisible();
  });
});
