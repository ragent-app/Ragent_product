// An OpenAI-compatible /models endpoint can list several endpoints' inventories
// together. Exclude known non-chat families, without an allowlist that would
// hide a gateway's custom text models. Both host and remote accept scoped IDs.
const NON_CHAT_MODEL = /^(?:tts-1|whisper-1|dall-e-[23]|sora-2|text-embedding|(?:omni|text)-moderation|gpt-(?:image|realtime|audio|live|transcribe)|gpt-4o(?:-mini)?-(?:audio|realtime|transcribe|tts))(?:-|$)/i;

export function isCodexTextModel(id) {
  const name = String(id || '').trim().replace(/@[\w.-]+$/, '').replace(/^openai\//i, '');
  return Boolean(name) && !NON_CHAT_MODEL.test(name);
}
