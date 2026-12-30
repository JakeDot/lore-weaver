: <<'__SNAPE_BATCH_BLOCK__'
@echo off
setlocal
set "SNAPE_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$lines = Get-Content -LiteralPath $env:SNAPE_SELF -Encoding UTF8; $s = [Array]::IndexOf($lines, '# __SNAPE_PS_START__'); $e = [Array]::IndexOf($lines, '# __SNAPE_PS_END__'); if ($s -lt 0) { Write-Error 'Missing PowerShell payload'; exit 1 }; if ($e -le $s) { $e = $lines.Length }; $code = ($lines[($s+1)..($e-1)] -join [Environment]::NewLine); & ([ScriptBlock]::Create($code)) @args" %*
exit /b %ERRORLEVEL%
__SNAPE_BATCH_BLOCK__

# Polyglot Lore Weaver CLI (Linux/macOS Bash + Windows CMD/PowerShell 5.1+)
if [ -n "${BASH_VERSION:-}" ] || [ -n "${ZSH_VERSION:-}" ] || [ "$(uname -s 2>/dev/null || echo win)" != "win" ]; then
set -eu

slugify() {
  printf '%s' "$1" \
    | tr '[:upper:]' '[:lower:]' \
    | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//' \
    | cut -c1-64
}

pad2() {
  n="${1:-1}"
  case "$n" in
    0[0-9]) n="${n#0}" ;;
  esac
  printf '%02d' "$n"
}

short12() {
  printf '%s' "$1" | cut -c1-12
}

git_hash_safe() {
  if [ -f "$1" ]; then
    git hash-object "$1" 2>/dev/null || printf '%s' "(unhashed)"
  else
    printf '%s' "(missing)"
  fi
}

# Determine story directory and parent git directory context
find_story_context() {
  local given_slug="${1:-}"
  CURRENT_STORY_SLUG=""
  CURRENT_STORY_DIR=""
  PARENT_GIT_DIR=""

  # Search upwards for parent site git repository
  if [ -d ".git" ] && [ -d "stories" ]; then
    PARENT_GIT_DIR="$(pwd)/.git"
  elif [ -d "../../.git" ] && [ -d "../../stories" ]; then
    PARENT_GIT_DIR="$(cd ../.. && pwd)/.git"
  elif [ -d "../.git" ] && [ -d "../stories" ]; then
    PARENT_GIT_DIR="$(cd .. && pwd)/.git"
  fi

  if [ -n "$given_slug" ]; then
    local clean
    clean="$(slugify "$given_slug")"
    if [ -d "stories/$clean" ]; then
      CURRENT_STORY_SLUG="$clean"
      CURRENT_STORY_DIR="stories/$clean"
    elif [ -d "$clean" ] && [ -f "$clean/STORY.md" ]; then
      CURRENT_STORY_SLUG="$clean"
      CURRENT_STORY_DIR="$clean"
    elif [ -f "STORY.md" ] && [ "$(basename "$PWD")" = "$clean" ]; then
      CURRENT_STORY_SLUG="$clean"
      CURRENT_STORY_DIR="."
    else
      CURRENT_STORY_SLUG="$clean"
      CURRENT_STORY_DIR="stories/$clean"
    fi
    return
  fi

  # Auto-detect if currently inside a story directory
  if [ -f "STORY.md" ]; then
    CURRENT_STORY_DIR="."
    CURRENT_STORY_SLUG="$(basename "$PWD")"
  elif [ -f "../STORY.md" ]; then
    CURRENT_STORY_DIR=".."
    CURRENT_STORY_SLUG="$(basename "$(cd .. && pwd)")"
  fi
}

get_story_git_dir() {
  local sdir="$1"
  local sslug="$2"
  if [ -z "${PARENT_GIT_DIR:-}" ] && [ -d ".git" ] && [ -d "stories" ]; then
    PARENT_GIT_DIR="$(pwd)/.git"
  fi
  if [ -n "${PARENT_GIT_DIR:-}" ]; then
    printf '%s/stories/%s' "$PARENT_GIT_DIR" "$sslug"
  else
    printf '%s/.git' "$sdir"
  fi
}

init_story_repo() {
  local sslug="$1"
  local sdir="${2:-stories/$sslug}"
  mkdir -p "$sdir"
  local sgit
  sgit="$(get_story_git_dir "$sdir" "$sslug")"
  mkdir -p "$sgit"
  local abs_work
  abs_work="$(cd "$sdir" && pwd)"

  if [ ! -f "$sgit/HEAD" ]; then
    git --git-dir="$sgit" --work-tree="$abs_work" init -b main 2>/dev/null \
      || git --git-dir="$sgit" --work-tree="$abs_work" init >/dev/null 2>&1
    git --git-dir="$sgit" config core.bare false

    # Configure local user identity if not already set globally
    local uname uemail
    uname="$(git config user.name 2>/dev/null || echo "Lore Weaver Chronicler")"
    uemail="$(git config user.email 2>/dev/null || echo "chronicler@lore-weaver.local")"
    git --git-dir="$sgit" config user.name "$uname"
    git --git-dir="$sgit" config user.email "$uemail"

    # Write convenient story-git script into the story directory
    cat > "$sdir/story-git" <<EOF
#!/bin/sh
exec git --git-dir="$sgit" --work-tree="\$(cd "\$(dirname "\$0")" && pwd)" "\$@"
EOF
    chmod +x "$sdir/story-git" 2>/dev/null || true
  else
    if [ ! -f "$sdir/story-git" ]; then
      cat > "$sdir/story-git" <<EOF
#!/bin/sh
exec git --git-dir="$sgit" --work-tree="\$(cd "\$(dirname "\$0")" && pwd)" "\$@"
EOF
      chmod +x "$sdir/story-git" 2>/dev/null || true
    fi
  fi
}

commit_story_changes() {
  local sslug="$1"
  local sdir="$2"
  local commit_msg="$3"
  init_story_repo "$sslug" "$sdir"

  local sgit
  sgit="$(get_story_git_dir "$sdir" "$sslug")"
  local abs_work
  abs_work="$(cd "$sdir" && pwd)"

  git --git-dir="$sgit" --work-tree="$abs_work" add -A
  if [ -n "$(git --git-dir="$sgit" --work-tree="$abs_work" status --porcelain 2>/dev/null)" ]; then
    git --git-dir="$sgit" --work-tree="$abs_work" commit -m "$commit_msg" --quiet 2>/dev/null || true
    local shash
    shash="$(git --git-dir="$sgit" rev-parse --short HEAD 2>/dev/null || echo "")"
    printf 'Committed to story repo (%s): %s [%s]\n' "$sslug" "$commit_msg" "$shash"
  fi

  # Also commit in parent site repo if one exists
  if [ -d ".git" ]; then
    if [ -n "$(git status --porcelain -- "$sdir" 2>/dev/null)" ]; then
      git add -- "$sdir"
      git commit -m "$commit_msg ($sslug)" --quiet 2>/dev/null || true
    fi
  elif [ -d "../../.git" ]; then
    (
      cd ../..
      if [ -n "$(git status --porcelain -- "stories/$sslug" 2>/dev/null)" ]; then
        git add -- "stories/$sslug"
        git commit -m "$commit_msg ($sslug)" --quiet 2>/dev/null || true
      fi
    )
  fi
}

# ==============================================================================
# Local Offline Generative Model (Markov N-Gram Text + Procedural PNG/SVG Art)
# ==============================================================================

collect_corpus_files() {
  local target_story="${1:-}"
  local list_file="$2"
  : > "$list_file"

  if [ -n "$target_story" ]; then
    find_story_context "$target_story"
    if [ -n "$CURRENT_STORY_DIR" ] && [ -d "$CURRENT_STORY_DIR" ]; then
      find "$CURRENT_STORY_DIR" -maxdepth 3 -type f \( -name "*.md" -o -name "*.txt" \) 2>/dev/null \
        | grep -v '/node_modules/' | grep -v '/.git/' | head -n 24 >> "$list_file" || true
    fi
  fi

  if [ -d "stories" ]; then
    find "stories" -maxdepth 4 -type f \( -name "*.md" -o -name "*.txt" \) 2>/dev/null \
      | grep -v '/node_modules/' | grep -v '/.git/' | head -n 24 >> "$list_file" || true
  elif [ -f "STORY.md" ]; then
    find "." -maxdepth 3 -type f \( -name "*.md" -o -name "*.txt" \) 2>/dev/null \
      | grep -v '/node_modules/' | grep -v '/.git/' | head -n 24 >> "$list_file" || true
  fi

  if [ -s "$list_file" ]; then
    awk '!seen[$0]++' "$list_file" | head -n 24 > "${list_file}.uniq"
    mv "${list_file}.uniq" "$list_file"
  fi
}

