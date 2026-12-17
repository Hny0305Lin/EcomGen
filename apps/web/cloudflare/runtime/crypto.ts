import { sha256 } from '@noble/hashes/sha2.js';
import { gcm } from '@noble/ciphers/aes.js';
export const randomUUID = () => crypto.randomUUID();
export const randomBytes = count => Buffer.from(crypto.getRandomValues(new Uint8Array(count)));
export function createHash(name) {
  if (name !== 'sha256') throw Error('Unsupported hash');
  const hash = sha256.create();
  return { update(input) { hash.update(Buffer.from(input)); return this; },
    digest(enc) { const data = Buffer.from(hash.digest()); return enc ? data.toString(enc) : data; } };
}
// SecretBox uses one update followed by final, with the GCM tag stored separately.
function aes(mode, key, iv, decrypt) {
  if (mode !== 'aes-256-gcm') throw Error('Unsupported cipher');
  const cipher = gcm(key,iv);
  let tag, input;
  return { update(data) { input = Buffer.from(data); return Buffer.alloc(0); },
    getAuthTag: () => tag, setAuthTag(value) { tag = value; },
    final() {
      if (decrypt) return Buffer.from(cipher.decrypt(Buffer.concat([input,tag])));
      const out = Buffer.from(cipher.encrypt(input));
      tag = out.subarray(-16);
      return out.subarray(0,-16);
    }};
}
export const createCipheriv = (mode,key,iv) => aes(mode,key,iv,false);
export const createDecipheriv = (mode,key,iv) => aes(mode,key,iv,true);
