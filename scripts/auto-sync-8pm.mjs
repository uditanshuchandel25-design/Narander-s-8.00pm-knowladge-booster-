/**
 * BM INTEL — Automated Daily 8:00 PM IST Sync & Cloud Publisher
 * Runs silently via Windows Task Scheduler at 8:00 PM IST (+ 8:30 PM safety net + catch-up on wake).
 * Syncs cloud archives, fetches live 24h RBI/IRDAI/Banking feeds + fresh Approvals drafts,
 * updates local PC data, and pushes directly to GitHub Pages (instant ~30s deploy,
 * bypassing GitHub Actions' multi-hour free cron queue delays).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { runIntelFetch } from "./fetch-intel.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_DIR = path.resolve(__dirname, "..");
const LOCAL_DATA_DIR = path.join(WORKSPACE_DIR, "public", "data");
const LOG_DIR = path.join(WORKSPACE_DIR, "logs");
const LOG_FILE = path.join(LOG_DIR, "auto-sync.log");

const GIT_REPO_DIR =
  process.env.BM_GIT_REPO_DIR ||
  "C:\\Users\\udita\\Downloads\\Narander's Personal Knowledge 8.00pm Mark";
const GIT_DATA_DIR = path.join(GIT_REPO_DIR, "public", "data");

const GIT_BIN = fs.existsSync("C:\\Program Files\\Git\\cmd\\git.exe")
  ? "C:\\Program Files\\Git\\cmd\\git.exe"
  : "git";

function getIstNowParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
    stamp: `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second} IST`,
  };
}

function appendLog(msg) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const line = `[${getIstNowParts().stamp}] ${msg}`;
  console.log(line);
  let lines = [];
  if (fs.existsSync(LOG_FILE)) {
    lines = fs.readFileSync(LOG_FILE, "utf8").split(/\r?\n/).filter(Boolean);
  }
  lines.push(line);
  if (lines.length > 250) lines = lines.slice(-250);
  fs.writeFileSync(LOG_FILE, lines.join("\n") + "\n", "utf8");
}

function runGit(args, cwd = GIT_REPO_DIR) {
  return execFileSync(GIT_BIN, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

function copyDirFiles(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiles(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function alreadySyncedPostEveningToday() {
  const latestPath = path.join(LOCAL_DATA_DIR, "latest.json");
  if (!fs.existsSync(latestPath)) return false;
  try {
    const latest = JSON.parse(fs.readFileSync(latestPath, "utf8"));
    if (!latest.generatedAtUtc) return false;
    const nowIst = getIstNowParts(new Date());
    const genIst = getIstNowParts(new Date(latest.generatedAtUtc));
    const genMinutes = genIst.hour * 60 + genIst.minute;
    // Skip duplicate run only if an evening (19:50+ IST) edition was already built today
    return genIst.dateKey === nowIst.dateKey && genMinutes >= 19 * 60 + 50;
  } catch {
    return false;
  }
}

async function main() {
  const force = process.argv.includes("--force");
  const hasGitRepo = fs.existsSync(path.join(GIT_REPO_DIR, ".git"));

  appendLog(`Starting BM INTEL auto-sync (force=${force}, gitRepo=${hasGitRepo})`);

  // 1. Pull latest cloud archives first so we never drop cloud-published editions
  if (hasGitRepo) {
    try {
      const pullOut = runGit(["pull", "--rebase", "--autostash", "origin", "main"]);
      appendLog(`Git pull ok: ${pullOut.split(/\r?\n/)[0] || "up to date"}`);
      copyDirFiles(path.join(GIT_DATA_DIR, "editions"), path.join(LOCAL_DATA_DIR, "editions"));
      // Absorb fresher cloud latest.json/index.json/audit-log.json into local PC if cloud is ahead
      try {
        const cloudLatestPath = path.join(GIT_DATA_DIR, "latest.json");
        const localLatestPath = path.join(LOCAL_DATA_DIR, "latest.json");
        if (fs.existsSync(cloudLatestPath)) {
          const cloudUtc = Date.parse(JSON.parse(fs.readFileSync(cloudLatestPath, "utf8")).generatedAtUtc || 0) || 0;
          const localUtc = fs.existsSync(localLatestPath)
            ? Date.parse(JSON.parse(fs.readFileSync(localLatestPath, "utf8")).generatedAtUtc || 0) || 0
            : 0;
          if (cloudUtc > localUtc) {
            for (const f of ["latest.json", "index.json", "audit-log.json"]) {
              const src = path.join(GIT_DATA_DIR, f);
              if (fs.existsSync(src)) fs.copyFileSync(src, path.join(LOCAL_DATA_DIR, f));
            }
            appendLog("Synced fresher cloud edition into local workspace.");
          }
        }
      } catch {
        // Non-fatal; fetch-intel will refresh cleanly below
      }
    } catch (err) {
      appendLog(`Git pull warning (continuing with local fetch): ${err.message}`);
    }
  }

  // 2. Avoid redundant second push at 8:30 PM if 8:00 PM already published today's evening brief
  if (!force && alreadySyncedPostEveningToday()) {
    appendLog("Post-7:50 PM IST edition already published today. Skipping redundant fetch.");
    return;
  }

  // 3. Fetch live last-24h BFSI & Insurance feeds + fresh Approvals drafts
  const edition = await runIntelFetch();
  appendLog(
    `Fetched ${edition.editionDate} (${edition.editionLabel}) | ${edition.stats.feedsOnline}/${edition.stats.feedsTotal} feeds | ${edition.stats.totalItems} items | ${(edition.pendingDrafts || []).length} drafts`
  );

  // 4. Sync updated data into Git repo and push to trigger instant GitHub Pages deploy
  if (hasGitRepo) {
    copyDirFiles(LOCAL_DATA_DIR, GIT_DATA_DIR);
    runGit(["add", "public/data/"]);
    let hasChanges = true;
    try {
      runGit(["diff", "--cached", "--quiet"]);
      hasChanges = false;
    } catch {
      hasChanges = true;
    }

    if (!hasChanges) {
      appendLog("No data diff to push to GitHub.");
      return;
    }

    const msg = `Auto-publish 8:00 PM IST banking intelligence & approvals (${edition.editionDate})`;
    runGit(["commit", "-m", msg]);
    let pushErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        runGit(["pull", "--rebase", "origin", "main"]);
        runGit(["push", "origin", "main"]);
        pushErr = null;
        break;
      } catch (err) {
        pushErr = err;
        appendLog(`Git push attempt ${attempt} failed: ${err.message}`);
        if (attempt < 2) await new Promise((r) => setTimeout(r, 5000));
      }
    }
    if (pushErr) throw pushErr;
    const sha = runGit(["rev-parse", "--short", "HEAD"]);
    appendLog(`Pushed ${edition.editionDate} (${sha}) to GitHub origin/main (instant GitHub Pages deploy triggered).`);
  }
}

main().catch((err) => {
  appendLog(`ERROR: ${err.stack || err.message}`);
  process.exitCode = 1;
});
