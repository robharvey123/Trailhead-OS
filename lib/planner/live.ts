// Which work the day planner may plan. Tasks on a paused, completed or
// cancelled project, or a paused or ended engagement, stay off the plan until
// the work is live again. Draft engagements and projects still in planning
// count as live: getting them started is real work.

const PAUSED_OR_ENDED = new Set(['paused', 'on_hold', 'completed', 'terminated', 'cancelled', 'archived', 'ended'])

export function isLiveStatus(status: string | null | undefined): boolean {
  return !status || !PAUSED_OR_ENDED.has(status.trim().toLowerCase().replace(/[\s-]+/g, '_'))
}

/** A task is plannable when neither its engagement nor its project is paused or ended. */
export function taskIsLive(engagementStatus: string | null | undefined, projectStatus: string | null | undefined): boolean {
  return isLiveStatus(engagementStatus) && isLiveStatus(projectStatus)
}
