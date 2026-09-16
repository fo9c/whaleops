// Read stored lineage, never re-select frames or rebuild old prompts with today's
// generation policy. Missing archival metadata stays explicitly unavailable.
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
