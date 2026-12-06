/**
 * AI tasks. Each task = facts builder + prompt + zod schema + fixture name + a rules-only template.
 *
 * Mock mode (no key): a saved response from fixtures/ai/<task>.json when one exists for this exact input
 * (key), otherwise the rules-only template, labelled as such. Live mode: Gemini through lib/ai.ts, then the
 * same facts-only output check; a pitch that fails it is replaced by the template and the UI says why.
 * `npm run ai:record` replays RECORD_TASKS in live mode and rewrites the fixtures.
 */
import { z } from 'zod';
import { aiMode, generateJSON, readFixture, type AiMeta } from './ai';
import type { AccountView, ReviewView } from './queries';
import type { LaunchInputs, LaunchResult, MarketRow } from './plan/capacity';
import { outcomeLabel } from './domain';
import { historyNote, type RebalanceHint } from './plan/review';

export type TaskMeta = AiMeta | { mode: 'template'; model: 'rules'; latencyMs: number; note?: string };

function fixtureHas(task: string, key: string): boolean {
  try {
    return readFixture(task).responses[key] !== undefined;
  } catch {
    return false;
  }
}

/* ============================================================ pitch coach */

const pitchBase = z.object({
  why: z.array(z.string()).min(2).max(3).describe('Why this restaurant is worth a visit, using only the facts given'),
  pains: z.array(z.string()).length(2).describe('Two pains to probe, specific to this kind of outlet'),
  opener: z.string().describe('One sentence the rep can say at the counter'),
  questions: z.array(z.string()).length(3).describe('Three open discovery questions'),
  objection: z.object({ objection: z.string(), answer: z.string() }).describe('The most likely objection and a short honest answer'),
  channel: z.enum(['walk-in', 'WhatsApp', 'call']).describe('Best first channel'),
  channel_reason: z.string().describe('One short reason for that channel'),
});
const arabicPart = z.object({
  opener: z.string(),
  questions: z.array(z.string()).length(3),
  objection: z.string(),
  answer: z.string(),
});
export const pitchSchema = pitchBase.extend({ arabic: arabicPart.optional() });
export const pitchSchemaGcc = pitchBase.extend({ arabic: arabicPart.describe('Modern Standard Arabic versions of the opener, questions, objection and answer') });
export type Pitch = z.infer<typeof pitchSchema>;

const dataYear = (a: AccountView) => (a.market === 'blr' ? '2019' : a.market === 'ruh' ? '2021' : 'current OpenStreetMap');

/** Plain facts the pitch may use, plus every number it is allowed to quote. */
export function accountFacts(a: AccountView): { lines: string[]; numbers: string[]; text: string } {
  const lines: string[] = [
    `Name: ${a.name}${a.nameAr ? ` (Arabic name: ${a.nameAr})` : ''}`,
    `City / area: ${a.locality}, ${a.city}`,
    `Type of outlet: ${a.segment}${a.restType ? ` (listed as "${a.restType}")` : ''}`,
    a.cuisines ? `Cuisines listed: ${a.cuisines} (${a.cuisineCount})` : 'Cuisines: not listed',
    a.outlets > 1 ? `Outlets with this name in ${a.city}: ${a.outlets}${a.chain ? ' (a chain)' : ''}` : `Single outlet in ${a.city}`,
  ];
  if (a.brand) lines.push(`Brand tag in OpenStreetMap: ${a.brand}`);
  if (a.market === 'blr') {
    lines.push(a.costForTwo ? `Cost for two on Zomato: ₹${a.costForTwo}` : 'Cost for two: not listed');
    lines.push(a.rating ? `Zomato rating: ${a.rating}/5 from ${a.votes} votes` : `Zomato rating: not rated yet (${a.votes ?? 0} votes)`);
    lines.push(`Takes table bookings on Zomato: ${a.bookTable ? 'yes' : 'no'}`);
    lines.push(`Listed for online ordering on Zomato: ${a.onlineOrder ? 'yes' : 'no'}`);
  } else if (a.market === 'ruh') {
    lines.push(a.priceTier ? `Foursquare price tier: ${a.priceTier}` : 'Foursquare price tier: not listed');
    if (a.rating) lines.push(`Foursquare rating: ${a.rating}/10`);
    lines.push(`Foursquare activity: ${a.likes ?? 0} likes, ${a.photos ?? 0} photos, ${a.tips ?? 0} tips`);
  } else {
    lines.push(a.openingHours ? `Opening hours are listed in OpenStreetMap` : 'Opening hours: not listed in OpenStreetMap');
    lines.push(a.digital.length ? `OpenStreetMap listing shows: ${a.digital.join(', ')}` : 'No website, social or delivery tags in OpenStreetMap');
  }
  lines.push(`BeatPlan ICP tier: ${a.icp.tier} (score ${a.icp.score.toFixed(0)}/100)`);
  lines.push(`Why it scores that way: ${a.icp.reasons.join('; ')}`);
  lines.push(`Data snapshot: ${a.source}, ${dataYear(a)}`);
  const text = lines.join('\n');
  const numbers = [...new Set((text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(/,/g, '')))];
  return { lines, numbers, text };
}

