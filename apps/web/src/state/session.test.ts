import {
  AuthCommandCenterApproveScope,
  AuthCommandCenterReadScope,
  authScopeResponse,
  type AuthSessionState,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { sessionHasScope } from "./session";

const sessionWith = (scopes: Parameters<typeof authScopeResponse>[0]) =>
  AsyncResult.success({
    authenticated: true,
    ...authScopeResponse(scopes),
  } as unknown as AuthSessionState);

describe("sessionHasScope", () => {
  it("finds approval authority the server only reports in permissions", () => {
    const session = sessionWith([AuthCommandCenterReadScope, AuthCommandCenterApproveScope]);
    expect(session.value.scopes).not.toContain(AuthCommandCenterApproveScope);
    expect(sessionHasScope(session, AuthCommandCenterApproveScope)).toBe(true);
  });

  it("refuses approval to a session without it, or with no session loaded", () => {
    expect(
      sessionHasScope(sessionWith([AuthCommandCenterReadScope]), AuthCommandCenterApproveScope),
    ).toBe(false);
    expect(sessionHasScope(AsyncResult.initial(), AuthCommandCenterApproveScope)).toBe(false);
  });
});
