#!/usr/bin/env node
import assert from 'assert/strict';
import { buildSourceRuntimePrompt } from '../chat/source-runtime-prompts.mjs';

const shortcutPrompt = buildSourceRuntimePrompt({ sourceId: 'shortcut' });
assert.match(shortcutPrompt, /Siri\/Shortcuts connector/, 'shortcut source id should map to the Siri/Shortcuts runtime prompt');
assert.match(shortcutPrompt, /speech-friendly answer/, 'shortcut runtime prompt should bias toward concise spoken replies');

const voicePrompt = buildSourceRuntimePrompt({ sourceId: 'voice' });
assert.doesNotMatch(voicePrompt, /Siri\/Shortcuts connector/, 'voice source id should keep the existing voice prompt');
for (const sourceId of ['voice', 'shortcut', 'email', 'observer', 'github']) {
  const prompt = buildSourceRuntimePrompt({ sourceId });
  assert.match(prompt, /\bRagent\b/);
  assert.doesNotMatch(prompt, /\bAgentoC\b|user's own machine/i);
}

for (const sourceId of ['wechat', 'weixin', 'feishu', 'lark']) {
  assert.equal(buildSourceRuntimePrompt({ sourceId }), '', `${sourceId} no longer activates a connector prompt`);
}

console.log('test-source-runtime-prompts: ok');
