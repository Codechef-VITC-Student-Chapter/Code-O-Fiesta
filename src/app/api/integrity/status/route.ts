import { NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import ParticipantIntegrity from '@/models/ParticipantIntegrity';
import { requireAuthentication } from '@/app/api/_lib/authorization';

export async function GET(request: Request) {
  try {
    const session = await requireAuthentication(request);
    await connectDB();
    const status = await ParticipantIntegrity.findOne({ userId: session.userId }).select('isSubmissionsLocked awaySessionCount currentlyAway currentAwayStartedAt').lean();
    
    let isDisqualified = false;
    if (session.teamId) {
      const Team = (await import('@/models/Team')).default;
      const team = await Team.findById(session.teamId).select('status').lean();
      if (team?.status === 'DISQUALIFIED') {
        isDisqualified = true;
      }
    }
    
    return NextResponse.json({ 
      isSubmissionsLocked: status?.isSubmissionsLocked || false,
      awaySessionCount: status?.awaySessionCount || 0,
      // An away session that started on an earlier page load and hasn't ended,
      // e.g. the participant left fullscreen and then reloaded. The IDE resumes
      // it so a reload can't erase a tab switch.
      openAwaySessionStartedAt:
        status?.currentlyAway && status.currentAwayStartedAt
          ? new Date(status.currentAwayStartedAt).toISOString()
          : null,
      isDisqualified,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
