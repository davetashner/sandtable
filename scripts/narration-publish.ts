#!/usr/bin/env tsx
/**
 * End-to-end publisher from Audio Studio to Sandtable (S3 + CloudFront + PR auto-merge).
 *
 * Triggered automatically by Audio Studio when a Sandtable-linked chapter is
 * approved ("Approve & Publish") or re-published ("Republish"), or run manually:
 *
 *   npm run narration:publish -- --era 1941-pearl-harbor \
 *     --from ~/Studio/projects/sandtable-1941-pearl-harbor --chapter ch03 --push
 *
 * Because `main` is branch-protected (PR-only with required CI checks), `--push`
 * runs inside an isolated git worktree off `origin/main` (or an existing open
 * `publish/narration-<era>` PR branch so rapid chapter clicks coalesce into one
 * PR), uploads the new hashed `.opus`/`.m4a` derivatives to S3, opens/updates
 * the PR, and enables GitHub auto-merge (`--auto --squash --delete-branch`).
 * Once CI passes, GitHub merges to `main` and `deploy.yml` updates production.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface PublishOptions {
  era: string;
  from: string;
  chapters: string[];
  push: boolean;
  upload: boolean;
}

const USAGE =
  'usage: npm run narration:publish -- --era <era> --from <audio-studio-project-dir> [--chapter chNN ...] [--push] [--no-upload]';

export function parseArgs(argv: string[]): PublishOptions {
  const out: {
    era?: string;
    from?: string;
    chapters: string[];
    push: boolean;
    upload: boolean;
  } = { chapters: [], push: false, upload: true };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--era') {
      const val = argv[++i];
      if (val) out.era = val;
    } else if (a === '--from') {
      const val = argv[++i];
      if (val) out.from = val;
    } else if (a === '--chapter') {
      const val = argv[++i];
      if (val) out.chapters.push(val);
    } else if (a === '--push') {
      out.push = true;
    } else if (a === '--no-upload') {
      out.upload = false;
    }
  }
  if (!out.era || !out.from) {
    throw new Error(USAGE);
  }
  return out as PublishOptions;
}

/** Deterministic branch name per era so consecutive Republish clicks share one PR. */
export function branchNameFor(era: string): string {
  const slug = era.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '');
  return `publish/narration-${slug}`;
}

export function commitMessageFor(era: string, chapters: string[]): string {
  if (chapters.length === 1) return `Publish ${era} ${chapters[0]} narration`;
  if (chapters.length > 1) return `Publish ${era} (${chapters.join(', ')}) narration`;
  return `Publish ${era} narration`;
}

export function stagePathsFor(era: string, workdir: string): string[] {
  const paths = ['content/shared/audio/index.json', `content/eras/${era}/beats`];
  if (existsSync(join(workdir, `content/eras/${era}/score.json`))) {
    paths.push(`content/eras/${era}/score.json`);
  }
  const audioRoot = join(workdir, 'content/shared/audio');
  if (existsSync(audioRoot)) {
    for (const d of readdirSync(audioRoot, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const relCue = join('content/shared/audio', d.name, 'cue.json');
      if (existsSync(join(workdir, relCue))) paths.push(relCue);
    }
  }
  return paths;
}

function run(cmd: string, args: string[], cwd: string, capture = false): string {
  if (capture) {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8' });
  }
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
  return '';
}

function runSoft(cmd: string, args: string[], cwd: string) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8' });
}

