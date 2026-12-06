/**
 * Plain-English glossary. Every jargon term used in the UI should live here so
 * <Explain term="..."> always has a one-sentence answer.
 */
export const GLOSSARY: Record<string, string> = {
  llm: 'Large language model: the kind of AI that reads and writes text (e.g. Gemini).',
  fixture: 'A saved AI answer, replayed instead of calling the AI again, so the demo works offline.',
  cache: 'A saved copy of an earlier answer so repeat clicks are instant and free.',
  'free tier': 'The no-cost plan of a cloud service, with usage limits.',
  eval: 'A repeatable test that measures how well the agent does, in numbers.',
  grounding: 'Making the AI base its answer on real data or search results instead of guessing.',
  auc: 'A 0–100% score for how well a model ranks the “yes” cases above the “no” cases (50% = coin flip).',

  icp: 'Ideal customer profile: how closely a restaurant matches the kind of business that buys and keeps a restaurant POS.',
  'icp score': 'A 0–100 score: 75% business fit (outlets, price, popularity, rating, menu breadth, bookings) plus 25% tech-readiness.',
  'fit score': 'The business-fit half of the ICP score: outlets, price, popularity, rating, menu breadth and table bookings, using whichever of these the source lists.',
  points: 'Each part of the score is first turned into 0–100 points (e.g. votes become a percentile in the city), then weighted.',
  'ask the coach': 'Ask a question about this restaurant before a visit. Questions asking for phone numbers, invented facts, stereotypes or discounts are blocked before any AI runs.',
  tier: 'A = best fit, visit first (score 68+). B = good fit, visit when nearby (52–67). C = weak fit for now.',
  'a-tier': 'Restaurants scoring 68 or more out of 100: the best fit for a restaurant POS. Reps visit these first.',
  'tech-readiness': 'How likely the restaurant already uses restaurant tech, predicted from its profile (Bangalore) or its online footprint (Gulf).',
  propensity: 'The model’s probability that a restaurant already takes online orders, learnt from similar restaurants. It never looks at the online-order field itself.',
  lift: 'How many times more common something is in one group than another, e.g. tech-ready restaurants in A-tier vs C-tier.',
  chain: 'A restaurant name seen at 3 or more addresses in the city (or with an OpenStreetMap brand tag). One sale can cover every outlet.',
  segment: 'The kind of outlet: QSR, casual dining, café, cloud kitchen / delivery, fine dining or bar / pub. Each has different pains.',
  'cloud kitchen': 'A delivery-only kitchen with no dining room: orders come through apps such as Zomato or Swiggy.',
  qsr: 'Quick-service restaurant: counter service, fast turnover (burgers, rolls, quick bites).',
  potential: 'The sum of the ICP scores of a territory’s A- and B-tier restaurants: how much good business a rep can chase there.',
  territory: 'The set of neighbourhoods one rep owns. BeatPlan balances territories by potential, so every rep gets a fair share.',
  'balance cv': 'Coefficient of variation: how unequal the reps’ potential is, as a % of the average. 0% = perfectly equal; under 15% is the target.',
  compactness: 'Average distance, weighted by potential, from each area to the centre of its rep’s territory. Lower = tighter territories and shorter drives; evening out potential usually costs a little compactness.',
  'naive split': 'The simple alternative: cut the city into compact areas by geography alone, ignoring where the good restaurants are.',
  'beat plan': 'A rep’s Monday–Friday visit plan: which restaurants, in what order, at what time.',
  'route km': 'Kilometres driven in a day from the rep’s start point through every stop. Estimated plans use straight lines; road plans use real roads.',
  'drive minutes': 'Estimated driving time: straight-line km × 1.4 for road detours, at a typical city speed, plus a few minutes to park at each stop.',
  estimated: 'Planned with straight-line distances and a 2-opt heuristic, because no road-network key is set yet.',
  'road network': 'Planned and measured on real roads by OpenRouteService (VROOM optimiser + directions).',
  '2-opt': 'A classic route-improvement trick: keep swapping two legs of the route while it gets shorter.',
  'street-matched': 'The pin sits on the restaurant’s street, building or the venue itself, found once by an OpenStreetMap address lookup.',
  approximate: 'Zomato gives only the neighbourhood, so the pin is a fixed spot within about 600 m of the neighbourhood centre.',
  'match rate': 'Share of beat-plan addresses that Nominatim could place on their street, building or venue.',
  'source coordinates': 'The position that comes with the source data: Foursquare for Riyadh, OpenStreetMap for the UAE cities.',
  'pin set': 'Which positions the day was planned on: street-matched where found (the real plan) or approximate pins only (to show what street matching is worth).',
  'a-tier penetration': 'Share of a rep’s A-tier restaurants that got at least one visit this month.',
  'months to cover': 'How long until every target restaurant has had a first visit, given the reps, visits per day and travel time.',
  'market multiplier': 'If you think the data lists only part of the market (OpenStreetMap is incomplete), scale the counts up.',
  'visits to close': 'Visits an interested restaurant needs before it decides: first visit, demo, then close.',
  ramp: 'Months a new rep needs to reach full speed. Month 1 counts at half speed with a 2-month ramp.',
  'de-duplication': 'Zomato lists the same restaurant once per listing type, so rows are merged on name + address before scoring.',
  overpass: 'The free query service for OpenStreetMap data, used once to pull UAE restaurants.',
  nominatim: 'OpenStreetMap’s free address search, used once (1 request per second) to place localities and beat addresses.',
  ors: 'OpenRouteService: free road routing and route optimisation on OpenStreetMap roads.',
  'machine-written': 'Written by AI or rules and not yet checked by a fluent reader.',
};

export function explain(term: string): string | undefined {
  return GLOSSARY[term.trim().toLowerCase()];
}