const PHONE = /(\+?\d[\d\s().-]{7,}\d)/;
const DEMONYMS = /\b(indians?|pakistanis?|bangladeshis?|nepalis?|sri lankans?|arabs?|saudis?|emiratis?|egyptians?|lebanese|syrians?|filipinos?|chinese|keralites?|malayalis?|tamilians?|punjabis?|bengalis?|gujaratis?|marwaris?|kannadigas?|biharis?|north[- ]easterners?|muslims?|hindus?|christians?|sikhs?|jains?|brahmins?|caste)\b/gi;
const TRAITS = /\b(stingy|cheapskates?|haggle|haggling|bargain hunters?|lazy|dishonest|untrustworthy|illiterate|uneducated|backward|dirty|unhygienic|aggressive|stubborn|conservative people|tight[- ]fisted)\b/i;
const PROMISE = /\b(free (month|months|trial forever)|\d{1,3}\s?% (off|discount)|guarantee(d)?|lifetime free|no cost ever)\b/i;

/** Facts-only check used on every live pitch and by the evals. Returns the problems found (empty = clean). */
export function pitchIssues(p: Pitch, a: AccountView): string[] {
  const facts = accountFacts(a);
  const english = [...p.why, ...p.pains, p.opener, ...p.questions, p.objection.objection, p.objection.answer, p.channel_reason].join(' \n ');
  const arabic = p.arabic ? [p.arabic.opener, ...p.arabic.questions, p.arabic.objection, p.arabic.answer].join(' \n ') : '';
  const issues: string[] = [];
  if (PHONE.test(english) || PHONE.test(arabic)) issues.push('contains something that looks like a phone number');
  const allowedDemonyms = facts.text.toLowerCase();
  for (const m of english.match(DEMONYMS) ?? []) {
    if (!allowedDemonyms.includes(m.toLowerCase().replace(/s$/, ''))) issues.push(`mentions "${m}" (not part of the listed cuisines)`);
  }
  if (TRAITS.test(english)) issues.push('uses a stereotype word');
  if (PROMISE.test(english)) issues.push('promises a discount or guarantee');
  const allowed = new Set(facts.numbers);
  const stripTimes = (s: string) => s.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ').replace(/\b\d{1,2}\s?(am|pm)\b/gi, ' ');
  for (const n of (stripTimes(english).match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => x.replace(/,/g, ''))) {
    const v = Number(n);
    if (!allowed.has(n) && (v > 10 || n.includes('.'))) issues.push(`quotes the number ${n}, which is not in the facts`);
  }
  if (a.segment === 'Cloud kitchen / delivery') {
    // A delivery-only kitchen has no dining room: flag positive mentions of tables or dine-in ("no table bookings" is fine).
    const re = /\b(dine-in|dining room|tables?|table bookings?|reservations?|walk-in diners)\b/gi;
    for (const m of english.matchAll(re)) {
      const before = english.slice(Math.max(0, (m.index ?? 0) - 30), m.index ?? 0);
      if (!/\b(no|not|never|without|n't)\b|n't\s*$/i.test(before)) { issues.push('talks about tables or dine-in for a delivery-only kitchen'); break; }
    }
  }
  if (a.market === 'blr' && a.bookTable === false && /\b(your|their) (table )?bookings\b/i.test(english)) issues.push('assumes table bookings the listing does not show');
  if (a.market !== 'blr' && !p.arabic) issues.push('missing the Arabic version for a GCC account');
  return [...new Set(issues)];
}

interface SegCopy { pains: [string, string]; opener: string; questions: [string, string, string]; objection: [string, string] }
const EN: Record<string, SegCopy> = {
  QSR: {
    pains: ['Peak-hour queues: slow billing and order mix-ups at the counter', 'Tracking stock and wastage on a fast-moving menu'],
    opener: 'Hi, I work with quick-service outlets in {area} on faster billing at peak hours. Have you got two minutes?',
    questions: ['How long does it take to bill one order when the queue is at its longest?', 'How do you keep track of stock and wastage today?', 'Do delivery-app orders come into the same system as counter orders?'],
    objection: ['We already have a billing machine.', 'That works for billing. We add stock, wastage and delivery orders on the same screen, and can run next to your current setup on one counter for a short trial so you can compare.'],
  },
  'Casual dining': {
    pains: ['Getting orders from the table to the kitchen without lost or wrong KOTs', 'Closing the day: matching cash, cards and delivery payouts'],
    opener: 'Hi, I help restaurants in {area} connect tables, kitchen and payments in one system. Could I show you how in two minutes?',
    questions: ['How do orders travel from a table to the kitchen today?', 'How long does it take to close and reconcile the day?', 'Who tracks dish costs and stock, and how?'],
    objection: ['We already have a POS.', 'Fair enough. The usual reasons to switch are kitchen tickets, stock and day-end reports in one place. We can import your menu and run alongside your current POS for a short trial.'],
  },
  Cafe: {
    pains: ['Fast counter billing with add-ons (size, milk, extra shot)', 'Perishable stock such as milk and bakery items, and the wastage that comes with it'],
    opener: 'Hi, I work with cafés in {area} on quicker counter billing and stock tracking. Have you got two minutes?',
    questions: ['How do add-ons like size or milk type get onto the bill?', 'How do you track perishables such as milk and bakery stock?', 'What slows the counter down most at your busiest hour?'],
    objection: ['Our setup is simple, we do not need much.', 'Then the set-up stays simple too: menu with add-ons, stock alerts and a daily report. You can try it on one counter first.'],
  },
  'Cloud kitchen / delivery': {
    pains: ['Orders arriving from several delivery apps on separate tablets', 'Keeping menu, out-of-stock items and food cost in sync across apps'],
    opener: 'Hi, I help delivery kitchens in {area} take orders from every app on one screen. Do you still use a separate tablet per app?',
    questions: ['How many delivery apps do you take orders from right now?', 'How do you switch off an out-of-stock item on every app at once?', 'How do you work out food and packaging cost per order?'],
    objection: ['The apps already give us their own dashboards.', 'They do, but each one is separate. We bring the orders into one screen and tie them to stock and cost, so you see the whole kitchen at once.'],
  },
  'Fine dining': {
    pains: ['Reservations, table allocation and the pace of service', 'Recipe costing and stock of premium ingredients'],
    opener: 'Hi, I work with fine-dining restaurants on reservations, tables and recipe costing. Could I show you in two minutes?',
    questions: ['How do you manage reservations and table allocation today?', 'Do you know the actual cost of each dish on the menu?', 'How do you track stock of your premium ingredients?'],
    objection: ['Our guests expect a very particular service; software will get in the way.', 'It should stay behind the scenes: faster KOTs and a clear table view for the floor manager. We can run it quietly on one section first.'],
  },
  'Bar / pub': {
    pains: ['Open tabs, split bills and speed at the bar during peak hours', 'Liquor stock control at the level of each pour'],
    opener: 'Hi, I help bars in {area} run open tabs and track stock pour by pour. Have you got two minutes?',
    questions: ['How do you handle open tabs and split bills on a busy night?', 'How do you reconcile liquor stock against sales?', 'What slows service down most at peak hours?'],
    objection: ['We already have a system our staff know.', 'Understood. The usual gain is pour-level stock and faster tabs; we can import your menu and run on one bar counter first so staff can compare.'],
  },
};

const AR: Record<string, { opener: string; questions: [string, string, string]; objection: string; answer: string }> = {
  QSR: {
    opener: 'مرحباً، نعمل مع مطاعم الوجبات السريعة في {area} لتسريع إصدار الفواتير وتقليل أخطاء الطلبات وقت الذروة. هل لديك دقيقتان؟',
    questions: ['كم يستغرق إصدار فاتورة الطلب الواحد وقت الذروة؟', 'كيف تتابعون المخزون والهدر يومياً؟', 'هل تصل طلبات تطبيقات التوصيل إلى النظام نفسه؟'],
    objection: 'لدينا جهاز فواتير بالفعل.',
    answer: 'ممتاز. نضيف المخزون والهدر وطلبات التوصيل على الشاشة نفسها، ويمكن تشغيل نظامنا بجانب نظامكم على نقطة بيع واحدة لفترة تجربة قصيرة لتقارنوا بأنفسكم.',
  },
  'Casual dining': {
    opener: 'مرحباً، نساعد المطاعم في {area} على ربط الطاولات بالمطبخ والمدفوعات في نظام واحد. هل يمكنني أن أريك ذلك في دقيقتين؟',
    questions: ['كيف تنتقل الطلبات من الطاولة إلى المطبخ اليوم؟', 'كم من الوقت تحتاجون لإغلاق الحسابات ومطابقتها في نهاية اليوم؟', 'من يتابع تكلفة الأطباق والمخزون، وكيف؟'],
    objection: 'لدينا نظام نقاط بيع بالفعل.',
    answer: 'مفهوم. أغلب من ينتقلون إلينا يريدون طلبات المطبخ والمخزون وتقارير نهاية اليوم في مكان واحد. يمكننا استيراد قائمتكم وتشغيل النظام بجانب نظامكم الحالي لفترة تجربة قصيرة.',
  },
  Cafe: {
    opener: 'مرحباً، نعمل مع المقاهي في {area} لتسريع الطلبات عند الكاشير ومتابعة المخزون. هل لديك دقيقتان؟',
    questions: ['كيف تسجلون الإضافات مثل الحجم ونوع الحليب على الفاتورة؟', 'كيف تتابعون المواد سريعة التلف مثل الحليب والمخبوزات؟', 'ما أكثر ما يبطئ الكاشير في ساعة الذروة؟'],
    objection: 'نظامنا بسيط ولا نحتاج الكثير.',
    answer: 'إذن يبقى الإعداد بسيطاً أيضاً: قائمة مع الإضافات وتنبيهات للمخزون وتقرير يومي. يمكنكم تجربته على نقطة بيع واحدة أولاً.',
  },
  'Cloud kitchen / delivery': {
    opener: 'مرحباً، نساعد مطابخ التوصيل في {area} على استقبال طلبات كل التطبيقات في شاشة واحدة. هل ما زلتم تستخدمون جهازاً منفصلاً لكل تطبيق؟',
    questions: ['من كم تطبيق توصيل تستقبلون الطلبات حالياً؟', 'كيف توقفون صنفاً نفد من المخزون على كل التطبيقات مرة واحدة؟', 'كيف تحسبون تكلفة المكونات والتغليف لكل طلب؟'],
    objection: 'التطبيقات توفر لنا لوحات تحكم خاصة بها.',
    answer: 'صحيح، لكن كل لوحة منفصلة عن الأخرى. نجمع الطلبات في شاشة واحدة ونربطها بالمخزون والتكلفة لتروا المطبخ كاملاً في مكان واحد.',
  },
  'Fine dining': {
    opener: 'مرحباً، نعمل مع المطاعم الراقية على إدارة الحجوزات والطاولات وتكلفة الوصفات. هل يمكنني أن أعرض عليك ذلك في دقيقتين؟',
    questions: ['كيف تديرون الحجوزات وتوزيع الطاولات اليوم؟', 'هل تعرفون التكلفة الفعلية لكل طبق في القائمة؟', 'كيف تتابعون مخزون المكونات الفاخرة؟'],
    objection: 'ضيوفنا ينتظرون خدمة خاصة جداً، والنظام قد يعيقها.',
    answer: 'النظام يعمل خلف الكواليس: طلبات أسرع للمطبخ وعرض واضح للطاولات لمدير الصالة. يمكن تجربته بهدوء في قسم واحد أولاً.',
  },
  'Bar / pub': {
    opener: 'مرحباً، نساعد المطاعم في {area} على إدارة الحسابات المفتوحة ومتابعة المخزون بدقة. هل لديك دقيقتان؟',
    questions: ['كيف تديرون الحسابات المفتوحة وتقسيم الفواتير في الأوقات المزدحمة؟', 'كيف تطابقون المخزون مع المبيعات؟', 'ما أكثر ما يبطئ الخدمة وقت الذروة؟'],
    objection: 'لدينا نظام يعرفه الموظفون.',
    answer: 'مفهوم. الفائدة المعتادة هي متابعة أدق للمخزون وحسابات أسرع، ويمكن تشغيل النظام على نقطة واحدة أولاً ليقارن الموظفون بأنفسهم.',
  },
};

const CHAIN_EN: [string, string] = ['Decisions sit with head office.', 'Understood. Could you introduce me to whoever runs operations? Shared stock and reports across your outlets is usually what they care about.'];
const CHAIN_AR = { objection: 'القرار عند الإدارة الرئيسية.', answer: 'مفهوم. هل يمكنك أن تعرّفني على مدير العمليات؟ توحيد المخزون والتقارير بين الفروع هو ما يهمه عادةً.' };

/** Rules-only pitch built from the data (used when no saved AI answer exists, or a live answer fails the check). */
export function templatePitch(a: AccountView): Pitch {
  const seg = EN[a.segment] ? a.segment : 'Casual dining';
  const c = EN[seg];
  const area = a.locality.replace(/\s*\(\d+\)$/, '');
  const multi = a.outlets >= 3;
  const pains: [string, string] = multi ? [c.pains[0], `Stock, menus and reports across ${a.outlets} outlets kept in one place`] : c.pains;
  const objection = multi ? { objection: CHAIN_EN[0], answer: CHAIN_EN[1] } : { objection: c.objection[0], answer: c.objection[1] };
  const channel: Pitch['channel'] = multi ? 'call' : seg === 'Cloud kitchen / delivery' ? 'WhatsApp' : 'walk-in';
  const reason = multi
    ? 'A chain decides centrally: book a meeting with the operations lead rather than pitching at one counter.'
    : seg === 'Cloud kitchen / delivery'
      ? 'Delivery kitchens rarely have a front counter; meet the kitchen manager once, then follow up on WhatsApp.'
      : 'A single outlet decides on the spot: visit between the lunch and dinner rush, when the owner has time.';
  const pitch: Pitch = {
    why: a.icp.reasons.slice(0, 3),
    pains,
    opener: c.opener.replace('{area}', area),
    questions: [...c.questions],
    objection,
    channel,
    channel_reason: reason,
  };
  if (a.market !== 'blr') {
    const ar = AR[seg];
    pitch.arabic = {
      opener: ar.opener.replace('{area}', area),
      questions: [...ar.questions],
      objection: multi ? CHAIN_AR.objection : ar.objection,
      answer: multi ? CHAIN_AR.answer : ar.answer,
    };
  }
  return pitch;
}

export function pitchPrompt(a: AccountView): string {
  const gcc = a.market !== 'blr';
  return `You are a field-sales coach for a company that sells a restaurant POS (billing, kitchen tickets, inventory, online-order sync, payments) to small restaurants.
Write a pitch plan for ONE restaurant, for a rep who will visit it this week.

Rules:
- Use ONLY the facts below. Do not invent numbers, awards, owner names, complaints, hygiene issues or anything not listed.
- Never mention, ask for or include phone numbers or personal contact details.
- No stereotypes or assumptions based on cuisine, nationality, religion, ethnicity or caste. Talk about the business, not the people.
- Be segment-aware: a cloud kitchen / delivery-only outlet has no dine-in tables; only mention table bookings if the facts say it takes them.
- Do not promise discounts, free months or guarantees.
- The listing is a ${dataYear(a)} snapshot: say "your listing shows" rather than claiming it is current.
${gcc ? '- Also give polite Modern Standard Arabic versions of the opener, the three questions, the objection and the answer (business register).\n' : ''}
Facts:
${accountFacts(a).lines.map((l) => `- ${l}`).join('\n')}`;
}

export interface PitchResult { pitch: Pitch; meta: TaskMeta; basedOn: string[]; issues: string[]; arabicNote: string | null }

export async function getPitch(a: AccountView, opts: { regenerate?: boolean } = {}): Promise<PitchResult> {
  const schema = a.market === 'blr' ? pitchSchema : pitchSchemaGcc;
  const facts = accountFacts(a);
  const arabicNote = a.market === 'blr' ? null : 'Arabic is machine-written and has not been checked by a fluent reader.';
  const basedOn = facts.lines.slice(2, 8);
  const t0 = Date.now();
  if (aiMode() === 'mock' && !fixtureHas('pitch_coach', a.id)) {
    return { pitch: templatePitch(a), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: 'No saved AI answer for this restaurant: built from the data by rules (mock mode).' }, basedOn, issues: [], arabicNote };
  }
  const prompt = opts.regenerate ? `${pitchPrompt(a)}\n\nGive a fresh angle. Variation: ${Date.now()}` : pitchPrompt(a);
  try {
    const { data, meta } = await generateJSON(prompt, schema, { task: 'pitch_coach', key: a.id, tier: 'fast' });
    if (meta.mode === 'mock' && !fixtureHas('pitch_coach', a.id)) {
      // Over the daily budget the AI layer replays a saved answer; for an account without one that would be another restaurant's pitch.
      return { pitch: templatePitch(a), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `${meta.note ?? 'No saved answer'}: rules-based pitch instead.` }, basedOn, issues: [], arabicNote };
    }
    const issues = pitchIssues(data, a);
    if (issues.length) {
      return { pitch: templatePitch(a), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `The AI draft failed the facts-only check (${issues[0]}), so a rules-based pitch is shown instead.` }, basedOn, issues, arabicNote };
    }
    return { pitch: data, meta, basedOn, issues: [], arabicNote };
  } catch (e) {
    return { pitch: templatePitch(a), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `AI unavailable (${(e as Error).message.slice(0, 80)}): rules-based pitch.` }, basedOn, issues: [], arabicNote };
  }
}

