import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createNipBlob, generateNipXml, generateSharpenNipXml } from '../src/data/nvidiaPresets.ts';
test('manual NPI export is UTF-16 LE with BOM and correct content', async()=>{
  for(const mode of ['noname','default']){
    const xml=generateNipXml(mode);
    const blob=createNipBlob(xml);
    const bytes=Buffer.from(await blob.arrayBuffer());
    assert.deepEqual(Array.from(bytes.subarray(0,2)), [0xff,0xfe]);
    assert.equal(new TextDecoder('utf-16le').decode(bytes),xml);
    assert.equal((xml.match(/<ProfileSetting>/g)||[]).length,14);
  }
});

test('NIS rejects invalid levels instead of clamping or rounding', () => {
  for (const level of [-1, 101, 0.1, NaN, Infinity, '25', null]) {
    assert.throws(() => generateSharpenNipXml(level), RangeError, String(level));
  }
});

test('all 103 manual profiles match the Rust canonical XML snapshot', async () => {
  const digest = createHash('sha256');
  digest.update(generateNipXml('default'));
  digest.update(generateNipXml('noname'));
  for (let level = 0; level <= 100; level++) {
    const xml = generateSharpenNipXml(level);
    const bytes = Buffer.from(await createNipBlob(xml).arrayBuffer());
    assert.deepEqual(bytes, Buffer.from('\ufeff' + xml, 'utf16le'));
    digest.update(xml);
  }
  assert.equal(digest.digest('hex'), 'fbc6b93fda6130287c86d03bc53661b5b0fb2970856392e13b96bd4667f95e9d');
});
