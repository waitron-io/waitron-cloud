import { createHash } from 'node:crypto';
import contract from '../aws/contracts/p1-roles-v1.json' with { type: 'json' };

const pinnedImage = /^[a-z0-9][a-z0-9.-]*(?::[0-9]+)?\/[a-z0-9]+(?:(?:[._/]|__|-+)[a-z0-9]+)*@sha256:[a-f0-9]{64}$/;

export function renderDeployment(infrastructure, release) {
  const cells = Object.keys(infrastructure?.cells ?? {});
  if (infrastructure?.version !== 1 || infrastructure.scope !== 'country' || infrastructure.country !== 'es'
      || cells.length !== 1 || cells[0] !== 'es-01') {
    throw new Error('Select es-01 infrastructure with deploy/aws/handoff.mjs');
  }

  const source = release?.images ?? {};
  if (release?.version !== 1 || Object.keys(release).length !== 2
      || Object.keys(source).length !== contract.roles.length
      || Object.entries(source).some(([role, image]) => !contract.roles.includes(role)
        || typeof image !== 'string' || !pinnedImage.test(image))
      || source.api !== source.portal) {
    throw new Error('Invalid release images: pin all P1 roles by digest and use the API image for the portal');
  }

  const images = Object.fromEntries(contract.roles.map(role => [role, source[role]]));
  const files = [{ path: 'release.json', contents: `${JSON.stringify({ version: 1, images }, null, 2)}\n` }];
  const treeDigest = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { files, treeDigest };
}
