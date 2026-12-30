
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capabilityReceipts, createCapabilityCatalog, createEmployeeMethodIndex, createSkillExperience, EVENT_TYPES } from '../lib/skills-experience.mjs';

const emp = 'dsh-default-06', reviewer = 'dsh-default-05', stranger = 'dsh-default-02';
const scope = { employeeId: emp, groupId: 'group-a', projectId: null, taskId: 'task-aa', sessionId: 'sess-aa' };
const next = { ...scope, groupId: 'group-b', taskId: 'task-bb', sessionId: 'sess-bb' };
const method = { signals: '抽样 缺失值', practice: '先对比数据分布', verification: '复核每类计数', exception: '空表先补源数据' };
function setup(options = {}) {
  const state = {
    employees: [
      { id: emp, role: '分析师', profile: { skillPreferences: { enabled: [], disabled: ['disabled-skill'] } } },
      { id: reviewer }, { id: stranger },
    ],
    groups: [{ id: 'group-a' }, { id: 'group-b' }],
    projects: [],
    sessions: [
      { id: scope.sessionId, employeeId: emp, groupId: scope.groupId, projectId: null },
      { id: next.sessionId, employeeId: emp, groupId: next.groupId, projectId: null },
      { id: 'sess-other', employeeId: emp, groupId: scope.groupId, projectId: null },
    ],
    tasks: [
      { id: scope.taskId, employeeId: emp, groupId: scope.groupId, projectId: null, sessionId: scope.sessionId },
      { id: next.taskId, employeeId: emp, groupId: next.groupId, projectId: null, sessionId: next.sessionId },
    ],
    events: [], experiences: [],
  };
  const service = createSkillExperience({
    store: {
      read: () => structuredClone(state),
      listExperiences: () => structuredClone(state.experiences),
      invalidateExperience: (id) => {
        const item = state.experiences.find(row => row.id === id);
        item.status = 'inactive';
        return item;
      },
      addExperience: (input) => {
        const item = { ...input, status: 'active', updatedAt: Date.now() };
        state.experiences.push(item);
        return item;
      },
    }, ...options,
  });
  return { state, service };
}

test('上岗只使用执行者目录，区分实际可见技能与仅发现工具', () => {
  const skills = createCapabilityCatalog({
    listSkills: (binding) => {
      assert.equal(binding.sessionId, scope.sessionId);
      return ['dataset-health-audit', 'skill-aa', 'skill-bb', 'skill-cc', 'skill-dd', 'disabled-skill', { id: 'disk-only', available: false }];
    },
    listTools: () => [
      { id: 'extractor', status: 'discovered' }, { id: 'renderer', status: 'callable' },
      { id: 'recount', status: 'used' }, { id: 'optional-import', status: 'failed' },
    ],
  });
  const { service } = setup({ skills });
  const result = service.buildOnboarding({
    ...scope, requirement: '抽样', requiredSkillIds: ['dataset-health-audit', 'disk-only', 'disabled-skill', 'missing-aa'],
    suggestedSkillIds: ['skill-aa', 'skill-bb', 'skill-cc', 'skill-dd'],
  });
  assert.deepEqual(result.skills.required, ['dataset-health-audit']);
  assert.deepEqual(result.skills.requiredMissing, ['disk-only', 'disabled-skill', 'missing-aa']);
  assert.deepEqual(result.skills.recommended, ['skill-aa', 'skill-bb', 'skill-cc']);
  assert.deepEqual(result.capabilities.map(x => x.status), ['discovered', 'callable', 'used', 'failed']);
  assert.equal(setup().service.buildOnboarding({ ...scope, requirement: '抽样' }).skills.unavailable, true);
});

test('同会话、任务和调用号的明确结果才更新技能加载，挂起不当成功', () => {
  const { service, state } = setup({ skills: createCapabilityCatalog({ listSkills: () => ['dataset-health-audit'] }) });
  const input = { ...scope, skillId: 'dataset-health-audit', callId: 'call-aaa' };
  const event = (id, type, outcome, sessionId = scope.sessionId, callId = input.callId) =>
    ({ id, type, taskId: scope.taskId, sessionId, actorEmployeeId: emp, data: { skillId: input.skillId, callId, outcome } });
  state.events.push(event('ev-pending', EVENT_TYPES.loadRequested));
  state.events.push(event('ev-other', EVENT_TYPES.load, 'loaded', 'sess-other'));
  state.events.push(event('ev-call', EVENT_TYPES.load, 'loaded', scope.sessionId, 'call-bbb'));
  assert.equal(service.discover(input).skills[0].state, 'pending');
  assert.equal(service.recordLoad(input).code, 'ENOEVIDENCE');
  state.events.push(event('ev-failed', EVENT_TYPES.loadFailed, 'failed'));
  assert.equal(service.discover(input).skills[0].state, 'failed');
  assert.equal(service.recordLoad({ ...input, status: 'failed' }).ok, true);
  state.events.push(event('ev-loaded', EVENT_TYPES.load, 'loaded'));
  assert.equal(service.discover(input).skills[0].state, 'loaded');
  assert.equal(service.recordLoad(input).ok, true);
});

