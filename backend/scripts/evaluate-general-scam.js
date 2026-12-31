#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { classifyMessage, VERDICTS } = require('../src/utils/scamMessageRules');

const VALID_VERDICTS = new Set(Object.values(VERDICTS));
const FLAGGED = new Set([VERDICTS.HIGH_RISK, VERDICTS.SUSPICIOUS]);

const parseArgs = (args) => {
  let file = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--file') {
      file = args[i + 1];
      i += 1;
    } else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Usage: node scripts/evaluate-general-scam.js --file eval/synthetic-dev.jsonl');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${args[i]}`);
    }
  }
  if (!file) throw new Error('Missing required --file argument');
  return { file };
};

const loadRows = (file) => {
  const rows = [];
  const ids = new Set();
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    let row;
    try { row = JSON.parse(line); } catch { throw new Error(`Invalid JSON on line ${index + 1}`); }
    for (const field of ['id', 'text', 'expectedVerdict', 'source', 'split']) {
      if (typeof row[field] !== 'string' || !row[field].trim()) {
        throw new Error(`Line ${index + 1}: '${field}' must be a non-empty string`);
      }
    }
    if (!VALID_VERDICTS.has(row.expectedVerdict)) throw new Error(`Line ${index + 1}: invalid expectedVerdict`);
    if (row.source !== 'synthetic' || row.split !== 'dev') {
      throw new Error('This offline evaluator accepts synthetic dev rows only. It never reads real or held-out test messages.');
    }
    if (ids.has(row.id)) throw new Error(`Line ${index + 1}: duplicate id '${row.id}'`);
    ids.add(row.id);
    rows.push(row);
  });
  if (!rows.length) throw new Error('Dataset contains no messages');
  return rows;
};

const pct = (n, d) => d ? `${(n * 100 / d).toFixed(2)}% (${n}/${d})` : 'n/a (0 cases)';

const main = () => {
  const options = parseArgs(process.argv.slice(2));
  const file = path.resolve(process.cwd(), options.file);
  if (!fs.existsSync(file)) throw new Error(`Dataset file not found: ${file}`);
  const rows = loadRows(file);
  const results = rows.map((row) => ({ row, result: classifyMessage(row.text) }));
  const scamRows = results.filter(({ row }) => FLAGGED.has(row.expectedVerdict));
  const genuineRows = results.filter(({ row }) => row.expectedVerdict === VERDICTS.NO_WARNING_SIGNS);
  const detected = scamRows.filter(({ result }) => FLAGGED.has(result.verdict)).length;
  const falseAlarms = genuineRows.filter(({ result }) => FLAGGED.has(result.verdict)).length;
  const unknown = results.filter(({ result }) => result.verdict === VERDICTS.UNKNOWN).length;
  const exact = results.filter(({ row, result }) => row.expectedVerdict === result.verdict).length;

  console.log(`Dataset: ${path.relative(process.cwd(), file)}`);
  console.log(`Messages evaluated: ${results.length}`);
  console.log('Detector: Phase 3 deterministic general-message rules (Gemini disabled)');
  console.log(`Scam recall: ${pct(detected, scamRows.length)}`);
  console.log(`False-alarm rate on genuine messages: ${pct(falseAlarms, genuineRows.length)}`);
  console.log(`Share marked UNKNOWN: ${pct(unknown, results.length)}`);
  console.log(`Exact verdict agreement: ${pct(exact, results.length)}`);

  const misses = scamRows.filter(({ result }) => !FLAGGED.has(result.verdict));
  if (misses.length) {
    console.log('\nMissed scam examples (IDs only):');
    misses.forEach(({ row, result }) => console.log(`- ${row.id}: expected=${row.expectedVerdict}, predicted=${result.verdict}`));
  }
  const falsePositives = genuineRows.filter(({ result }) => FLAGGED.has(result.verdict));
  if (falsePositives.length) {
    console.log('\nFalse alarms on genuine examples (IDs only):');
    falsePositives.forEach(({ row, result }) => console.log(`- ${row.id}: expected=${row.expectedVerdict}, predicted=${result.verdict}`));
  }
};

try { main(); } catch (error) {
  console.error(`Evaluation failed: ${error.message}`);
  process.exitCode = 1;
}
