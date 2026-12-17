import assert from 'node:assert/strict';
import test from 'node:test';
import { DashboardDataCache } from '../src/dashboard/cache.ts';
import { dashboardKeys } from '../src/dashboard/keys.ts';

test('cache reuses fresh values and deduplicates concurrent requests', async () => {
  const cache = new DashboardDataCache(45_000);
  let calls = 0;
  let finish!: (value: string) => void;
  const loader = () => { calls += 1; return new Promise<string>((resolve) => { finish = resolve; }); };
  const first = cache.fetch(['dashboard', 'org-a', 'team'], loader);
  const second = cache.fetch(['dashboard', 'org-a', 'team'], loader);
  assert.equal(calls, 1);
  finish('members');
  assert.equal(await first, 'members');
  assert.equal(await second, 'members');
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-a', 'team']).data, 'members');
});

test('stale refresh and invalidation keep previous data visible', async () => {
  let now = 0;
  const cache = new DashboardDataCache(10, () => now);
  const key = ['dashboard', 'org-a', 'overview', 'plans', '7d'] as const;
  await cache.fetch(key, async () => 'previous');
  now = 11;
  let finish!: (value: string) => void;
  const refresh = cache.fetch(key, () => new Promise<string>((resolve) => { finish = resolve; }));
  assert.equal(cache.getSnapshot<string>(key).data, 'previous');
  assert.equal(cache.getSnapshot<string>(key).isFetching, true);
  finish('fresh');
  assert.equal(await refresh, 'fresh');
  assert.equal(cache.getSnapshot<string>(key).isInvalidated, false);
  cache.invalidate(['dashboard', 'org-a', 'overview']);
  assert.equal(cache.getSnapshot<string>(key).data, 'fresh');
  assert.equal(cache.getSnapshot<string>(key).isInvalidated, true);
});

test('cache is isolated by organization and clear removes session data', async () => {
  const cache = new DashboardDataCache();
  await cache.fetch(['dashboard', 'org-a', 'team'], async () => 'a');
  await cache.fetch(['dashboard', 'org-b', 'team'], async () => 'b');
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-a', 'team']).data, 'a');
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-b', 'team']).data, 'b');
  cache.clear();
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-a', 'team']).data, undefined);
});

test('cache removes only entries matching a prefix', async () => {
  const cache = new DashboardDataCache();
  const historyPrefix = ['dashboard', 'org-a', 'conversation-messages', 'member-a'] as const;
  await cache.fetch([...historyPrefix, 'latest'], async () => 'latest');
  await cache.fetch([...historyPrefix, 'older-cursor'], async () => 'older');
  await cache.fetch(['dashboard', 'org-a', 'monitoring', 'activity'], async () => 'activity');
  await cache.fetch(['dashboard', 'org-b', 'conversation-messages', 'member-a', 'latest'], async () => 'other organization');

  cache.remove(historyPrefix);

  assert.equal(cache.getSnapshot<string>([...historyPrefix, 'latest']).data, undefined);
  assert.equal(cache.getSnapshot<string>([...historyPrefix, 'older-cursor']).data, undefined);
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-a', 'monitoring', 'activity']).data, 'activity');
  assert.equal(cache.getSnapshot<string>(['dashboard', 'org-b', 'conversation-messages', 'member-a', 'latest']).data, 'other organization');
});

test('an in-flight response does not repopulate entries removed by prefix', async () => {
  const cache = new DashboardDataCache();
  const key = ['dashboard', 'org-a', 'conversation-messages', 'member-a', 'latest'] as const;
  let finish!: (value: string) => void;
  const request = cache.fetch(key, () => new Promise<string>((resolve) => { finish = resolve; }));

  cache.remove(['dashboard', 'org-a', 'conversation-messages', 'member-a']);
  finish('late response');
  assert.equal(await request, 'late response');
  assert.equal(cache.getSnapshot<string>(key).data, undefined);
});

test('an invalidation during an in-flight request triggers one trailing refresh', async () => {
  const cache = new DashboardDataCache();
  const key = ['dashboard', 'org-a', 'overview', 'plans', '7d'] as const;
  let calls = 0;
  const pending: Array<(value: string) => void> = [];
  const load = () => {
    calls += 1;
    return new Promise<string>((resolve) => pending.push(resolve));
  };
  const result = cache.fetch(key, load);
  cache.invalidate(['dashboard', 'org-a', 'overview']);
  pending.shift()?.('outdated');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2);
  pending.shift()?.('current');
  assert.equal(await result, 'current');
  assert.equal(cache.getSnapshot<string>(key).isInvalidated, false);
});

test('overview plans and usage keys are independently scoped by organization and custom range', () => {
  const plans = dashboardKeys.overviewPlans('org-a', '7d');
  const usage = dashboardKeys.overviewUsage('org-a', '15d');
  const custom = dashboardKeys.overviewPlans('org-a', { from: '2026-09-01', to: '2026-09-15' });
  assert.notDeepEqual(plans, usage);
  assert.notDeepEqual(plans, custom);
  assert.equal(plans[1], 'org-a');
  assert.equal(usage[1], 'org-a');
  assert.equal(custom[1], 'org-a');
});

