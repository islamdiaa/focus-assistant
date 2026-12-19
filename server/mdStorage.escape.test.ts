/**
 * Markdown field-escaping regression tests — the 1.9.2 backslash incident.
 *
 * v1.9.2 escaped backslashes on write and halved "\\" on read. That corrupted
 * every file written by earlier builds: canvas documents whose text contained
 * a backslash became invalid JSON (live fault, 2026-12-19), JSON columns
 * (subtasks/templates/linkedTasks) were silently dropped by their try/catch,
 * and plain-text fields with backslash pairs were silently halved. The fix
 * reverts to the legacy escape pair, byte-compatible with all existing data.
 *
 * These tests pin three data generations: files written by 1.9.1 and earlier,
 * files written by 1.9.2, and round-trip stability for both.
 */
import { describe, expect, it } from "vitest";
import { stateToMarkdown, markdownToState } from "./mdStorage";
import type { AppState, Task } from "../shared/appTypes";
import { DEFAULT_SETTINGS } from "../shared/appTypes";

function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    tasks: [],
    pomodoros: [],
    settings: { ...DEFAULT_SETTINGS },
    dailyStats: [],
    currentStreak: 0,
    ...overrides,
  };
}

const task = (id: string, title: string): Task => ({
  id,
  title,
  priority: "medium",
  status: "active",
  quadrant: "unassigned",
  createdAt: "2026-12-19T00:00:00.000Z",
});

// A Tiptap-style canvas doc whose text block ends with a backslash
// (shell line-continuation) — exactly the live fault case. Serialized,
// its JSON ends with: ..."text":"npm run build \\"}]}]}
const CANVAS_DOC = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "npm run build \\" }],
    },
  ],
};

// Header through the Tasks table; append task rows then further sections.
const MD =
  "# Focus Assist Data\n\n" +
  "## Settings\n\n" +
  "| Focus | Short | Long | Sessions | Sound | Notification Sound |\n" +
  "| --- | --- | --- | --- | --- | --- |\n" +
  "| 25 | 5 | 15 | 4 | true | gentle-chime |\n\n" +
  "## Tasks\n\n" +
  "| ID | Title | Priority | Status | DueDate | Category | Energy | Quadrant | CreatedAt | CompletedAt |\n" +
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";

const canvasSection = (id: string, content: string) =>
  "\n## Canvas\n\n" +
  "| ID | Date | Content | WordCount | UpdatedAt | CreatedAt |\n" +
  "|----|------|---------|-----------|-----------|-----------|\n" +
  "| " +
  id +
  " | 2026-12-19 | " +
  content +
  " | 4 | 2026-12-19T00:00:00.000Z | 2026-12-19T00:00:00.000Z |\n";

describe("legacy files (written by 1.9.1 and earlier)", () => {
  it("reads canvas JSON with a trailing-backslash text block unchanged — the 1.9.2 live fault", () => {
    // What the legacy writer put on disk: JSON encodes the backslash as two
    // chars and the legacy escapeField passed it through untouched.
    const onDisk = JSON.stringify(CANVAS_DOC);
    expect(onDisk).toContain('build \\\\"}]}]}');

    const loaded = markdownToState(MD + canvasSection("fault-1", onDisk));
    expect(loaded.canvas).toHaveLength(1);
    expect(loaded.canvas[0].content).toBe(onDisk); // byte-identical
    const parsed = JSON.parse(loaded.canvas[0].content);
    expect(parsed.content[0].content[0].text).toBe("npm run build \\");
  });

  it("reads plain-text fields with backslash pairs byte-identically", () => {
    // On disk (legacy writer): two literal backslashes, then one — none
    // followed by "n" or "|" (those collide with the legacy escapes; that
    // pre-existing limitation is pinned in its own test below).
    const md =
      MD +
      "| t-1 | copy C:\\\\share\\tools | medium | active |  |  |  | unassigned | 2026-12-19T00:00:00.000Z |  |\n";
    const loaded = markdownToState(md);
    expect(loaded.tasks[0].title).toBe("copy C:\\\\share\\tools");
  });

  it("still reads legacy newline and pipe escapes as before", () => {
    const md =
      MD +
      "| t-2 | first line\\nsecond line | medium | active |  |  |  | unassigned | 2026-12-19T00:00:00.000Z |  |\n" +
      "| t-3 | a\\|b | medium | active |  |  |  | unassigned | 2026-12-19T00:00:00.000Z |  |\n";
    const loaded = markdownToState(md);
    expect(loaded.tasks[0].title).toBe("first line\nsecond line");
    expect(loaded.tasks[1].title).toBe("a|b");
  });
});

describe("files written by 1.9.2 (doubled backslashes)", () => {
  it("read without breaking JSON validity — content keeps the doubled backslashes", () => {
    // 1.9.2's writer doubled every backslash character. The legacy reader
    // passes them through untouched, so the doc stays valid JSON (with the
    // text's backslash doubled — documented residual, no corruption).
    const doubled = JSON.stringify(CANVAS_DOC).replace(/\\/g, "\\\\");
    const loaded = markdownToState(MD + canvasSection("v192-1", doubled));
    expect(loaded.canvas[0].content).toBe(doubled); // no halving, no corruption
    expect(() => JSON.parse(loaded.canvas[0].content)).not.toThrow();
    expect(
      JSON.parse(loaded.canvas[0].content).content[0].content[0].text
    ).toBe("npm run build \\\\");
  });
});

describe("round-trip stability (read, save, read)", () => {
  it("legacy canvas file: saving the loaded state reproduces the content byte-identically", () => {
    const onDisk = JSON.stringify(CANVAS_DOC);
    const once = markdownToState(MD + canvasSection("rt-1", onDisk));
    const rewritten = stateToMarkdown(once);
    const twice = markdownToState(rewritten);
    expect(twice.canvas[0].content).toBe(onDisk);
    expect(markdownToState(stateToMarkdown(twice)).canvas[0].content).toBe(
      onDisk
    );
  });

  it("new backslash-containing title round-trips identically (raw passthrough)", () => {
    const once = markdownToState(
      stateToMarkdown(makeState({ tasks: [task("rt-2", "path C:\\tools")] }))
    );
    expect(once.tasks[0].title).toBe("path C:\\tools");
    const twice = markdownToState(stateToMarkdown(once));
    expect(twice.tasks[0].title).toBe("path C:\\tools");
  });

  it("DOCUMENTED LIMITATION: a literal backslash-n in fresh text reads back as a newline", () => {
    // The legacy file format cannot represent [backslash]["n"] — it collides
    // with the newline escape. This is the pre-existing behavior of every
    // release before 1.9.2, pinned here deliberately: the 1.9.2 attempt to
    // "fix" it corrupted real user data (see the warning in mdStorage.ts).
    const once = markdownToState(
      stateToMarkdown(makeState({ tasks: [task("lim-1", "C:\\node_modules")] }))
    );
    expect(once.tasks[0].title).toBe("C:\node_modules"); // [\n] -> newline
  });
});
