import { TeamMember } from '@/constants/event';

import { BadRequestError } from '../_lib/errors';

import { EMAIL_PATTERN, requireString } from './registration';

export type LoginInput = {
  email: string;
  password: string;
  // Only needed when one email + password matches two accounts (old test data
  // that reused an email for both slots). Otherwise the account is found by email.
  teamMember: TeamMember | null;
};

export function validateLoginInput(
  body: unknown,
): LoginInput {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError(
      'Invalid request body',
    );
  }

  const { email, password, teamMember } =
    body as Record<string, unknown>;

  if (typeof email !== 'string' || !email.trim()) {
    throw new BadRequestError(
      'Email is required',
    );
  }

  const normalizedEmail = email.trim().toLowerCase();

  const emailPattern =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailPattern.test(normalizedEmail)) {
    throw new BadRequestError(
      'Invalid email format',
    );
  }

  if (typeof password !== 'string' || !password) {
    throw new BadRequestError(
      'Password is required',
    );
  }

  if (
    teamMember !== undefined &&
    teamMember !== null &&
    teamMember !== '' &&
    (typeof teamMember !== 'string' ||
      !Object.values(TeamMember).includes(teamMember as TeamMember))
  ) {
    throw new BadRequestError(
      'Invalid team member',
    );
  }

  return {
    email: normalizedEmail,
    password,
    teamMember: teamMember ? (teamMember as TeamMember) : null,
  };
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const TEAM_PASSWORD_MIN = 6;

export type SignupInput = {
  name: string;
  email: string;
  password: string;
};

function requirePassword(value: unknown, label: string, min: number): string {
  if (typeof value !== 'string' || !value) {
    throw new BadRequestError(`${label} is required`);
  }
  if (value.length < min) {
    throw new BadRequestError(`${label} must be at least ${min} characters`);
  }
  if (value.length > PASSWORD_MAX) {
    throw new BadRequestError(`${label} must be at most ${PASSWORD_MAX} characters`);
  }
  return value;
}

export function validateSignupInput(body: unknown): SignupInput {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid request body');
  }

  const { name, email, password } = body as Record<string, unknown>;

  const cleanName = requireString(name, 'Name', 2, 80);
  const cleanEmail = requireString(email, 'Email', 1, 254).toLowerCase();

  if (!EMAIL_PATTERN.test(cleanEmail)) {
    throw new BadRequestError('Email is not a valid email address');
  }

  return {
    name: cleanName,
    email: cleanEmail,
    password: requirePassword(password, 'Password', PASSWORD_MIN),
  };
}

export type TeamCredentialsInput = {
  teamName: string;
  teamPassword: string;
};

export function validateTeamCredentialsInput(body: unknown): TeamCredentialsInput {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid request body');
  }

  const { teamName, teamPassword } = body as Record<string, unknown>;

  return {
    teamName: requireString(teamName, 'Team name', 2, 60),
    teamPassword: requirePassword(teamPassword, 'Team password', TEAM_PASSWORD_MIN),
  };
}

export type AdminLoginInput = {
  email: string;
  password: string;
};

export function validateAdminLoginInput(
  body: unknown,
): AdminLoginInput {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError(
      'Invalid request body',
    );
  }

  const { email, password } =
    body as Record<string, unknown>;

  if (typeof email !== 'string' || !email.trim()) {
    throw new BadRequestError(
      'Email is required',
    );
  }

  const normalizedEmail = email.trim().toLowerCase();

  const emailPattern =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailPattern.test(normalizedEmail)) {
    throw new BadRequestError(
      'Invalid email format',
    );
  }

  if (typeof password !== 'string' || !password) {
    throw new BadRequestError(
      'Password is required',
    );
  }

  return {
    email: normalizedEmail,
    password,
  };
}