/**
 * The ONE file you edit to turn the starter into a new app.
 * Everything on Home / How-it-works / footer reads from here.
 */
export const APP = {
  name: 'BeatPlan',
  tagline: 'Which restaurants should my reps visit this week, in what order, with what pitch? Bangalore today; Riyadh and the UAE beyond Dubai next.',
  repoUrl: 'https://github.com/YOUR-USER/beatplan',
  problem: 'Field reps selling restaurant software waste their days on weak leads and zig-zag routes, and nobody knows how many reps a new Gulf city needs.',
  agent: 'BeatPlan scores every restaurant for fit, splits the city into fair rep territories, plans each rep’s Monday–Friday route, writes a pitch per stop (Arabic too), and sizes a GCC launch.',
  dataNote: {
    source: 'Kaggle “Zomato Bangalore Restaurants” (2019 listings), Kaggle “Riyadh Restaurants 20K” (Foursquare-derived, 2021) and OpenStreetMap restaurants for Abu Dhabi, Sharjah, Al Ain, Ras Al Khaimah and Ajman (one-off Overpass pull).',
    license: 'Public listing data, licences as stated on each Kaggle page; map data © OpenStreetMap contributors (ODbL 1.0). MIT code.',
    real: 'Restaurants, ratings, votes, cuisines and positions come from those sources. Bangalore localities and beat-plan addresses were geocoded once with Nominatim; addresses it could not place keep an “approximate” pin. ICP scores, territories and routes are computed offline.',
    simulated: 'Field visits for November 2026 are a simulated demo history (labelled everywhere). “Chain” is inferred from name frequency or the OSM brand tag. OSM coverage of UAE cities is incomplete. Pitches and memos use saved example answers unless AI_MODE=live. Phone numbers are never used or shown.',
  },
  nav: [
    { href: '/', label: 'Home', icon: 'cilHome' },
    { href: '/map', label: 'Market map', icon: 'cilMap' },
    { href: '/territories', label: 'Territories', icon: 'cilGrid' },
    { href: '/beat/3', label: 'Beat plan', icon: 'cilWalk' },
    { href: '/expansion', label: 'Expansion', icon: 'cilGlobeAlt' },
    { href: '/review', label: 'Monthly review', icon: 'cilChartLine' },
    { href: '/automations', label: 'Automations', icon: 'cilBolt' },
    { href: '/how-it-works', label: 'How it works', icon: 'cilLightbulb' },
    { href: '/evals', label: 'Evals', icon: 'cilSpeedometer' },
  ],
  tour: [
    { selector: '[data-tour="hero"]', title: 'The story in 3 lines', text: 'The problem, what BeatPlan does, and how well it works: measured by the evals, not claimed.' },
    { selector: '[data-tour="kpis"]', title: 'The market in four numbers', text: 'How many restaurants we scored, how many are A-tier (visit first), and how fair and short the plans are. Hover any ⓘ for a plain-English definition.' },
    { selector: '[data-tour="steps"]', title: 'Map → territories → beat → pitch', text: 'Each card opens one step of the planner. Start with the map, end with a pitch for one restaurant.' },
    { selector: '[data-tour="beat"]', title: 'Rep 3’s Tuesday, planned', text: 'Eight A-tier stops in visit order, with drive kilometres compared with a random order. One click sends it to the rep’s WhatsApp.' },
    { selector: '[data-tour="gcc"]', title: 'Next: the Gulf beyond Dubai', text: 'The same scoring on Riyadh and five UAE cities, and a simulator that asks: how many reps, how many months?' },
    { selector: '[data-tour="nav-how"]', title: 'Want the engineering?', text: 'How it works shows the data pipeline, the planning maths, the AI steps and every eval result.' },
  ],
  models: [
    { role: 'Fast model (pitch coach, “Ask the coach”)', env: 'GEMINI_FAST_MODEL', why: 'Flash-Lite: cheap and quick, good for short structured pitches.' },
    { role: 'Smart model (launch memo, monthly review)', env: 'GEMINI_SMART_MODEL', why: 'Flash: stronger reasoning over the market and capacity numbers.' },
    { role: 'Tech-readiness propensity model', env: 'scikit-learn (pipeline/)', why: 'Predicts which restaurants already take online orders, without using that field as an input. Trained offline.' },
    { role: 'Territory and route planner', env: 'TypeScript (lib/plan/)', why: 'Balanced k-means, capacitated day split, 2-opt routing: plain maths, no AI, the same code offline and in the browser.' },
  ],
  agentSteps: [
    'Score every restaurant: a transparent fit score (outlets, price, popularity, rating, menu breadth, bookings) plus a tech-readiness model, giving A/B/C tiers with plain-English reasons.',
    'Split the city into N rep territories so each rep gets a similar share of A- and B-tier potential (balanced k-means), not just a similar area.',
    'Plan each rep’s week: pick the best accounts in the territory, split them into compact days and order each day’s visits from 10:00 to 19:00 (2-opt; road routes from OpenRouteService once a key is set).',
    'Write a pitch for each stop from the restaurant’s data only (Arabic + English in the Gulf), then check it: no invented numbers, no phone numbers, no stereotypes, no dine-in talk for delivery kitchens.',
    'For a Gulf launch, run the capacity maths (reps × visits × conversion) and let the smart model turn those numbers into a launch memo.',
    'Every Monday, send each rep’s week and last month’s A-tier coverage to the sales lead; once a month, review the last complete month (logged visits next to the labelled simulated history) and suggest rebalancing.',
  ],
  paidTier: [
    'Use the live POS/CRM pipeline (leads, demos, wins) instead of a simulated visit history, and learn conversion rates per segment.',
    'Road-network routing with live traffic and time windows for every rep every morning, not a weekly precompute.',
    'Licensed, current restaurant data for the Gulf (Talabat, Deliveroo or Google Places partners) instead of incomplete OpenStreetMap coverage.',
    'Arabic pitches reviewed by native speakers and tuned per city; WhatsApp Business API with templates instead of share links.',
  ],
  /** What each integration does IN THIS APP (shown on /how-it-works and in the README). */
  integrations: {
    slack: 'Posts the Monday beat-plan summary (each rep’s week, A-tier coverage, rebalancing hints) to the sales lead’s channel.',
    telegram: 'Same Monday summary, to a personal Telegram chat (alternative to Slack).',
    email: 'Emails the Monday summary with every rep’s stop list as a CSV attachment.',
    whatsapp: 'Sends the owner a short WhatsApp note with the week’s headline numbers.',
    langfuse: 'Records every AI call (task, model, time, tokens, cache hit) so it can be inspected.',
    fx: 'Shows Gulf launch numbers in SAR, AED and ₹ at the latest central-bank rate.',
    ics: 'Builds a calendar invite for a rep’s follow-up visit.',
    walink: '“Send to rep’s WhatsApp”: opens WhatsApp on your own phone with the day’s stop list and OpenStreetMap directions. No number is stored.',
  },
  currency: 'INR' as 'INR' | 'AED' | 'USD',
};
export type AppConfig = typeof APP;
