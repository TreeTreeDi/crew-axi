import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AxiError } from "axi-sdk-js";
import { loadConfig } from "../src/config.js";
import {
  assertSopId,
  createSop,
  deleteSop,
  duplicateSop,
  ensureStarterSops,
  getSop,
  listSops,
  parseSopMarkdown,
  readJobSopSnapshot,
  serializeSopMarkdown,
  setDefaultSop,
  snapshotResolvedSop,
  snapshotSopForJob,
  STARTER_SOP_IDS,
  updateSop,
  writeJobSopSnapshot,
} from "../src/sops.js";
import { JobStore } from "../src/store.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-sop-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function opts(home: string, cwd?: string) {
  return { homeDir: home, cwd: cwd ?? home };
}

describe("SOP id validation", () => {
  it("accepts slug-safe ids", () => {
    expect(assertSopId("development")).toBe("development");
    expect(assertSopId("BugFix")).toBe("bugfix");
    expect(assertSopId("my-sop-2")).toBe("my-sop-2");
  });

  it("rejects path traversal and non-slugs", () => {
    const bad = [
      "",
      "..",
      "../etc/passwd",
      "..\\windows",
      "foo/bar",
      "foo\\bar",
      "foo.md",
      "foo.bar",
      "has space",
      "UPPER_SCORE",
      "a".repeat(80),
    ];
    for (const id of bad) {
      expect(() => assertSopId(id), id).toThrowError(AxiError);
    }
  });
});

describe("frontmatter parse/serialize", () => {
  it("round-trips id, name, description, requires, and body", () => {
    const markdown = serializeSopMarkdown({
      id: "development",
      name: "Development",
      description: "Ship a feature.",
      requires: ["screenshots", "dev_url"],
      body: "# Hello\n\nDo the work.\n",
    });
    expect(markdown.startsWith("---\n")).toBe(true);
    const parsed = parseSopMarkdown(markdown, "development");
    expect(parsed.id).toBe("development");
    expect(parsed.name).toBe("Development");
    expect(parsed.description).toBe("Ship a feature.");
    expect(parsed.requires).toEqual(["screenshots", "dev_url"]);
    expect(parsed.delivery_mode).toBe("inbox");
    expect(parsed.body).toContain("# Hello");
    expect(parseSopMarkdown(parsed.markdown).requires).toEqual(["screenshots", "dev_url"]);
  });

  it("infers delivery_mode when omitted: inbox if requires is set, direct if empty", () => {
    const withRequires = parseSopMarkdown(
      `---\nid: feature\nname: Feature\nrequires:\n  - screenshots\n---\n\nbody\n`,
    );
    expect(withRequires.delivery_mode).toBe("inbox");
    expect(withRequires.markdown).toContain("delivery_mode: inbox");

    const emptyRequires = parseSopMarkdown(
      `---\nid: notes\nname: Notes\nrequires: []\n---\n\nbody\n`,
    );
    expect(emptyRequires.delivery_mode).toBe("direct");
    expect(emptyRequires.markdown).toContain("delivery_mode: direct");

    const missingRequires = parseSopMarkdown(`---\nid: notes2\nname: Notes\n---\n\nbody\n`);
    expect(missingRequires.requires).toEqual([]);
    expect(missingRequires.delivery_mode).toBe("direct");
  });

  it("round-trips explicit delivery_mode including on_demand and rejects invalid values", () => {
    const markdown = serializeSopMarkdown({
      id: "gated",
      name: "Gated",
      description: "",
      requires: ["screenshots"],
      delivery_mode: "on_demand",
      body: "ask first",
    });
    expect(markdown).toContain("delivery_mode: on_demand");
    expect(parseSopMarkdown(markdown).delivery_mode).toBe("on_demand");

    expect(() =>
      parseSopMarkdown(`---\nid: bad\nname: Bad\ndelivery_mode: sidecar\n---\n\nx\n`),
    ).toThrowError(AxiError);
  });

  it("treats empty requires as [] and rejects non-array requires", () => {
    const markdown = serializeSopMarkdown({
      id: "review",
      name: "Review",
      description: "",
      requires: [],
      body: "Read only.",
    });
    expect(parseSopMarkdown(markdown).requires).toEqual([]);

    expect(() =>
      parseSopMarkdown(`---\nid: x\nname: X\nrequires: screenshots\n---\n\nbody\n`),
    ).toThrowError(AxiError);
  });

  it("rejects missing frontmatter and id/file mismatch", () => {
    expect(() => parseSopMarkdown("# just a heading\n")).toThrowError(AxiError);
    const md = serializeSopMarkdown({
      id: "alpha",
      name: "Alpha",
      description: "",
      requires: [],
      body: "x",
    });
    expect(() => parseSopMarkdown(md, "beta")).toThrowError(AxiError);
  });
});

