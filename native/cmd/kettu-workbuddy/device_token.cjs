#!/usr/bin/env node
'use strict';
// Prints one real X-Device-Token from an installed official WorkBuddy Turing SDK.
// Adapted from workbuddy2api-hub scripts/device-token/generate.cjs (MIT License,
// Copyright (c) 2026). This file never logs the token; it writes one JSON line.
const fs = require('node:fs');
const path = require('node:path');

const MAX_LEN = 131072;
const CLIENTS = {
  workbuddy: { channel: 109144, product: 'WorkBuddy', version: '5.13.2' },
  cli: { channel: 109137 },
};

function sdkCandidates(sdkPath) {
  const resolved = path.resolve(String(sdkPath || ''));
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (_err) {
    throw new Error('SDK path not found: ' + resolved);
  }
  if (stat.isFile()) return [resolved];
  if (!stat.isDirectory()) throw new Error('SDK path is neither a file nor a directory: ' + resolved);
  const rels = [
    'index.cjs',
    'lib/index.js',
    'native/turing-shield/lib/index.js',
    'build/Release/turing_sdk.node',
    'turing_sdk.node',
    'vendor/turing/win32-x64/turing_sdk.node',
  ];
  const out = [];
  for (const rel of rels) {
    const full = path.join(resolved, rel);
    try {
      if (fs.statSync(full).isFile()) out.push(full);
    } catch (_err) {}
  }
  return out;
}

function loadSdk(sdkPath) {
  const candidates = sdkCandidates(sdkPath);
  if (!candidates.length) throw new Error('No Turing SDK entry under: ' + path.resolve(String(sdkPath)));
  const errors = [];
  for (const candidate of candidates) {
    try {
      return { binding: require(candidate), entry: candidate };
    } catch (err) {
      errors.push(path.basename(candidate) + ': ' + (err && err.message ? err.message : String(err)));
    }
  }
  throw new Error('Failed to load Turing SDK: ' + errors.join(' | '));
}

function validToken(token) {
  const text = String(token || '').trim();
  if (!text || text.length > MAX_LEN) return false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) return false;
  }
  return true;
}

function argValue(argv, name) {
  const index = argv.indexOf('--' + name);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : '';
}

async function main() {
  const argv = process.argv.slice(2);
  const sdkDir = argValue(argv, 'sdk') || process.env.WB_TURING_SDK_DIR || '';
  const client = (argValue(argv, 'client') || process.env.WB_TURING_CLIENT || 'workbuddy').toLowerCase();
  const preset = CLIENTS[client];
  const timeoutMs = Number(argValue(argv, 'timeout-ms')) || 15000;
  if (!preset) throw new Error('unknown --client: ' + client);
  if (!sdkDir) throw new Error('missing --sdk');
  const { binding, entry } = loadSdk(sdkDir);
  if (typeof binding.configure !== 'function' || typeof binding.fetchDeviceToken !== 'function') {
    throw new Error('SDK missing configure / fetchDeviceToken (' + entry + ')');
  }
  if (typeof binding.isSupported === 'function' && !binding.isSupported()) {
    const why = typeof binding.getLoadError === 'function' ? binding.getLoadError() : 'unsupported';
    throw new Error('SDK does not support this platform: ' + why);
  }
  if (preset.product && preset.version) binding.configure(preset.channel, preset.product, preset.version);
  else binding.configure(preset.channel);
  const raw = await binding.fetchDeviceToken({
    usingCachedMessage: true,
    includesOutdatedMessage: false,
    includesDeviceInfo: true,
    timeoutMs: timeoutMs,
  });
  const token = String(raw || '').trim();
  if (!validToken(token)) throw new Error('SDK returned an empty or invalid token');
  process.stdout.write(JSON.stringify({ token: token, bytes: Buffer.byteLength(token), client: client }));
}

main().catch((err) => {
  process.stderr.write(String((err && err.message) || err));
  process.exit(1);
});