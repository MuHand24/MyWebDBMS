// Drive 用戶端：原型只列出資料夾的第一層。
export class DriveError extends Error {
  constructor(status) {
    super(`Drive HTTP ${status}`);
    this.status = status;
  }
}

export const isFolderId = (value) => /^[A-Za-z0-9_-]+$/.test(value);

export async function listFolder(apiBase, token, folderId) {
  const files = [];
  let pageToken;
  do {
    const query = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType)',
      pageSize: '1000',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const response = await fetch(`${apiBase}/files?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new DriveError(response.status);
    const page = await response.json();
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}
