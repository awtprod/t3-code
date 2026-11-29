import { SourceControlProviderKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { ChildProcessSpawner } from "effect/process";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";

import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubAppSignIn from "./GitHubAppSignIn.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";
import * as GitHubSourceControlProvider from "./GitHubSourceControlProvider.ts";

const unknownContext = (baseUrl: string) => ({
  provider: { kind: SourceControlProviderKind.make("unknown"), name: "Unknown", baseUrl },
  remoteName: "origin",
  remoteUrl: "git@code.example.test:team/project.git",
});

// The default host dies on any command, so refinement never reaches `gh`.
const makeDiscovery = (credential: GitHubRest.GitHubRest["Service"]["credential"]) =>
  GitHubSourceControlProvider.makeDiscovery.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(GitHubRest.GitHubRest)({ credential }),
        Layer.mock(GitHubAppSignIn.GitHubAppSignIn)({ enabled: false }),
        TestSourceControlHost.layer(),
      ),
    ),
    Effect.provideService(HostProcess.Environment, {}),
  );

it.effect.each([
  { name: "a credential", credential: "found", claimed: true },
  { name: "a host turned off in Settings", credential: "disabled", claimed: true },
  { name: "no credential", credential: "missing", claimed: false },
] as const)("claims a custom-host remote with $name", (scenario) =>
  Effect.gen(function* () {
    const hosts: Array<string> = [];
    const discovery = yield* makeDiscovery((host) => {
      hosts.push(host);
      return scenario.credential === "found"
        ? Effect.succeed({ token: Redacted.make("token"), fingerprint: `${host}:fingerprint` })
        : scenario.credential === "disabled"
          ? Effect.fail(new GitHubCredentials.GitHubHostDisabledError({ host }))
          : Effect.fail(new GitHubCredentials.GitHubNotSignedInError({ host }));
    });
    if (discovery.type !== "managed-cli") return assert.fail("expected a managed CLI");
    const provider = yield* discovery.refineUnknownRemote({
      cwd: "/repo",
      context: unknownContext("https://code.example.test"),
    });
    assert.deepStrictEqual(
      provider,
      scenario.claimed
        ? {
            kind: SourceControlProviderKind.make("github"),
            name: "GitHub Self-Hosted",
            baseUrl: "https://code.example.test",
          }
        : null,
    );
    assert.deepStrictEqual(hosts, ["code.example.test"]);
  }),
);

it.effect("asks for no credential when the identity resolver left the base URL empty", () =>
  Effect.gen(function* () {
    const hosts: Array<string> = [];
    const discovery = yield* makeDiscovery((host) => {
      hosts.push(host);
      return Effect.succeed({ token: Redacted.make("token"), fingerprint: `${host}:fingerprint` });
    });
    if (discovery.type !== "managed-cli") return assert.fail("expected a managed CLI");
    assert.strictEqual(
      yield* discovery.refineUnknownRemote({ cwd: "/repo", context: unknownContext("") }),
      null,
    );
    assert.deepStrictEqual(hosts, []);
  }),
);

// A host that picks the login from the repository owner refuses `gh auth status`: it names none.
it.effect.each([
  { name: "a working owner-routed login", works: true, enabled: true, auth: "authenticated" },
  { name: "no working owner-routed login", works: false, enabled: true, auth: "unauthenticated" },
  { name: "GitHub turned off in Settings", works: true, enabled: false, auth: "unauthenticated" },
] as const)("reports $auth for $name when gh names no account", (scenario) =>
  Effect.gen(function* () {
    let asked = 0;
    const discovery = yield* GitHubSourceControlProvider.makeDiscovery.pipe(
      Effect.provideService(
        GitHubRequestPolicy.OwnerRoutedSignIn,
        Effect.sync(() => {
          asked += 1;
          return scenario.works;
        }),
      ),
      Effect.provideService(HostProcess.Environment, {}),
    );
    const settings = yield* TestSourceControlHost.TestSourceControlHostSettings;
    yield* settings.update({
      sourceControlHosts: { github: { hosts: { "github.com": { enabled: scenario.enabled } } } },
    });
    const item = yield* discovery.probe("/server");
    assert.strictEqual(item.status, "available");
    assert.strictEqual(item.auth.status, scenario.auth);
    assert.strictEqual(asked, scenario.enabled ? 1 : 0);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(GitHubRest.GitHubRest)({}),
        Layer.mock(GitHubAppSignIn.GitHubAppSignIn)({ enabled: false }),
        TestSourceControlHost.layer({
          process: {
            run: (input) =>
              Effect.succeed(
                input.args[0] === "--version"
                  ? TestSourceControlHost.processOutput("gh version 2.90.0 (2026-01-01)\n")
                  : TestSourceControlHost.processOutput("", {
                      stderr: "gh: refused: nothing here names a GitHub login\n",
                      exitCode: ChildProcessSpawner.ExitCode(77),
                    }),
              ),
          },
        }),
      ),
    ),
  ),
);
