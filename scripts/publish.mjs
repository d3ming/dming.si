import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Publishing stays a deliberate command; no install, check, or commit triggers it.
const root = fileURLToPath(new URL("../", import.meta.url));
const git = (/** @type {string[]} */ args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/** @param {string} revision */
function requireCleanRevision(revision) {
  if (
    git(["rev-parse", "HEAD"]) !== revision ||
    git(["status", "--porcelain", "--untracked-files=normal"])
  ) {
    throw new Error(
      "Publishing requires a clean checkout at the checked commit.",
    );
  }
}

let staging;
try {
  const project = JSON.parse(
    await readFile(join(root, ".vercel/project.json"), "utf8"),
  );
  if (
    typeof project.projectId !== "string" ||
    !project.projectId ||
    typeof project.orgId !== "string" ||
    !project.orgId ||
    project.projectName !== "dming-si"
  ) {
    throw new Error(
      "The linked Vercel project must be named dming-si. See docs/publishing.md.",
    );
  }
  const revision = git(["rev-parse", "HEAD"]);
  requireCleanRevision(revision);
  execFileSync("npm", ["run", "check"], { cwd: root, stdio: "inherit" });
  requireCleanRevision(revision);

  staging = await mkdtemp(join(tmpdir(), "dming-si-release-"));
  const archive = join(staging, "source.tar");
  const source = join(staging, "source");
  await mkdir(source);
  git(["archive", "--format=tar", "--output", archive, revision]);
  execFileSync("tar", ["-xf", archive, "-C", source]);
  await mkdir(join(source, ".vercel"));
  const { projectId, orgId, projectName } = project;
  await writeFile(
    join(source, ".vercel", "project.json"),
    JSON.stringify({ projectId, orgId, projectName }),
    { mode: 0o600 },
  );
  execFileSync("vercel", ["--prod", "--yes"], {
    cwd: source,
    stdio: "inherit",
  });
} catch (error) {
  console.error(
    "Publish stopped:",
    error instanceof Error ? error.message : error,
  );
  console.error(
    "Hosting setup and approval are required. See docs/publishing.md.",
  );
  process.exitCode = 1;
} finally {
  if (staging) await rm(staging, { recursive: true, force: true });
}
