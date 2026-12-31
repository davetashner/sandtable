#!/usr/bin/env bash
# Content checks that run in CI before the full scenario-pack validator exists
# (sand-a55.7). Keeps today's content honest:
#   1. every JSON file under content/ parses
#   2. every media.json has the fields the imagery policy requires and is not
#      flagged BLOCKED / UNVERIFIED / UNKNOWN
#   3. no image binaries are tracked in git (they live in S3 — decision 0004)
#   4. every cue.json carries its provenance, every historical recording in one
#      (or listed in an era's archival-audio.json) its own, and no audio
#      binaries are tracked
#   5. the generated index.json the app reads still covers every manifest
set -euo pipefail

fail=0
note() { printf '  %s\n' "$*"; }
bad()  { printf '  ✗ %s\n' "$*"; fail=1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Sections 1, 2, 4 and 6 hand every file to one jq rather than starting a jq per
# file per field. There are hundreds of files, and on a loaded machine starting
# ~1,800 processes took longer than the gate's 120 s allowance for the step.

# Run one jq filter over every manifest of a name and report each line it
# prints. The output goes through a file, not a process substitution, so that a
# jq that dies stops the script instead of reading as "no problems".
check_manifests() {
  local root=$1 manifest=$2 filter=$3 problem
  [ -d "$root" ] || return 0
  find "$root" -name "$manifest" -exec jq -r "$filter" {} + > "$tmp/problems"
  while IFS= read -r problem; do bad "$problem"; done < "$tmp/problems"
}

echo "1) JSON parses"
# `--rawfile` keeps each file a separate string. Passed as plain inputs, jq
# would parse them as one stream and could not say which file was broken.
json_args=()
while IFS= read -r f; do json_args+=(--rawfile "$f" "$f"); done < <(find content -name '*.json' -print)
if [ "${#json_args[@]}" -gt 0 ]; then
  jq -nr "${json_args[@]}" '
    $ARGS.named | to_entries[]
    | select(.value | try (fromjson | false) catch true) | .key' > "$tmp/invalid"
  while IFS= read -r f; do bad "invalid JSON: $f"; done < "$tmp/invalid"
fi

echo "2) media manifests"
# shellcheck disable=SC2016 # a jq program, not shell expansions
check_manifests content/shared/media media.json '
  def blank: (. // "") == "";
  (
    # required, non-empty
    (if .id | blank then "missing .id" else empty end),
    (if .file | blank then "missing .file" else empty end),
    (if .caption | blank then "missing .caption" else empty end),
    (if .credit | blank then "missing .credit" else empty end),
    (if .original.licence | blank then "missing .original.licence" else empty end),
    (if .colorization.status | blank then "missing .colorization.status" else empty end),
    (if .content_policy | blank then "missing .content_policy" else empty end),
    # archive record: archive_url or an explicit archive description
    (if (.original.archive_url | blank) and (.original.archive | blank)
     then "no archive record (original.archive_url or original.archive)" else empty end),
    # policy flags
    (if [.original.licence, .colorization.status, .colorization.licence, ."$comment"]
        | map(tostring) | join(" ") | test("BLOCKED|UNVERIFIED|UNKNOWN|HOLD"; "i")
     then "manifest is flagged BLOCKED/UNVERIFIED/UNKNOWN/HOLD — resolve before merging" else empty end),
    # colorized images must say so in the caption
    (if (.colorized | tostring) == "true" and (.caption | tostring | test("colori[sz]ed"; "i") | not)
     then "colorized=true but caption does not say so" else empty end),
    # Bundesarchiv images must carry the attribution string
    (if (.original.archive | tostring | test("^Bundesarchiv"))
        and (.credit | tostring | test("Bundesarchiv, Bild") | not)
     then "Bundesarchiv image without the required \u0027Bundesarchiv, Bild …\u0027 credit string" else empty end),
    # Image-review confidence and structured review block (sand-y0u.7)
    (if has("confidence") and (.confidence | IN("high", "medium", "low", "contested") | not)
     then "invalid .confidence (expected high, medium, low, or contested)" else empty end),
    (if (.confidence == "low" or .confidence == "contested")
        and (.review.notes | blank) and (.notes | blank)
     then "low or contested confidence requires .review.notes or .notes explaining the caveat" else empty end),
    (if has("review") then
       (if has("confidence") | not then "review requires top-level .confidence" else empty end),
       (if (.review.reviewedOn // "" | tostring | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$") | not)
        then "review.reviewedOn must be YYYY-MM-DD" else empty end),
       (if (.review.frameChecked | type) != "boolean"
        then "review.frameChecked must be a boolean" else empty end),
       (if (.colorized == true) and (.review.checks.colorization == "not_applicable")
        then "colorized=true cannot have review.checks.colorization=\"not_applicable\"" else empty end),
       (if (.colorized == false) and (.review.checks.colorization != "not_applicable")
        then "uncolorized image must have review.checks.colorization=\"not_applicable\"" else empty end),
       (if .confidence == "high"
           and ([.review.checks[]? | select(. == "low" or . == "contested")] | length > 0)
        then "confidence cannot be \"high\" when a review check is \"low\" or \"contested\"" else empty end)
     else empty end)
  ) | input_filename + ": " + .'

echo "3) no tracked image binaries"
if git ls-files -z -- 'content/**/*.png' 'content/**/*.jpg' 'content/**/*.jpeg' 'content/**/*.webp' 'content/**/*.avif' 'content/**/*.tif' 'content/**/*.tiff' | grep -qz .; then
  bad "image binaries are tracked under content/ — they belong in the assets bucket (docs/decisions/0004-hosting.md)"
  git ls-files -- 'content/**/*.png' 'content/**/*.jpg' 'content/**/*.webp' | sed 's/^/    /'
fi

# What a historical recording owes its listener (`sand-4ft.9`), for the clips in
# a cue and the splices an era asks for. `src/packs/validate/archival.ts` also
# asks that the licence is a public-domain one; this runs where there is no Node.
# shellcheck disable=SC2016 # a jq program, not shell expansions
archival_filter='
  def flagged: tostring
    | test("(^|[^\\p{L}\\p{N}])(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|TBD)($|[^\\p{L}\\p{N}])"; "i");
  # In text that may use those words in earnest, one in capitals, "tbd", or one
  # that is all the text says of itself.
  def flagged_text: tostring
    | test("(^|[^\\p{L}\\p{N}])(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|[Tt][Bb][Dd])($|[^\\p{L}\\p{N}])")
      or test("^[^\\p{L}\\p{N}]*((title|date|transcript|translation|language|credit)[^\\p{L}\\p{N}]+(is[^\\p{L}\\p{N}]+)?)?(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|TBD)[^\\p{L}\\p{N}]*$"; "i");
  def provenance:
    . as $clip
    | (
        (("source", "archiveUrl", "date", "transcript", "licence", "speaker", "title")
          | select($clip[.] // "" | tostring | test("^\\s*$")) | "missing ." + .),
        (if $clip.archiveUrl // "" | tostring | test("^https://[^/\\s]+\\.") then empty
         else ".archiveUrl is not an https:// address" end),
        (("licence", "speaker", "source")
          | select($clip[.] // "" | flagged) | "." + . + " is a placeholder"),
        (("title", "date", "archiveUrl", "transcript", "language", "translation")
          | select($clip[.] // "" | flagged_text) | "." + . + " is a placeholder")
      )
    | "archival clip \($clip.id // "(no id)"): " + .;
'

echo "4) score cues"
# `.loop` is asked for by presence, not truth. `.loop // empty` treats `false`
# as absent, so the first cue authored with "loop": false would be rejected for
# missing the field it just declared (`sand-pmz.30`). Every cue today is
# `loop: true`, which is why nothing caught it.
# shellcheck disable=SC2016 # a jq program, not shell expansions
check_manifests content/shared/audio cue.json "$archival_filter"'
  def blank: (. // "") == "";
  (
    (if .id | blank then "missing .id" else empty end),
    (if .title | blank then "missing .title" else empty end),
    (if .file | blank then "missing .file" else empty end),
    (if .duration | blank then "missing .duration" else empty end),
    (if .credit | blank then "missing .credit" else empty end),
    (if .provenance.tool | blank then "missing .provenance.tool" else empty end),
    (if .provenance.licence | blank then "missing .provenance.licence" else empty end),
    (if has("loop") then empty else "missing .loop" end),
    (if .role == "narration" and (.provenance.voice | blank or (tostring | test("^\\s*$")))
     then "missing .provenance.voice" else empty end),
    (if .provenance.voice // "" | tostring | test("\\b(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|TBD)\\b"; "i")
     then ".provenance.voice is a placeholder — say whose voice it is" else empty end),
    # Same bar as the imagery policy: no placeholders in a shipped manifest.
    (if [.provenance.licence, .provenance.tool, ."$comment"]
        | map(tostring) | join(" ") | test("BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|TBD"; "i")
     then "cue is flagged BLOCKED/UNVERIFIED/UNKNOWN/HOLD/TODO — resolve before merging" else empty end),
    (if .role == "archival" and ((.archivalClips // []) | length) == 0
     then "an archival cue needs .archivalClips" else empty end),
    (if has("archivalClips") or .role == "archival"
     then ("title", "credit") as $field
       | select(.[$field] // "" | tostring | test("^\\s*$") or flagged_text)
       | "." + $field + " is blank or a placeholder"
     else empty end),
    (if has("archivalClips") and (.role // "cue" | . != "narration" and . != "archival")
     then ".archivalClips is only for narration and archival cues" else empty end),
    (.duration as $duration | (.archivalClips // [])[]
      | provenance,
        (if (.startSec | type) == "number" and (.endSec | type) == "number"
            and .startSec >= 0 and .startSec < .endSec and .endSec <= $duration
         then empty
         else "archival clip \(.id // "(no id)"): startSec-endSec is not a stretch of the cue" end))
  ) | input_filename + ": " + .'
check_manifests content/eras archival-audio.json "$archival_filter"'
  .[] | provenance | input_filename + ": " + .'

echo "5) no tracked audio binaries"
if git ls-files -z -- 'content/**/*.wav' 'content/**/*.aif' 'content/**/*.aiff' 'content/**/*.flac' 'content/**/*.mp3' 'content/**/*.m4a' 'content/**/*.opus' 'content/**/*.ogg' | grep -qz .; then
  bad "audio binaries are tracked under content/ — masters stay local, derivatives go to the assets bucket (docs/decisions/0008-audio.md)"
  git ls-files -- 'content/**/*.wav' 'content/**/*.m4a' 'content/**/*.opus' | sed 's/^/    /'
fi

echo "6) generated indexes cover their manifests"
# `npm run media` and `npm run audio` write the index.json files the app reads,
# from the manifests that sit beside the binaries. The validator reads the
# manifests; the app reads the index. When the two drift, content citing an
# image passes every gate and the picture silently does not render — which is
# what happened to 49 images between PR #89 and sand-shn.16, because
# regenerating needs the git-ignored binaries and only one checkout has them.
#
# Both pipelines answer this themselves with `-- --check`, but this script also
# runs in the `lint` job, which has no node_modules; the same question in jq
# costs nothing and asks it in both places.
# kind, manifest root, manifest name, index, the command that rebuilds it, and
# optionally a file of ids allowed to be missing while a known gap is closed.
check_index() {
  local kind=$1 root=$2 manifest=$3 index=$4 rebuild=$5 backlog=${6:-}
  [ -d "$root" ] || return 0
  if [ ! -f "$index" ]; then bad "$index is missing — run: $rebuild"; return; fi
  find "$root" -name "$manifest" -exec jq -r '.id' {} + | sort > "$tmp/$kind.manifests"
  jq -r '.entries[].id' "$index" | sort > "$tmp/$kind.index"
  if [ -n "$backlog" ]; then
    { grep -Ev '^[[:space:]]*(#|$)' "$backlog" || true; } | sort > "$tmp/$kind.backlog"
  else
    : > "$tmp/$kind.backlog"
  fi

  while IFS= read -r id; do
    bad "$id has a $manifest but no entry in $index — run: $rebuild"
  done < <(comm -23 "$tmp/$kind.manifests" "$tmp/$kind.index" | comm -23 - "$tmp/$kind.backlog")

  # An allowance must not outlive its reason, or the next reader trusts it. Both
  # ways it can go stale are a failure, so closing the gap forces the file out.
  while IFS= read -r id; do
    bad "$backlog lists $id, which $index now covers — delete that line"
  done < <(comm -12 "$tmp/$kind.backlog" "$tmp/$kind.index")
  while IFS= read -r id; do
    bad "$backlog lists $id, which has no $manifest — delete that line"
  done < <(comm -23 "$tmp/$kind.backlog" "$tmp/$kind.manifests")

  local allowed
  allowed=$(wc -l < "$tmp/$kind.backlog" | tr -d ' ')
  if [ "$allowed" -gt 0 ]; then
    note "$index holds $(wc -l < "$tmp/$kind.index" | tr -d ' ') of" \
         "$(wc -l < "$tmp/$kind.manifests" | tr -d ' ') $kind manifests; $allowed are"
    note "allowed to be missing by $backlog — those pictures do not render"
  fi
}

check_index media content/shared/media media.json \
  content/shared/media/index.json 'npm run media'
check_index audio content/shared/audio cue.json \
  content/shared/audio/index.json 'npm run audio'

echo "7) the atlas arc table"
# `content/shared/arcs.json` groups the front door (`sand-shn.14`). The build
# reads it with `readArcs`, which returns an empty table rather than throwing —
# a front door that loses a campaign is worse than an untidy one — so nothing
# downstream would ever report a typo. This is where an author finds out.
# The cross-reference (every pack.json#arc is named here) is asserted by
# src/atlas/Atlas.test.tsx and is deliberately not repeated.
arcs_file=content/shared/arcs.json
if [ ! -f "$arcs_file" ]; then
  echo "  ✗ $arcs_file is missing — the atlas would file every era under Elsewhere"
  fail=1
elif ! jq -e . "$arcs_file" >/dev/null 2>&1; then
  echo "  ✗ $arcs_file is not valid JSON"
  fail=1
else
  # Always prints a string: the problem, or empty for none. `jq -e` cannot be
  # used to mean "no problems" here — with no output it exits non-zero, which
  # reads identically to a parse failure.
  problems=$(jq -r '
    if (.arcs | type) != "array" then "arcs must be an array"
    elif (.arcs | length) == 0 then "arcs is empty"
    else
      ([.arcs[] | select(
          (.id | type) != "string" or (.id | length) == 0
          or (.title | type) != "string" or (.title | length) == 0
          or (.argument | type) != "string" or (.argument | length) == 0
        ) | (.id // "(no id)")]) as $bad
      | ([.arcs[].id]) as $ids
      | if ($bad | length) > 0
        then "each arc needs a non-empty id, title and argument; bad: " + ($bad | join(", "))
        elif ($ids | length) != ($ids | unique | length) then "duplicate arc ids"
        else "" end
    end' "$arcs_file")
  if [ -n "$problems" ]; then
    echo "  ✗ $arcs_file: $problems"
    fail=1
  else
    echo "  ✓ $(jq -r '.arcs | length' "$arcs_file") arc(s), each with an argument"
  fi
fi

echo "8) documented facts match the code they describe"
# A fact that lives in code gets restated in prose; the code moves, the prose
# does not (`sand-pmz.37`). Four of those in one week. The derivations and the
# reason each idiom is safe to match are in the script; it lives here because
# this is the check the `lint` job runs, and AGENTS.md — where two of the four
# drifted — is markdownlint-ignored, so nothing else in CI reads it at all.
if ! bash scripts/check-doc-facts.sh; then fail=1; fi

if [ "$fail" -ne 0 ]; then
  echo "content checks FAILED"; exit 1
fi
echo "content checks passed"