/** Mirror derived audio into a checkout's local Vite `public/assets/audio/` staging tree. */
function stageLocalPublicAudio(sourceRepoDir: string, targetRepoDir: string): void {
  const audioRoot = join(sourceRepoDir, 'content/shared/audio');
  if (!existsSync(audioRoot)) return;
  for (const dirent of readdirSync(audioRoot, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const derived = join(audioRoot, dirent.name, '.derived');
    if (!existsSync(derived)) continue;
    const files = readdirSync(derived).filter((f) => f.endsWith('.opus') || f.endsWith('.m4a'));
    if (!files.length) continue;
    const dest = join(targetRepoDir, 'public/assets/audio', dirent.name, '.derived');
    mkdirSync(dest, { recursive: true });
    for (const f of files) {
      copyFileSync(join(derived, f), join(dest, f));
    }
  }
}

interface OpenPr {
  number: number;
  url: string;
}

function findOpenPr(branch: string, cwd: string): OpenPr | undefined {
  const res = runSoft(
    'gh',
    ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url'],
    cwd,
  );
  if (res.status !== 0 || !res.stdout) return undefined;
  try {
    const list = JSON.parse(res.stdout) as OpenPr[];
    return list[0];
  } catch {
    return undefined;
  }
}

function importAndValidate(opts: PublishOptions, workdir: string, devRepoRoot: string): void {
  const label = opts.chapters.length ? `${opts.era} ${opts.chapters.join(',')}` : opts.era;
  const importArgs = [
    'scripts/narration-bridge.ts',
    'import',
    '--era',
    opts.era,
    '--from',
    opts.from,
    '--wire',
  ];
  for (const ch of opts.chapters) importArgs.push('--chapter', ch);

  console.log(`[publish] importing ${label} from ${opts.from}`);
  run('npx', ['tsx', ...importArgs], workdir);

  stageLocalPublicAudio(workdir, devRepoRoot);

  if (opts.upload) {
    console.log(`[publish] uploading derivatives to S3 & invalidating CloudFront`);
    run('npx', ['tsx', 'scripts/audio-pipeline.ts', '--upload-only'], workdir);
  }

  console.log(`[publish] validating manifests, warning budget, and audio tests`);
  const formatTargets = stagePathsFor(opts.era, workdir);
  run('npx', ['prettier', '--write', ...formatTargets], workdir);
  run('npm', ['run', 'validate:content'], workdir);
  run('npm', ['run', 'warning:budget'], workdir);
  run('npx', ['vitest', 'run', 'scripts/audio.test.ts'], workdir);
}

function publishViaPullRequest(opts: PublishOptions, repoRoot: string): void {
  const branch = branchNameFor(opts.era);
  const worktreePath = join(
    repoRoot,
    '.claude/worktrees',
    `narration-publish-${opts.era}-${process.pid}`,
  );
  const localBranch = `tmp-narration-publish-${process.pid}`;

  console.log(`[publish] fetching origin/main`);
  run('git', ['fetch', 'origin', 'main'], repoRoot);
  const fetchedRemote = runSoft('git', ['fetch', 'origin', branch], repoRoot).status === 0;

  const existingPr = findOpenPr(branch, repoRoot);
  let startRef = 'origin/main';
  let reusedRemoteBranch = false;
  if (existingPr && fetchedRemote) {
    startRef = `origin/${branch}`;
    reusedRemoteBranch = true;
    console.log(`[publish] appending to open PR #${existingPr.number} (${branch})`);
  }

  mkdirSync(join(repoRoot, '.claude/worktrees'), { recursive: true });
  run('git', ['worktree', 'add', '-B', localBranch, worktreePath, startRef], repoRoot);

  try {
    if (reusedRemoteBranch) {
      const rebase = runSoft('git', ['rebase', 'origin/main'], worktreePath);
      if (rebase.status !== 0) {
        console.log(`[publish] rebase onto origin/main conflicted — resetting to origin/main`);
        runSoft('git', ['rebase', '--abort'], worktreePath);
        run('git', ['reset', '--hard', 'origin/main'], worktreePath);
      }
    }

    // Never symlink node_modules into a worktree (AGENTS.md): install cleanly from local cache.
    console.log(`[publish] installing dependencies in isolated worktree`);
    run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund'], worktreePath);

    importAndValidate(opts, worktreePath, repoRoot);

    const stagePaths = stagePathsFor(opts.era, worktreePath);
    run('git', ['add', '--', ...stagePaths], worktreePath);
    const diff = run('git', ['diff', '--cached', '--name-only'], worktreePath, true).trim();
    if (!diff) {
      console.log(`[publish] no manifest changes to commit (S3/CloudFront already up to date).`);
      return;
    }

    const msg = commitMessageFor(opts.era, opts.chapters);
    console.log(`[publish] committing & pushing ${branch}: ${msg}`);
    run('git', ['commit', '-s', '-m', msg], worktreePath);
    run('git', ['push', '--force-with-lease', '-u', 'origin', `HEAD:${branch}`], worktreePath);

    let pr = findOpenPr(branch, worktreePath);
    if (!pr) {
      const title = `content(${opts.era}): ${msg.charAt(0).toLowerCase()}${msg.slice(1)}`;
      const body = [
        `Automated narration publish triggered from Audio Studio (\`${opts.era}\`).`,
        '',
        opts.chapters.length
          ? `- Chapters: \`${opts.chapters.join('`, `')}\``
          : '- All rendered chapters',
        opts.upload
          ? '- Derived `.opus` / `.m4a` assets uploaded to S3 & CloudFront invalidated'
          : '- Upload skipped (`--no-upload`)',
        '- Validated locally (`validate:content`, `warning:budget`, `scripts/audio.test.ts`)',
      ].join('\n');
      const createdUrl = run(
        'gh',
        ['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', body],
        worktreePath,
        true,
      ).trim();
      console.log(`[publish] opened PR: ${createdUrl}`);
      pr = findOpenPr(branch, worktreePath);
    } else {
      console.log(`[publish] updated existing PR #${pr.number}: ${pr.url}`);
    }

    if (pr) {
      const auto = runSoft(
        'gh',
        ['pr', 'merge', String(pr.number), '--auto', '--squash', '--delete-branch'],
        worktreePath,
      );
      if (auto.status === 0) {
        console.log(
          `[publish] auto-merge enabled on PR #${pr.number} — GitHub Actions will merge & deploy to sandtable.davetashner.com once CI passes.`,
        );
      } else {
        const detail = `${auto.stderr ?? ''}\n${auto.stdout ?? ''}`.trim();
        console.warn(`[publish] could not enable auto-merge on PR #${pr.number}: ${detail}`);
      }
    }
  } finally {
    runSoft('git', ['worktree', 'remove', '--force', worktreePath], repoRoot);
    if (existsSync(worktreePath)) rmSync(worktreePath, { recursive: true, force: true });
    runSoft('git', ['branch', '-D', localBranch], repoRoot);
  }
}

export function main(argv: string[] = process.argv.slice(2)): void {
  let opts: PublishOptions;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }

  const repoRoot = resolve(process.cwd());
  if (opts.push) {
    publishViaPullRequest(opts, repoRoot);
  } else {
    importAndValidate(opts, repoRoot, repoRoot);
  }
}

if (process.argv[1] && /narration-publish\.ts$/.test(process.argv[1])) {
  main();
}