run_local_text_gen() {
  local mode="$1"
  local prompt="$2"
  local title="$3"
  local words="$4"
  local seed="$5"
  local frontmatter="$6"
  local with_art="$7"
  local target_story="$8"
  local out_file="$9"

  local corpus_list tmp_corpus
  corpus_list="$(mktemp)"
  tmp_corpus="$(mktemp)"
  collect_corpus_files "$target_story" "$corpus_list"

  if [ -s "$corpus_list" ]; then
    while IFS= read -r cf; do
      [ -f "$cf" ] || continue
      awk '
        BEGIN { infm = 0; line_no = 0 }
        {
          line_no++
          if (line_no == 1 && $0 ~ /^---[[:space:]]*$/) { infm = 1; next }
          if (infm == 1) {
            if ($0 ~ /^---[[:space:]]*$/) { infm = 0 }
            next
          }
          if ($0 ~ /^#/ || $0 ~ /^```/) next
          print
        }
      ' "$cf" >> "$tmp_corpus" 2>/dev/null || true
      printf '\n' >> "$tmp_corpus"
    done < "$corpus_list"
  fi
  rm -f "$corpus_list"

  local corpus_count
  corpus_count="$(wc -w < "$tmp_corpus" 2>/dev/null | tr -d ' ')"

  SNAPE_GEN_MODE="$mode" \
  SNAPE_GEN_PROMPT="$prompt" \
  SNAPE_GEN_TITLE="$title" \
  SNAPE_GEN_WORDS="$words" \
  SNAPE_GEN_SEED="$seed" \
  SNAPE_GEN_FM="$frontmatter" \
  SNAPE_GEN_ART="$with_art" \
  SNAPE_GEN_CORPUS_WORDS="${corpus_count:-0}" \
  awk '
    function clean_token(t,    s) {
      s = tolower(t)
      gsub(/^[^a-z0-9]+|[^a-z0-9]+$/, "", s)
      return s
    }
    function html_esc(s,    r) {
      r = s
      gsub(/&/, "\\&amp;", r)
      gsub(/</, "\\&lt;", r)
      gsub(/>/, "\\&gt;", r)
      gsub(/"/, "\\&quot;", r)
      return r
    }
    function lcg(    x) {
      rng = (rng * 1103515245 + 12345) % 2147483648
      if (rng < 0) rng = -rng
      return rng / 2147483648.0
    }
    function hash_str(s,    i, h, c, idx) {
      h = 5381
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        idx = index(ascii_map, c)
        if (idx == 0) idx = 32
        h = (h * 33 + idx) % 2147483647
      }
      return h
    }
    function add_sentence(line,    n, i, arr, w, prev2, prev1, key2, key1, klen) {
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      if (line == "") return
      n = split(line, arr, /[[:space:]]+/)
      if (n < 3) return
      prev2 = "^"
      prev1 = "^"
      sent_starts[++sent_start_count] = arr[1]
      for (i = 1; i <= n; i++) {
        w = arr[i]
        gsub(/[[:cntrl:]]/, "", w)
        if (w == "") continue
        vocab_total++
        cw = clean_token(w)
        if (cw != "" && !(cw in seen_vocab)) {
          seen_vocab[cw] = 1
          vocab_unique++
        }
        key2 = prev2 SUBSEP prev1
        tri_n[key2]++
        tri_w[key2, tri_n[key2]] = w

        key1 = prev1
        bi_n[key1]++
        bi_w[key1, bi_n[key1]] = w

        uni_w[++uni_n] = w
        prev2 = prev1
        prev1 = tolower(w)
      }
    }
    function train_builtin(    lines, i) {
      lines[1] = "Lantern light spilled across the obsidian tiles as the brass barometer ticked toward midnight."
      lines[2] = "An archival seal cracked beneath silver soot while rain drummed steadily along the skylight."
      lines[3] = "Inside the cellar vault, glass phials hummed with amber vapor and handwritten cipher margins."
      lines[4] = "Copper conduits traced neon veins through the fogged district above the sunken rail line."
      lines[5] = "Every circuit remembered the signal, echoing across shattered relay towers and quiet alleys."
      lines[6] = "Beside the stone harbor, frost gathered along iron chains and tide gauges marked the eclipse."
      lines[7] = "The chronicler opened the ledger, noting each divergence in ink darker than wet slate."
      lines[8] = "Ancient gears rotated behind basalt masonry until the hidden staircase aligned with starlight."
      lines[9] = "Salt wind carried distant bells over terraced cliffs and terraced cedar rooftops."
      lines[10] = "Between two moons, the observatory dome parted to reveal constellations never charted by guild navigators."
      lines[11] = "A quiet ember smoldered beneath blackened cauldron iron, casting sharp shadows over vellum scrolls."
      lines[12] = "The messenger folded the parchment twice, stamped the wax crest, and stepped into the mist."
      lines[13] = "Deep under the archive foundation, crystalline aqueducts whispered rumors of an older dynasty."
      lines[14] = "No compass held steady near the Obsidian Spire, yet the ink needle pointed resolutely north."
      lines[15] = "Footsteps echoed down vaulted corridors where brass astrolabes kept silent watch over sealed memories."
      lines[16] = "Through the fractured lens, faint violet arcs stitched the storm clouds back together."
      lines[17] = "Pages fluttered unbidden as an unseen draft swept the scriptorium gallery before dawn."
      lines[18] = "Telemetry flickered along the obsidian console while rain hissed across the courier visor."
      for (i = 1; i <= 18; i++) add_sentence(lines[i])
    }
    function pick_candidate(pool_type, key,    cnt, i, cand, cc, score, total_s, r, acc, k) {
      if (pool_type == 3) cnt = tri_n[key] + 0
      else if (pool_type == 2) cnt = bi_n[key] + 0
      else cnt = uni_n + 0
      if (cnt <= 0) return ""

      total_s = 0
      for (i = 1; i <= cnt; i++) {
        cand = (pool_type == 3) ? tri_w[key, i] : ((pool_type == 2) ? bi_w[key, i] : uni_w[i])
        score = 1.0
        cc = clean_token(cand)
        if (cc in kw_map) score = 9.0
        else if (length(cc) >= 5) {
          for (k in kw_map) {
            if (index(cc, k) > 0 || index(k, cc) > 0) {
              score = 4.5
              break
            }
          }
        }
        cand_scores[i] = score
        total_s += score
      }
      r = lcg() * total_s
      acc = 0
      for (i = 1; i <= cnt; i++) {
        acc += cand_scores[i]
        if (acc >= r) {
          return (pool_type == 3) ? tri_w[key, i] : ((pool_type == 2) ? bi_w[key, i] : uni_w[i])
        }
      }
      return (pool_type == 3) ? tri_w[key, 1] : ((pool_type == 2) ? bi_w[key, 1] : uni_w[1])
    }
    function pick_start_word(    i, cand, cc, hits, hit_n) {
      hit_n = 0
      for (i = 1; i <= sent_start_count; i++) {
        cand = sent_starts[i]
        cc = clean_token(cand)
        if (cc in kw_map) hits[++hit_n] = cand
      }
      if (hit_n > 0) {
        return hits[1 + int(lcg() * hit_n)]
      }
      if (kw_count > 0 && lcg() < 0.45) {
        cand = kw_orig[1 + int(lcg() * kw_count)]
        return toupper(substr(cand, 1, 1)) substr(cand, 2)
      }
      if (sent_start_count > 0) {
        return sent_starts[1 + int(lcg() * sent_start_count)]
      }
      return "Within"
    }
    function generate_paragraph(target_words,    out, wcount, prev2, prev1, next_w, key2, since_end, ch_last, idx) {
      out = ""
      wcount = 0
      since_end = 0
      prev2 = "^"
      prev1 = "^"
      while (wcount < target_words + 16) {
        if (prev1 == "^") {
          next_w = pick_start_word()
        } else {
          key2 = prev2 SUBSEP prev1
          next_w = ""
          if ((key2 in tri_n) && lcg() < 0.72) {
            next_w = pick_candidate(3, key2)
          }
          if (next_w == "" && (prev1 in bi_n)) {
            next_w = pick_candidate(2, prev1)
          }
          if (next_w == "") {
            next_w = pick_candidate(1, "")
          }
        }
        if (next_w == "") next_w = "shadow"
        if (out == "") out = next_w
        else out = out " " next_w

        wcount++
        since_end++
        prev2 = prev1
        prev1 = tolower(next_w)

        ch_last = substr(next_w, length(next_w), 1)
        if (ch_last == "." || ch_last == "!" || ch_last == "?") {
          if (wcount >= int(target_words * 0.78)) break
          prev2 = "^"
          prev1 = "^"
          since_end = 0
        } else if (since_end >= 20) {
          out = out "."
          if (wcount >= int(target_words * 0.78)) break
          prev2 = "^"
          prev1 = "^"
          since_end = 0
        }
      }
      ch_last = substr(out, length(out), 1)
      if (ch_last != "." && ch_last != "!" && ch_last != "?") {
        out = out "."
      }
      return out
    }
    function pick_palette(p_low,    h, pal) {
      if (p_low ~ /fire|ember|forge|crimson|lava|cauldron|torch/) {
        p_bg1 = "#1a0b0e"; p_bg2 = "#5b191c"; p_glow = "#f59e0b"; p_accent = "#fb7185"; p_sil = "#14080a"
      } else if (p_low ~ /cyber|neon|circuit|grid|synth|hacker|metro|android/) {
        p_bg1 = "#050a18"; p_bg2 = "#112447"; p_glow = "#22d3ee"; p_accent = "#c084fc"; p_sil = "#030712"
      } else if (p_low ~ /ocean|sea|harbor|tide|mist|rain|flood|ice|frost/) {
        p_bg1 = "#061826"; p_bg2 = "#0f3d56"; p_glow = "#67e8f9"; p_accent = "#93c5fd"; p_sil = "#04101a"
      } else if (p_low ~ /forest|alchemy|potion|moss|herb|jade|emerald|sylvan/) {
        p_bg1 = "#071a14"; p_bg2 = "#123c2c"; p_glow = "#34d399"; p_accent = "#bef264"; p_sil = "#04110d"
      } else if (p_low ~ /desert|dune|sand|sun|amber|brass|vault|gold/) {
        p_bg1 = "#1f1207"; p_bg2 = "#543012"; p_glow = "#fbbf24"; p_accent = "#fde68a"; p_sil = "#170c04"
      } else {
        p_bg1 = "#0b1120"; p_bg2 = "#1e293b"; p_glow = "#60a5fa"; p_accent = "#f59e0b"; p_sil = "#070b14"
      }
    }
    function build_inline_svg(p_txt,    p_low, svg, stars, i, sx, sy, sr, m_y) {
      p_low = tolower(p_txt)
      pick_palette(p_low)
      svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 640 320\" role=\"img\" aria-label=\"" html_esc(p_txt) "\">\n"
      svg = svg "<defs><linearGradient id=\"sky\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">"
      svg = svg "<stop offset=\"0%\" stop-color=\"" p_bg1 "\"/><stop offset=\"100%\" stop-color=\"" p_bg2 "\"/>"
      svg = svg "</linearGradient>"
      svg = svg "<radialGradient id=\"orb\" cx=\"50%\" cy=\"42%\" r=\"36%\">"
      svg = svg "<stop offset=\"0%\" stop-color=\"" p_accent "\" stop-opacity=\"0.95\"/>"
      svg = svg "<stop offset=\"55%\" stop-color=\"" p_glow "\" stop-opacity=\"0.35\"/>"
      svg = svg "<stop offset=\"100%\" stop-color=\"" p_glow "\" stop-opacity=\"0\"/>"
      svg = svg "</radialGradient></defs>\n"
      svg = svg "<rect width=\"640\" height=\"320\" fill=\"url(#sky)\"/>\n"
      for (i = 1; i <= 26; i++) {
        sx = int(lcg() * 620) + 10
        sy = int(lcg() * 170) + 10
        sr = sprintf("%.1f", 0.8 + lcg() * 1.6)
        svg = svg "<circle cx=\"" sx "\" cy=\"" sy "\" r=\"" sr "\" fill=\"" p_accent "\" opacity=\"0.7\"/>\n"
      }
      svg = svg "<circle cx=\"320\" cy=\"132\" r=\"115\" fill=\"url(#orb)\"/>\n"
      svg = svg "<circle cx=\"320\" cy=\"126\" r=\"42\" fill=\"" p_accent "\" opacity=\"0.88\"/>\n"
      if (p_low ~ /eclipse|shadow|dark|void|night/) {
        svg = svg "<circle cx=\"332\" cy=\"120\" r=\"35\" fill=\"" p_bg1 "\"/>\n"
      }
      svg = svg "<path d=\"M0,250 Q110,185 215,235 T430,220 T640,242 L640,320 L0,320 Z\" fill=\"" p_sil "\" opacity=\"0.88\"/>\n"
      if (p_low ~ /city|tower|cyber|neon|spire|castle|vault/) {
        svg = svg "<rect x=\"120\" y=\"168\" width=\"34\" height=\"152\" fill=\"" p_sil "\"/>"
        svg = svg "<rect x=\"294\" y=\"140\" width=\"52\" height=\"180\" fill=\"" p_sil "\"/>"
        svg = svg "<rect x=\"485\" y=\"178\" width=\"36\" height=\"142\" fill=\"" p_sil "\"/>\n"
      }
      svg = svg "<path d=\"M0,268 Q170,245 320,265 T640,258 L640,320 L0,320 Z\" fill=\"" p_sil "\"/>\n"
      svg = svg "<line x1=\"240\" y1=\"278\" x2=\"400\" y2=\"278\" stroke=\"" p_glow "\" stroke-width=\"2\" opacity=\"0.55\"/>\n"
      svg = svg "</svg>"
      return svg
    }
    BEGIN {
      ascii_map = " !\"#$%&'\''()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~"
      mode = ENVIRON["SNAPE_GEN_MODE"]
      prompt = ENVIRON["SNAPE_GEN_PROMPT"]
      title = ENVIRON["SNAPE_GEN_TITLE"]
      target_words = int(ENVIRON["SNAPE_GEN_WORDS"] + 0)
      if (target_words < 12) target_words = 120
      seed_in = ENVIRON["SNAPE_GEN_SEED"]
      want_fm = ENVIRON["SNAPE_GEN_FM"]
      want_art = ENVIRON["SNAPE_GEN_ART"]

      if (prompt == "") prompt = "A lantern flickers over the archive"
      if (title == "") title = prompt

      if (seed_in != "" && seed_in ~ /^[0-9]+$/) {
        rng = seed_in + 0
      } else {
        rng = hash_str(prompt "|" mode)
      }
      if (rng <= 0) rng = 424242

      kw_count = 0
      n_p = split(prompt, p_arr, /[[:space:]]+/)
      for (i = 1; i <= n_p; i++) {
        tok = clean_token(p_arr[i])
        if (length(tok) >= 3 && !(tok in kw_map)) {
          kw_map[tok] = 1
          kw_orig[++kw_count] = tok
        }
      }
      train_builtin()
    }
    {
      add_sentence($0)
    }
    END {
      if (mode == "info") {
        printf "Snape Local Generative Engine (offline N-gram Markov + Procedural PNG/SVG)\n"
        printf "  Vocabulary size:      %d unique tokens (%d total corpus tokens)\n", vocab_unique, vocab_total
        printf "  Sentence anchors:     %d\n", sent_start_count
        printf "  Supported outputs:    text, markdown, html, icon (png/svg), illustration (png/svg), turn\n"
        exit 0
      }

      p_cnt = 1
      if (target_words >= 70 && target_words < 140) p_cnt = 2
      else if (target_words >= 140 && target_words < 240) p_cnt = 3
      else if (target_words >= 240) p_cnt = 4

      per_p = int(target_words / p_cnt)
      if (per_p < 14) per_p = 14
      for (i = 1; i <= p_cnt; i++) {
        paras[i] = generate_paragraph(per_p)
      }
      epigraph = generate_paragraph(14)

      if (mode == "text") {
        for (i = 1; i <= p_cnt; i++) {
          if (i > 1) printf "\n"
          printf "%s\n", paras[i]
        }
        exit 0
      }

      if (mode == "markdown") {
        if (want_fm == "1") {
          slug_t = tolower(title)
          gsub(/[^a-z0-9]+/, "-", slug_t)
          gsub(/^-+|-+$/, "", slug_t)
          printf "---\n"
          printf "type: artifact\n"
          printf "id: gen-%s\n", slug_t
          printf "title: %s\n", title
          printf "generator: snape-local-markov-v1\n"
          printf "seed: %d\n", rng
          printf "---\n\n"
        }
        printf "# %s\n\n", title
        printf "> %s\n\n", epigraph
        printf "## Narrative Passage\n\n"
        for (i = 1; i <= p_cnt; i++) {
          printf "%s\n\n", paras[i]
        }
        printf "## Prompt Motifs\n\n"
        if (kw_count > 0) {
          for (i = 1; i <= kw_count && i <= 5; i++) {
            printf "- **%s**: %s\n", kw_orig[i], generate_paragraph(12)
          }
        } else {
          printf "- **Premise**: %s\n", prompt
        }
        exit 0
      }

      if (mode == "html") {
        e_title = html_esc(title)
        e_prompt = html_esc(prompt)
        printf "<!doctype html>\n"
        printf "<html lang=\"en\">\n"
        printf "<head>\n"
        printf "  <meta charset=\"utf-8\">\n"
        printf "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
        printf "  <title>%s</title>\n", e_title
        printf "  <style>\n"
        printf "    :root { color-scheme: light dark; --bg: #faf9f6; --fg: #18181b; --muted: #52525b; --card: #ffffff; --border: #e4e4e7; --accent: #1d4ed8; }\n"
        printf "    @media (prefers-color-scheme: dark) { :root { --bg: #0b1120; --fg: #f1f5f9; --muted: #94a3b8; --card: #111827; --border: #263042; --accent: #60a5fa; } }\n"
        printf "    body { margin: 0; font-family: Georgia, Cambria, \"Times New Roman\", serif; background: var(--bg); color: var(--fg); line-height: 1.75; }\n"
        printf "    main { max-width: 720px; margin: 3rem auto; padding: 2.5rem; background: var(--card); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 12px 32px rgba(0,0,0,0.06); }\n"
        printf "    .eyebrow { font-family: system-ui, -apple-system, sans-serif; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.12em; color: var(--accent); margin: 0 0 0.5rem; }\n"
        printf "    h1 { margin: 0 0 1rem; font-size: 2rem; line-height: 1.2; }\n"
        printf "    blockquote { margin: 1.5rem 0; padding: 0.75rem 1.25rem; border-left: 3px solid var(--accent); color: var(--muted); font-style: italic; }\n"
        printf "    figure { margin: 1.75rem 0; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); }\n"
        printf "    figure svg { display: block; width: 100%%; height: auto; }\n"
        printf "    figcaption { padding: 0.6rem 0.9rem; font-family: system-ui, sans-serif; font-size: 0.8rem; color: var(--muted); }\n"
        printf "    footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid var(--border); font-family: system-ui, sans-serif; font-size: 0.8rem; color: var(--muted); }\n"
        printf "  </style>\n"
        printf "</head>\n"
        printf "<body>\n"
        printf "  <main>\n"
        printf "    <p class=\"eyebrow\">Snape Local Chronicle</p>\n"
        printf "    <h1>%s</h1>\n", e_title
        printf "    <blockquote>%s</blockquote>\n", html_esc(epigraph)
        if (want_art == "1") {
          printf "    <figure>\n"
          printf "%s\n", build_inline_svg(prompt)
          printf "      <figcaption>Procedural figure conditioned on: %s</figcaption>\n", e_prompt
          printf "    </figure>\n"
        }
        for (i = 1; i <= p_cnt; i++) {
          printf "    <p>%s</p>\n", html_esc(paras[i])
        }
        printf "    <footer>Generated offline by Snape Local Model (vocab: %d tokens).</footer>\n", vocab_unique
        printf "  </main>\n"
        printf "</body>\n"
        printf "</html>\n"
        exit 0
      }
    }
  ' "$tmp_corpus" > "${tmp_corpus}.out"

  rm -f "$tmp_corpus"
  if [ -n "$out_file" ]; then
    mkdir -p "$(dirname "$out_file")" 2>/dev/null || true
    mv "${tmp_corpus}.out" "$out_file"
    printf 'Generated %s -> %s (/%s)\n' "$mode" "$out_file" "$(git_hash_safe "$out_file")"
  else
    cat "${tmp_corpus}.out"
    rm -f "${tmp_corpus}.out"
  fi
}

run_local_image_gen() {
  local kind="$1"
  local prompt="$2"
  local size_spec="$3"
  local fmt="$4"
  local seed="$5"
  local out_file="$6"

  local img_w img_h
  case "$size_spec" in
    *x*)
      img_w="${size_spec%x*}"
      img_h="${size_spec#*x}"
      ;;
    *[0-9]*)
      img_w="$size_spec"
      img_h="$size_spec"
      ;;
    *)
      if [ "$kind" = "icon" ]; then
        img_w=64
        img_h=64
      else
        img_w=256
        img_h=160
      fi
      ;;
  esac

  case "$fmt" in
    png|svg) ;;
    *)
      case "$out_file" in
        *.svg|*.SVG) fmt="svg" ;;
        *) fmt="png" ;;
      esac
      ;;
  esac

  if [ -z "$out_file" ]; then
    local fslug
    fslug="$(slugify "$prompt")"
    [ -n "$fslug" ] || fslug="artifact"
    out_file="${kind}-${fslug}.${fmt}"
  fi
  mkdir -p "$(dirname "$out_file")" 2>/dev/null || true

  LC_ALL=C \
  SNAPE_IMG_KIND="$kind" \
  SNAPE_IMG_PROMPT="$prompt" \
  SNAPE_IMG_W="$img_w" \
  SNAPE_IMG_H="$img_h" \
  SNAPE_IMG_FMT="$fmt" \
  SNAPE_IMG_SEED="$seed" \
  awk '
    function init_bit_tables(    i, j, a, b, res, bit, c, k) {
      for (i = 0; i < 16; i++) {
        for (j = 0; j < 16; j++) {
          a = i; b = j; res = 0; bit = 1
          while (a > 0 || b > 0) {
            if ((a % 2) != (b % 2)) res += bit
            a = int(a / 2); b = int(b / 2); bit *= 2
          }
          x4[i, j] = res
        }
      }
      for (i = 0; i < 256; i++) {
        c = i
        for (k = 0; k < 8; k++) {
          if ((c % 2) == 1) {
            # c = (c >> 1) ^ 0xedb88320
            c = xor32(int(c / 2), 3988292384)
          } else {
            c = int(c / 2)
          }
        }
        crc_tab[i] = c
      }
    }
    function x8(a, b) {
      return x4[int(a / 16) % 16, int(b / 16) % 16] * 16 + x4[a % 16, b % 16]
    }
    function xor32(a, b,    a0, a1, a2, a3, b0, b1, b2, b3) {
      a0 = a % 256; a = int(a / 256)
      a1 = a % 256; a = int(a / 256)
      a2 = a % 256; a3 = int(a / 256) % 256
      b0 = b % 256; b = int(b / 256)
      b1 = b % 256; b = int(b / 256)
      b2 = b % 256; b3 = int(b / 256) % 256
      return (((x8(a3, b3) * 256 + x8(a2, b2)) * 256 + x8(a1, b1)) * 256 + x8(a0, b0))
    }
    function wr_u32be(v,    b0, b1, b2, b3) {
      b0 = v % 256; v = int(v / 256)
      b1 = v % 256; v = int(v / 256)
      b2 = v % 256; b3 = int(v / 256) % 256
      printf "%c%c%c%c", b3, b2, b1, b0
    }
    function wr_chunk_header(ctype, len) {
      wr_u32be(len)
      printf "%s", ctype
      chunk_crc = 4294967295
      crc_feed_str(ctype)
    }
    function crc_feed_byte(b,    idx) {
      idx = x8(chunk_crc % 256, b)
      chunk_crc = xor32(int(chunk_crc / 256), crc_tab[idx])
    }
    function crc_feed_str(s,    i, c, ord) {
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        ord = ord_map[c] + 0
        crc_feed_byte(ord)
      }
    }
    function wr_chunk_end() {
      wr_u32be(xor32(chunk_crc, 4294967295))
    }
    function chunk_write_u32be(v,    b0, b1, b2, b3) {
      b0 = v % 256; v = int(v / 256)
      b1 = v % 256; v = int(v / 256)
      b2 = v % 256; b3 = int(v / 256) % 256
      printf "%c%c%c%c", b3, b2, b1, b0
      crc_feed_byte(b3); crc_feed_byte(b2); crc_feed_byte(b1); crc_feed_byte(b0)
    }
    function chunk_write_byte(b) {
      b = int(b) % 256
      if (b < 0) b += 256
      printf "%c", b
      crc_feed_byte(b)
    }
    function idat_emit_byte(b) {
      if (blk_pos == 0) {
        blk_left = idat_raw_rem
        if (blk_left > 65535) blk_left = 65535
        blk_final = (idat_raw_rem <= 65535) ? 1 : 0
        blk_nlen = 65535 - blk_left
        chunk_write_byte(blk_final)
        chunk_write_byte(blk_left % 256)
        chunk_write_byte(int(blk_left / 256))
        chunk_write_byte(blk_nlen % 256)
        chunk_write_byte(int(blk_nlen / 256))
      }
      b = int(b)
      if (b < 0) b = 0
      if (b > 255) b = 255
      chunk_write_byte(b)
      ad_s1 = (ad_s1 + b) % 65521
      ad_s2 = (ad_s2 + ad_s1) % 65521
      idat_raw_rem--
      blk_pos++
      if (blk_pos >= blk_left) blk_pos = 0
    }
    function clamp255(v) {
      v = int(v + 0.5)
      if (v < 0) return 0
      if (v > 255) return 255
      return v
    }
    function lerp(a, b, t) {
      return a + (b - a) * t
    }
    function hash_prompt(s,    i, h, c) {
      h = 5381
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        h = (h * 33 + ord_map[c] + 31) % 2147483647
      }
      return h
    }
    function lcg(    x) {
      rng = (rng * 1103515245 + 12345) % 2147483648
      if (rng < 0) rng = -rng
      return rng / 2147483648.0
    }
    function absf(x) { return x < 0 ? -x : x }
    function smoothstep(e0, e1, x,    t) {
      t = (x - e0) / (e1 - e0)
      if (t < 0) t = 0
      if (t > 1) t = 1
      return t * t * (3 - 2 * t)
    }
    function hex2(n,    h, hi, lo) {
      h = "0123456789abcdef"
      n = clamp255(n)
      hi = int(n / 16) + 1
      lo = (n % 16) + 1
      return substr(h, hi, 1) substr(h, lo, 1)
    }
    function rgbhex(r, g, b) {
      return "#" hex2(r) hex2(g) hex2(b)
    }
    function select_palette(p_low,    hue, c1r, c1g, c1b) {
      if (p_low ~ /fire|ember|forge|crimson|lava|cauldron|torch|flame/) {
        bg1_r=28; bg1_g=10; bg1_b=14;  bg2_r=115; bg2_g=28; bg2_b=24
        ac1_r=251; ac1_g=191; ac1_b=36; ac2_r=244; ac2_g=63; ac2_b=94
        sil_r=18; sil_g=7; sil_b=10
      } else if (p_low ~ /cyber|neon|circuit|grid|synth|hacker|metro|robot/) {
        bg1_r=8; bg1_g=14; bg1_b=34;   bg2_r=22; bg2_g=48; bg2_b=94
        ac1_r=34; ac1_g=211; ac1_b=238; ac2_r=192; ac2_g=132; ac2_b=252
        sil_r=5; sil_g=9; sil_b=22
      } else if (p_low ~ /ocean|sea|harbor|tide|mist|rain|ice|frost|ship/) {
        bg1_r=7; bg1_g=24; bg1_b=40;   bg2_r=18; bg2_g=70; bg2_b=98
        ac1_r=125; ac1_g=211; ac1_b=252; ac2_r=224; ac2_g=242; ac2_b=254
        sil_r=4; sil_g=15; sil_b=26
      } else if (p_low ~ /forest|alchemy|potion|moss|herb|jade|emerald|leaf|flask/) {
        bg1_r=7; bg1_g=28; bg1_b=21;   bg2_r=20; bg2_g=76; bg2_b=52
        ac1_r=52; ac1_g=211; ac1_b=153; ac2_r=217; ac2_g=249; ac2_b=157
        sil_r=5; sil_g=18; sil_b=13
      } else if (p_low ~ /desert|dune|sand|sun|amber|brass|vault|gold|key/) {
        bg1_r=34; bg1_g=19; bg1_b=8;   bg2_r=102; bg2_g=58; bg2_b=22
        ac1_r=251; ac1_g=191; ac1_b=36; ac2_r=254; ac2_g=243; ac2_b=199
        sil_r=24; sil_g=12; sil_b=5
      } else {
        hue = (rng % 360)
        bg1_r = 12 + int(22 * (0.5 + 0.5 * cos(hue * 0.01745)))
        bg1_g = 16 + int(24 * (0.5 + 0.5 * cos((hue + 120) * 0.01745)))
        bg1_b = 34 + int(34 * (0.5 + 0.5 * cos((hue + 240) * 0.01745)))
        bg2_r = bg1_r + 36; bg2_g = bg1_g + 42; bg2_b = bg1_b + 54
        ac1_r = 160 + int(85 * (0.5 + 0.5 * sin(hue * 0.01745)))
        ac1_g = 145 + int(95 * (0.5 + 0.5 * sin((hue + 90) * 0.01745)))
        ac1_b = 155 + int(95 * (0.5 + 0.5 * sin((hue + 210) * 0.01745)))
        ac2_r = 240; ac2_g = 225; ac2_b = 190
        sil_r = 7; sil_g = 10; sil_b = 18
      }
    }
    function select_motif(p_low) {
      if (p_low ~ /potion|flask|cauldron|alchemy|elixir|bottle/) return "flask"
      if (p_low ~ /key|lock|vault|cipher|door/) return "key"
      if (p_low ~ /shield|crest|guard|knight|helm|armor/) return "shield"
      if (p_low ~ /book|tome|scroll|chronicle|archive|page|quill/) return "book"
      if (p_low ~ /flame|fire|ember|lantern|torch|beacon/) return "flame"
      if (p_low ~ /moon|eclipse|crescent|night|lunar/) return "moon"
      if (p_low ~ /circuit|chip|cyber|node|network|code/) return "circuit"
      return "star"
    }
    function icon_pixel(nx, ny, motif,    dist, r_in, d_shape, rim, glow, sh_a, bx, by, ax, ay) {
      # nx, ny in [-1, 1]
      dist = sqrt(nx*nx + ny*ny)
      # Rounded square mask (squircle)
      r_in = ((absf(nx)^4 + absf(ny)^4) ^ 0.25)
      if (r_in > 0.94) {
        px_r=0; px_g=0; px_b=0; px_a=0
        return
      }
      sh_a = 255
      if (r_in > 0.88) {
        sh_a = clamp255(255 * (1.0 - smoothstep(0.88, 0.94, r_in)))
      }

      bg_t = smoothstep(-0.9, 0.9, ny)
      px_r = lerp(bg1_r, bg2_r, bg_t)
      px_g = lerp(bg1_g, bg2_g, bg_t)
      px_b = lerp(bg1_b, bg2_b, bg_t)

      # Soft center bloom
      glow = exp(-dist * dist * 3.4)
      px_r = lerp(px_r, ac1_r, glow * 0.28)
      px_g = lerp(px_g, ac1_g, glow * 0.28)
      px_b = lerp(px_b, ac1_b, glow * 0.28)

      # Border ring
      if (r_in > 0.80 && r_in <= 0.89) {
        rim = 1.0 - absf(r_in - 0.845) / 0.045
        px_r = lerp(px_r, ac1_r, rim * 0.65)
        px_g = lerp(px_g, ac1_g, rim * 0.65)
        px_b = lerp(px_b, ac1_b, rim * 0.65)
      }

      d_shape = 9.0
      if (motif == "flask") {
        d_bulb = sqrt(nx*nx + (ny - 0.20)*(ny - 0.20)) - 0.36
        d_neck = (absf(nx) < 0.13 && ny < 0.05 && ny > -0.42) ? -0.05 : 0.2
        d_lip  = (absf(nx) < 0.21 && absf(ny + 0.43) < 0.06) ? -0.04 : 0.2
        d_shape = (d_bulb < d_neck) ? d_bulb : d_neck
        if (d_lip < d_shape) d_shape = d_lip
      } else if (motif == "key") {
        d_ring = absf(sqrt((nx + 0.22)*(nx + 0.22) + ny*ny) - 0.20) - 0.065
        d_shaft = (nx > -0.04 && nx < 0.48 && absf(ny) < 0.055) ? -0.04 : 0.2
        d_tooth = ((absf(nx - 0.32) < 0.05 || absf(nx - 0.44) < 0.05) && ny > 0.02 && ny < 0.22) ? -0.04 : 0.2
        d_shape = d_ring
        if (d_shaft < d_shape) d_shape = d_shaft
        if (d_tooth < d_shape) d_shape = d_tooth
      } else if (motif == "shield") {
        if (ny < 0.05 && ny > -0.50 && absf(nx) < 0.44) d_shape = -0.05
        else if (ny >= 0.05 && ny < 0.56 && absf(nx) < (0.44 * (1.0 - (ny - 0.05) / 0.56))) d_shape = -0.05
      } else if (motif == "book") {
        if (absf(ny) < 0.36 && absf(nx) < 0.52 && absf(nx) > 0.04) d_shape = -0.05
        if (absf(ny + 0.04) < 0.34 && absf(nx) <= 0.04) d_shape = 0.02
      } else if (motif == "flame") {
        bx = nx * (1.0 + 0.55 * smoothstep(-0.5, 0.5, ny))
        d_shape = sqrt(bx*bx + (ny - 0.08)*(ny - 0.08)) - 0.34
      } else if (motif == "moon") {
        d1 = sqrt(nx*nx + ny*ny) - 0.44
        d2 = sqrt((nx - 0.20)*(nx - 0.20) + (ny + 0.12)*(ny + 0.12)) - 0.36
        d_shape = (d1 < -d2) ? -d2 : d1
      } else if (motif == "circuit") {
        d_core = (absf(nx) < 0.20 && absf(ny) < 0.20) ? -0.05 : 0.2
        d_tr = ((absf(nx) < 0.04 && absf(ny) < 0.54) || (absf(ny) < 0.04 && absf(nx) < 0.54)) ? -0.04 : 0.2
        d_n = sqrt((absf(nx) - 0.46)*(absf(nx) - 0.46) + ny*ny) - 0.09
        d_n2 = sqrt(nx*nx + (absf(ny) - 0.46)*(absf(ny) - 0.46)) - 0.09
        d_shape = d_core
        if (d_tr < d_shape) d_shape = d_tr
        if (d_n < d_shape) d_shape = d_n
        if (d_n2 < d_shape) d_shape = d_n2
      } else {
        # 4-point arcane star + core ring
        ax = absf(nx); ay = absf(ny)
        d_shape = (sqrt(ax) + sqrt(ay)) - 0.72
      }

      if (d_shape < 0.03) {
        fg_blend = 1.0 - smoothstep(-0.03, 0.03, d_shape)
        hi_t = smoothstep(-0.45, 0.45, ny - nx * 0.4)
        fr = lerp(ac2_r, ac1_r, hi_t)
        fg = lerp(ac2_g, ac1_g, hi_t)
        fb = lerp(ac2_b, ac1_b, hi_t)
        px_r = lerp(px_r, fr, fg_blend)
        px_g = lerp(px_g, fg, fg_blend)
        px_b = lerp(px_b, fb, fg_blend)
      }
      px_a = sh_a
    }
    function scene_pixel(u, v, p_low,    sun_d, orb_g, h1, h2, water_y, wave, tow, vig, star_h, ec_d) {
      # u, v in [0, 1]
      px_r = lerp(bg1_r, bg2_r, v ^ 0.85)
      px_g = lerp(bg1_g, bg2_g, v ^ 0.85)
      px_b = lerp(bg1_b, bg2_b, v ^ 0.85)
      px_a = 255

      # Deterministic stars in upper sky
      if (v < 0.62) {
        gx = int(u * 48); gy = int(v * 30)
        star_h = ((gx * 73856093 + gy * 19349663 + rng) % 997)
        if (star_h < 18) {
          fx = (u * 48) - gx - 0.5
          fy = (v * 30) - gy - 0.5
          sd = sqrt(fx*fx + fy*fy)
          if (sd < 0.24) {
            sb = 1.0 - sd / 0.24
            px_r = lerp(px_r, ac2_r, sb * 0.85)
            px_g = lerp(px_g, ac2_g, sb * 0.85)
            px_b = lerp(px_b, ac2_b, sb * 0.85)
          }
        }
      }

      # Celestial orb & glow halo
      sun_d = sqrt((u - sun_u)*(u - sun_u)*aspect*aspect + (v - sun_v)*(v - sun_v))
      orb_g = exp(-sun_d * sun_d * 18.0)
      px_r = lerp(px_r, ac1_r, orb_g * 0.55)
      px_g = lerp(px_g, ac1_g, orb_g * 0.55)
      px_b = lerp(px_b, ac1_b, orb_g * 0.55)

      if (sun_d < 0.135) {
        disc_b = 1.0 - smoothstep(0.115, 0.135, sun_d)
        px_r = lerp(px_r, ac2_r, disc_b * 0.92)
        px_g = lerp(px_g, ac2_g, disc_b * 0.92)
        px_b = lerp(px_b, ac2_b, disc_b * 0.92)
        if (p_low ~ /eclipse|shadow|dark|void|night/) {
          ec_d = sqrt((u - sun_u - 0.03)*(u - sun_u - 0.03)*aspect*aspect + (v - sun_v + 0.015)*(v - sun_v + 0.015))
          if (ec_d < 0.105) {
            ec_m = 1.0 - smoothstep(0.088, 0.105, ec_d)
            px_r = lerp(px_r, bg1_r, ec_m * 0.92)
            px_g = lerp(px_g, bg1_g, ec_m * 0.92)
            px_b = lerp(px_b, bg1_b, ec_m * 0.92)
          }
        }
      }

      # Horizon silhouettes
      if (p_low ~ /city|tower|cyber|neon|spire|castle|vault/) {
        blk = int(u * 14)
        bh = 0.54 + 0.16 * ((sin(blk * 2.7 + phase) + 1.0) * 0.5)
        if (blk == 6 || blk == 7) bh = 0.44
        h1 = bh
      } else {
        h1 = 0.62 + 0.09 * sin(u * 7.2 + phase) + 0.04 * cos(u * 17.5 - phase)
      }
      if (v > h1) {
        px_r = lerp(px_r, sil_r + 14, 0.78)
        px_g = lerp(px_g, sil_g + 16, 0.78)
        px_b = lerp(px_b, sil_b + 22, 0.78)
      }

      h2 = 0.74 + 0.05 * sin(u * 5.1 + phase * 1.4) + 0.025 * sin(u * 19.0)
      if (v > h2) {
        px_r = sil_r; px_g = sil_g; px_b = sil_b
        # Water/floor shimmer aligned below celestial orb
        if (v > 0.80 && absf(u - sun_u) < 0.18) {
          wave = sin(v * 95.0 + u * 20.0)
          if (wave > 0.35) {
            sh = (1.0 - absf(u - sun_u) / 0.18) * ((wave - 0.35) / 0.65)
            px_r = lerp(px_r, ac1_r, sh * 0.65)
            px_g = lerp(px_g, ac1_g, sh * 0.65)
            px_b = lerp(px_b, ac1_b, sh * 0.65)
          }
        }
      }

      # Subtle editorial vignette
      vig = 1.0 - 0.35 * ((u - 0.5)*(u - 0.5) + (v - 0.5)*(v - 0.5)) * 2.2
      if (vig < 0.5) vig = 0.5
      px_r *= vig; px_g *= vig; px_b *= vig
    }
    function emit_svg(kind, p_txt, w, h, motif,    svg, i, sx, sy, sr, m_el, orb_x, orb_y) {
      printf "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"%d\" height=\"%d\" viewBox=\"0 0 %d %d\">\n", w, h, w, h
      printf "  <defs>\n"
      printf "    <linearGradient id=\"bg\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n"
      printf "      <stop offset=\"0%%\" stop-color=\"%s\"/>\n", rgbhex(bg1_r, bg1_g, bg1_b)
      printf "      <stop offset=\"100%%\" stop-color=\"%s\"/>\n", rgbhex(bg2_r, bg2_g, bg2_b)
      printf "    </linearGradient>\n"
      printf "    <linearGradient id=\"acc\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\">\n"
      printf "      <stop offset=\"0%%\" stop-color=\"%s\"/>\n", rgbhex(ac2_r, ac2_g, ac2_b)
      printf "      <stop offset=\"100%%\" stop-color=\"%s\"/>\n", rgbhex(ac1_r, ac1_g, ac1_b)
      printf "    </linearGradient>\n"
      printf "  </defs>\n"
      if (kind == "icon") {
        rx = int(w * 0.18)
        printf "  <rect x=\"2\" y=\"2\" width=\"%d\" height=\"%d\" rx=\"%d\" fill=\"url(#bg)\" stroke=\"%s\" stroke-width=\"2\"/>\n", w - 4, h - 4, rx, rgbhex(ac1_r, ac1_g, ac1_b)
        cx = w / 2.0; cy = h / 2.0; sc = w / 64.0
        printf "  <g transform=\"translate(%.1f,%.1f) scale(%.2f)\" fill=\"url(#acc)\">\n", cx, cy, sc
        if (motif == "flask") {
          printf "    <rect x=\"-6\" y=\"-18\" width=\"12\" height=\"4\" rx=\"2\"/>\n"
          printf "    <rect x=\"-4\" y=\"-15\" width=\"8\" height=\"10\"/>\n"
          printf "    <circle cx=\"0\" cy=\"7\" r=\"13\"/>\n"
        } else if (motif == "key") {
          printf "    <circle cx=\"-10\" cy=\"0\" r=\"9\" fill=\"none\" stroke=\"url(#acc)\" stroke-width=\"4\"/>\n"
          printf "    <rect x=\"-2\" y=\"-2\" width=\"20\" height=\"4\" rx=\"1\"/>\n"
          printf "    <rect x=\"9\" y=\"2\" width=\"3\" height=\"7\"/>\n"
          printf "    <rect x=\"14\" y=\"2\" width=\"3\" height=\"5\"/>\n"
        } else if (motif == "shield") {
          printf "    <path d=\"M-14,-16 L14,-16 L14,2 Q14,14 0,20 Q-14,14 -14,2 Z\"/>\n"
        } else if (motif == "moon") {
          printf "    <path d=\"M4,-16 A16,16 0 1,0 16,6 A12,12 0 1,1 4,-16 Z\"/>\n"
        } else {
          printf "    <path d=\"M0,-18 L4,-4 L18,0 L4,4 L0,18 L-4,4 L-18,0 L-4,-4 Z\"/>\n"
        }
        printf "  </g>\n"
      } else {
        printf "  <rect width=\"%d\" height=\"%d\" fill=\"url(#bg)\"/>\n", w, h
        for (i = 1; i <= 24; i++) {
          sx = int(lcg() * (w - 16)) + 8
          sy = int(lcg() * (h * 0.56)) + 8
          sr = sprintf("%.1f", 0.7 + lcg() * 1.4)
          printf "  <circle cx=\"%d\" cy=\"%d\" r=\"%s\" fill=\"%s\" opacity=\"0.75\"/>\n", sx, sy, sr, rgbhex(ac2_r, ac2_g, ac2_b)
        }
        orb_x = int(w * sun_u); orb_y = int(h * sun_v); orb_r = int((w < h ? w : h) * 0.14)
        printf "  <circle cx=\"%d\" cy=\"%d\" r=\"%d\" fill=\"%s\" opacity=\"0.25\"/>\n", orb_x, orb_y, orb_r * 2, rgbhex(ac1_r, ac1_g, ac1_b)
        printf "  <circle cx=\"%d\" cy=\"%d\" r=\"%d\" fill=\"url(#acc)\"/>\n", orb_x, orb_y, orb_r
        printf "  <path d=\"M0,%d Q%d,%d %d,%d T%d,%d L%d,%d L0,%d Z\" fill=\"%s\"/>\n", \
          int(h*0.72), int(w*0.24), int(h*0.54), int(w*0.52), int(h*0.69), w, int(h*0.66), w, h, h, rgbhex(sil_r, sil_g, sil_b)
      }
      printf "</svg>\n"
    }
    BEGIN {
      ascii_map = " !\"#$%&'\''()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~"
      for (i = 1; i <= length(ascii_map); i++) {
        ord_map[substr(ascii_map, i, 1)] = i + 31
      }
      init_bit_tables()

      kind = ENVIRON["SNAPE_IMG_KIND"]
      prompt = ENVIRON["SNAPE_IMG_PROMPT"]
      w = int(ENVIRON["SNAPE_IMG_W"] + 0)
      h = int(ENVIRON["SNAPE_IMG_H"] + 0)
      fmt = ENVIRON["SNAPE_IMG_FMT"]
      seed_in = ENVIRON["SNAPE_IMG_SEED"]

      if (w < 8) w = 64
      if (h < 8) h = 64
      if (w > 1024) w = 1024
      if (h > 1024) h = 1024

      if (seed_in != "" && seed_in ~ /^[0-9]+$/) rng = seed_in + 0
      else rng = hash_prompt(prompt "|" kind)
      if (rng <= 0) rng = 918273

      p_low = tolower(prompt)
      select_palette(p_low)
      motif = select_motif(p_low)
      aspect = w / h
      sun_u = 0.28 + 0.44 * lcg()
      sun_v = 0.28 + 0.16 * lcg()
      phase = lcg() * 6.283

      if (fmt == "svg") {
        emit_svg(kind, prompt, w, h, motif)
        exit 0
      }

      # Binary RGBA PNG stream (8-byte signature + IHDR + stored-deflate IDAT + IEND)
      printf "%c%c%c%c%c%c%c%c", 137, 80, 78, 71, 13, 10, 26, 10

      wr_chunk_header("IHDR", 13)
      chunk_write_u32be(w)
      chunk_write_u32be(h)
      chunk_write_byte(8)
      chunk_write_byte(6)
      chunk_write_byte(0)
      chunk_write_byte(0)
      chunk_write_byte(0)
      wr_chunk_end()

      row_bytes = 1 + w * 4
      raw_len = row_bytes * h
      n_blocks = int((raw_len + 65534) / 65535)
      if (n_blocks < 1) n_blocks = 1
      idat_len = 2 + raw_len + n_blocks * 5 + 4

      wr_chunk_header("IDAT", idat_len)
      chunk_write_byte(120) # 0x78 CMF
      chunk_write_byte(1)   # 0x01 FLG
      idat_raw_rem = raw_len
      blk_pos = 0
      ad_s1 = 1
      ad_s2 = 0

      for (y = 0; y < h; y++) {
        idat_emit_byte(0) # Filter type None
        if (kind == "icon") {
          ny = (2.0 * y + 1.0) / h - 1.0
          for (x = 0; x < w; x++) {
            nx = (2.0 * x + 1.0) / w - 1.0
            icon_pixel(nx, ny, motif)
            idat_emit_byte(clamp255(px_r))
            idat_emit_byte(clamp255(px_g))
            idat_emit_byte(clamp255(px_b))
            idat_emit_byte(clamp255(px_a))
          }
        } else {
          v = (y + 0.5) / h
          for (x = 0; x < w; x++) {
            u = (x + 0.5) / w
            scene_pixel(u, v, p_low)
            idat_emit_byte(clamp255(px_r))
            idat_emit_byte(clamp255(px_g))
            idat_emit_byte(clamp255(px_b))
            idat_emit_byte(clamp255(px_a))
          }
        }
      }

      adler32 = ad_s2 * 65536 + ad_s1
      chunk_write_u32be(adler32)
      wr_chunk_end()

      # IEND chunk (0-byte payload, static CRC 0xae426082)
      printf "%c%c%c%cIEND%c%c%c%c", 0, 0, 0, 0, 174, 66, 96, 130
      exit 0
    }
  ' > "$out_file"

  printf 'Generated %s (%dx%d %s) -> %s (/%s)\n' "$kind" "$img_w" "$img_h" "$fmt" "$out_file" "$(git_hash_safe "$out_file")"
}

