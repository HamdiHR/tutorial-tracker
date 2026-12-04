import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { envLabel, decide } = createRequire(import.meta.url)('../scripts/env-guard.cjs');

test('environment comes from APP_ENV or from the Vercel environment', () => {
  assert.equal(envLabel({ VERCEL_ENV: 'production' }).label, 'production');
  assert.equal(envLabel({ VERCEL_ENV: 'preview' }).label, 'staging');
  assert.equal(envLabel({ APP_ENV: 'staging' }).label, 'staging');
  assert.equal(envLabel({}).label, null);
  assert.equal(envLabel({ VERCEL_ENV: 'development' }).label, null);
});
test('a contradiction between APP_ENV and the Vercel environment is an error', () => {
  assert.match(envLabel({ APP_ENV: 'production', VERCEL_ENV: 'preview' }).error, /contradicts/);
  assert.match(envLabel({ APP_ENV: 'prod' }).error, /must be/);
});
test('matching label migrates, mismatching label refuses', () => {
  assert.equal(decide({ expected: 'staging', dbLabel: 'staging', hasData: true, urls: [] }).ok, true);
  assert.equal(decide({ expected: 'staging', dbLabel: 'production', hasData: true, urls: [] }).ok, false);
  assert.equal(decide({ expected: 'production', dbLabel: 'staging', hasData: false, urls: [] }).ok, false);
});
test('an unlabelled empty database becomes the build environment, an unlabelled database with data only production', () => {
  assert.deepEqual(decide({ expected: 'staging', dbLabel: null, hasData: false, urls: [] }).label, true);
  assert.equal(decide({ expected: 'staging', dbLabel: null, hasData: true, urls: [] }).ok, false);
  const p = decide({ expected: 'production', dbLabel: null, hasData: true, urls: [] });
  assert.equal(p.ok, true); assert.equal(p.label, true);
});
test('a staging build never accepts a URL of the production project, whatever the label says', () => {
  const urls = ['postgres://postgres.abcprod123:pw@pooler.example:5432/postgres', 'https://stagingref.supabase.co'];
  assert.equal(decide({ expected: 'staging', dbLabel: 'staging', hasData: false, urls, prodRef: 'ABCPROD123' }).ok, false);
  const named = decide({ expected: 'staging', dbLabel: 'staging', hasData: false, urls: [{ name: 'POSTGRES_URL', value: urls[0] }, { name: 'SUPABASE_URL', value: urls[1] }], prodRef: 'abcprod123' });
  assert.match(named.reason, /POSTGRES_URL points/); assert.doesNotMatch(named.reason, /abcprod123|pw@/);
  assert.equal(decide({ expected: 'staging', dbLabel: 'staging', hasData: false, urls: ['https://stagingref.supabase.co'], prodRef: 'abcprod123' }).ok, true);
  assert.equal(decide({ expected: 'production', dbLabel: 'production', hasData: true, urls, prodRef: 'abcprod123' }).ok, true);
});
test('an unknown environment refuses', () => {
  assert.equal(decide({ expected: null, dbLabel: null, hasData: false, urls: [] }).ok, false);
});
