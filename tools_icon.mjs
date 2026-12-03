// Pone el icono y la información de versión al .exe (resedit, JS puro)
import * as ResEdit from '/tmp/rs/node_modules/resedit/dist/index.js';
import * as PELibrary from '/tmp/rs/node_modules/pe-library/dist/index.js';
import fs from 'fs';
const [exe, ico] = process.argv.slice(2);
const data = fs.readFileSync(exe);
const e = PELibrary.NtExecutable.from(data, { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(e);
const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(ico));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, iconFile.icons.map(i => i.data));
const vi = ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(1, 3, 0, 0, 1033); vi.setProductVersion(1, 3, 0, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  FileDescription: 'WAIRUA 360 Studio', ProductName: 'WAIRUA 360 Studio', CompanyName: 'Wairua Veterinary Precision Medicine S.L.U.',
  LegalCopyright: '© 2026 Wairua Veterinary Precision Medicine', OriginalFilename: 'WAIRUA 360 Studio.exe', FileVersion: '1.3.0', ProductVersion: '1.3.0' });
vi.outputToResourceEntries(res.entries);
res.outputResource(e);
fs.writeFileSync(exe, Buffer.from(e.generate()));
console.log('icono aplicado');