test('运行凭据不读取正文；缺结果、明确失败及确认成功分开', () => {
  const ev = (type, data, sessionId = scope.sessionId) => ({ type, sessionId, data: { ...data, taskId: scope.taskId } });
  const rows = capabilityReceipts([
    ev('tool/call', { name: 'skill', callId: 'call-1', skillId: 'dataset-health-audit' }),
    ev('tool/call', { name: 'render', callId: 'call-2' }),
    ev('tool/call', { name: 'extractor', callId: 'call-3' }),
    ev('tool/result', { message: { toolCallId: 'call-1', isError: false } }, next.sessionId),
    ev('tool/result', { message: { toolCallId: 'call-2', isError: true } }),
    ev('tool/result', { message: { toolCallId: 'call-3', isError: false, content: 'not exposed' } }),
  ], scope);
  assert.deepEqual(rows.map(x => x.status), ['pending', 'failed', 'used']);
  assert.ok(!JSON.stringify(rows).includes('not exposed'));
});

test('上岗经验最多三条、500 字且不跨范围或带未确认助手候选', () => {
  const { service } = setup();
  for (let i = 0; i < 4; i++) service.add({ ...scope, id: 'own-' + i, text: '抽样：' + '甲'.repeat(110) + i });
  service.add({ ...scope, id: 'unconfirmed-assistant', text: '抽样 待审核', assistantEmployeeId: stranger });
  service.add({ ...next, id: 'other-scope', text: '抽样 另群' });
  const result = service.buildOnboarding({ ...scope, requirement: '抽样' });
  assert.equal(result.experienceRefs.length, 3);
  assert.ok([...result.experienceText].length <= 500 && !/待审核|另群/.test(result.experienceText));
});

test('跨群方法仅分享核验后的方法，同员工和 Profile 隔离、持久去重、可撤销', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wg-onboard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const index = createEmployeeMethodIndex({ root, profileId: 'profile-a' });
  let verified = false;
  const { service, state } = setup({ employeeMethods: index, verifyMethod: () => verified });
  const record = service.add({ ...scope, id: 'accepted-aa', text: '抽样 的项目原文不跨群' }).experience;
  const request = { ...scope, experienceId: record.id, callId: 'review-aa', reviewerEmployeeId: reviewer, method };
  assert.equal((await service.publishMethod(request)).code, 'ENOEVIDENCE');
  const evidence = {
    id: 'signed-aa', type: EVENT_TYPES.accepted, taskId: scope.taskId,
    sessionId: scope.sessionId, actorEmployeeId: reviewer,
    data: { employeeId: emp, reviewerEmployeeId: reviewer, experienceIds: [record.id], callId: request.callId, outcome: true },
  };
  state.events.push(evidence);
  assert.equal((await service.publishMethod(request)).code, 'EUNVERIFIED');
  verified = true;
  await assert.rejects(service.publishMethod({ ...request, method: { ...method, practice: '保留 C:\\host\\版.xlsx' } }), { code: 'ESENSITIVE' });
  const out = await service.publishMethod(request);
  assert.equal(out.ok, true);
  assert.equal((await service.publishMethod(request)).deduped, true);
  assert.equal(index.list(stranger, '抽样').length, 0);
  assert.equal(createEmployeeMethodIndex({ root, profileId: 'profile-b' }).list(emp, '抽样').length, 0);
  assert.equal(createEmployeeMethodIndex({ root, profileId: 'profile-a' }).list(emp, '抽样')[0].id, out.id);
  const onboard = service.buildOnboarding({ ...next, requirement: '数据抽样', text: '抽样' });
  assert.deepEqual(onboard.experienceRefs.map(x => x.id), [out.id]);
  assert.equal(onboard.experienceRefs[0].verifiedTasks,1);
  const another={employeeId:emp,groupId:'other-group',experienceId:'second',eventId:'proof-two',method};
  assert.equal(index.publishVerified(another).verifiedTasks,2);
  assert.equal(index.publishVerified(another).verifiedTasks,2);
  assert.equal(createEmployeeMethodIndex({root,profileId:'profile-a'}).list(emp,'抽样')[0].verifiedTasks,2);
  assert.equal(index.revokeOriginVerified(emp,'other-group','second').affected,1);
  assert.equal(index.list(emp,'抽样')[0].verifiedTasks,1);
  assert.ok(onboard.experienceText.includes('先对比数据分布') && !onboard.experienceText.includes('项目原文'));
  assert.equal(service.invalidate(record.id, scope).ok, true);
  assert.equal(index.list(emp, '抽样').length, 0);
  const direct = index.publishVerified({ employeeId: emp, groupId: scope.groupId, experienceId: 'sep-aa', eventId: 'signed-bb', method: { ...method, practice: '再次比较缺失比例' } });
  assert.equal(index.revokeVerified(emp, direct.id).ok, true);
  assert.equal(index.list(emp, '抽样').length, 0);
});

test('未经主管确认的助手经验不能成为跨群方法', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wg-helpers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const index = createEmployeeMethodIndex({ root, profileId: 'profile-c' });
  const { service } = setup({ employeeMethods: index, verifyMethod: () => true });
  const record = service.add({ ...scope, id: 'assistant-aa', text: '抽样 建议', assistantEmployeeId: stranger }).experience;
  const result = await service.publishMethod({ ...scope, experienceId: record.id, callId: 'review-aa', reviewerEmployeeId: reviewer, method });
  assert.equal(result.code, 'ESCOPE');
  assert.equal(index.list(emp, '抽样').length, 0);
});
