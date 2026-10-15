import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {defaultDataDirectory,DATABASE_FILENAME,databaseFilename} from '../server/data-paths.mjs';
test('all platforms use persistent whaleops defaults, not the checkout',()=>{
  assert.equal(DATABASE_FILENAME,'whaleops.db');
  assert.equal(defaultDataDirectory({},'darwin'),path.join(os.homedir(),'Library','Application Support','whaleops'));
  assert.equal(defaultDataDirectory({APPDATA:'/example/appdata'},'win32'),path.join('/example/appdata','whaleops'));
  assert.equal(defaultDataDirectory({XDG_DATA_HOME:'/example/data'},'linux'),path.join('/example/data','whaleops'));
  assert.equal(defaultDataDirectory({YINGYAN_DATA_DIR:'/data'},'linux'),'/data');
});
test('only an explicit validated legacy filename is supported, never an arbitrary path', () => {
  assert.equal(databaseFilename({}), 'whaleops.db');
  assert.equal(databaseFilename({YINGYAN_DATABASE_FILENAME:'yingyan.db'}), 'yingyan.db');
  for (const filename of ['../yingyan.db', '/tmp/other.db', 'other.db']) assert.throws(() => databaseFilename({YINGYAN_DATABASE_FILENAME:filename}), /不支持/);
});