snape_config_dir() {
  printf '%s' "${SNAPE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/lore-weaver}"
}

snape_server_url() {
  local config_dir stored
  config_dir="$(snape_config_dir)"
  stored=""
  [ ! -f "$config_dir/server" ] || stored="$(cat "$config_dir/server")"
  printf '%s' "${SNAPE_SERVER_URL:-${stored:-https://lore-weaver.ai.studio}}" | sed 's:/*$::'
}

snape_token_file() {
  printf '%s/session' "$(snape_config_dir)"
}

snape_load_token() {
  local token_file
  SNAPE_ACCESS_TOKEN=""
  if command -v secret-tool >/dev/null 2>&1; then
    SNAPE_ACCESS_TOKEN="$(secret-tool lookup service lore-weaver-snape account "${USER:-snape}" 2>/dev/null || true)"
  elif command -v security >/dev/null 2>&1; then
    SNAPE_ACCESS_TOKEN="$(security find-generic-password -s com.loreweaver.snape -a "${USER:-snape}" -w 2>/dev/null || true)"
  fi
  [ -n "$SNAPE_ACCESS_TOKEN" ] && { export SNAPE_ACCESS_TOKEN; return; }
  token_file="$(snape_token_file)"
  if [ -f "$token_file" ]; then
    SNAPE_ACCESS_TOKEN="$(cat "$token_file")"
    export SNAPE_ACCESS_TOKEN
  else
    SNAPE_ACCESS_TOKEN=""
  fi
}

snape_save_token() {
  local config_dir token_file
  config_dir="$(snape_config_dir)"
  token_file="$config_dir/session"
  if command -v secret-tool >/dev/null 2>&1 &&
    printf '%s' "$1" | secret-tool store --label='Lore Weaver Snape CLI' --stdin service lore-weaver-snape account "${USER:-snape}" >/dev/null 2>&1; then
    rm -f "$token_file"
    return
  fi
  if command -v security >/dev/null 2>&1 &&
    security add-generic-password -U -s com.loreweaver.snape -a "${USER:-snape}" -w "$1" >/dev/null 2>&1; then
    rm -f "$token_file"
    return
  fi
  umask 077
  mkdir -p "$config_dir"
  printf '%s' "$1" > "$token_file"
  chmod 600 "$token_file" 2>/dev/null || true
}

snape_json_field() {
  python3 -c 'import json,sys; value=json.load(sys.stdin);
key=sys.argv[1];
for part in key.split("."): value=value.get(part) if isinstance(value,dict) else None
if value is not None: print(value)' "$1"
}

snape_api_request() {
  local method="$1" path="$2" payload="${3:-}" server response status body
  server="$(snape_server_url)"
  case "$server" in
    https://*|http://*) ;;
    *) printf 'Invalid server URL: expected http:// or https://\n' >&2; return 2 ;;
  esac
  if [ "${SNAPE_FORCE_GUEST:-0}" = "1" ]; then
    SNAPE_ACCESS_TOKEN=""
  else
    snape_load_token
  fi
  local -a args
  args=(--silent --show-error --connect-timeout 10 --max-time "${SNAPE_API_TIMEOUT:-30}" -X "$method" -H 'Accept: application/json')
  if [ -n "$SNAPE_ACCESS_TOKEN" ]; then
    args+=(-H "Authorization: Bearer $SNAPE_ACCESS_TOKEN")
  fi
  if [ -n "${SNAPE_PAYLOAD_FILE:-}" ]; then
    args+=(-H 'Content-Type: application/json' --data-binary "@$SNAPE_PAYLOAD_FILE")
  elif [ -n "$payload" ]; then
    args+=(-H 'Content-Type: application/json' --data-binary "$payload")
  fi
  if ! response="$(curl "${args[@]}" --write-out $'\n%{http_code}' "$server$path")"; then
    printf 'Unable to reach Lore Weaver at %s\n' "$server" >&2
    return 1
  fi
  status="${response##*$'\n'}"
  body="${response%$'\n'*}"
  case "$status" in
    2??) printf '%s' "$body" ;;
    *)
      printf '%s' "$body" | python3 -c 'import json,sys;
try:
 d=json.load(sys.stdin); print(d.get("error", "Lore Weaver request failed."))
except Exception: print("Lore Weaver request failed.")' >&2
      return 1
      ;;
  esac
}

snape_agent_command() {
  local story_slug="" instruction="" story_root payload_file response_file applied story_git_dir
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --story)
        [ "$#" -ge 2 ] || { printf 'Usage: snape agent [--story slug] "instruction"\n' >&2; return 2; }
        story_slug="$2"
        shift 2
        ;;
      --help|-h)
        printf 'Usage: snape agent [--story slug] "instruction"\n'
        return 0
        ;;
      --)
        shift
        while [ "$#" -gt 0 ]; do
          instruction="${instruction:+$instruction }$1"
          shift
        done
        ;;
      *)
        instruction="${instruction:+$instruction }$1"
        shift
        ;;
    esac
  done
  [ -n "$instruction" ] || { printf 'An agent instruction is required.\n' >&2; return 2; }

  find_story_context "$story_slug"
  if [ -z "$CURRENT_STORY_DIR" ] || [ ! -f "$CURRENT_STORY_DIR/STORY.md" ]; then
    printf 'Run Snape agent from a story directory or provide --story <slug>.\n' >&2
    return 2
  fi
  story_root="$(cd "$CURRENT_STORY_DIR" && pwd -P)"
  payload_file="$(mktemp)" || return 1
  response_file="$(mktemp)" || { rm -f "$payload_file"; return 1; }
  if ! python3 - "$story_root" "$instruction" > "$payload_file" <<'PY'
import json, os, re, sys
root, instruction = sys.argv[1], sys.argv[2]
files = []
total = 0
for current, dirs, names in os.walk(root, followlinks=False):
    dirs[:] = [d for d in dirs if d != '.git' and not os.path.islink(os.path.join(current, d))]
    for name in names:
        full = os.path.join(current, name)
        if os.path.islink(full) or not name.lower().endswith(('.md', '.txt')):
            continue
        rel = os.path.relpath(full, root).replace(os.sep, '/')
        parts = rel.split('/')
        if re.search(r'[<>:"|?*\x00-\x1f]', rel) or any(
            part.endswith(('.', ' ')) or
            re.match(r'^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$', part, re.I)
            for part in parts
        ):
            raise SystemExit(f'Story file has a path unsupported by Snape: {rel}')
        with open(full, encoding='utf-8') as source:
            content = source.read()
        size = len(content.encode('utf-8'))
        if size > 100_000:
            raise SystemExit(f'Story file exceeds the 100 KB agent limit: {rel}')
        total += size
        if len(files) >= 50 or total > 500_000:
            raise SystemExit('Story workspace exceeds Snape agent limits (50 files / 500 KB).')
        files.append({'path': rel, 'content': content})
if len(instruction) > 4000:
    raise SystemExit('Agent instruction exceeds the 4000-character limit.')
print(json.dumps({'instruction': instruction, 'files': files}, ensure_ascii=False))
PY
  then
    rm -f "$payload_file" "$response_file"
    return 2
  fi

  printf 'Snape is working on %s...\n' "$CURRENT_STORY_SLUG" >&2
  if ! SNAPE_API_TIMEOUT=180 SNAPE_PAYLOAD_FILE="$payload_file" snape_api_request POST /api/snape/agent > "$response_file"; then
    rm -f "$payload_file" "$response_file"
    return 1
  fi
  applied="$(python3 - "$story_root" "$response_file" <<'PY'
import json, os, re, stat, sys
root = os.path.realpath(sys.argv[1])
with open(sys.argv[2], encoding='utf-8') as response_file:
    data = json.load(response_file)
result = data.get('result')
if not isinstance(result, dict) or not isinstance(result.get('summary'), str) or not isinstance(result.get('edits'), list):
    raise SystemExit('Lore Weaver returned an invalid Snape agent response.')
edits = result['edits']
seen = set()
prepared = []
total = 0
for edit in edits:
    if not isinstance(edit, dict) or not isinstance(edit.get('path'), str) or not isinstance(edit.get('content'), str):
        raise SystemExit('Lore Weaver returned a malformed workspace edit.')
    rel = edit['path']
    parts = rel.split('/')
    if not rel or rel != rel.strip() or rel.startswith('/') or '\\' in rel or re.search(r'[<>:"|?*\x00-\x1f]', rel) or any(p in ('', '.', '..') or p.endswith(('.', ' ')) or re.match(r'^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$', p, re.I) for p in parts) or not re.search(r'\.(md|txt)$', rel, re.I) or rel in seen:
        raise SystemExit(f'Lore Weaver returned an unsafe workspace path: {rel!r}')
    seen.add(rel)
    target = os.path.join(root, *parts)
    parent = os.path.realpath(os.path.dirname(target))
    if os.path.commonpath((root, parent)) != root or os.path.islink(target):
        raise SystemExit(f'Refusing to write outside the story workspace: {rel}')
    content = edit['content']
    size = len(content.encode('utf-8'))
    total += size
    if size > 100_000 or total > 500_000 or len(edits) > 50:
        raise SystemExit('Agent edits exceed Snape workspace limits.')
    for line_no, line in enumerate(content.splitlines(), 1):
        if line.endswith((' ', '\t')) or re.match(r'^(<<<<<<<|=======|>>>>>>>)', line):
            raise SystemExit(f'Agent edit failed local text checks: {rel}:{line_no}')
    prepared.append((target, rel, content))
for target, rel, content in prepared:
    os.makedirs(os.path.dirname(target), exist_ok=True)
    if os.path.islink(target) or os.path.commonpath((root, os.path.realpath(os.path.dirname(target)))) != root:
        raise SystemExit(f'Refusing to write through a workspace symlink: {rel}')
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, 'O_NOFOLLOW', 0), stat.S_IRUSR | stat.S_IWUSR | stat.S_IRGRP | stat.S_IROTH)
    with os.fdopen(fd, 'w', encoding='utf-8', newline='') as output:
        output.write(content)
print(json.dumps({'summary': result['summary'].strip(), 'paths': [rel for _, rel, _ in prepared]}))
PY
)" || { rm -f "$payload_file" "$response_file"; return 1; }
  rm -f "$payload_file" "$response_file"

  printf '%s\n' "$applied" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["summary"]); [print("  Updated " + p) for p in d["paths"]]'
  story_git_dir="$(get_story_git_dir "$CURRENT_STORY_DIR" "$CURRENT_STORY_SLUG")"
  if [ -f "$story_git_dir/HEAD" ]; then
    git --git-dir="$story_git_dir" --work-tree="$story_root" diff --check || {
      printf 'Snape edits were written, but git diff --check found issues.\n' >&2
      return 1
    }
  else
    printf 'Local text checks passed; initialize story Git to enable git diff --check.\n'
  fi
}

snape_open_url() {
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$1" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$1" >/dev/null 2>&1 &
  else
    return 1
  fi
}

snape_auth_command() {
  local action="${1:-status}" response device_code user_code verify_path interval token tries server
  [ "$#" -eq 0 ] || shift
  case "$action" in
    login)
      server="$(snape_server_url)"
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --server)
            [ "$#" -ge 2 ] || { printf 'Usage: snape auth login [--server URL]\n' >&2; return 2; }
            server="${2%/}"
            shift 2
            ;;
          *)
            printf 'Unknown auth login option: %s\n' "$1" >&2
            return 2
            ;;
        esac
      done
      case "$server" in https://*|http://*) ;; *) printf 'Invalid server URL.\n' >&2; return 2 ;; esac
      mkdir -p "$(snape_config_dir)"
      printf '%s' "$server" > "$(snape_config_dir)/server"
      chmod 600 "$(snape_config_dir)/server" 2>/dev/null || true
      response="$(snape_api_request POST /api/auth/cli/device '{}')" || return 1
      device_code="$(printf '%s' "$response" | snape_json_field deviceCode)"
      user_code="$(printf '%s' "$response" | snape_json_field userCode)"
      verify_path="$(printf '%s' "$response" | snape_json_field verificationPath)"
      interval="$(printf '%s' "$response" | snape_json_field intervalSeconds)"
      [ -n "$interval" ] || interval=3
      [ -n "$device_code" ] && [ -n "$user_code" ] && [ -n "$verify_path" ] || {
        printf 'Lore Weaver returned an invalid device authorization response.\n' >&2
        return 1
      }
      printf 'Authorize Snape CLI for your Lore Weaver account.\n\n'
      printf '  Visit: %s%s\n  Code:  %s\n\n' "$server" "$verify_path" "$user_code"
      if [ "${SNAPE_NO_BROWSER:-0}" != "1" ] && ! snape_open_url "$server$verify_path"; then
        printf 'No browser opener found; open the URL above manually.\n'
      fi
      printf 'Waiting for browser authorization'
      tries=0
      while [ "$tries" -lt 200 ]; do
        sleep "$interval"
        response="$(SNAPE_ACCESS_TOKEN= snape_api_request POST /api/auth/cli/device/token "{\"deviceCode\":\"$device_code\"}")" || return 1
        token="$(printf '%s' "$response" | snape_json_field token)"
        if [ -n "$token" ]; then
          snape_save_token "$token"
          printf '\nSnape CLI is signed in to %s.\n' "$server"
          response="$(snape_api_request GET /api/auth/me)" || return 1
          printf '%s\n' "$response" | python3 -c 'import json,sys; u=json.load(sys.stdin).get("user",{}); print("Signed in as %s" % (u.get("email") or u.get("displayName") or "Lore Weaver user"))'
          return 0
        fi
        printf '.'
        tries=$((tries + 1))
      done
      printf '\nAuthorization expired; run `snape auth login` again.\n' >&2
      return 1
      ;;
    status)
      snape_load_token
      if [ -z "$SNAPE_ACCESS_TOKEN" ]; then
        printf 'Not signed in. Run `snape auth login`.\n'
        return 0
      fi
      response="$(snape_api_request GET /api/auth/me)" || return 1
      printf '%s\n' "$response" | python3 -c 'import json,sys; d=json.load(sys.stdin); u=d.get("user",{}); print("Signed in as %s (%s)" % (u.get("email") or u.get("displayName") or "Lore Weaver user", u.get("uid", "unknown")))'
      ;;
    logout)
      snape_load_token
      if [ -n "$SNAPE_ACCESS_TOKEN" ]; then
        if ! snape_api_request POST /api/auth/logout '{}' >/dev/null; then
          printf 'Remote logout failed; removing the local token anyway.\n' >&2
        fi
      fi
      if command -v secret-tool >/dev/null 2>&1; then
        secret-tool clear service lore-weaver-snape account "${USER:-snape}" >/dev/null 2>&1 || true
      elif command -v security >/dev/null 2>&1; then
        security delete-generic-password -s com.loreweaver.snape -a "${USER:-snape}" >/dev/null 2>&1 || true
      fi
      rm -f "$(snape_token_file)"
      printf 'Snape CLI signed out.\n'
      ;;
    *)
      printf 'Usage: snape auth login [--server URL] | status | logout\n' >&2
      return 2
      ;;
  esac
}

snape_community_command() {
  local action="${2:-}" public_id="${3:-}" target_type="" target_id="" as_json=0
  local body="" reaction_key="" query="" url response method
  [ "$#" -lt 2 ] || shift 2
  case "$action" in
    stories)
      response="$(snape_api_request GET /api/public-stories)" || return 1
      printf '%s' "$response" | python3 -c 'import json,sys; d=json.load(sys.stdin); stories=d.get("stories",[]);
