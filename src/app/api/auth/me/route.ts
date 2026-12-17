import connectDB from '@/lib/db';
import User from '@/models/User';

import {
  requireAuthentication,
} from '../../_lib/authorization';
import { UnauthorizedError } from '../../_lib/errors';
import { getSignupSettings } from '../../_services/signup.service';
import {
  errorResponse,
  successResponse,
} from '../../_lib/response';

export async function GET(request: Request) {
  try {
    const session = await requireAuthentication(request);

    await connectDB();

    const user = await User.findById(session.userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedError();
    }

    const emailVerified =
      user.emailVerified !== false ||
      !(await getSignupSettings()).requireEmailVerification;

    return successResponse({
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        teamId: user.teamId?.toString() ?? null,
        teamMember: user.teamMember ?? null,
        // false only while a signed-up account still has to click its email
        // link (and the admin still requires it).
        emailVerified,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}