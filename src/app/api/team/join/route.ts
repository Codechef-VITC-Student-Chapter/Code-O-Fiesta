import { requireAuthentication } from '../../_lib/authorization';
import { BadRequestError } from '../../_lib/errors';
import { enforceTeamJoinRateLimit } from '../../_lib/rate-limit';
import { errorResponse } from '../../_lib/response';
import { sessionResponse } from '../../_lib/session-response';
import { joinTeam } from '../../_services/signup.service';
import { validateTeamCredentialsInput } from '../../_validators/auth';

export async function POST(request: Request) {
  try {
    const session = await requireAuthentication(request);

    const body = await request.json().catch(() => {
      throw new BadRequestError('Invalid request body');
    });

    const input = validateTeamCredentialsInput(body);
    await enforceTeamJoinRateLimit(session.userId);

    const { user, team } = await joinTeam(session, input);

    // The session token carries teamId and teamMember, so it is reissued.
    return sessionResponse(user, { message: 'Joined team', team }, 200);
  } catch (error) {
    return errorResponse(error);
  }
}
