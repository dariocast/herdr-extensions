#!/bin/sh
# Player di Claude FM per il mod "radio" di herdr.
#   player.sh start  <dir>         avvia il player in background (se non gira già)
#   player.sh stop   <dir>         lo ferma
#   player.sh status <dir>         stampa "<stato> <volume>" (stato: off | resolving | playing | error | missing)
#   player.sh volume <dir> <0-100> cambia volume (riavvia solo ffplay, l'URL resta in cache)
#   player.sh run    <dir>         il ciclo del player (lo lancia start, staccato)
# <dir> tiene i file di stato: pid, child, state, volume, url.

SRC="https://clau.de/radio"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

cmd="$1"
dir="$2"
[ -n "$dir" ] || { echo "manca la cartella di stato" >&2; exit 2; }
mkdir -p "$dir"

alive() {
  pid=$(cat "$dir/pid" 2>/dev/null)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

case "$cmd" in
  start)
    if ! command -v yt-dlp >/dev/null 2>&1 || ! command -v ffplay >/dev/null 2>&1; then
      echo missing > "$dir/state"
      echo "missing"
      exit 0
    fi
    alive && { echo "running"; exit 0; }
    echo resolving > "$dir/state"
    nohup /bin/sh "$0" run "$dir" >/dev/null 2>&1 </dev/null &
    echo $! > "$dir/pid"
    echo "started"
    ;;

  stop)
    if alive; then
      kill "$(cat "$dir/pid")" 2>/dev/null
    fi
    child=$(cat "$dir/child" 2>/dev/null)
    [ -n "$child" ] && kill "$child" 2>/dev/null
    rm -f "$dir/pid" "$dir/child" "$dir/restart"
    echo off > "$dir/state"
    echo "stopped"
    ;;

  status)
    vol=$(cat "$dir/volume" 2>/dev/null || echo 60)
    if alive; then
      echo "$(cat "$dir/state" 2>/dev/null || echo resolving) $vol"
    else
      st=$(cat "$dir/state" 2>/dev/null)
      [ "$st" = "missing" ] && echo "missing $vol" || echo "off $vol"
    fi
    ;;

  volume)
    v="$3"
    case "$v" in ''|*[!0-9]*) echo "volume non valido" >&2; exit 2;; esac
    [ "$v" -gt 100 ] && v=100
    echo "$v" > "$dir/volume"
    if alive; then
      child=$(cat "$dir/child" 2>/dev/null)
      if [ -n "$child" ] && kill -0 "$child" 2>/dev/null; then
        touch "$dir/restart"
        kill "$child" 2>/dev/null
      fi
    fi
    echo "$v"
    ;;

  run)
    echo $$ > "$dir/pid"
    child=""
    trap '[ -n "$child" ] && kill "$child" 2>/dev/null; rm -f "$dir/pid" "$dir/child"; echo off > "$dir/state"; exit 0' TERM INT HUP
    url=""
    while :; do
      if [ -z "$url" ]; then
        echo resolving > "$dir/state"
        url=$(yt-dlp -q --no-warnings -f 'bestaudio/best' -g "$SRC" 2>/dev/null | head -n 1)
        if [ -z "$url" ]; then
          echo error > "$dir/state"
          sleep 15 & child=$!; wait $child; child=""
          continue
        fi
      fi
      vol=$(cat "$dir/volume" 2>/dev/null || echo 60)
      echo playing > "$dir/state"
      started=$(date +%s)
      ffplay -nodisp -autoexit -loglevel quiet -volume "$vol" "$url" </dev/null &
      child=$!
      echo "$child" > "$dir/child"
      wait "$child"
      child=""
      rm -f "$dir/child"
      if [ -f "$dir/restart" ]; then
        # cambio di volume: stesso URL, ripartenza immediata
        rm -f "$dir/restart"
        continue
      fi
      # lo stream si è interrotto (o l'URL è scaduto): si risolve di nuovo
      url=""
      [ $(( $(date +%s) - started )) -lt 20 ] && sleep 5
    done
    ;;

  *)
    echo "uso: player.sh start|stop|status|volume|run <dir> [volume]" >&2
    exit 2
    ;;
esac
