import { readFileSync } from 'node:fs';

const template = new URL('./hosted-venue-local.yaml', import.meta.url);
const hoursPerWeek = 168;
const venueKeyPattern = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const validVenueKey = key => typeof key === 'string' && venueKeyPattern.test(key);
const validLoad = load => Number.isSafeInteger(load) && load >= 0;
const validProfile = profile => Array.isArray(profile) && profile.length === hoursPerWeek && Array.from(profile).every(validLoad);

function chooseWorker(venueKey, placement) {
  const { workers, existing, profile, capacity, spareRoom } = placement ?? {};
  if (!Array.isArray(workers) || workers.length === 0 || new Set(workers).size !== workers.length ||
      !Array.from(workers).every(worker => typeof worker === 'string' && /^[a-z0-9](?:[a-z0-9.-]{0,61}[a-z0-9])?$/.test(worker))) {
    throw new Error('Placement needs unique worker hostnames.');
  }
  if (!validLoad(capacity) || !validLoad(spareRoom) || spareRoom > capacity || !validProfile(profile) || !Array.isArray(existing)) {
    throw new Error('Placement needs a weekly load profile, capacity, spare room and existing venue assignments.');
  }

  const loads = new Map(workers.map(worker => [worker, Array(hoursPerWeek).fill(0)]));
  const placed = new Set([venueKey]);
  for (const venue of existing) {
    const workerLoad = loads.get(venue?.worker);
    if (!workerLoad || !validVenueKey(venue.venueKey) || !validProfile(venue.profile)) {
      throw new Error('Placement needs a valid key, worker and weekly load profile for each existing venue.');
    }
    if (placed.has(venue.venueKey)) throw new Error(`Venue ${venue.venueKey} is already placed or listed more than once.`);
    placed.add(venue.venueKey);
    for (let hour = 0; hour < hoursPerWeek; hour++) workerLoad[hour] += venue.profile[hour];
  }

  const limit = capacity - spareRoom;
  const candidates = [];
  for (const worker of workers.toSorted()) {
    const current = loads.get(worker);
    const peak = Math.max(...current.map((load, hour) => load + profile[hour]));
    if (peak > limit) continue;
    const overlap = current.filter((load, hour) => load > 0 && profile[hour] > 0).length;
    candidates.push({ worker, peak, overlap });
  }
  // The stable sort keeps hostname order when both load scores tie.
  candidates.sort((left, right) => left.overlap - right.overlap || left.peak - right.peak);
  if (candidates.length === 0) throw new Error('No worker has room for this venue in every hour.');
  return candidates[0].worker;
}

export function renderHostedVenue(venueKey, placement) {
  if (!validVenueKey(venueKey)) {
    throw new Error('Use a venue key of 1 to 50 lowercase letters, digits or hyphens, starting and ending with a letter or digit.');
  }
  const worker = placement === undefined ? undefined : chooseWorker(venueKey, placement);
  const namespace = `hosted-venue-${venueKey}`;
  const manifest = JSON.parse(readFileSync(template, 'utf8'));
  for (const item of manifest.items) {
    if (item.kind === 'Namespace') item.metadata.name = namespace;
    if (item.metadata.namespace) item.metadata.namespace = namespace;
    if (worker && item.kind === 'StatefulSet') {
      item.spec.template.spec.nodeSelector = { 'kubernetes.io/hostname': worker };
    }
  }
  return manifest;
}

if (import.meta.main) {
  try {
    const [, , venueKey, placementFile, extra] = process.argv;
    if (!venueKey || extra !== undefined) throw new Error('Supply one venue key and optionally a placement JSON file.');
    const placement = placementFile === undefined ? undefined : JSON.parse(readFileSync(placementFile, 'utf8'));
    console.log(JSON.stringify(renderHostedVenue(venueKey, placement)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
