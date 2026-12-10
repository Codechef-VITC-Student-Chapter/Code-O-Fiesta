import { NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import GlobalSettings from '@/models/GlobalSettings';
import IntegrityLog from '@/models/IntegrityLog';
import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import {
  getAdminAssistantSettings,
  updateAssistantSettings,
} from '@/app/api/_services/assistant.service';
import { assistantSettingsPatchSchema } from '@/app/api/_validators/assistant';

export const dynamic = 'force-dynamic';

// Assistant settings live here rather than on the public /api/settings route.
export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    return successResponse(await getAdminAssistantSettings());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireAdmin(request);
    const parsed = assistantSettingsPatchSchema.safeParse(
      await request.json().catch(() => null),
    );

    if (!parsed.success) {
      return NextResponse.json(
        { message: parsed.error.issues[0]?.message ?? 'Invalid settings.' },
        { status: 400 },
      );
    }

    const assistant = await updateAssistantSettings(session, parsed.data.assistant);
    return successResponse({ assistant });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireAdmin(request);
    const body = await request.json();
    const { strictMode, copyPasteBlocker, maxTabSwitches, singleDeviceLogin, blockMobileRounds, reason } = body;
    
    await connectDB();
    
    let settings = await GlobalSettings.findOne();
    if (!settings) {
      settings = new GlobalSettings({ strictMode: true, copyPasteBlocker: false, maxTabSwitches: 5 });
    }
    
    if (strictMode !== undefined && strictMode !== settings.strictMode) {
      settings.strictMode = strictMode;
      
      await IntegrityLog.create({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: `STRICT_MODE_${strictMode ? 'ENABLED' : 'DISABLED'}: ${reason || 'Admin toggled strict mode'}`,
        severity: 'NONE'
      });
    }
    
    if (copyPasteBlocker !== undefined && copyPasteBlocker !== settings.copyPasteBlocker) {
      settings.copyPasteBlocker = copyPasteBlocker;
      
      await IntegrityLog.create({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: `COPY_PASTE_BLOCKER_${copyPasteBlocker ? 'ENABLED' : 'DISABLED'}: Admin toggled copy-paste blocker`,
        severity: 'NONE'
      });
    }

    if (maxTabSwitches !== undefined && maxTabSwitches !== settings.maxTabSwitches) {
      const oldVal = settings.maxTabSwitches;
      settings.maxTabSwitches = maxTabSwitches;
      
      await IntegrityLog.create({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: `MAX_TAB_SWITCHES_CHANGED: Admin changed max tab switches from ${oldVal} to ${maxTabSwitches}`,
        severity: 'NONE'
      });
    }
    
    if (typeof singleDeviceLogin === 'boolean' && singleDeviceLogin !== (settings.singleDeviceLogin ?? true)) {
      settings.singleDeviceLogin = singleDeviceLogin;

      await IntegrityLog.create({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: `SINGLE_DEVICE_LOGIN_${singleDeviceLogin ? 'ENABLED' : 'DISABLED'}: ${reason || 'Admin toggled single-device login'}`,
        severity: 'NONE'
      });
    }

    if (typeof blockMobileRounds === 'boolean' && blockMobileRounds !== (settings.blockMobileRounds ?? true)) {
      settings.blockMobileRounds = blockMobileRounds;

      await IntegrityLog.create({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: `MOBILE_ROUND_BLOCK_${blockMobileRounds ? 'ENABLED' : 'DISABLED'}: ${reason || 'Admin toggled the mobile round block'}`,
        severity: 'NONE'
      });
    }

    await settings.save();
    
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