test('overview sections with the same period share one endpoint request', async () => {
  const cache = new DashboardDataCache();
  const requestKey = ['dashboard', 'org-a', 'overview', 'request', '7d'] as const;
  const plansKey = ['dashboard', 'org-a', 'overview', 'plans', '7d'] as const;
  const usageKey = ['dashboard', 'org-a', 'overview', 'usage', '7d'] as const;
  let calls = 0;
  let finish!: (value: { plans: string; usage: string }) => void;
  const loader = () => { calls += 1; return new Promise<{ plans: string; usage: string }>((resolve) => { finish = resolve; }); };
  const plans = cache.fetch(plansKey, loader, false, requestKey);
  const usage = cache.fetch(usageKey, loader, false, requestKey);
  assert.equal(calls, 1);
  finish({ plans: 'plans', usage: 'usage' });
  assert.deepEqual(await Promise.all([plans, usage]), [
    { plans: 'plans', usage: 'usage' }, { plans: 'plans', usage: 'usage' },
  ]);
});

test('monitoring sections for one member and period share one endpoint request', async () => {
  const cache = new DashboardDataCache();
  const keys = [
    ['dashboard', 'org-a', 'monitoring', 'member-a', 'plans', '7d'],
    ['dashboard', 'org-a', 'monitoring', 'member-a', 'activity', '7d'],
    ['dashboard', 'org-a', 'monitoring', 'member-a', 'objections', '7d'],
  ] as const;
  const requestKey = ['dashboard', 'org-a', 'monitoring', 'request', 'member-a', '7d'] as const;
  let calls = 0;
  let finish!: (value: string) => void;
  const loader = () => {
    calls += 1;
    return new Promise<string>((resolve) => { finish = resolve; });
  };
  const requests = keys.map((key) => cache.fetch(key, loader, false, requestKey));
  assert.equal(calls, 1);
  finish('aggregate');
  assert.deepEqual(await Promise.all(requests), ['aggregate', 'aggregate', 'aggregate']);
});

test('all temporal monitoring cards share the selected period while cache stays isolated by period', async () => {
  const cache = new DashboardDataCache();
  const organizationId = 'org-global-period';
  const membershipId = 'member-global-period';
  const sections = ['plans', 'activity', 'objections'] as const;
  let calls = 0;
  const loadPeriod = (period: '7d' | '15d' | '30d') => Promise.all(sections.map((section) => cache.fetch(
    dashboardKeys.monitoringSection(organizationId, membershipId, section, period),
    async () => { calls += 1; return period; },
    false,
    dashboardKeys.monitoringRequest(organizationId, membershipId, period),
  )));

  assert.deepEqual(await loadPeriod('7d'), ['7d', '7d', '7d']);
  assert.deepEqual(await loadPeriod('15d'), ['15d', '15d', '15d']);
  assert.deepEqual(await loadPeriod('30d'), ['30d', '30d', '30d']);
  assert.equal(calls, 3);
  for (const section of sections) {
    assert.equal(cache.getSnapshot<string>(dashboardKeys.monitoringSection(organizationId, membershipId, section, '7d')).data, '7d');
    assert.equal(cache.getSnapshot<string>(dashboardKeys.monitoringSection(organizationId, membershipId, section, '15d')).data, '15d');
    assert.equal(cache.getSnapshot<string>(dashboardKeys.monitoringSection(organizationId, membershipId, section, '30d')).data, '30d');
  }
  assert.notDeepEqual(
    dashboardKeys.monitoringRequest(organizationId, membershipId, '7d'),
    dashboardKeys.monitoringRequest(organizationId, membershipId, '30d'),
  );
});

test('a watched family refetches every cached period and keeps old values while requests are pending', async () => {
  const cache = new DashboardDataCache();
  const keys = [
    ['dashboard', 'org-a', 'overview', 'plans', '7d'],
    ['dashboard', 'org-a', 'overview', 'usage', '30d'],
  ] as const;
  const calls = new Map<string, number>();
  const pending: Array<(value: string) => void> = [];
  for (const key of keys) {
    const id = JSON.stringify(key);
    await cache.fetch(key, () => {
      calls.set(id, (calls.get(id) ?? 0) + 1);
      if (calls.get(id) === 1) return Promise.resolve('previous');
      return new Promise<string>((resolve) => pending.push(resolve));
    });
  }
  const unwatch = cache.watch(['dashboard', 'org-a', 'overview']);
  cache.invalidate(['dashboard', 'org-a', 'overview']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(keys.map((key) => calls.get(JSON.stringify(key))), [2, 2]);
  assert.deepEqual(keys.map((key) => cache.getSnapshot<string>(key).data), ['previous', 'previous']);
  assert.deepEqual(keys.map((key) => cache.getSnapshot<string>(key).isFetching), [true, true]);
  pending.forEach((resolve) => resolve('current'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(keys.map((key) => cache.getSnapshot<string>(key).data), ['current', 'current']);
  unwatch();
});

test('an inactive stale variant renders previous data and refreshes when the user returns', async () => {
  const cache = new DashboardDataCache();
  const key = ['dashboard', 'org-a', 'overview', 'plans', '30d'] as const;
  await cache.fetch(key, async () => 'before leaving the tab');
  cache.invalidate(['dashboard', 'org-a', 'overview']);
  assert.equal(cache.getSnapshot<string>(key).data, 'before leaving the tab');
  let finish!: (value: string) => void;
  const returning = cache.fetch(key, () => new Promise<string>((resolve) => { finish = resolve; }));
  assert.equal(cache.getSnapshot<string>(key).data, 'before leaving the tab');
  assert.equal(cache.getSnapshot<string>(key).isFetching, true);
  finish('updated while away');
  assert.equal(await returning, 'updated while away');
  assert.equal(cache.getSnapshot<string>(key).isInvalidated, false);
});