describe("starter seeding", () => {
  it("seeds development, bugfix, and review only when the global dir is new", () => {
    const home = makeTempDir();
    const written = ensureStarterSops(opts(home));
    expect(written).toEqual([...STARTER_SOP_IDS]);
    const listed = listSops(opts(home));
    expect(listed.map((s) => s.id).sort()).toEqual(["bugfix", "development", "review"]);
    expect(listed.find((s) => s.id === "development")?.requires).toEqual(["screenshots", "dev_url"]);
    expect(listed.find((s) => s.id === "development")?.delivery_mode).toBe("inbox");
    expect(listed.find((s) => s.id === "bugfix")?.delivery_mode).toBe("inbox");
    expect(listed.find((s) => s.id === "review")?.requires).toEqual([]);
    expect(listed.find((s) => s.id === "review")?.delivery_mode).toBe("direct");

    const second = ensureStarterSops(opts(home));
    expect(second).toEqual([]);

    const path = join(home, ".config", "crew-axi", "sops", "development.md");
    writeFileSync(path, serializeSopMarkdown({
      id: "development",
      name: "Custom Dev",
      description: "user edit",
      requires: ["screenshots"],
      body: "do not overwrite me",
    }));
    ensureStarterSops(opts(home));
    const reloaded = getSop("development", opts(home));
    expect(reloaded.name).toBe("Custom Dev");
    expect(reloaded.body).toContain("do not overwrite me");
  });

  it("does not re-seed after the user deletes every SOP", () => {
    const home = makeTempDir();
    ensureStarterSops(opts(home));
    for (const id of STARTER_SOP_IDS) {
      deleteSop(id, opts(home));
    }
    expect(listSops(opts(home))).toEqual([]);
  });
});

