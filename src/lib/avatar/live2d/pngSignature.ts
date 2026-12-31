function hasPngSignature(raw: Uint8Array): boolean {
  if (raw.length < 8) return false;
  const expected = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (raw[i] !== expected[i]) return false;
  }
  return true;
}
export { hasPngSignature };
