import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand, decide, findJjRoot, splitCommands, splitCommandsWithDirs } from "./guard.ts";
import { announcement } from "./announce.ts";

const mkRepo = (withJj: boolean) => {
  const root = mkdtempSync(join(tmpdir(), "jjguard-"));
  if (withJj) mkdirSync(join(root, ".jj"));
  return root;
};

describe("findJjRoot", () => {
  it("finds .jj at the root itself", () => {
    const root = mkRepo(true);
    expect(findJjRoot(root)).toBe(realpathSync(root));
  });

  it("finds .jj in an ancestor", () => {
    const root = mkRepo(true);
    const deep = join(root, "a", "b");
    mkdirSync(deep, { recursive: true });
    expect(findJjRoot(deep)).toBe(realpathSync(root));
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

describe("decide follows the directory each command runs in", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);

  it("allows a git write in a plain repo reached by cd from a jj checkout", () => {
    expect(decide(`cd ${gitRepo} && git add README.md`, jjRepo).kind).toBe("allow");
  });

  it("denies a git write in a jj checkout reached by cd from a plain repo", () => {
    expect(decide(`cd ${jjRepo} && git commit -m x`, gitRepo).kind).toBe("deny");
  });

  it("follows cd inside a subshell", () => {
    expect(decide(`(cd ${jjRepo} && git commit -m x)`, gitRepo).kind).toBe("deny");
  });

  it("restores the directory after a subshell", () => {
    expect(decide(`(cd ${gitRepo} && true); git add README.md`, jjRepo).kind).toBe("deny");
  });

  it("resolves a relative cd against the directory it runs in", () => {
    const parent = mkdtempSync(join(tmpdir(), "jjguard-relative-"));
    mkdirSync(join(parent, "plain"));
    mkdirSync(join(parent, "work", ".jj"), { recursive: true });
    expect(decide("cd ../plain && git add x", join(parent, "work")).kind).toBe("allow");
  });

  it("keeps the current directory when the cd target cannot be known", () => {
    expect(decide("cd /nope-does-not-exist-8fc2 && git add x", jjRepo).kind).toBe("deny");
    expect(decide("cd $(mktemp -d) && git add x", jjRepo).kind).toBe("deny");
    expect(decide("cd && git add x", jjRepo).kind).toBe("deny");
  });

  it("follows cd inside sh -c", () => {
    expect(decide(`sh -c "cd ${jjRepo} && git commit -m x"`, gitRepo).kind).toBe("deny");
  });

  it("does not let a cd inside a pipeline leak into the next command", () => {
    expect(decide(`cd ${gitRepo} | cat; git add x`, jjRepo).kind).toBe("deny");
  });

  it("still denies a git write after a cd that stays in the jj checkout", () => {
    const sub = join(jjRepo, "sub");
    mkdirSync(sub);
    expect(decide("cd sub && git add x", jjRepo).kind).toBe("deny");
  });
});

describe("review: shell shapes that hid a git write", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);
  const file = join(gitRepo, "file.txt");
  writeFileSync(file, "x");
  const danger = (command: string) => decide(command, jjRepo).kind;

  it("ignores a cd at the end of a pipeline", () => {
    expect(danger(`true | cd ${gitRepo} && git add x`)).toBe("deny");
  });

  it("does not follow a cd whose target is a file", () => {
    expect(danger(`cd ${file}; git add x`)).toBe("deny");
  });

  it("does not carry a conditional cd past its list", () => {
    expect(danger(`test -f /nope-8fc2 && cd ${gitRepo}; git add x`)).toBe("deny");
  });

  it("asks when a cd hides behind a loop keyword", () => {
    expect(decide(`for x in 1; do cd ${jjRepo}; done && git add x`, gitRepo).kind).toBe("ask");
  });

  it("judges git -C by the repo it names", () => {
    expect(danger(`cd /tmp && git -C ${jjRepo} commit -m x`)).toBe("deny");
    expect(decide(`git -C ${jjRepo} commit -m x`, gitRepo).kind).toBe("deny");
    expect(decide(`git -C ${gitRepo} commit -m x`, jjRepo).kind).toBe("allow");
  });

  it("does not let --work-tree alone move the repo", () => {
    // git still discovers the repo from the directory it runs in.
    expect(decide(`git --work-tree=${jjRepo} commit -m x`, gitRepo).kind).toBe("allow");
    expect(decide(`git --work-tree=${gitRepo} commit -m x`, jjRepo).kind).toBe("deny");
    expect(decide(`git --git-dir=${jjRepo} --work-tree=${gitRepo} commit -m x`, gitRepo).kind).toBe("deny");
  });

  it("judges jj -R by the repo it names", () => {
    expect(decide(`jj -R ${jjRepo} edit qkx`, gitRepo).kind).toBe("ask");
  });

  it("asks when the named repo cannot be resolved", () => {
    expect(decide("git -C $REPO commit -m x", gitRepo).kind).toBe("ask");
  });

  it("classifies inside a brace group", () => {
    expect(danger("{ git commit -m x; }")).toBe("deny");
  });

  it("splits on a background ampersand", () => {
    expect(danger("echo hi & git commit -m x")).toBe("deny");
  });

  it("splits on |&", () => {
    expect(danger("cat f |& git add x")).toBe("deny");
  });

  it("walks sh with an option cluster", () => {
    expect(danger("sh -ec 'git add x'")).toBe("deny");
  });

  it("walks sh -c past a trailing redirect", () => {
    expect(danger("bash -lc 'git add x' > out")).toBe("deny");
  });

  it("treats a heredoc fed to an interpreter as code", () => {
    expect(danger("bash <<'EOF'\ngit commit -m x\nEOF")).toBe("deny");
  });

  it("follows cd with flags", () => {
    expect(decide(`cd -P ${jjRepo} && git add x`, gitRepo).kind).toBe("deny");
  });

  it("classifies a path-qualified git", () => {
    expect(danger("/usr/bin/git commit -m x")).toBe("deny");
  });

  it("looks through privilege wrappers", () => {
    expect(danger("sudo git commit -m x")).toBe("deny");
  });

  it("asks when the directory change cannot be read", () => {
    expect(decide("cd $DIR && git add x", gitRepo).kind).toBe("ask");
  });

  it("still allows a plain repo reached by cd", () => {
    expect(danger(`cd ${gitRepo} && git add x`)).toBe("allow");
  });
});

