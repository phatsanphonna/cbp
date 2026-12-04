export function parseSshHostKey(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  const match = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+[^\r\n]*)?$/.exec(value.trim());
  if (!match) return null;
  const [, type, encoded] = match;
  const blob = Buffer.from(encoded, 'base64');
  if (blob.toString('base64') !== encoded) return null;
  const fields: Buffer[] = [];
  for (let offset = 0; offset < blob.length;) {
    if (fields.length === 3 || offset + 4 > blob.length) return null;
    const size = blob.readUInt32BE(offset);
    offset += 4;
    if (!size || offset + size > blob.length) return null;
    fields.push(blob.subarray(offset, offset + size));
    offset += size;
  }
  if (fields[0]?.toString() !== type) return null;
  if (type === 'ssh-ed25519') {
    if (fields.length !== 2 || fields[1].length !== 32) return null;
  } else {
    if (fields.length !== 3) return null;
    if (type.startsWith('ecdsa-') && type !== 'ecdsa-sha2-' + fields[1].toString()) return null;
  }
  return type + ' ' + encoded;
}
