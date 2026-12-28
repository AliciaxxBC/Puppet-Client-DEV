"use strict";

/* Lightweight validator for the Puppet Client AI development infrastructure.
 * Zero dependencies. Run with: node scripts/check-ai-infra.js
 * Checks required skills/docs/workflows, SKILL.md frontmatter, line budgets,
 * markdown links, backticked repo paths, feature-map/control-catalogue drift
 * and current version/build facts against source and dist/manifest.json.
 * It never edits files and never touches the application runtime or dist/.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

const REQUIRED_SKILLS = [
  "architecture",
  "feature-development",
  "performance-engineering",
  "ui-development",
  "bc-compatibility",
  "multiplayer",
  "testing",
  "security",
  "code-auditing",
  "release-management"
];

const REQUIRED_AI_FILES = [
  "AI/CURRENT-STATE.md",
  "AI/ARCHITECTURE.md",
  "AI/FEATURE-MAP.md",
  "AI/DEPENDENCY-MAP.md",
  "AI/CODING-STANDARDS.md",
  "AI/PERFORMANCE-RULES.md",
  "AI/COMPATIBILITY-MATRIX.md",
  "AI/KNOWN-PITFALLS.md",
  "AI/TASK-HANDOFF.md",
  "AI/TOOLING.md",
  "AI/DECISIONS/README.md",
  "AI/workflows/task-investigation.md",
  "AI/workflows/feature-implementation.md",
  "AI/workflows/bug-investigation.md",
  "AI/workflows/swarm-execution.md",
  "AI/workflows/independent-review.md",
  "AI/workflows/release-verification.md"
];

const ROOT_DOC_BUDGETS = {
  "AI/ARCHITECTURE.md": 220,
  "AI/FEATURE-MAP.md": 200,
  "AI/DEPENDENCY-MAP.md": 200,
  "AI/CODING-STANDARDS.md": 200,
  "AI/PERFORMANCE-RULES.md": 200,
  "AI/COMPATIBILITY-MATRIX.md": 200,
  "AI/KNOWN-PITFALLS.md": 220,
  "AI/CURRENT-STATE.md": 90,
  "AI/TASK-HANDOFF.md": 120,
  "AI/TOOLING.md": 140,
  "AI/DECISIONS/README.md": 80
};

const SKILL_LINE_BUDGET = 160;
const WORKFLOW_LINE_BUDGET = 120;
const ADR_LINE_BUDGET = 60;
const AGENTS_LINE_BUDGET = 250;
const AGENTS_MIN_LINES = 60;

const failures = [];
const passes = [];

function pass(message) {
  passes.push(message);
}

function fail(message) {
  failures.push(message);
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, "/");
}

function read(filePath) {
  return fs.readFileSync(path.join(ROOT, filePath), "utf8");
}

function exists(filePath) {
  return fs.existsSync(path.join(ROOT, filePath));
}

function lineCount(text) {
  return text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
}

function stripCodeFences(text) {
  return text.replace(/```[\s\S]*?```/g, block => block.replace(/[^\n]/g, ""));
}

function walkMarkdown(dir) {
  const results = [];
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) return results;
  const stack = [base];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) results.push(full);
    }
  }
  return results.sort();
}

function checkFilePresence() {
  if (!exists("AGENTS.md")) fail("AGENTS.md is missing");
  else pass("AGENTS.md exists");

  for (const file of REQUIRED_AI_FILES) {
    if (!exists(file)) fail(`required AI file missing: ${file}`);
    else if (lineCount(read(file)) < 10) fail(`required AI file is too short: ${file}`);
  }
  if (REQUIRED_AI_FILES.every(exists)) pass(`${REQUIRED_AI_FILES.length} required AI knowledge-base files exist`);

  if (!exists("scripts/check-ai-infra.js")) fail("scripts/check-ai-infra.js is missing");
  else pass("scripts/check-ai-infra.js exists");
}

function parseFrontmatter(text, file) {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    fail(`${file}: missing YAML frontmatter opener`);
    return null;
  }
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) {
    fail(`${file}: YAML frontmatter is not closed`);
    return null;
  }
  const block = normalized.slice(4, end);
  const data = {};
  for (const line of block.split("\n")) {
    if (!line.trim()) continue;
    if (/^\s+/.test(line)) continue; // nested metadata
    const match = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
    if (!match) {
      fail(`${file}: unsupported frontmatter line: ${line}`);
      continue;
    }
    let value = match[2].trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    data[match[1]] = value;
  }
  const body = normalized.slice(end + 4);
  return { data, body };
}

function checkSkills() {
  const skillsDir = path.join(ROOT, ".agents", "skills");
  if (!fs.existsSync(skillsDir)) {
    fail(".agents/skills directory is missing");
    return;
  }
  const dirs = fs.readdirSync(skillsDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  for (const name of REQUIRED_SKILLS) {
    if (!dirs.includes(name)) fail(`required skill missing: .agents/skills/${name}/SKILL.md`);
  }
  const namePattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  for (const name of dirs) {
    const file = `.agents/skills/${name}/SKILL.md`;
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) {
      fail(`${file}: SKILL.md is missing in skill directory`);
      continue;
    }
    if (name.length > 64 || !namePattern.test(name)) {
      fail(`${file}: invalid skill directory name (lowercase alphanumerics and single hyphens, max 64)`);
    }
    const text = fs.readFileSync(full, "utf8");
    const parsed = parseFrontmatter(text, file);
    if (!parsed) continue;
    if (!parsed.data.name) fail(`${file}: frontmatter name is required`);
    else if (parsed.data.name !== name) fail(`${file}: frontmatter name "${parsed.data.name}" must equal directory name "${name}"`);
    if (!parsed.data.description) fail(`${file}: frontmatter description is required`);
    else if (parsed.data.description.length > 1024) fail(`${file}: description exceeds 1024 characters`);
    if (!parsed.body || parsed.body.replace(/\s/g, "").length < 300) fail(`${file}: skill body is too short`);
    const lines = lineCount(text);
    if (lines > SKILL_LINE_BUDGET) fail(`${file}: ${lines} lines exceeds budget ${SKILL_LINE_BUDGET}`);
  }
  const missing = REQUIRED_SKILLS.filter(name => !dirs.includes(name));
  if (!missing.length) pass(`${REQUIRED_SKILLS.length} required skills present and valid`);
}

function checkBudgets() {
  const agentsText = read("AGENTS.md");
  const agentsLines = lineCount(agentsText);
  if (agentsLines < AGENTS_MIN_LINES) fail(`AGENTS.md: ${agentsLines} lines is unexpectedly short`);
  if (agentsLines > AGENTS_LINE_BUDGET) fail(`AGENTS.md: ${agentsLines} lines exceeds budget ${AGENTS_LINE_BUDGET}`);
  else pass(`AGENTS.md line count ${agentsLines} within budget`);

  for (const [file, budget] of Object.entries(ROOT_DOC_BUDGETS)) {
    if (!exists(file)) continue;
    const lines = lineCount(read(file));
    if (lines > budget) fail(`${file}: ${lines} lines exceeds budget ${budget}`);
  }
  const workflowFiles = walkMarkdown("AI/workflows");
  for (const file of workflowFiles) {
    const lines = lineCount(fs.readFileSync(file, "utf8"));
    if (lines > WORKFLOW_LINE_BUDGET) fail(`${rel(file)}: ${lines} lines exceeds workflow budget ${WORKFLOW_LINE_BUDGET}`);
  }
  const decisionFiles = fs.existsSync(path.join(ROOT, "AI/DECISIONS"))
    ? fs.readdirSync(path.join(ROOT, "AI/DECISIONS")).filter(name => /^\d{4}-.*\.md$/.test(name))
    : [];
  for (const name of decisionFiles) {
    const file = `AI/DECISIONS/${name}`;
    const lines = lineCount(read(file));
    if (lines > ADR_LINE_BUDGET) fail(`${file}: ${lines} lines exceeds ADR budget ${ADR_LINE_BUDGET}`);
  }
  pass(`checked line budgets for ${Object.keys(ROOT_DOC_BUDGETS).length} AI docs, ${workflowFiles.length} workflows, ${decisionFiles.length} ADRs`);
}

function checkAgentsContent() {
  const text = read("AGENTS.md");
  for (const skill of REQUIRED_SKILLS) {
    if (!text.includes("`" + skill + "`")) fail(`AGENTS.md does not mention specialist skill: ${skill}`);
  }
  for (const required of [
    "AI/CURRENT-STATE.md",
    "AI/TASK-HANDOFF.md",
    "scripts/check-ai-infra.js",
    "npm test",
    "npm run build:bundles",
    "git diff --exit-code -- dist",
    "NOT TESTED"
  ]) {
    if (!text.includes(required)) fail(`AGENTS.md is missing required reference: ${required}`);
  }
  pass("AGENTS.md references all specialist skills and key commands");

  const handoff = read("AI/TASK-HANDOFF.md").toLowerCase();
  for (const field of [
    "Objective",
    "Status",
    "Files changed",
    "Discoveries",
    "Decisions",
    "Outstanding",
    "Blockers",
    "Next action",
    "Verification",
    "Evidence level"
  ]) {
    if (!handoff.includes(field.toLowerCase())) fail(`AI/TASK-HANDOFF.md checkpoint template is missing field: ${field}`);
  }
  pass("TASK-HANDOFF checkpoint template covers required fields");
}

function markdownFiles() {
  const files = [path.join(ROOT, "AGENTS.md"), ...walkMarkdown("AI")];
  for (const file of walkMarkdown(".agents/skills")) files.push(file);
  return files;
}

function checkLinks() {
  let count = 0;
  for (const full of markdownFiles()) {
    const file = rel(full);
    const text = stripCodeFences(fs.readFileSync(full, "utf8"));
    const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = linkPattern.exec(text))) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/i.test(target)) continue;
      const withoutAnchor = target.split("#")[0];
      if (!withoutAnchor) continue;
      const resolved = path.resolve(path.dirname(full), decodeURIComponent(withoutAnchor));
      count += 1;
      if (!fs.existsSync(resolved)) {
        fail(`${file}: broken markdown link target: ${target}`);
      }
    }
  }
  pass(`checked ${count} relative markdown links`);
}

const PATH_TOKEN_PATTERN = /^(?:\.\/)?(?:(?:Core|UI|Features|Tests|scripts|Documentation|AI|dist|\.agents|\.github)\/[A-Za-z0-9_./-]+|Puppet-Client(?:-DEV)?\.user\.js|package\.json|AGENTS\.md|AI_STATE\.txt|PROGRESS\.md|README\.md|mindmap\.md|puppetlogo\.png|\.gitattributes)$/;

function checkBacktickedPaths() {
  let checked = 0;
  for (const full of markdownFiles()) {
    const file = rel(full);
    const text = stripCodeFences(fs.readFileSync(full, "utf8"));
    const tokenPattern = /`([^`\n]+)`/g;
    let match;
    while ((match = tokenPattern.exec(text))) {
      const raw = match[1].trim();
      if (!raw || /[\s*<>{}|?$]/.test(raw)) continue;
      if (raw.includes("...") || raw.includes("\\")) continue;
      if (/^(node|npm|git)\b/.test(raw)) continue;
      let token = raw.replace(/[.,;:]+$/, "");
      if (!token) continue;
      if (!PATH_TOKEN_PATTERN.test(token)) continue;
      // Supported optional configuration paths that are intentionally absent until needed.
      if (token === ".agents/mcp.json") continue;
      // Root file tokens must have an extension or be known root files.
      if (token.startsWith(".") && !token.startsWith("./")) {
        if (!fs.existsSync(path.join(ROOT, token))) fail(`${file}: missing referenced path: ${token}`);
        checked += 1;
        continue;
      }
      const target = path.join(ROOT, token);
      checked += 1;
      if (!fs.existsSync(target)) {
        fail(`${file}: missing referenced path: ${token}`);
      }
    }
  }
  pass(`checked ${checked} backticked repository paths`);
}

function checkFeatureMapDrift() {
  const cataloguePath = path.join(ROOT, "Core/Control-Catalogue.js");
  const buildConfigPath = path.join(ROOT, "scripts/build-config.js");
  if (!fs.existsSync(cataloguePath) || !fs.existsSync(buildConfigPath)) {
    fail("cannot check feature-map drift: catalogue or build-config missing");
    return;
  }
  const source = fs.readFileSync(cataloguePath, "utf8");
  const sandbox = { window: {}, console: { info() {}, log() {}, warn() {}, error() {} } };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: "Core/Control-Catalogue.js" });
  const catalogue = sandbox.PuppetClientControlCatalogue;
  if (!Array.isArray(catalogue)) {
    fail("could not read Core/Control-Catalogue.js entries");
    return;
  }
  const buildConfig = require(buildConfigPath);
  const controlIds = Object.keys(buildConfig.CONTROL_BUNDLES || {});
  const catalogueIds = catalogue.map(entry => entry.id);
  if (catalogueIds.join(",") !== controlIds.join(",")) {
    fail(`control catalogue ids (${catalogueIds.join(",")}) do not match build-config CONTROL_BUNDLES (${controlIds.join(",")})`);
  }
  const featureMap = read("AI/FEATURE-MAP.md");
  for (const id of catalogueIds) {
    if (!featureMap.includes("`" + id + "`")) fail(`AI/FEATURE-MAP.md is missing control id: ${id}`);
  }
  for (const [id, bundle] of Object.entries(buildConfig.CONTROL_BUNDLES || {})) {
    const sources = buildConfig.BUNDLES[bundle] || [];
    const workspace = sources.find(source => source.startsWith("Features/Controls/"));
    if (!workspace) fail(`control bundle ${bundle} has no Features/Controls workspace source`);
    else if (!featureMap.includes(workspace)) fail(`AI/FEATURE-MAP.md is missing workspace source for ${id}: ${workspace}`);
  }
  const architecture = read("AI/ARCHITECTURE.md");
  for (const bundle of buildConfig.REQUIRED_BUNDLES || []) {
    if (!architecture.includes(bundle)) fail(`AI/ARCHITECTURE.md is missing required bundle path: ${bundle}`);
  }
  passes.push(`feature map covers all ${catalogueIds.length} catalogue controls, workspaces and required bundles`);
}

function checkVersionDrift() {
  const pkg = JSON.parse(read("package.json"));
  const manifest = JSON.parse(read("dist/manifest.json"));
  const loader = read("Puppet-Client-DEV.user.js");
  const loaderVersion = /const LOADER_VERSION\s*=\s*"([^"]+)"/.exec(loader);
  const loaderHeaderVersion = /@version\s+(\d+\.\d+\.\d+)/.exec(loader);
  const storageSchema = /const VERSION\s*=\s*(\d+);/.exec(read("Core/Storage.js"));
  const modSdkVersion = /version:\s*"(\d+\.\d+\.\d+)"/.exec(read("Core/Mod-SDK.js"));
  if (!loaderVersion || !loaderHeaderVersion || !storageSchema || !modSdkVersion) {
    fail("cannot check version drift: could not read a version constant from the loader, Storage or Mod-SDK");
    return;
  }
  if (pkg.version !== manifest.version) {
    fail(`package.json version (${pkg.version}) does not match manifest version (${manifest.version})`);
  }
  if (loaderHeaderVersion[1] !== pkg.version) {
    fail(`userscript @version (${loaderHeaderVersion[1]}) does not match package.json version (${pkg.version})`);
  }
  if (!/^[0-9a-f]{16}$/.test(String(manifest.buildId))) {
    fail("manifest buildId is not 16 hex characters");
  }
  const testScript = String(pkg.scripts && pkg.scripts.test || "");
  const listedTests = [...new Set(testScript.match(/Tests\/[A-Za-z0-9_.-]+\.test\.js/g) || [])].sort();
  const diskTests = fs.readdirSync(path.join(ROOT, "Tests"))
    .filter(name => name.endsWith(".test.js"))
    .map(name => "Tests/" + name)
    .sort();
  if (listedTests.join(",") !== diskTests.join(",")) {
    fail("package.json scripts.test does not match the Tests/*.test.js files on disk");
  }
  const current = read("AI/CURRENT-STATE.md");
  const requiredFacts = [
    ["app version", pkg.version],
    ["DEV loader version", loaderVersion[1]],
    ["minLoaderVersion", manifest.minLoaderVersion],
    ["runtime contract", String(manifest.runtimeContract)],
    ["protocol version", manifest.protocolVersion],
    ["storage schema", storageSchema[1]],
    ["build ID", manifest.buildId],
    ["Mod SDK identity", modSdkVersion[1]],
    ["bundle count", `${manifest.bundles.length} bundles`],
    ["test file count", `${listedTests.length} test files`]
  ];
  for (const [label, value] of requiredFacts) {
    if (!current.includes(String(value))) {
      fail(`AI/CURRENT-STATE.md is missing current ${label}: ${value}`);
    }
  }
  const duplicatedTokens = [
    ["app version", pkg.version],
    ["DEV loader version", loaderVersion[1]],
    ["minLoaderVersion", manifest.minLoaderVersion],
    ["build ID", manifest.buildId]
  ].filter(([, value]) => typeof value === "string" && value.length >= 3);
  for (const full of markdownFiles()) {
    const file = rel(full);
    if (file === "AI/CURRENT-STATE.md" || file.startsWith("AI/DECISIONS/")) continue;
    const text = fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n");
    for (const [label, token] of duplicatedTokens) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(`(?<![0-9A-Za-z.])${escaped}(?![0-9A-Za-z.])`);
      if (pattern.test(text)) {
        fail(`${file}: hardcodes current ${label} (${token}); keep live values in AI/CURRENT-STATE.md or point to it`);
      }
    }
  }
  pass("version/build facts match source and manifest; live values appear only in AI/CURRENT-STATE.md (ADRs are dated records)");
}

function main() {
  checkFilePresence();
  checkSkills();
  checkBudgets();
  checkAgentsContent();
  checkLinks();
  checkBacktickedPaths();
  checkFeatureMapDrift();
  checkVersionDrift();

  const verbose = process.argv.includes("--verbose");
  if (verbose) {
    for (const line of passes) console.log("PASS " + line);
  }
  for (const line of failures) console.log("FAIL " + line);
  const summary = `${passes.length} checks passed, ${failures.length} failed`;
  if (failures.length) {
    console.error(`AI infrastructure check: ${summary}`);
    process.exit(1);
  }
  console.log(`AI infrastructure check: ${summary}`);
}

main();