describe("review round two: compound shapes and wrappers", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);
  const danger = (command: string) => decide(command, jjRepo).kind;

  it("does not carry a conditional cd past an || exit", () => {
    expect(danger(`false && cd ${gitRepo} || git add x`)).toBe("deny");
  });

  it("classifies a write inside an if or loop body", () => {
    expect(danger("if true; then git add -A; fi")).toBe("deny");
    expect(danger("for f in *; do git commit -m x; done")).toBe("deny");
  });

  it("does not trust a cd in a function body", () => {
    expect(danger(`f() { cd ${gitRepo}; }; git add x`)).toBe("deny");
  });

  it("does not trust a cd in a case arm", () => {
    expect(danger(`case x in q) cd ${gitRepo};; esac; git add x`)).toBe("deny");
  });

  it("does not read a case subject as the program", () => {
    expect(danger('case "$s" in completed/*) echo "$s"; break;; esac')).toBe("allow");
    expect(danger('case "$s" in q) git add x;; esac')).toBe("deny");
  });

  it("keeps a backgrounded cd out of the shell", () => {
    expect(danger(`cd ${gitRepo} & git add x`)).toBe("deny");
  });

  it("keeps a brace group inside a pipeline out of the shell", () => {
    expect(danger(`{ cd ${gitRepo}; } | cat; git add x`)).toBe("deny");
  });

  it("reads a quoted subcommand", () => {
    expect(danger('git "add" x')).toBe("deny");
    expect(danger("git 'commit' -m x")).toBe("deny");
  });

  it("does not let a git env override hide the repo", () => {
    expect(decide(`GIT_DIR=${jjRepo} GIT_WORK_TREE=${jjRepo} git add x`, gitRepo).kind).toBe("deny");
  });

  it("walks an eval payload", () => {
    expect(danger("eval 'git add x'")).toBe("deny");
  });

  it("walks a shell option that takes an argument", () => {
    expect(danger("bash -o pipefail -c 'git add x'")).toBe("deny");
    expect(danger("/bin/bash -c 'git add x'")).toBe("deny");
  });

  it("does not swallow the program on a wrapper flag", () => {
    expect(danger("time -p git commit -m x")).toBe("deny");
    expect(danger("xargs -r git add")).toBe("deny");
    expect(danger("xargs -I{} git add {}")).toBe("deny");
    expect(danger("timeout -s KILL 5 git commit -m x")).toBe("deny");
  });

  it("judges a wrapper that changes directory by that directory", () => {
    expect(decide(`env -C ${jjRepo} git commit -m x`, gitRepo).kind).toBe("deny");
  });

  it("carries uncertainty into a shell payload", () => {
    expect(decide(`cd $DIR && bash -c 'git add x'`, gitRepo).kind).toBe("ask");
  });

  it("keeps the deny when the named repo cannot be resolved from a jj checkout", () => {
    expect(danger("git -C $REPO commit -m x")).toBe("deny");
  });

  it("does not allow two different named repos", () => {
    expect(decide(`git --git-dir=${jjRepo} --work-tree=${gitRepo} commit -m x`, gitRepo).kind).not.toBe("allow");
  });

  it("does not ask after an unconditional cd in a new list", () => {
    expect(decide(`echo hi; cd ${gitRepo}; git add x`, gitRepo).kind).toBe("allow");
  });

  it("reads cd with a bare --", () => {
    expect(danger(`cd -- ${gitRepo} && git add x`)).toBe("allow");
  });

  it("joins a continued line", () => {
    expect(danger("git \\\nadd x")).toBe("deny");
  });

  it("asks about a git write inside find -exec", () => {
    expect(danger("find . -name '*.md' -exec git add {} \\;")).toBe("ask");
  });

  it("reads a glued -C", () => {
    expect(decide(`git -C${jjRepo} commit -m x`, gitRepo).kind).toBe("deny");
  });

  it("finds a jj repo flag after the subcommand", () => {
    expect(decide(`jj edit -R ${jjRepo} qkx`, gitRepo).kind).toBe("ask");
  });
});

