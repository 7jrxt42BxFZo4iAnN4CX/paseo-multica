import assert from "node:assert/strict";
import { mergePolledPage } from "../client/workbench/pagination.ts";
import { orderBoardStatuses } from "../client/workbench/board-columns.ts";
import { agentBelongsToWorkspace, selectMainAgent } from "../client/workbench/paseo-selection.ts";
import { parseCommentCount } from "../server/comment-count.ts";
import { issueCommentCountsRpc, issueInsightsRpc, taskLogRpc } from "../shared/contracts.ts";

// Polling keeps already loaded pages instead of replacing them with page 1.
const loaded = Array.from({ length: 50 }, (_, i) => ({ id: `i${i}` }));
const refreshed = Array.from({ length: 25 }, (_, i) => ({ id: i === 0 ? "new" : `i${i}` }));
const merged = mergePolledPage(loaded, refreshed, 25, false);
assert.equal(merged.length, 51);
assert.equal(merged[0].id, "new");
assert.ok(merged.some((item) => item.id === "i24"), "old page boundary item must not be lost");
assert.ok(merged.some((item) => item.id === "i49"));
assert.equal(new Set(merged.map((item) => item.id)).size, merged.length);
assert.deepEqual(mergePolledPage(loaded, refreshed.slice(0, 10), 25, true).length, 10);

// Workflow columns: steps order wins, closed bucket last, missing statuses appended.
const statuses = [
  { key: "backlog", category: "backlog", is_system: true },
  { key: "todo", category: "todo", is_system: true },
  { key: "in_progress", category: "in_progress", is_system: true },
  { key: "in_review", category: "in_review", is_system: true },
  { key: "blocked", category: "blocked", is_system: true },
  { key: "done", category: "done", is_system: true },
  { key: "cancelled", category: "cancelled", is_system: true },
  { key: "v1", category: "cancelled" },
  { key: "v2", category: "cancelled" },
];
const steps = ["backlog", "todo", "in_progress", "in_review", "v1", "v2", "blocked", "done", "cancelled"].map((k) => ({ status_key: k }));
assert.deepEqual(
  orderBoardStatuses(statuses, steps).map((s) => s.key),
  ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled", "v1", "v2"],
);
// Workflow order inside a bucket must change the column order.
const reordered = ["backlog", "todo", "blocked", "in_review", "in_progress", "done", "cancelled", "v1", "v2"].map((k) => ({ status_key: k }));
assert.deepEqual(
  orderBoardStatuses(statuses, reordered).map((s) => s.key),
  ["backlog", "todo", "blocked", "in_review", "in_progress", "done", "cancelled", "v1", "v2"],
);
const partial = steps.filter((s) => ["backlog", "todo", "done"].includes(s.status_key));
assert.deepEqual(
  orderBoardStatuses(statuses, partial).map((s) => s.key),
  ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled", "v1", "v2"],
);

// Paseo session selection never accepts an unbound session or guesses a main agent.
assert.equal(agentBelongsToWorkspace("ws-1", "ws-1"), true);
assert.equal(agentBelongsToWorkspace("ws-1", undefined), false);
assert.equal(agentBelongsToWorkspace("ws-1", "ws-2"), false);
const agents = [{ id: "a1" }, { id: "a2" }];
assert.equal(selectMainAgent(agents, "a2")?.id, "a2");
assert.equal(selectMainAgent(agents, null), null);
assert.equal(selectMainAgent(agents, "missing"), null);

// Comment counts accept only non-negative integers from a known shape.
assert.equal(parseCommentCount([1, 2, 3]), 3);
assert.equal(parseCommentCount({ total: 25 }), 25);
assert.equal(parseCommentCount({ comments: [1, 2] }), 2);
assert.equal(parseCommentCount({ total: -1 }), null);
assert.equal(parseCommentCount({ total: 1.5 }), null);
assert.equal(parseCommentCount({ total: "25" }), null);
assert.equal(parseCommentCount(null), null);

// RPC validation rejects path-unsafe ids and negative counts.
const countsInput = issueCommentCountsRpc.input;
assert.equal(countsInput.safeParse({ issueIds: ["01a2b81a-8bae-7b7e-840d-83a3168629ba"] }).success, true);
assert.equal(countsInput.safeParse({ issueIds: ["../issues"] }).success, false);
assert.equal(issueCommentCountsRpc.output.safeParse({ counts: { a: -1 } }).success, false);
const insightsOutput = issueInsightsRpc.output;
assert.equal(
  insightsOutput.safeParse({
    runs: [],
    usage: {},
    timeline: [],
    comments: [],
    failed: { runs: false, usage: false, timeline: false, comments: true },
    error: "err.insights_partial",
  }).success,
  true,
);

assert.equal(taskLogRpc.input.safeParse({ taskId: "t1", serverId: "s1", workspaceId: "w1" }).success, true);
assert.equal(taskLogRpc.input.safeParse({ taskId: "t1" }).success, true);

console.log("review-fix regression cases passed");