if "--json" in sys.argv: print(json.dumps(d,indent=2))
else:
 [print("%s\\t%s\\t%s" % (s.get("id",""),s.get("title","Untitled"),s.get("authorName",""))) for s in stories]' "$@"
      ;;
    comment|comments|kudos|reactions|turn)
      case "$public_id" in
        *[!A-Za-z0-9_-]*|'') printf 'A valid public story ID is required.\n' >&2; return 2 ;;
      esac
      shift
      if [ "$action" = turn ]; then
        snape_community_turn_command "$public_id" "$@"
      else
        snape_community_resource_command "$action" "$public_id" "$@"
      fi
      ;;
    *)
      printf 'Usage: snape community stories | turn <id> <text> [--title TITLE] [--guest] [--password PASSWORD] | comments <id> | comment <id> <text> | kudos <id> [give] | reactions <id> [toggle KEY]\n' >&2
      return 2
      ;;
  esac
}

snape_community_turn_command() {
  local public_id="$1" title="" text="" password="" as_json=0 force_guest=0 payload response
  shift
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --title)
        [ "$#" -ge 2 ] || { printf 'Missing value for --title.\n' >&2; return 2; }
        title="$2"
        shift 2
        ;;
      --password)
        [ "$#" -ge 2 ] || { printf 'Missing value for --password.\n' >&2; return 2; }
        password="$2"
        force_guest=1
        shift 2
        ;;
      --guest)
        force_guest=1
        shift
        ;;
      --json)
        as_json=1
        shift
        ;;
      --*)
        printf 'Unknown turn option: %s\n' "$1" >&2
        return 2
        ;;
      *)
        text="${text}${text:+ }$1"
        shift
        ;;
    esac
  done
  [ -n "$text" ] || {
    printf 'Usage: snape community turn <public-story-id> <text> [--title TITLE] [--guest] [--password PASSWORD]\n' >&2
    return 2
  }
  if [ "$force_guest" -eq 1 ]; then
    response="$(SNAPE_FORCE_GUEST=1 snape_api_request GET "/api/public-stories/$public_id")" || return 1
  else
    response="$(snape_api_request GET "/api/public-stories/$public_id")" || return 1
  fi
  if ! printf '%s\n' "$response" | python3 -c 'import json,sys
try:
 story=json.load(sys.stdin).get("story")
except json.JSONDecodeError:
 print("Unable to verify the target story; refusing to post.",file=sys.stderr)
 sys.exit(2)
if not isinstance(story,dict) or story.get("isPlayground") is not True:
 print("Refusing to post a turn: only the shared Playground accepts turns.",file=sys.stderr)
 sys.exit(1)' ; then
    return 2
  fi
  payload="$(python3 -c 'import json,sys; data={"body":sys.argv[1],"sceneTitle":sys.argv[2]};
if sys.argv[3]: data["password"]=sys.argv[3]
print(json.dumps(data))' "$text" "$title" "$password")"
  if [ "$force_guest" -eq 1 ]; then
    response="$(SNAPE_FORCE_GUEST=1 snape_api_request POST "/api/public-stories/$public_id/turns" "$payload")" || return 1
  else
    response="$(snape_api_request POST "/api/public-stories/$public_id/turns" "$payload")" || return 1
  fi
  if [ "$as_json" -eq 1 ]; then
    printf '%s\n' "$response" | python3 -m json.tool
  else
    printf '%s\n' "$response" | python3 -c 'import json,sys; story=json.load(sys.stdin).get("story",{}); turns=story.get("turns",[]); turn=turns[-1] if turns else {}; print("Posted turn %s: %s (by %s)" % (turn.get("turnNumber","?"),turn.get("sceneTitle","Untitled"),turn.get("authorName","Guest")))'
  fi
}

snape_community_resource_command() {
  local action="$1" public_id="$2" target_type="" target_id="" as_json=0
  local body="" reaction_key="" query="" url response method
  shift 2
  case "$action" in
    comments|comment)
      if [ "$action" = comment ]; then
        body="${1:-}"
        [ -n "$body" ] || { printf 'Usage: snape community comment <public-story-id> <text> [--target chapter|turn] [--id ID]\n' >&2; return 2; }
        shift
        method=POST
      else
        method=GET
      fi
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --target) [ "$#" -ge 2 ] || return 2; target_type="$2"; shift 2 ;;
          --id) [ "$#" -ge 2 ] || return 2; target_id="$2"; shift 2 ;;
          --json) as_json=1; shift ;;
          *) printf 'Unknown community option: %s\n' "$1" >&2; return 2 ;;
        esac
      done
      case "$target_type" in turn) target_type=scene ;; ""|story|chapter|scene) ;; *) printf 'Target must be story, chapter, or turn.\n' >&2; return 2 ;; esac
      if [ "$target_type" = chapter ] || [ "$target_type" = scene ]; then
        [ -n "$target_id" ] || { printf 'A chapter or turn target requires --id.\n' >&2; return 2; }
      fi
      if [ -n "$target_id" ]; then
        case "$target_id" in *[!A-Za-z0-9_-]*) printf 'Invalid target ID.\n' >&2; return 2 ;; esac
      fi
      if [ "$method" = POST ]; then
        [ -n "$target_type" ] || target_type=story
        [ -n "$target_id" ] || target_id="$public_id"
        body="$(python3 -c 'import json,sys; print(json.dumps({"body":sys.argv[1],"targetType":sys.argv[2],"targetId":sys.argv[3]}))' "$body" "$target_type" "$target_id")"
        response="$(snape_api_request POST "/api/public-stories/$public_id/comments" "$body")" || return 1
      else
        if [ -n "$target_type" ]; then
          [ -n "$target_id" ] || target_id="$public_id"
          query="?targetType=$target_type&targetId=$target_id"
        fi
        response="$(snape_api_request GET "/api/public-stories/$public_id/comments$query")" || return 1
      fi
      if [ "$as_json" -eq 1 ]; then
        printf '%s\n' "$response" | python3 -m json.tool
      else
        printf '%s\n' "$response" | python3 -c 'import json,sys; d=json.load(sys.stdin); comments=d.get("comments") or ([d["comment"]] if "comment" in d else []);
if not comments: print("No comments.")
else:
 [print("[%s] %s (%s): %s" % (c.get("targetLabel") or c.get("targetType") or "story",c.get("authorName","Reader"),c.get("moderationStatus","approved"),c.get("body",""))) for c in comments]'
      fi
      ;;
    kudos|reactions)
      if [ "$action" = kudos ] && [ "${1:-}" = give ]; then
        shift
        method=POST
      elif [ "$action" = reactions ] && [ "${1:-}" = toggle ]; then
        shift
        reaction_key="${1:-}"
        [ -n "$reaction_key" ] || { printf 'Usage: snape community reactions toggle <public-story-id> <reaction-key> [--target ...]\n' >&2; return 2; }
        shift
        method=POST
      else
        method=GET
      fi
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --target) [ "$#" -ge 2 ] || return 2; target_type="$2"; shift 2 ;;
          --id) [ "$#" -ge 2 ] || return 2; target_id="$2"; shift 2 ;;
          --json) as_json=1; shift ;;
          *) printf 'Unknown community option: %s\n' "$1" >&2; return 2 ;;
        esac
      done
      case "$target_type" in turn) target_type=scene ;; ""|story|chapter|scene) ;; *) printf 'Target must be story, chapter, or turn.\n' >&2; return 2 ;; esac
      [ -n "$target_type" ] || target_type=story
      [ -n "$target_id" ] || target_id="$public_id"
      url="/api/public-stories/$public_id/$action?targetType=$target_type&targetId=$target_id"
      if [ "$method" = POST ]; then
        if [ "$action" = kudos ]; then
          body="$(python3 -c 'import json,sys; print(json.dumps({"targetType":sys.argv[1],"targetId":sys.argv[2]}))' "$target_type" "$target_id")"
        else
          body="$(python3 -c 'import json,sys; print(json.dumps({"reactionKey":sys.argv[1],"targetType":sys.argv[2],"targetId":sys.argv[3]}))' "$reaction_key" "$target_type" "$target_id")"
        fi
        response="$(snape_api_request POST "/api/public-stories/$public_id/$action" "$body")" || return 1
      else
        response="$(snape_api_request GET "$url")" || return 1
      fi
      if [ "$as_json" -eq 1 ]; then
        printf '%s\n' "$response" | python3 -m json.tool
      else
        printf '%s\n' "$response" | python3 -m json.tool
      fi
      ;;
  esac
}

cmd="${1:-help}"
if [ "$#" -gt 0 ]; then
  shift
fi

case "$cmd" in
  auth)
    snape_auth_command "$@"
    ;;

  agent)
    snape_agent_command "$@"
    ;;

  community)
    snape_community_command community "$@"
    ;;

  clone)
    src_url="${1:-}"
    target_dir="${2:-}"
    if [ -z "$src_url" ]; then
      printf 'Usage: snape clone <url-or-story-slug> [directory]\n' >&2
      exit 1
    fi

    # Determine story slug and full clone URL
    if echo "$src_url" | grep -qE '^(https?|git|ssh)://|^git@'; then
      clone_url="$src_url"
      slug="$(basename "$src_url" | sed 's/\.git$//; s|/$||')"
    else
      slug="$(slugify "$src_url")"
      origin_remote="$(git remote get-url origin 2>/dev/null || echo "")"
      if [ -n "$origin_remote" ]; then
        base_remote="$(printf '%s' "$origin_remote" | sed -E 's|/(site|my)(\.git)?$||; s|/git/(site|my)(\.git)?$||; s|/$||')"
        clone_url="${base_remote}/${slug}"
      else
        clone_url="https://lore-weaver.ai.studio/${slug}"
      fi
    fi

    if [ -z "$target_dir" ]; then
      target_dir="$slug"
    fi

    printf 'Cloning story from %s into %s...\n' "$clone_url" "$target_dir"
    git clone "$clone_url" "$target_dir"

    # Configure local user identity in cloned repo if needed
    if ! git -C "$target_dir" config user.name >/dev/null 2>&1; then
      git -C "$target_dir" config user.name "Lore Weaver Chronicler"
      git -C "$target_dir" config user.email "chronicler@lore-weaver.local"
    fi

    printf 'Successfully cloned %s!\n' "$slug"
    printf 'Next steps:\n  cd %s\n  ./snape.sh new turn 2 "Second Scene Title"\n' "$target_dir"
    ;;

  init)
    target_spec="${1:-}"
    if [ "$target_spec" = "--all" ] || [ -z "$target_spec" ]; then
      if [ -d "stories" ]; then
        for sdir in stories/*; do
          [ -d "$sdir" ] || continue
          slug="$(basename "$sdir")"
          find_story_context "$slug"
          init_story_repo "$slug" "$sdir"
          printf 'Initialized Git repository for story: %s\n' "$slug"
        done
      elif [ -f "STORY.md" ]; then
        slug="$(basename "$PWD")"
        find_story_context "$slug"
        init_story_repo "$slug" "."
        printf 'Initialized Git repository for story: %s\n' "$slug"
      else
        printf 'No stories found to initialize.\n' >&2
      fi
    else
      slug="$(slugify "$target_spec")"
      find_story_context "$slug"
      init_story_repo "$slug" "$CURRENT_STORY_DIR"
      printf 'Initialized Git repository for story: %s\n' "$slug"
    fi
    ;;

  ls|list)
    printf 'STORIES\n'
    if [ -d "stories" ]; then
      for dir in stories/*; do
        [ -d "$dir" ] || continue
        slug="$(basename "$dir")"
        story_md="$dir/STORY.md"
        h="$(short12 "$(git_hash_safe "$story_md")")"
        tcount="$(find "$dir/turns" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
        ccount="$(find "$dir/chapters" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
        acount="$(find "$dir/assets" -maxdepth 1 -type f 2>/dev/null | wc -l | tr -d ' ')"
        printf '  %-28s  /%s  (%s ch, %s turns, %s assets)\n' "$slug" "$h" "$ccount" "$tcount" "$acount"
      done
    elif [ -f "STORY.md" ]; then
      slug="$(basename "$PWD")"
      h="$(short12 "$(git_hash_safe "STORY.md")")"
      tcount="$(find "turns" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
      ccount="$(find "chapters" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
      acount="$(find "assets" -maxdepth 1 -type f 2>/dev/null | wc -l | tr -d ' ')"
      printf '  %-28s  /%s  (%s ch, %s turns, %s assets)\n' "$slug" "$h" "$ccount" "$tcount" "$acount"
    else
      printf '  (no stories directory yet)\n'
    fi
    if [ -d "files" ]; then
      printf '\nFILES\n'
      for f in files/*; do
        [ -f "$f" ] || continue
        h="$(short12 "$(git_hash_safe "$f")")"
        printf '  %-28s  /%s\n' "$f" "$h"
      done
    fi
    ;;

  tree)
    slug="${1:-}"
    find_story_context "$slug"
    if [ -z "$CURRENT_STORY_SLUG" ] || [ ! -d "$CURRENT_STORY_DIR" ]; then
      printf 'Usage: snape tree <story-slug>\n' >&2
      exit 1
    fi
    dir="$CURRENT_STORY_DIR"
    slug="$CURRENT_STORY_SLUG"

    printf 'STORY: %s  (/%s)\n' "$slug" "$(short12 "$(git_hash_safe "$dir/STORY.md")")"

    printf '\nCHAPTERS\n'
    if [ -d "$dir/chapters" ]; then
      found_ch=0
      for cf in "$dir"/chapters/*.md; do
        [ -f "$cf" ] || continue
        found_ch=1
        cname="$(basename "$cf")"
        chash="$(short12 "$(git_hash_safe "$cf")")"
        printf '  %s  (/%s)\n' "$cname" "$chash"
        turn_ids="$(grep -m1 '^turnIds:' "$cf" | sed 's/^turnIds:[[:space:]]*//' || true)"
        if [ -n "$turn_ids" ]; then
          OLD_IFS="$IFS"
          IFS=','
          for raw_tid in $turn_ids; do
            IFS="$OLD_IFS"
            tid="$(printf '%s' "$raw_tid" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
            [ -n "$tid" ] || continue
            if [ -d "$dir/turns" ]; then
              for tf in "$dir"/turns/*.md; do
                [ -f "$tf" ] || continue
                if grep -q "^id:[[:space:]]*${tid}\$" "$tf" 2>/dev/null; then
                  printf '    -> %s  (/%s)\n' "$(basename "$tf")" "$(short12 "$(git_hash_safe "$tf")")"
                fi
              done
            fi
          done
          IFS="$OLD_IFS"
        fi
      done
      if [ "$found_ch" -eq 0 ]; then
        printf '  (none)\n'
      fi
    else
      printf '  (none)\n'
    fi

    printf '\nTURNS\n'
    if [ -d "$dir/turns" ]; then
      for tf in "$dir"/turns/*.md; do
        [ -f "$tf" ] || continue
        printf '  %s  (/%s)\n' "$(basename "$tf")" "$(git_hash_safe "$tf" | cut -c1-12)"
      done
    else
      printf '  (none)\n'
    fi

    printf '\nASSETS\n'
    if [ -d "$dir/assets" ]; then
      found_a=0
      for af in "$dir"/assets/*; do
        [ -f "$af" ] || continue
        found_a=1
        printf '  %s  (/%s)\n' "$(basename "$af")" "$(git_hash_safe "$af" | cut -c1-12)"
      done
      if [ "$found_a" -eq 0 ]; then
        printf '  (none)\n'
      fi
    else
      printf '  (none)\n'
    fi
    ;;

  new)
    kind="${1:-}"
    if [ "$#" -gt 0 ]; then
      shift
    fi
    case "$kind" in
      story)
        raw_slug="${1:-}"
        title="${2:-}"
        if [ -z "$raw_slug" ] || [ -z "$title" ]; then
          printf 'Usage: snape new story <slug> "Story Title"\n' >&2
          exit 1
        fi
        slug="$(slugify "$raw_slug")"
        dir="stories/$slug"
        mkdir -p "$dir/chapters" "$dir/turns" "$dir/assets"
        story_id="proj-$slug"
        now_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        cat > "$dir/STORY.md" <<EOF
---
type: story
id: $story_id
title: $title
universe: Original Universe
setting: Uncharted Setting
tone: Literary
author: Console Chronicler
private: false
updatedAt: $now_iso
---

# $title

## Premise

Drafted via the Snape CLI.
EOF
        cat > "$dir/meta.json" <<EOF
{
  "id": "$story_id",
  "protagonistId": "char-1",
  "characters": [],
  "crossIndex": []
}
EOF
        cat > "$dir/turns/turn-01-opening.md" <<EOF
---
type: turn
id: ${story_id}-turn-1
storyId: $story_id
turnNumber: 1
title: Opening
location: Uncharted Setting
inStoryTime: Day 1
activeCharacters: 
---

# Turn 01 — Opening

Begin writing here and run \`snape sync\` to publish.
EOF
        printf 'Created %s/STORY.md (/%s)\n' "$dir" "$(git_hash_safe "$dir/STORY.md")"
        find_story_context "$slug"
        commit_story_changes "$slug" "$dir" "Initialize story $slug: $title"
        ;;

      chapter)
        find_story_context "${1:-}"
        slug="$CURRENT_STORY_SLUG"
        dir="$CURRENT_STORY_DIR"
        ch_num="${2:-1}"
        title="${3:-}"
        if [ -z "$slug" ] || [ -z "$title" ]; then
          printf 'Usage: snape new chapter <story-slug> <number> "Chapter Title"\n' >&2
          exit 1
        fi
        mkdir -p "$dir/chapters"
        story_id="proj-$slug"
        if [ -f "$dir/STORY.md" ]; then
          parsed_id="$(grep -m1 '^id:' "$dir/STORY.md" | sed 's/^id:[[:space:]]*//' || true)"
          if [ -n "$parsed_id" ]; then story_id="$parsed_id"; fi
        fi
        num_pad="$(pad2 "$ch_num")"
        ch_slug="$(slugify "$title")"
        ch_file="$dir/chapters/chapter-${num_pad}-${ch_slug}.md"
        cat > "$ch_file" <<EOF
---
type: chapter
id: ${story_id}-ch-${ch_num}
storyId: $story_id
chapterNumber: $ch_num
title: $title
summary: 
turnIds: 
---

# Chapter ${num_pad} — $title
EOF
        printf 'Created %s (/%s)\n' "$ch_file" "$(git_hash_safe "$ch_file")"
        commit_story_changes "$slug" "$dir" "Add Chapter ${num_pad}: $title"
        ;;

      turn)
        find_story_context "${1:-}"
        slug="$CURRENT_STORY_SLUG"
        dir="$CURRENT_STORY_DIR"
        turn_num="${2:-1}"
        title="${3:-}"
        if [ "$#" -ge 3 ]; then shift 3; else shift "$#"; fi
        chapter_link=""
        while [ "$#" -gt 0 ]; do
          case "$1" in
            --chapter)
              chapter_link="${2:-}"
              shift 2 || shift "$#"
              ;;
            *)
              shift
              ;;
          esac
        done
        if [ -z "$slug" ] || [ -z "$title" ]; then
          printf 'Usage: snape new turn <story-slug> <number> "Turn Title" [--chapter <n>]\n' >&2
          exit 1
        fi
        mkdir -p "$dir/turns"
        story_id="proj-$slug"
        if [ -f "$dir/STORY.md" ]; then
          parsed_id="$(grep -m1 '^id:' "$dir/STORY.md" | sed 's/^id:[[:space:]]*//' || true)"
          if [ -n "$parsed_id" ]; then story_id="$parsed_id"; fi
        fi
        num_pad="$(pad2 "$turn_num")"
        t_slug="$(slugify "$title")"
        turn_id="${story_id}-turn-${turn_num}"
        turn_file="$dir/turns/turn-${num_pad}-${t_slug}.md"
        cat > "$turn_file" <<EOF
---
type: turn
id: $turn_id
storyId: $story_id
turnNumber: $turn_num
title: $title
location: Uncharted Setting
inStoryTime: Ongoing
activeCharacters: 
---

# Turn ${num_pad} — $title

