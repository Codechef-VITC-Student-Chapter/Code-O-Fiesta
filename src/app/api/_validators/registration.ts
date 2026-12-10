import { TeamMember } from '@/constants/event';

import { BadRequestError } from '../_lib/errors';

export type RegistrationMemberInput = {
  name: string;
  email: string;
};

export type RegistrationInput = {
  teamName: string;
  members: Record<TeamMember, RegistrationMemberInput>;
};

// Stricter than "has an @": a cell like "a,b@x.com" would otherwise be read by
// the mailer as two recipients, sending one member's password to both.
export const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export function requireString(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') {
    throw new BadRequestError(`${label} is required`);
  }

  // Collapse internal whitespace and strip control characters.
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

  if (cleaned.length < min) {
    throw new BadRequestError(
      min <= 1 ? `${label} is required` : `${label} must be at least ${min} characters`,
    );
  }

  if (cleaned.length > max) {
    throw new BadRequestError(`${label} must be at most ${max} characters`);
  }

  return cleaned;
}

function parseMember(raw: unknown, label: string): RegistrationMemberInput {
  if (!raw || typeof raw !== 'object') {
    throw new BadRequestError(`${label} details are required`);
  }

  const { name, email } = raw as Record<string, unknown>;

  const cleanName = requireString(name, `${label} name`, 2, 80);
  const cleanEmail = requireString(email, `${label} email`, 1, 254).toLowerCase();

  if (!EMAIL_PATTERN.test(cleanEmail)) {
    throw new BadRequestError(`${label} email is not a valid email address`);
  }

  return { name: cleanName, email: cleanEmail };
}

export function validateRegistrationInput(body: unknown): RegistrationInput {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid request body');
  }

  const { teamName, member1, member2 } = body as Record<string, unknown>;

  const members = {
    [TeamMember.MEMBER_1]: parseMember(member1, 'Member 1'),
    [TeamMember.MEMBER_2]: parseMember(member2, 'Member 2'),
  };

  if (members.MEMBER_1.email === members.MEMBER_2.email) {
    throw new BadRequestError(
      'Member 1 and Member 2 must use different email addresses so each gets their own credentials',
    );
  }

  return {
    teamName: requireString(teamName, 'Team name', 2, 60),
    members,
  };
}

export type CsvField =
  | 'teamName'
  | 'member1Name'
  | 'member1Email'
  | 'member2Name'
  | 'member2Email';

const CSV_FIELD_LABELS: Record<CsvField, string> = {
  teamName: 'team_name',
  member1Name: 'member1_name',
  member1Email: 'member1_email',
  member2Name: 'member2_name',
  member2Email: 'member2_email',
};

// Accepts headings as exported by forms and sheets, such as "Team Name",
// "Member 1 Email ID", "Captain Name" or "Email 2".
function csvFieldFor(header: string): CsvField | null {
  const key = header
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/e?mail(?:address|id)?/, 'email')
    .replace('fullname', 'name');

  if (/^(?:team|teamname|nameofteam)$/.test(key)) return 'teamName';

  const field = (slot: string, kind: string) =>
    `member${slot}${kind === 'email' ? 'Email' : 'Name'}` as CsvField;

  const numberedFirst = key.match(
    /^(?:member|participant|student|m|p)?([12])(?:captain|leader|lead)?(name|email)$/,
  );
  if (numberedFirst) return field(numberedFirst[1], numberedFirst[2]);

  const numberedLast = key.match(/^(name|email)(?:of)?(?:member|participant|student)?([12])$/);
  if (numberedLast) return field(numberedLast[2], numberedLast[1]);

  const memberOnly = key.match(/^(?:member|participant|student)([12])$/);
  if (memberOnly) return field(memberOnly[1], 'name');

  const captain = key.match(/^(?:team)?(?:captain|leader|lead)(name|email)$/);
  if (captain) return field('1', captain[1]);

  return null;
}

/** Maps each required field to its column index. Extra columns are ignored. */
export function mapCsvColumns(header: string[]): Record<CsvField, number> {
  const columns: Partial<Record<CsvField, number>> = {};

  header.forEach((heading, index) => {
    const field = csvFieldFor(heading);
    if (!field) return;
    if (columns[field] !== undefined) {
      throw new BadRequestError(
        `Two columns look like ${CSV_FIELD_LABELS[field]}: "${header[columns[field]!].trim()}" and "${heading.trim()}". Remove or rename one.`,
      );
    }
    columns[field] = index;
  });

  const missing = (Object.keys(CSV_FIELD_LABELS) as CsvField[]).filter(
    (field) => columns[field] === undefined,
  );

  if (missing.length > 0) {
    throw new BadRequestError(
      `Missing column${missing.length === 1 ? '' : 's'}: ${missing.map((field) => CSV_FIELD_LABELS[field]).join(', ')}. Download the template to see the expected format.`,
    );
  }

  return columns as Record<CsvField, number>;
}

export function validateTeamMemberParam(value: unknown): TeamMember | null {
  if (value === undefined || value === null || value === '') return null;

  if (
    typeof value !== 'string' ||
    !Object.values(TeamMember).includes(value as TeamMember)
  ) {
    throw new BadRequestError('Invalid team member');
  }

  return value as TeamMember;
}
