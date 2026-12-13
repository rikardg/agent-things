#!/usr/bin/env -S zsh -f
# Tests for bin/ws against a throwaway jj repo and fake pool.
# Usage: ws-test.zsh [scratch-dir]

emulate zsh
setopt extended_glob
zmodload zsh/datetime
zmodload -F zsh/stat b:zstat
# A file's mtime in epoch seconds, on macOS and Linux alike.
mtime() { local -a st; zstat -A st +mtime $1 && print -r -- $st[1] }
# Run as from a plain terminal, even when started inside a Claude session.
unset CLAUDE_CODE_SESSION_ID

here=${0:A:h}
ws=$here/../bin/ws
root=${1:-$(mktemp -d)}
root=${root:A}
rm -rf $root/t && mkdir -p $root/t
cd $root/t

WS_PARENT=$root/t
WS_PRIMARY=$root/t/repo
WS_STATE=$root/t/.ws/repo   # test-local, used by lease()/field()
mkdir -p $WS_STATE
print -r -l -- 'base=trunk()' 'max_pool=3' 'idle_ttl=60' > $WS_STATE/config
export JJ_CONFIG=$root/t/jjconfig.toml
print -r -- '[user]
name = "ws test"
email = "ws@test"' > $JJ_CONFIG

jj git init --colocate -q repo 2>/dev/null || jj git init --colocate repo >/dev/null 2>&1
print hello > repo/file && jj -R repo commit -m base >/dev/null 2>&1
jj -R repo bookmark create main -r @- >/dev/null 2>&1
print -r -- '[revset-aliases]
"trunk()" = "main"' >> $JJ_CONFIG
jj -R repo workspace add --name repo-2 repo-2 >/dev/null 2>&1
jj -R repo workspace add --name repo-docs repo-docs >/dev/null 2>&1
cd $root/t/repo  # human commands find the pool from $PWD

fails=0
ok() { print -r -- "ok   $1" }
bad() { print -r -- "FAIL $1${2:+: $2}"; (( fails++ )) }
check() {  # desc expected actual
  [[ $2 == $3 ]] && ok $1 || bad $1 "expected [$2] got [$3]"
}
lease() { cat $WS_STATE/leases/$1 2>/dev/null }
field() { lease $1 | sed -n "s/^$2=//p" }

# Long-lived stand-ins for a Claude process and a human shell.
sleep 600 >/dev/null 2>&1 & agent1=$!
sleep 600 >/dev/null 2>&1 & agent2=$!
sleep 600 >/dev/null 2>&1 & shell1=$!
trap 'kill $agent1 $agent2 $shell1 2>/dev/null' EXIT

create() {  # pid session name
  print -r -- "{\"session_id\":\"$2\",\"name\":\"$3\",\"cwd\":\"$WS_PRIMARY\"}" |
    CLAUDE_PID=$1 $ws hook-create 2>/dev/null
}

# --- agent claims ---
p=$(create $agent1 s1 task-a)
check "create claims first pool ws" $root/t/repo-2 $p
check "lease records session" s1 "$(field repo-2 session)"

p=$(create $agent2 s2 task-b)
check "second agent grows pool" $root/t/repo-3 $p

p=$(create $agent1 s1 sub-1)
check "second claim from same process gets its own ws" $root/t/repo-4 $p

sleep 600 >/dev/null 2>&1 & agent4=$!
p=$(create $agent4 s4 task-d); rc=$?
check "full pool fails" 1 $rc
kill $agent4

# --- heartbeat covers every lease of the session ---
touch -t 202001010000 $WS_STATE/leases/repo-2 $WS_STATE/leases/repo-4
print -r -- '{"session_id":"s1","cwd":"'$WS_PRIMARY'"}' | $ws hook-heartbeat
for n in repo-2 repo-4; do
  age=$(( EPOCHSECONDS - $(mtime $WS_STATE/leases/$n) ))
  check "heartbeat touches $n" yes $([[ $age -lt 5 ]] && print yes || print no)
done

# --- a subagent finishing releases only its own ws ---
print -r -- "{\"session_id\":\"s1\",\"worktree_path\":\"$root/t/repo-4\"}" | CLAUDE_PID=$agent1 $ws hook-remove
check "subagent remove releases its ws" "" "$(lease repo-4)"
check "subagent remove keeps parent's" s1 "$(field repo-2 session)"

