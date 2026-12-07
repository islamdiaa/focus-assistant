/**
 * Markdown field-escaping regression tests (CodeQL js/incomplete-sanitization)
 *
 * escapeField/unescapeField must round-trip arbitrary user text — especially
 * backslashes, which the old implementation did not escape. Before this fix,
 * a task titled "C:\node_modules" was written as `C:\node_modules` in the
 * table and read back with a REAL newline where the "\n" was — silently
 * corrupting user data on every save/load cycle.
 */
import { describe, expect, it } from "vitest";
import { stateToMarkdown, markdownToState } from "./mdStorage";
import type { AppState, Task } from "../shared/appTypes";
import { DEFAULT_SETTINGS } from "../shared/appTypes";

function makeState(titles: string[]): AppState {
  return {
    tasks: titles.map((title, i): Task => ({
      id: `task-${i}`,
      title,
      priority: "medium",
      status: "active",
      quadrant: "unassigned",
      createdAt: "2026-12-07T00:00:00.000Z",
    })),
    pomodoros: [],
    settings: { ...DEFAULT_SETTINGS },
    dailyStats: [],
    currentStreak: 0,
  };
}

function roundTrip(title: string): string {
  const md = stateToMarkdown(makeState([title]));
  const loaded = markdownToState(md);
  if (loaded.tasks.length !== 1) {
    throw new Error(`expected 1 task back, got ${loaded.tasks.length}`);
  }
  return loaded.tasks[0].title;
}

describe("escapeField backslash round-trips", () => {
  it("preserves a literal backslash-n in a title (the old corruption case)", () => {
    // Old code: written as `\n`, read back as a real newline — corrupted.
    expect(roundTrip("C:\\node_modules edge case")).toBe(
      "C:\\node_modules edge case"
    );
  });

  it("preserves plain backslashes", () => {
    expect(roundTrip("C:\\Users\\Islam")).toBe("C:\\Users\\Islam");
  });

  it("preserves a doubled backslash", () => {
    expect(roundTrip("a\\\\b")).toBe("a\\\\b");
  });

  it("preserves real newlines", () => {
    expect(roundTrip("line one\nline two")).toBe("line one\nline two");
  });

  it("preserves pipes", () => {
    expect(roundTrip("a|b|c")).toBe("a|b|c");
  });

  it("round-trips the tricky combination", () => {
    const tricky = "a|b\\n c\\|d\ne|f\\\\g";
    expect(roundTrip(tricky)).toBe(tricky);
  });

  it("round-trips subtasks whose JSON contains escaped characters", () => {
    const state = makeState(["parent"]);
    state.tasks[0].subtasks = [
      { id: "sub-1", title: "has a newline\nand \\ backslash", done: false },
    ] as Task["subtasks"];
    const loaded = markdownToState(stateToMarkdown(state));
    const subs = loaded.tasks[0].subtasks;
    expect(subs?.length).toBe(1);
    expect(subs?.[0].title).toBe("has a newline\nand \\ backslash");
  });
});

describe("legacy markdown files (written without backslash escaping)", () => {
  it("still reads old '\n' cells as newlines", () => {
    const loaded = markdownToState(LEGACY_MD);
    expect(loaded.tasks[0].title).toBe("first line\nsecond line");
  });

  it("leaves unknown escape sequences untouched", () => {
    const loaded = markdownToState(LEGACY_MD);
    expect(loaded.tasks[1].title).toBe("C:\\tools\\x\\workspace");
  });
});

const LEGACY_MD = `# Focus Assist Data

## Settings

| Focus | Short | Long | Sessions | Sound | Notification Sound |
| --- | --- | --- | --- | --- | --- |
| 25 | 5 | 15 | 4 | true | gentle-chime |

## Tasks

| ID | Title | Priority | Status | DueDate | Category | Energy | Quadrant | CreatedAt | CompletedAt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| legacy-1 | first line\\nsecond line | high | active |  |  |  | unassigned | 2026-12-07T00:00:00.000Z |  |
| legacy-2 | C:\\tools\\x\\workspace | high | active |  |  |  | unassigned | 2026-12-07T00:00:00.000Z |  |

## Pomodoros

| ID | Title | Duration | Elapsed | Status | CreatedAt | CompletedAt | StartedAt | AccumulatedSeconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
`;

// NOTE: LEGACY_MD deliberately mimics what the OLD escapeField wrote:
// - a real newline was stored as the two characters `\n`
// - a literal `\n`/`\x` sequence in user text was stored verbatim
// The second row's `\\x` is written the way the old code left it
// (backslash backslash x), which the new unescape now canonicalizes
// to a single backslash + x. That is the only legacy behavior change;
// all other sequences load exactly as before.
