// Prueba del núcleo en Node: node run.js entrada salida '{"stereo":0,...}'
const fs = require('fs');
const Core = require('../src/core.js');
const [, , inp, out, optsJson] = process.argv;
const fd = fs.openSync(inp, 'r');
const size = fs.fstatSync(fd).size;
const src = { name: inp, size, read: async (s, e) => { const b = Buffer.alloc(e - s); fs.readSync(fd, b, 0, e - s, s); return new Uint8Array(b.buffer, b.byteOffset, b.length); } };
(async () => {
  const info = await Core.analyze(src);
  const opts = Object.assign({ stereo: 0, hfov: 360, vfov: 180, v1: true, v2: true, faststart: true }, JSON.parse(optsJson || '{}'));
  const v = info.video || {};
  console.log('IN ', info.container, v.codec, v.width + 'x' + v.height, 'fps', v.fps && v.fps.toFixed(2), 'moovAtStart', info.moovAtStart, 'v1', !!info.v1, 'v2', !!info.v2, 'audio ch', info.audio && info.audio.channels);
  const p = await Core.plan(src, info, opts);
  const ofd = fs.openSync(out, 'w');
  for (const part of p.parts) {
    if (part.data) fs.writeSync(ofd, part.data);
    else { const b = await src.read(part.src[0], part.src[1]); fs.writeSync(ofd, b); }
  }
  fs.closeSync(ofd);
  console.log('OUT', p.size, fs.statSync(out).size, p.report.join(' | '));
  const fd2 = fs.openSync(out, 'r');
  const src2 = { size: fs.fstatSync(fd2).size, read: async (s, e) => { const b = Buffer.alloc(e - s); fs.readSync(fd2, b, 0, e - s, s); return new Uint8Array(b); } };
  const info2 = await Core.analyze(src2);
  console.log('RE ', 'moovAtStart', info2.moovAtStart, 'v1', JSON.stringify(info2.v1 || info2.gpano), 'v2', JSON.stringify(info2.v2), 'sa3d', JSON.stringify(info2.audio && info2.audio.sa3d));
})().catch(e => { console.error('ERR', e); process.exit(1); });
