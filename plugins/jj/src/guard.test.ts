import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand, decide, findJjRoot, splitCommands } from "./guard.ts";
import { announcement } from "./announce.ts";

const mkRepo = (withJj: boolean) => {
  const root = mkdtempSync(join(tmpdir(), "jjguard-"));
  if (withJj) mkdirSync(join(root, ".jj"));
  return root;
};

describe("findJjRoot", () => {
  it("finds .jj at the root itself", () => {
    const root = mkRepo(true);
    expect(findJjRoot(root)).toBe(root);
  });

  it("finds .jj in an ancestor", () => {
    const root = mkRepo(true);
    const deep = join(root, "a", "b");
    mkdirSync(deep, { recursive: true });
    expect(findJjRoot(deep)).toBe(root);
  });

  it("returns null for a plain git repo", () => {
    const root = mkRepo(false);
    mkdirSync(join(root, ".git"));
    expect(findJjRoot(root)).toBeNull();
  });
});

describe("splitCommands", () => {
  it("splits chains and strips cd", () => {
    expect(splitCommands("cd sub && git commit -m x")).toEqual(["git commit -m x"]);
    expect(splitCommands("jj st; git add -A | cat")).toEqual(["jj st", "git add -A", "cat"]);
  });

  it("unwraps sh -c", () => {
    expect(splitCommands(`sh -c "git commit -m x"`)).toContain("git commit -m x");
  });
});

describe("classifyCommand deny", () => {
  const denied = [
    "git add -A",
    "git commit -m x",
    "git commit --amend --no-edit",
    "git stash",
    "cd sub && git commit -m x",
    `bash -c 'git commit -m x'`,
  ];
  for (const command of denied) {
    it(`denies ${command}`, () => {
      expect(classifyCommand(command).kind).toBe("deny");
    });
  }

  it("wins over an earlier allow", () => {
    expect(classifyCommand("jj st && git commit -m x").kind).toBe("deny");
  });
});

describe("classifyCommand allow", () => {
  const allowed = [
    "git log --oneline",
    "git diff HEAD~1",
    "git show ovv",
    "git status",
    "grep -rn 'git commit' docs/",
    "echo git commit",
    "jj status",
    "ls",
  ];
  for (const command of allowed) {
    it(`allows ${command}`, () => {
      expect(classifyCommand(command).kind).toBe("allow");
    });
  }
});

describe("classifyCommand ask", () => {
  const asks = ["git fetch", "git pull --rebase", "jj git fetch", "jj edit qkx"];
  for (const command of asks) {
    it(`asks for ${command}`, () => {
      expect(classifyCommand(command).kind).toBe("ask");
    });
  }

  it("allows git remote and jj git push", () => {
    expect(classifyCommand("git remote -v").kind).toBe("allow");
    expect(classifyCommand("jj git push").kind).toBe("allow");
  });
});

describe("classifyCommand reasons", () => {
  it("explains the fetch ask", () => {
    expect(classifyCommand("jj git fetch")).toMatchObject({ kind: "ask", reason: expect.stringContaining("bookmarks") });
  });
  it("explains the jj edit ask", () => {
    expect(classifyCommand("jj edit qkx")).toMatchObject({ kind: "ask", reason: expect.stringContaining("jj new") });
  });
});

describe("decide", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);

  it("blocks git commit in a jj repo", () => {
    expect(decide("git commit -m x", jjRepo).kind).toBe("deny");
  });
  it("allows git commit outside a jj repo", () => {
    expect(decide("git commit -m x", gitRepo).kind).toBe("allow");
  });
});

describe("announcement", () => {
  it("says the checkout is jj-managed, that git writes are refused, and names the skill", () => {
    const text = announcement();
    expect(text).toContain("jj-managed");
    expect(text).toContain("refused");
    expect(text).toContain("`jj` skill");
  });
});

describe("review fixes: quoting, heredocs, subshells, flags", () => {
  it("allows git writes quoted as data", () => {
    expect(classifyCommand('grep -E "foo|git commit -m" docs/').kind).toBe("allow");
    expect(classifyCommand('echo "a; git commit -m b"').kind).toBe("allow");
    expect(classifyCommand(`jj describe -m "subject\n\ngit commit -m x"`).kind).toBe("allow");
  });

  it("ignores heredoc bodies", () => {
    const command = "cat <<'EOF' > notes.md\ngit commit -m x\nEOF\n";
    expect(classifyCommand(command).kind).toBe("allow");
  });

  it("denies inside a subshell", () => {
    expect(classifyCommand("(git commit -m x)").kind).toBe("deny");
    expect(classifyCommand("(cd sub && git stash)").kind).toBe("deny");
    expect(classifyCommand("echo $(git commit -m x)").kind).toBe("deny");
  });

  it("denies inside a chained sh -c", () => {
    expect(classifyCommand('sh -c "git commit -m x && echo ok"').kind).toBe("deny");
    expect(classifyCommand('bash -c "echo ok && git stash"').kind).toBe("deny");
  });

  it("sees through global flags before the subcommand", () => {
    expect(classifyCommand("git -C sub commit -m x").kind).toBe("deny");
    expect(classifyCommand("git --no-pager commit -m x").kind).toBe("deny");
    expect(classifyCommand("jj -R . edit qkx").kind).toBe("ask");
    expect(classifyCommand("git --no-pager log --oneline").kind).toBe("allow");
  });
});

describe("review fixes: multi-line quoted description", () => {
  it("keeps a quoted description containing a newline intact", () => {
    const command = `jj describe -m "subject

git commit -m x"`;
    expect(classifyCommand(command).kind).toBe("allow");
  });
});

describe("extended mutators", () => {
  const mutators = [
    "git reset --hard",
    "git reset HEAD~1",
    "git checkout -- .",
    "git checkout -b feature",
    "git switch main",
    "git restore f.txt",
    "git rebase -i main",
    "git merge other",
    "git cherry-pick abc123",
    "git revert abc123",
    "git clean -fd",
    "git rm f.txt",
    "git mv a b",
    "git branch -D feature",
    "git branch --delete feature",
  ];
  for (const command of mutators) {
    it(`denies ${command}`, () => {
      expect(classifyCommand(command).kind).toBe("deny");
    });
  }

  it("still allows read-only branch and stash inspection", () => {
    expect(classifyCommand("git branch").kind).toBe("allow");
    expect(classifyCommand("git branch -a").kind).toBe("allow");
    expect(classifyCommand("git branch -v").kind).toBe("allow");
    expect(classifyCommand("git branch --show-current").kind).toBe("allow");
    expect(classifyCommand("git branch --contains abc123").kind).toBe("allow");
    expect(classifyCommand("git branch --sort=-creatordate").kind).toBe("allow");
    expect(classifyCommand('git branch --list "feat*"').kind).toBe("allow");
    expect(classifyCommand("git stash list").kind).toBe("allow");
    expect(classifyCommand("git stash show").kind).toBe("allow");
  });

  it("denies branch creation and renaming", () => {
    expect(classifyCommand("git branch feature").kind).toBe("deny");
    expect(classifyCommand("git branch feature main").kind).toBe("deny");
    expect(classifyCommand("git branch -m old new").kind).toBe("deny");
    expect(classifyCommand("git branch -f feature main").kind).toBe("deny");
    expect(classifyCommand("git branch --track feature origin/main").kind).toBe("deny");
  });
});
