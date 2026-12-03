/* WAIRUA 360 Studio — núcleo de metadatos esféricos (MP4/MOV y JPEG).
   Sin dependencias. Funciona en navegador y en Node.
   Source = { name, size, read(start, end) -> Promise<Uint8Array> } */
(function (root) {
  'use strict';

  const SPHERICAL_UUID = [0xff,0xcc,0x82,0x63,0xf8,0x55,0x4a,0x93,0x88,0x14,0x58,0x7a,0x02,0x52,0x1f,0xdd];
  const CONTAINERS = new Set(['moov','trak','mdia','minf','stbl','udta','edts','dinf','mvex','sv3d','proj','tref']);
  const te = new TextEncoder();
  const td = new TextDecoder();

  // ---------- utilidades binarias ----------
  const u16 = (b, o) => (b[o] << 8) | b[o + 1];
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const i32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
  const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
  const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  function w32(b, o, v) { v = v >>> 0; b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function w64(b, o, v) { w32(b, o, Math.floor(v / 4294967296)); w32(b, o + 4, v % 4294967296); }
  function concat(arrs) {
    let n = 0; for (const a of arrs) n += a.length;
    const out = new Uint8Array(n); let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  }
  function box(type, payload) {
    const out = new Uint8Array(8 + payload.length);
    w32(out, 0, out.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payload, 8); return out;
  }
  function fullPayload(version, flags, body) {
    const out = new Uint8Array(4 + body.length);
    out[0] = version; out[1] = (flags >> 16) & 255; out[2] = (flags >> 8) & 255; out[3] = flags & 255;
    out.set(body, 4); return out;
  }
  const fixed1616 = (deg) => Math.round(deg * 65536) | 0;
  const fixed032 = (f) => Math.max(0, Math.min(0xFFFFFFFF, Math.round(f * 4294967296)));

  // ---------- escaneo de cajas de primer nivel ----------
  async function scanTop(src) {
    const boxes = []; let off = 0;
    while (off + 8 <= src.size) {
      const h = await src.read(off, Math.min(off + 16, src.size));
      let size = u32(h, 0); const type = fourcc(h, 4); let hdr = 8;
      if (size === 1) { if (h.length < 16) break; size = u64(h, 8); hdr = 16; }
      else if (size === 0) size = src.size - off;
      if (size < hdr || !/^[\x20-\x7e]{4}$/.test(type)) {
        boxes.push({ type: '????', start: off, end: src.size, hdr: 0, bad: true });
        break;
      }
      const end = Math.min(off + size, src.size);
      boxes.push({ type, start: off, end, hdr, truncated: off + size > src.size });
      off = off + size;
    }
    return boxes;
  }

  // ---------- árbol de cajas en memoria ----------
  function parseChildren(buf, off, end) {
    const out = [];
    while (off + 8 <= end) {
      let size = u32(buf, off); const type = fourcc(buf, off + 4); let hdr = 8;
      if (size === 1) { size = u64(buf, off + 8); hdr = 16; }
      else if (size === 0) size = end - off;
      if (size < hdr || off + size > end) { out.push({ type: '__raw', raw: buf.subarray(off, end) }); return out; }
      const node = { type };
      if (CONTAINERS.has(type)) node.children = parseChildren(buf, off + hdr, off + size);
      else if (type === 'stsd') {
        node.prefix = buf.subarray(off + hdr, off + hdr + 8);
        node.children = parseChildren(buf, off + hdr + 8, off + size);
        node.children.forEach(c => { c.isEntry = true; });
      } else node.payload = buf.subarray(off + hdr, off + size);
      out.push(node);
      off += size;
    }
    if (off < end) out.push({ type: '__raw', raw: buf.subarray(off, end) });
    return out;
  }

  function serialize(node) {
    if (node.type === '__raw') return node.raw;
    let body;
    if (node.children) {
      const parts = node.prefix ? [node.prefix] : [];
      for (const c of node.children) parts.push(serialize(c));
      body = concat(parts);
    } else body = node.payload;
    if (body.length + 8 > 0xFFFFFFFF) {
      const out = new Uint8Array(16 + body.length); w32(out, 0, 1);
      for (let i = 0; i < 4; i++) out[4 + i] = node.type.charCodeAt(i);
      w64(out, 8, out.length); out.set(body, 16); return out;
    }
    return box(node.type, body);
  }

  const find = (node, type) => (node.children || []).find(c => c.type === type);
  const findAll = (node, type) => (node.children || []).filter(c => c.type === type);
  function path(node, ...types) { let n = node; for (const t of types) { n = n && find(n, t); } return n; }

  // Expande las entradas de muestra (vídeo: 78 bytes; audio: 28/44/64) en hijos.
  function expandEntry(entry, handler) {
    if (!entry.payload || entry.expanded) return;
    const p = entry.payload; let pad = 0;
    if (handler === 'vide') pad = 78;
    else if (handler === 'soun') {
      const ver = p.length >= 10 ? u16(p, 8) : 0;
      pad = ver === 0 ? 28 : ver === 1 ? 44 : ver === 2 ? 64 : -1;
    } else return;
    if (pad < 0 || p.length < pad) return;
    entry.prefix = p.subarray(0, pad);
    entry.children = parseChildren(p, pad, p.length);
    entry.payload = null; entry.expanded = true;
  }

  function isSphericalUuid(node) {
    if (node.type !== 'uuid' || !node.payload || node.payload.length < 16) return false;
    for (let i = 0; i < 16; i++) if (node.payload[i] !== SPHERICAL_UUID[i]) return false;
    return true;
  }

  // ---------- análisis ----------
  function trakInfo(trak) {
    const t = { trak };
    const hdlr = path(trak, 'mdia', 'hdlr');
    t.handler = hdlr && hdlr.payload.length >= 12 ? fourcc(hdlr.payload, 8) : '????';
    const tkhd = find(trak, 'tkhd');
    if (tkhd) {
      const p = tkhd.payload; const v = p[0];
      const mo = v === 1 ? 52 : 40;
      if (p.length >= mo + 44) {
        const m = []; for (let i = 0; i < 9; i++) m.push(i32(p, mo + i * 4));
        t.matrix = m;
        t.rotated = !(m[0] === 65536 && m[1] === 0 && m[3] === 0 && m[4] === 65536);
        if (t.rotated) {
          const a = Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI);
          t.rotation = ((a % 360) + 360) % 360;
        }
        t.tkW = u32(p, mo + 36) / 65536; t.tkH = u32(p, mo + 40) / 65536;
      }
    }
    const mdhd = path(trak, 'mdia', 'mdhd');
    if (mdhd) {
      const p = mdhd.payload;
      if (p[0] === 1) { t.timescale = u32(p, 20); t.duration = u64(p, 24); }
      else { t.timescale = u32(p, 12); t.duration = u32(p, 16); }
    }
    const stbl = path(trak, 'mdia', 'minf', 'stbl');
    t.stbl = stbl;
    if (stbl) {
      const stts = find(stbl, 'stts');
      if (stts) {
        const p = stts.payload; const n = u32(p, 4); const deltas = new Map(); let count = 0;
        for (let i = 0; i < n && 8 + i * 8 + 8 <= p.length; i++) {
          const c = u32(p, 8 + i * 8), d = u32(p, 12 + i * 8); count += c;
          deltas.set(d, (deltas.get(d) || 0) + c);
        }
        t.samples = count;
        let best = 0, bestD = 0; deltas.forEach((c, d) => { if (c > best) { best = c; bestD = d; } });
        t.mainDelta = bestD;
        // VFR si más de un 2 % de muestras usa otra duración (ignora la última muestra)
        t.vfr = deltas.size > 1 && (count - best) > Math.max(2, count * 0.02);
        t.deltaKinds = deltas.size;
      }
      const stsd = find(stbl, 'stsd');
      t.stsd = stsd;
      if (stsd) {
        stsd.children.forEach(e => { if (e.isEntry) expandEntry(e, t.handler); });
        const e = stsd.children.find(c => c.isEntry);
        if (e) {
          t.codec = e.type; t.entry = e;
          if (t.handler === 'vide' && e.prefix) {
            t.width = u16(e.prefix, 24); t.height = u16(e.prefix, 26);
            const avcC = find(e, 'avcC'), hvcC = find(e, 'hvcC');
            if (avcC && avcC.payload.length > 3) { t.profile = avcC.payload[1]; t.level = avcC.payload[3] / 10; }
            if (hvcC && hvcC.payload.length > 12) { t.profile = hvcC.payload[1] & 31; t.level = hvcC.payload[12] / 30; }
          }
          if (t.handler === 'soun' && e.prefix) {
            t.channels = u16(e.prefix, 16); t.sampleRate = u32(e.prefix, 24) / 65536;
            const ver = u16(e.prefix, 8);
            if (ver === 2 && e.prefix.length >= 64) { t.channels = u32(e.prefix, 40); }
            const sa3d = find(e, 'SA3D'); if (sa3d) t.sa3d = parseSA3D(sa3d.payload);
            // Opus/AAC: canales reales en dOps / esds no se analizan; el campo basta en la práctica
          }
        }
      }
    }
    if (t.timescale && t.mainDelta) t.fps = t.timescale / t.mainDelta;
    if (t.timescale && t.duration) t.seconds = t.duration / t.timescale;
    return t;
  }

  function parseSA3D(p) {
    if (p.length < 12) return null;
    return { type: p[1], order: u32(p, 2), ordering: p[6], norm: p[7], channels: u32(p, 8) };
  }

  function parseV1(xml) {
    const g = (tag) => { const m = xml.match(new RegExp('<GSpherical:' + tag + '>([^<]*)</GSpherical:' + tag + '>')); return m ? m[1] : undefined; };
    const num = (tag) => { const v = g(tag); return v === undefined ? undefined : Number(v); };
    return {
      spherical: g('Spherical') === 'true', stitched: g('Stitched'), software: g('StitchingSoftware'),
      projection: g('ProjectionType'), stereo: g('StereoMode'),
      heading: num('InitialViewHeadingDegrees'), pitch: num('InitialViewPitchDegrees'), roll: num('InitialViewRollDegrees'),
      fullW: num('FullPanoWidthPixels'), fullH: num('FullPanoHeightPixels'),
      cropW: num('CroppedAreaImageWidthPixels'), cropH: num('CroppedAreaImageHeightPixels'),
      cropL: num('CroppedAreaLeftPixels'), cropT: num('CroppedAreaTopPixels'),
    };
  }

  function parseV2(entry) {
    const out = {};
    const st3d = find(entry, 'st3d');
    if (st3d && st3d.payload.length >= 5) out.stereo = st3d.payload[4];
    const sv3d = find(entry, 'sv3d');
    if (sv3d) {
      out.sv3d = true;
      const svhd = find(sv3d, 'svhd');
      if (svhd) out.software = td.decode(svhd.payload.subarray(4)).replace(/\0.*$/, '');
      const proj = find(sv3d, 'proj');
      if (proj) {
        const prhd = find(proj, 'prhd');
        if (prhd && prhd.payload.length >= 16) out.pose = { yaw: i32(prhd.payload, 4) / 65536, pitch: i32(prhd.payload, 8) / 65536, roll: i32(prhd.payload, 12) / 65536 };
        const equi = find(proj, 'equi');
        if (equi && equi.payload.length >= 20) {
          const q = equi.payload;
          out.projection = 'equirectangular';
          out.bounds = { top: u32(q, 4) / 4294967296, bottom: u32(q, 8) / 4294967296, left: u32(q, 12) / 4294967296, right: u32(q, 16) / 4294967296 };
        }
        if (find(proj, 'cbmp')) out.projection = 'cubemap';
        if (find(proj, 'mshp')) out.projection = 'mesh';
      }
    }
    return out;
  }

  async function analyzeMp4(src) {
    const top = await scanTop(src);
    const moovBox = top.find(b => b.type === 'moov');
    const info = { kind: 'video', container: 'mp4', top, warnings: [] };
    const ftyp = top.find(b => b.type === 'ftyp');
    if (ftyp) {
      const fb = await src.read(ftyp.start, Math.min(ftyp.end, ftyp.start + 64));
      info.brand = fourcc(fb, 8);
      if (info.brand === 'qt  ') info.container = 'mov';
    }
    if (!moovBox) throw new Error('No se encontró la caja «moov». El archivo puede estar incompleto o no ser MP4/MOV.');
    if (moovBox.truncated) throw new Error('El archivo está truncado (la caja «moov» no está completa).');
    const firstMdat = top.find(b => b.type === 'mdat');
    info.moovAtStart = !firstMdat || moovBox.start < firstMdat.start;
    info.fragmented = top.some(b => b.type === 'moof');
    const buf = await src.read(moovBox.start, moovBox.end);
    const moov = { type: 'moov', children: parseChildren(buf, moovBox.hdr, buf.length) };
    info.moov = moov; info.moovBox = moovBox;
    const mvhd = find(moov, 'mvhd');
    if (mvhd) {
      const p = mvhd.payload;
      const ts = p[0] === 1 ? u32(p, 20) : u32(p, 12);
      const du = p[0] === 1 ? u64(p, 24) : u32(p, 16);
      if (ts) info.seconds = du / ts;
    }
    info.tracks = findAll(moov, 'trak').map(trakInfo);
    info.video = info.tracks.find(t => t.handler === 'vide');
    info.audio = info.tracks.find(t => t.handler === 'soun');
    if (info.video) {
      const uuid = (info.video.trak.children || []).find(isSphericalUuid);
      if (uuid) { info.v1 = parseV1(td.decode(uuid.payload.subarray(16))); }
      if (info.video.entry && info.video.entry.children) {
        const v2 = parseV2(info.video.entry);
        if (v2.sv3d || v2.stereo !== undefined) info.v2 = v2;
      }
      if (!info.seconds && info.video.seconds) info.seconds = info.video.seconds;
    }
    const mdatBytes = top.filter(b => b.type === 'mdat').reduce((a, b) => a + (b.end - b.start), 0);
    if (info.seconds) info.bitrate = mdatBytes * 8 / info.seconds;
    return info;
  }

  // ---------- construcción de metadatos ----------
  // opts: { stereo: 0|1|2 (mono, arriba-abajo, izq-der), hfov, vfov, voff, yaw, pitch, roll,
  //         v1, v2, spatialAudio, faststart, strip, software }
  function coverage(opts) {
    const h = Math.max(1, Math.min(360, opts.hfov || 360));
    const v = Math.max(1, Math.min(180, opts.vfov || 180));
    let off = opts.voff || 0; // grados hacia arriba del centro del campo vertical
    off = Math.max(-(180 - v) / 2, Math.min((180 - v) / 2, off));
    const left = (360 - h) / 2 / 360, right = left;
    const top = ((180 - v) / 2 - off) / 180, bottom = ((180 - v) / 2 + off) / 180;
    return { h, v, off, left, right, top, bottom, full: h >= 360 && v >= 180 };
  }

  function buildV1Xml(opts, w, h) {
    const cov = coverage(opts);
    let x = '<?xml version="1.0"?><rdf:SphericalVideo\nxmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"\nxmlns:GSpherical="http://ns.google.com/videos/1.0/spherical/">' +
      '<GSpherical:Spherical>true</GSpherical:Spherical><GSpherical:Stitched>true</GSpherical:Stitched>' +
      '<GSpherical:StitchingSoftware>' + (opts.software || 'WAIRUA 360 Studio') + '</GSpherical:StitchingSoftware>' +
      '<GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType>';
    if (opts.stereo === 1) x += '<GSpherical:StereoMode>top-bottom</GSpherical:StereoMode>';
    if (opts.stereo === 2) x += '<GSpherical:StereoMode>left-right</GSpherical:StereoMode>';
    x += '<GSpherical:SourceCount>' + (opts.stereo ? 2 : 1) + '</GSpherical:SourceCount>';
    const yaw = ((Math.round(opts.yaw || 0) % 360) + 360) % 360;
    if (yaw || opts.pitch || opts.roll) {
      x += '<GSpherical:InitialViewHeadingDegrees>' + yaw + '</GSpherical:InitialViewHeadingDegrees>' +
        '<GSpherical:InitialViewPitchDegrees>' + Math.round(opts.pitch || 0) + '</GSpherical:InitialViewPitchDegrees>' +
        '<GSpherical:InitialViewRollDegrees>' + Math.round(opts.roll || 0) + '</GSpherical:InitialViewRollDegrees>';
    }
    if (!cov.full && w && h) {
      let ew = w, eh = h; // tamaño de un ojo
      if (opts.stereo === 1) eh = Math.round(h / 2);
      if (opts.stereo === 2) ew = Math.round(w / 2);
      const fw = Math.round(ew * 360 / cov.h), fh = Math.round(eh * 180 / cov.v);
      x += '<GSpherical:CroppedAreaImageWidthPixels>' + ew + '</GSpherical:CroppedAreaImageWidthPixels>' +
        '<GSpherical:CroppedAreaImageHeightPixels>' + eh + '</GSpherical:CroppedAreaImageHeightPixels>' +
        '<GSpherical:FullPanoWidthPixels>' + fw + '</GSpherical:FullPanoWidthPixels>' +
        '<GSpherical:FullPanoHeightPixels>' + fh + '</GSpherical:FullPanoHeightPixels>' +
        '<GSpherical:CroppedAreaLeftPixels>' + Math.round(cov.left * fw) + '</GSpherical:CroppedAreaLeftPixels>' +
        '<GSpherical:CroppedAreaTopPixels>' + Math.round(cov.top * fh) + '</GSpherical:CroppedAreaTopPixels>';
    }
    return x + '</rdf:SphericalVideo>';
  }

  function buildV2Boxes(opts) {
    const cov = coverage(opts);
    const out = [];
    if (opts.stereo) out.push({ type: 'st3d', payload: fullPayload(0, 0, new Uint8Array([opts.stereo])) });
    const sw = te.encode((opts.software || 'WAIRUA 360 Studio') + '\0');
    const prhdBody = new Uint8Array(12);
    w32(prhdBody, 0, fixed1616(opts.yaw || 0)); w32(prhdBody, 4, fixed1616(opts.pitch || 0)); w32(prhdBody, 8, fixed1616(opts.roll || 0));
    const equiBody = new Uint8Array(16);
    w32(equiBody, 0, fixed032(cov.top)); w32(equiBody, 4, fixed032(cov.bottom));
    w32(equiBody, 8, fixed032(cov.left)); w32(equiBody, 12, fixed032(cov.right));
    out.push({
      type: 'sv3d', children: [
        { type: 'svhd', payload: fullPayload(0, 0, sw) },
        { type: 'proj', children: [
          { type: 'prhd', payload: fullPayload(0, 0, prhdBody) },
          { type: 'equi', payload: fullPayload(0, 0, equiBody) },
        ] },
      ],
    });
    return out;
  }

  function buildSA3D(channels) {
    const order = Math.round(Math.sqrt(channels)) - 1;
    const p = new Uint8Array(12 + 4 * channels);
    p[0] = 0; p[1] = 0; w32(p, 2, order); p[6] = 0; p[7] = 0; w32(p, 8, channels);
    for (let i = 0; i < channels; i++) w32(p, 12 + i * 4, i);
    return { type: 'SA3D', payload: p };
  }

  // Lee las tablas de offsets de fragmentos (stco/co64) de todas las pistas.
  function collectChunkTables(moov) {
    const tables = [];
    for (const trak of findAll(moov, 'trak')) {
      const stbl = path(trak, 'mdia', 'minf', 'stbl'); if (!stbl) continue;
      for (const c of stbl.children) {
        if (c.type === 'stco' || c.type === 'co64') {
          const p = c.payload; const n = u32(p, 4); const vals = new Array(n);
          for (let i = 0; i < n; i++) vals[i] = c.type === 'stco' ? u32(p, 8 + i * 4) : u64(p, 8 + i * 8);
          tables.push({ node: c, orig: vals, header: p.subarray(0, 4) });
        }
      }
    }
    return tables;
  }

  function writeChunkTable(t, vals, force64) {
    const use64 = force64 || vals.some(v => v > 0xFFFFFFFF);
    const n = vals.length;
    const p = new Uint8Array(8 + n * (use64 ? 8 : 4));
    p.set(t.header, 0); w32(p, 4, n);
    for (let i = 0; i < n; i++) use64 ? w64(p, 8 + i * 8, vals[i]) : w32(p, 8 + i * 4, vals[i]);
    t.node.type = use64 ? 'co64' : 'stco'; t.node.payload = p;
    return use64;
  }

  // Devuelve { parts:[{src:[s,e]}|{data}], size, report }
  async function planInject(src, info, opts) {
    // Re-parsear moov para trabajar sobre una copia limpia
    const buf = await src.read(info.moovBox.start, info.moovBox.end);
    const moov = { type: 'moov', children: parseChildren(buf, info.moovBox.hdr, buf.length) };
    const tracks = findAll(moov, 'trak').map(trakInfo);
    const report = [];
    let vcount = 0;
    for (const t of tracks) {
      if (t.handler === 'vide') {
        vcount++;
        const before = t.trak.children.length;
        t.trak.children = t.trak.children.filter(c => !isSphericalUuid(c));
        if (t.trak.children.length !== before) report.push('Metadatos V1 anteriores eliminados');
        if (!opts.strip && opts.v1 !== false) {
          const xml = te.encode(buildV1Xml(opts, t.width, t.height));
          t.trak.children.push({ type: 'uuid', payload: concat([new Uint8Array(SPHERICAL_UUID), xml]) });
        }
        if (t.stsd) for (const e of t.stsd.children) {
          if (!e.isEntry || !e.children) continue;
          const n0 = e.children.length;
          e.children = e.children.filter(c => c.type !== 'st3d' && c.type !== 'sv3d');
          if (e.children.length !== n0) report.push('Metadatos V2 anteriores eliminados');
          if (!opts.strip && opts.v2 !== false) e.children.push(...buildV2Boxes(opts));
        }
      }
      if (t.handler === 'soun' && t.stsd) {
        for (const e of t.stsd.children) {
          if (!e.isEntry || !e.children) continue;
          e.children = e.children.filter(c => c.type !== 'SA3D');
          if (!opts.strip && opts.spatialAudio) {
            const ch = t.channels;
            if ([4, 9, 16].includes(ch)) { e.children.push(buildSA3D(ch)); report.push('Audio espacial ambisónico (orden ' + (Math.sqrt(ch) - 1) + ', ' + ch + ' canales) marcado'); }
            else report.push('Audio espacial NO aplicado: la pista tiene ' + ch + ' canales (se necesitan 4, 9 o 16)');
          }
        }
      }
    }
    if (!vcount) throw new Error('El archivo no contiene pista de vídeo.');

    // Disposición: ¿mover moov al principio?
    const top = info.top.filter(b => b.type !== 'moov');
    const firstMdatIdx = top.findIndex(b => b.type === 'mdat');
    let moovIdx; // índice en "top" antes del cual se inserta
    const origIdx = info.top.indexOf(info.moovBox);
    const origPos = info.top.slice(0, origIdx).filter(b => b.type !== 'moov').length;
    const canMove = !info.fragmented;
    if (opts.faststart && canMove && firstMdatIdx >= 0 && origPos > firstMdatIdx) moovIdx = firstMdatIdx;
    else moovIdx = origPos;
    const moved = moovIdx !== origPos;

    const tables = collectChunkTables(moov);
    const ranges = top.map(b => [b.start, b.end]);
    let moovBytes = serialize(moov);
    for (let iter = 0; iter < 6; iter++) {
      // posiciones destino de cada caja
      const dst = []; let pos = 0;
      for (let i = 0; i < top.length; i++) {
        if (i === moovIdx) pos += moovBytes.length;
        dst.push(pos); pos += ranges[i][1] - ranges[i][0];
      }
      const map = (o) => {
        for (let i = 0; i < top.length; i++) if (o >= ranges[i][0] && o < ranges[i][1]) return dst[i] + (o - ranges[i][0]);
        // fuera de cualquier caja conocida: usar desplazamiento de la última caja previa
        let k = -1; for (let i = 0; i < top.length; i++) if (ranges[i][0] <= o) k = i;
        return k < 0 ? o : dst[k] + (o - ranges[k][0]);
      };
      for (const t of tables) writeChunkTable(t, t.orig.map(map), t.node.type === 'co64');
      const next = serialize(moov);
      const same = next.length === moovBytes.length;
      moovBytes = next;
      if (same) break;
    }
    const parts = []; let size = 0;
    for (let i = 0; i <= top.length; i++) {
      if (i === moovIdx) { parts.push({ data: moovBytes }); size += moovBytes.length; }
      if (i < top.length) {
        const [s, e] = ranges[i];
        const last = parts[parts.length - 1];
        if (last && last.src && last.src[1] === s) last.src[1] = e; else parts.push({ src: [s, e] });
        size += e - s;
      }
    }
    if (moved) report.push('Índice «moov» movido al inicio (reproducción en streaming inmediata)');
    if (info.fragmented && opts.faststart) report.push('Archivo fragmentado: el índice se mantiene en su posición');
    return { parts, size, report };
  }

  // ---------- JPEG / GPano ----------
  async function analyzeJpeg(src) {
    const b = await src.read(0, src.size);
    if (b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('No es un JPEG válido.');
    let o = 2; const segs = []; let w = 0, h = 0, xmp = null;
    while (o + 4 <= b.length) {
      if (b[o] !== 0xFF) break;
      const m = b[o + 1];
      if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { o += 2; continue; }
      if (m === 0xFF) { o += 1; continue; }
      const len = u16(b, o + 2);
      segs.push({ m, start: o, end: o + 2 + len });
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) { h = u16(b, o + 5); w = u16(b, o + 7); }
      if (m === 0xE1) {
        const head = td.decode(b.subarray(o + 4, Math.min(o + 4 + 40, o + 2 + len)));
        if (head.startsWith('http://ns.adobe.com/xap/1.0/')) xmp = td.decode(b.subarray(o + 4 + 29, o + 2 + len));
      }
      if (m === 0xDA) break;
      o += 2 + len;
    }
    const info = { kind: 'image', container: 'jpeg', width: w, height: h, segs, bytes: b };
    if (xmp && /GPano/.test(xmp)) {
      const a = (k) => { const m = xmp.match(new RegExp('GPano:' + k + '(?:="([^"]*)"|>([^<]*)<)')); return m ? (m[1] !== undefined ? m[1] : m[2]) : undefined; };
      info.gpano = { projection: a('ProjectionType'), heading: Number(a('InitialViewHeadingDegrees') || a('PoseHeadingDegrees') || 0), fullW: Number(a('FullPanoWidthPixels')), fullH: Number(a('FullPanoHeightPixels')), cropW: Number(a('CroppedAreaImageWidthPixels')), cropH: Number(a('CroppedAreaImageHeightPixels')), cropL: Number(a('CroppedAreaLeftPixels')), cropT: Number(a('CroppedAreaTopPixels')) };
    }
    return info;
  }

  function planInjectJpeg(info, opts) {
    const b = info.bytes; const cov = coverage(opts);
    const W = info.width, H = info.height;
    const fw = Math.round(W * 360 / cov.h), fh = Math.round(H * 180 / cov.v);
    const yaw = ((Math.round(opts.yaw || 0) % 360) + 360) % 360;
    const attrs = {
      UsePanoramaViewer: 'True', ProjectionType: 'equirectangular',
      CroppedAreaImageWidthPixels: W, CroppedAreaImageHeightPixels: H,
      FullPanoWidthPixels: fw, FullPanoHeightPixels: fh,
      CroppedAreaLeftPixels: Math.round(cov.left * fw), CroppedAreaTopPixels: Math.round(cov.top * fh),
      PoseHeadingDegrees: 0, InitialViewHeadingDegrees: yaw,
      InitialViewPitchDegrees: Math.round(opts.pitch || 0), InitialViewRollDegrees: Math.round(opts.roll || 0),
      InitialHorizontalFOVDegrees: 90, StitchingSoftware: opts.software || 'WAIRUA 360 Studio',
    };
    const xmp = '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/" ' +
      Object.entries(attrs).map(([k, v]) => 'GPano:' + k + '="' + v + '"').join(' ') + '/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
    const head = te.encode('http://ns.adobe.com/xap/1.0/\0');
    const body = te.encode(xmp);
    const len = 2 + head.length + body.length;
    const app1 = new Uint8Array(2 + len); app1[0] = 0xFF; app1[1] = 0xE1; app1[2] = len >> 8; app1[3] = len & 255;
    app1.set(head, 4); app1.set(body, 4 + head.length);
    const out = [b.subarray(0, 2)];
    let inserted = false; let pos = 2;
    for (const s of info.segs) {
      const isXmp = s.m === 0xE1 && /^http:\/\/ns\.adobe\.com\/(xap\/1\.0\/|xmp\/extension\/)/.test(td.decode(b.subarray(s.start + 4, s.start + 40)));
      const isLeading = s.m === 0xE0 || (s.m === 0xE1 && !isXmp);
      if (!inserted && !isLeading && !isXmp) { if (!opts.strip) out.push(app1); inserted = true; }
      if (!isXmp) out.push(b.subarray(s.start, s.end));
      pos = s.end;
      if (s.m === 0xDA) break;
    }
    if (!inserted && !opts.strip) out.push(app1);
    out.push(b.subarray(pos));
    const data = concat(out);
    return { parts: [{ data }], size: data.length, report: [opts.strip ? 'Metadatos GPano eliminados' : 'XMP GPano escrito (Facebook, Google Fotos, visores 360)'] };
  }

  async function analyze(src) {
    const head = await src.read(0, Math.min(16, src.size));
    if (head[0] === 0xFF && head[1] === 0xD8) return analyzeJpeg(src);
    if (head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3) {
      return { kind: 'video', container: 'mkv', unsupported: true };
    }
    if (/^(ftyp|moov|mdat|free|wide|skip|pnot|uuid)$/.test(fourcc(head, 4))) return analyzeMp4(src);
    throw new Error('Formato no reconocido. Admite MP4, MOV y JPEG.');
  }

  async function plan(src, info, opts) {
    if (info.container === 'jpeg') return planInjectJpeg(info, opts);
    return planInject(src, info, opts);
  }

  root.Wairua360Core = { analyze, plan, coverage, buildV1Xml, scanTop, parseChildren, serialize, SPHERICAL_UUID };
  if (typeof module !== 'undefined') module.exports = root.Wairua360Core;
})(typeof window !== 'undefined' ? window : globalThis);
