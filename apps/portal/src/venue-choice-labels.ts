export function venueChoiceLabels(venues: {venueId: string; venueName?: string}[], unnamed: string) {
 const counts = new Map<string, number>();
 for (const {venueName} of venues) {
  if (venueName) counts.set(venueName, (counts.get(venueName) ?? 0) + 1);
 }
 return venues.map(({venueId, venueName}) =>
  venueName && counts.get(venueName) === 1 ? venueName : `${venueName ?? unnamed} · ${venueId.slice(0, 8)}`);
}
