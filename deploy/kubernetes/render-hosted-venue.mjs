import { readFileSync } from 'node:fs';

const template = new URL('./hosted-venue-local.yaml', import.meta.url);

export function renderHostedVenue(venueKey) {
  if (typeof venueKey !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(venueKey)) {
    throw new Error('Use a venue key of 1 to 50 lowercase letters, digits or hyphens, starting and ending with a letter or digit.');
  }
  const namespace = `hosted-venue-${venueKey}`;
  const manifest = JSON.parse(readFileSync(template, 'utf8'));
  for (const item of manifest.items) {
    if (item.kind === 'Namespace') item.metadata.name = namespace;
    if (item.metadata.namespace) item.metadata.namespace = namespace;
  }
  return manifest;
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw new Error('Supply exactly one venue key.');
    console.log(JSON.stringify(renderHostedVenue(process.argv[2])));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
