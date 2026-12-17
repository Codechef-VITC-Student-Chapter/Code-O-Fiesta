import { NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import Problem from '@/models/Problem';
import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse } from '@/app/api/_lib/response';
import { readReferenceSolution } from '@/app/api/_validators/question-import';

// Every handler here exposes or changes hidden test cases, so all of them
// require an admin session (the middleware lets /api requests through).

export async function GET(
  request: Request,
  { params }: { params: Promise<{ problemId: string }> }
) {
  try {
    await requireAdmin(request);
    const { problemId } = await params;
    
    await connectDB();
    
    const problem = await Problem.findById(problemId).select('+referenceSolution');
    if (!problem) {
      return NextResponse.json({ error: 'Problem not found' }, { status: 404 });
    }
    
    return NextResponse.json(problem);
  } catch (error: any) {
    if (typeof error?.status === 'number') return errorResponse(error);
    console.error('Error fetching problem details:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ problemId: string }> }
) {
  try {
    await requireAdmin(request);
    const { problemId } = await params;
    const body = await request.json();
    
    await connectDB();
    
    // The reference solution is replaced as a whole, or removed when its code is blank.
    const { referenceSolution, ...fields } = body ?? {};
    const update: Record<string, unknown> = { ...fields };
    if ('referenceSolution' in (body ?? {})) {
      const reference = readReferenceSolution(referenceSolution);
      if (!reference.ok) {
        return NextResponse.json({ error: reference.error }, { status: 400 });
      }
      if (reference.value) update.referenceSolution = reference.value;
      else update.$unset = { referenceSolution: 1 };
    }

    const updatedProblem = await Problem.findByIdAndUpdate(problemId, update, {
      new: true,
      runValidators: true
    }).select('+referenceSolution');
    
    if (!updatedProblem) {
      return NextResponse.json({ error: 'Problem not found' }, { status: 404 });
    }
    
    return NextResponse.json(updatedProblem);
  } catch (error: any) {
    if (typeof error?.status === 'number') return errorResponse(error);
    console.error('Error updating problem:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ problemId: string }> }
) {
  try {
    await requireAdmin(request);
    const { problemId } = await params;
    
    await connectDB();
    
    const deletedProblem = await Problem.findByIdAndDelete(problemId);
    
    if (!deletedProblem) {
      return NextResponse.json({ error: 'Problem not found' }, { status: 404 });
    }
    
    return NextResponse.json({ success: true, message: 'Problem deleted successfully' });
  } catch (error: any) {
    if (typeof error?.status === 'number') return errorResponse(error);
    console.error('Error deleting problem:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