describe("project override and CRUD", () => {
  it("lets a project SOP override the global id", () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    ensureStarterSops(opts(home, repo));
    createSop(
      {
        id: "development",
        name: "Project Dev",
        description: "override",
        requires: ["screenshots"],
        body: "project body",
        scope: "project",
      },
      opts(home, repo),
    );
    const resolved = getSop("development", opts(home, repo));
    expect(resolved.source).toBe("project");
    expect(resolved.overridden).toBe(true);
    expect(resolved.name).toBe("Project Dev");
    expect(getSop("development", { ...opts(home, repo), scope: "global" }).name).toBe("Development");

    const listed = listSops(opts(home, repo));
    const row = listed.find((s) => s.id === "development");
    expect(row?.source).toBe("project");
    expect(row?.overridden).toBe(true);
  });

  it("creates, updates, duplicates, deletes, and sets default", () => {
    const home = makeTempDir();
    ensureStarterSops(opts(home));
    const created = createSop(
      {
        id: "hotfix",
        name: "Hotfix",
        description: "urgent",
        requires: ["screenshots"],
        delivery_mode: "on_demand",
        body: "fix now",
      },
      opts(home),
    );
    expect(created.id).toBe("hotfix");
    expect(created.delivery_mode).toBe("on_demand");
    expect(() =>
      createSop({ id: "hotfix", name: "Dup", body: "nope" }, opts(home)),
    ).toThrowError(AxiError);

    const updated = updateSop(
      {
        id: "hotfix",
        name: "Hotfix+",
        description: "still urgent",
        body: "fix harder",
        delivery_mode: "inbox",
      },
      opts(home),
    );
    expect(updated.name).toBe("Hotfix+");
    expect(updated.body).toContain("fix harder");
    expect(updated.delivery_mode).toBe("inbox");

    const copy = duplicateSop("hotfix", opts(home));
    expect(copy.id).toBe("hotfix-copy");
    expect(copy.body).toContain("fix harder");
    expect(copy.delivery_mode).toBe("inbox");

    const set = setDefaultSop("hotfix", opts(home));
    expect(set.default_sop).toBe("hotfix");
    expect(loadConfig(opts(home)).config.default_sop).toBe("hotfix");
    expect(listSops(opts(home))[0]?.id).toBe("hotfix");
    expect(listSops(opts(home))[0]?.isDefault).toBe(true);

    const cleared = setDefaultSop(null, opts(home));
    expect(cleared.default_sop).toBeUndefined();
    expect(loadConfig(opts(home)).config.default_sop).toBeUndefined();

    setDefaultSop("hotfix", opts(home));
    const deleted = deleteSop("hotfix", opts(home));
    expect(deleted.clearedDefault).toBe(true);
    expect(() => getSop("hotfix", opts(home))).toThrowError(AxiError);
    expect(loadConfig(opts(home)).config.default_sop).toBeUndefined();
  });

  it("rejects creating an SOP with a traversal id", () => {
    const home = makeTempDir();
    expect(() =>
      createSop({ id: "../config", name: "Evil", body: "x" }, opts(home)),
    ).toThrowError(AxiError);
    expect(existsSync(join(home, ".config", "crew-axi", "config.yaml"))).toBe(false);
  });
});

describe("immutable spawn snapshot", () => {
  it("writes jobs/<root_id>.sop.md and ignores later SOP edits", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    ensureStarterSops(opts(home));
    const before = getSop("bugfix", opts(home));
    const { path, sop } = snapshotResolvedSop("bugfix", "c-9", store, opts(home));
    expect(path).toBe(join(home, "state", "jobs", "c-9.sop.md"));
    expect(existsSync(path)).toBe(true);
    expect(sop.id).toBe("bugfix");
    expect(sop.delivery_mode).toBe("inbox");
    expect(readFileSync(path, "utf8")).toBe(before.markdown);
    expect(readFileSync(path, "utf8")).toContain("delivery_mode: inbox");

    updateSop(
      {
        id: "bugfix",
        name: "Bugfix rewritten",
        body: "new instructions",
        delivery_mode: "direct",
      },
      opts(home),
    );
    expect(readJobSopSnapshot("c-9", store)).toBe(before.markdown);
    expect(parseSopMarkdown(readJobSopSnapshot("c-9", store)!).delivery_mode).toBe("inbox");
    expect(getSop("bugfix", opts(home)).body).toContain("new instructions");
    expect(getSop("bugfix", opts(home)).delivery_mode).toBe("direct");
  });

  it("rejects snapshot path traversal", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    expect(() => writeJobSopSnapshot("../escape", "hello", store)).toThrowError(AxiError);
    expect(() => writeJobSopSnapshot("c-1/../../x", "# sop", store)).toThrowError(AxiError);
  });

  it("snapshotSopForJob writes a delivery_mode override into the frozen snapshot", () => {
    const home = makeTempDir();
    const store = new JobStore({ homeDir: home, stateDir: join(home, "state") });
    ensureStarterSops(opts(home));
    const { path, sop } = snapshotSopForJob("development", "c-3", store, {
      ...opts(home),
      deliveryMode: "direct",
    });
    expect(sop.delivery_mode).toBe("direct");
    expect(getSop("development", opts(home)).delivery_mode).toBe("inbox");
    expect(readFileSync(path, "utf8")).toContain("delivery_mode: direct");
    expect(parseSopMarkdown(readJobSopSnapshot("c-3", store)!).delivery_mode).toBe("direct");
  });
});
