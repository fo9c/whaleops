// Source-tree bridge. The Windows build ships the complete shared module at
// this filename so an installed launcher never reaches outside its payload.
module.exports = require('../electron/desktop-data.cjs');
