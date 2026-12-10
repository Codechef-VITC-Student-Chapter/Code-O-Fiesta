import { apiCall } from '@/lib/api';

export type TeamMemberSlot = 'MEMBER_1' | 'MEMBER_2';
export type EmailStatus = 'SENT' | 'FAILED' | 'NOT_CONFIGURED';

export interface RegisteredMember {
  teamMember: TeamMemberSlot;
  name: string;
  email: string;
  emailStatus?: EmailStatus;
  emailError?: string;
}

export interface RegisteredTeam {
  id: string;
  teamCode: string;
  name: string;
  status: string;
  source: 'ADMIN' | 'SIGNUP';
  createdAt: string | null;
  members: RegisteredMember[];
}

export interface RegistrationPayload {
  teamName: string;
  member1: { name: string; email: string };
  member2: { name: string; email: string };
}

export interface BulkPreviewRow {
  row: number;
  status: 'ready' | 'skipped' | 'invalid';
  message?: string;
  teamName: string;
  member1: { name: string; email: string };
  member2: { name: string; email: string };
}

export interface BulkPreview {
  rows: BulkPreviewRow[];
  counts: { ready: number; skipped: number; invalid: number };
  mailConfigured: boolean;
  loginUrl: string;
}

export interface BulkImportResult {
  row: number;
  ok: boolean;
  message?: string;
  team?: RegisteredTeam;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export interface SignupSettings {
  signupsOpen: boolean;
  requireEmailVerification: boolean;
  mailConfigured: boolean;
  teamlessAccounts?: number;
}

export const registrationService = {
  getSignupSettings(): Promise<SignupSettings> {
    return apiCall('/api/admin/registrations/settings', { credentials: 'include', cache: 'no-store' });
  },

  updateSignupSettings(
    patch: Partial<Pick<SignupSettings, 'signupsOpen' | 'requireEmailVerification'>>,
  ): Promise<SignupSettings> {
    return apiCall('/api/admin/registrations/settings', {
      method: 'PATCH',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify(patch),
    });
  },

  list(): Promise<{ teams: RegisteredTeam[]; mailConfigured: boolean }> {
    return apiCall('/api/admin/registrations', { credentials: 'include', cache: 'no-store' });
  },

  register(payload: RegistrationPayload): Promise<{ team: RegisteredTeam }> {
    return apiCall('/api/admin/registrations', {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  },

  previewBulk(csv: string): Promise<BulkPreview> {
    return apiCall('/api/admin/registrations/bulk/preview', {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify({ csv }),
    });
  },

  importBulk(
    teams: Array<RegistrationPayload & { row: number }>,
  ): Promise<{ results: BulkImportResult[] }> {
    return apiCall('/api/admin/registrations/bulk', {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify({ teams }),
    });
  },

  resend(teamId: string, teamMember?: TeamMemberSlot): Promise<{ members: RegisteredMember[] }> {
    return apiCall(`/api/admin/registrations/${teamId}/resend`, {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify(teamMember ? { teamMember } : {}),
    });
  },

  signOut(teamId: string): Promise<{ signedOut: number }> {
    return apiCall(`/api/admin/registrations/${teamId}/sign-out`, {
      method: 'POST',
      credentials: 'include',
    });
  },

  remove(teamId: string): Promise<{ success: true }> {
    return apiCall(`/api/admin/registrations/${teamId}`, {
      method: 'DELETE',
      credentials: 'include',
    });
  },
};