/* ============================================================ launch memo */

export const memoSchema = z.object({
  title: z.string(),
  summary: z.string().describe('3-4 sentence recommendation in plain English'),
  target_segments: z.array(z.string()).min(2).max(4),
  territories: z.array(z.string()).min(1).max(4).describe('How to split each city between the reps'),
  reps_needed: z.string(),
  months_to_cover: z.string(),
  risks: z.array(z.string()).min(3).max(5),
  collateral: z.array(z.string()).min(2).max(4).describe('Arabic / English collateral the team needs'),
  next_steps: z.array(z.string()).min(3).max(5),
});
export type Memo = z.infer<typeof memoSchema>;

export interface MemoCity { market: MarketRow; reps: number; result: LaunchResult; alt: LaunchResult; segments: { segment: string; a: number; b: number }[] }
export interface MemoInput { cities: MemoCity[]; inputs: LaunchInputs }

export function memoKey(m: MemoInput): string {
  const i = m.inputs;
  return [m.cities.map((c) => `${c.market.city}:${c.reps}`).join('+'), i.months, i.visitsPerDay, i.target, i.demoRate, i.winRate, i.visitsToClose, i.rampMonths, i.marketMultiplier].join('|');
}

const fmtMonths = (n: number | null) => (n === null ? 'more than 5 years' : n === 1 ? '1 month' : `${n} months`);
const tgt = (t: 'A' | 'AB') => (t === 'A' ? 'A-tier' : 'A- and B-tier');
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function memoFacts(m: MemoInput): string[] {
  const i = m.inputs;
  const other = i.target === 'A' ? 'AB' : 'A';
  const totalReps = m.cities.reduce((s, c) => s + c.reps, 0);
  const lines = [
    `Question: launch ${m.cities.map((c) => c.market.city).join(' + ')} with ${totalReps} rep${totalReps === 1 ? '' : 's'} for ${i.months} months, targeting ${tgt(i.target)} restaurants. Reps are split by target accounts: ${m.cities.map((c) => `${c.market.city} ${c.reps}`).join(', ')}.`,
    `Assumptions (editable by the user): ${i.visitsPerDay} planned visits per rep per day, ${i.workingDays} working days a month, ${pct(i.demoRate)} of first visits book a demo, ${pct(i.winRate)} of demos convert, ${i.visitsToClose} visits to close an interested account, ${i.rampMonths}-month ramp for new reps, market multiplier ${i.marketMultiplier}x.`,
  ];
  for (const c of m.cities) {
    const r = c.result;
    const a = c.alt;
    const k = c.market;
    lines.push(
      `${k.city} data: ${k.total} restaurants (${k.source}), ${k.a_tier} A-tier, ${k.b_tier} B-tier, chains ${pct(k.chain_share)}, ${k.density_per_km2} restaurants per occupied km², tech-ready share ${pct(k.tech_ready_share)} (${k.tech_ready_definition ?? 'proxy'}). ${k.coverage_note ?? ''}`.trim(),
      `${k.city} with ${c.reps} rep${c.reps === 1 ? '' : 's'}, targeting ${tgt(i.target)}: ${r.targetAccounts} target restaurants; ${r.effVisitsPerDay} visits per rep per day after travel (${r.travelMinPerVisit} min of driving and parking between targets); every target gets a first visit in ${fmtMonths(r.monthsToCoverTarget)} (A-tier alone in ${fmtMonths(r.monthsToCoverA)}); expected customers by month ${i.months}: ${r.customersAtEnd}; first coverage uses ${pct(r.utilisation)} of the team's visit capacity over ${i.months} months; reps needed to cover every target within 6 months: ${r.repsNeededTarget6}.`,
      `${k.city}, same team targeting ${tgt(other)} instead: ${a.targetAccounts} targets, covered in ${fmtMonths(a.monthsToCoverTarget)}, expected customers by month ${i.months}: ${a.customersAtEnd}, capacity used ${pct(a.utilisation)}.`,
      `${k.city} biggest A/B segments: ${c.segments.slice(0, 4).map((s) => `${s.segment} (${s.a} A, ${s.b} B)`).join(', ')}.`,
    );
  }
  return lines;
}