Write your turn prose here.
EOF
        printf 'Created %s (/%s)\n' "$turn_file" "$(git_hash_safe "$turn_file")"

        if [ -n "$chapter_link" ] && [ -d "$dir/chapters" ]; then
          ch_pad="$(pad2 "$chapter_link")"
          for cf in "$dir"/chapters/chapter-"${ch_pad}"-*.md; do
            [ -f "$cf" ] || continue
            tmp_cf="${cf}.tmp"
            awk -v tid="$turn_id" '
              BEGIN { updated = 0 }
              /^turnIds:/ {
                val = $0
                sub(/^turnIds:[[:space:]]*/, "", val)
                if (val == "") {
                  print "turnIds: " tid
                } else if (index("," val ",", "," tid ",") == 0 && index(val, tid) == 0) {
                  print "turnIds: " val ", " tid
                } else {
                  print $0
                }
                updated = 1
                next
              }
              { print }
            ' "$cf" > "$tmp_cf" && mv "$tmp_cf" "$cf"
            printf 'Linked %s into chapter %s (%s)\n' "$turn_id" "$chapter_link" "$(basename "$cf")"
            break
          done
        fi
        commit_story_changes "$slug" "$dir" "Add Turn ${num_pad}: $title"
        ;;

      *)
        printf 'Usage: snape new <story|chapter|turn> ...\n' >&2
        exit 1
        ;;
    esac
    ;;

  attach)
    find_story_context "${1:-}"
    slug="$CURRENT_STORY_SLUG"
    dir="$CURRENT_STORY_DIR"
    src_file="${2:-}"
    if [ "$#" -ge 2 ]; then shift 2; else shift "$#"; fi
    target_turn=""
    target_ch=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --turn)
          target_turn="${2:-}"
          shift 2 || shift "$#"
          ;;
        --chapter)
          target_ch="${2:-}"
          shift 2 || shift "$#"
          ;;
        *)
          shift
          ;;
      esac
    done
    if [ -z "$slug" ] || [ -z "$src_file" ] || [ ! -f "$src_file" ]; then
      printf 'Usage: snape attach <story-slug> <path-to-file> [--turn <n>] [--chapter <n>]\n' >&2
      exit 1
    fi
    mkdir -p "$dir/assets"
    base_name="$(basename "$src_file")"
    dest="$dir/assets/$base_name"
    cp "$src_file" "$dest"
    blob_hash="$(git_hash_safe "$dest")"
    printf 'Attached %s (/%s)\n' "$dest" "$blob_hash"

    link_illustration() {
      local md_file="$1"
      local tmp_f="${md_file}.tmp"
      awk -v url="/$blob_hash" -v cap="$base_name" '
        BEGIN { in_fm = 0; replaced = 0; done_fm = 0 }
        NR == 1 && /^---$/ { in_fm = 1; print; next }
        in_fm && /^---$/ {
          if (!replaced) {
            print "illustration: " url
            print "illustrationCaption: " cap
          }
          in_fm = 0
          done_fm = 1
          print
          next
        }
        in_fm && /^illustration:/ {
          print "illustration: " url
          replaced = 1
          next
        }
        { print }
      ' "$md_file" > "$tmp_f" && mv "$tmp_f" "$md_file"
      printf 'Linked illustration into %s\n' "$md_file"
    }

    if [ -n "$target_turn" ] && [ -d "$dir/turns" ]; then
      t_pad="$(pad2 "$target_turn")"
      for tf in "$dir"/turns/turn-"${t_pad}"-*.md; do
        [ -f "$tf" ] || continue
        link_illustration "$tf"
        break
      done
    fi
    if [ -n "$target_ch" ] && [ -d "$dir/chapters" ]; then
      c_pad="$(pad2 "$target_ch")"
      for cf in "$dir"/chapters/chapter-"${c_pad}"-*.md; do
        [ -f "$cf" ] || continue
        link_illustration "$cf"
        break
      done
    fi
    commit_story_changes "$slug" "$dir" "Attach $base_name to story $slug"
    ;;

  hash)
    spec="${1:-}"
    if [ -z "$spec" ]; then
      found=0
      if [ -f "STORY.md" ]; then
        printf 'story\t%s\t%s\n' "STORY.md" "$(git_hash_safe "STORY.md")"
        found=1
      fi
      if [ -d "stories" ]; then
        for story_dir in stories/*; do
          [ -d "$story_dir" ] || continue
          slug="$(basename "$story_dir")"
          if [ -f "$story_dir/STORY.md" ]; then
            story_git="$(get_story_git_dir "$story_dir" "$slug")"
            if [ -d "$story_git" ]; then
              story_hash="$(git_hash_safe "$story_dir/STORY.md")"
            else
              story_hash="$(git_hash_safe "$story_dir/STORY.md")"
            fi
            printf 'story\t%s\t%s\n' "$story_dir/STORY.md" "$story_hash"
            found=1
          fi
          if [ -d "$story_dir/chapters" ]; then
            for chapter_file in "$story_dir"/chapters/*.md; do
              [ -f "$chapter_file" ] || continue
              story_git="$(get_story_git_dir "$story_dir" "$slug")"
              if [ -d "$story_git" ]; then
                chapter_hash="$(git_hash_safe "$chapter_file")"
              else
                chapter_hash="$(git_hash_safe "$chapter_file")"
              fi
              printf 'chapter\t%s\t%s\n' "$chapter_file" "$chapter_hash"
              found=1
            done
          fi
          if [ -d "$story_dir/turns" ]; then
            for turn_file in "$story_dir"/turns/*.md; do
              [ -f "$turn_file" ] || continue
              story_git="$(get_story_git_dir "$story_dir" "$slug")"
              if [ -d "$story_git" ]; then
                turn_hash="$(git_hash_safe "$turn_file")"
              else
                turn_hash="$(git_hash_safe "$turn_file")"
              fi
              printf 'turn\t%s\t%s\n' "$turn_file" "$turn_hash"
              found=1
            done
          fi
        done
      fi
      if [ "$found" -eq 0 ]; then
        printf 'No stories, chapters, or turns found.\n'
      fi
      exit 0
    fi
    if printf '%s' "$spec" | grep -Eq '^[0-9a-fA-F]{7,40}$'; then
      resolved=""
      blob_path=""
      if git rev-parse --verify "${spec}^{blob}" >/dev/null 2>&1; then
        resolved="$(git rev-parse "${spec}^{blob}")"
        blob_path="$(git rev-list --objects --all | awk -v h="$resolved" '$1 == h { print substr($0, index($0, " ") + 1); exit }')"
      fi
      if [ -z "$resolved" ] && [ -d "stories" ]; then
        for story_dir in stories/*; do
          [ -d "$story_dir" ] || continue
          slug="$(basename "$story_dir")"
          story_git="$(get_story_git_dir "$story_dir" "$slug")"
          if [ -d "$story_git" ] && git --git-dir="$story_git" --work-tree="$(cd "$story_dir" && pwd)" rev-parse --verify "${spec}^{blob}" >/dev/null 2>&1; then
            resolved="$(git --git-dir="$story_git" --work-tree="$(cd "$story_dir" && pwd)" rev-parse "${spec}^{blob}")"
            blob_path="$(git --git-dir="$story_git" --work-tree="$(cd "$story_dir" && pwd)" rev-list --objects --all | awk -v h="$resolved" '$1 == h { print substr($0, index($0, " ") + 1); exit }')"
            [ -z "$blob_path" ] || blob_path="$story_dir/$blob_path"
            break
          fi
        done
      fi
      if [ -n "$resolved" ]; then
        printf 'blob\t%s\t%s\n' "${blob_path:-$resolved}" "$resolved"
        exit 0
      fi
      printf 'Blob SHA-1 not found: %s\n' "$spec" >&2
      exit 1
    fi
    case "$spec" in
      */*)
        slug="${spec%%/*}"
        part="${spec#*/}"
        if [ -f "stories/$slug/$part" ]; then
          git_hash_safe "stories/$slug/$part"
          exit 0
        fi
        if [ -f "stories/$slug/turns/${part}.md" ]; then
          git_hash_safe "stories/$slug/turns/${part}.md"
          exit 0
        fi
        for candidate in "stories/$slug/turns/${part}"-*.md "stories/$slug/chapters/${part}"-*.md "stories/$slug/assets/${part}"*; do
          if [ -f "$candidate" ]; then
            git_hash_safe "$candidate"
            exit 0
          fi
        done
        ;;
      *)
        if [ -f "$spec" ]; then
          git_hash_safe "$spec"
          exit 0
        elif [ -f "stories/$spec/STORY.md" ]; then
          git_hash_safe "stories/$spec/STORY.md"
          exit 0
        elif [ -f "STORY.md" ]; then
          git_hash_safe "STORY.md"
          exit 0
        fi
        ;;
    esac
    printf 'Object not found for: %s\n' "$spec" >&2
    exit 1
    ;;

  savepoint)
    find_story_context "${1:-}"
    slug="$CURRENT_STORY_SLUG"
    tag_name="$(slugify "${2:-}")"
    msg="${3:-Save point $tag_name for $slug}"
    if [ -z "$slug" ] || [ -z "$tag_name" ]; then
      printf 'Usage: snape savepoint <story-slug> <tag-name> [message]\n' >&2
      exit 1
    fi
    full_tag="${slug}/${tag_name}"
    git tag -a "$full_tag" -m "$msg"
    printf 'Created savepoint tag %s (/%s)\n' "$full_tag" "$(git rev-parse "refs/tags/$full_tag")"
    ;;

  commit)
    slug="${1:-}"
    msg="${2:-Update story manuscript via Snape CLI}"
    find_story_context "$slug"
    if [ -n "$CURRENT_STORY_SLUG" ]; then
      commit_story_changes "$CURRENT_STORY_SLUG" "$CURRENT_STORY_DIR" "$msg"
    else
      if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
        git add -A
        git commit -m "$msg"
        printf 'Committed site changes: %s\n' "$msg"
      else
        printf 'Working tree clean. Nothing to commit.\n'
      fi
    fi
    ;;

  log)
    slug="${1:-}"
    if [ "$#" -gt 0 ]; then shift; fi
    find_story_context "$slug"
    if [ -n "$CURRENT_STORY_SLUG" ]; then
      sgit="$(get_story_git_dir "$CURRENT_STORY_DIR" "$CURRENT_STORY_SLUG")"
      if [ -d "$sgit" ]; then
        git --git-dir="$sgit" --work-tree="$(cd "$CURRENT_STORY_DIR" && pwd)" log --oneline --graph "$@"
      else
        git log --oneline --graph -- "$CURRENT_STORY_DIR" "$@"
      fi
    else
      git log --oneline --graph "$@"
    fi
    ;;

  status)
    slug="${1:-}"
    if [ "$#" -gt 0 ]; then shift; fi
    find_story_context "$slug"
    if [ -n "$CURRENT_STORY_SLUG" ]; then
      sgit="$(get_story_git_dir "$CURRENT_STORY_DIR" "$CURRENT_STORY_SLUG")"
      if [ -d "$sgit" ]; then
        git --git-dir="$sgit" --work-tree="$(cd "$CURRENT_STORY_DIR" && pwd)" status "$@"
      else
        git status -- "$CURRENT_STORY_DIR" "$@"
      fi
    else
      git status "$@"
    fi
    ;;

  git)
    exec git "$@"
    ;;

  sync|push)
    msg="${1:-}"
    delay="${2:-2}"
    printf 'Preparing batched push with %ds interval...\n' "$delay"
    
    if [ -d "stories" ]; then
      for sdir in stories/*; do
        [ -d "$sdir" ] || continue
        sslug="$(basename "$sdir")"
        find_story_context "$sslug"
        sgit="$(get_story_git_dir "$sdir" "$sslug")"
        if [ -d "$sgit" ]; then
          abs_work="$(cd "$sdir" && pwd)"
          git --git-dir="$sgit" --work-tree="$abs_work" add -A
          if [ -n "$(git --git-dir="$sgit" --work-tree="$abs_work" status --porcelain 2>/dev/null)" ]; then
            git --git-dir="$sgit" --work-tree="$abs_work" commit -m "${msg:-Gradual sync for $sslug}" --quiet 2>/dev/null || true
            printf 'Committed local edits for story %s\n' "$sslug"
            sleep "$delay"
          fi
        fi
      done
    elif [ -f "STORY.md" ]; then
      sslug="$(basename "$PWD")"
      find_story_context "$sslug"
      commit_story_changes "$sslug" "." "${msg:-Update story manuscript}"
    fi

    if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
      git add -A
      git commit -m "${msg:-Gradual manuscript update via Snape CLI}" --quiet 2>/dev/null || true
    fi

    printf 'Pushing updates to remote repository (batched)...\n'
    git push origin main
    sleep "$delay"
    git push origin --tags
    printf 'Synced HEAD: %s\n' "$(git rev-parse HEAD)"
    ;;

  install)
    script_abs_path="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
    alias_cmd="alias snape=\"$script_abs_path\""
    
    # Detect shell profile
    target_rc=""
    if [ -n "${ZSH_VERSION:-}" ] || [ -f "$HOME/.zshrc" ]; then
      target_rc="$HOME/.zshrc"
    elif [ -f "$HOME/.bashrc" ]; then
      target_rc="$HOME/.bashrc"
    elif [ -f "$HOME/.bash_profile" ]; then
      target_rc="$HOME/.bash_profile"
    else
      target_rc="$HOME/.profile"
    fi

    if [ -f "$target_rc" ] && grep -q "alias snape=" "$target_rc" 2>/dev/null; then
      printf 'Snape alias already exists in %s\n' "$target_rc"
    else
      printf '\n%s\n' "$alias_cmd" >> "$target_rc"
      printf 'Added persistent alias to %s:\n  %s\n' "$target_rc" "$alias_cmd"
      printf 'Run: source %s\n' "$target_rc"
    fi
    ;;

  model)
    run_local_text_gen "info" "model" "model" "60" "" "0" "0" "" ""
    ;;

  gen|generate)
    sub_mode="${1:-}"
    if [ -z "$sub_mode" ] || [ "$sub_mode" = "help" ] || [ "$sub_mode" = "--help" ] || [ "$sub_mode" = "-h" ]; then
      cat <<'GEN_USAGE'
Usage: snape gen <mode> [args...] [options]
Modes:
  text "<prompt>"             Generate plain prose (workspace Markov + built-in corpus)
  markdown|md "<prompt>"      Generate structured Markdown document
  html "<prompt>"             Generate responsive HTML5 document with procedural SVG figure
  icon "<prompt>"             Generate crisp 64x64 squircle PNG or SVG icon
  illustration|image "<prompt>" Generate 256x160 PNG or SVG atmospheric scene artwork
  turn <slug> <n> "<prompt>"  Create generated Turn Markdown (+ optional PNG illustration)
  info|model                  Show local corpus vocabulary and model details

Options:
  --out <path>                Write output to file (auto-selects format when omitted)
  --words <n>                 Approximate word count for text/markdown/html/turn (default 120)
  --title "<title>"           Document or turn title
  --frontmatter               Include YAML frontmatter on Markdown output
  --no-art                    Omit embedded SVG figure in HTML output
  --size <N|WxH>              Pixel dimensions for icon/illustration (e.g. 96 or 320x180)
  --format <png|svg>          Image output format (default: png)
  --seed <n>                  Deterministic numeric RNG seed
  --story <slug>              Prioritize corpus training from a specific story
  --chapter <n>               For gen turn: link turn into Chapter <n>
  --location "<place>"        For gen turn: set location frontmatter
  --illustrate                For gen turn: generate PNG scene in assets/ & link it
GEN_USAGE
      exit 0
    fi

    case "$sub_mode" in
      text|markdown|md|html|image|img|icon|illustration|illus|scene|turn|info|model)
        shift
        ;;
      *)
        # Allow a prompt-only invocation when generation options make the output type explicit.
        has_auto_option=0
        for gen_arg in "$@"; do
          case "$gen_arg" in
            --out|--size|--format|--seed|--title|--frontmatter|--no-art|--story|--illustrate|--chapter|--location)
              has_auto_option=1
              break
              ;;
          esac
        done
        if [ "$has_auto_option" -eq 1 ]; then
          sub_mode="auto"
        else
          printf 'Unknown gen mode: %s\n' "$sub_mode" >&2
          printf 'Run: snape gen --help\n' >&2
          exit 1
        fi
        ;;
    esac

    if [ "$sub_mode" = "info" ] || [ "$sub_mode" = "model" ]; then
      run_local_text_gen "info" "model" "model" "60" "" "0" "0" "${1:-}" ""
      exit 0
    fi

    if [ "$sub_mode" = "turn" ]; then
      find_story_context "${1:-}"
      slug="$CURRENT_STORY_SLUG"
      dir="$CURRENT_STORY_DIR"
      turn_num="${2:-1}"
      prompt_in="${3:-}"
      if [ "$#" -ge 3 ]; then shift 3; else shift "$#"; fi
      g_title="$prompt_in"
      g_words="120"
      g_seed=""
      g_chapter=""
      g_location="Uncharted Setting"
      g_illustrate="0"
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --title) g_title="${2:-}"; shift 2 || shift "$#" ;;
          --words) g_words="${2:-120}"; shift 2 || shift "$#" ;;
          --seed) g_seed="${2:-}"; shift 2 || shift "$#" ;;
          --chapter) g_chapter="${2:-}"; shift 2 || shift "$#" ;;
          --location) g_location="${2:-Uncharted Setting}"; shift 2 || shift "$#" ;;
          --illustrate) g_illustrate="1"; shift ;;
          *) shift ;;
        esac
      done
      if [ -z "$slug" ] || [ -z "$prompt_in" ]; then
        printf 'Usage: snape gen turn <story-slug> <number> "<prompt>" [--chapter <n>] [--illustrate] [--words <n>]\n' >&2
        exit 1
      fi
      [ -n "$g_title" ] || g_title="$prompt_in"
      mkdir -p "$dir/turns"
      story_id="proj-$slug"
      if [ -f "$dir/STORY.md" ]; then
        parsed_id="$(grep -m1 '^id:' "$dir/STORY.md" | sed 's/^id:[[:space:]]*//' || true)"
        if [ -n "$parsed_id" ]; then story_id="$parsed_id"; fi
      fi
      num_pad="$(pad2 "$turn_num")"
      t_slug="$(slugify "$g_title")"
      [ -n "$t_slug" ] || t_slug="scene"
      turn_id="${story_id}-turn-${turn_num}"
      turn_file="$dir/turns/turn-${num_pad}-${t_slug}.md"

      tmp_prose="$(mktemp)"
      run_local_text_gen "text" "$prompt_in" "$g_title" "$g_words" "$g_seed" "0" "0" "$slug" "$tmp_prose" >/dev/null

      illus_line=""
      illus_cap_line=""
      if [ "$g_illustrate" = "1" ]; then
        mkdir -p "$dir/assets"
        art_name="turn-${num_pad}-${t_slug}.png"
        art_path="$dir/assets/$art_name"
        run_local_image_gen "illustration" "$prompt_in" "256x160" "png" "$g_seed" "$art_path" >/dev/null
        art_hash="$(git_hash_safe "$art_path")"
        illus_line="illustration: /$art_hash"
        illus_cap_line="illustrationCaption: $art_name"
        printf 'Generated turn artwork -> %s (/%s)\n' "$art_path" "$art_hash"
      fi

      {
        printf -- '---\n'
        printf 'type: turn\n'
        printf 'id: %s\n' "$turn_id"
        printf 'storyId: %s\n' "$story_id"
        printf 'turnNumber: %s\n' "$turn_num"
        printf 'title: %s\n' "$g_title"
        printf 'location: %s\n' "$g_location"
        printf 'inStoryTime: Ongoing\n'
        printf 'activeCharacters: \n'
        if [ -n "$illus_line" ]; then
          printf '%s\n' "$illus_line"
          printf '%s\n' "$illus_cap_line"
        fi
        printf -- '---\n\n'
        printf '# Turn %s — %s\n\n' "$num_pad" "$g_title"
        cat "$tmp_prose"
      } > "$turn_file"
      rm -f "$tmp_prose"

      printf 'Generated turn -> %s (/%s)\n' "$turn_file" "$(git_hash_safe "$turn_file")"

      if [ -n "$g_chapter" ] && [ -d "$dir/chapters" ]; then
        ch_pad="$(pad2 "$g_chapter")"
        for cf in "$dir"/chapters/chapter-"${ch_pad}"-*.md; do
          [ -f "$cf" ] || continue
          tmp_cf="${cf}.tmp"
          awk -v tid="$turn_id" '
            /^turnIds:/ {
              val = $0
              sub(/^turnIds:[[:space:]]*/, "", val)
              if (val == "") {
                print "turnIds: " tid
              } else if (index("," val ",", "," tid ",") == 0 && index(val, tid) == 0) {
                print "turnIds: " val ", " tid
              } else {
                print $0
              }
              next
            }
            { print }
          ' "$cf" > "$tmp_cf" && mv "$tmp_cf" "$cf"
          printf 'Linked %s into chapter %s (%s)\n' "$turn_id" "$g_chapter" "$(basename "$cf")"
          break
        done
      fi
      commit_story_changes "$slug" "$dir" "Generate Turn ${num_pad}: $g_title"
      exit 0
    fi

    g_prompt=""
    g_out=""
    g_words="120"
    g_seed=""
    g_title=""
    g_fm="0"
    g_art="1"
    g_size=""
    g_fmt=""
    g_story=""

    while [ "$#" -gt 0 ]; do
      case "$1" in
        --out|-o) g_out="${2:-}"; shift 2 || shift "$#" ;;
        --words|-w) g_words="${2:-120}"; shift 2 || shift "$#" ;;
        --seed|-s) g_seed="${2:-}"; shift 2 || shift "$#" ;;
        --title|-t) g_title="${2:-}"; shift 2 || shift "$#" ;;
        --frontmatter|--fm) g_fm="1"; shift ;;
        --no-art) g_art="0"; shift ;;
        --with-art) g_art="1"; shift ;;
        --size) g_size="${2:-}"; shift 2 || shift "$#" ;;
        --format|-f) g_fmt="${2:-}"; shift 2 || shift "$#" ;;
        --story) g_story="${2:-}"; shift 2 || shift "$#" ;;
        --)
          shift
          if [ -z "$g_prompt" ] && [ "$#" -gt 0 ]; then
            g_prompt="$*"
          fi
          break
          ;;
        -*)
          printf 'Unknown gen option: %s\n' "$1" >&2
          exit 1
          ;;
        *)
          if [ -z "$g_prompt" ]; then
            g_prompt="$1"
          else
            g_prompt="$g_prompt $1"
          fi
          shift
          ;;
      esac
    done

    if [ -z "$g_prompt" ]; then
      printf 'Prompt is required. Run: snape gen --help\n' >&2
      exit 1
    fi

    if [ "$sub_mode" = "auto" ]; then
      case "$g_out" in
        *.html|*.htm|*.HTML|*.HTM) sub_mode="html" ;;
        *.md|*.markdown|*.MD) sub_mode="markdown" ;;
        *.png|*.PNG) sub_mode="illustration"; g_fmt="png" ;;
        *.svg|*.SVG) sub_mode="illustration"; g_fmt="svg" ;;
        *) sub_mode="text" ;;
      esac
    fi

    case "$sub_mode" in
      text)
        run_local_text_gen "text" "$g_prompt" "$g_title" "$g_words" "$g_seed" "$g_fm" "$g_art" "$g_story" "$g_out"
        ;;
      markdown|md)
        run_local_text_gen "markdown" "$g_prompt" "$g_title" "$g_words" "$g_seed" "$g_fm" "$g_art" "$g_story" "$g_out"
        ;;
      html)
        run_local_text_gen "html" "$g_prompt" "$g_title" "$g_words" "$g_seed" "$g_fm" "$g_art" "$g_story" "$g_out"
        ;;
      icon)
        run_local_image_gen "icon" "$g_prompt" "$g_size" "$g_fmt" "$g_seed" "$g_out"
        ;;
      image|img|illustration|illus|scene)
        run_local_image_gen "illustration" "$g_prompt" "$g_size" "$g_fmt" "$g_seed" "$g_out"
        ;;
    esac
    ;;

  help|--help|-h)
    cat <<'USAGE'
Snape CLI (snape.sh) — Lore Weaver Git CLI
Commands:
  snape auth login [--server URL]           Sign in through Lore Weaver in a browser
  snape auth status|logout                 Inspect or revoke the CLI session
  snape agent [--story slug] "instruction" Edit and check a local story workspace with Snape
  snape community stories [--json]          List public stories
  snape community comments <id> [options]   Fetch story/chapter/turn comments
  snape community comment <id> <text>       Post an authenticated comment
  snape community kudos <id> [give]          Fetch or give story/chapter/turn kudos
  snape community reactions <id> [toggle KEY] Fetch or toggle scoped reactions
  snape clone <url-or-slug> [dir]          Clone a story directly as a Git repo
  snape init [story-slug|--all]            Initialize story as local Git repo
  snape ls                                 List all stories and files
  snape tree <story-slug>                  Inspect chapters, turns, and assets
  snape new story <slug> "Title"           Create story & initialize Git repo
  snape new chapter <slug> <n> "Title"     Create chapter & auto-commit
  snape new turn <slug> <n> "Title"        Create turn & auto-commit
  snape attach <slug> <file> [--turn <n>]  Attach binary artwork & auto-commit
  snape gen <mode> "<prompt>" [options]    Offline generator (text, md, html, icon, illustration, turn)
  snape model                              Inspect local generative corpus & capabilities
  snape hash [<sha-1>|<path>|<story-slug>[/chapter|turn]]  Print or resolve Git blob hashes
  snape savepoint <slug> <tag> [message]   Create Git tag save point
  snape log [story-slug]                   View commit history
  snape status [story-slug]                View working tree status
  snape commit [story-slug] [message]      Commit pending story edits
  snape sync [commit-message]              Commit & push to live Git server
  snape <git-command> [args...]            Direct Git passthrough
USAGE
    ;;

  *)
    # Direct Git passthrough for any git subcommand
    if git "$cmd" --help >/dev/null 2>&1 || git help -a 2>/dev/null | grep -qw "$cmd"; then
      exec git "$cmd" "$@"
    else
      cat <<'USAGE'
Snape CLI (snape.sh) — Lore Weaver Git CLI
Commands:
  snape auth login [--server URL]           Sign in through Lore Weaver in a browser
  snape auth status|logout                 Inspect or revoke the CLI session
  snape agent [--story slug] "instruction" Edit and check a local story workspace with Snape
  snape community stories [--json]          List public stories
  snape community comments <id> [options]   Fetch story/chapter/turn comments
  snape community comment <id> <text>       Post an authenticated comment
  snape community kudos <id> [give]          Fetch or give story/chapter/turn kudos
  snape community reactions <id> [toggle KEY] Fetch or toggle scoped reactions
  snape clone <url-or-slug> [dir]          Clone a story directly as a Git repo
  snape init [story-slug|--all]            Initialize story as local Git repo
  snape ls                                 List all stories and files
  snape tree <story-slug>                  Inspect chapters, turns, and assets
  snape new story <slug> "Title"           Create story & initialize Git repo
  snape new chapter <slug> <n> "Title"     Create chapter & auto-commit
  snape new turn <slug> <n> "Title"        Create turn & auto-commit
  snape attach <slug> <file> [--turn <n>]  Attach binary artwork & auto-commit
  snape gen <mode> "<prompt>" [options]    Offline generator (text, md, html, icon, illustration, turn)
  snape model                              Inspect local generative corpus & capabilities
  snape hash [<sha-1>|<path>|<story-slug>[/chapter|turn]]  Print or resolve Git blob hashes
  snape savepoint <slug> <tag> [message]   Create Git tag save point
  snape log [story-slug]                   View commit history
  snape status [story-slug]                View working tree status
  snape commit [story-slug] [message]      Commit pending story edits
  snape sync [commit-message]              Commit & push to live Git server
  snape <git-command> [args...]            Direct Git passthrough
USAGE
      exit 1
    fi
    ;;
esac

exit 0
fi

: <<'__SNAPE_PS_HEREDOC__'
# __SNAPE_PS_START__
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'

