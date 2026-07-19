import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const threshold = 95;
const targets = [
  "src/cv-agent/cv-agent.controller.ts",
  "src/cv-agent/cv-agent-provider.service.ts",
  "src/cv-agent/cv-agent-generator.service.ts",
  "src/cv-agent/cv-agent-renderer.service.ts",
  "src/cv-agent/cv-agent-latex.service.ts",
  "src/cv-agent/cv-agent.service.ts"
];

function findCoverageFinal(directory) {
  if (!existsSync(directory)) return null;
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      const nested = findCoverageFinal(path);
      if (nested) return nested;
    } else if (entry === "coverage-final.json") {
      return path;
    }
  }
  return null;
}

function percent(covered, total) {
  return total === 0 ? 100 : (covered / total) * 100;
}

function metrics(data) {
  const statementHits = Object.values(data.s);
  const functionHits = Object.values(data.f);
  const branchHits = Object.values(data.b).flat();
  const lineHits = new Map();

  for (const [statementId, location] of Object.entries(data.statementMap)) {
    const line = location.start.line;
    lineHits.set(line, (lineHits.get(line) || 0) + data.s[statementId]);
  }

  return {
    lines: percent([...lineHits.values()].filter((hits) => hits > 0).length, lineHits.size),
    functions: percent(functionHits.filter((hits) => hits > 0).length, functionHits.length),
    branches: percent(branchHits.filter((hits) => hits > 0).length, branchHits.length),
    statements: percent(statementHits.filter((hits) => hits > 0).length, statementHits.length)
  };
}

const coveragePath = findCoverageFinal(resolve("coverage"));
if (!coveragePath) {
  console.error("CV agent API coverage report not found.");
  process.exit(1);
}

const report = JSON.parse(readFileSync(coveragePath, "utf8"));
let failed = false;

for (const target of targets) {
  const normalizedTarget = target.replaceAll("\\", "/");
  const entry = Object.entries(report).find(([path]) => path.replaceAll("\\", "/").endsWith(normalizedTarget));
  if (!entry) {
    console.error(`${target}: absent from coverage report`);
    failed = true;
    continue;
  }

  const result = metrics(entry[1]);
  console.log(
    `${target}: ${Object.entries(result)
      .map(([name, value]) => `${name}=${value.toFixed(2)}%`)
      .join(" ")}`
  );

  for (const [name, value] of Object.entries(result)) {
    if (value < threshold) {
      console.error(`${target}: ${name} coverage ${value.toFixed(2)}% is below ${threshold}%`);
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log(`CV agent API coverage gate passed: every metric is at least ${threshold}%.`);
