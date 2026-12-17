/** The team contract's values, apart from its schemas. */

export type TeamScope = 'acts' | 'advises';

/**
 * The hub's eighteen divisions (ADR-0232 decision 1, the roster's own grouping).
 *
 * One list serves the catalogue's contract, the hub's Arabic labels and the
 * `TeamSpecialist` wire shape, so a wave cannot introduce a division the hub
 * would draw as a raw id (or an empty heading).
 */
export const TEAM_DIVISIONS = [
  'academic',
  'design',
  'engineering',
  'finance',
  'game-development',
  'gis',
  'healthcare',
  'marketing',
  'paid-media',
  'product',
  'project-management',
  'research',
  'sales',
  'security',
  'spatial-computing',
  'specialized',
  'support',
  'testing',
] as const;

export type TeamDivision = (typeof TEAM_DIVISIONS)[number];

/**
 * The required app that stands for the coding plane's GitHub connection
 * (#2016). It is not an MCP capability: the catalogue entry declares
 * `coding: true` and the directory resolves the member's installation here.
 */
export const TEAM_GITHUB_APP_ID = 'github';
export const TEAM_GITHUB_APP_NAME = 'GitHub';

/**
 * The one sentence a card and a refusal use when an app is missing (#2016).
 * The hub draws it, and the thread start refuses with the same words, so a
 * member never reads two explanations for one requirement.
 */
export function teamRequiresAppSentence(names: string): string {
  return `يتطلب ربط ${names}`;
}
