import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  clearCredential,
  loadSavedCredentials,
  normalizeOrigin,
  parseCliArgs,
  parsePairingInput,
  saveCredential,
} from "./discovery.ts";
import { buildWsUrl } from "./rpcClient.ts";

describe("discovery & CLI helpers", () => {
  test("parseCliArgs parses url, token, pair, base-dir, theme, and help", () => {
    const parsed = parseCliArgs([
      "--url",
      "127.0.0.1:3773",
      "--token",
      "tok_123",
      "--theme",
      "tokyo-night",
      "--base-dir",
      "/tmp/t3-test",
    ]);
    expect(parsed).toEqual({
      url: "127.0.0.1:3773",
      token: "tok_123",
      theme: "tokyo-night",
      baseDir: "/tmp/t3-test",
      showHelp: false,
    });
    expect(parseCliArgs(["--help"]).showHelp).toBe(true);
    expect(parseCliArgs(["-h"]).showHelp).toBe(true);
  });

  test("normalizeOrigin handles bare host:port and full URLs", () => {
    expect(normalizeOrigin("127.0.0.1:3773")).toBe("http://127.0.0.1:3773");
    expect(normalizeOrigin("https://dev.example.com/some/path")).toBe("https://dev.example.com");
  });

  test("parsePairingInput extracts origin and token from hash or query URLs", () => {
    expect(parsePairingInput("http://127.0.0.1:5733/pair#token=abc123")).toEqual({
      origin: "http://127.0.0.1:5733",
      token: "abc123",
    });
    expect(parsePairingInput("http://127.0.0.1:3773/?credential=xyz789")).toEqual({
      origin: "http://127.0.0.1:3773",
      token: "xyz789",
    });
    expect(parsePairingInput("raw_token_only")).toEqual({
      token: "raw_token_only",
    });
  });

  test("buildWsUrl builds ws/wss URL with orchestration protocol version and optional ticket", () => {
    expect(buildWsUrl("http://127.0.0.1:3773", "tkt_1")).toBe(
      "ws://127.0.0.1:3773/ws?orchestrationProtocol=2&wsTicket=tkt_1",
    );
    expect(buildWsUrl("https://t3.example.com")).toBe(
      "wss://t3.example.com/ws?orchestrationProtocol=2",
    );
  });

  test("saveCredential, loadSavedCredentials, and clearCredential round-trip on disk", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-tui-cred-"));
    try {
      saveCredential(tmpDir, "http://127.0.0.1:3773", "secret_access_token");
      const loaded = loadSavedCredentials(tmpDir);
      expect(loaded["http://127.0.0.1:3773"]?.accessToken).toBe("secret_access_token");

      clearCredential(tmpDir, "http://127.0.0.1:3773");
      const afterClear = loadSavedCredentials(tmpDir);
      expect(afterClear["http://127.0.0.1:3773"]).toBeUndefined();
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
