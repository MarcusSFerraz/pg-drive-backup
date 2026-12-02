export type ActiveJobType = 'backup' | 'cleanup';

export interface ActiveJobInfo {
  type: ActiveJobType;
  startedAt: string;
  targetDatabase?: string;
}

export interface JobStatusSnapshot {
  running: boolean;
  currentJob: ActiveJobInfo | null;
}

let currentJob: ActiveJobInfo | null = null;

/**
 * Attempts to acquire the global job lock; returns false if another job is already running.
 */
export function tryAcquireJob(
  type: ActiveJobType,
  targetDatabase?: string
): boolean {
  if (currentJob !== null) {
    return false;
  }
  currentJob = {
    type,
    startedAt: new Date().toISOString(),
    ...(targetDatabase ? { targetDatabase } : {}),
  };
  return true;
}

/**
 * Releases the global job lock after a job completes or fails.
 */
export function releaseJob(): void {
  currentJob = null;
}

/**
 * Returns the current job execution status.
 */
export function getJobStatus(): JobStatusSnapshot {
  return {
    running: currentJob !== null,
    currentJob: currentJob ? { ...currentJob } : null,
  };
}
