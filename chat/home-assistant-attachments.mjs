import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { getFileAsset, localizeFileAsset } from './file-assets.mjs';
import { error } from './responsibility-store.mjs';

// The home harness has no filesystem tools. Keep the uploaded original in
// the asset store and supply only verified content via the native input.
const MiB = 1024 * 1024;
const invalid = () => error('Invalid assistant attachment', 400, 'ASSISTANT_ATTACHMENT_INVALID');
const unavailable = () => error('Attachment is unavailable in this conversation', 409, 'ASSISTANT_ATTACHMENT_UNAVAILABLE');

export function homeAttachmentRefs(input) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > 8) throw invalid();
  return input.map(item => {
    if (typeof item?.assetId !== 'string' || !/^fasset_[a-f0-9]{24}$/.test(item.assetId)) throw invalid();
    return { assetId: item.assetId, ...(item.renderAs === 'file' ? { renderAs: 'file' } : {}) };
  });
}

function mediaType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  const head = bytes.toString('latin1', 0, 12);
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  return '';
}

function fileText(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return /[\x00-\x08\x0e-\x1f]/.test(text) ? null : text;
  } catch { return null; }
}

async function verifiedBytes(asset) {
  const file = await open(await localizeFileAsset(asset), 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== asset.sizeBytes) throw unavailable();
    const bytes = await file.readFile();
    if (bytes.length !== asset.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
      throw unavailable();
    }
    return bytes;
  } finally { await file.close(); }
}

export async function prepareHomeAttachments(sessionId, refs, tool) {
  const attachments = [], files = [], media = [];
  let textBudget = 64_000, mediaBudget = 16 * MiB;
  for (const ref of refs) {
    const asset = await getFileAsset(ref.assetId);
    if (!asset || asset.id !== ref.assetId || asset.sessionId !== sessionId ||
        asset.status !== 'ready' || asset.createdBy !== 'owner' || asset.uploadRequest?.principalScope !== 'owner') {
      throw unavailable();
    }
    const { originalName, mimeType, sizeBytes } = asset;
    attachments.push({ ...ref, originalName, mimeType, sizeBytes });
    const file = { name: originalName, sizeBytes };
    files.push(file);
    // Opaque or very large files remain downloadable without forwarding
    // arbitrary bytes to a text model or pretending it has read them.
    file.available = 'metadata only';
    if (!sizeBytes || sizeBytes > 16 * MiB) continue;
    const bytes = await verifiedBytes(asset).catch(() => { throw unavailable(); });
    const type = mediaType(bytes);
    if (type) {
      if (sizeBytes > mediaBudget || (type === 'application/pdf' && tool !== 'claude')) continue;
      mediaBudget -= sizeBytes;
      file.available = type === 'application/pdf' ? 'document' : 'image';
      file.mediaIndex = media.length + 1;
      media.push({ type, data: bytes.toString('base64') });
    } else if (textBudget) {
      const content = fileText(bytes);
      if (content === null) continue;
      file.available = content.length > textBudget ? 'text excerpt' : 'text';
      file.text = content.slice(0, textBudget);
      textBudget -= file.text.length;
    }
  }
  return { attachments, files, media };
}
