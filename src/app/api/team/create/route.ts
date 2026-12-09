import { requireAuthentication } from '../../_lib/authorization';
import { BadRequestError } from '../../_lib/errors';
import { errorResponse } from '../../_lib/response';
import { sessionResponse } from '../../_lib/session-response';
import { createOwnTeam } from '../../_services/signup.service';
import { validateTeamCredentialsInput } from '../../_validators/auth';

export async function POST(request: Request) {
  try {
    const session = await requireAuthentication(request);

    const body = await request.json().catch(() => {
      throw new BadRequestError('Invalid request body');
    });

    const input = validateTeamCredentialsInput(body);

    const { user, team } = await createOwnTeam(session, input);

    // The session token carries teamId and teamMember, so it is reissued.
    return sessionResponse(user, { message: 'Team created', team }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
