// Shared by server and client.

export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_TEAMS = 1000;

// Each batch hashes passwords and sends email inside one request, so it stays
// small enough to finish well within a request timeout.
export const BULK_BATCH_SIZE = 5;

export const CSV_TEMPLATE = [
  'team_name,member1_name,member1_email,member2_name,member2_email',
  'Byte Benders,Asha Rao,asha@example.com,Ravi Kumar,ravi@example.com',
].join('\r\n');
