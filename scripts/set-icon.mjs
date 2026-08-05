// Sets the Windows exe icon + metadata after pkg builds it.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { rcedit } = require('rcedit');

await rcedit('dist/OffShare.exe', {
  icon: 'offshare_logo.ico',
  'version-string': {
    ProductName: 'OffShare',
    FileDescription: 'OffShare — offline local file sharing',
    CompanyName: 'Hakkan',
    LegalCopyright: 'MIT',
  },
});
console.log('exe icon + metadata set');