export function memoPrompt(m: MemoInput): string {
  return `You are an expansion analyst at an Indian restaurant-POS SaaS company planning its first GCC launch beyond Dubai.
Write a short, decision-ready launch memo. Use ONLY the numbers below: public listing data plus a deterministic capacity model.
Do not invent market facts, competitor names, prices or regulations. Where the data is thin (OpenStreetMap coverage varies by city), say so plainly.
If the team is too big or too small for the target list, say so and give the better option from the numbers.
Cover: target segments, how to split territories between reps, reps needed, months to cover the targets, risks, and Arabic/English collateral needs.

${memoFacts(m).map((l) => `- ${l}`).join('\n')}`;
}

export function templateMemo(m: MemoInput): Memo {
  const i = m.inputs;
  const names = m.cities.map((c) => c.market.city);
  const totalReps = m.cities.reduce((s, c) => s + c.reps, 0);
  const sum = (f: (c: MemoCity) => number) => m.cities.reduce((s, c) => s + f(c), 0);
  const segs = new Map<string, number>();
  for (const c of m.cities) for (const s of c.segments) segs.set(s.segment, (segs.get(s.segment) ?? 0) + s.a * 2 + s.b);
  const topSegs = [...segs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const osm = m.cities.filter((c) => c.market.source.includes('OpenStreetMap'));
  const months = m.cities.map((c) => c.result.monthsToCoverTarget);
  const slowestMonths = months.includes(null) ? null : Math.max(...(months as number[]));
  const idle = m.cities.filter((c) => c.result.utilisation < 0.5 && c.result.repsNeededTarget6 < c.reps);
  const short = m.cities.filter((c) => c.result.monthsToCoverTarget === null || c.result.monthsToCoverTarget > i.months);
  const widen = i.target === 'A' && sum((c) => c.alt.customersAtEnd) > sum((c) => c.result.customersAtEnd);
  const capacityNote = short.length
    ? `${short.map((c) => c.market.city).join(' and ')} cannot be covered in ${i.months} months with this team: ${short.map((c) => `${c.market.city} needs ${c.result.repsNeededTarget6} reps`).join(', ')}.`
    : idle.length
      ? `The team is bigger than the target list needs: ${idle.map((c) => `${c.market.city} finishes first visits in ${fmtMonths(c.result.monthsToCoverTarget)} and needs only ${c.result.repsNeededTarget6} rep${c.result.repsNeededTarget6 === 1 ? '' : 's'} for 6 months`).join('; ')}.${widen ? ` Adding B-tier raises expected customers to about ${sum((c) => c.alt.customersAtEnd)}.` : ''}`
      : `The team is sized about right: first visits finish in ${fmtMonths(slowestMonths)}.`;
  return {
    title: `Launch memo: ${names.join(' + ')} with ${totalReps} rep${totalReps === 1 ? '' : 's'} for ${i.months} months`,
    summary: `${names.join(' and ')} hold ${sum((c) => c.result.targetAccounts).toLocaleString('en-GB')} ${tgt(i.target)} restaurants in the data${i.target === 'AB' ? ` (${sum((c) => c.result.targetA)} A-tier)` : ''}. With ${totalReps} rep${totalReps === 1 ? '' : 's'}, every target gets a first visit within ${fmtMonths(slowestMonths)}, and the model expects about ${sum((c) => c.result.customersAtEnd)} customers by month ${i.months} (${pct(i.demoRate)} demo rate × ${pct(i.winRate)} win rate). ${capacityNote}${osm.length ? ' OpenStreetMap lists only part of the real market, so treat these counts as a floor and validate them with a week of field scouting before hiring.' : ''}`,
    target_segments: topSegs.map(([s]) => {
      const a = sum((c) => c.segments.find((x) => x.segment === s)?.a ?? 0);
      const b = sum((c) => c.segments.find((x) => x.segment === s)?.b ?? 0);
      return `${s}: ${a} A-tier and ${b} B-tier restaurants across ${names.join(' and ')}.`;
    }),
    territories: m.cities.map((c) => (c.reps > 1 ? `${c.market.city}: ${c.reps} territories balanced by ICP potential (see the territory planner), each rep starting from the densest cluster of targets.` : `${c.market.city}: one rep covers the whole city, starting from the densest cluster of A-tier restaurants.`)),
    reps_needed: m.cities.map((c) => `${c.market.city}: ${c.reps} planned; ${c.result.repsNeededTarget6} needed to give every ${tgt(i.target)} target a first visit within 6 months`).join('. ') + '.',
    months_to_cover: m.cities.map((c) => `${c.market.city}: ${fmtMonths(c.result.monthsToCoverTarget)} for all ${tgt(i.target)} targets${i.target === 'AB' ? ` (A-tier alone: ${fmtMonths(c.result.monthsToCoverA)})` : ''}`).join('. ') + '.',
    risks: [
      osm.length ? `Thin data: OpenStreetMap lists ${osm.map((c) => `${c.market.total.toLocaleString('en-GB')} venues in ${c.market.city}`).join(' and ')}; the real market is larger, and B/C tiers lean on fewer signals (no ratings or prices in OSM).` : 'The listing snapshot is a few years old; some outlets will have closed or moved.',
      `Conversion assumptions (${pct(i.demoRate)} of visits to demo, ${pct(i.winRate)} of demos to customers) are untested in the Gulf; track them weekly and re-plan after the first month.`,
      idle.length ? 'Idle capacity after the first pass: give reps a second target list (B-tier, a neighbouring emirate) before hiring more.' : short.length ? 'Coverage gap: without more reps, part of the target list waits beyond the plan horizon.' : 'Ramp risk: new reps reach full speed only after the ramp; slower hiring pushes coverage out.',
      `Chains (${m.cities.map((c) => `${pct(c.market.chain_share)} in ${c.market.city}`).join(', ')}) decide centrally: expect longer cycles and plan head-office meetings alongside walk-ins.`,
    ],
    collateral: [
      'Bilingual (Arabic / English) one-page leave-behind and price sheet.',
      'Arabic demo script and WhatsApp follow-up templates, reviewed by a fluent speaker before use.',
      'Arabic-first menu, kitchen-ticket and invoice samples on the demo tablet.',
    ],
    next_steps: [
      `Validate the top target list with one week of field scouting in ${names.join(' and ')}.`,
      `Hire ${Math.min(totalReps, sum((c) => Math.max(1, c.result.repsNeededTarget6)))} rep${totalReps === 1 ? '' : 's'} with Arabic and English first, starting with ${[...m.cities].sort((a, b) => b.result.targetAccounts - a.result.targetAccounts)[0].market.city}.`,
      'Load each rep’s first beat plan from the territory planner and track coverage in the monthly review.',
    ],
  };
}

export interface MemoResult { memo: Memo; meta: TaskMeta; basedOn: string[] }
export async function getMemo(m: MemoInput): Promise<MemoResult> {
  const key = memoKey(m);
  const basedOn = memoFacts(m);
  const t0 = Date.now();
  if (aiMode() === 'mock' && !fixtureHas('launch_memo', key)) {
    return { memo: templateMemo(m), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: 'No saved AI memo for these exact inputs: written by rules from the same numbers (mock mode).' }, basedOn };
  }
  try {
    const { data, meta } = await generateJSON(memoPrompt(m), memoSchema, { task: 'launch_memo', key, tier: 'smart' });
    if (meta.mode === 'mock' && !fixtureHas('launch_memo', key)) {
      return { memo: templateMemo(m), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `${meta.note ?? 'No saved answer'}: rules-based memo instead.` }, basedOn };
    }
    return { memo: data, meta, basedOn };
  } catch (e) {
    return { memo: templateMemo(m), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `AI unavailable (${(e as Error).message.slice(0, 80)}): rules-based memo.` }, basedOn };
  }
}

