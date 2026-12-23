import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { store, JournalEvidence, nextId, nowIso } from '../store.js';
import { JOURNAL_EVIDENCE_DIR } from '../db.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.txt', '.csv']);

export function uploadJournalEvidence(input: {
  filename: string;
  base64: string;
  uploadedBy: number;
}): Omit<JournalEvidence, 'storage_key'> {
  const rawName = path.basename(String(input.filename || '').trim());
  const extension = path.extname(rawName).toLowerCase();
  if (!rawName || !ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error('Evidence must be a PDF, PNG, JPEG, TXT, or CSV file.');
  }
  const encoded = String(input.base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!encoded || encoded.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new Error('Evidence file is empty or exceeds the 5 MB limit.');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES ||
    bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    throw new Error('Evidence file is invalid or exceeds the 5 MB limit.');
  }

  const mimeType = validateFileContent(extension, bytes);
  const safeFilename = rawName.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 140);
  const storageKey = `${crypto.randomUUID()}${extension}`;
  fs.mkdirSync(JOURNAL_EVIDENCE_DIR, { recursive: true });
  const filePath = path.join(JOURNAL_EVIDENCE_DIR, storageKey);
  fs.writeFileSync(filePath, bytes, { flag: 'wx', mode: 0o600 });

  const evidence: JournalEvidence = {
    id: nextId('journal_evidence'),
    storage_key: storageKey,
    filename: safeFilename,
    mime_type: mimeType,
    size_bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    uploaded_by: input.uploadedBy,
    uploaded_at: nowIso(),
    journal_entry_id: null,
    approval_request_id: null,
  };
  store.journal_evidence.push(evidence);
  const { storage_key: _storageKey, ...publicEvidence } = evidence;
  return publicEvidence;
}

function validateFileContent(extension: string, bytes: Buffer): string {
  if (extension === '.pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (extension === '.png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if ((extension === '.jpg' || extension === '.jpeg') && bytes.length >= 3 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (extension === '.txt' || extension === '.csv') {
    if (bytes.includes(0)) throw new Error('Evidence text file contains invalid binary content.');
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return extension === '.csv' ? 'text/csv' : 'text/plain';
  }
  throw new Error('Evidence file content does not match its supported file type.');
}

export function getJournalEvidenceFile(id: number) {
  const evidence = store.journal_evidence.find((item) => item.id === id);
  if (!evidence || !/^[0-9a-f-]{36}\.(pdf|png|jpg|jpeg|txt|csv)$/i.test(evidence.storage_key)) {
    throw new Error('Evidence file not found.');
  }
  const resolvedPath = path.resolve(JOURNAL_EVIDENCE_DIR, evidence.storage_key);
  if (!resolvedPath.startsWith(`${path.resolve(JOURNAL_EVIDENCE_DIR)}${path.sep}`)) {
    throw new Error('Evidence file path is invalid.');
  }
  return { evidence, path: resolvedPath };
}

export function deleteUnlinkedJournalEvidence(id: number, userId: number) {
  const evidence = store.journal_evidence.find((item) => item.id === id);
  if (!evidence) throw new Error('Evidence file not found.');
  if (evidence.uploaded_by !== userId) throw new Error('You can only remove evidence you uploaded.');
  if (evidence.journal_entry_id !== null || evidence.approval_request_id !== null) {
    throw new Error('Evidence attached to an approval or posted journal cannot be removed.');
  }
  const { path: filePath } = getJournalEvidenceFile(id);
  fs.unlinkSync(filePath);
  store.journal_evidence = store.journal_evidence.filter((item) => item.id !== id);
}
