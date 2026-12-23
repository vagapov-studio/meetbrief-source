import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitsPaste} from '../public/paste-limit.js';
test('paste limit accepts exact boundary and refuses oversized input atomically',()=>{
  assert.equal(fitsPaste('',0,0,'x'.repeat(24000),24000),true);
  assert.equal(fitsPaste('',0,0,'x'.repeat(24001),24000),false);
  const current='x'.repeat(23999);
  assert.equal(fitsPaste(current,23999,23999,'a',24000),true);
  assert.equal(fitsPaste(current,23999,23999,'ab',24000),false);
  assert.equal(fitsPaste(current,1,3,'abc',24000),true);
  assert.equal(fitsPaste(current,1,3,'abcd',24000),false);
});
test('paste limit accounts for normalized CRLF and textarea UTF-16 units',()=>{
  assert.equal(fitsPaste('x'.repeat(23998),23998,23998,'\r\n\r',24000),true);
  assert.equal(fitsPaste('x'.repeat(23999),23999,23999,'🙂',24000),false);
  assert.equal(fitsPaste('x'.repeat(23998),23998,23998,'🙂',24000),true);
});
