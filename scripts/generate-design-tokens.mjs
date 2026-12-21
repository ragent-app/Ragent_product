#!/usr/bin/env node
// Generates Web CSS custom properties and Android Compose design tokens from shared/chat-tokens.json.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = resolve(rootDir, 'shared/chat-tokens.json');
const cssOutPath = resolve(rootDir, 'static/web-remote/chat-tokens.generated.css');
const ktOutPath = resolve(
  rootDir,
  'android/core/designsystem/src/main/java/com/andysagent/ragent/core/designsystem/ChatDesignTokens.kt',
);

function normalizeLf(value) {
  return String(value || '').replace(/\r\n/g, '\n');
}

export function renderWebCssTokens(tokens) {
  const bubble = tokens.userBubble;
  const header = tokens.statusHeader;
  const edge = tokens.edgeFade;
  return [
    '/* AUTO-GENERATED FROM shared/chat-tokens.json — DO NOT EDIT MANUALLY. */',
    ':root {',
    `  --ragent-bubble-outer-corner: ${bubble.outerCorner}px;`,
    `  --ragent-bubble-inner-corner: ${bubble.innerCorner}px;`,
    `  --ragent-bubble-pad-x: ${bubble.horizontalPadding}px;`,
    `  --ragent-bubble-pad-y: ${bubble.verticalPadding}px;`,
    `  --ragent-bubble-min-height: ${bubble.minHeight}px;`,
    `  --ragent-bubble-group-gap: ${bubble.groupGap}px;`,
    `  --ragent-bubble-max-width-pct: ${bubble.maxWidthPercent}%;`,
    `  --ragent-bubble-max-width-px: ${bubble.maxWidthPx}px;`,
    `  --ragent-status-header-min-height: ${header.minHeight}px;`,
    `  --ragent-status-header-gap: ${header.gap}px;`,
    `  --ragent-status-chevron-size: ${header.chevronSize}px;`,
    `  --ragent-status-dot-size: ${header.dotSize}px;`,
    `  --ragent-status-fade-ms: ${header.fadeDurationMs}ms;`,
    `  --ragent-edge-fade-top: ${edge.topHeight}px;`,
    `  --ragent-edge-fade-bottom-min: ${edge.bottomMinHeight}px;`,
    '}',
    '',
  ].join('\n');
}

export function renderAndroidKotlinTokens(tokens) {
  const bubble = tokens.userBubble;
  const header = tokens.statusHeader;
  const edge = tokens.edgeFade;
  const maxWidthFraction = (Number(bubble.maxWidthPercent) / 100).toFixed(2);
  return [
    '// AUTO-GENERATED FROM shared/chat-tokens.json — DO NOT EDIT MANUALLY.',
    'package com.andysagent.ragent.core.designsystem',
    '',
    'import androidx.compose.ui.unit.dp',
    '',
    'object ChatDesignTokens {',
    `    val UserBubbleOuterCorner = ${bubble.outerCorner}.dp`,
    `    val UserBubbleInnerCorner = ${bubble.innerCorner}.dp`,
    `    val UserBubbleHorizontalPadding = ${bubble.horizontalPadding}.dp`,
    `    val UserBubbleVerticalPadding = ${bubble.verticalPadding}.dp`,
    `    val UserBubbleMinHeight = ${bubble.minHeight}.dp`,
    `    val UserBubbleGroupGap = ${bubble.groupGap}.dp`,
    `    const val UserBubbleMaxWidthFraction = ${maxWidthFraction}f`,
    `    val UserBubbleMaxWidth = ${bubble.maxWidthPx}.dp`,
    `    val StatusHeaderMinHeight = ${header.minHeight}.dp`,
    `    val StatusHeaderGap = ${header.gap}.dp`,
    `    val StatusHeaderChevronSize = ${header.chevronSize}.dp`,
    `    val StatusHeaderDotSize = ${header.dotSize}.dp`,
    `    const val StatusHeaderFadeDurationMs = ${header.fadeDurationMs}`,
    `    val EdgeFadeTopHeight = ${edge.topHeight}.dp`,
    `    val EdgeFadeBottomMinHeight = ${edge.bottomMinHeight}.dp`,
    '}',
    '',
  ].join('\n');
}

export function runGenerator({ check = false } = {}) {
  const tokens = JSON.parse(readFileSync(sourcePath, 'utf8'));
  const outputs = [
    { path: cssOutPath, content: renderWebCssTokens(tokens) },
    { path: ktOutPath, content: renderAndroidKotlinTokens(tokens) },
  ];
  const stale = [];
  for (const target of outputs) {
    if (check) {
      let current = '';
      try {
        current = normalizeLf(readFileSync(target.path, 'utf8'));
      } catch {
        current = '';
      }
      if (current !== normalizeLf(target.content)) {
        stale.push(target.path);
      }
    } else {
      mkdirSync(dirname(target.path), { recursive: true });
      writeFileSync(target.path, target.content, 'utf8');
    }
  }
  return { stale, outputs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes('--check');
  const { stale, outputs } = runGenerator({ check: checkOnly });
  if (checkOnly) {
    if (stale.length > 0) {
      console.error(`Design token outputs are out of date:\n${stale.map((p) => ` - ${p}`).join('\n')}`);
      process.exit(1);
    }
    console.log('Design token outputs match shared/chat-tokens.json.');
  } else {
    console.log(`Generated ${outputs.length} design token files from shared/chat-tokens.json.`);
  }
}
