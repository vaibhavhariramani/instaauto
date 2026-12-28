// Records the sample account of a running mock-mode server into the web demo's fixtures.
//
//   docker compose up -d
//   node scripts/record-demo.mjs http://localhost:8080
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sampleAccount } from './sample-account.mjs';

const origin = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const output = fileURLToPath(new URL('../apps/web/src/demo/fixtures.json', import.meta.url));
let token;

async function api(path, init = {}) {
  const res = await fetch(`${origin}/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return res.json();
}

const session = await api('/auth/login', {
  method: 'POST',
  body: JSON.stringify(sampleAccount),
});
token = session.accessToken;

const accounts = await api('/instagram');
const account = accounts[0].id;
const automations = await api('/automation');
const conversations = await api(`/conversations/${account}`);

const insights = {};
for (const { id } of automations) insights[id] = await api(`/automation/${id}/insights`);
const threads = {};
for (const { id } of conversations) {
  threads[id] = (await api(`/conversations/${account}/${id}`)).messages;
}

const data = {
  recordedAt: new Date().toISOString(),
  origin,
  user: session.user,
  accounts,
  reels: await api(`/instagram/${account}/reels`),
  posts: await api(`/instagram/${account}/posts`),
  stories: await api(`/instagram/${account}/stories`),
  comments: await api(`/instagram/${account}/comments`),
  automations,
  capabilities: await api('/automation/capabilities'),
  insights,
  templates: await api('/templates'),
  messages: (await api('/messages?page=1&pageSize=100&status=ALL')).items,
  conversations,
  threads,
  leads: await api('/leads'),
  notifications: (await api('/notifications?page=1')).items,
  dashboard: await api('/analytics/dashboard'),
  analytics: {
    daily: await api('/analytics?range=daily'),
    weekly: await api('/analytics?range=weekly'),
    monthly: await api('/analytics?range=monthly'),
  },
};

await writeFile(output, `${JSON.stringify(data, null, 1)}\n`);
console.log(`Recorded ${automations.length} automations to ${output}`);
