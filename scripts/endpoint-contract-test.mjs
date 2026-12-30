import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GarminClient } from '../dist/services/garmin-client.js';

const dir = mkdtempSync(join(tmpdir(), 'garmin-mcp-endpoint-contract-'));
const tokenPath = join(dir, 'tokens.json');
writeFileSync(tokenPath, JSON.stringify({ domain: 'garmin.com', di_token: 'synthetic-token' }), { mode: 0o600 });

const config = {
  tokenPath,
  cacheEnabled: false,
  cachePath: join(dir, 'cache.sqlite'),
  privacyMode: 'structured',
  domain: 'garmin.com'
};
const client = new GarminClient(config);

const originalFetch = globalThis.fetch;
const originalNoCache = process.env.GARMIN_NO_CACHE;
const requestedUrls = [];
process.env.GARMIN_NO_CACHE = 'true';

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requestedUrls.push(url);
  return Response.json([{ activityId: 1, activityName: 'Synthetic run' }]);
};

try {
  const failures = [];

  const result = await client.listActivities({
    after: '2026-07-08T23:00:00-03:00',
    before: '2026-07-15T23:00:00-03:00',
    limit: 25
  });
  const activityUrl = requestedUrls.at(-1);
  try {
    assert.equal(activityUrl.searchParams.get('startDate'), '2026-07-08');
    assert.equal(activityUrl.searchParams.get('endDate'), '2026-07-15');
    assert.equal(activityUrl.searchParams.get('start'), '0');
    assert.equal(activityUrl.searchParams.get('limit'), '25');
    assert.equal(result.records[0].activityId, 1);
  } catch (error) {
    failures.push(error);
  }

  const fetchCountBeforeInvalid = requestedUrls.length;
  try {
    await assert.rejects(
      client.listActivities({ after: 'not-a-date' }),
      /Invalid Garmin date range value/
    );
    assert.equal(requestedUrls.length, fetchCountBeforeInvalid, 'invalid dates must fail before an HTTP request');
  } catch (error) {
    failures.push(error);
  }

  if (failures.length) throw new AggregateError(failures, 'Garmin endpoint contract regressions');

  // Exercise the real authenticated request path; cache operations are a generic
  // method+URL Map double. No SQLite constructor, token refresh or network runs.
  const persistentCases = [
    { name: 'initial success', cacheEnabled: true, outcome: 'success' },
    { name: 'cookie success', cacheEnabled: true, cookie: true, outcome: 'success' },
    { name: 'cookie HTTP error', cacheEnabled: true, cookie: true, outcome: 'http' },
    { name: 'refreshed success', cacheEnabled: true, refresh: true, outcome: 'success' },
    { name: 'initial HTTP error', cacheEnabled: true, outcome: 'http' },
    { name: 'refreshed HTTP error', cacheEnabled: true, refresh: true, outcome: 'http' },
    { name: 'same credential HTTP error', cacheEnabled: true, sameCredential: true, outcome: 'http' },
    { name: 'disabled cache HTTP error', cacheEnabled: false, outcome: 'http' },
    { name: 'transport error', cacheEnabled: true, outcome: 'transport' },
    { name: 'response read error', cacheEnabled: true, outcome: 'read' },
  ];
  for (const scenario of persistentCases) {
    const scoped = new GarminClient({ ...config, cacheEnabled: scenario.cacheEnabled });
    const url = 'https://connectapi.garmin.com/userprofile-service/userprofile/personal-information';
    const key = `GET ${url}`;
    const stale = { marker: 'synthetic-existing-cache-entry' };
    const cached = new Map([[key, stale]]);
    const calls = { opens: 0, gets: 0, sets: 0, refreshes: 0, requests: [] };
    const storage = {
      get(method, requestUrl) { calls.gets++; return cached.get(`${method} ${requestUrl}`); },
      set(method, requestUrl, payload) { calls.sets++; cached.set(`${method} ${requestUrl}`, payload); },
      status() { return { enabled: true, path: 'synthetic-cache.sqlite', entries: cached.size }; },
    };
    scoped.getCache = () => { calls.opens++; return storage; };
    let credential = 'synthetic-A';
    scoped.getValidToken = async () => (scenario.cookie ? { jwt_web: credential } : { di_token: credential, di_refresh_token: 'synthetic-refresh', di_client_id: 'synthetic-client' });
    scoped.refreshToken = async () => { calls.refreshes++; return { di_token: 'synthetic-refreshed' }; };
    const error = new Error(`synthetic ${scenario.outcome} failure`);
    let phase = 'first';
    scoped.fetchWithRetry = async (requestUrl, init) => {
      calls.requests.push({ url: requestUrl, authorization: new Headers(init.headers).get(scenario.cookie ? 'Cookie' : 'Authorization') });
      if (phase === 'first') return Response.json({ marker: 'synthetic-fresh-A' });
      if (scenario.refresh && calls.refreshes === 0) return new Response('', { status: 401 });
      if (scenario.outcome === 'transport') throw error;
      if (scenario.outcome === 'read') {
        const response = new Response('', { status: 200 });
        response.text = async () => { throw error; };
        return response;
      }
      if (scenario.outcome === 'http') return Response.json({ message: 'synthetic unavailable' }, { status: 503 });
      return Response.json({ marker: 'synthetic-fresh-B' });
    };
    assert.deepEqual(await scoped.get('/userprofile-service/userprofile/personal-information'), { marker: 'synthetic-fresh-A' }, scenario.name);
    phase = 'second';
    if (!scenario.sameCredential) credential = 'synthetic-B';
    if (scenario.outcome === 'success') {
      assert.deepEqual(await scoped.get('/userprofile-service/userprofile/personal-information'), { marker: 'synthetic-fresh-B' }, scenario.name);
    } else if (scenario.outcome === 'http') {
      await assert.rejects(() => scoped.get('/userprofile-service/userprofile/personal-information'), /Garmin Connect API HTTP 503/, scenario.name);
    } else {
      await assert.rejects(() => scoped.get('/userprofile-service/userprofile/personal-information'), observed => observed === error, scenario.name);
    }
    assert.equal(calls.opens, 0, `${scenario.name}: authenticated payloads must not open persistent cache`);
    assert.equal(calls.gets, 0, `${scenario.name}: authenticated errors must not read fallback`);
    assert.equal(calls.sets, 0, `${scenario.name}: authenticated successes must not persist payloads`);
    assert.deepEqual([...cached.entries()], [[key, stale]], `${scenario.name}: existing cache entries stay untouched`);
    assert.equal((await scoped.cacheStatus()).enabled, false, `${scenario.name}: cache status must not report a persistent cache that authenticated reads never use`);
    assert.equal(calls.opens, 0, `${scenario.name}: cache status must not open persistent cache`);
    assert.equal(calls.refreshes, scenario.refresh ? 1 : 0, scenario.name);
    assert.deepEqual(calls.requests.map(r => r.url), Array(scenario.refresh ? 3 : 2).fill(url), scenario.name);
    assert.deepEqual(calls.requests.map(r => r.authorization), [
      scenario.cookie ? 'JWT_WEB=synthetic-A' : 'Bearer synthetic-A',
      scenario.cookie ? 'JWT_WEB=synthetic-B' : scenario.sameCredential ? 'Bearer synthetic-A' : 'Bearer synthetic-B',
      ...(scenario.refresh ? ['Bearer synthetic-refreshed'] : []),
    ], scenario.name);
  }
  // An old or mismatched region must stop before the first request,
  // including a forced refresh that rereads the file under its lock.
  for (const domain of [undefined, "garmin.cn", "invalid"]) {
    const path = join(dir, "unavailable.json");
    const record = JSON.stringify({ domain, di_token: "fixture", jwt_web: "fixture", di_refresh_token: "fixture", di_client_id: "fixture" });
    writeFileSync(path, record, {mode: 0o600});
    const mismatched = new GarminClient({ ...config, tokenPath: path });
    let sent = 0;
    mismatched.fetchWithRetry = async () => { sent++; return Response.json({}); };
    await assert.rejects(() => mismatched.get("/test"), /saved Garmin region/);
    await assert.rejects(() => mismatched.refreshToken(true), /saved Garmin region/);
    assert.equal(sent, 0);
    assert.equal(readFileSync(path, "utf8"), record);
  }
  const { configuredDomain } = await import("../dist/services/config.js");
  assert.throws(() => configuredDomain({GARMIN_DOMAIN: "china"}), /GARMIN_DOMAIN/);
  assert.throws(() => configuredDomain({GARMIN_IS_CN: "yes"}), /GARMIN_IS_CN/);
  assert.throws(() => configuredDomain({GARMIN_IS_CN: "true", GARMIN_DOMAIN: "garmin.com"}), /Conflicting/);
  assert.equal(configuredDomain({GARMIN_DOMAIN: "cn"}), "garmin.cn");
  assert.equal(configuredDomain({GARMIN_IS_CN: "false"}, "garmin.cn"), "garmin.com");

  // A cached name must never cross regions. An older profile request must
  // never write names into a session that signed in while the request ran.
  {
    const path = join(dir, "profile-region.json");
    const scoped = new GarminClient({ ...config, tokenPath: path });
    writeFileSync(path, JSON.stringify({ domain: "garmin.cn", display_name: "foreign-fixture" }), {mode: 0o600});
    await assert.rejects(() => scoped.getDisplayName(), /saved Garmin region/);
    const second = JSON.stringify({ domain: config.domain, di_token: "second-fixture", display_name: "second" });
    writeFileSync(path, JSON.stringify({ domain: config.domain, di_token: "first-fixture" }));
    scoped.getProfile = async () => {
      writeFileSync(path, second);
      return { displayName: "first", fullName: "First Fixture" };
    };
    await assert.rejects(() => scoped.getDisplayName(), /session changed/);
    assert.equal(readFileSync(path, "utf8"), second);
    assert.equal(await scoped.getDisplayName(), "second");
  }

  // Verify garmin.cn routes API, DI token refresh, and JWT web headers to *.garmin.cn.
  {
    const makeJwt = (exp) => {
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ client_id: 'cn-client', exp })).toString('base64url');
      return `${header}.${payload}.sig`;
    };
    const cnTokenPath = join(dir, 'tokens-cn.json');
    writeFileSync(cnTokenPath, JSON.stringify({
      domain: 'garmin.cn',
      di_token: makeJwt(1),
      di_refresh_token: 'cn-refresh',
      di_client_id: 'cn-client',
      jwt_web: 'cn-web-jwt'
    }), { mode: 0o600 });
    const cnCalls = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      cnCalls.push({ url, headers: new Headers(init.headers) });
      if (url.includes('diauth.garmin.cn/di-oauth2-service/oauth/token')) {
        return Response.json({
          access_token: makeJwt(Math.floor(Date.now() / 1000) + 3600),
          refresh_token: 'cn-refresh-rotated'
        });
      }
      return Response.json({ displayName: 'cn-fixture' });
    };
    try {
      const cnClient = new GarminClient({ ...config, tokenPath: cnTokenPath, domain: 'garmin.cn' });
      const profile = await cnClient.get('/userprofile-service/socialProfile');
      assert.equal(profile.displayName, 'cn-fixture');
      assert.equal(cnCalls.length, 2);
      assert.equal(cnCalls[0].url, 'https://diauth.garmin.cn/di-oauth2-service/oauth/token');
      assert.equal(cnCalls[1].url, 'https://connectapi.garmin.cn/userprofile-service/socialProfile');
      assert.equal(JSON.parse(readFileSync(cnTokenPath, 'utf8')).domain, 'garmin.cn');
      assert.equal(cnCalls[1].headers.get('origin'), 'https://connect.garmin.cn');
      assert.equal(cnCalls[1].headers.get('referer'), 'https://connect.garmin.cn/modern/');
      assert.equal(cnCalls[1].headers.get('di-backend'), 'connectapi.garmin.cn');
    } finally {
      globalThis.fetch = prevFetch;
    }
  }

  console.log(JSON.stringify({ ok: true, suite: 'endpoint-contracts', requests: requestedUrls.length, persistent_cases: persistentCases.length }, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  if (originalNoCache === undefined) delete process.env.GARMIN_NO_CACHE;
  else process.env.GARMIN_NO_CACHE = originalNoCache;
  rmSync(dir, { recursive: true, force: true });
}
