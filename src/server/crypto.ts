import crypto from 'node:crypto';

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function deriveKey(raw: string): Buffer {
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function getPrimaryKey(): { key: Buffer; version: string; persistent: boolean } {
  const configured = process.env['CFS_ENCRYPTION_KEY']?.trim();
  if (configured && configured.length > 0) {
    const key = deriveKey(configured);
    const fp = crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
    return { key, version: `k_${fp}`, persistent: true };
  }
  const fp = crypto.createHash('sha256').update(EPHEMERAL_FALLBACK_KEY).digest('hex').slice(0, 8);
  return { key: EPHEMERAL_FALLBACK_KEY, version: `ephemeral_${fp}`, persistent: false };
}

function getFallbackKeys(): Buffer[] {
  const rawList = process.env['CFS_ENCRYPTION_PREVIOUS_KEY'] ?? '';
  return rawList
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => deriveKey(s));
}

export function isPersistentEncryptionKeyConfigured(): boolean {
  return Boolean(process.env['CFS_ENCRYPTION_KEY']?.trim());
}

export function getActiveKeyVersion(): string {
  return getPrimaryKey().version;
}

export function getEncryptionKeyStatus() {
  const primary = getPrimaryKey();
  const previousKeys = getFallbackKeys();
  return {
    persistentKeyConfigured: primary.persistent,
    activeKeyVersion: primary.version,
    previousKeyCount: previousKeys.length,
    rotationReady: primary.persistent && previousKeys.length > 0,
  };
}

export function encryptSecret(plaintext: string): string {
  const { key, version } = getPrimaryKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v2:${version}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function tryDecryptWithKey(
  key: Buffer,
  ivHex: string,
  tagHex: string,
  dataHex: string,
): string {
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  let ivHex: string;
  let tagHex: string;
  let dataHex: string;

  if (parts.length === 5 && parts[0] === 'v2') {
    [, , ivHex, tagHex, dataHex] = parts;
  } else if (parts.length === 3) {
    // Legacy v1 payload format: iv:tag:data
    [ivHex, tagHex, dataHex] = parts;
  } else {
    throw new Error('Stored credential format is invalid. Please re-enter your CFS credentials.');
  }

  const candidateKeys = [getPrimaryKey().key, ...getFallbackKeys()];
  for (const key of candidateKeys) {
    try {
      return tryDecryptWithKey(key, ivHex, tagHex, dataHex);
    } catch {
      // Try next key in rotation chain
    }
  }

  throw new Error(
    'Stored credentials could not be decrypted with the active or previous encryption keys.',
  );
}

/**
 * Re-encrypts a secret payload using the current primary key.
 * Returns { rotated, ciphertext, keyVersion } without exposing plaintext.
 */
export function rotateSecretCiphertext(payload: string): {
  rotated: boolean;
  ciphertext: string;
  keyVersion: string;
} {
  const activeVersion = getActiveKeyVersion();
  const parts = payload.split(':');
  const alreadyCurrent = parts.length === 5 && parts[0] === 'v2' && parts[1] === activeVersion;

  const plaintext = decryptSecret(payload);
  if (alreadyCurrent) {
    return { rotated: false, ciphertext: payload, keyVersion: activeVersion };
  }
  return {
    rotated: true,
    ciphertext: encryptSecret(plaintext),
    keyVersion: activeVersion,
  };
}

/**
 * Encrypts a binary buffer (e.g., database backup archive) with AES-256-GCM.
 * Format: "CLBAK1" (6 bytes) | keyVersionLen (1 byte) | keyVersion | iv (12 bytes) | tag (16 bytes) | ciphertext
 */
const BACKUP_MAGIC = Buffer.from('CLBAK1', 'ascii');

export function encryptBackupBuffer(plaintext: Buffer): {
  encrypted: Buffer;
  sha256: string;
  keyVersion: string;
} {
  const { key, version } = getPrimaryKey();
  const versionBuf = Buffer.from(version, 'utf8');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header = Buffer.concat([BACKUP_MAGIC, Buffer.from([versionBuf.length]), versionBuf, iv, tag]);
  const encrypted = Buffer.concat([header, body]);
  const sha256 = crypto.createHash('sha256').update(encrypted).digest('hex');
  return { encrypted, sha256, keyVersion: version };
}

export function decryptBackupBuffer(encrypted: Buffer): {
  plaintext: Buffer;
  keyVersion: string;
} {
  if (encrypted.length < 6 + 1 + 12 + 16 || !encrypted.subarray(0, 6).equals(BACKUP_MAGIC)) {
    throw new Error('Invalid backup archive header.');
  }
  const versionLen = encrypted[6];
  const versionEnd = 7 + versionLen;
  if (encrypted.length < versionEnd + 28) {
    throw new Error('Corrupted backup archive.');
  }
  const keyVersion = encrypted.subarray(7, versionEnd).toString('utf8');
  const iv = encrypted.subarray(versionEnd, versionEnd + 12);
  const tag = encrypted.subarray(versionEnd + 12, versionEnd + 28);
  const body = encrypted.subarray(versionEnd + 28);

  const candidateKeys = [getPrimaryKey().key, ...getFallbackKeys()];
  for (const key of candidateKeys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(body), decipher.final()]);
      return { plaintext, keyVersion };
    } catch {
      // Try previous key
    }
  }

  throw new Error('Backup archive failed decryption or integrity authentication.');
}

export function maskUsername(username: string): string {
  const trimmed = username.trim();
  if (trimmed.length <= 2) return '*'.repeat(trimmed.length);
  if (trimmed.length <= 4) {
    return `${trimmed[0]}${'*'.repeat(trimmed.length - 2)}${trimmed[trimmed.length - 1]}`;
  }
  return `${trimmed.slice(0, 2)}${'*'.repeat(Math.min(6, trimmed.length - 3))}${trimmed.slice(-1)}`;
}