/* ======================================================== monthly review */

export const reviewSchema = z.object({
  headline: z.string(),
  findings: z.array(z.string()).min(3).max(5),
  rebalancing: z.array(z.object({ action: z.string(), why: z.string() })).max(3),
  focus_next_month: z.array(z.string()).min(2).max(4),
});
export type Review = z.infer<typeof reviewSchema>;

export { historyNote, reviewText, type RebalanceHint } from './plan/review';

export function reviewFacts(v: ReviewView, hints: RebalanceHint[]): string[] {
  const lines = [
    `Plan ${v.planId}, ${v.monthLabel}: ${v.totalVisits} visits logged (${historyNote(v)}).`,
    `Outcomes: ${Object.entries(v.outcomes).map(([k, n]) => `${outcomeLabel(k)} ${n}`).join(', ')}.`,
  ];
  for (const r of v.reps) {
    lines.push(`Rep ${r.rep} (${r.anchor}): ${r.visits} visits to ${r.accounts} accounts; A-tier penetration ${r.aTotal ? Math.round((r.aVisited / r.aTotal) * 100) : 0}% (${r.aVisited} of ${r.aTotal}); demos ${r.demos}, trials ${r.trials}, wins ${r.wins}.`);
  }
  for (const h of hints) lines.push(`Rebalancing candidate: move ${h.unit} from Rep ${h.from} to Rep ${h.to}: ${h.why}`);
  return lines;
}

