import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { describe, expect, test } from "bun:test";

import { computeLayout } from "../layout.ts";
import { splitDiffByFile } from "./diff.ts";
import { describeError } from "./store.ts";
import { buildTimeline, findPendingApproval } from "./timeline.ts";

const base = {
  threadId: "thread_1",
  runId: "run_1",
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function projection(
  items: ReadonlyArray<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
): OrchestrationV2ThreadProjection {
  return {
    messages: [
      { id: "msg_user", role: "user", text: "Fix the bug", attachments: [], streaming: false },
    ],
    runs: [],
    runtimeRequests: [],
    visibleTurnItems: items.map((item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: "thread_1",
      sourceItemId: item.id,
      item: { ...base, ordinal: position, ...item },
    })),
    ...extra,
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("buildTimeline", () => {
  test("keeps turn order and folds consecutive work into one row", () => {
    const rows = buildTimeline(
      projection([
        {
          id: "i1",
          type: "user_message",
          messageId: "msg_user",
          text: "",
          textOmitted: true,
          attachments: [],
          status: "completed",
        },
        {
          id: "i2",
          type: "command_execution",
          input: "bun test",
          exitCode: 1,
          status: "completed",
        },
        {
          id: "i3",
          type: "file_change",
          fileName: "src/a.ts",
          additions: 3,
          deletions: 1,
          status: "completed",
        },
        {
          id: "i4",
          type: "assistant_message",
          messageId: "msg_a",
          text: "Done.",
          streaming: false,
          status: "completed",
        },
        {
          id: "i5",
          type: "dynamic_tool",
          toolName: "Read",
          input: { file_path: "src/b.ts" },
          status: "running",
        },
      ]),
    );

    expect(rows.map((r) => r.kind)).toEqual(["user", "work", "assistant", "work"]);
    expect(rows[0]).toMatchObject({ kind: "user", text: "Fix the bug" });
    const work = rows[1];
    if (work?.kind !== "work") throw new Error("expected work row");
    expect(work.entries.map((e) => [e.label, e.detail, e.status])).toEqual([
      ["bun test", "exit 1", "failed"],
      ["src/a.ts", "+3 -1", "done"],
    ]);
    expect(rows[3]).toMatchObject({
      kind: "work",
      entries: [{ label: "Read", detail: "src/b.ts", status: "running" }],
    });
  });

  test("falls back to messages when the server sent no turn items", () => {
    expect(buildTimeline(projection([])).map((r) => r.kind)).toEqual(["user"]);
  });
});

test("buildTimeline shows an approval the user turned down as declined", () => {
  const rows = buildTimeline(
    projection(
      [
        {
          id: "i1",
          type: "approval_request",
          requestId: "req_1",
          requestKind: "command",
          status: "failed",
        },
      ],
      { runtimeRequests: [{ id: "req_1", status: "resolved", decision: "decline" }] },
    ),
  );
  expect(rows).toMatchObject([{ kind: "work", entries: [{ status: "declined" }] }]);
});

describe("findPendingApproval", () => {
  test("uses the approval card's prompt and offered decisions", () => {
    const approval = findPendingApproval(
      projection(
        [
          {
            id: "i1",
            type: "approval_request",
            requestId: "req_1",
            requestKind: "command",
            title: "Run rm -rf build",
            prompt: "The agent wants to delete build/",
            options: [
              { decision: "accept", label: "Allow" },
              { decision: "decline", label: "Deny" },
            ],
            status: "waiting",
          },
        ],
        {
          runtimeRequests: [
            {
              id: "req_1",
              kind: "command",
              status: "pending",
              responseCapability: { type: "live", providerSessionId: "s" },
            },
          ],
        },
      ),
    );
    expect(approval).toMatchObject({
      requestId: "req_1",
      title: "Run rm -rf build",
      detail: "The agent wants to delete build/",
      decisions: [
        { decision: "accept", label: "Allow" },
        { decision: "decline", label: "Deny" },
      ],
    });
  });

  test("ignores requests that can no longer be answered", () => {
    const approval = findPendingApproval(
      projection([], {
        runtimeRequests: [
          {
            id: "req_1",
            kind: "command",
            status: "pending",
            responseCapability: { type: "not_resumable", reason: "restarted" },
          },
        ],
      }),
    );
    expect(approval).toBeNull();
  });
});

describe("computeLayout", () => {
  test("docks every open pane when there is room", () => {
    expect(
      computeLayout({ width: 200, sidebarOpen: true, inspectorOpen: true, focus: "chat" }),
    ).toMatchObject({
      sidebar: "docked",
      chat: true,
      inspector: "docked",
    });
  });

  test("gives way to the focused pane when the terminal is narrow", () => {
    expect(
      computeLayout({ width: 100, sidebarOpen: true, inspectorOpen: true, focus: "inspector" }),
    ).toMatchObject({
      sidebar: "hidden",
      inspector: "docked",
    });
    expect(
      computeLayout({ width: 60, sidebarOpen: true, inspectorOpen: false, focus: "sidebar" }),
    ).toMatchObject({
      sidebar: "full",
      chat: false,
    });
    expect(
      computeLayout({ width: 60, sidebarOpen: true, inspectorOpen: false, focus: "composer" }),
    ).toMatchObject({
      sidebar: "hidden",
      chat: true,
    });
  });
});

test("splitDiffByFile keys patches by their new path", () => {
  const patches = splitDiffByFile(
    "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/old.ts b/new.ts\nrename from old.ts\n",
  );
  expect(patches.map((p) => [p.path, p.lines.length])).toEqual([
    ["a.ts", 4],
    ["new.ts", 2],
  ]);
});

test("describeError turns socket failures into plain words", () => {
  expect(describeError(new Error("SocketCloseError: 1006: Connection ended"))).toBe(
    "Lost connection to the server",
  );
  expect(describeError(new Error("Branch not found"))).toBe("Branch not found");
});
