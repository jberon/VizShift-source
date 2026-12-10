export function lastSubmittedJobKey(workspaceId: string, identity: string): string {
  return `vizshift.lastSubmittedJob.${workspaceId}.${identity}`;
}

export function readLastSubmittedJob(workspaceId: string, identity: string): string | null {
  try {
    return window.localStorage.getItem(lastSubmittedJobKey(workspaceId, identity));
  } catch {
    return null;
  }
}

export function writeLastSubmittedJob(workspaceId: string, identity: string, jobId: string): void {
  try {
    window.localStorage.setItem(lastSubmittedJobKey(workspaceId, identity), jobId);
  } catch {
    // Resuming is a convenience only; private mode or full storage must not
    // interrupt a real conversion submission.
  }
}

export function clearLastSubmittedJob(workspaceId: string, identity: string): void {
  try {
    window.localStorage.removeItem(lastSubmittedJobKey(workspaceId, identity));
  } catch {
    // See writeLastSubmittedJob: storage access is deliberately non-critical.
  }
}