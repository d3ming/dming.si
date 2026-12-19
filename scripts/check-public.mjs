import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const git = (/** @type {string[]} */ args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });
const problems = [];
const privatePath =
  /(?:^|\/)(?:\.env(?:\..*)?|\.codex|\.claude|\.hermes|\.vercel|\.astro|\.tmp|node_modules|dist|test-results|playwright-report|private|drafts|id_rsa|id_ed25519)(?:\/|$)|\.(?:pem|key|p12|pfx|bundle)$/i;
const machinePath = /\/(?:Users|home)\/[^\s/]+\//;

const checkedPaths = new Set();
const checkedBlobs = new Set();
const regularFile = /^(100644|100755)$/;

/** @param {string} records @param {boolean} staged */
function checkEntries(records, staged) {
  for (const entry of records.split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const [mode, typeOrId, idOrStage] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    const id = staged ? typeOrId : idOrStage;
    if (
      tab === -1 ||
      !mode ||
      !id ||
      !regularFile.test(mode) ||
      (staged && idOrStage !== "0")
    ) {
      problems.push("Tracked entry is not a resolved regular file");
      continue;
    }
    if (!checkedPaths.has(path)) {
      checkedPaths.add(path);
      if (privatePath.test(path))
        problems.push("A private or generated path is tracked");
    }
    if (!checkedBlobs.has(id)) {
      checkedBlobs.add(id);
      const text = git(["cat-file", "blob", id]);
      if (!text.includes("\0") && machinePath.test(text)) {
        problems.push(`${path}: contains a machine-specific home path`);
      }
    }
  }
}

checkEntries(git(["ls-files", "--stage", "-z"]), true);
const trees = new Set(git(["log", "HEAD", "--format=%T"]).trim().split("\n"));
for (const tree of trees)
  checkEntries(git(["ls-tree", "-r", "-z", tree]), false);

const eventBase = process.env.PUBLIC_CHECK_BASE;
const outgoingHead = git([
  "rev-parse",
  "--verify",
  `${process.env.PUBLIC_CHECK_HEAD || "HEAD"}^{commit}`,
]).trim();
const base =
  eventBase && !/^0+$/.test(eventBase)
    ? git(["rev-parse", "--verify", `${eventBase}^{commit}`]).trim()
    : git(["merge-base", outgoingHead, "origin/main"]).trim();
const emails = git(["log", `${base}..${outgoingHead}`, "--format=%ae%n%ce"])
  .trim()
  .split("\n")
  .filter(Boolean);
if (
  emails.some((email) => !/^[^@\s]+@users\.noreply\.github\.com$/.test(email))
) {
  problems.push(
    "An outgoing commit has an email outside GitHub's no-reply domain",
  );
}

if (problems.length) {
  // Report locations, never matching private values.
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Public-content checks passed for ${checkedPaths.size} paths, ${checkedBlobs.size} blobs and commit identities.`,
  );
}
