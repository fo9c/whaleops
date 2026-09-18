// Read stored lineage, never re-select frames or rebuild old prompts with today's
// generation policy. Missing archival metadata stays explicitly unavailable.
// Keep the persisted type for continuity with existing edited-frame records.
// This is an internal identifier, not a separate product or navigation entry.
export const REMAKE_WORKFLOW_TYPE = 'one-click-remake-turbo';

export function isLegacyRemake(project) {
  return project?.workflowType === 'one-click-remake';
}

// Delete is a separate server-granted capability; read-only review must not
// grant editing, but an administrator can explicitly remove a foreign record.
export function canDeleteRemake(project) {
  return Boolean(project && !project.localDraft && (project.viewerCanDelete ?? !project.viewerReadOnly));
}

export function remakeHistory(projects) {
  return (Array.isArray(projects) ? projects : [])
    .filter(project => isLegacyRemake(project) || project?.workflowType === REMAKE_WORKFLOW_TYPE)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
}

export function remakeResultSource(project, run) {
  // Do not briefly request an expired historical URL before the task lookup
  // has returned its archive path (or while switching between two records).
  if (project?.videoRunId && run?.id !== project.videoRunId) {
    return project.videoUrl?.startsWith('/api/') ? project.videoUrl : '';
  }
  return run?.archivedVideoUrl || (project?.videoUrl?.startsWith('/api/') ? project.videoUrl : '')
    || run?.videoUrl || project?.videoUrl || '';
}

export function savedTurboFrames(project) {
  const materials = (Array.isArray(project?.materials) ? project.materials : []).filter(Boolean);
  const storedSections = project?.revision?.sections || project?.analysis?.sections;
  const sections = (Array.isArray(storedSections) ? storedSections : []).filter(Boolean);
  return (Array.isArray(project?.turbo?.frames) ? project.turbo.frames : []).filter(Boolean).map((frame, index) => {
    const source = materials.find(item => item.id === frame.id);
    const target = materials.find(item => item.id === frame.mediaId);
    const section = sections.find(item => item.shotIds?.includes(frame.id))
      || sections.find(item => Number.isFinite(source?.time) && source.time >= item.start && source.time < item.end);
    return { id: `${frame.id || 'frame'}-${index}`, source, target, status: frame.status,
      title: section?.title || `分镜 ${index + 1}`, time: source?.time ?? section?.start };
  });
}

export function hasSubmittedRemake(project) {
  return Boolean(project?.videoRunId || project?.submissionStartedAt || ['submitting', 'generating', 'completed'].includes(project?.status));
}

// Completion comes from saved work, never from the step currently being viewed.
export function remakeCompletedSteps(project) {
  const submitted = hasSubmittedRemake(project);
  return [
    Boolean(project?.analysis || project?.legacyAnalysis || submitted),
    Boolean(project?.finalPrompt || submitted),
    project?.status === 'completed',
  ];
}
