import assert from 'node:assert/strict';
import { renderDeployment } from './render.mjs';

export const rehearsalRoles = ['api', 'registration-worker', 'monitor-worker', 'remote-reconciler', 'remote-gateway'];
export const workloadRoles = Object.fromEntries(rehearsalRoles.map(role => [role, `arn:aws:iam::111122223333:role/waitron-es-es-01-${role}`]));
export const infrastructure = {
  version: 1, scope: 'country', country: 'es', workload_roles: workloadRoles,
  cells: { 'es-01': { ingress: { dns_name: 'spain-ingress.example.test', udp_ports: [51820] } } },
  database: { endpoint: 'db.eu-south-2.rds.amazonaws.com', port: 5432, name: 'cloud_es' },
};
export const runtime = `registry.example.test/waitron-cloud/runtime@sha256:${'a'.repeat(64)}`;
export const verifier = `registry.example.test/waitron-cloud/backup-verifier@sha256:${'b'.repeat(64)}`;
export const release = { version: 1, images: {
  api: runtime, portal: runtime, 'registration-worker': runtime, 'backup-worker': runtime,
  'backup-verifier': verifier, 'remote-gateway': runtime, 'remote-reconciler': runtime, 'monitor-worker': runtime,
} };

export function readManifest(files, path) {
  const file = files.find(file => file.path === path);
  assert.ok(file, `the render must include ${path}`);
  return JSON.parse(file.contents);
}

export const renderSpain = (handoff = infrastructure) => renderDeployment(handoff, release);