describe("review round three: quoting, braces and wrappers", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);
  const danger = (command: string) => decide(command, jjRepo).kind;

  it("walks a backtick substitution", () => {
    expect(danger("`git add x`")).toBe("deny");
  });

  it("strips an env assignment whose value is quoted", () => {
    expect(danger('GIT_AUTHOR_NAME="A B" git commit -m x')).toBe("deny");
  });

  it("keeps a brace group's cd in the shell", () => {
    expect(decide(`{ cd ${jjRepo}; }; git add x`, gitRepo).kind).toBe("deny");
    expect(danger(`{ cd ${gitRepo}; }; git add x`)).toBe("allow");
  });

  it("classifies a write that also mentions cd", () => {
    expect(danger("git add cd")).toBe("deny");
  });

  it("reads GIT_DIR behind a wrapper", () => {
    expect(decide(`env GIT_DIR=${jjRepo} git add x`, gitRepo).kind).toBe("deny");
  });

  it("does not mistake an env assignment for a jj call", () => {
    const parent = mkRepo(false);
    const jjNamed = join(parent, "jj");
    mkdirSync(join(jjNamed, ".jj"), { recursive: true });
    expect(decide(`env GIT_DIR=${jjNamed} git add x`, parent).kind).toBe("deny");
  });

  it("finds git behind a wrapper flag it does not know", () => {
    expect(danger("watch -n 5 git add x")).toBe("deny");
    expect(danger("strace -o log git add x")).toBe("deny");
    expect(danger("time -o build.log git commit -m x")).toBe("deny");
  });

  it("asks about a wrapped git whose subcommand comes from stdin", () => {
    expect(danger("echo add | xargs git")).toBe("ask");
  });

  it("keeps an unquoted heredoc body", () => {
    expect(danger("cat <<EOF\n$(git add x)\nEOF")).toBe("deny");
  });

  it("does not read a redirection as the program", () => {
    expect(danger(">/dev/null git add x")).toBe("deny");
  });

  it("asks when the program is a variable", () => {
    expect(danger("$GIT add x")).toBe("ask");
  });
});