# --- a live holder's name is not reclaimed ---
sleep 600 >/dev/null 2>&1 & agent3=$!
p=$(create $agent3 s3 task-b)
check "same name, live holder: new ws" $root/t/repo-4 $p
kill $agent3; wait $agent3 2>/dev/null

# --- stale by dead pid, reclaim by name ---
kill $agent2; wait $agent2 2>/dev/null
sleep 600 >/dev/null 2>&1 & agent2=$!
p=$(create $agent2 s2c task-b)
check "reclaim by name after pid died" $root/t/repo-3 $p

# --- labelled workspaces are never auto-assigned ---
check "labelled not leased" "" "$(lease repo-docs)"

# --- TTL expiry frees ws for others ---
touch -t 202001010000 $WS_STATE/leases/repo-2
sleep 600 >/dev/null 2>&1 & agent5=$!
p=$(create $agent5 s5 task-e)
check "idle lease is taken over" $root/t/repo-2 $p

# --- wake-up check: reassigned ---
out=$(print -r -- "{\"session_id\":\"s1\",\"cwd\":\"$root/t/repo-2/sub\"}" | CLAUDE_PID=$agent1 $ws hook-check)
check "check reports reassignment" yes $([[ $out == *reassigned* ]] && print yes || print no)
check "check keeps new holder" s5 "$(field repo-2 session)"

# --- wake-up check: own stale lease is retaken ---
kill $agent5; wait $agent5 2>/dev/null
out=$(print -r -- "{\"session_id\":\"s1\",\"cwd\":\"$root/t/repo-2\"}" | CLAUDE_PID=$agent1 $ws hook-check)
check "check silent when retaking" "" "$out"
check "check retakes stale lease" s1 "$(field repo-2 session)"

# --- wake-up check outside the pool is a no-op ---
out=$(print -r -- "{\"session_id\":\"s9\",\"cwd\":\"$WS_PRIMARY\"}" | $ws hook-check)
check "check no-op in primary" "" "$out$(lease default)"

# --- the primary checkout is the control plane ---
out=$(print -r -- "{\"session_id\":\"s9\",\"cwd\":\"$WS_PRIMARY/sub\"}" | $ws hook-session-start)
check "session start in primary warns" yes $([[ $out == *EnterWorktree* ]] && print yes || print no)
out=$(print -r -- "{\"session_id\":\"s9\",\"cwd\":\"$root/t/repo-2\"}" | $ws hook-session-start)
check "session start in pool ws is silent" "" "$out"
out=$(print -r -- "{\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"$WS_PRIMARY/file\"}}" | $ws hook-guard)
check "edit in primary denied" deny "$(print -r -- $out | jq -r .hookSpecificOutput.permissionDecision)"
out=$(print -r -- "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$root/t/repo-2/file\"}}" | $ws hook-guard)
check "edit in pool ws allowed" "" "$out"
out=$(print -r -- "{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$WS_PRIMARY-2x/file\"}}" | $ws hook-guard)
check "edit in primary-prefixed sibling allowed" "" "$out"
$ws claim repo </dev/null >/dev/null 2>&1; check "primary cannot be claimed" 1 $?
$ws claim default </dev/null >/dev/null 2>&1; check "default cannot be claimed" 1 $?
check "ls shows primary as control" 1 $($ws | grep -c '^repo  *control ')

# --- remove releases only own lease ---
print -r -- "{\"session_id\":\"other\",\"worktree_path\":\"$root/t/repo-3\"}" | CLAUDE_PID=$$ $ws hook-remove
check "remove ignores foreign lease" s2c "$(field repo-3 session)"
print -r -- "{\"session_id\":\"s2c\",\"worktree_path\":\"$root/t/repo-3\"}" | $ws hook-remove
check "remove releases own lease" "" "$(lease repo-3)"
check "remove deletes nothing" yes $([[ -e $root/t/repo-3/file ]] && print yes || print no)

