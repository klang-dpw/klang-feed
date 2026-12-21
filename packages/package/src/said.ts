/** What a schema has against a document, as a line for whoever wrote it. */
import type * as z from 'zod/mini';

/** The first thing that is wrong, and where. */
export const wrongWith = ({ issues: [first] }: z.core.$ZodError): string =>
  first ? [first.path.join('.'), said(first)].filter(Boolean).join(' ') : 'is wrong';

const UNSAID = 'Invalid input';
function said(issue: z.core.$ZodIssue): string {
  if (issue.message && issue.message !== UNSAID) return issue.message;
  const size = 'origin' in issue ? (SIZES[String(issue.origin)] ?? '') : '';
  switch (issue.code) {
    case 'invalid_type':
      return `is no ${issue.expected}, or is missing`;
    case 'too_big':
      return `is more than ${issue.maximum}${size}`;
    case 'too_small':
      return `is less than ${issue.minimum}${size}`;
    case 'invalid_value':
      return `is none of ${issue.values.map(String).join(', ')}`;
    case 'unrecognized_keys':
      return `has a field no reader knows: ${issue.keys.join(', ')}`;
    case 'invalid_format':
      return issue.format === 'date'
        ? 'is no day, as 2027-02-28'
        : 'is not written as this field is';
    default:
      return 'is wrong';
  }
}
const SIZES: Readonly<Record<string, string>> = { string: ' characters', array: ' of them' };
