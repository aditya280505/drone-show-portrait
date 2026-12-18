// Node version of make-photo.py.  Usage: node make-photo.js my-photo.jpg
const fs = require('fs'), path = require('path');
const f = process.argv[2];
const ext = path.extname(f).slice(1).toLowerCase().replace('jpg', 'jpeg');
fs.writeFileSync(path.join(__dirname, 'photo.js'),
  'window.PHOTO_SRC = "data:image/' + ext + ';base64,' + fs.readFileSync(f).toString('base64') + '";\n');
console.log('photo.js written - now open index.html');