# --- human ---
p=$(WS_HOLDER_PID=$shell1 $ws claim)
check "human claims free ws" $root/t/repo-3 $p
check "human lease kind" human "$(field repo-3 kind)"
p=$(WS_HOLDER_PID=$shell1 $ws claim)
check "human reclaim is idempotent" $root/t/repo-3 $p
p=$(WS_HOLDER_PID=$shell1 $ws claim docs --pin)
check "human claims labelled by name" $root/t/repo-docs $p
check "switching releases previous" "" "$(lease repo-3)"
check "pin recorded" 1 "$(field repo-docs pinned)"
touch -t 202001010000 $WS_STATE/leases/repo-docs
p=$(print n | WS_HOLDER_PID=$$ $ws claim docs </dev/null 2>/dev/null); rc=$?
check "pinned lease not stale; take refused without tty yes" 1 $rc
WS_HOLDER_PID=$shell1 $ws release 2>/dev/null
check "release" "" "$(lease repo-docs)"

# --- inside a Claude Code session, claim is refused: the lease would
# belong to the Bash tool's one-shot shell and go stale when it exits ---
out=$(CLAUDE_CODE_SESSION_ID=s9 WS_HOLDER_PID=$shell1 $ws claim 2>&1 >/dev/null); rc=$?
check "claim refused in a Claude session" 1 $rc
check "refusal points to EnterWorktree" yes $([[ $out == *EnterWorktree* ]] && print yes || print no)
check "refused claim leases nothing" 0 $(grep -l "^pid=$shell1\$" $WS_STATE/leases/* 2>/dev/null | wc -l | tr -d ' ')

# --- concurrent claims never share ---
sleep 600 >/dev/null 2>&1 & c1=$!; sleep 600 >/dev/null 2>&1 & c2=$!; sleep 600 >/dev/null 2>&1 & c3=$!
rm -f $WS_STATE/leases/*(N)
create $c1 k1 x > $root/t/c1 & w1=$!
create $c2 k2 y > $root/t/c2 & w2=$!
create $c3 k3 z > $root/t/c3 & w3=$!
wait $w1 $w2 $w3
got=$(cat $root/t/c1 $root/t/c2 $root/t/c3 | sort -u | wc -l | tr -d ' ')
check "parallel claims are distinct" 3 $got
kill $c1 $c2 $c3

# --- add / rm ---
rm -f $WS_STATE/leases/*(N)
out=$($ws add 2>&1); rc=$?
check "add refuses at cap" 1 $rc
$ws rm 4 2>/dev/null
check "rm removes dir" no $([[ -e $root/t/repo-4 ]] && print yes || print no)
check "rm forgets workspace" 0 $(jj -R $WS_PRIMARY workspace list | grep -c '^repo-4:')
$ws add 2>/dev/null
check "add creates next" yes $([[ -d $root/t/repo-4 ]] && print yes || print no)
p=$(create $agent1 s1 task-a)
$ws rm ${p:t} 2>/dev/null; rc=$?
check "rm refuses leased" 1 $rc

# --- park ---
parent() { jj -R $1 --ignore-working-copy log -r @- --no-graph -T 'commit_id' }
trunk=$(jj -R $WS_PRIMARY log -r 'trunk()' --no-graph -T 'commit_id')
check "trunk() is not root" no $([[ $trunk == 0## ]] && print yes || print no)
free=${${(f)"$($ws | awk '$2 == "free" {print $1}')"}[1]}
print wip > $root/t/$free/wip && jj -R $root/t/$free commit -m wip >/dev/null 2>&1
check "free ws starts off trunk()" yes $([[ $(parent $root/t/$free) != $trunk ]] && print yes || print no)
held_at=$(jj -R $p --ignore-working-copy log -r @ --no-graph -T 'commit_id')
$ws park 2>/dev/null; check "park all succeeds" 0 $?
check "park moves free ws to trunk()" $trunk "$(parent $root/t/$free)"
check "park all skips held ws" $held_at "$(jj -R $p --ignore-working-copy log -r @ --no-graph -T 'commit_id')"
$ws park ${p:t} 2>/dev/null; check "park refuses held" 1 $?
$ws park ${p:t} --force 2>/dev/null; check "park --force parks held" $trunk "$(parent $p)"
$ws park repo 2>/dev/null; check "park refuses the control plane" 1 $?
# park follows the configured base, not a hard-coded trunk()
jj -R $WS_PRIMARY new main -m other >/dev/null 2>&1 && jj -R $WS_PRIMARY bookmark create other -r @ >/dev/null 2>&1
other=$(jj -R $WS_PRIMARY log -r other --no-graph -T 'commit_id')
print -r -l -- 'base=other' 'max_pool=3' 'idle_ttl=60' > $WS_STATE/config
$ws park ${p:t} --force 2>/dev/null
check "park moves to the configured base" $other "$(parent $p)"
print -r -l -- 'base=trunk()' 'max_pool=3' 'idle_ttl=60' > $WS_STATE/config
$ws --help | grep -q 'trunk()'; check "help does not promise trunk()" 1 $?

$ws ls >/dev/null 2>&1; check "ls runs" 0 $?
$ws | grep -q WORKSPACE; check "plain ws lists" 0 $?
$ws bogus >/dev/null 2>&1; check "unknown command fails" 2 $?

# --- isolated subagents ---
rm -f $WS_STATE/leases/*(N)
p=$(create $agent1 s1 parent)
q=$(create $agent1 s1 agent-a0123456789abcdef)
check "subagent gets own ws" yes $([[ $p != $q ]] && print yes || print no)
check "subagent lease kind" subagent "$(field ${q:t} kind)"
touch -t 202001010000 $WS_STATE/leases/${p:t} $WS_STATE/leases/${q:t}
print -r -- '{"session_id":"s1","agent_id":"a0123456789abcdef","cwd":"'$WS_PRIMARY'"}' | $ws hook-heartbeat
age=$(( EPOCHSECONDS - $(mtime $WS_STATE/leases/${q:t}) ))
check "subagent heartbeat touches its lease" yes $([[ $age -lt 5 ]] && print yes || print no)
age=$(( EPOCHSECONDS - $(mtime $WS_STATE/leases/${p:t}) ))
check "subagent heartbeat skips parent's" yes $([[ $age -gt 5 ]] && print yes || print no)
print -r -- '{"session_id":"s1","cwd":"'$WS_PRIMARY'"}' | $ws hook-heartbeat
age=$(( EPOCHSECONDS - $(mtime $WS_STATE/leases/${p:t}) ))
check "parent heartbeat touches its lease" yes $([[ $age -lt 5 ]] && print yes || print no)
print -r -- '{"session_id":"s1","agent_id":"a0123456789abcdef","cwd":"'$WS_PRIMARY'"}' | $ws hook-subagent-stop
bad=$($ws | awk 'NR==1 {h=index($0, "HOLDER"); next} /^repo/ && (substr($0, h-1, 1) != " " || substr($0, h, 1) == " ") {n++} END {print n+0}')
check "ls columns aligned" 0 $bad
print -r -- '{"session_id":"s1","tool_name":"ExitWorktree","cwd":"'$WS_PRIMARY'"}' | $ws hook-heartbeat
check "ExitWorktree releases the session's ws" "" "$(lease ${p:t})"
check "subagent stop releases its ws" "" "$(lease ${q:t})"
$ws --help | grep -q 'ws rm'; check "help" 0 $?

# --- neutral control-plane queries ---
check "primary prints the primary checkout" "$WS_PRIMARY" "$($ws -C $root/t/repo-2 primary)"
$ws is-primary --path "$WS_PRIMARY/file"; check "is-primary accepts primary file" 0 $?
$ws is-primary --path "$WS_PRIMARY/sub/dir"; check "is-primary accepts primary subdir" 0 $?
$ws is-primary --path "$root/t/repo-2/file"; check "is-primary rejects pool ws" 1 $?
$ws is-primary --path "$WS_PARENT/${WS_PRIMARY:t}-2x/file"; check "is-primary rejects primary-prefixed sibling" 1 $?

# --- neutral session hold/release/touch ---
rm -f $WS_STATE/leases/*(N)
sleep 600 >/dev/null 2>&1 & np1=$!
sleep 600 >/dev/null 2>&1 & np2=$!
sleep 600 >/dev/null 2>&1 & np3=$!
sleep 600 >/dev/null 2>&1 & np4=$!
sleep 600 >/dev/null 2>&1 & np5=$!
trap 'kill $np1 $np2 $np3 $np4 $np5 2>/dev/null' EXIT

d=$($ws hold --session n1 --pid $np1 --name task-a)
check "hold claims first pool ws" "$root/t/repo-2" "$d"
check "hold records kind agent" agent "$(field repo-2 kind)"
check "hold records session" n1 "$(field repo-2 session)"
check "held returns the dir" "$root/t/repo-2" "$($ws held --session n1 --pid $np1)"
d=$($ws hold --session n1 --pid $np1 --name task-a)
check "hold is idempotent for the session" "$root/t/repo-2" "$d"
check "only one lease exists" 1 "$(ls $WS_STATE/leases | wc -l | tr -d ' ')"
d=$($ws hold --session n1 --pid $np2 --name task-a)
check "hold re-adopts by session after pid change" "$root/t/repo-2" "$d"
touch -t 202001010000 $WS_STATE/leases/repo-2
$ws touch --session n1 --pid $np2
age=$(( EPOCHSECONDS - $(mtime $WS_STATE/leases/repo-2) ))
check "touch heartbeats the lease" yes "$([[ $age -lt 5 ]] && print yes || print no)"
$ws release --session n1 --pid $np2
check "release frees the lease" "" "$(lease repo-2)"
$ws hold --session n9 --pid $np1 --name x >/dev/null
$ws hold --session n8 --pid $np2 --name y >/dev/null
$ws hold --session n7 --pid $np3 --name z >/dev/null
$ws hold --session n6 --pid $np4 --name w >/dev/null
out=$($ws hold --session n5 --pid $np5 --name v 2>&1); rc=$?
check "hold fails when the pool is full" 1 $rc

# --- neutral hold and the Claude hook never share a workspace ---
rm -f $WS_STATE/leases/*(N)
$ws hold --session x1 --pid $np1 --name p > $root/t/pi_claim & w4=$!
create $np2 cs claude > $root/t/cc_claim & w5=$!
wait $w4 $w5
got=$(cat $root/t/pi_claim $root/t/cc_claim | sort -u | wc -l | tr -d ' ')
check "hold and hook-create never share" 2 $got

# --- neutral check: adopt, held, reassigned, no-op ---
rm -f $WS_STATE/leases/*(N)
out=$($ws check --session c1 --pid $np1 --cwd "$root/t/repo-2/sub")
check "check adopts a free workspace" adopted "$(print -r -- $out | jq -r .state)"
check "check reports the path" "$root/t/repo-2" "$(print -r -- $out | jq -r .path)"
check "check adopts by writing a lease" c1 "$(field repo-2 session)"
out=$($ws check --session c1 --pid $np2 --cwd "$root/t/repo-2")
check "check reports held after pid change" held "$(print -r -- $out | jq -r .state)"
out=$($ws check --session c9 --pid $np2 --cwd "$WS_PRIMARY/sub")
check "check is a no-op in the primary" "" "$out"
print -r -l -- kind=agent pid=1 pidstart=x session=other name=t pinned=0 > $WS_STATE/leases/repo-2
sleep 600 >/dev/null 2>&1 & live1=$!
touch -t 202001010000 $WS_STATE/leases/repo-2
out=$($ws check --session c9 --pid $live1 --cwd "$root/t/repo-2")
check "check reclaims a stale foreign lease" adopted "$(print -r -- $out | jq -r .state)"
print -r -l -- kind=agent pid=$live1 "pidstart=$(LC_ALL=C ps -o lstart= -p $live1)" session=other name=t pinned=0 > $WS_STATE/leases/repo-2
out=$($ws check --session c9 --pid $np2 --cwd "$root/t/repo-2")
check "check reports reassignment" reassigned "$(print -r -- $out | jq -r .state)"
check "reassignment has a message" yes "$([[ -n $(print -r -- $out | jq -r '.message // empty') ]] && print yes || print no)"

# An empty --pid must not blank a healthy lease.
print -r -l -- kind=agent pid=$np1 "pidstart=$(LC_ALL=C ps -o lstart= -p $np1)" session=c1 name=t pinned=0 > $WS_STATE/leases/repo-2
out=$($ws check --session c1 --cwd "$root/t/repo-2")
check "check without --pid reports held" held "$(print -r -- $out | jq -r .state)"
check "check without --pid keeps the pid" $np1 "$(field repo-2 pid)"
check "check without --pid keeps the session" c1 "$(field repo-2 session)"

# --- discovery ---
mkdir -p $root/t/plain && jj git init --colocate $root/t/plain >/dev/null 2>&1
out=$(print -r -- "{\"cwd\":\"$root/t/plain\",\"tool_input\":{\"file_path\":\"$root/t/plain/f\"}}" | $ws hook-guard)
check "no config: guard silent" "" "$out"
out=$(print -r -- "{\"cwd\":\"$root/t/plain\"}" | $ws hook-session-start)
check "no config: session start silent" "" "$out"
out=$(print -r -- "{\"session_id\":\"z\",\"name\":\"t\",\"cwd\":\"$root/t/plain\"}" | $ws hook-heartbeat)
check "no config: heartbeat silent" "" "$out"
(cd $root/t/plain && $ws ls >/dev/null 2>&1); check "no config: human command fails" 1 $?

mkdir -p $root/t/repo-2/deep/er
check "deep cwd resolves" "$WS_PRIMARY" "$($ws -C $root/t/repo-2/deep/er primary)"
ln -sfn $root/t $root/link
check "symlinked cwd resolves" "$WS_PRIMARY" "$($ws -C $root/link/repo-2 primary)"
$ws is-primary --path "$root/link/repo/new/file"; check "symlinked new file in primary is primary" 0 $?

jj git init --colocate $root/t/my-app >/dev/null 2>&1
mkdir -p $root/t/.ws/my-app && : > $root/t/.ws/my-app/config
jj -R $root/t/my-app workspace add --name my-app-3 $root/t/my-app-3 >/dev/null 2>&1
jj -R $root/t/my-app workspace add --name my-app-x $root/t/my-app-x >/dev/null 2>&1
check "dashed base: control plane" "$root/t/my-app" "$($ws -C $root/t/my-app primary)"
check "dashed base: numbered" "$root/t/my-app" "$($ws -C $root/t/my-app-3 primary)"
check "dashed base: labelled" "$root/t/my-app" "$($ws -C $root/t/my-app-x primary)"

jj git init --colocate $root/t/fresh >/dev/null 2>&1
mkdir -p $root/t/.ws/fresh && print -r -- 'base=@' > $root/t/.ws/fresh/config
$ws -C $root/t/fresh add >/dev/null 2>&1
check "empty pool numbers from 1" yes $([[ -d $root/t/fresh-1 ]] && print yes || print no)

# --- init ---
jj git init --colocate $root/t/morot >/dev/null 2>&1
(cd $root/t/morot && $ws init >/dev/null 2>&1); check "init succeeds" 0 $?
check "init writes defaults" "base=trunk() max_pool=6 idle_ttl=7200" "$(print -r -- ${(f)"$(<$root/t/.ws/morot/config)"})"
(cd $root/t/morot && $ws init >/dev/null 2>&1); check "init refuses twice" 1 $?
(cd $root/t/repo-2 && $ws init >/dev/null 2>&1); check "init refuses in a pool workspace" 1 $?
jj -R $root/t/morot workspace add --name side $root/t/side >/dev/null 2>&1
(cd $root/t/side && $ws init >/dev/null 2>&1); check "init refuses in a non-default workspace" 1 $?
check "init leaves no config for a non-default ws" no $([[ -e $root/t/.ws/side ]] && print yes || print no)
mkdir -p $root/t/nojj && (cd $root/t/nojj && $ws init >/dev/null 2>&1); check "init refuses outside jj" 1 $?
mkdir -p $root/t/morot/sub
check "init from a subdirectory finds the root" 0 "$(jj git init --colocate $root/t/kale >/dev/null 2>&1; mkdir -p $root/t/kale/sub; cd $root/t/kale/sub && $ws init >/dev/null 2>&1; print $?)"
check "init from a subdirectory writes the base's config" yes $([[ -f $root/t/.ws/kale/config ]] && print yes || print no)

# --- lease-path and the shell function ---
check "lease-path" "$WS_STATE/leases/repo-2" "$($ws -C $root/t/repo-2/deep lease-path)"
$ws -C $root/t/repo lease-path >/dev/null 2>&1; check "lease-path refuses control plane" 1 $?
rm -f $WS_STATE/leases/*(N)
out=$(zsh -fc "source ${ws:h}/ws.zsh; cd $root/t/repo; ws claim >/dev/null 2>&1; print -r -- \$_WS_LEASE")
check "ws.zsh claim sets the lease path" yes $([[ $out == $WS_STATE/leases/repo-<-> && -f $out ]] && print yes || print no)
rm -f $WS_STATE/leases/*(N)

# --- a separate repo sharing the pool's name prefix is not in the pool ---
jj git init --colocate $root/t/repo-server >/dev/null 2>&1
$ws -C $root/t/repo-server primary >/dev/null 2>&1; check "prefix-named separate repo is not in the pool" 1 $?
out=$(print -r -- "{\"session_id\":\"ps\",\"name\":\"t\",\"cwd\":\"$root/t/repo-server\"}" | $ws hook-create 2>/dev/null); rc=$?
check "hook-create from a prefix-named repo leases nothing" "1 " "$rc $out"
out=$(print -r -- "{\"session_id\":\"ps\",\"cwd\":\"$root/t/repo-server\"}" | $ws hook-check)
check "hook-check from a prefix-named repo writes no lease" "" "$out$(lease repo-server)"
(cd $root/t/repo-server && $ws init >/dev/null 2>&1); check "prefix-named repo can be opted in" 0 $?

# --- the shell function releases from outside the pool ---
rm -f $WS_STATE/leases/*(N)
out=$(zsh -fc "source ${ws:h}/ws.zsh; cd $root/t/repo; ws claim >/dev/null 2>&1; l=\$_WS_LEASE; cd /; ws release >/dev/null 2>&1; print -r -- \$? \$l")
check "ws.zsh release works after leaving the pool" 0 "${out%% *}"
check "ws.zsh release removes the lease" no $([[ -e ${out#* } ]] && print yes || print no)

# --- hooks read their input with one jq call ---
mkdir -p $root/fakebin
print -r -l -- '#!/bin/sh' "echo x >> $root/jq.log" "exec $(whence -p jq) \"\$@\"" > $root/fakebin/jq
chmod +x $root/fakebin/jq
: > $root/jq.log
print -r -- "{\"session_id\":\"z\",\"tool_name\":\"Bash\",\"cwd\":\"$root/t/plain\"}" | PATH=$root/fakebin:$PATH $ws hook-heartbeat
check "heartbeat outside a pool: one jq call" 1 "$(wc -l < $root/jq.log | tr -d ' ')"
: > $root/jq.log
print -r -- "{\"session_id\":\"z\",\"agent_id\":\"\",\"tool_name\":\"Bash\",\"cwd\":\"$WS_PRIMARY\"}" | PATH=$root/fakebin:$PATH $ws hook-heartbeat
check "heartbeat in a pool: one jq call" 1 "$(wc -l < $root/jq.log | tr -d ' ')"
out=$(print -r -- '{"cwd":"'$WS_PRIMARY'","tool_input":{"file_path":"'$WS_PRIMARY'/a b\nc"}}' | $ws hook-guard)
check "hook input with spaces and newlines still parsed" deny "$(print -r -- $out | jq -r .hookSpecificOutput.permissionDecision)"

# --- ws.zsh passes a leading -C through and still cds ---
rm -f $WS_STATE/leases/*(N)
out=$(zsh -fc "source ${ws:h}/ws.zsh; cd /; ws -C $root/t/repo claim >/dev/null 2>&1; print -r -- \$PWD \$_WS_LEASE")
check "ws -C <dir> claim cds into the workspace" yes $([[ ${out%% *} == $root/t/repo-<-> ]] && print yes || print no)
check "ws -C <dir> claim records the lease" yes $([[ ${out#* } == $WS_STATE/leases/repo-<-> ]] && print yes || print no)
rm -f $WS_STATE/leases/*(N)

# --- read-only state query ---
$ws claim repo-2 </dev/null >/dev/null 2>&1
st=$($ws state --path $root/t/repo-2 --session s9)
check "state reports another holder" other "$(print -r -- $st | jq -r .state)"
check "state carries the reassignment message" yes $([[ $(print -r -- $st | jq -r .message) == *EnterWorktree* ]] && print yes || print no)
rm -f $WS_STATE/leases/*(N)
st=$($ws state --path $root/t/repo-2 --session s9)
check "state reports free" free "$(print -r -- $st | jq -r .state)"
st=$($ws state --path $WS_PRIMARY --session s9)
check "state reports the control plane as outside" outside "$(print -r -- $st | jq -r .state)"
rm -f $WS_STATE/leases/*(N)

# --- shared paths ---
jj git init --colocate $root/t/share >/dev/null 2>&1
print -r -l -- '.superpowers/' '.claude/settings.local.json' 'empty' 'full' 'dironly/' > $root/t/share/.gitignore
jj -R $root/t/share commit -m ignores >/dev/null 2>&1 && jj -R $root/t/share bookmark create main -r @- >/dev/null 2>&1
# The control plane differs from a workspace: a real dironly/ directory, and an
# ignore line it has not committed.
mkdir -p $root/t/share/dironly && print -r -- scratch >> $root/t/share/.gitignore
ss=$root/t/.ws/share
mkdir -p $ss/common/.claude && print -r -- '{}' > $ss/common/.claude/settings.local.json
print -r -l -- 'shared=.superpowers/sdd' 'shared=.claude/settings.local.json' \
  'shared=tracked/dir' 'shared=../escape' 'shared=/abs' 'shared=empty' 'shared=full/' 'shared=dironly' \
  'shared=scratch' 'shared=.superpowers/sdd/inner' 'shared=' > $ss/config
err=$($ws -C $root/t/share add 2>&1 >/dev/null)
sw=$root/t/share-1
check "no link reaches the workspace's change" "" "$(jj -R $sw diff --summary -r @ 2>/dev/null)"
check "an ignore line only the control plane has does not count" no $([[ -L $sw/scratch ]] && print yes || print no)
check "a path inside another shared path is refused" no $([[ -L $ss/common/.superpowers/sdd/inner || -L $sw/.superpowers/sdd/inner ]] && print yes || print no)
check "the inner path gets a note" yes $([[ $err == *sdd/inner* ]] && print yes || print no)
check "an empty shared= gets a note" yes $([[ $err == *"empty shared="* ]] && print yes || print no)
check "shared dir is a relative link" ../../.ws/share/common/.superpowers/sdd "$(readlink $sw/.superpowers/sdd)"
check "shared dir is created in common" yes $([[ -d $ss/common/.superpowers/sdd && ! -L $ss/common/.superpowers/sdd ]] && print yes || print no)
print plan > $sw/.superpowers/sdd/progress.md 2>/dev/null
check "writes land in common" plan "$(<$ss/common/.superpowers/sdd/progress.md)" 2>/dev/null
check "shared file is linked" ../../.ws/share/common/.claude/settings.local.json "$(readlink $sw/.claude/settings.local.json)"
check "unignored path is not linked" no $([[ -e $sw/tracked/dir || -L $sw/tracked/dir ]] && print yes || print no)
check "unignored path gets a note" yes $([[ $err == *tracked/dir* ]] && print yes || print no)
check "path with .. is refused" no $([[ -e $root/t/escape || -L $root/t/escape ]] && print yes || print no)
check "path with .. gets a note" yes $([[ $err == *../escape* ]] && print yes || print no)
check "absolute path gets a note" yes $([[ $err == */abs* ]] && print yes || print no)
check "a dir-only pattern does not cover the link" no $([[ -L $sw/dironly ]] && print yes || print no)
check "a dir-only pattern gets a note" yes $([[ $err == *dironly* ]] && print yes || print no)
check "trailing slash is the same path" ../.ws/share/common/full "$(readlink $sw/full)"
rm -rf $sw/empty $sw/full && mkdir -p $sw/empty $sw/full && print mine > $sw/full/own
$ws -C $root/t/share claim share-1 </dev/null >/dev/null 2>&1
check "an empty dir becomes the link" ../.ws/share/common/empty "$(readlink $sw/empty)"
check "a dir with content is left alone" mine "$(<$sw/full/own)"
check "a claim keeps a correct link" ../../.ws/share/common/.superpowers/sdd "$(readlink $sw/.superpowers/sdd)"
$ws -C $root/t/share rm share-1 --force </dev/null >/dev/null 2>&1
check "rm removes the workspace" no $([[ -e $sw ]] && print yes || print no)
check "rm leaves common alone" plan "$(<$ss/common/.superpowers/sdd/progress.md)" 2>/dev/null
check "no shared= lines: no common" no $([[ -e $root/t/.ws/fresh/common ]] && print yes || print no)

print
(( fails )) && { print "$fails failed"; exit 1 }
print "all passed"