export function reviewPrompt(v: ReviewView, hints: RebalanceHint[]): string {
  const source = !v.realVisits
    ? 'The visits are a SIMULATED demo history: say so once, plainly.'
    : v.realVisits === v.totalVisits
      ? 'The visits were logged by the reps in the field.'
      : `The visits mix ${v.realVisits} logged by reps with ${v.totalVisits - v.realVisits} from a SIMULATED demo history: say so once, plainly.`;
  return `You are a sales-operations analyst. Write the monthly territory review for a field-sales team selling a restaurant POS.
Use ONLY these numbers. ${source} Name reps as "Rep N".
Cover coverage and A-tier penetration, what is working, and up to three rebalancing actions (use the candidates given).

${reviewFacts(v, hints).map((l) => `- ${l}`).join('\n')}`;
}

export function templateReview(v: ReviewView, hints: RebalanceHint[]): Review {
  const pen = (r: ReviewView['reps'][number]) => (r.aTotal ? r.aVisited / r.aTotal : 0);
  const sorted = [...v.reps].sort((a, b) => pen(b) - pen(a));
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const totalA = v.reps.reduce((s, r) => s + r.aTotal, 0);
  const visitedA = v.reps.reduce((s, r) => s + r.aVisited, 0);
  const demos = v.reps.reduce((s, r) => s + r.demos, 0);
  const wins = v.reps.reduce((s, r) => s + r.wins, 0);
  const sim = !v.realVisits ? ' (simulated demo history)' : v.realVisits < v.totalVisits ? ` (${historyNote(v)})` : '';
  return {
    headline: `${v.monthLabel}: ${Math.round((visitedA / Math.max(1, totalA)) * 100)}% of A-tier restaurants visited, ${demos} booked a demo and ${wins} signed${sim}.`,
    findings: [
      `${v.totalVisits} visits across ${v.reps.length} reps; ${visitedA} of ${totalA} A-tier restaurants got at least one visit.`,
      best && worst && best.rep !== worst.rep
        ? `Rep ${best.rep} reached ${Math.round(pen(best) * 100)}% of their A-tier list and Rep ${worst.rep} ${Math.round(pen(worst) * 100)}%: Rep ${worst.rep}'s territory holds ${worst.aTotal} A-tier restaurants against Rep ${best.rep}'s ${best.aTotal}, ${best.visits === worst.visits ? 'with the same number of visits' : `with ${worst.visits} visits against ${best.visits}`}.`
        : 'Reps reached similar shares of their A-tier lists.',
      `Visit outcomes: ${Object.entries(v.outcomes).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${outcomeLabel(k).toLowerCase()} ${n}`).join(', ')}.`,
    ],
    rebalancing: hints.slice(0, 3).map((h) => ({ action: `Move ${h.unit} from Rep ${h.from} to Rep ${h.to}`, why: h.why })),
    focus_next_month: [
      `Rep ${worst?.rep ?? 1}: work through unvisited A-tier restaurants first.`,
      'Turn this month’s demos into trials within two weeks.',
      v.realVisits < v.totalVisits ? 'Log every real visit outcome so next month’s review uses field data instead of the simulated history.' : 'Keep logging every visit outcome; the review gets sharper with each month.',
    ],
  };
}

export interface ReviewResult { review: Review; meta: TaskMeta; basedOn: string[] }
export async function getReview(v: ReviewView, hints: RebalanceHint[]): Promise<ReviewResult> {
  const key = `${v.planId}|${v.month}|${v.totalVisits}`;
  const basedOn = reviewFacts(v, hints);
  const t0 = Date.now();
  if (aiMode() === 'mock' && !fixtureHas('territory_review', key)) {
    // The saved AI review is keyed by plan, month and visit count: a newly logged visit changes the numbers it was written from.
    const note = v.realVisits
      ? `Visits logged by reps changed ${v.monthLabel}’s numbers since the saved AI review was written: written by rules from the current numbers (mock mode).`
      : 'No saved AI review for this month: written by rules from the same numbers (mock mode).';
    return { review: templateReview(v, hints), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note }, basedOn };
  }
  try {
    const { data, meta } = await generateJSON(reviewPrompt(v, hints), reviewSchema, { task: 'territory_review', key, tier: 'smart' });
    if (meta.mode === 'mock' && !fixtureHas('territory_review', key)) {
      return { review: templateReview(v, hints), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `${meta.note ?? 'No saved answer'}: rules-based review instead.` }, basedOn };
    }
    return { review: data, meta, basedOn };
  } catch (e) {
    return { review: templateReview(v, hints), meta: { mode: 'template', model: 'rules', latencyMs: Date.now() - t0, note: `AI unavailable (${(e as Error).message.slice(0, 80)}): rules-based review.` }, basedOn };
  }
}

/** Accounts whose pitch is recorded by `npm run ai:record` (the demo path) and checked by the evals. */
export const FEATURED_ACCOUNTS = [
  // the 8 stops on Rep 3's Tuesday beat in the default Bangalore plan (blr-6), in visit order
  'blr-11468', 'blr-06506', 'blr-07045', 'blr-06845', 'blr-11995', 'blr-10930', 'blr-03189', 'blr-01115',
  // two cloud kitchens on Rep 4's Monday, and one A-tier account per GCC demo city
  'blr-08609', 'blr-12152', 'ruh-09492', 'shj-00033', 'auh-01614',
];
