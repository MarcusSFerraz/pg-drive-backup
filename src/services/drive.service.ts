import fs from 'node:fs';
import { Readable } from 'node:stream';
import { drive_v3, google } from 'googleapis';
import { getEnv } from '../config/env.js';

export interface DriveProjectFolder {
  id: string;
  name: string;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  createdTime: string;
  sizeBytes: number | null;
}

export interface ManagedDriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number | null;
}

let cachedDrive: drive_v3.Drive | null = null;

function getDriveClient(): drive_v3.Drive {
  if (cachedDrive) return cachedDrive;

  const env = getEnv();
  const oauth2Client = new google.auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({
    refresh_token: env.GOOGLE_REFRESH_TOKEN,
  });

  cachedDrive = google.drive({ version: 'v3', auth: oauth2Client });
  return cachedDrive;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Finds or creates a project subfolder inside GOOGLE_DRIVE_ROOT_FOLDER_ID.
 */
export async function ensureProjectFolder(projectName: string): Promise<string> {
  const env = getEnv();
  const drive = getDriveClient();
  const escapedName = escapeDriveQueryValue(projectName);

  const query = [
    `name = '${escapedName}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `'${escapeDriveQueryValue(env.GOOGLE_DRIVE_ROOT_FOLDER_ID)}' in parents`,
    'trashed = false',
  ].join(' and ');

  const res = await drive.files.list({
    q: query,
    fields: 'files(id, name)',
    spaces: 'drive',
  });

  const existing = res.data.files?.[0];
  if (existing?.id) return existing.id;

  const created = await drive.files.create({
    requestBody: {
      name: projectName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [env.GOOGLE_DRIVE_ROOT_FOLDER_ID],
    },
    fields: 'id',
  });

  if (!created.data.id) {
    throw new Error(`Falha ao criar pasta '${projectName}' no Google Drive.`);
  }

  return created.data.id;
}

/**
 * Streams a local gzip backup file to Google Drive, overwriting if the same name already exists in the folder.
 */
export async function uploadBackupFile(
  folderId: string,
  fileName: string,
  localFilePath: string
): Promise<string> {
  const drive = getDriveClient();
  const escapedName = escapeDriveQueryValue(fileName);

  const existing = await drive.files.list({
    q: `name = '${escapedName}' and '${escapeDriveQueryValue(folderId)}' in parents and trashed = false`,
    fields: 'files(id)',
  });

  const media = {
    mimeType: 'application/gzip',
    body: fs.createReadStream(localFilePath),
  };

  const existingId = existing.data.files?.[0]?.id;
  if (existingId) {
    const updated = await drive.files.update({
      fileId: existingId,
      media,
      fields: 'id',
    });
    if (!updated.data.id) {
      throw new Error(`Falha ao atualizar arquivo '${fileName}' no Google Drive.`);
    }
    return updated.data.id;
  }

  const created = await drive.files.create({
    requestBody: { name: fileName, parents: [folderId] },
    media,
    fields: 'id',
  });

  if (!created.data.id) {
    throw new Error(`Falha ao enviar arquivo '${fileName}' para o Google Drive.`);
  }

  return created.data.id;
}

/**
 * Lists all non-trashed project subfolders under GOOGLE_DRIVE_ROOT_FOLDER_ID with full pagination.
 */
export async function listProjectFolders(): Promise<DriveProjectFolder[]> {
  const env = getEnv();
  const drive = getDriveClient();
  const rootId = escapeDriveQueryValue(env.GOOGLE_DRIVE_ROOT_FOLDER_ID);

  const folders: DriveProjectFolder[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'nextPageToken, files(id, name)',
      pageSize: 1000,
      pageToken,
    });

    for (const file of res.data.files ?? []) {
      if (file.id && file.name) {
        folders.push({ id: file.id, name: file.name });
      }
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return folders;
}

/**
 * Lists all non-folder files inside a Drive project folder ordered newest first, with full pagination.
 */
export async function listFolderBackups(folderId: string): Promise<DriveBackupFile[]> {
  const drive = getDriveClient();
  const escapedFolderId = escapeDriveQueryValue(folderId);

  const files: DriveBackupFile[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q: `'${escapedFolderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
      orderBy: 'createdTime desc',
      fields: 'nextPageToken, files(id, name, createdTime, size)',
      pageSize: 1000,
      pageToken,
    });

    for (const file of res.data.files ?? []) {
      if (file.id && file.name && file.createdTime) {
        files.push({
          id: file.id,
          name: file.name,
          createdTime: file.createdTime,
          sizeBytes: file.size ? Number(file.size) : null,
        });
      }
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return files;
}

/**
 * Permanently deletes a file from Google Drive (bypasses trash).
 */
export async function deleteFilePermanently(fileId: string): Promise<void> {
  const drive = getDriveClient();
  await drive.files.delete({ fileId });
}

/**
 * Validates that a fileId exists inside one of the managed project folders and returns its metadata.
 */
export async function getManagedBackupFile(
  fileId: string
): Promise<ManagedDriveFileMetadata | null> {
  const drive = getDriveClient();

  let fileData: drive_v3.Schema$File;
  try {
    const res = await drive.files.get({
      fileId,
      fields: 'id, name, mimeType, size, parents, trashed',
    });
    fileData = res.data;
  } catch {
    return null;
  }

  if (!fileData.id || !fileData.name || fileData.trashed) {
    return null;
  }

  const folders = await listProjectFolders();
  const managedFolderIds = new Set(folders.map((f) => f.id));
  const isManaged = (fileData.parents ?? []).some((parentId) =>
    managedFolderIds.has(parentId)
  );

  if (!isManaged) {
    return null;
  }

  return {
    id: fileData.id,
    name: fileData.name,
    mimeType: fileData.mimeType || 'application/gzip',
    sizeBytes: fileData.size ? Number(fileData.size) : null,
  };
}

/**
 * Opens a readable stream of a Google Drive file's binary content.
 */
export async function downloadDriveFileStream(fileId: string): Promise<Readable> {
  const drive = getDriveClient();
  const res = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'stream' }
  );
  return res.data;
}