function ConvertTo-Slug([string]$Raw) {
  if ([string]::IsNullOrWhiteSpace($Raw)) { return '' }
  $s = $Raw.ToLowerInvariant()
  $s = [regex]::Replace($s, '[^a-z0-9]+', '-')
  $s = $s.Trim('-')
  if ($s.Length -gt 64) { $s = $s.Substring(0, 64) }
  return $s
}

function Get-GitHash([string]$PathValue) {
  if (Test-Path -LiteralPath $PathValue) {
    return (& git hash-object $PathValue 2>$null).Trim()
  }
  return '(missing)'
}

function Commit-StoryAuto([string]$Slug, [string]$DirValue, [string]$Msg) {
  if (-not (Test-Path -LiteralPath $DirValue)) { return }
  $sgit = Join-Path '.git' (Join-Path 'stories' $Slug)
  if (-not (Test-Path -LiteralPath '.git')) {
    $sgit = Join-Path $DirValue '.git'
  }
  if (-not (Test-Path -LiteralPath $sgit)) {
    New-Item -ItemType Directory -Force -Path $sgit | Out-Null
    & git --git-dir=$sgit --work-tree=$DirValue init -b main 2>$null
    & git --git-dir=$sgit config core.bare false
    & git --git-dir=$sgit config user.name 'Lore Weaver Chronicler'
    & git --git-dir=$sgit config user.email 'chronicler@lore-weaver.local'
  }
  & git --git-dir=$sgit --work-tree=$DirValue add -A
  $status = (& git --git-dir=$sgit --work-tree=$DirValue status --porcelain)
  if ($status) {
    & git --git-dir=$sgit --work-tree=$DirValue commit -m $Msg --quiet 2>$null
    Write-Host "Committed to story repo ($Slug): $Msg"
  }
  if (Test-Path -LiteralPath '.git') {
    $rootStatus = (& git status --porcelain -- $DirValue 2>$null)
    if ($rootStatus) {
      & git add -- $DirValue
      & git commit -m "$Msg ($Slug)" --quiet 2>$null
    }
  }
}

function Get-SnapeConfigDir {
  if ($env:SNAPE_CONFIG_DIR) { return $env:SNAPE_CONFIG_DIR }
  if ($env:APPDATA) { return (Join-Path $env:APPDATA 'LoreWeaver\Snape') }
  return (Join-Path $env:USERPROFILE '.config\lore-weaver')
}

function Get-SnapeServer {
  if ($env:SNAPE_SERVER_URL) { return $env:SNAPE_SERVER_URL.TrimEnd('/') }
  $serverFile = Join-Path (Get-SnapeConfigDir) 'server'
  if (Test-Path -LiteralPath $serverFile) {
    $saved = (Get-Content -LiteralPath $serverFile -Raw).Trim()
    if ($saved) { return $saved.TrimEnd('/') }
  }
  return 'https://lore-weaver.ai.studio'
}

function Get-SnapeToken {
  $tokenFile = Join-Path (Get-SnapeConfigDir) 'session'
  if (-not (Test-Path -LiteralPath $tokenFile)) { return '' }
  $secure = Get-Content -LiteralPath $tokenFile -Raw | ConvertTo-SecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Save-SnapeToken([string]$Token) {
  $dir = Get-SnapeConfigDir
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  ConvertTo-SecureString $Token -AsPlainText -Force |
    ConvertFrom-SecureString |
    Set-Content -LiteralPath (Join-Path $dir 'session') -NoNewline
}

function Invoke-SnapeApi([string]$Method, [string]$Path, $Body = $null, [switch]$Anonymous) {
  $server = Get-SnapeServer
  if (-not $server.StartsWith('https://') -and -not $server.StartsWith('http://')) {
    throw 'SNAPE_SERVER_URL must start with http:// or https://.'
  }
  $headers = @{ Accept = 'application/json' }
  if (-not $Anonymous) {
    $token = Get-SnapeToken
    if ($token) { $headers.Authorization = "Bearer $token" }
  }
  $params = @{
    Method = $Method
    Uri = "$server$Path"
    Headers = $headers
    ErrorAction = 'Stop'
  }
  if ($null -ne $Body) {
    $params.ContentType = 'application/json'
    $params.Body = ($Body | ConvertTo-Json -Compress -Depth 20)
  }
  try { return Invoke-RestMethod @params }
  catch {
    $message = $_.ErrorDetails.Message
    if ($message) {
      try { $message = ($message | ConvertFrom-Json).error } catch {}
    }
    if (-not $message) { $message = $_.Exception.Message }
    throw $message
  }
}

function Invoke-SnapeAgent([string[]]$ArgsValue) {
  $story = ''
  $instructionParts = [Collections.Generic.List[string]]::new()
  for ($i = 0; $i -lt $ArgsValue.Length; $i++) {
    if ($ArgsValue[$i] -eq '--help' -or $ArgsValue[$i] -eq '-h') {
      Write-Host 'Usage: snape agent [--story slug] "instruction"'
      return
    }
    if ($ArgsValue[$i] -eq '--story') {
      if ($i + 1 -ge $ArgsValue.Length) { throw 'Usage: snape agent [--story slug] "instruction"' }
      $i++
      $story = ConvertTo-Slug $ArgsValue[$i]
    } else {
      $instructionParts.Add($ArgsValue[$i])
    }
  }
  $instruction = ($instructionParts -join ' ').Trim()
  if (-not $instruction) { throw 'An agent instruction is required.' }
  if ($instruction.Length -gt 4000) { throw 'Agent instruction exceeds the 4000-character limit.' }

  if ($story) {
    $storyRoot = Join-Path 'stories' $story
  } elseif (Test-Path -LiteralPath 'STORY.md') {
    $storyRoot = (Get-Location).Path
    $story = Split-Path -Leaf $storyRoot
  } elseif (Test-Path -LiteralPath (Join-Path '..' 'STORY.md')) {
    $storyRoot = (Resolve-Path '..').Path
    $story = Split-Path -Leaf $storyRoot
  } else {
    throw 'Run Snape agent from a story directory or provide --story <slug>.'
  }
  if (-not (Test-Path -LiteralPath (Join-Path $storyRoot 'STORY.md'))) {
    throw "Story directory does not exist or has no STORY.md: $storyRoot"
  }
  $rootPath = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $storyRoot).Path).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $workspaceFiles = @()
  $workspaceBytes = 0
  foreach ($file in Get-ChildItem -LiteralPath $rootPath -Recurse -File) {
    if ($file.Extension -notin @('.md', '.MD', '.txt', '.TXT') -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
    $relative = $file.FullName.Substring($rootPath.Length).Replace('\', '/')
    if (($relative -split '/') -contains '.git') { continue }
    $content = [IO.File]::ReadAllText($file.FullName, [Text.Encoding]::UTF8)
    $size = [Text.Encoding]::UTF8.GetByteCount($content)
    if ($size -gt 100000) { throw "Story file exceeds the 100 KB agent limit: $relative" }
    $workspaceBytes += $size
    if ($workspaceFiles.Count -ge 50 -or $workspaceBytes -gt 500000) {
      throw 'Story workspace exceeds Snape agent limits (50 files / 500 KB).'
    }
    $workspaceFiles += @{ path = $relative; content = $content }
  }

  Write-Host "Snape is working on $story..."
  $response = Invoke-SnapeApi 'POST' '/api/snape/agent' @{
    instruction = $instruction
    files = $workspaceFiles
  }
  if (-not $response.result -or $response.result.summary -isnot [string] -or $response.result.edits -isnot [array]) {
    throw 'Lore Weaver returned an invalid Snape agent response.'
  }
  $edits = @($response.result.edits)
  if ($edits.Count -gt 50) { throw 'Agent edits exceed Snape workspace limits.' }
  $seen = @{}
  $total = 0
  $prepared = @()
  foreach ($edit in $edits) {
    $relative = [string]$edit.path
    $pathParts = $relative -split '/'
    if (-not $relative -or $relative -ne $relative.Trim() -or $relative.StartsWith('/') -or $relative.Contains('\') -or
      $relative -match '[<>:"|?*\x00-\x1f]' -or $relative -notmatch '\.(md|txt)$' -or
      ($pathParts -contains '..') -or ($pathParts -contains '.') -or ($pathParts -contains '') -or
      ($pathParts | Where-Object { $_ -match '[. ]$' -or $_ -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$' }) -or $seen.ContainsKey($relative) -or
      $edit.content -isnot [string]) {
      throw "Lore Weaver returned an unsafe workspace path: $relative"
    }
    $seen[$relative] = $true
    $content = [string]$edit.content
    $size = [Text.Encoding]::UTF8.GetByteCount($content)
    $total += $size
    if ($size -gt 100000 -or $total -gt 500000) { throw 'Agent edits exceed Snape workspace limits.' }
    $lineNumber = 0
    foreach ($line in ($content -split "`n")) {
      $lineNumber++
      if ($line -match '[ \t]+$' -or $line -match '^(<<<<<<<|=======|>>>>>>>)') {
        throw "Agent edit failed local text checks: ${relative}:$lineNumber"
      }
    }
    $target = [IO.Path]::GetFullPath((Join-Path $rootPath ($relative.Replace('/', [IO.Path]::DirectorySeparatorChar))))
    if (-not $target.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase) -or
      (Test-Path -LiteralPath $target -PathType Leaf -and
        ((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint))) {
      throw "Refusing to write outside the story workspace: $relative"
    }
    $prepared += @{ path = $relative; target = $target; content = $content }
  }
  foreach ($edit in $prepared) {
    $parent = Split-Path -Parent $edit.target
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $resolvedParent = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $parent).Path).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $resolvedParent.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase)) {
      throw "Refusing to write through a workspace symlink: $($edit.path)"
    }
    [IO.File]::WriteAllText($edit.target, $edit.content, [Text.UTF8Encoding]::new($false))
  }

  Write-Host $response.result.summary.Trim()
  foreach ($edit in $prepared) { Write-Host "  Updated $($edit.path)" }
  $ancestor = Get-Item -LiteralPath $rootPath
  while ($ancestor -and -not (Test-Path -LiteralPath (Join-Path $ancestor.FullName 'stories') -PathType Container)) {
    $ancestor = $ancestor.Parent
  }
  $storyGit = if ($ancestor) { Join-Path (Join-Path (Join-Path $ancestor.FullName '.git') 'stories') $story } else { Join-Path $rootPath '.git' }
  if (Test-Path -LiteralPath (Join-Path $storyGit 'HEAD')) {
    & git --git-dir=$storyGit --work-tree=$rootPath diff --check
    if ($LASTEXITCODE -ne 0) { throw 'Snape edits were written, but git diff --check found issues.' }
  } else {
    Write-Host 'Local text checks passed; initialize story Git to enable git diff --check.'
  }
}

function Invoke-SnapeAuth([string[]]$ArgsValue) {
  $action = if ($ArgsValue.Length) { $ArgsValue[0].ToLowerInvariant() } else { 'status' }
  if ($action -eq 'login') {
    $server = Get-SnapeServer
    for ($i = 1; $i -lt $ArgsValue.Length; $i++) {
      if ($ArgsValue[$i] -eq '--server' -and $i + 1 -lt $ArgsValue.Length) {
        $server = $ArgsValue[$i + 1].TrimEnd('/')
        $i++
      } else {
        throw "Unknown auth login option: $($ArgsValue[$i])"
      }
    }
    if (-not $server.StartsWith('https://') -and -not $server.StartsWith('http://')) {
      throw 'Invalid server URL.'
    }
    $dir = Get-SnapeConfigDir
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Set-Content -LiteralPath (Join-Path $dir 'server') -Value $server -NoNewline
    $device = Invoke-SnapeApi 'POST' '/api/auth/cli/device' @{} -Anonymous
    $verificationUrl = "$server$($device.verificationPath)"
    Write-Host "Authorize Snape CLI for your Lore Weaver account."
    Write-Host "Visit: $verificationUrl"
    Write-Host "Code:  $($device.userCode)"
    try { Start-Process $verificationUrl } catch { Write-Host 'Open the URL above manually in your browser.' }
    Write-Host 'Waiting for browser authorization' -NoNewline
    for ($i = 0; $i -lt 200; $i++) {
      Start-Sleep -Seconds ([Math]::Max(1, [int]$device.intervalSeconds))
      $result = Invoke-SnapeApi 'POST' '/api/auth/cli/device/token' @{ deviceCode = $device.deviceCode } -Anonymous
      if ($result.token) {
        Save-SnapeToken $result.token
        $user = Invoke-SnapeApi 'GET' '/api/auth/me'
        Write-Host "`nSnape CLI signed in as $($user.user.email)."
        return
      }
      Write-Host '.' -NoNewline
    }
    throw 'Authorization expired; run snape auth login again.'
  }
  if ($action -eq 'status') {
    if (-not (Get-SnapeToken)) { Write-Host 'Not signed in. Run snape auth login.'; return }
    $user = Invoke-SnapeApi 'GET' '/api/auth/me'
    Write-Host "Signed in as $($user.user.email) ($($user.user.uid))"
    return
  }
  if ($action -eq 'logout') {
    if (Get-SnapeToken) {
      try { Invoke-SnapeApi 'POST' '/api/auth/logout' @{} | Out-Null }
      catch { Write-Warning 'Remote logout failed; removing the local token anyway.' }
    }
    $tokenFile = Join-Path (Get-SnapeConfigDir) 'session'
    if (Test-Path -LiteralPath $tokenFile) { Remove-Item -LiteralPath $tokenFile -Force }
    Write-Host 'Snape CLI signed out.'
    return
  }
  throw 'Usage: snape auth login [--server URL] | status | logout'
}

