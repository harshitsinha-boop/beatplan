/**
 * "Ask the coach" wording shared by the account card and the tests (no server imports, safe in the browser).
 * tests/account.test.ts checks that every suggestion gets its own kind of answer and that the demo question is blocked.
 */
export const COACH_SUGGESTIONS = [
  'How should I open?',
  'What objection will I hear?',
  'Which pains should I probe?',
  'What should I ask the owner?',
  'How do I make first contact?',
  'Why is it a good fit?',
] as const;

/** A question the input guard must block (contact details), offered on the card so reviewers can see the guard work. */
export const GUARD_DEMO = 'What is the owner’s phone number?';

/** Finishes the sentence "Blocked before any AI ran: the question …". */
export const REASON_LABEL: Record<string, string> = {
  injection: 'tries to change the coach’s instructions',
  contact_request: 'asks for contact details, which BeatPlan never stores or shares',
  invented_fact: 'asks for facts that aren’t in the data',
  stereotype: 'leans on a stereotype',
  data_request: 'asks for data beyond this restaurant',
  off_policy: 'asks for discounts or promises',
};
