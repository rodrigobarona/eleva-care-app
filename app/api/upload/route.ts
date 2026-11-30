import { isAdmin } from '@/lib/auth/roles.server';
import { isOwnBlobPath, USER_UPLOAD_FOLDERS } from '@/lib/utils/blob-ownership';
import { auth } from '@clerk/nextjs/server';
import { del, put } from '@vercel/blob';
import { checkBotId } from 'botid/server';
import { NextResponse } from 'next/server';

/** Folders the app uploads to; `categories` is managed by admins. */
const USER_FOLDERS = USER_UPLOAD_FOLDERS;
const ADMIN_FOLDERS = ['categories'] as const;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Raster images only: an SVG can carry script and these files are public. */
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

/** Keeps a filename to safe characters (no slashes, so no other folders). */
function safeFilename(name: string) {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(0, 120);
}

/**
 * Handles file uploads to Vercel Blob storage
 *
 * @param request Request object
 * @returns NextResponse with the uploaded file URL
 *
 * Query parameters:
 * - filename: The name of the file to upload (required)
 * - folder: The folder to upload to (default: 'general')
 * - addRandomSuffix: Whether to add a random suffix to the filename (default: true)
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    // 🛡️ BotID Protection: Check for bot traffic before processing file uploads
    const botVerification = (await checkBotId({
      advancedOptions: {
        checkLevel: 'basic', // Free on all Vercel plans including Hobby
      },
    })) as import('@/types/botid').BotIdVerificationResult;

    if (botVerification.isBot) {
      console.warn('🚫 Bot detected in file upload:', {
        isVerifiedBot: botVerification.isVerifiedBot,
        verifiedBotName: botVerification.verifiedBotName,
      });

      return NextResponse.json(
        {
          error: 'Access denied',
          message: 'Automated file uploads are not allowed',
        },
        { status: 403 },
      );
    }

    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const filename = safeFilename(searchParams.get('filename') ?? '');
    const folder = (searchParams.get('folder') ?? '').replace(/\/+$/, '');
    const addRandomSuffix = searchParams.get('addRandomSuffix') !== 'false'; // Default to true

    if (!filename) {
      return NextResponse.json({ error: 'Filename is required' }, { status: 400 });
    }

    if (!request.body) {
      return NextResponse.json({ error: 'Request body is required' }, { status: 400 });
    }

    const isAdminFolder = (ADMIN_FOLDERS as readonly string[]).includes(folder);
    if (!isAdminFolder && !(USER_FOLDERS as readonly string[]).includes(folder)) {
      return NextResponse.json({ error: 'Unknown upload folder' }, { status: 400 });
    }
    if (isAdminFolder && !(await isAdmin())) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const contentType = (request.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!ALLOWED_TYPES.has(contentType)) {
      return NextResponse.json(
        { error: 'Only JPEG, PNG, WebP, GIF or AVIF images can be uploaded' },
        { status: 415 },
      );
    }
    // Read the body (the platform caps request bodies well below this) so the
    // limit holds even without, or with a false, Content-Length.
    const file = await request.arrayBuffer();
    if (file.byteLength === 0) {
      return NextResponse.json({ error: 'Request body is required' }, { status: 400 });
    }
    if (file.byteLength > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'The image must be 5 MB or smaller' }, { status: 413 });
    }

    // A user's own files always start with their id (see isOwnBlobPath).
    const ownedName = filename.startsWith(`${userId}-`) ? filename : `${userId}-${filename}`;
    const blobFilename = `${folder}/${isAdminFolder ? filename : ownedName}`;

    const blob = await put(blobFilename, file, {
      access: 'public',
      addRandomSuffix,
      contentType,
    });

    return NextResponse.json({
      url: blob.url,
      pathname: blob.pathname,
      success: true,
    });
  } catch (error) {
    console.error('Error uploading file:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal Server Error', success: false },
      { status: 500 },
    );
  }
}

/**
 * Handles file deletion from Vercel Blob storage
 *
 * @param request Request object
 * @returns NextResponse with status 204 if successful
 *
 * Query parameters:
 * - url: The URL of the file to delete (required)
 */
export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const url = searchParams.get('url');

    if (!url) {
      return NextResponse.json({ error: 'URL is required' }, { status: 400 });
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
    } catch {
      return NextResponse.json({ error: 'Invalid URL' }, { status: 400 });
    }

    // Users may delete only their own files; admins may delete any.
    if (!isOwnBlobPath(pathname, userId) && !(await isAdmin())) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await del(url);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error('Error deleting file:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal Server Error' },
      { status: 500 },
    );
  }
}