describe("splitCommandsWithDirs", () => {
  it("carries the directory and the uncertainty", () => {
    const plain = mkRepo(false);
    const jj = mkRepo(true);
    const known = splitCommandsWithDirs(`cd ${plain} && git add x`, jj);
    expect(known.map((s) => [s.command, s.cwd, s.uncertain])).toEqual([["git add x", plain, false]]);
    const unknown = splitCommandsWithDirs("cd $X && git add x", jj);
    expect(unknown.map((s) => s.uncertain)).toEqual([true]);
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

describe("review fixes: quiet wrappers and assignment fragments", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);
  const danger = (command: string) => decide(command, jjRepo);

  it("allows a wrapper whose program is written out", () => {
    const commands = [
      "pgrep -x noido | xargs -r kill -INT",
      "time cargo test 2>&1 | tail -5",
      "env FOO=1 cargo build",
      "nohup ./server &",
      "command -v bun",
      "timeout 5 ./server",
      "sudo -u root cargo test",
      "watch -n 1 cargo test",
      "command -v git",
      "time git",
    ];
    for (const command of commands) {
      expect([command, danger(command).kind]).toEqual([command, "allow"]);
    }
  });

  it("allows a wrapper that only looks a name up", () => {
    const commands = [
      "command -v $tool",
      'command -v "$tool"',
      "command -V $tool",
      "command -pv $tool",
      "timeout 5 command -v $tool",
      "for t in samply perf; do command -v $t >/dev/null || echo missing; done",
    ];
    for (const command of commands) {
      expect([command, danger(command).kind]).toEqual([command, "allow"]);
    }
    // A substitution still runs, so a git write inside one is judged on its own.
    expect(danger("command -v $(git add .)").kind).toBe("deny");
  });

  it("still asks when a wrapper hides the program", () => {
    const commands = [
      "nohup $CMD &",
      'time "$CMD" build',
      "watch -n 1 'git add .'",
      "xargs $PROG foo",
      "coproc $CMD",
      "echo add | time xargs git",
      "command $PROG",
      "command -p $PROG",
    ];
    for (const command of commands) {
      expect([command, danger(command).kind]).toEqual([command, "ask"]);
    }
  });

  it("allows the assignment fragment an unquoted substitution leaves behind", () => {
    expect(danger("pid=$(pgrep -x noido | head -1); echo $pid").kind).toBe("allow");
    expect(danger("dir=$HOME/src; ls $dir").kind).toBe("allow");
  });

  it("still judges the command inside an unquoted substitution", () => {
    expect(danger("pid=$(git add .)").kind).toBe("deny");
  });

  it("judges the command inside a quoted assignment", () => {
    expect(danger('x="$(git)"').kind).toBe("allow");
    expect(danger('x="$(git add .)"').kind).toBe("deny");
  });

  it("keeps the wrapped-git and find -exec asks", () => {
    expect(danger("echo add | xargs git").kind).toBe("ask");
    expect(danger("$GIT add x").kind).toBe("ask");
    expect(danger("find . -name '*.md' -exec git add {} \\;").kind).toBe("ask");
  });

  it("walks the command an env split string carries", () => {
    expect(danger("env -S 'git add .'").kind).toBe("deny");
    expect(danger("env --split-string='git add .'").kind).toBe("deny");
    expect(danger("env -Sgit add .").kind).toBe("deny");
    expect(danger("env -S 'cargo build'").kind).toBe("allow");
  });

  it("skips the coproc name but not a hidden program", () => {
    expect(danger("coproc JOBS $GITCMD").kind).toBe("ask");
    expect(danger("coproc git add x").kind).toBe("deny");
  });

  it("asks when a hidden program precedes a bare wrapped git", () => {
    expect(danger("nohup $CMD git").kind).toBe("ask");
  });

  it("keeps the program behind a time format flag", () => {
    expect(danger("time -f 'real %E' cargo test").kind).toBe("allow");
  });

  it("treats backticks in single quotes as data", () => {
    expect(danger("x='`ls`'").kind).toBe("allow");
  });

  it("names the actual uncertainty in each reason", () => {
    const hidden = decide("nohup $CMD &", jjRepo);
    expect(hidden.kind).toBe("ask");
    if (hidden.kind !== "ask") throw new Error("unreachable");
    expect(hidden.reason).toContain("program");
    expect(hidden.reason).not.toContain("directory change");
    expect(decide("echo add | xargs git", jjRepo)).toMatchObject({
      kind: "ask",
      reason: expect.stringContaining("subcommand"),
    });
    expect(decide("find . -name '*.md' -exec git log {} \\;", jjRepo)).toMatchObject({
      kind: "ask",
      reason: expect.stringContaining("-exec"),
    });
    expect(decide("cd $DIR && git add x", gitRepo)).toMatchObject({
      kind: "ask",
      reason: expect.stringContaining("directory change"),
    });
  });
});

describe("review fixes: substitutions inside quoted words", () => {
  const jjRepo = mkRepo(true);
  const gitRepo = mkRepo(false);
  const danger = (command: string) => decide(command, jjRepo).kind;

  it("denies a git write inside a quoted substitution", () => {
    expect(danger('x="$(git add .)"')).toBe("deny");
    expect(danger('echo "$(git add .)"')).toBe("deny");
    expect(danger('x="$(echo hi; git commit -m x)"')).toBe("deny");
  });

  it("denies a git write inside a nested quoted substitution", () => {
    expect(danger('echo "$(echo "$(git add .)")"')).toBe("deny");
  });

  it("allows a quoted substitution that runs no git write", () => {
    expect(danger('x="$(date)"')).toBe("allow");
    expect(danger('echo "$(date +%s)"')).toBe("allow");
    expect(danger('url="$(python3 -c "print(1)")"')).toBe("allow");
  });

  it("judges the substitution by the directory it changes into", () => {
    expect(decide(`x="$(cd ${gitRepo} && git add .)"`, jjRepo).kind).toBe("allow");
    expect(decide(`x="$(cd ${jjRepo} && git add .)"`, gitRepo).kind).toBe("deny");
  });

  it("keeps a loop body out of the program position", () => {
    // The shape that was declined: an assignment whose value holds a command
    // substitution with its own quoted argument.
    const command = [
      'for p in "a b" "c d"; do',
      '  url="$base/$(python3 -c "print(1)" "$p")"',
      '  echo "$p -> $url"',
      "done",
    ].join("\n");
    expect(danger(command)).toBe("allow");
  });

  it("keeps the declined download probe allowed", () => {
    const command = [
      "cd /tmp && mkdir -p mdprobe && cd mdprobe",
      'base="https://raw.githubusercontent.com/mlschmitt/classic-books-markdown/main"',
      'for p in "Leo Tolstoy/War and Peace.md" "Various/King James Bible.md"; do',
      '  url="$base/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$p")"',
      '  code=$(curl -sL -o "out.md" -w \'%{http_code} %{size_download}\' "$url")',
      '  echo "== $p -> HTTP/size: $code"',
      "  head -c 600 out.md; echo; echo \"---\"",
      "done",
      'echo "=== repo README/license"',
      'curl -sL "https://raw.githubusercontent.com/mlschmitt/classic-books-markdown/main/README.md" | head -40',
      'echo "=== llm-stack-book LICENSE"',
      'curl -sL "https://raw.githubusercontent.com/prakashkagitha/llm-stack-book/main/LICENSE" | head -5',
    ].join("\n");
    expect(danger(command)).toBe("allow");
  });

  it("does not split commands on a separator inside a substitution", () => {
    expect(splitCommands('x="$(f a; b)"')[0]).toBe('x="$(f a; b)"');
    expect(splitCommands("x=$(f a; b)")[0]).toBe("x=$(f a; b)");
  });

  it("still denies an unquoted substitution", () => {
    expect(danger("pid=$(git add .)")).toBe("deny");
    expect(danger("x=$(git add .) echo hi")).toBe("deny");
  });

  it("still asks when the program is a variable", () => {
    expect(danger('"$p"')).toBe("ask");
    expect(danger('"$p" arg')).toBe("ask");
  });
});

describe("fixes: a program the guard cannot read", () => {
  const jjRepo = mkRepo(true);
  const danger = (command: string) => decide(command, jjRepo).kind;

  it("asks when a substitution stands where the program goes", () => {
    expect(danger("$(command -v git) commit -m x")).toBe("ask");
    expect(danger("$(printf git) add x")).toBe("ask");
    expect(danger("nohup $(which git) commit")).toBe("ask");
  });

  it("still allows a substitution in the arguments", () => {
    expect(danger("cargo build $(pwd)")).toBe("allow");
    expect(danger("echo $(date)")).toBe("allow");
    expect(danger("jj log -r $(jj root)")).toBe("allow");
  });

  it("asks when -exec runs a program held in a variable", () => {
    expect(danger("find . -name '*.md' -exec $GIT commit {} \\;")).toBe("ask");
  });

  it("still allows -exec with a literal, harmless program", () => {
    expect(danger("find . -name '*.md' -exec printf '%s\\n' $HOME \\;")).toBe("allow");
  });

  it("reads a variable the same command assigned, and judges what it runs", () => {
    expect(danger("SCC=/tmp/x/scc; $SCC --version")).toBe("allow");
    expect(danger("dir=/tmp/src; $dir/run.sh")).toBe("allow");
    expect(danger("GIT=git; $GIT commit -m x")).toBe("deny");
    expect(danger("G=/usr/bin/git\n$G add .")).toBe("deny");
  });

  it("still asks about a variable it cannot read", () => {
    expect(danger("$GIT add x")).toBe("ask");
    expect(danger("G=$(which git); $G commit")).toBe("ask");
    expect(danger("GIT='git add'; $GIT")).toBe("ask");
  });
});