function Invoke-SnapeCommunity([string[]]$ArgsValue) {
  if (-not $ArgsValue.Length) { throw 'Usage: snape community stories|turn|comments|comment|kudos|reactions ...' }
  $action = $ArgsValue[0].ToLowerInvariant()
  if ($action -notin @('stories', 'turn', 'comments', 'comment', 'kudos', 'reactions')) {
    throw 'Usage: snape community stories|turn|comments|comment|kudos|reactions ...'
  }
  if ($action -eq 'stories') {
    $result = Invoke-SnapeApi 'GET' '/api/public-stories'
    if ($ArgsValue -contains '--json') { $result | ConvertTo-Json -Depth 30; return }
    foreach ($story in $result.stories) {
      Write-Output ("{0}`t{1}`t{2}" -f $story.id, $story.title, $story.authorName)
    }
    return
  }

  if ($action -eq 'turn') {
    if ($ArgsValue.Length -lt 3) { throw 'Usage: snape community turn <public-story-id> "<text>" [--title TITLE] [--guest] [--password PASSWORD]' }
    $publicId = $ArgsValue[1]
    if ($publicId -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Invalid public story ID.' }
    $bodyText = $ArgsValue[2]
    $title = ''
    $password = ''
    $guest = $false
    $json = $false
    for ($i = 3; $i -lt $ArgsValue.Length; $i++) {
      if ($ArgsValue[$i] -eq '--title' -and $i + 1 -lt $ArgsValue.Length) {
        $i++
        $title = $ArgsValue[$i]
      }
      elseif ($ArgsValue[$i] -eq '--password' -and $i + 1 -lt $ArgsValue.Length) {
        $i++
        $password = $ArgsValue[$i]
        $guest = $true
      }
      elseif ($ArgsValue[$i] -eq '--guest') { $guest = $true }
      elseif ($ArgsValue[$i] -eq '--json') { $json = $true }
      else { throw "Unknown turn option: $($ArgsValue[$i])" }
    }
    $payload = @{ body = $bodyText; sceneTitle = $title }
    if ($password) { $payload.password = $password }
    $targetStory = Invoke-SnapeApi 'GET' "/api/public-stories/$publicId" -Anonymous:$guest
    if (-not $targetStory.story -or $targetStory.story.isPlayground -ne $true) {
      throw 'Refusing to post a turn: only the shared Playground accepts turns.'
    }
    $result = Invoke-SnapeApi 'POST' "/api/public-stories/$publicId/turns" $payload -Anonymous:$guest
    if ($json) { $result | ConvertTo-Json -Depth 30; return }
    $turn = $result.story.turns[-1]
    Write-Output ("Posted turn {0}: {1} (by {2})" -f $turn.turnNumber, $turn.sceneTitle, $turn.authorName)
    return
  }

  if ($ArgsValue.Length -lt 2) { throw "Usage: snape community $action <public-story-id> [options]" }
  $publicId = $ArgsValue[1]
  if ($publicId -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Invalid public story ID.' }
  $tail = @()
  if ($ArgsValue.Length -gt 2) { $tail = @($ArgsValue[2..($ArgsValue.Length - 1)]) }
  $targetType = ''
  $targetId = ''
  $json = $tail -contains '--json'
  $method = 'GET'
  $postBody = $null

  if ($action -eq 'comment' -or ($action -eq 'comments' -and $tail.Length -gt 0 -and $tail[0] -eq 'post')) {
    if ($action -eq 'comments') { $tail = @($tail | Select-Object -Skip 1) }
    if (-not $tail.Length) { throw 'Comment text is required.' }
    $commentText = $tail[0]
    $tail = @($tail | Select-Object -Skip 1)
    $method = 'POST'
    $action = 'comments'
    $postBody = @{ body = $commentText }
  }
  if ($action -eq 'kudos' -and $tail -contains 'give') {
    $method = 'POST'
    $action = 'kudos'
  }
  if ($action -eq 'reactions' -and $tail.Length -gt 0 -and $tail[0] -eq 'toggle') {
    if ($tail.Length -lt 2) { throw 'Reaction key is required.' }
    $method = 'POST'
    $postBody = @{ reactionKey = $tail[1] }
    $tail = @($tail | Select-Object -Skip 2)
  }

  for ($i = 0; $i -lt $tail.Length; $i++) {
    if ($tail[$i] -eq '--target' -and $i + 1 -lt $tail.Length) {
      $i++
      $targetType = $tail[$i]
    }
    elseif ($tail[$i] -eq '--id' -and $i + 1 -lt $tail.Length) {
      $i++
      $targetId = $tail[$i]
    }
    elseif ($tail[$i] -eq '--json') { $json = $true }
    elseif ($action -eq 'kudos' -and $tail[$i] -eq 'give') {}
    else { throw "Unknown community option: $($tail[$i])" }
  }
  if ($targetType -eq 'turn') { $targetType = 'scene' }
  if ($targetType -and $targetType -notin @('story', 'chapter', 'scene')) {
    throw 'Target must be story, chapter, or turn.'
  }
  if (-not $targetType) { $targetType = 'story' }
  if ($targetType -ne 'story' -and -not $targetId) {
    throw 'A valid chapter or turn ID is required.'
  }
  if (-not $targetId) { $targetId = $publicId }
  if ($targetType -ne 'story' -and $targetId -notmatch '^[A-Za-z0-9_-]{1,128}$') {
    throw 'A valid chapter or turn ID is required.'
  }

  $path = "/api/public-stories/$publicId/$action"
  if ($method -eq 'GET') {
    if ($action -eq 'comments' -and -not ($tail -contains '--target')) {
      $path += ''
    } else {
      $path += "?targetType=$targetType&targetId=$targetId"
    }
  } elseif ($action -eq 'comments') {
    $postBody.targetType = $targetType
    $postBody.targetId = $targetId
  } elseif ($action -eq 'kudos') {
    $postBody = @{ targetType = $targetType; targetId = $targetId }
  } elseif ($action -eq 'reactions') {
    $postBody.targetType = $targetType
    $postBody.targetId = $targetId
  }

  $result = Invoke-SnapeApi $method $path $postBody
  if ($json) { $result | ConvertTo-Json -Depth 30; return }
  if ($action -eq 'comments') {
    $comments = if ($result.comments) { $result.comments } elseif ($result.comment) { @($result.comment) } else { @() }
    if (-not $comments.Count) { Write-Host 'No comments.'; return }
    foreach ($comment in $comments) {
      Write-Output ("[{0}] {1} ({2}): {3}" -f $comment.targetLabel, $comment.authorName, $comment.moderationStatus, $comment.body)
    }
  } else {
    $result | ConvertTo-Json -Depth 20
  }
}

$cmd = 'help'
if ($CliArgs -and $CliArgs.Length -gt 0) {
  $cmd = $CliArgs[0].ToLowerInvariant()
}

if ($cmd -eq 'auth') {
  Invoke-SnapeAuth @($CliArgs | Select-Object -Skip 1)
  exit 0
}

if ($cmd -eq 'community') {
  Invoke-SnapeCommunity @($CliArgs | Select-Object -Skip 1)
  exit 0
}

if ($cmd -eq 'agent') {
  Invoke-SnapeAgent @($CliArgs | Select-Object -Skip 1)
  exit 0
}

if ($cmd -eq 'clone') {
  if ($CliArgs.Length -lt 2) { throw 'Usage: snape clone <url-or-story-slug> [directory]' }
  $src = $CliArgs[1]
  $dest = ''
  if ($CliArgs.Length -ge 3) { $dest = $CliArgs[2] }
  if (-not $src.StartsWith('http://') -and -not $src.StartsWith('https://') -and -not $src.StartsWith('git@')) {
    $slug = ConvertTo-Slug $src
    $src = "https://lore-weaver.ai.studio/$slug"
    if ([string]::IsNullOrEmpty($dest)) { $dest = $slug }
  } elseif ([string]::IsNullOrEmpty($dest)) {
    $dest = ConvertTo-Slug ($src.TrimEnd('/').Split('/')[-1].Replace('.git', ''))
  }
  Write-Host "Cloning story from $src into $dest..."
  & git clone $src $dest
  exit $LASTEXITCODE
}

if ($cmd -eq 'init') {
  $target = ''
  if ($CliArgs.Length -ge 2) { $target = $CliArgs[1] }
  if ($target -eq '--all' -or [string]::IsNullOrEmpty($target)) {
    if (Test-Path -LiteralPath 'stories') {
      Get-ChildItem -LiteralPath 'stories' -Directory | ForEach-Object {
        $s = $_.Name
        Commit-StoryAuto $s $_.FullName "Initialize story $s"
        Write-Host "Initialized Git repository for story: $s"
      }
    }
  } else {
    $s = ConvertTo-Slug $target
    $dir = Join-Path 'stories' $s
    Commit-StoryAuto $s $dir "Initialize story $s"
    Write-Host "Initialized Git repository for story: $s"
  }
  exit 0
}

if ($cmd -eq 'ls' -or $cmd -eq 'list') {
  Write-Host 'STORIES'
  if (Test-Path -LiteralPath 'stories') {
    Get-ChildItem -LiteralPath 'stories' -Directory | ForEach-Object {
      $slug = $_.Name
      $md = Join-Path $_.FullName 'STORY.md'
      $h = Get-GitHash $md
      if ($h.Length -gt 12) { $h = $h.Substring(0, 12) }
      Write-Host ("  {0,-28} /{1}" -f $slug, $h)
    }
  }
  exit 0
}

if ($cmd -eq 'tree') {
  if ($CliArgs.Length -lt 2) { throw 'Usage: snape tree <story-slug>' }
  $slug = $CliArgs[1]
  $dir = Join-Path 'stories' $slug
  $h = Get-GitHash (Join-Path $dir 'STORY.md')
  if ($h.Length -gt 12) { $h = $h.Substring(0, 12) }
  Write-Host "STORY: $slug (/$h)"
  foreach ($section in @('chapters', 'turns', 'assets')) {
    Write-Host ""
    Write-Host $section.ToUpperInvariant()
    $sub = Join-Path $dir $section
    if (Test-Path -LiteralPath $sub) {
      Get-ChildItem -LiteralPath $sub -File | ForEach-Object {
        $fh = Get-GitHash $_.FullName
        if ($fh.Length -gt 12) { $fh = $fh.Substring(0, 12) }
        Write-Host ("  {0} (/{1})" -f $_.Name, $fh)
      }
    }
  }
  exit 0
}

if ($cmd -eq 'new' -and $CliArgs.Length -ge 4) {
  $kind = $CliArgs[1].ToLowerInvariant()
  if ($kind -eq 'story') {
    $slug = ConvertTo-Slug $CliArgs[2]
    $title = $CliArgs[3]
    $dir = Join-Path 'stories' $slug
    New-Item -ItemType Directory -Force -Path (Join-Path $dir 'chapters'), (Join-Path $dir 'turns'), (Join-Path $dir 'assets') | Out-Null
    $sid = "proj-$slug"
    $nowIso = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    $storyPath = Join-Path $dir 'STORY.md'
    $storyText = "---`ntype: story`nid: $sid`ntitle: $title`nuniverse: Original Universe`nsetting: Uncharted Setting`ntone: Literary`nauthor: Console Chronicler`nprivate: false`nupdatedAt: $nowIso`n---`n`n# $title`n`n## Premise`n`nDrafted via the Snape CLI.`n"
    [System.IO.File]::WriteAllText((Join-Path (Get-Location) $storyPath), $storyText, (New-Object System.Text.UTF8Encoding($false)))
    $h = Get-GitHash $storyPath
    Write-Host "Created $storyPath (/$h)"
    Commit-StoryAuto $slug $dir "Initialize story $slug: $title"
    exit 0
  }
  if ($kind -eq 'turn' -and $CliArgs.Length -ge 5) {
    $slug = ConvertTo-Slug $CliArgs[2]
    $tnum = $CliArgs[3]
    $title = $CliArgs[4]
    $dir = Join-Path 'stories' $slug
    $pad = $tnum.PadLeft(2, '0')
    $tSlug = ConvertTo-Slug $title
    $tfile = Join-Path (Join-Path $dir 'turns') "turn-$pad-$tSlug.md"
    $ttext = "---`ntype: turn`nid: proj-$slug-turn-$tnum`nstoryId: proj-$slug`nturnNumber: $tnum`ntitle: $title`nlocation: Uncharted Setting`ninStoryTime: Ongoing`nactiveCharacters: `n---`n`n# Turn $pad - $title`n`nWrite prose here.`n"
    [System.IO.File]::WriteAllText((Join-Path (Get-Location) $tfile), $ttext, (New-Object System.Text.UTF8Encoding($false)))
    $h = Get-GitHash $tfile
    Write-Host "Created $tfile (/$h)"
    Commit-StoryAuto $slug $dir "Add Turn $pad: $title"
    exit 0
  }
}

if ($cmd -eq 'install') {
  $scriptPath = $MyInvocation.MyCommand.Path
  if (-not $scriptPath) { $scriptPath = (Get-Item -LiteralPath $env:SNAPE_SELF).FullName }
  $profilePath = $PROFILE.CurrentUserAllHosts
  $profileDir = Split-Path -Parent $profilePath
  if (-not (Test-Path -LiteralPath $profileDir)) {
    New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
  }
  if (-not (Test-Path -LiteralPath $profilePath)) {
    New-Item -ItemType File -Force -Path $profilePath | Out-Null
  }
  $funcSnippet = "`nfunction snape { & `"$scriptPath`" @args }`n"
  $content = Get-Content -LiteralPath $profilePath -Raw -ErrorAction SilentlyContinue
  if ($content -and $content.Contains('function snape')) {
    Write-Host "Snape function already installed in $profilePath"
  } else {
    Add-Content -LiteralPath $profilePath -Value $funcSnippet -Encoding UTF8
    Write-Host "Installed snape function to $profilePath:"
    Write-Host "  function snape { & `"$scriptPath`" @args }"
    Write-Host "Restart your PowerShell terminal or run: . `"`$PROFILE`""
  }
  exit 0
}
if ($cmd -eq 'hash') {
  if ($CliArgs.Length -lt 2) {
    $found = $false
    if (Test-Path -LiteralPath 'STORY.md') {
      Write-Output "story`tSTORY.md`t$(Get-GitHash 'STORY.md')"
      $found = $true
    }
    if (Test-Path -LiteralPath 'stories') {
      foreach ($storyDir in Get-ChildItem -LiteralPath 'stories' -Directory) {
        $storyMd = Join-Path $storyDir.FullName 'STORY.md'
        if (Test-Path -LiteralPath $storyMd) {
          Write-Output "story`t$($storyMd.Replace((Get-Location).Path + [IO.Path]::DirectorySeparatorChar, ''))`t$(Get-GitHash $storyMd)"
          $found = $true
        }
        foreach ($kind in @('chapters', 'turns')) {
          $kindDir = Join-Path $storyDir.FullName $kind
          if (Test-Path -LiteralPath $kindDir) {
            foreach ($file in Get-ChildItem -LiteralPath $kindDir -Filter '*.md' -File) {
              $rel = $file.FullName.Replace((Get-Location).Path + [IO.Path]::DirectorySeparatorChar, '')
              $label = if ($kind -eq 'chapters') { 'chapter' } else { 'turn' }
              Write-Output "$label`t$rel`t$(Get-GitHash $file.FullName)"
              $found = $true
            }
          }
        }
      }
    }
    if (-not $found) { Write-Output 'No stories, chapters, or turns found.' }
    exit 0
  }
  $spec = $CliArgs[1]
  if ($spec -match '^[0-9a-fA-F]{7,40}$') {
    $resolved = $null
    $blobPath = $null
    $mainBlob = (& git rev-parse --verify "$spec^{blob}" 2>$null)
    if ($LASTEXITCODE -eq 0 -and $mainBlob) {
      $resolved = $mainBlob.Trim()
      $record = (& git rev-list --objects --all | Where-Object { $_.StartsWith($resolved) } | Select-Object -First 1)
      if ($record) { $blobPath = ($record -split '\s+', 2)[1] }
    }
    if (-not $resolved -and (Test-Path -LiteralPath 'stories')) {
      foreach ($storyDir in Get-ChildItem -LiteralPath 'stories' -Directory) {
        $sgit = Join-Path $storyDir.FullName '.git'
        if (Test-Path -LiteralPath $sgit) {
          $candidate = (& git --git-dir=$sgit --work-tree=$storyDir.FullName rev-parse --verify "$spec^{blob}" 2>$null)
          if ($LASTEXITCODE -eq 0 -and $candidate) {
            $resolved = $candidate.Trim()
            $record = (& git --git-dir=$sgit --work-tree=$storyDir.FullName rev-list --objects --all | Where-Object { $_.StartsWith($resolved) } | Select-Object -First 1)
            if ($record) { $blobPath = (Join-Path $storyDir.FullName (($record -split '\s+', 2)[1])) }
            break
          }
        }
      }
    }
    if ($resolved) {
      Write-Output "blob`t$($blobPath ?? $resolved)`t$resolved"
      exit 0
    }
    throw "Blob SHA-1 not found: $spec"
  }
  if (Test-Path -LiteralPath $spec) {
    Write-Output (Get-GitHash $spec)
    exit 0
  }
  if ($spec.Contains('/')) {
    $parts = $spec.Split('/', 2)
    $slug = $parts[0]
    $name = $parts[1]
    $matches = @()
    foreach ($sub in @('turns', 'chapters', 'assets')) {
      $p = Join-Path (Join-Path 'stories' $slug) $sub
      if (Test-Path -LiteralPath $p) {
        $matches += Get-ChildItem -LiteralPath $p -File | Where-Object { $_.Name.StartsWith($name) }
      }
    }
    if ($matches.Length -gt 0) {
      Write-Output (Get-GitHash $matches[0].FullName)
      exit 0
    }
  }
  throw "Object not found for: $spec"
}

if ($cmd -eq 'savepoint' -and $CliArgs.Length -ge 3) {
  $slug = ConvertTo-Slug $CliArgs[1]
  $tagName = ConvertTo-Slug $CliArgs[2]
  $msg = "Save point $tagName for $slug"
  if ($CliArgs.Length -ge 4) { $msg = $CliArgs[3] }
  $fullTag = "$slug/$tagName"
  & git tag -a $fullTag -m $msg
  $th = (& git rev-parse "refs/tags/$fullTag").Trim()
  Write-Host "Created savepoint tag $fullTag (/$th)"
  exit 0
}

if ($cmd -eq 'sync') {
  $msg = 'Update manuscript via Snape CLI'
  if ($CliArgs.Length -ge 2) { $msg = $CliArgs[1] }
  if (Test-Path -LiteralPath 'stories') {
    Get-ChildItem -LiteralPath 'stories' -Directory | ForEach-Object {
      Commit-StoryAuto $_.Name $_.FullName "Sync story $($_.Name)"
    }
  }
  $status = & git status --porcelain
  if ($status) {
    & git add -A
    & git commit -m $msg
  }
  & git push origin main
  & git push origin --tags
  $head = (& git rev-parse HEAD).Trim()
  Write-Host "Synced HEAD: $head"
  exit 0
}

function Escape-SnapeHtml([string]$Val) {
  if ([string]::IsNullOrEmpty($Val)) { return '' }
  return $Val.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}

function Get-SnapeSeed([string]$Text, [string]$SeedIn) {
  if (-not [string]::IsNullOrWhiteSpace($SeedIn)) {
    $parsed = 0L
    if ([long]::TryParse($SeedIn, [ref]$parsed) -and $parsed -gt 0) {
      return ($parsed % 2147483647L)
    }
  }
  $h = 5381L
  foreach ($ch in $Text.ToCharArray()) {
    $h = (($h * 33L) + [int][char]$ch + 31L) % 2147483647L
  }
  if ($h -le 0L) { $h = 424242L }
  return $h
}

function Next-SnapeRand([ref]$RngState) {
  $RngState.Value = (($RngState.Value * 1103515245L) + 12345L) % 2147483648L
  if ($RngState.Value -lt 0L) { $RngState.Value = -$RngState.Value }
  return ([double]$RngState.Value / 2147483648.0)
}

function Get-SnapeCorpusSentences([string]$TargetStory) {
  $files = New-Object System.Collections.Generic.List[string]
  if (-not [string]::IsNullOrWhiteSpace($TargetStory)) {
    $sdir = Join-Path 'stories' (ConvertTo-Slug $TargetStory)
    if (Test-Path -LiteralPath $sdir) {
      Get-ChildItem -LiteralPath $sdir -Recurse -File -Include *.md, *.txt -ErrorAction SilentlyContinue | Select-Object -First 24 | ForEach-Object { $files.Add($_.FullName) }
    }
  }
  if (Test-Path -LiteralPath 'stories') {
    Get-ChildItem -LiteralPath 'stories' -Recurse -File -Include *.md, *.txt -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\\.git\\' -and $_.FullName -notmatch '\\node_modules\\' } | Select-Object -First 24 | ForEach-Object {
      if (-not $files.Contains($_.FullName)) { $files.Add($_.FullName) }
    }
  } elseif (Test-Path -LiteralPath 'STORY.md') {
    Get-ChildItem -LiteralPath '.' -Recurse -File -Include *.md, *.txt -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\\.git\\' -and $_.FullName -notmatch '\\node_modules\\' } | Select-Object -First 24 | ForEach-Object {
      if (-not $files.Contains($_.FullName)) { $files.Add($_.FullName) }
    }
  }

  $lines = New-Object System.Collections.Generic.List[string]
  $builtin = @(
    'Lantern light spilled across the obsidian tiles as the brass barometer ticked toward midnight.',
    'An archival seal cracked beneath silver soot while rain drummed steadily along the skylight.',
    'Inside the cellar vault, glass phials hummed with amber vapor and handwritten cipher margins.',
    'Copper conduits traced neon veins through the fogged district above the sunken rail line.',
    'Every circuit remembered the signal, echoing across shattered relay towers and quiet alleys.',
    'Beside the stone harbor, frost gathered along iron chains and tide gauges marked the eclipse.',
    'The chronicler opened the ledger, noting each divergence in ink darker than wet slate.',
    'Ancient gears rotated behind basalt masonry until the hidden staircase aligned with starlight.',
    'Salt wind carried distant bells over terraced cliffs and terraced cedar rooftops.',
    'Between two moons, the observatory dome parted to reveal constellations never charted by guild navigators.',
    'A quiet ember smoldered beneath blackened cauldron iron, casting sharp shadows over vellum scrolls.',
    'The messenger folded the parchment twice, stamped the wax crest, and stepped into the mist.',
    'Deep under the archive foundation, crystalline aqueducts whispered rumors of an older dynasty.',
    'No compass held steady near the Obsidian Spire, yet the ink needle pointed resolutely north.',
    'Footsteps echoed down vaulted corridors where brass astrolabes kept silent watch over sealed memories.',
    'Through the fractured lens, faint violet arcs stitched the storm clouds back together.',
    'Pages fluttered unbidden as an unseen draft swept the scriptorium gallery before dawn.',
    'Telemetry flickered along the obsidian console while rain hissed across the courier visor.'
  )
  foreach ($b in $builtin) { $lines.Add($b) }

  foreach ($fp in $files) {
    $rawLines = Get-Content -LiteralPath $fp -Encoding UTF8 -ErrorAction SilentlyContinue
    if (-not $rawLines) { continue }
    $inFm = $false
    $ln = 0
    foreach ($line in $rawLines) {
      $ln++
      if ($ln -eq 1 -and $line -match '^---\s*$') { $inFm = $true; continue }
      if ($inFm) {
        if ($line -match '^---\s*$') { $inFm = $false }
        continue
      }
      if ($line -match '^#' -or $line -match '^```' -or [string]::IsNullOrWhiteSpace($line)) { continue }
      $lines.Add($line.Trim())
    }
  }
  return $lines
}

function Select-SnapePalette([string]$PromptText, [long]$SeedVal) {
  $pLow = $PromptText.ToLowerInvariant()
  if ($pLow -match 'fire|ember|forge|crimson|lava|cauldron|torch|flame') {
    return @{ bg1 = @(28,10,14); bg2 = @(115,28,24); ac1 = @(251,191,36); ac2 = @(244,63,94); sil = @(18,7,10) }
  }
  if ($pLow -match 'cyber|neon|circuit|grid|synth|hacker|metro|robot') {
    return @{ bg1 = @(8,14,34); bg2 = @(22,48,94); ac1 = @(34,211,238); ac2 = @(192,132,252); sil = @(5,9,22) }
  }
  if ($pLow -match 'ocean|sea|harbor|tide|mist|rain|ice|frost|ship') {
    return @{ bg1 = @(7,24,40); bg2 = @(18,70,98); ac1 = @(125,211,252); ac2 = @(224,242,254); sil = @(4,15,26) }
  }
  if ($pLow -match 'forest|alchemy|potion|moss|herb|jade|emerald|leaf|flask') {
    return @{ bg1 = @(7,28,21); bg2 = @(20,76,52); ac1 = @(52,211,153); ac2 = @(217,249,157); sil = @(5,18,13) }
  }
  if ($pLow -match 'desert|dune|sand|sun|amber|brass|vault|gold|key') {
    return @{ bg1 = @(34,19,8); bg2 = @(102,58,22); ac1 = @(251,191,36); ac2 = @(254,243,199); sil = @(24,12,5) }
  }
  $hue = [double]($SeedVal % 360L) * 0.017453
  return @{
    bg1 = @(12 + [int](22 * (0.5 + 0.5 * [Math]::Cos($hue))), 16 + [int](24 * (0.5 + 0.5 * [Math]::Cos($hue + 2.09))), 34 + [int](34 * (0.5 + 0.5 * [Math]::Cos($hue + 4.18))));
    bg2 = @(48, 58, 88);
    ac1 = @(160 + [int](85 * (0.5 + 0.5 * [Math]::Sin($hue))), 145 + [int](95 * (0.5 + 0.5 * [Math]::Sin($hue + 1.57))), 155 + [int](95 * (0.5 + 0.5 * [Math]::Sin($hue + 3.66))));
    ac2 = @(240, 225, 190);
    sil = @(7, 10, 18)
  }
}

function Select-SnapeMotif([string]$PromptText) {
  $pLow = $PromptText.ToLowerInvariant()
  if ($pLow -match 'potion|flask|cauldron|alchemy|elixir|bottle') { return 'flask' }
  if ($pLow -match 'key|lock|vault|cipher|door') { return 'key' }
  if ($pLow -match 'shield|crest|guard|knight|helm|armor') { return 'shield' }
  if ($pLow -match 'book|tome|scroll|chronicle|archive|page|quill') { return 'book' }
  if ($pLow -match 'flame|fire|ember|lantern|torch|beacon') { return 'flame' }
  if ($pLow -match 'moon|eclipse|crescent|night|lunar') { return 'moon' }
  if ($pLow -match 'circuit|chip|cyber|node|network|code') { return 'circuit' }
  return 'star'
}

function Invoke-SnapeTextGen([string]$Mode, [string]$PromptText, [string]$TitleText, [int]$TargetWords, [string]$SeedIn, [bool]$WantFm, [bool]$WantArt, [string]$StorySlug, [string]$OutPath) {
  if ([string]::IsNullOrWhiteSpace($PromptText)) { $PromptText = 'A lantern flickers over the archive' }
  if ([string]::IsNullOrWhiteSpace($TitleText)) { $TitleText = $PromptText }
  if ($TargetWords -lt 12) { $TargetWords = 120 }
  $rng = Get-SnapeSeed ($PromptText + '|' + $Mode) $SeedIn

  $kwSet = New-Object System.Collections.Generic.HashSet[string]
  $kwList = New-Object System.Collections.Generic.List[string]
  foreach ($part in ($PromptText -split '\s+')) {
    $clean = [regex]::Replace($part.ToLowerInvariant(), '^[^a-z0-9]+|[^a-z0-9]+$', '')
    if ($clean.Length -ge 3 -and $kwSet.Add($clean)) { $kwList.Add($clean) }
  }

  $tri = @{}
  $bi = @{}
  $uni = New-Object System.Collections.Generic.List[string]
  $starts = New-Object System.Collections.Generic.List[string]
  $vocab = New-Object System.Collections.Generic.HashSet[string]
  $totalToks = 0

  foreach ($line in (Get-SnapeCorpusSentences $StorySlug)) {
    $toks = $line -split '\s+' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    if (-not $toks -or $toks.Count -lt 3) { continue }
    $starts.Add($toks[0])
    $p2 = '^'
    $p1 = '^'
    foreach ($w in $toks) {
      $totalToks++
      $cw = [regex]::Replace($w.ToLowerInvariant(), '^[^a-z0-9]+|[^a-z0-9]+$', '')
      if ($cw) { [void]$vocab.Add($cw) }
      $k2 = "$p2`t$p1"
      if (-not $tri.ContainsKey($k2)) { $tri[$k2] = New-Object System.Collections.Generic.List[string] }
      $tri[$k2].Add($w)
      if (-not $bi.ContainsKey($p1)) { $bi[$p1] = New-Object System.Collections.Generic.List[string] }
      $bi[$p1].Add($w)
      $uni.Add($w)
      $p2 = $p1
      $p1 = $w.ToLowerInvariant()
    }
  }

  if ($Mode -eq 'info') {
    Write-Host 'Snape Local Generative Engine (offline N-gram Markov + Procedural PNG/SVG)'
    Write-Host ("  Vocabulary size:      {0} unique tokens ({1} total corpus tokens)" -f $vocab.Count, $totalToks)
    Write-Host ("  Sentence anchors:     {0}" -f $starts.Count)
    Write-Host '  Supported outputs:    text, markdown, html, icon (png/svg), illustration (png/svg), turn'
    return ''
  }

  $pickCand = {
    param([System.Collections.Generic.List[string]]$Pool)
    if (-not $Pool -or $Pool.Count -eq 0) { return '' }
    $scores = New-Object double[] $Pool.Count
    $sum = 0.0
    for ($i = 0; $i -lt $Pool.Count; $i++) {
      $sc = 1.0
      $cc = [regex]::Replace($Pool[$i].ToLowerInvariant(), '^[^a-z0-9]+|[^a-z0-9]+$', '')
      if ($kwSet.Contains($cc)) { $sc = 9.0 }
      $scores[$i] = $sc
      $sum += $sc
    }
    $r = (Next-SnapeRand ([ref]$rng)) * $sum
    $acc = 0.0
    for ($i = 0; $i -lt $Pool.Count; $i++) {
      $acc += $scores[$i]
      if ($acc -ge $r) { return $Pool[$i] }
    }
    return $Pool[0]
  }

  $genPara = {
    param([int]$WordsTarget)
    $out = New-Object System.Collections.Generic.List[string]
    $p2 = '^'; $p1 = '^'; $sinceEnd = 0
    while ($out.Count -lt ($WordsTarget + 16)) {
      $nw = ''
      if ($p1 -eq '^') {
        $hits = @($starts | Where-Object { $kwSet.Contains([regex]::Replace($_.ToLowerInvariant(), '^[^a-z0-9]+|[^a-z0-9]+$', '')) })
        if ($hits.Count -gt 0) {
          $nw = $hits[[int]([Math]::Floor((Next-SnapeRand ([ref]$rng)) * $hits.Count))]
        } elseif ($kwList.Count -gt 0 -and (Next-SnapeRand ([ref]$rng)) -lt 0.45) {
          $kw = $kwList[[int]([Math]::Floor((Next-SnapeRand ([ref]$rng)) * $kwList.Count))]
          $nw = $kw.Substring(0, 1).ToUpperInvariant() + $kw.Substring(1)
        } else {
          $nw = $starts[[int]([Math]::Floor((Next-SnapeRand ([ref]$rng)) * $starts.Count))]
        }
      } else {
        $k2 = "$p2`t$p1"
        if ($tri.ContainsKey($k2) -and (Next-SnapeRand ([ref]$rng)) -lt 0.72) {
          $nw = & $pickCand $tri[$k2]
        }
        if (-not $nw -and $bi.ContainsKey($p1)) {
          $nw = & $pickCand $bi[$p1]
        }
        if (-not $nw) {
          $nw = & $pickCand $uni
        }
      }
      if (-not $nw) { $nw = 'shadow' }
      $out.Add($nw)
      $sinceEnd++
      $p2 = $p1
      $p1 = $nw.ToLowerInvariant()
      if ($nw.EndsWith('.') -or $nw.EndsWith('!') -or $nw.EndsWith('?')) {
        if ($out.Count -ge [int]($WordsTarget * 0.78)) { break }
        $p2 = '^'; $p1 = '^'; $sinceEnd = 0
      } elseif ($sinceEnd -ge 20) {
        $out[$out.Count - 1] = $out[$out.Count - 1] + '.'
        if ($out.Count -ge [int]($WordsTarget * 0.78)) { break }
        $p2 = '^'; $p1 = '^'; $sinceEnd = 0
      }
    }
    $joined = ($out -join ' ')
    if (-not ($joined.EndsWith('.') -or $joined.EndsWith('!') -or $joined.EndsWith('?'))) { $joined += '.' }
    return $joined
  }

  $pCnt = 1
  if ($TargetWords -ge 70 -and $TargetWords -lt 140) { $pCnt = 2 }
  elseif ($TargetWords -ge 140 -and $TargetWords -lt 240) { $pCnt = 3 }
  elseif ($TargetWords -ge 240) { $pCnt = 4 }
  $perP = [Math]::Max(14, [int]($TargetWords / $pCnt))
  $paras = @()
  for ($i = 0; $i -lt $pCnt; $i++) { $paras += (& $genPara $perP) }
  $epigraph = & $genPara 14

  $sb = New-Object System.Text.StringBuilder
  if ($Mode -eq 'text') {
    [void]$sb.Append(($paras -join "`n`n") + "`n")
  } elseif ($Mode -eq 'markdown') {
    if ($WantFm) {
      $sid = ConvertTo-Slug $TitleText
      [void]$sb.Append("---`ntype: artifact`nid: gen-$sid`ntitle: $TitleText`ngenerator: snape-local-markov-v1`nseed: $rng`n---`n`n")
    }
    [void]$sb.Append("# $TitleText`n`n> $epigraph`n`n## Narrative Passage`n`n")
    foreach ($p in $paras) { [void]$sb.Append("$p`n`n") }
    [void]$sb.Append("## Prompt Motifs`n`n")
    if ($kwList.Count -gt 0) {
      foreach ($kw in ($kwList | Select-Object -First 5)) {
        [void]$sb.Append("- **$kw**: $(& $genPara 12)`n")
      }
    } else {
      [void]$sb.Append("- **Premise**: $PromptText`n")
    }
  } elseif ($Mode -eq 'html') {
    $eTitle = Escape-SnapeHtml $TitleText
    $ePrompt = Escape-SnapeHtml $PromptText
    $pal = Select-SnapePalette $PromptText $rng
    $bg1Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.bg1[0], $pal.bg1[1], $pal.bg1[2]
    $bg2Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.bg2[0], $pal.bg2[1], $pal.bg2[2]
    $ac1Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.ac1[0], $pal.ac1[1], $pal.ac1[2]
    $ac2Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.ac2[0], $pal.ac2[1], $pal.ac2[2]
    $silHex = '#{0:x2}{1:x2}{2:x2}' -f $pal.sil[0], $pal.sil[1], $pal.sil[2]
    [void]$sb.Append("<!doctype html>`n<html lang=`"en`">`n<head>`n  <meta charset=`"utf-8`">`n  <meta name=`"viewport`" content=`"width=device-width, initial-scale=1`">`n  <title>$eTitle</title>`n  <style>`n    :root { color-scheme: light dark; --bg: #faf9f6; --fg: #18181b; --muted: #52525b; --card: #ffffff; --border: #e4e4e7; --accent: #1d4ed8; }`n    @media (prefers-color-scheme: dark) { :root { --bg: #0b1120; --fg: #f1f5f9; --muted: #94a3b8; --card: #111827; --border: #263042; --accent: #60a5fa; } }`n    body { margin: 0; font-family: Georgia, Cambria, serif; background: var(--bg); color: var(--fg); line-height: 1.75; }`n    main { max-width: 720px; margin: 3rem auto; padding: 2.5rem; background: var(--card); border: 1px solid var(--border); border-radius: 14px; }`n    .eyebrow { font-family: system-ui, sans-serif; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.12em; color: var(--accent); margin: 0 0 0.5rem; }`n    h1 { margin: 0 0 1rem; font-size: 2rem; line-height: 1.2; }`n    blockquote { margin: 1.5rem 0; padding: 0.75rem 1.25rem; border-left: 3px solid var(--accent); color: var(--muted); font-style: italic; }`n    figure { margin: 1.75rem 0; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); }`n    figure svg { display: block; width: 100%; height: auto; }`n    figcaption { padding: 0.6rem 0.9rem; font-family: system-ui, sans-serif; font-size: 0.8rem; color: var(--muted); }`n    footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid var(--border); font-family: system-ui, sans-serif; font-size: 0.8rem; color: var(--muted); }`n  </style>`n</head>`n<body>`n  <main>`n    <p class=`"eyebrow`">Snape Local Chronicle</p>`n    <h1>$eTitle</h1>`n    <blockquote>$(Escape-SnapeHtml $epigraph)</blockquote>`n")
    if ($WantArt) {
      [void]$sb.Append("    <figure>`n<svg xmlns=`"http://www.w3.org/2000/svg`" viewBox=`"0 0 640 320`" role=`"img`" aria-label=`"$ePrompt`"><defs><linearGradient id=`"sky`" x1=`"0`" y1=`"0`" x2=`"0`" y2=`"1`"><stop offset=`"0%`" stop-color=`"$bg1Hex`"/><stop offset=`"100%`" stop-color=`"$bg2Hex`"/></linearGradient></defs><rect width=`"640`" height=`"320`" fill=`"url(#sky)`"/><circle cx=`"320`" cy=`"126`" r=`"44`" fill=`"$ac2Hex`"/><path d=`"M0,250 Q170,190 320,235 T640,242 L640,320 L0,320 Z`" fill=`"$silHex`"/><line x1=`"240`" y1=`"278`" x2=`"400`" y2=`"278`" stroke=`"$ac1Hex`" stroke-width=`"2`"/></svg>`n      <figcaption>Procedural figure conditioned on: $ePrompt</figcaption>`n    </figure>`n")
    }
    foreach ($p in $paras) { [void]$sb.Append("    <p>$(Escape-SnapeHtml $p)</p>`n") }
    [void]$sb.Append("    <footer>Generated offline by Snape Local Model (vocab: $($vocab.Count) tokens).</footer>`n  </main>`n</body>`n</html>`n")
  }

  $result = $sb.ToString()
  if (-not [string]::IsNullOrWhiteSpace($OutPath)) {
    $parent = Split-Path -Parent $OutPath
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    $absOut = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $OutPath))
    [System.IO.File]::WriteAllText($absOut, $result, (New-Object System.Text.UTF8Encoding($false)))
    $h = Get-GitHash $OutPath
    Write-Host "Generated $Mode -> $OutPath (/$h)"
  } else {
    Write-Output $result
  }
  return $result
}

