import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import crypto from 'crypto';

const TOKEN_PATH = '/root/abah-vault/skills/google-workspace/config/token.enc';
const MASTER_KEY = process.env.GOOGLE_WORKSPACE_MASTER_KEY;

function getKey() {
  if (!MASTER_KEY) {
    throw new Error('GOOGLE_WORKSPACE_MASTER_KEY env var not set');
  }
  return crypto.createHash('sha256').update(MASTER_KEY).digest();
}

function encryptToken(token) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', getKey(), iv);
  let enc = cipher.update(JSON.stringify(token), 'utf8', 'hex');
  enc += cipher.final('hex');
  return iv.toString('hex') + ':' + enc;
}

function decryptToken(encrypted) {
  const [ivHex, enc] = encrypted.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', getKey(), iv);
  let dec = decipher.update(enc, 'hex', 'utf8');
  dec += decipher.final('utf8');
  return JSON.parse(dec);
}

export function saveToken(token) {
  const encrypted = encryptToken(token);
  writeFileSync(TOKEN_PATH, encrypted, 'utf8');
}

export function loadToken() {
  if (!existsSync(TOKEN_PATH)) return null;
  const encrypted = readFileSync(TOKEN_PATH, 'utf8');
  return decryptToken(encrypted);
}
