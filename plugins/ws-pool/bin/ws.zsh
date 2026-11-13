# Source from .zshrc by absolute path: `source <agent-things>/plugins/ws-pool/bin/ws.zsh`
#
# Defines `ws` (`ws claim` claims a workspace for this shell and cd's into
# it) and a precmd heartbeat so the lease stays alive while the shell is in
# use.

# The path is baked into __ws_run rather than kept in a global: shell
# snapshots (e.g. Claude Code's Bash tool) copy functions but not variables,
# and an empty path would turn `ws rm 4` into `rm 4`. Claude Code's snapshot
# also drops functions with a single leading underscore, hence the double one.
eval "__ws_run() { WS_HOLDER_PID=\$\$ ${(q):-${${(%):-%x}:A:h}/ws} \"\$@\" }"

ws() {
  # A leading -C <dir> picks the pool; the subcommand comes after it.
  local -a pool_opt=()
  if [[ ${1:-} == -C ]]; then
    pool_opt=(-C ${2:-}); shift 2
  fi
  case ${1:-} in
    claim)
      local dir
      dir=$(__ws_run $pool_opt "$@") || return
      typeset -g _WS_LEASE=$(__ws_run -C $dir lease-path)
      cd $dir && jj st
      ;;
    release)
      # The lease names the pool, so this works after cd'ing out of it:
      # <parent>/.ws/<base>/leases/<name> -> <parent>/<name>.
      if [[ -n ${_WS_LEASE:-} ]]; then
        __ws_run -C ${_WS_LEASE:h:h:h:h}/${_WS_LEASE:t} "$@" && unset _WS_LEASE
      else
        __ws_run $pool_opt "$@" && unset _WS_LEASE
      fi
      ;;
    *)
      __ws_run $pool_opt "$@"
      ;;
  esac
}

# Touch our lease on every prompt, as long as it is still ours.
_ws_heartbeat() {
  [[ -n ${_WS_LEASE:-} && -f $_WS_LEASE ]] || return 0
  local -a lines=(${(f)"$(<$_WS_LEASE)"})
  if (( ${lines[(Ie)pid=$$]} )); then
    touch $_WS_LEASE
  else
    print -u2 "ws: your lease on ${_WS_LEASE:t} was taken over"
    unset _WS_LEASE
  fi
}

autoload -Uz add-zsh-hook
add-zsh-hook precmd _ws_heartbeat