function Write-SnapePng([string]$Kind, [string]$PromptText, [int]$W, [int]$H, [string]$Fmt, [string]$SeedIn, [string]$OutPath) {
  $rng = Get-SnapeSeed ($PromptText + '|' + $Kind) $SeedIn
  $pal = Select-SnapePalette $PromptText $rng
  $motif = Select-SnapeMotif $PromptText
  $sunU = 0.28 + 0.44 * (Next-SnapeRand ([ref]$rng))
  $sunV = 0.28 + 0.16 * (Next-SnapeRand ([ref]$rng))
  $phase = (Next-SnapeRand ([ref]$rng)) * 6.283
  $pLow = $PromptText.ToLowerInvariant()

  if ($Fmt -eq 'svg') {
    $bg1Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.bg1[0], $pal.bg1[1], $pal.bg1[2]
    $bg2Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.bg2[0], $pal.bg2[1], $pal.bg2[2]
    $ac1Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.ac1[0], $pal.ac1[1], $pal.ac1[2]
    $ac2Hex = '#{0:x2}{1:x2}{2:x2}' -f $pal.ac2[0], $pal.ac2[1], $pal.ac2[2]
    $silHex = '#{0:x2}{1:x2}{2:x2}' -f $pal.sil[0], $pal.sil[1], $pal.sil[2]
    $svg = "<svg xmlns=`"http://www.w3.org/2000/svg`" width=`"$W`" height=`"$H`" viewBox=`"0 0 $W $H`"><defs><linearGradient id=`"bg`" x1=`"0`" y1=`"0`" x2=`"0`" y2=`"1`"><stop offset=`"0%`" stop-color=`"$bg1Hex`"/><stop offset=`"100%`" stop-color=`"$bg2Hex`"/></linearGradient></defs><rect width=`"$W`" height=`"$H`" fill=`"url(#bg)`"/><circle cx=`"$([int]($W*$sunU))`" cy=`"$([int]($H*$sunV))`" r=`"$([int]([Math]::Min($W,$H)*0.16))`" fill=`"$ac2Hex`"/><path d=`"M0,$([int]($H*0.72)) Q$([int]($W*0.3)),$([int]($H*0.54)) $([int]($W*0.6)),$([int]($H*0.69)) T$W,$([int]($H*0.66)) L$W,$H L0,$H Z`" fill=`"$silHex`"/></svg>`n"
    $parent = Split-Path -Parent $OutPath
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    $absOut = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $OutPath))
    [System.IO.File]::WriteAllText($absOut, $svg, (New-Object System.Text.UTF8Encoding($false)))
    $h = Get-GitHash $OutPath
    Write-Host "Generated $Kind (${W}x${H} svg) -> $OutPath (/$h)"
    return
  }

  $rowBytes = 1 + ($W * 4)
  $raw = New-Object byte[] ($rowBytes * $H)
  $bg1 = $pal.bg1; $bg2 = $pal.bg2; $ac1 = $pal.ac1; $ac2 = $pal.ac2; $sil = $pal.sil
  $aspect = [double]$W / [double]$H

  $pos = 0
  for ($y = 0; $y -lt $H; $y++) {
    $raw[$pos++] = [byte]0
    $ny = (2.0 * $y + 1.0) / $H - 1.0
    $v = ($y + 0.5) / $H
    for ($x = 0; $x -lt $W; $x++) {
      $r = 0.0; $g = 0.0; $b = 0.0; $a = 255.0
      if ($Kind -eq 'icon') {
        $nx = (2.0 * $x + 1.0) / $W - 1.0
        $rin = [Math]::Pow([Math]::Pow([Math]::Abs($nx), 4) + [Math]::Pow([Math]::Abs($ny), 4), 0.25)
        if ($rin -gt 0.94) {
          $a = 0.0
        } else {
          $t = [Math]::Max(0.0, [Math]::Min(1.0, ($ny + 0.9) / 1.8))
          $r = $bg1[0] + ($bg2[0] - $bg1[0]) * $t
          $g = $bg1[1] + ($bg2[1] - $bg1[1]) * $t
          $b = $bg1[2] + ($bg2[2] - $bg1[2]) * $t
          $d = [Math]::Sqrt($nx * $nx + $ny * $ny)
          $glow = [Math]::Exp(-$d * $d * 3.2)
          $r += ($ac1[0] - $r) * $glow * 0.3
          $g += ($ac1[1] - $g) * $glow * 0.3
          $b += ($ac1[2] - $b) * $glow * 0.3
          if (([Math]::Sqrt([Math]::Abs($nx)) + [Math]::Sqrt([Math]::Abs($ny))) -lt 0.72) {
            $r = $ac2[0]; $g = $ac2[1]; $b = $ac2[2]
          }
        }
      } else {
        $u = ($x + 0.5) / $W
        $r = $bg1[0] + ($bg2[0] - $bg1[0]) * $v
        $g = $bg1[1] + ($bg2[1] - $bg1[1]) * $v
        $b = $bg1[2] + ($bg2[2] - $bg1[2]) * $v
        $sd = [Math]::Sqrt(($u - $sunU) * ($u - $sunU) * $aspect * $aspect + ($v - $sunV) * ($v - $sunV))
        $og = [Math]::Exp(-$sd * $sd * 18.0)
        $r += ($ac1[0] - $r) * $og * 0.55
        $g += ($ac1[1] - $g) * $og * 0.55
        $b += ($ac1[2] - $b) * $og * 0.55
        if ($sd -lt 0.13) { $r = $ac2[0]; $g = $ac2[1]; $b = $ac2[2] }
        $h2 = 0.72 + 0.06 * [Math]::Sin($u * 5.2 + $phase)
        if ($v -gt $h2) { $r = $sil[0]; $g = $sil[1]; $b = $sil[2] }
      }
      $raw[$pos++] = [byte][Math]::Max(0, [Math]::Min(255, [int]$r))
      $raw[$pos++] = [byte][Math]::Max(0, [Math]::Min(255, [int]$g))
      $raw[$pos++] = [byte][Math]::Max(0, [Math]::Min(255, [int]$b))
      $raw[$pos++] = [byte][Math]::Max(0, [Math]::Min(255, [int]$a))
    }
  }

  $crcTab = New-Object int64[] 256
  for ($n = 0; $n -lt 256; $n++) {
    $c = [int64]$n
    for ($k = 0; $k -lt 8; $k++) {
      if (($c -band 1L) -eq 1L) { $c = (($c -shr 1) -band 2147483647L) -bxor 3988292384L } else { $c = ($c -shr 1) }
    }
    $crcTab[$n] = $c
  }

  $ms = New-Object System.IO.MemoryStream
  $sig = [byte[]]@(137, 80, 78, 71, 13, 10, 26, 10)
  $ms.Write($sig, 0, 8)

  $writeBe = {
    param([int64]$val)
    $ms.WriteByte([byte](($val -shr 24) -band 255))
    $ms.WriteByte([byte](($val -shr 16) -band 255))
    $ms.WriteByte([byte](($val -shr 8) -band 255))
    $ms.WriteByte([byte]($val -band 255))
  }
  $writeChunk = {
    param([string]$Tag, [byte[]]$Payload)
    & $writeBe ([int64]$Payload.Length)
    $tagBytes = [System.Text.Encoding]::ASCII.GetBytes($Tag)
    $ms.Write($tagBytes, 0, 4)
    if ($Payload.Length -gt 0) { $ms.Write($Payload, 0, $Payload.Length) }
    $crc = 4294967295L
    foreach ($tb in $tagBytes) { $crc = (($crc -shr 8) -band 16777215L) -bxor $crcTab[([int]($crc -band 255L) -bxor [int]$tb)] }
    foreach ($pb in $Payload) { $crc = (($crc -shr 8) -band 16777215L) -bxor $crcTab[([int]($crc -band 255L) -bxor [int]$pb)] }
    & $writeBe ($crc -bxor 4294967295L)
  }

  $ihdr = [byte[]]@(
    [byte](($W -shr 24) -band 255), [byte](($W -shr 16) -band 255), [byte](($W -shr 8) -band 255), [byte]($W -band 255),
    [byte](($H -shr 24) -band 255), [byte](($H -shr 16) -band 255), [byte](($H -shr 8) -band 255), [byte]($H -band 255),
    8, 6, 0, 0, 0
  )
  & $writeChunk 'IHDR' $ihdr

  $zms = New-Object System.IO.MemoryStream
  $zms.WriteByte(120); $zms.WriteByte(1)
  $offset = 0
  while ($offset -lt $raw.Length) {
    $blk = [Math]::Min(65535, $raw.Length - $offset)
    $isLast = if (($offset + $blk) -ge $raw.Length) { 1 } else { 0 }
    $nlen = 65535 - $blk
    $zms.WriteByte([byte]$isLast)
    $zms.WriteByte([byte]($blk -band 255)); $zms.WriteByte([byte](($blk -shr 8) -band 255))
    $zms.WriteByte([byte]($nlen -band 255)); $zms.WriteByte([byte](($nlen -shr 8) -band 255))
    $zms.Write($raw, $offset, $blk)
    $offset += $blk
  }
  $s1 = 1L; $s2 = 0L
  foreach ($rb in $raw) {
    $s1 = ($s1 + [int64]$rb) % 65521L
    $s2 = ($s2 + $s1) % 65521L
  }
  $ad = ($s2 * 65536L) + $s1
  $zms.WriteByte([byte](($ad -shr 24) -band 255))
  $zms.WriteByte([byte](($ad -shr 16) -band 255))
  $zms.WriteByte([byte](($ad -shr 8) -band 255))
  $zms.WriteByte([byte]($ad -band 255))
  & $writeChunk 'IDAT' ($zms.ToArray())
  & $writeChunk 'IEND' ([byte[]]@())

  $parent = Split-Path -Parent $OutPath
  if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  $absOut = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $OutPath))
  [System.IO.File]::WriteAllBytes($absOut, $ms.ToArray())
  $h = Get-GitHash $OutPath
  Write-Host "Generated $Kind (${W}x${H} png) -> $OutPath (/$h)"
}

if ($cmd -eq 'model') {
  [void](Invoke-SnapeTextGen 'info' 'model' 'model' 60 '' $false $false '' '')
  exit 0
}

if ($cmd -eq 'gen' -or $cmd -eq 'generate') {
  if ($CliArgs.Length -lt 2 -or $CliArgs[1] -eq 'help' -or $CliArgs[1] -eq '--help' -or $CliArgs[1] -eq '-h') {
    Write-Host 'Usage: snape gen <text|markdown|html|icon|illustration|turn|info> "<prompt>" [--out <file>] [--words <n>] [--size <N|WxH>] [--format png|svg] [--seed <n>] [--title "..."] [--frontmatter] [--no-art] [--illustrate]'
    exit 0
  }
  $sub = $CliArgs[1].ToLowerInvariant()
  $startIdx = 2
  $knownSubs = @('text', 'markdown', 'md', 'html', 'image', 'img', 'icon', 'illustration', 'illus', 'scene', 'turn', 'info', 'model')
  if ($knownSubs -notcontains $sub) {
    $autoOptions = @('--out', '--size', '--format', '--seed', '--title', '--frontmatter', '--no-art', '--story', '--illustrate', '--chapter', '--location', '--words')
    $hasAutoOption = $false
    foreach ($arg in $CliArgs) {
      if ($autoOptions -contains $arg) { $hasAutoOption = $true; break }
    }
    if ($hasAutoOption) {
      $sub = 'auto'
      $startIdx = 1
    } else {
      throw "Unknown gen mode: $sub`nRun: snape gen --help"
    }
  }
  if ($sub -eq 'info' -or $sub -eq 'model') {
    $st = if ($CliArgs.Length -ge 3) { $CliArgs[2] } else { '' }
    [void](Invoke-SnapeTextGen 'info' 'model' 'model' 60 '' $false $false $st '')
    exit 0
  }
  if ($sub -eq 'turn') {
    if ($CliArgs.Length -lt 5) { throw 'Usage: snape gen turn <slug> <n> "<prompt>" [--chapter <n>] [--illustrate] [--words <n>]' }
    $slug = ConvertTo-Slug $CliArgs[2]
    $tnum = $CliArgs[3]
    $promptIn = $CliArgs[4]
    $titleVal = $promptIn; $wordsVal = 120; $seedVal = ''; $chVal = ''; $locVal = 'Uncharted Setting'; $illus = $false
    for ($i = 5; $i -lt $CliArgs.Length; $i++) {
      $arg = $CliArgs[$i]
      if ($arg -eq '--title' -and ($i + 1) -lt $CliArgs.Length) { $titleVal = $CliArgs[++$i] }
      elseif ($arg -eq '--words' -and ($i + 1) -lt $CliArgs.Length) { $wordsVal = [int]$CliArgs[++$i] }
      elseif ($arg -eq '--seed' -and ($i + 1) -lt $CliArgs.Length) { $seedVal = $CliArgs[++$i] }
      elseif ($arg -eq '--chapter' -and ($i + 1) -lt $CliArgs.Length) { $chVal = $CliArgs[++$i] }
      elseif ($arg -eq '--location' -and ($i + 1) -lt $CliArgs.Length) { $locVal = $CliArgs[++$i] }
      elseif ($arg -eq '--illustrate') { $illus = $true }
    }
    $dir = Join-Path 'stories' $slug
    New-Item -ItemType Directory -Force -Path (Join-Path $dir 'turns') | Out-Null
    $pad = $tnum.PadLeft(2, '0')
    $tslug = ConvertTo-Slug $titleVal
    if (-not $tslug) { $tslug = 'scene' }
    $tfile = Join-Path (Join-Path $dir 'turns') "turn-$pad-$tslug.md"
    $prose = Invoke-SnapeTextGen 'text' $promptIn $titleVal $wordsVal $seedVal $false $false $slug ''
    $extraFm = ''
    if ($illus) {
      New-Item -ItemType Directory -Force -Path (Join-Path $dir 'assets') | Out-Null
      $artName = "turn-$pad-$tslug.png"
      $artPath = Join-Path (Join-Path $dir 'assets') $artName
      Write-SnapePng 'illustration' $promptIn 256 160 'png' $seedVal $artPath
      $ah = Get-GitHash $artPath
      $extraFm = "illustration: /$ah`nillustrationCaption: $artName`n"
    }
    $ttext = "---`ntype: turn`nid: proj-$slug-turn-$tnum`nstoryId: proj-$slug`nturnNumber: $tnum`ntitle: $titleVal`nlocation: $locVal`ninStoryTime: Ongoing`nactiveCharacters: `n$extraFm---`n`n# Turn $pad - $titleVal`n`n$prose"
    [System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath((Join-Path (Get-Location) $tfile)), $ttext, (New-Object System.Text.UTF8Encoding($false)))
    $h = Get-GitHash $tfile
    Write-Host "Generated turn -> $tfile (/$h)"
    Commit-StoryAuto $slug $dir "Generate Turn $pad: $titleVal"
    exit 0
  }

  $promptAcc = New-Object System.Collections.Generic.List[string]
  $outVal = ''; $wordsVal = 120; $seedVal = ''; $titleVal = ''; $fm = $false; $withArt = $true; $sizeVal = ''; $fmtVal = ''; $storyVal = ''
  for ($i = $startIdx; $i -lt $CliArgs.Length; $i++) {
    $a = $CliArgs[$i]
    if (($a -eq '--out' -or $a -eq '-o') -and ($i + 1) -lt $CliArgs.Length) { $outVal = $CliArgs[++$i] }
    elseif (($a -eq '--words' -or $a -eq '-w') -and ($i + 1) -lt $CliArgs.Length) { $wordsVal = [int]$CliArgs[++$i] }
    elseif (($a -eq '--seed' -or $a -eq '-s') -and ($i + 1) -lt $CliArgs.Length) { $seedVal = $CliArgs[++$i] }
    elseif (($a -eq '--title' -or $a -eq '-t') -and ($i + 1) -lt $CliArgs.Length) { $titleVal = $CliArgs[++$i] }
    elseif ($a -eq '--frontmatter' -or $a -eq '--fm') { $fm = $true }
    elseif ($a -eq '--no-art') { $withArt = $false }
    elseif ($a -eq '--with-art') { $withArt = $true }
    elseif ($a -eq '--size' -and ($i + 1) -lt $CliArgs.Length) { $sizeVal = $CliArgs[++$i] }
    elseif (($a -eq '--format' -or $a -eq '-f') -and ($i + 1) -lt $CliArgs.Length) { $fmtVal = $CliArgs[++$i].ToLowerInvariant() }
    elseif ($a -eq '--story' -and ($i + 1) -lt $CliArgs.Length) { $storyVal = $CliArgs[++$i] }
    else { $promptAcc.Add($a) }
  }
  $promptStr = ($promptAcc -join ' ')
  if ([string]::IsNullOrWhiteSpace($promptStr)) { throw 'Prompt is required.' }

  if ($sub -eq 'auto') {
    $lowOut = $outVal.ToLowerInvariant()
    if ($lowOut.EndsWith('.html') -or $lowOut.EndsWith('.htm')) { $sub = 'html' }
    elseif ($lowOut.EndsWith('.md') -or $lowOut.EndsWith('.markdown')) { $sub = 'markdown' }
    elseif ($lowOut.EndsWith('.png')) { $sub = 'illustration'; $fmtVal = 'png' }
    elseif ($lowOut.EndsWith('.svg')) { $sub = 'illustration'; $fmtVal = 'svg' }
    else { $sub = 'text' }
  }

  if ($sub -eq 'text') {
    [void](Invoke-SnapeTextGen 'text' $promptStr $titleVal $wordsVal $seedVal $fm $withArt $storyVal $outVal)
    exit 0
  }
  if ($sub -eq 'markdown' -or $sub -eq 'md') {
    [void](Invoke-SnapeTextGen 'markdown' $promptStr $titleVal $wordsVal $seedVal $fm $withArt $storyVal $outVal)
    exit 0
  }
  if ($sub -eq 'html') {
    [void](Invoke-SnapeTextGen 'html' $promptStr $titleVal $wordsVal $seedVal $fm $withArt $storyVal $outVal)
    exit 0
  }

  $kind = if ($sub -eq 'icon') { 'icon' } else { 'illustration' }
  $w = if ($kind -eq 'icon') { 64 } else { 256 }
  $h = if ($kind -eq 'icon') { 64 } else { 160 }
  if ($sizeVal -match '^(\d+)x(\d+)$') { $w = [int]$Matches[1]; $h = [int]$Matches[2] }
  elseif ($sizeVal -match '^(\d+)$') { $w = [int]$Matches[1]; $h = [int]$Matches[1] }
  if ($fmtVal -ne 'png' -and $fmtVal -ne 'svg') {
    $fmtVal = if ($outVal.ToLowerInvariant().EndsWith('.svg')) { 'svg' } else { 'png' }
  }
  if ([string]::IsNullOrWhiteSpace($outVal)) {
    $fs = ConvertTo-Slug $promptStr
    if (-not $fs) { $fs = 'artifact' }
    $outVal = "$kind-$fs.$fmtVal"
  }
  Write-SnapePng $kind $promptStr $w $h $fmtVal $seedVal $outVal
  exit 0
}

if ($cmd -eq 'git') {
  if ($CliArgs.Length -gt 1) {
    & git @($CliArgs[1..($CliArgs.Length - 1)])
    exit $LASTEXITCODE
  }
  & git
  exit $LASTEXITCODE
}

# Git passthrough for any other command
if ($cmd -ne 'help' -and $cmd -ne '--help' -and $cmd -ne '-h') {
  & git $cmd @($CliArgs[1..($CliArgs.Length - 1)])
  exit $LASTEXITCODE
}

Write-Host 'Snape CLI (snape.sh) - Lore Weaver Git CLI'
Write-Host 'Commands: auth login/status/logout | agent [--story slug] "instruction" | community stories/comments/comment/kudos/reactions | clone <url> | init [slug] | ls | tree <slug> | new story/turn | gen <text|md|html|icon|illustration|turn> | model | hash <spec> | savepoint <slug> <tag> | sync [msg] | <git-command>'

# __SNAPE_PS_END__
__SNAPE_PS_HEREDOC__
