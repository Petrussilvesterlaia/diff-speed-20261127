// main.ts — the program the harness runs: read every case from cases.json,
// answer each with solve.js run(), write answers.json.
// The harness names the input and output directories through
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (the docker sandbox mounts them at
// /input and /output); fall back to those paths when the variables are absent.
// Like the house baseline, V8 incremental marking is switched off before
// solve.js is imported.
import { setFlagsFromString } from "node:v8";

setFlagsFromString("--no-incremental-marking");

const { run } = await import("./solve.js");
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const cases = JSON.parse(readFileSync(join(inputDir, "cases.json"), "utf8"));
const answers = new Array(cases.length);
for (let i = 0; i < cases.length; i++) answers[i] = run(cases[i].input);
mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, "answers.json"), JSON.stringify(answers));
